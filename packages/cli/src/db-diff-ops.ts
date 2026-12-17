/**
 * Structured database inspection (`inspectDatabase`), semantic database diffing
 * (`diffDatabases`), and JSON/Markdown PR diff formatting (`formatDiffCliOutput`)
 * built directly on `@lionlang/core`'s `DatalogEngine` and `snapshotDatabase`.
 */

import {
  canonicalSortedJson,
  type DatalogEngine,
  encodeWire,
  type JsonExpr,
  keyCmp,
  schemaToJson,
  snapshotDatabase,
  type Val,
  vArr,
  valCmp,
} from "@lionlang/core";
import { saveDatabaseWithRules } from "./eval-helpers.ts";

export interface RelationSummary {
  readonly arity: number;
  readonly facts: number;
  readonly name: string;
  readonly rows?: number;
  readonly rules: number;
  readonly schemas: readonly JsonExpr[];
}

export interface DatabaseSummary {
  readonly calmMonotone: boolean;
  readonly counts: {
    readonly derivedFacts: number;
    readonly facts: number;
    readonly relations: number;
    readonly rules: number;
  };
  readonly merkleRoot: string;
  readonly relations: readonly RelationSummary[];
  readonly version: number;
}

export interface RowDelta {
  readonly added: readonly (readonly unknown[])[];
  readonly removed: readonly (readonly unknown[])[];
}

export interface RelationSchemaChange {
  readonly after: readonly JsonExpr[];
  readonly before: readonly JsonExpr[];
  readonly name: string;
}

export interface DatabaseDiff {
  readonly counts: {
    readonly derivedAdded?: number;
    readonly derivedRemoved?: number;
    readonly factsAdded: number;
    readonly factsRemoved: number;
    readonly relationsAdded: number;
    readonly relationsChanged: number;
    readonly relationsRemoved: number;
    readonly rulesAdded: number;
    readonly rulesRemoved: number;
  };
  readonly derived?: Readonly<Record<string, RowDelta>>;
  readonly facts: Readonly<Record<string, RowDelta>>;
  readonly merkle: {
    readonly after: string;
    readonly before: string;
    readonly identical: boolean;
  };
  readonly relations: {
    readonly added: readonly string[];
    readonly changed: readonly RelationSchemaChange[];
    readonly removed: readonly string[];
  };
  readonly rules: {
    readonly added: readonly JsonExpr[];
    readonly removed: readonly JsonExpr[];
  };
}

/** Structured summary of a saved Lion `DatalogEngine` database using `snapshotDatabase`. */
export const inspectDatabase = (
  db: DatalogEngine,
  options: { readonly derived?: boolean } = {}
): DatabaseSummary => {
  const snap = snapshotDatabase(db);
  const wfs = db.evaluateWFS();

  const baseCountByRel = new Map<string, number>();
  for (const [k, w] of db.baseFacts) {
    if (w <= 0n) {
      continue;
    }
    const atom = wfs.atomsByKey.get(k);
    if (atom !== undefined) {
      baseCountByRel.set(atom.rel, (baseCountByRel.get(atom.rel) ?? 0) + 1);
    }
  }

  const derivedCountByRel = new Map<string, number>();
  if (options.derived) {
    for (const k of wfs.loKeys) {
      const atom = wfs.atomsByKey.get(k);
      if (atom !== undefined) {
        derivedCountByRel.set(
          atom.rel,
          (derivedCountByRel.get(atom.rel) ?? 0) + 1
        );
      }
    }
  }

  const ruleCountByRel = new Map<string, number>();
  for (const r of db.rules) {
    const headRel = r.head?.rel;
    if (headRel !== undefined) {
      ruleCountByRel.set(headRel, (ruleCountByRel.get(headRel) ?? 0) + 1);
    }
  }

  const relations: RelationSummary[] = snap.relations.map((r) => ({
    arity: r.arity,
    facts: baseCountByRel.get(r.name) ?? 0,
    name: r.name,
    ...(options.derived ? { rows: derivedCountByRel.get(r.name) ?? 0 } : {}),
    rules: ruleCountByRel.get(r.name) ?? 0,
    schemas: r.schemas,
  }));

  return {
    calmMonotone: snap.calmMonotone,
    counts: {
      derivedFacts: snap.derivedFactCount,
      facts: snap.baseFactCount,
      relations: snap.relations.length,
      rules: snap.ruleCount,
    },
    merkleRoot: snap.merkleRoot,
    relations,
    version: snap.version,
  };
};

