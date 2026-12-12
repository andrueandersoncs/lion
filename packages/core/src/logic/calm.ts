/**
 * CALM (Consistency As Logical Monotonicity) static analysis and coordination-free lattice delta synchronization for Lion.
 */

import { Effect } from "effect";
import { LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import {
  analyzeCalm,
  type CoordinationPoint,
  calmCoordMsg,
} from "@/logic/calm-analysis";
import type { EffectTier } from "@/logic/calm-kernel";
import { headsOf } from "@/logic/compile";
import {
  copyOf,
  type DatabaseDeltaTap,
  type LogicDatabase,
} from "@/logic/database";
import { factsName, originalName } from "@/logic/magic-kernel";
import { valueKey } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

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

/** Constructs a versioned v1 MonotonicDelta payload from wire-encoded confluent facts. */
const buildMonotonicDelta = (
  facts: readonly (readonly unknown[])[]
): MonotonicDelta => ({ facts, kind: "lion-monotonic-delta", version: 1 });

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
