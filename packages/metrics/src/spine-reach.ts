/**
 * Out-of-core `LsmSpine` reach-map store for `bun run affected`:
 * indexes `reached_file(file, test)`, `reached_fn(file, fn, test)`, and
 * `reached_pkg(pkg, test)` into Prolly-backed `LsmSpine` relations and queries
 * affected tests using Lion's iterative semi-join pushdown without hydrating
 * spilled spines into memory (`hydratedSpines.size === 0`).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { ObjectStoreBlockStore } from "@lionlang/core/logic/object-store";
import { type BlockStore, MemoryBlockStore } from "@lionlang/core/logic/prolly";
import {
  type LsmSpine,
  loadSpineFromObjectStore,
  saveSpineToObjectStore,
  spillRelation,
} from "@lionlang/core/logic/spine";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { FsObjectStore } from "../../cli/src/storage.ts";
import type { ReachMap } from "./affected.ts";

export interface ReachTestMeta {
  readonly package: string;
  readonly seconds: number;
  readonly test: string;
}

export interface SpilledReachIndex {
  readonly blockStore: BlockStore;
  readonly commit?: string;
  readonly db: LogicDatabase;
  readonly fingerprint?: string;
  readonly repoTests: readonly string[];
  readonly spilledRelations: readonly string[];
  readonly testsMeta?: readonly ReachTestMeta[];
}

/** Deterministic content fingerprint of a `ReachMap` (commit + sorted test reach entries). */
export const mapFingerprint = (map: ReachMap): string => {
  const sorted = [...map.tests].sort(
    (a, b) => Number(a.test > b.test) - Number(a.test < b.test)
  );
  return createHash("sha256")
    .update(JSON.stringify({ commit: map.commit, tests: sorted }))
    .digest("hex");
};

/** Returns true iff a persisted `LsmSpine` index matches `map`'s commit and content fingerprint. */
export const isSpilledIndexFresh = (
  index: Pick<SpilledReachIndex, "commit" | "fingerprint"> | undefined,
  map: ReachMap
): boolean =>
  index !== undefined &&
  index.commit === map.commit &&
  index.fingerprint !== undefined &&
  index.fingerprint === mapFingerprint(map);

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

    return {
      blockStore,
      commit: map.commit,
      db,
      fingerprint: mapFingerprint(map),
      repoTests,
      spilledRelations,
      testsMeta: map.tests.map((t) => ({
        package: t.package,
        seconds: t.seconds,
        test: t.test,
      })),
    };
  });

const META_FILE = "meta.json";

interface PersistedReachMeta {
  readonly commit: string;
  readonly fingerprint?: string;
  readonly repoTests: readonly string[];
  readonly spilledRelations: readonly string[];
  readonly testsMeta: readonly ReachTestMeta[];
}

/**
 * Builds and persists a `ReachMap` as on-disk Prolly-backed `LsmSpine` files
 * under `dir` (`blocks/`, `spines/*.json`, and `meta.json`) via `FsObjectStore`.
 */
export const saveSpilledReachIndex = (
  map: ReachMap,
  dir: string,
  options: { readonly memtableLimit?: number } = {}
): Effect.Effect<SpilledReachIndex, unknown> =>
  Effect.gen(function* () {
    mkdirSync(dir, { recursive: true });
    const objectStore = new FsObjectStore(dir);
    const blockStore = new ObjectStoreBlockStore(objectStore, "blocks/");
    const index = yield* buildSpilledReachIndex(map, {
      blockStore,
      ...(options.memtableLimit === undefined
        ? {}
        : { memtableLimit: options.memtableLimit }),
    });
    for (const rel of index.spilledRelations) {
      const spine = index.db.spines.get(rel) as LsmSpine | undefined;
      if (spine !== undefined) {
        yield* saveSpineToObjectStore(spine, objectStore, `spines/${rel}.json`);
      }
    }
    const meta: PersistedReachMeta = {
      commit: map.commit,
      ...(index.fingerprint === undefined
        ? {}
        : { fingerprint: index.fingerprint }),
      repoTests: index.repoTests,
      spilledRelations: index.spilledRelations,
      testsMeta: index.testsMeta ?? [],
    };
    writeFileSync(join(dir, META_FILE), `${JSON.stringify(meta, null, 2)}\n`);
    return index;
  });

/**
 * Cold-loads a persisted on-disk `LsmSpine` reach index from `dir` in O(1)
 * without reading `out/reach/map.json` or hydrating any spilled spine.
 */
export const loadSpilledReachIndex = (
  dir: string
): Effect.Effect<SpilledReachIndex | undefined, unknown> =>
  Effect.gen(function* () {
    const metaPath = join(dir, META_FILE);
    if (!existsSync(metaPath)) {
      return undefined;
    }
    const meta = JSON.parse(
      readFileSync(metaPath, "utf8")
    ) as PersistedReachMeta;
    const objectStore = new FsObjectStore(dir);
    const blockStore = new ObjectStoreBlockStore(objectStore, "blocks/");
    const db = new LogicDatabase();
    yield* run(["begin", ...REACH_SCHEMA], stdlib, { database: db });
    for (const rel of meta.spilledRelations) {
      const spine = yield* loadSpineFromObjectStore(
        objectStore,
        `spines/${rel}.json`
      );
      if (spine !== undefined) {
        db.spines.set(rel, spine);
      }
    }
    return {
      blockStore,
      commit: meta.commit,
      db,
      ...(meta.fingerprint === undefined
        ? {}
        : { fingerprint: meta.fingerprint }),
      repoTests: meta.repoTests,
      spilledRelations: meta.spilledRelations,
      testsMeta: meta.testsMeta,
    };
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