const extractRowsByRelation = (
  db: DatalogEngine,
  includeDerived: boolean
): ReadonlyMap<string, ReadonlyMap<string, readonly Val[]>> => {
  const wfs = db.evaluateWFS();
  const byRel = new Map<string, Map<string, readonly Val[]>>();
  const keys = includeDerived
    ? [...wfs.loKeys]
    : [...db.baseFacts.entries()].filter(([, w]) => w > 0n).map(([k]) => k);

  for (const k of keys) {
    const atom = wfs.atomsByKey.get(k);
    if (atom === undefined) {
      continue;
    }
    let relMap = byRel.get(atom.rel);
    if (relMap === undefined) {
      relMap = new Map();
      byRel.set(atom.rel, relMap);
    }
    relMap.set(k, atom.args);
  }
  return byRel;
};

const diffTupleMaps = (
  beforeRows: ReadonlyMap<string, readonly Val[]>,
  afterRows: ReadonlyMap<string, readonly Val[]>
): RowDelta | undefined => {
  const addedVals: (readonly Val[])[] = [];
  const removedVals: (readonly Val[])[] = [];
  for (const [k, row] of afterRows) {
    if (!beforeRows.has(k)) {
      addedVals.push(row);
    }
  }
  for (const [k, row] of beforeRows) {
    if (!afterRows.has(k)) {
      removedVals.push(row);
    }
  }
  if (addedVals.length === 0 && removedVals.length === 0) {
    return undefined;
  }
  addedVals.sort((a, b) => valCmp(vArr(a), vArr(b)));
  removedVals.sort((a, b) => valCmp(vArr(a), vArr(b)));
  return {
    added: addedVals.map((row) => row.map(encodeWire)),
    removed: removedVals.map((row) => row.map(encodeWire)),
  };
};

const extractRulesMap = (
  db: DatalogEngine,
  ruleSources?: ReadonlyMap<string, JsonExpr>
): ReadonlyMap<string, JsonExpr> => {
  const out = new Map<string, JsonExpr>();
  const saved = saveDatabaseWithRules(db, ruleSources);
  if (Array.isArray(saved) && saved[0] === "begin") {
    for (let i = 1; i < saved.length; i += 1) {
      const stmt = saved[i];
      if (Array.isArray(stmt) && stmt[0] === "rule") {
        out.set(canonicalSortedJson(stmt), stmt);
      }
    }
  }
  return out;
};

