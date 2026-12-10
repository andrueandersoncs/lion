/**
 * CALM (Consistency As Logical Monotonicity) static analysis and coordination-free lattice delta synchronization for Lion.
 */

import { Effect } from "effect";
import { LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import { isLatticeMerge } from "@/logic/aggregates";
import {
  classifyEffectTier,
  classifyNonMonotonicForm,
  type EffectTier,
  isCopyNatural,
  isDatabaseCoordinationFree,
  joinEffectTiers,
} from "@/logic/calm-kernel";
import { type CompiledRule, headsOf } from "@/logic/compile";
import { type LogicDatabase, writtenRules } from "@/logic/database";
import { factsName, originalName } from "@/logic/magic-kernel";
import { isOpaque, mentioned } from "@/logic/strata";
import {
  Atom,
  addMapSet,
  calmCoordinationMsg,
  DeferredCall,
  LogicForm,
  type RelationInfo,
} from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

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
  /** Three-tier categorical effect stratification per relation (`cartesian` < `markov` < `linear`). */
  readonly effectTiers: Readonly<Record<string, EffectTier>>;
  /** Exact non-monotonic points of order found in the database. */
  readonly points: readonly CoordinationPoint[];
}

export interface MonotonicDelta {
  /** Wire-encoded `[relation, ...args]` tuples strictly from confluent relations. */
  readonly facts: readonly (readonly unknown[])[];
  readonly kind: "lion-monotonic-delta";
  readonly version: 1;
}

export type CoordinationKind =
  | "assuming"
  | "dependency"
  | "invariant"
  | "negation"
  | "non-lattice-aggregate"
  | "opaque-host"
  | "unmerged-keyed-upsert";

const calmRuleReason = (headName: string, reason: string): string =>
  calmCoordinationMsg(headName, reason);

const calmCoordMsg = (subject: string, detail: string): string =>
  calmCoordinationMsg(subject, detail);

/** Constructs a versioned v1 MonotonicDelta payload from wire-encoded confluent facts. */
const buildMonotonicDelta = (
  facts: readonly (readonly unknown[])[]
): MonotonicDelta => ({ facts, kind: "lion-monotonic-delta", version: 1 });

/** Canonical deduplication key for a CALM coordination point. */
const coordinationPointKey = (
  target: string,
  kind: CoordinationKind,
  reason: string
): string => `${target}${":"}${kind}${":"}${reason}`;

/** Returns column labels for keyed relation merges that are custom functions not certified ACI. */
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

/** Whether a relation has either no key or lattice merges on every non-key column. */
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

/** Appends a deduplicated CALM coordination point. */
const addPoint = (
  points: CoordinationPoint[],
  seen: Set<string>,
  target: string,
  kind: CoordinationKind,
  reason: string
): void => {
  const key = coordinationPointKey(target, kind, reason);
  if (!seen.has(key)) {
    seen.add(key);
    points.push({ kind, reason, target });
  }
};

/** Monotonically raises a relation's recorded effect tier in `tiers` via `joinEffectTiers`. */
const bumpEffectTier = (
  tiers: Map<string, EffectTier>,
  headName: string,
  tier: EffectTier
): void => {
  const prev = tiers.get(headName) ?? "cartesian";
  const next = joinEffectTiers(prev, tier);
  if (next !== prev) {
    tiers.set(headName, next);
  }
};

/** Recursively scans a compiled rule literal for negation, counterfactual assuming, opaque host calls, and three-tier effect stratification. */
const scanLiteralForNonMonotonicity = (
  term: unknown,
  headName: string,
  points: CoordinationPoint[],
  seen: Set<string>,
  tiers: Map<string, EffectTier>
): void => {
  if (term instanceof LogicForm) {
    bumpEffectTier(tiers, headName, classifyEffectTier(term.form));
    const nonMono = classifyNonMonotonicForm(term.form);
    if (nonMono !== undefined) {
      addPoint(
        points,
        seen,
        headName,
        nonMono,
        calmRuleReason(
          headName,
          nonMono === "negation"
            ? "uses negation"
            : "uses counterfactual assuming"
        )
      );
      return;
    }
  } else if (term instanceof DeferredCall && isOpaque(term)) {
    const calleeName =
      typeof term.callee === "string" ? term.callee : "opaque-host";
    const callTier = classifyEffectTier(calleeName);
    bumpEffectTier(
      tiers,
      headName,
      isCopyNatural(callTier) ? "markov" : callTier
    );
    addPoint(
      points,
      seen,
      headName,
      "opaque-host",
      calmRuleReason(headName, "calls opaque host")
    );
  }
  let children: readonly unknown[] = [];
  if (term instanceof LogicForm) {
    children = term.parts;
  } else if (term instanceof DeferredCall || term instanceof Atom) {
    children = term.args;
  }
  for (const child of children) {
    scanLiteralForNonMonotonicity(child, headName, points, seen, tiers);
  }
};

