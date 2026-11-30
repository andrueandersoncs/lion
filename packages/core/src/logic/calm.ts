/**
 * CALM (Consistency As Logical Monotonicity) static analysis and
 * coordination-free lattice delta synchronization for Lion.
 *
 * By the CALM theorem (Hellerstein & Alvaro), monotonic Datalog rules and
 * lattice-merged relations are confluent and converge without coordination
 * under arbitrary message reordering, duplication, and network partitions.
 * Non-monotonic operations (unmerged keyed upserts, `not` negation,
 * non-lattice aggregates, `assuming`, opaque host calls, `retract`, and
 * global invariants) are exact "points of order" requiring coordination.
 */
import { Effect } from "effect";
import { LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import { isLatticeMerge } from "@/logic/aggregates";
import {
  classifyNonMonotonicForm,
  isDatabaseCoordinationFree,
} from "@/logic/calm-kernel";
import { type CompiledRule, headsOf } from "@/logic/compile";
import { type LogicDatabase, writtenRules } from "@/logic/database";
import { factsName, originalName } from "@/logic/magic-kernel";
import { isOpaque, mentioned } from "@/logic/strata";
import {
  Atom,
  DeferredCall,
  LogicForm,
  type RelationInfo,
} from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export type CoordinationKind =
  | "assuming"
  | "dependency"
  | "invariant"
  | "negation"
  | "non-lattice-aggregate"
  | "opaque-host"
  | "unmerged-keyed-upsert";

export interface CoordinationPoint {
  readonly kind: CoordinationKind;
  readonly reason: string;
  readonly target: string;
}

export interface CalmAnalysis {
  /** Relations whose facts and derivations converge without coordination. */
  readonly confluentRelations: readonly string[];
  /** Relations whose semantics depend on order or global state. */
  readonly coordinatedRelations: readonly string[];
  /** True when every relation is confluent and the database has no invariants. */
  readonly coordinationFree: boolean;
  /** Exact non-monotonic points of order found in the database. */
  readonly points: readonly CoordinationPoint[];
}

export interface MonotonicDelta {
  /** Wire-encoded `[relation, ...args]` tuples strictly from confluent relations. */
  readonly facts: readonly (readonly unknown[])[];
  readonly kind: "lion-monotonic-delta";
  readonly version: 1;
}

const uncertifiedCustomMerges = (relation: RelationInfo): readonly string[] => {
  if (relation.merge === undefined) {
    return [];
  }
  const bad: string[] = [];
  for (const [position, kind] of relation.merge) {
    if (typeof kind !== "string" && !kind.aci) {
      bad.push(relation.columns[position] ?? `#${position}`);
    }
  }
  return bad;
};

const isLatticeKeyed = (relation: RelationInfo): boolean => {
  if (relation.key === undefined) {
    return true;
  }
  const keySet = new Set(relation.key);
  const merged = new Map(relation.merge ?? []);
  for (let i = 0; i < relation.columns.length; i += 1) {
    if (keySet.has(i)) {
      continue;
    }
    const kind = merged.get(i);
    if (kind === undefined || !isLatticeMerge(kind)) {
      return false;
    }
  }
  return true;
};

const addPoint = (
  points: CoordinationPoint[],
  seen: Set<string>,
  target: string,
  kind: CoordinationKind,
  reason: string
): void => {
  const key = `${target}:${kind}:${reason}`;
  if (!seen.has(key)) {
    seen.add(key);
    points.push({ kind, reason, target });
  }
};

const scanLiteralForNonMonotonicity = (
  term: unknown,
  headName: string,
  points: CoordinationPoint[],
  seen: Set<string>
): void => {
  if (term instanceof LogicForm) {
    const nonMono = classifyNonMonotonicForm(term.form);
    if (nonMono !== undefined) {
      addPoint(
        points,
        seen,
        headName,
        nonMono,
        nonMono === "negation"
          ? `Rule for "${headName}" uses negation ("not").`
          : `Rule for "${headName}" evaluates counterfactual "assuming".`
      );
      return;
    }
    for (const part of term.parts) {
      scanLiteralForNonMonotonicity(part, headName, points, seen);
    }
    return;
  }
  if (term instanceof DeferredCall) {
    if (isOpaque(term)) {
      addPoint(
        points,
        seen,
        headName,
        "opaque-host",
        `Rule for "${headName}" calls an opaque host function.`
      );
    }
    for (const arg of term.args) {
      scanLiteralForNonMonotonicity(arg, headName, points, seen);
    }
    return;
  }
  if (term instanceof Atom) {
    for (const arg of term.args) {
      scanLiteralForNonMonotonicity(arg, headName, points, seen);
    }
  }
};

const checkHeadAggregates = (
  head: Atom,
  headName: string,
  aggregates: readonly number[],
  points: CoordinationPoint[],
  seen: Set<string>
): void => {
  for (const pos of aggregates) {
    const arg = head.args[pos];
    if (!(arg instanceof DeferredCall && arg.aggregate !== undefined)) {
      continue;
    }
    if (!isLatticeMerge(arg.aggregate)) {
      const label =
        typeof arg.aggregate === "string"
          ? `"${arg.aggregate}"`
          : "an uncertified custom merge";
      addPoint(
        points,
        seen,
        headName,
        "non-lattice-aggregate",
        `Rule for "${headName}" uses non-lattice aggregate ${label}.`
      );
    }
  }
};

const analyzeRule = (
  rule: CompiledRule,
  deps: Map<string, Set<string>>,
  coordinated: Set<string>,
  points: CoordinationPoint[],
  seen: Set<string>
): void => {
  const beforeLen = points.length;
  for (const head of headsOf(rule)) {
    const headName = originalName(head.relation.name);
    checkHeadAggregates(head, headName, rule.aggregates, points, seen);
    for (const literal of rule.body) {
      scanLiteralForNonMonotonicity(literal, headName, points, seen);
    }
    if (points.length > beforeLen) {
      coordinated.add(headName);
    }
    let set = deps.get(headName);
    if (set === undefined) {
      set = new Set<string>();
      deps.set(headName, set);
    }
    for (const literal of rule.body) {
      for (const rel of mentioned(literal)) {
        const depName = originalName(rel.name);
        if (depName !== headName) {
          set.add(depName);
        }
      }
    }
  }
};

const propagateDependencies = (
  deps: ReadonlyMap<string, ReadonlySet<string>>,
  coordinated: Set<string>,
  points: CoordinationPoint[]
): void => {
  let changed = true;
  while (changed) {
    changed = false;
    for (const [headName, bodyDeps] of deps) {
      if (coordinated.has(headName)) {
        continue;
      }
      const dep = [...bodyDeps].find((d) => coordinated.has(d));
      if (dep !== undefined) {
        coordinated.add(headName);
        points.push({
          kind: "dependency",
          reason: `Relation "${headName}" depends on coordinated relation "${dep}".`,
          target: headName,
        });
        changed = true;
      }
    }
  }
};

/**
 * Statically partitions a `LogicDatabase` into CALM-confluent (coordination-free)
 * relations and non-monotonic points of order that require coordination.
 */
export const analyzeCalm = (database: LogicDatabase): CalmAnalysis => {
  const points: CoordinationPoint[] = [];
  const seen = new Set<string>();
  const coordinated = new Set<string>();

  for (const relation of database.relations.values()) {
    if (!isLatticeKeyed(relation)) {
      coordinated.add(relation.name);
      const uncertified = uncertifiedCustomMerges(relation);
      points.push(
        uncertified.length > 0
          ? {
              kind: "non-lattice-aggregate",
              reason: `Keyed relation "${relation.name}" uses an uncertified custom merge on ${uncertified.map((c) => `"${c}"`).join(", ")} (not proved associative, commutative, and idempotent).`,
              target: relation.name,
            }
          : {
              kind: "unmerged-keyed-upsert",
              reason: `Keyed relation "${relation.name}" overwrites non-key columns without a lattice merge.`,
              target: relation.name,
            }
      );
    }
  }

  const deps = new Map<string, Set<string>>();
  for (const rule of writtenRules(database.rules)) {
    if (!rule.given) {
      analyzeRule(rule, deps, coordinated, points, seen);
    }
  }

  propagateDependencies(deps, coordinated, points);

  for (let i = 0; i < database.invariants.length; i += 1) {
    points.push({
      kind: "invariant",
      reason: `Invariant #${i + 1} enforces a global assertion across commits.`,
      target: `invariant#${i + 1}`,
    });
  }

  const allRelations = [...database.relations.keys()].sort();
  const confluentRelations = allRelations.filter(
    (name) => !coordinated.has(name)
  );
  const coordinatedRelations = allRelations.filter((name) =>
    coordinated.has(name)
  );

  return {
    confluentRelations,
    coordinatedRelations,
    coordinationFree: isDatabaseCoordinationFree(
      coordinatedRelations.length,
      database.invariants.length
    ),
    points,
  };
};

const collectRelationFacts = (
  database: LogicDatabase,
  targets: readonly string[]
): (readonly unknown[])[] => {
  const facts: (readonly unknown[])[] = [];
  for (const name of targets) {
    const relation = database.relations.get(name);
    const storageName = relation?.merge === undefined ? name : factsName(name);
    const rows = database.facts.get(storageName) ?? database.facts.get(name);
    if (rows === undefined) {
      continue;
    }
    for (const tuple of rows.values()) {
      facts.push(encodeWire([name, ...tuple]) as readonly unknown[]);
    }
  }
  return facts;
};

/**
 * Extracts a portable, wire-encoded `MonotonicDelta` from CALM-confluent
 * relations in `database`. Refuses any non-monotonic / coordinated relation.
 */
export const extractMonotonicDelta = (
  database: LogicDatabase,
  relations?: readonly string[]
): Effect.Effect<MonotonicDelta, LogicError> =>
  Effect.gen(function* () {
    const analysis = analyzeCalm(database);
    const confluentSet = new Set(analysis.confluentRelations);
    const targets = relations ?? analysis.confluentRelations;

    for (const name of targets) {
      if (!database.relations.has(name)) {
        return yield* Effect.fail(
          new LogicError({ message: `Unknown relation "${name}".` })
        );
      }
      if (!confluentSet.has(name)) {
        return yield* Effect.fail(
          new LogicError({
            message: `Relation "${name}" is not CALM-confluent and cannot be synced coordination-free.`,
          })
        );
      }
    }

    return {
      facts: collectRelationFacts(database, targets),
      kind: "lion-monotonic-delta",
      version: 1,
    };
  });

/**
 * Merges a `MonotonicDelta` into `database` without coordination.
 *
 * Refuses any fact targeting a non-confluent relation. Because every target
 * relation is either an unkeyed grow-only set or a lattice-merged relation,
 * merging is commutative, associative, and idempotent.
 */
export const mergeMonotonicDelta = (
  database: LogicDatabase,
  delta: MonotonicDelta,
  environment: Record<string, unknown>
): Effect.Effect<number, EvaluationError> =>
  Effect.gen(function* () {
    if (delta.facts.length === 0) {
      return 0;
    }
    const analysis = analyzeCalm(database);
    const confluentSet = new Set(analysis.confluentRelations);
    const decodedFacts: unknown[] = [];

    for (const raw of delta.facts) {
      const decoded = (yield* decodeWire(raw)) as readonly unknown[];
      const relName = decoded[0];
      if (typeof relName !== "string" || !confluentSet.has(relName)) {
        return yield* Effect.fail(
          new LogicError({
            message: `Cannot merge delta fact for non-confluent relation "${String(relName)}".`,
          })
        );
      }
      // Quote every decoded argument so strings, lists, records, and exact
      // rationals stay literal data regardless of scope bindings.
      const quotedArgs = decoded.slice(1).map((arg) => ["quote", arg]);
      decodedFacts.push([relName, ...quotedArgs]);
    }

    const revBefore = database.revision;
    yield* run(["fact", ...decodedFacts], environment, { database });
    return database.revision === revBefore ? 0 : decodedFacts.length;
  });
