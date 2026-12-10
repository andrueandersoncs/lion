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
import {
  copyOf,
  type DatabaseDeltaTap,
  type LogicDatabase,
  writtenRules,
} from "@/logic/database";
import { factsName, originalName } from "@/logic/magic-kernel";
import { isOpaque, mentioned } from "@/logic/strata";
import {
  Atom,
  addMapSet,
  calmCoordinationMsg,
  DeferredCall,
  isPlainObject,
  LogicForm,
  type RelationInfo,
  valueKey,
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

export type ZSetGuarantee = "append-only" | "lattice-monotone" | "retracting";

export interface CalmProofSpec {
  readonly relation?: string;
  readonly relations?: readonly string[];
}

export interface CalmProofResult {
  readonly confluentRelations: readonly string[];
  readonly coordinatedRelations: readonly string[];
  readonly coordinationFree: boolean;
  readonly effectTiers: Readonly<Record<string, EffectTier>>;
  readonly invariantCount: number;
  readonly kind: "calm";
  readonly points: readonly CoordinationPoint[];
  readonly proved: boolean;
  readonly retractionFree: boolean;
  readonly scope: "database" | "relations";
  readonly target: readonly string[];
  readonly zsetGuarantee: ZSetGuarantee;
}

export interface ZSetDeltaEntry {
  readonly relation: string;
  readonly tuple: readonly unknown[];
  readonly weight: 1 | -1;
  readonly why?: unknown;
}

export interface ZSetDeltaOptions {
  readonly explain?: boolean;
  readonly relations?: readonly string[];
}

export interface ZSetDeltaReport {
  readonly calmConfluentRelations: readonly string[];
  readonly calmCoordinatedRelations: readonly string[];
  readonly entries: readonly ZSetDeltaEntry[];
  readonly gainedCount: number;
  readonly incrementalUsed: boolean;
  readonly lostCount: number;
  readonly maintenanceModes: Readonly<Record<string, string>>;
  readonly retractionFree: boolean;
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

const resolveCalmTarget = (
  database: LogicDatabase,
  spec?: CalmProofSpec
): {
  readonly scope: "database" | "relations";
  readonly target: readonly string[];
} => {
  const explicit = [
    ...(spec?.relation === undefined ? [] : [spec.relation]),
    ...(spec?.relations ?? []),
  ];
  if (explicit.length > 0) {
    return {
      scope: "relations",
      target: [...new Set(explicit)].sort(),
    };
  }
  return {
    scope: "database",
    target: [...database.relations.keys()].sort(),
  };
};

const classifyZSetGuarantee = (
  database: LogicDatabase,
  target: readonly string[],
  proved: boolean
): ZSetGuarantee => {
  if (!proved) {
    return "retracting";
  }
  const hasMergeLattice = target.some(
    (name) => database.relations.get(name)?.merge !== undefined
  );
  return hasMergeLattice ? "lattice-monotone" : "append-only";
};

/** Produces a checkable CALM coordination-freedom & Z-set monotonicity proof certificate for a database or target relation set. */
export const proveCalm = (
  database: LogicDatabase,
  spec?: CalmProofSpec
): CalmProofResult => {
  const analysis = analyzeCalm(database);
  const confluentSet = new Set(analysis.confluentRelations);
  const { scope, target } = resolveCalmTarget(database, spec);
  const targetSet = new Set(target);
  const unknownPoints: CoordinationPoint[] = target
    .filter((name) => !database.relations.has(name))
    .map((name) => ({
      kind: "dependency",
      reason: calmCoordMsg(name, "unknown relation"),
      target: name,
    }));
  const points =
    scope === "database"
      ? [...analysis.points, ...unknownPoints]
      : [
          ...analysis.points.filter((point) => targetSet.has(point.target)),
          ...unknownPoints,
        ];
  const proved =
    scope === "database"
      ? analysis.coordinationFree && unknownPoints.length === 0
      : target.length > 0 &&
        unknownPoints.length === 0 &&
        target.every((name) => confluentSet.has(name));
  const effectTiers: Record<string, EffectTier> = Object.fromEntries(
    target.map((name) => [name, analysis.effectTiers[name] ?? "cartesian"])
  );
  const zsetGuarantee = classifyZSetGuarantee(database, target, proved);
  return {
    confluentRelations: analysis.confluentRelations,
    coordinatedRelations: analysis.coordinatedRelations,
    coordinationFree: analysis.coordinationFree,
    effectTiers,
    invariantCount: database.invariants.length,
    kind: "calm",
    points,
    proved,
    retractionFree: zsetGuarantee === "append-only",
    scope,
    target,
    zsetGuarantee,
  };
};

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

const isValidEffectTier = (value: unknown): value is EffectTier =>
  value === "cartesian" || value === "markov" || value === "linear";

const hasValidCalmCollections = (cert: Record<string, unknown>): boolean =>
  isStringList(cert.target) &&
  isStringList(cert.confluentRelations) &&
  isStringList(cert.coordinatedRelations) &&
  Array.isArray(cert.points) &&
  cert.points.length === 0;

const hasValidCalmGuarantee = (cert: Record<string, unknown>): boolean =>
  (cert.zsetGuarantee === "append-only" ||
    cert.zsetGuarantee === "lattice-monotone") &&
  cert.retractionFree === (cert.zsetGuarantee === "append-only");

const hasValidCalmTiers = (
  tiers: unknown,
  target: readonly string[]
): boolean =>
  isPlainObject(tiers) &&
  target.every((name) => isValidEffectTier(tiers[name]));

const hasValidCalmHeader = (cert: Record<string, unknown>): boolean =>
  cert.kind === "calm" &&
  cert.proved === true &&
  (cert.scope === "database" || cert.scope === "relations") &&
  hasValidCalmCollections(cert) &&
  hasValidCalmGuarantee(cert) &&
  typeof cert.invariantCount === "number" &&
  Number.isInteger(cert.invariantCount) &&
  cert.invariantCount >= 0;

const hasValidCalmTargets = (cert: Record<string, unknown>): boolean => {
  const target = cert.target as readonly string[];
  if (cert.scope === "relations" && target.length === 0) {
    return false;
  }
  const confluent = new Set(cert.confluentRelations as readonly string[]);
  const coordinated = new Set(cert.coordinatedRelations as readonly string[]);
  if (
    target.some((name) => !confluent.has(name) || coordinated.has(name)) ||
    !hasValidCalmTiers(cert.effectTiers, target)
  ) {
    return false;
  }
  return (
    cert.scope !== "database" ||
    (cert.coordinationFree === true &&
      isDatabaseCoordinationFree(
        coordinated.size,
        cert.invariantCount as number
      ))
  );
};

/** Trusted checker for CALM proof certificates produced by `proveCalm` / `proof/prove`. */
export const verifyCalmCertificate = (cert: Record<string, unknown>): boolean =>
  hasValidCalmHeader(cert) && hasValidCalmTargets(cert);

const normalizeDeltaProgram = (candidateChanges: unknown): unknown => {
  if (Array.isArray(candidateChanges) && candidateChanges.length === 0) {
    return undefined;
  }
  if (
    Array.isArray(candidateChanges) &&
    typeof candidateChanges.at(0) !== "string"
  ) {
    return ["begin", ...candidateChanges];
  }
  return candidateChanges;
};

const materializeRelationRows = (
  database: LogicDatabase,
  relationName: string,
  environment: Readonly<Record<string, unknown>>
): Effect.Effect<Map<string, readonly unknown[]>, EvaluationError> =>
  Effect.gen(function* () {
    const rel = database.relations.get(relationName);
    const out = new Map<string, readonly unknown[]>();
    if (rel === undefined) {
      return out;
    }
    const vars = rel.columns.map((_, index) => `?c${index}`);
    const rows = (yield* run(["query", [relationName, ...vars]], environment, {
      database,
    })) as readonly Record<string, unknown>[];
    for (const row of rows) {
      const tuple = rel.columns.map((_, index) => row[`c${index}`]);
      out.set(valueKey(tuple), tuple);
    }
    return out;
  });

const snapshotRelations = (
  database: LogicDatabase,
  targets: readonly string[],
  environment: Readonly<Record<string, unknown>>
): Effect.Effect<
  Map<string, Map<string, readonly unknown[]>>,
  EvaluationError
> =>
  Effect.gen(function* () {
    const out = new Map<string, Map<string, readonly unknown[]>>();
    for (const name of targets) {
      out.set(
        name,
        yield* materializeRelationRows(database, name, environment)
      );
    }
    return out;
  });

const derivedRelationSet = (database: LogicDatabase): ReadonlySet<string> => {
  const set = new Set<string>();
  for (const rule of database.rules) {
    for (const head of headsOf(rule)) {
      set.add(originalName(head.relation.name));
    }
  }
  return set;
};

const warmTargetRelations = (
  database: LogicDatabase,
  targets: readonly string[],
  environment: Readonly<Record<string, unknown>>
): Effect.Effect<void, EvaluationError> =>
  Effect.gen(function* () {
    for (const name of targets) {
      if (database.model?.state.get(name) === "done") {
        continue;
      }
      const rel = database.relations.get(name);
      if (rel === undefined) {
        continue;
      }
      const vars = rel.columns.map((_, index) => `?c${index}`);
      yield* run(["query", [name, ...vars]], environment, { database });
    }
  });

const makeZSetEntry = (
  database: LogicDatabase,
  relation: string,
  tuple: readonly unknown[],
  weight: 1 | -1,
  environment: Readonly<Record<string, unknown>>,
  explain: boolean
): Effect.Effect<ZSetDeltaEntry, EvaluationError> =>
  Effect.gen(function* () {
    const provenance = explain
      ? yield* run(
          ["why", [relation, ...tuple.map((v) => ["quote", v])]],
          environment,
          { database }
        )
      : undefined;
    return {
      relation,
      tuple,
      weight,
      ...(explain ? { why: provenance } : {}),
    };
  });

const collectTappedEntries = (
  database: LogicDatabase,
  targets: readonly string[],
  tap: DatabaseDeltaTap,
  environment: Readonly<Record<string, unknown>>,
  explain: boolean
): Effect.Effect<readonly ZSetDeltaEntry[], EvaluationError> =>
  Effect.gen(function* () {
    const entries: ZSetDeltaEntry[] = [];
    for (const name of targets) {
      for (const tuple of tap.gained.get(name)?.values() ?? []) {
        entries.push(
          yield* makeZSetEntry(database, name, tuple, 1, environment, explain)
        );
      }
      for (const tuple of tap.lost.get(name)?.values() ?? []) {
        entries.push(
          yield* makeZSetEntry(database, name, tuple, -1, environment, explain)
        );
      }
    }
    return entries;
  });

const buildZSetEntriesForRelation = (
  database: LogicDatabase,
  relationName: string,
  before: ReadonlyMap<string, readonly unknown[]>,
  after: ReadonlyMap<string, readonly unknown[]>,
  environment: Readonly<Record<string, unknown>>,
  explain: boolean
): Effect.Effect<readonly ZSetDeltaEntry[], EvaluationError> =>
  Effect.gen(function* () {
    const entries: ZSetDeltaEntry[] = [];
    for (const [key, tuple] of after) {
      if (!before.has(key)) {
        entries.push(
          yield* makeZSetEntry(
            database,
            relationName,
            tuple,
            1,
            environment,
            explain
          )
        );
      }
    }
    for (const [key, tuple] of before) {
      if (!after.has(key)) {
        entries.push(
          yield* makeZSetEntry(
            database,
            relationName,
            tuple,
            -1,
            environment,
            explain
          )
        );
      }
    }
    return entries;
  });

const cloneCounterfactualDb = (database: LogicDatabase): LogicDatabase => {
  const copy = copyOf(database, [], "clone");
  copy.invariants = [];
  return copy;
};

const computeFallbackSnapshotEntries = (
  sourceDb: LogicDatabase,
  program: unknown,
  targets: readonly string[],
  environment: Readonly<Record<string, unknown>>,
  explain: boolean
): Effect.Effect<readonly ZSetDeltaEntry[], EvaluationError> =>
  Effect.gen(function* () {
    const copy = cloneCounterfactualDb(sourceDb);
    const before = yield* snapshotRelations(copy, targets, environment);
    if (program !== undefined) {
      yield* run(program, environment, { database: copy });
    }
    const after = yield* snapshotRelations(copy, targets, environment);
    const entries: ZSetDeltaEntry[] = [];
    for (const name of targets) {
      entries.push(
        ...(yield* buildZSetEntriesForRelation(
          copy,
          name,
          before.get(name) ?? new Map(),
          after.get(name) ?? new Map(),
          environment,
          explain
        ))
      );
    }
    return entries;
  });

const isIncrementalTapValid = (
  copy: LogicDatabase,
  targets: readonly string[],
  derived: ReadonlySet<string>
): boolean =>
  targets.every((name) => {
    const mode = copy.model?.last.get(name);
    if (mode === "forgotten") {
      return false;
    }
    return !(copy.model === undefined && derived.has(name));
  });

/** Computes counterfactual Z-set (`+1` / `-1`) relation deltas for `candidateChanges` without mutating `database`, reading incremental `deltaTap` (`Pass.gained`/`Pass.lost`) in O(|Δ|) with automatic fallback only on forgotten/rule-invalidating changes. */
export const computeZSetDelta = (
  database: LogicDatabase,
  candidateChanges: unknown,
  environment: Readonly<Record<string, unknown>>,
  options: ZSetDeltaOptions = {}
): Effect.Effect<ZSetDeltaReport, EvaluationError> =>
  Effect.gen(function* () {
    const copy = cloneCounterfactualDb(database);
    const targets =
      options.relations === undefined
        ? [...copy.relations.keys()].sort()
        : [...new Set(options.relations)].sort();
    yield* warmTargetRelations(copy, targets, environment);
    const derivedBefore = derivedRelationSet(copy);
    const tap: DatabaseDeltaTap = { gained: new Map(), lost: new Map() };
    copy.deltaTap = tap;
    const program = normalizeDeltaProgram(candidateChanges);
    if (program !== undefined) {
      yield* run(program, environment, { database: copy });
    }
    copy.deltaTap = undefined;
    const maintenanceModes: Record<string, string> = {};
    for (const name of targets) {
      maintenanceModes[name] =
        copy.model?.last.get(name) ??
        (derivedBefore.has(name) ? "fresh" : "base");
    }
    const explain = options.explain === true;
    const incrementalUsed = isIncrementalTapValid(copy, targets, derivedBefore);
    const entries = incrementalUsed
      ? yield* collectTappedEntries(copy, targets, tap, environment, explain)
      : yield* computeFallbackSnapshotEntries(
          database,
          program,
          targets,
          environment,
          explain
        );
    const gainedCount = entries.filter((entry) => entry.weight === 1).length;
    const lostCount = entries.filter((entry) => entry.weight === -1).length;
    const calm = analyzeCalm(copy);
    return {
      calmConfluentRelations: calm.confluentRelations,
      calmCoordinatedRelations: calm.coordinatedRelations,
      entries,
      gainedCount,
      incrementalUsed,
      lostCount,
      maintenanceModes,
      retractionFree: lostCount === 0,
    };
  });