/** Checks aggregate positions in a rule head for non-lattice aggregators. */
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
          : "uncertified merge";
      addPoint(
        points,
        seen,
        headName,
        "non-lattice-aggregate",
        calmRuleReason(headName, `uses non-lattice ${label}`)
      );
    }
  }
};

/** Analyzes one compiled Datalog rule for direct non-monotonicity and records head-to-body dependencies. */
const analyzeRule = (
  rule: CompiledRule,
  deps: Map<string, Set<string>>,
  coordinated: Set<string>,
  points: CoordinationPoint[],
  seen: Set<string>,
  tiers: Map<string, EffectTier>
): void => {
  const beforeLen = points.length;
  for (const head of headsOf(rule)) {
    const headName = originalName(head.relation.name);
    checkHeadAggregates(head, headName, rule.aggregates, points, seen);
    for (const literal of rule.body) {
      scanLiteralForNonMonotonicity(literal, headName, points, seen, tiers);
    }
    if (points.length > beforeLen) {
      coordinated.add(headName);
    }
    for (const literal of rule.body) {
      for (const rel of mentioned(literal)) {
        const depName = originalName(rel.name);
        if (depName !== headName) {
          addMapSet(deps, headName, depName);
        }
      }
    }
  }
};

/** Computes the fixed-point closure of coordinated relations and three-tier effect levels along rule dependencies. */
const propagateDependencies = (
  deps: ReadonlyMap<string, ReadonlySet<string>>,
  coordinated: Set<string>,
  points: CoordinationPoint[],
  tiers: Map<string, EffectTier>
): void => {
  let changed = true;
  while (changed) {
    changed = false;
    for (const [headName, bodyDeps] of deps) {
      for (const d of bodyDeps) {
        const prev = tiers.get(headName) ?? "cartesian";
        const depTier = tiers.get(d) ?? "cartesian";
        const joined = joinEffectTiers(prev, depTier);
        if (joined !== prev) {
          tiers.set(headName, joined);
          changed = true;
        }
      }
      if (coordinated.has(headName)) {
        continue;
      }
      const dep = [...bodyDeps].find((d) => coordinated.has(d));
      if (dep !== undefined) {
        coordinated.add(headName);
        points.push({
          kind: "dependency",
          reason: calmCoordMsg(headName, `depends on ${dep}`),
          target: headName,
        });
        changed = true;
      }
    }
  }
};

/** Statically partitions a `LogicDatabase` into CALM-confluent (coordination-free) relations and non-monotonic points of order that require coordination. */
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
              reason: calmCoordMsg(
                relation.name,
                `uncertified merge ${(uncertified.map((c) => `"${c}"`)).join(", ")}`
              ),
              target: relation.name,
            }
          : {
              kind: "unmerged-keyed-upsert",
              reason: calmCoordMsg(relation.name, "non-lattice upsert"),
              target: relation.name,
            }
      );
    }
  }
  const deps = new Map<string, Set<string>>();
  const tiers = new Map<string, EffectTier>();
  for (const rule of writtenRules(database.rules)) {
    if (!rule.given) {
      analyzeRule(rule, deps, coordinated, points, seen, tiers);
    }
  }
  propagateDependencies(deps, coordinated, points, tiers);
  for (let i = 0; i < database.invariants.length; i += 1) {
    points.push({
      kind: "invariant",
      reason: calmCoordMsg(`invariant#${i + 1}`, "global assertion"),
      target: `invariant#${i + 1}`,
    });
  }
  const allRelations = [...[...database.relations.keys()]].sort();
  const confluentRelations = allRelations.filter(
    (name) => !coordinated.has(name)
  );
  const coordinatedRelations = allRelations.filter((name) =>
    coordinated.has(name)
  );
  const effectTiers: Record<string, EffectTier> = Object.fromEntries(
    allRelations.map((name) => [name, tiers.get(name) ?? "cartesian"])
  );
  return {
    confluentRelations,
    coordinatedRelations,
    coordinationFree: isDatabaseCoordinationFree(
      coordinatedRelations.length,
      database.invariants.length
    ),
    effectTiers,
    points,
  };
};

/** Wire-encodes all stored tuples from the specified confluent relations. */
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

/** Extracts a portable, wire-encoded `MonotonicDelta` from CALM-confluent relations in `database`. Refuses any non-monotonic / coordinated relation. */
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
          new LogicError({ message: calmCoordMsg(name, "non-confluent sync") })
        );
      }
    }
    return buildMonotonicDelta(collectRelationFacts(database, targets));
  });

/** Merges a `MonotonicDelta` into `database` without coordination. Refuses any fact targeting a non-confluent relation. */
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
            message: calmCoordMsg(String(relName), "non-confluent delta"),
          })
        );
      }
      const quotedArgs = decoded.slice(1).map((arg) => ["quote", arg]);
      decodedFacts.push([relName, ...quotedArgs]);
    }
    const revBefore = database.revision;
    yield* run(["fact", ...decodedFacts], environment, { database });
    return database.revision === revBefore ? 0 : decodedFacts.length;
  });
