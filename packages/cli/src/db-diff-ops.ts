/**
 * Structured ontology inspection (inspectDatabase) and semantic database diffing (diffDatabases) for @lionlang/cli.
 */

import { run } from "@lionlang/core/evaluation";
import {
  analyzeCalm,
  type CalmAnalysis,
  compareValues,
  discoverForeignKeys,
  type ForeignKeyEdge,
  headsOf,
  keyColumns,
  type LogicDatabase,
  mergeOption,
  relationMetadataOptions,
  render,
  schemaOf,
  valueKey,
  writtenRules,
} from "@lionlang/core/logic";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";

export interface DatabaseSummary {
  readonly calm: CalmAnalysis;
  readonly counts: {
    readonly facts: number;
    readonly invariants: number;
    readonly relations: number;
    readonly rules: number;
    readonly schemas: number;
  };
  readonly foreignKeys: readonly ForeignKeyEdge[];
  readonly invariants: readonly {
    readonly assert: "none" | "some";
    readonly goal: unknown;
  }[];
  readonly relations: readonly {
    readonly columns: readonly string[];
    readonly facts: number;
    readonly key?: readonly string[];
    readonly merge?: Record<string, unknown>;
    readonly name: string;
    readonly rows?: number;
    readonly rules: number;
  }[];
  readonly schemas: readonly {
    readonly name: string;
    readonly shape: unknown;
  }[];
}

interface RelationSpec {
  readonly columns: readonly string[];
  readonly key?: readonly string[];
  readonly merge?: Record<string, unknown>;
}

export interface RowDelta {
  readonly added: readonly (readonly unknown[])[];
  readonly removed: readonly (readonly unknown[])[];
}

export interface DatabaseDiff {
  readonly counts: {
    readonly definitionsAdded: number;
    readonly definitionsRemoved: number;
    readonly derivedAdded?: number;
    readonly derivedRemoved?: number;
    readonly factsAdded: number;
    readonly factsRemoved: number;
    readonly invariantsAdded: number;
    readonly invariantsRemoved: number;
    readonly relationsAdded: number;
    readonly relationsChanged: number;
    readonly relationsRemoved: number;
    readonly rulesAdded: number;
    readonly rulesRemoved: number;
    readonly schemasAdded: number;
    readonly schemasChanged: number;
    readonly schemasRemoved: number;
  };
  readonly definitions: {
    readonly added: readonly unknown[];
    readonly removed: readonly unknown[];
  };
  readonly derived?: Readonly<Record<string, RowDelta>>;
  readonly facts: Readonly<Record<string, RowDelta>>;
  readonly invariants: {
    readonly added: readonly {
      readonly assert: "none" | "some";
      readonly goal: unknown;
    }[];
    readonly removed: readonly {
      readonly assert: "none" | "some";
      readonly goal: unknown;
    }[];
  };
  readonly relations: {
    readonly added: readonly string[];
    readonly changed: readonly {
      readonly after: RelationSpec;
      readonly before: RelationSpec;
      readonly name: string;
    }[];
    readonly removed: readonly string[];
  };
  readonly rules: {
    readonly added: readonly unknown[];
    readonly removed: readonly unknown[];
  };
  readonly schemas: {
    readonly added: readonly string[];
    readonly changed: readonly string[];
    readonly removed: readonly string[];
  };
}

const ruleCountsByRelation = (
  store: LogicDatabase
): {
  readonly byRelation: ReadonlyMap<string, ReadonlySet<unknown>>;
  readonly total: number;
} => {
  const byRelation = new Map<string, Set<unknown>>();
  const allRules = new Set<unknown>();
  for (const rule of writtenRules(store.rules)) {
    if (rule.given) {
      continue;
    }
    allRules.add(rule.source);
    for (const head of headsOf(rule)) {
      const rName = head.relation.name;
      const set = byRelation.get(rName) ?? new Set<unknown>();
      set.add(rule.source);
      byRelation.set(rName, set);
    }
  }
  return { byRelation, total: allRules.size };
};

