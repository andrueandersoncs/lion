/**
 * Out-of-core `LsmSpine` reach-map store for `bun run affected`: indexes `reached_file(file, test)`, `reached_fn(file, fn, test)`, and `reached_pkg(pkg, test)` into Prolly-backed `LsmSpine` relations and queries affected tests using Lion's iterative semi-join pushdown without hydrating spilled spines into memory (`hydratedSpines.size === 0`).
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FsObjectStore } from "@lionlang/cli/storage";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { ObjectStoreBlockStore } from "@lionlang/core/logic/object-store";
import {
  type BlockStore,
  MemoryBlockStore,
  type ProllyOptions,
} from "@lionlang/core/logic/prolly";
import {
  type LsmSpine,
  loadSpineFromObjectStore,
  saveSpineToObjectStore,
  spillRelation,
} from "@lionlang/core/logic/spine";
import { valueKey } from "@lionlang/core/logic/terms";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  matchesRepositoryScope,
  READS_SCOPE_MAP,
  type ReachMap,
  RUNS_PROBES_TESTS,
} from "./affected.ts";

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

export interface SpilledReachResult {
  readonly hydratedSpines: number;
  readonly tests: readonly string[];
}

interface PersistedReachMeta {
  readonly commit: string;
  readonly fingerprint?: string;
  readonly repoTests: readonly string[];
  readonly spilledRelations: readonly string[];
  readonly testsMeta: readonly ReachTestMeta[];
}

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
    { certified: true, description: "Named function executed by a test file" },
  ],
  [
    "relation",
    "reached_pkg",
    ["pkg", "test"],
    { certified: true, description: "Package reached by a test file" },
  ],
];

export const DEFAULT_REACH_MEMTABLE_LIMIT = 4096;

export const DEFAULT_REACH_PROLLY_OPTIONS: ProllyOptions = {
  minChunkEntries: 128,
  targetChunkEntries: 512,
};

const META_FILE = "meta.json";

export const mapFingerprint = (map: ReachMap): string => {
  const sorted = [...map.tests].sort(
    (a, b) => Number(a.test > b.test) - Number(a.test < b.test)
  );
  return createHash("sha256")
    .update(JSON.stringify({ commit: map.commit, tests: sorted }))
    .digest("hex");
};

export const isSpilledIndexFresh = (
  index: Pick<SpilledReachIndex, "commit" | "fingerprint"> | undefined,
  map: ReachMap
): boolean =>
  index !== undefined &&
  index.commit === map.commit &&
  index.fingerprint !== undefined &&
  index.fingerprint === mapFingerprint(map);

const q = (s: string): readonly ["quote", string] => ["quote", s];

const populateReachFacts = (db: LogicDatabase, map: ReachMap): string[] => {
  const fileSet = db.facts.get("reached_file");
  const fnSet = db.facts.get("reached_fn");
  const pkgSet = db.facts.get("reached_pkg");
  const repoTests = [] as string[];
  for (const entry of map.tests) {
    if (entry.repository) {
      repoTests.push(entry.test);
    }
    if (fileSet !== undefined) {
      for (const file of entry.reaches) {
        const tuple = [file, entry.test] as const;
        fileSet.addKeyed(valueKey(tuple), tuple);
      }
    }
    if (pkgSet !== undefined) {
      for (const pkg of entry.packages) {
        const tuple = [pkg, entry.test] as const;
        pkgSet.addKeyed(valueKey(tuple), tuple);
      }
    }
    if (fnSet !== undefined) {
      for (const __item0 of entry.functions ?? []) {
        const file = __item0[0];
        const fn = __item0[1];
        const tuple = [file, fn, entry.test] as const;
        fnSet.addKeyed(valueKey(tuple), tuple);
      }
    }
  }
  return [...new Set(repoTests)].sort();
};

export const buildSpilledReachIndex = (
  map: ReachMap,
  options: {
    readonly blockStore?: BlockStore;
    readonly memtableLimit?: number;
    readonly prollyOptions?: ProllyOptions;
  } = {}
): Effect.Effect<SpilledReachIndex, unknown> =>
  Effect.gen(function* () {
    const blockStore = options.blockStore ?? new MemoryBlockStore();
    const prollyOptions = options.prollyOptions ?? DEFAULT_REACH_PROLLY_OPTIONS;
    const db = new LogicDatabase();
    yield* run(["begin", ...REACH_SCHEMA], stdlib, { database: db });
    const repoTests = populateReachFacts(db, map);
    const spilledRelations = [] as string[];
    for (const rel of ["reached_file", "reached_fn", "reached_pkg"]) {
      const rowCount = db.facts.get(rel)?.size ?? 0;
      if (rowCount > 0) {
        const memtableLimit =
          options.memtableLimit ??
          Math.max(DEFAULT_REACH_MEMTABLE_LIMIT, rowCount);
        yield* spillRelation(db, rel, blockStore, {
          memtableLimit,
          prollyOptions,
        });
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

export const saveSpilledReachIndex = (
  map: ReachMap,
  dir: string,
  options: {
    readonly memtableLimit?: number;
    readonly prollyOptions?: ProllyOptions;
  } = {}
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
      ...(options.prollyOptions === undefined
        ? {}
        : { prollyOptions: options.prollyOptions }),
    });
    for (const rel of index.spilledRelations) {
      const spine = index.db.spines.get(rel) as LsmSpine | undefined;
      if (spine !== undefined) {
        yield* saveSpineToObjectStore(spine, objectStore, `spines/${rel}.json`);
      }
    }
    const meta = {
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

const repoTestMatches = (
  test: string,
  files: readonly string[],
  probePaths: readonly string[] | undefined
): boolean => {
  if (files.length === 0) {
    return false;
  }
  const staticScopes = READS_SCOPE_MAP.get(test);
  const runsProbes = RUNS_PROBES_TESTS.has(test);
  if (
    (staticScopes === undefined && !runsProbes) ||
    (runsProbes && probePaths === undefined)
  ) {
    return true;
  }
  const allScopes = [
    ...(staticScopes ?? []),
    ...(runsProbes ? (probePaths ?? []) : []),
  ];
  return files.some((file) =>
    allScopes.some((scope) => matchesRepositoryScope(file, scope))
  );
};

export const querySpilledAffected = (
  index: SpilledReachIndex,
  query: {
    readonly files: readonly string[];
    readonly functions?: readonly (readonly [string, string])[];
    readonly packages?: readonly string[];
    readonly probePaths?: readonly string[];
  }
): Effect.Effect<SpilledReachResult, unknown> =>
  Effect.gen(function* () {
    const changedFiles = [
      ...new Set([
        ...query.files,
        ...(query.functions ?? []).map((__p0) => {
          const file = __p0[0];
          return file;
        }),
      ]),
    ];
    const picked = new Set<string>(
      index.repoTests.filter((test) =>
        repoTestMatches(test, changedFiles, query.probePaths)
      )
    );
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
    for (const __item2 of query.functions ?? []) {
      const file = __item2[0];
      const fn = __item2[1];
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
