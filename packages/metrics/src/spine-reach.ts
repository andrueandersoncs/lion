/**
 * Out-of-core `LsmSpine` reach-map store for `bun run affected`:
 * indexes `reached_file(file, test)`, `reached_fn(file, fn, test)`, and
 * `reached_pkg(pkg, test)` into Prolly-backed `LsmSpine` relations and queries
 * affected tests using Lion's iterative semi-join pushdown without hydrating
 * spilled spines into memory (`hydratedSpines.size === 0`).
 */
import { Effect } from "effect";
import { run } from "../../core/src/evaluation/evaluate.ts";
import { LogicDatabase } from "../../core/src/logic/database.ts";
import {
  type BlockStore,
  MemoryBlockStore,
} from "../../core/src/logic/prolly.ts";
import { spillRelation } from "../../core/src/logic/spine.ts";
import { stdlib } from "../../core/src/modules/index.ts";
import type { ReachMap } from "./affected.ts";

export interface SpilledReachIndex {
  readonly blockStore: BlockStore;
  readonly db: LogicDatabase;
  readonly repoTests: readonly string[];
  readonly spilledRelations: readonly string[];
}

export interface SpilledReachResult {
  readonly hydratedSpines: number;
  readonly tests: readonly string[];
}

const q = (s: string): readonly ["quote", string] => ["quote", s];

const REACH_SCHEMA: readonly unknown[] = [
  [
    "relation",
    "reached_file",
    ["file", "test"],
    {
      certified: true,
      description: "Source file executed or read by a test file",
    },
  ],
  [
    "relation",
    "reached_fn",
    ["file", "fn", "test"],
    {
      certified: true,
      description: "Named function executed by a test file",
    },
  ],
  [
    "relation",
    "reached_pkg",
    ["pkg", "test"],
    {
      certified: true,
      description: "Package reached by a test file",
    },
  ],
];

const collectReachFacts = (map: ReachMap) => {
  const facts: unknown[] = [];
  const repoTests: string[] = [];
  for (const entry of map.tests) {
    if (entry.repository) {
      repoTests.push(entry.test);
    }
    for (const file of entry.reaches) {
      facts.push(["reached_file", q(file), q(entry.test)]);
    }
    for (const pkg of entry.packages) {
      facts.push(["reached_pkg", q(pkg), q(entry.test)]);
    }
    for (const [file, fn] of entry.functions ?? []) {
      facts.push(["reached_fn", q(file), q(fn), q(entry.test)]);
    }
  }
  return { facts, repoTests: [...new Set(repoTests)].sort() };
};

/**
 * Indexes a `ReachMap` into a `LogicDatabase` and spills its reach relations
 * into out-of-core `LsmSpine` trees keyed on `(file, ...)` / `(pkg, ...)` so
 * changed-file semi-joins stream directly from Prolly blocks.
 */
export const buildSpilledReachIndex = (
  map: ReachMap,
  options: {
    readonly blockStore?: BlockStore;
    readonly memtableLimit?: number;
  } = {}
): Effect.Effect<SpilledReachIndex, unknown> =>
  Effect.gen(function* () {
    const blockStore = options.blockStore ?? new MemoryBlockStore();
    const memtableLimit = options.memtableLimit ?? 32;
    const db = new LogicDatabase();
    const { facts, repoTests } = collectReachFacts(map);
    const setup: unknown[] = [
      "begin",
      ...REACH_SCHEMA,
      ...(facts.length > 0 ? [["fact", ...facts]] : []),
    ];
    yield* run(setup, stdlib, { database: db });

    const spilledRelations: string[] = [];
    for (const rel of ["reached_file", "reached_fn", "reached_pkg"]) {
      if ((db.facts.get(rel)?.size ?? 0) > 0) {
        yield* spillRelation(db, rel, blockStore, { memtableLimit });
        spilledRelations.push(rel);
      }
    }

    return { blockStore, db, repoTests, spilledRelations };
  });

const addHits = (
  db: LogicDatabase,
  goal: unknown,
  picked: Set<string>
): Effect.Effect<void, unknown> =>
  Effect.map(run(["find", "?t", goal], stdlib, { database: db }), (hits) => {
    for (const test of hits as string[]) {
      picked.add(test);
    }
  });

/**
 * Finds tests reaching any of `changedFiles` (or `changedFunctions` when given)
 * by running a Lion `in` + semi-join query pushed straight into `LsmSpine`
 * without hydrating any spilled spine into memory.
 */
export const querySpilledAffected = (
  index: SpilledReachIndex,
  query: {
    readonly files: readonly string[];
    readonly functions?: readonly (readonly [string, string])[];
    readonly packages?: readonly string[];
  }
): Effect.Effect<SpilledReachResult, unknown> =>
  Effect.gen(function* () {
    const picked = new Set<string>(index.repoTests);

    if (query.files.length > 0) {
      yield* addHits(
        index.db,
        [
          "and",
          ["in", "?f", ["quote", [...query.files]]],
          ["reached_file", "?f", "?t"],
        ],
        picked
      );
    }

    for (const [file, fn] of query.functions ?? []) {
      yield* addHits(
        index.db,
        [
          "and",
          ["=", "?f", q(file)],
          ["=", "?fn", q(fn)],
          ["reached_fn", "?f", "?fn", "?t"],
        ],
        picked
      );
    }

    if (query.packages !== undefined && query.packages.length > 0) {
      yield* addHits(
        index.db,
        [
          "and",
          ["in", "?p", ["quote", [...query.packages]]],
          ["reached_pkg", "?p", "?t"],
        ],
        picked
      );
    }

    return {
      hydratedSpines: index.db.hydratedSpines.size,
      tests: [...picked].sort(),
    };
  });