const derivedRowCount = (
  store: LogicDatabase,
  relation: Parameters<typeof mergeOption>[0]
): Effect.Effect<number, unknown> => {
  return Effect.map(
    run(
      ["query", [relation.name, ...relation.columns.map((_, at) => `?c${at}`)]],
      stdlib,
      { database: store }
    ),
    (found) => (Array.isArray(found) ? found.length : 0)
  );
};

const relationSpec = (
  relation: Parameters<typeof mergeOption>[0]
): RelationSpec => {
  const merge = mergeOption(relation);
  const out = {
    columns: relation.columns,
    ...relationMetadataOptions(relation),
  } as Record<string, unknown>;
  if (!(relation.key === undefined)) {
    out.key = keyColumns(relation).filter((col) => !(col === undefined));
  }
  if (!(merge === undefined)) {
    out.merge = merge;
  }
  return out as unknown as RelationSpec;
};

/** Structured ontology summary of a saved logic database. */
export const inspectDatabase = (
  store: LogicDatabase,
  options: { readonly derived?: boolean } = {}
): Effect.Effect<DatabaseSummary, unknown> => {
  return Effect.gen(function* () {
    const counts = ruleCountsByRelation(store);
    const sortedRelations = Array.from(store.relations.values()).sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    const relations = yield* Effect.forEach(sortedRelations, (relation) =>
      Effect.gen(function* () {
        const facts = store.facts.get(relation.name)?.size ?? 0;
        const merge = mergeOption(relation);
        const rows = options.derived
          ? yield* derivedRowCount(store, relation)
          : undefined;
        const entry = {
          columns: relation.columns,
          facts,
          name: relation.name,
          rules: counts.byRelation.get(relation.name)?.size ?? 0,
        } as Record<string, unknown>;
        if (!(relation.key === undefined)) {
          entry.key = keyColumns(relation).filter(
            (col) => !(col === undefined)
          );
        }
        if (!(merge === undefined)) {
          entry.merge = merge;
        }
        if (!(rows === undefined)) {
          entry.rows = rows;
        }
        return entry as unknown as DatabaseSummary["relations"][number];
      })
    );
    const totalFacts = relations.reduce((acc, item) => acc + item.facts, 0);
    const schemas = Array.from(store.schemas.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map((pair) => ({
        name: pair[0],
        shape: render(schemaOf(pair[1])?.definition),
      }));
    const invariants = store.invariants.map((inv) => ({
      assert: inv.assert,
      goal: render(inv.goal),
    }));
    return {
      calm: analyzeCalm(store),
      counts: {
        facts: totalFacts,
        invariants: invariants.length,
        relations: relations.length,
        rules: counts.total,
        schemas: schemas.length,
      },
      foreignKeys: discoverForeignKeys(store),
      invariants,
      relations,
      schemas,
    };
  });
};

const diffTupleMaps = (
  beforeRows: ReadonlyMap<string, readonly unknown[]>,
  afterRows: ReadonlyMap<string, readonly unknown[]>
): RowDelta | undefined => {
  const added = [] as (readonly unknown[])[];
  const removed = [] as (readonly unknown[])[];
  for (const entry of Array.from(afterRows.entries())) {
    if (!beforeRows.has(entry[0])) {
      added.push(entry[1]);
    }
  }
  for (const entry of Array.from(beforeRows.entries())) {
    if (!afterRows.has(entry[0])) {
      removed.push(entry[1]);
    }
  }
  if (added.length === 0 && removed.length === 0) {
    return undefined;
  }
  return {
    added: added.sort(compareValues),
    removed: removed.sort(compareValues),
  };
};

const baseRowsOf = (
  store: LogicDatabase,
  name: string
): ReadonlyMap<string, readonly unknown[]> => {
  const rows = new Map<string, readonly unknown[]>();
  const set = store.facts.get(name);
  if (!(set === undefined)) {
    for (const tuple of Array.from(set.values())) {
      rows.set(valueKey(tuple), tuple);
    }
  }
  return rows;
};

const derivedRowsOf = (
  store: LogicDatabase,
  name: string
): Effect.Effect<ReadonlyMap<string, readonly unknown[]>, unknown> => {
  const relation = store.relations.get(name);
  if (relation === undefined) {
    return Effect.succeed(new Map<string, readonly unknown[]>());
  }
  const vars = relation.columns.map((_, at) => `?c${at}`);
  return Effect.map(
    run(["find", ["array/make", ...vars], [relation.name, ...vars]], stdlib, {
      database: store,
    }),
    (found) => {
      const rows = new Map<string, readonly unknown[]>();
      if (Array.isArray(found)) {
        for (const tuple of found as readonly (readonly unknown[])[]) {
          rows.set(valueKey(tuple), tuple);
        }
      }
      return rows;
    }
  );
};

const definitionsMap = (store: LogicDatabase) =>
  new Map(
    [...store.definitions].map(([name, def]) => {
      const form = ["define", name, render(def.definition), { persist: true }];
      return [valueKey(form), form];
    })
  );

const userRulesMap = (store: LogicDatabase): ReadonlyMap<string, unknown> => {
  const map = new Map<string, unknown>();
  for (const rule of writtenRules(store.rules)) {
    if (!rule.given) {
      map.set(valueKey(rule.source), rule.source);
    }
  }
  return map;
};

const invariantsMap = (
  store: LogicDatabase
): ReadonlyMap<
  string,
  { readonly assert: "none" | "some"; readonly goal: unknown }
> => {
  const map = new Map<
    string,
    { readonly assert: "none" | "some"; readonly goal: unknown }
  >();
  for (const inv of store.invariants) {
    const entry = { assert: inv.assert, goal: render(inv.goal) };
    map.set(valueKey(entry), entry);
  }
  return map;
};

const diffRelations = (
  before: LogicDatabase,
  after: LogicDatabase,
  names: readonly string[]
): DatabaseDiff["relations"] => {
  const added = [] as string[];
  const removed = [] as string[];
  const changed = [] as {
    readonly after: RelationSpec;
    readonly before: RelationSpec;
    readonly name: string;
  }[];
  for (const name of names) {
    const prev = before.relations.get(name);
    const next = after.relations.get(name);
    if (prev === undefined && !(next === undefined)) {
      added.push(name);
    } else if (!(prev === undefined) && next === undefined) {
      removed.push(name);
    } else if (!(prev === undefined || next === undefined)) {
      const beforeSpec = relationSpec(prev);
      const afterSpec = relationSpec(next);
      if (valueKey(beforeSpec) !== valueKey(afterSpec)) {
        changed.push({ after: afterSpec, before: beforeSpec, name });
      }
    }
  }
  return { added, changed, removed };
};

const diffSchemas = (
  before: LogicDatabase,
  after: LogicDatabase
): DatabaseDiff["schemas"] => {
  const names = Array.from(
    new Set<string>([...before.schemas.keys(), ...after.schemas.keys()])
  ).sort();
  const added = [] as string[];
  const removed = [] as string[];
  const changed = [] as string[];
  for (const name of names) {
    const prev = before.schemas.get(name);
    const next = after.schemas.get(name);
    if (prev === undefined && !(next === undefined)) {
      added.push(name);
    } else if (!(prev === undefined) && next === undefined) {
      removed.push(name);
    } else if (
      !(prev === undefined || next === undefined) &&
      valueKey(render(schemaOf(prev)?.definition)) !==
        valueKey(render(schemaOf(next)?.definition))
    ) {
      changed.push(name);
    }
  }
  return { added, changed, removed };
};

const diffEntries = <T>(
  prev: ReadonlyMap<string, T>,
  next: ReadonlyMap<string, T>
): { readonly added: readonly T[]; readonly removed: readonly T[] } => {
  return {
    added: Array.from(next.entries())
      .filter((pair) => !prev.has(pair[0]))
      .map((pair) => pair[1])
      .sort(compareValues),
    removed: Array.from(prev.entries())
      .filter((pair) => !next.has(pair[0]))
      .map((pair) => pair[1])
      .sort(compareValues),
  };
};

const diffBaseFacts = (
  before: LogicDatabase,
  after: LogicDatabase,
  names: readonly string[]
): {
  readonly added: number;
  readonly facts: Readonly<Record<string, RowDelta>>;
  readonly removed: number;
} => {
  const facts = {} as Record<string, RowDelta>;
  let added = 0;
  let removed = 0;
  for (const name of names) {
    const delta = diffTupleMaps(
      baseRowsOf(before, name),
      baseRowsOf(after, name)
    );
    if (!(delta === undefined)) {
      facts[name] = delta;
      added += delta.added.length;
      removed += delta.removed.length;
    }
  }
  return { added, facts, removed };
};

const diffDerivedRows = (
  before: LogicDatabase,
  after: LogicDatabase,
  names: readonly string[]
): Effect.Effect<
  {
    readonly added: number;
    readonly derived: Readonly<Record<string, RowDelta>>;
    readonly removed: number;
  },
  unknown
> => {
  return Effect.gen(function* () {
    const derived = {} as Record<string, RowDelta>;
    let added = 0;
    let removed = 0;
    for (const name of names) {
      const bRows = yield* derivedRowsOf(before, name);
      const aRows = yield* derivedRowsOf(after, name);
      const delta = diffTupleMaps(bRows, aRows);
      if (!(delta === undefined)) {
        derived[name] = delta;
        added += delta.added.length;
        removed += delta.removed.length;
      }
    }
    return { added, derived, removed };
  });
};

/** Semantic diff between two Lion databases (ontology, rules, invariants, facts, and optionally derived rows). */
export const diffDatabases = (
  before: LogicDatabase,
  after: LogicDatabase,
  options: { readonly derived?: boolean } = {}
): Effect.Effect<DatabaseDiff, unknown> => {
  return Effect.gen(function* () {
    const relationNames = Array.from(
      new Set<string>([...before.relations.keys(), ...after.relations.keys()])
    ).sort();
    const relations = diffRelations(before, after, relationNames);
    const schemas = diffSchemas(before, after);
    const definitions = diffEntries(
      definitionsMap(before),
      definitionsMap(after)
    );
    const rules = diffEntries(userRulesMap(before), userRulesMap(after));
    const invariants = diffEntries(invariantsMap(before), invariantsMap(after));
    const base = diffBaseFacts(before, after, relationNames);
    const derived = options.derived
      ? yield* diffDerivedRows(before, after, relationNames)
      : undefined;
    const counts = {
      definitionsAdded: definitions.added.length,
      definitionsRemoved: definitions.removed.length,
      factsAdded: base.added,
      factsRemoved: base.removed,
      invariantsAdded: invariants.added.length,
      invariantsRemoved: invariants.removed.length,
      relationsAdded: relations.added.length,
      relationsChanged: relations.changed.length,
      relationsRemoved: relations.removed.length,
      rulesAdded: rules.added.length,
      rulesRemoved: rules.removed.length,
      schemasAdded: schemas.added.length,
      schemasChanged: schemas.changed.length,
      schemasRemoved: schemas.removed.length,
    } as Record<string, unknown>;
    const out = {
      counts,
      definitions,
      facts: base.facts,
      invariants,
      relations,
      rules,
      schemas,
    } as Record<string, unknown>;
    if (!(derived === undefined)) {
      out.derived = derived.derived;
      counts.derivedAdded = derived.added;
      counts.derivedRemoved = derived.removed;
    }
    return out as unknown as DatabaseDiff;
  });
};

/** Formats a semantic database diff as JSON or Markdown summary. */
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
      `| Definitions | ${counts.definitionsAdded ?? 0} | ${counts.definitionsRemoved ?? 0} | 0 |`,
      `| Facts | ${counts.factsAdded ?? 0} | ${counts.factsRemoved ?? 0} | 0 |`,
      `| Derived | ${counts.derivedAdded ?? 0} | ${counts.derivedRemoved ?? 0} | 0 |`,
      `| Relations | ${counts.relationsAdded ?? 0} | ${counts.relationsRemoved ?? 0} | ${counts.relationsChanged ?? 0} |`,
      `| Rules | ${counts.rulesAdded ?? 0} | ${counts.rulesRemoved ?? 0} | 0 |`,
      `| Schemas | ${counts.schemasAdded ?? 0} | ${counts.schemasRemoved ?? 0} | ${counts.schemasChanged ?? 0} |`,
      `| Invariants | ${counts.invariantsAdded ?? 0} | ${counts.invariantsRemoved ?? 0} | 0 |`,
    ];
    return { output: lines.join("\n") };
  }
  return { output: JSON.stringify(diff, null, 2) };
};