/** Semantic diff between two Lion `DatalogEngine` databases (relations, rules, base facts, and optionally derived rows). */
export const diffDatabases = (
  before: DatalogEngine,
  after: DatalogEngine,
  options: {
    readonly afterRuleSources?: ReadonlyMap<string, JsonExpr>;
    readonly beforeRuleSources?: ReadonlyMap<string, JsonExpr>;
    readonly derived?: boolean;
  } = {}
): DatabaseDiff => {
  const beforeSnap = snapshotDatabase(before);
  const afterSnap = snapshotDatabase(after);

  const relNames = [
    ...new Set<string>([...before.schemas.keys(), ...after.schemas.keys()]),
  ].sort(keyCmp);

  const addedRels: string[] = [];
  const removedRels: string[] = [];
  const changedRels: RelationSchemaChange[] = [];

  for (const name of relNames) {
    const prev = before.schemas.get(name);
    const next = after.schemas.get(name);
    if (prev === undefined && next !== undefined) {
      addedRels.push(name);
    } else if (prev !== undefined && next === undefined) {
      removedRels.push(name);
    } else if (prev !== undefined && next !== undefined) {
      const bSchemas = prev.map(schemaToJson);
      const aSchemas = next.map(schemaToJson);
      if (canonicalSortedJson(bSchemas) !== canonicalSortedJson(aSchemas)) {
        changedRels.push({ after: aSchemas, before: bSchemas, name });
      }
    }
  }

  const beforeRules = extractRulesMap(before, options.beforeRuleSources);
  const afterRules = extractRulesMap(after, options.afterRuleSources);
  const rulesAdded = [...afterRules.entries()]
    .filter(([k]) => !beforeRules.has(k))
    .sort(([a], [b]) => keyCmp(a, b))
    .map(([, expr]) => expr);
  const rulesRemoved = [...beforeRules.entries()]
    .filter(([k]) => !afterRules.has(k))
    .sort(([a], [b]) => keyCmp(a, b))
    .map(([, expr]) => expr);

  const beforeBase = extractRowsByRelation(before, false);
  const afterBase = extractRowsByRelation(after, false);
  const factRelNames = [
    ...new Set<string>([
      ...relNames,
      ...beforeBase.keys(),
      ...afterBase.keys(),
    ]),
  ].sort(keyCmp);

  const facts: Record<string, RowDelta> = {};
  let factsAdded = 0;
  let factsRemoved = 0;
  const emptyMap = new Map<string, readonly Val[]>();

  for (const rel of factRelNames) {
    const delta = diffTupleMaps(
      beforeBase.get(rel) ?? emptyMap,
      afterBase.get(rel) ?? emptyMap
    );
    if (delta !== undefined) {
      facts[rel] = delta;
      factsAdded += delta.added.length;
      factsRemoved += delta.removed.length;
    }
  }

  let derived: Record<string, RowDelta> | undefined;
  let derivedAdded: number | undefined;
  let derivedRemoved: number | undefined;

  if (options.derived) {
    const beforeDer = extractRowsByRelation(before, true);
    const afterDer = extractRowsByRelation(after, true);
    const derRels = [
      ...new Set<string>([
        ...factRelNames,
        ...beforeDer.keys(),
        ...afterDer.keys(),
      ]),
    ].sort(keyCmp);
    derived = {};
    derivedAdded = 0;
    derivedRemoved = 0;
    for (const rel of derRels) {
      const delta = diffTupleMaps(
        beforeDer.get(rel) ?? emptyMap,
        afterDer.get(rel) ?? emptyMap
      );
      if (delta !== undefined) {
        derived[rel] = delta;
        derivedAdded += delta.added.length;
        derivedRemoved += delta.removed.length;
      }
    }
  }

  return {
    counts: {
      ...(derivedAdded === undefined ? {} : { derivedAdded }),
      ...(derivedRemoved === undefined ? {} : { derivedRemoved }),
      factsAdded,
      factsRemoved,
      relationsAdded: addedRels.length,
      relationsChanged: changedRels.length,
      relationsRemoved: removedRels.length,
      rulesAdded: rulesAdded.length,
      rulesRemoved: rulesRemoved.length,
    },
    ...(derived === undefined ? {} : { derived }),
    facts,
    merkle: {
      after: afterSnap.merkleRoot,
      before: beforeSnap.merkleRoot,
      identical: beforeSnap.merkleRoot === afterSnap.merkleRoot,
    },
    relations: {
      added: addedRels,
      changed: changedRels,
      removed: removedRels,
    },
    rules: {
      added: rulesAdded,
      removed: rulesRemoved,
    },
  };
};

/** Formats a semantic database diff as JSON or a GitHub-flavored Markdown PR summary. */
export const formatDiffCliOutput = (
  diff: Record<string, unknown>,
  opts: {
    readonly baseLabel?: string | undefined;
    readonly format: string;
    readonly headLabel?: string | undefined;
  }
): { readonly output: string } => {
  if (opts.format === "markdown") {
    const counts = (diff.counts ?? {}) as Readonly<Record<string, unknown>>;
    const base = opts.baseLabel ?? "base";
    const head = opts.headLabel ?? "head";
    const lines = [
      `## Lion Database Diff (${base} -> ${head})`,
      "",
      "| Metric | Added | Removed | Changed |",
      "| --- | ---: | ---: | ---: |",
      `| Facts | ${counts.factsAdded ?? 0} | ${counts.factsRemoved ?? 0} | 0 |`,
      `| Derived | ${counts.derivedAdded ?? 0} | ${counts.derivedRemoved ?? 0} | 0 |`,
      `| Relations | ${counts.relationsAdded ?? 0} | ${counts.relationsRemoved ?? 0} | ${counts.relationsChanged ?? 0} |`,
      `| Rules | ${counts.rulesAdded ?? 0} | ${counts.rulesRemoved ?? 0} | 0 |`,
    ];
    return { output: lines.join("\n") };
  }
  return { output: JSON.stringify(diff, null, 2) };
};
