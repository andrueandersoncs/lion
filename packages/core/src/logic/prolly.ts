/**
 * Content-addressed Prolly B-tree providing deterministic chunking, O(log N) mutations/lookups/counts, reverse scans, BFS warming, structural sharing, and O(diff) tree diffs.
 */

import { Effect } from "effect";
import { errorMessage, type LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { decodeWire } from "@/evaluation/wire";
import type { LogicDatabase } from "@/logic/database";
import { canonicalWireJson } from "@/logic/envelope";
import { CachedBlockStore } from "@/logic/prolly-cache";
import { compareKeys } from "@/logic/prolly-kernel";
import { applyProllyMutationsLocal } from "@/logic/prolly-ops";
import {
  assembleProllyRoot,
  type BlockStore,
  chunkProllyLevel,
  type ExtractedProllyFacts,
  findChildIndex,
  isKeyBelowRange,
  isKeyPastRange,
  type ProllyBlockFetcher,
  type ProllyDiff,
  type ProllyDiffEntry,
  type ProllyEntry,
  type ProllyInternalNode,
  type ProllyMutation,
  type ProllyNode,
  type ProllyOptions,
  type ProllyPointer,
  type ProllyRangeOptions,
  type ProllyRoot,
  type ProllySyncResult,
  prollyOpError,
  readProllyNode,
  resolveProllyBounds,
  verifyProllyBlock,
} from "@/logic/prolly-store";
import {
  databaseSnapshotParts,
  loadDatabase,
  type SnapshotOptions,
  snapshotWriter,
} from "@/logic/snapshot";
import { valueKey, write } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export {
  type BlockCachePolicy,
  type BlockCacheStats,
  CachedBlockStore,
  type CachedBlockStoreOptions,
  MemoryBlockStore,
  TieredBlockStore,
  type TieredBlockStoreOptions,
} from "@/logic/prolly-cache";
export {
  type BlockStore,
  type ExtractedProllyFacts,
  hashProllyNode,
  type ProllyBlockFetcher,
  type ProllyDiff,
  type ProllyDiffEntry,
  type ProllyEntry,
  type ProllyInternalNode,
  type ProllyLeafNode,
  type ProllyMutation,
  type ProllyNode,
  type ProllyOptions,
  type ProllyPointer,
  type ProllyRangeOptions,
  type ProllyRoot,
  type ProllySyncResult,
  prollyOpError,
  verifyProllyBlock,
} from "@/logic/prolly-store";
export {
  countProllyRange,
  type ProllyWarmOptions,
  type ProllyWarmReport,
  warmProllyRoots,
  warmProllyTree,
} from "@/logic/prolly-warm";

interface DiffAcc {
  readonly afterLeaves: ProllyEntry[];
  readonly beforeLeaves: ProllyEntry[];
  readonly store: BlockStore;
}

const dedupSortEntries = (entries: readonly ProllyEntry[]): ProllyEntry[] => {
  const merged = new Map<string, string>();
  for (const entry of entries) {
    merged.set(entry.key, entry.value);
  }
  return [...merged.entries()]
    .sort(([a], [b]) => compareKeys(a, b))
    .map(([key, value]) => ({ key, value }));
};

/** Builds a history-independent content-addressed Prolly tree from `entries` and stores its immutable chunks in `store`. */
export const buildProllyTree = (
  entries: readonly ProllyEntry[],
  store: BlockStore,
  options: ProllyOptions = {}
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    const { minChunk, target } = resolveProllyBounds(options);
    const sorted = dedupSortEntries(entries);
    const leaves =
      sorted.length === 0
        ? []
        : yield* chunkProllyLevel(
            sorted,
            0,
            store,
            minChunk,
            target,
            (entry) => entry.key,
            () => 1,
            (chunk) => ({ entries: chunk, kind: "leaf" })
          );
    return yield* assembleProllyRoot(leaves, store, minChunk, target);
  });

const searchLeaf = (
  entries: readonly ProllyEntry[],
  key: string
): string | undefined => {
  let lo = 0;
  let hi = entries.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const item = entries[mid];
    if (item === undefined) {
      return undefined;
    }
    const cmp = compareKeys(item.key, key);
    if (cmp === 0) {
      return item.value;
    }
    if (cmp < 0) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return undefined;
};

/** Looks up a single key in O(log N) blocks using binary search at every internal and leaf node. */
export const getProllyEntry = (
  root: ProllyRoot,
  key: string,
  store: BlockStore
): Effect.Effect<string | undefined, LogicError> =>
  Effect.gen(function* () {
    let hash = root.hash;
    for (;;) {
      const node = yield* readProllyNode(hash, store);
      if (node.kind === "leaf") {
        return searchLeaf(node.entries, key);
      }
      const idx = findChildIndex(node.children, key);
      const child = node.children[idx];
      if (child === undefined) {
        return undefined;
      }
      hash = child.hash;
    }
  });

/** Reads every key-value entry in sorted key order. */
export const readProllyEntries = (
  root: ProllyRoot,
  store: BlockStore
): Effect.Effect<readonly ProllyEntry[], LogicError> =>
  scanProllyRange(root, store);

const walkBlockHashes = (
  hash: string,
  store: BlockStore,
  visited: Set<string>
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (visited.has(hash)) {
      return;
    }
    visited.add(hash);
    const node = yield* store.get(hash);
    if (node === undefined || node.kind === "leaf") {
      return;
    }
    for (const child of node.children) {
      yield* walkBlockHashes(child.hash, store, visited);
    }
  });

/** Collects every content-addressed block hash reachable from `root` into `visited` (skipping subtrees already marked). Used by mark-and-sweep GC. */
export const collectProllyBlockHashes = (
  root: ProllyRoot,
  store: BlockStore,
  visited = new Set<string>()
): Effect.Effect<ReadonlySet<string>, LogicError> =>
  Effect.map(walkBlockHashes(root.hash, store, visited), () => visited);

const atRangeLimit = (
  options: ProllyRangeOptions | undefined,
  count: number
): boolean => options?.limit !== undefined && count >= options.limit;

const collectLeafForward = (
  entries: readonly ProllyEntry[],
  options: ProllyRangeOptions | undefined,
  out: ProllyEntry[]
): void => {
  if (options === undefined) {
    out.push(...entries);
    return;
  }
  for (const entry of entries) {
    if (atRangeLimit(options, out.length)) {
      return;
    }
    if (isKeyBelowRange(entry.key, options)) {
      continue;
    }
    if (isKeyPastRange(entry.key, options)) {
      return;
    }
    out.push(entry);
  }
};

const collectLeafReverse = (
  entries: readonly ProllyEntry[],
  options: ProllyRangeOptions | undefined,
  out: ProllyEntry[]
): void => {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (atRangeLimit(options, out.length)) {
      return;
    }
    const entry = entries[i] as ProllyEntry;
    if (options !== undefined && isKeyPastRange(entry.key, options)) {
      continue;
    }
    if (options !== undefined && isKeyBelowRange(entry.key, options)) {
      return;
    }
    out.push(entry);
  }
};

const collectRangeForward = (
  hash: string,
  store: BlockStore,
  options: ProllyRangeOptions | undefined,
  out: ProllyEntry[]
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (atRangeLimit(options, out.length)) {
      return;
    }
    const node = yield* readProllyNode(hash, store);
    if (node.kind === "leaf") {
      collectLeafForward(node.entries, options, out);
      return;
    }
    const lowerKey = options?.startKey ?? options?.prefix;
    const startIdx =
      lowerKey === undefined ? 0 : findChildIndex(node.children, lowerKey);
    for (let i = startIdx; i < node.children.length; i += 1) {
      if (atRangeLimit(options, out.length)) {
        return;
      }
      const child = node.children[i] as ProllyPointer;
      if (options !== undefined && isKeyBelowRange(child.maxKey, options)) {
        continue;
      }
      yield* collectRangeForward(child.hash, store, options, out);
      if (options !== undefined && isKeyPastRange(child.maxKey, options)) {
        return;
      }
    }
  });

const collectRangeReverse = (
  hash: string,
  store: BlockStore,
  options: ProllyRangeOptions | undefined,
  out: ProllyEntry[]
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (atRangeLimit(options, out.length)) {
      return;
    }
    const node = yield* readProllyNode(hash, store);
    if (node.kind === "leaf") {
      collectLeafReverse(node.entries, options, out);
      return;
    }
    let endIdx = node.children.length - 1;
    if (options?.endKey !== undefined) {
      endIdx = Math.min(endIdx, findChildIndex(node.children, options.endKey));
    }
    for (let i = endIdx; i >= 0; i -= 1) {
      if (atRangeLimit(options, out.length)) {
        return;
      }
      const child = node.children[i] as ProllyPointer;
      if (options !== undefined && isKeyBelowRange(child.maxKey, options)) {
        return;
      }
      yield* collectRangeReverse(child.hash, store, options, out);
    }
  });

/** Scans entries within `[startKey, endKey)` or matching `prefix` (forward or reverse) in O(log N + K) blocks by pruning subtrees outside the requested key bounds. */
export const scanProllyRange = (
  root: ProllyRoot,
  store: BlockStore,
  options?: ProllyRangeOptions
): Effect.Effect<readonly ProllyEntry[], LogicError> =>
  Effect.gen(function* () {
    const out: ProllyEntry[] = [];
    if (options?.reverse) {
      yield* collectRangeReverse(root.hash, store, options, out);
    } else {
      yield* collectRangeForward(root.hash, store, options, out);
    }
    return out;
  });

/** Applies a batch of key inserts, updates, and deletes in O(k log N) blocks while maintaining history-independent chunking identical to `buildProllyTree`. */
export const applyProllyMutations = (
  root: ProllyRoot,
  mutations: readonly ProllyMutation[],
  store: BlockStore,
  options: ProllyOptions = {}
): Effect.Effect<ProllyRoot, LogicError> =>
  applyProllyMutationsLocal(root, mutations, store, options);

const compareOptionalPtrs = (
  pA: ProllyPointer | undefined,
  pB: ProllyPointer | undefined
): number => {
  if (pA === undefined) {
    return 1;
  }
  if (pB === undefined) {
    return -1;
  }
  return compareKeys(pA.maxKey, pB.maxKey);
};

const collectDifferingInternal = (
  nodeA: ProllyInternalNode,
  nodeB: ProllyInternalNode,
  acc: DiffAcc
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    const aHashes = new Set(nodeA.children.map((ptr) => ptr.hash));
    const shared = new Set(
      nodeB.children
        .filter((ptr) => aHashes.has(ptr.hash))
        .map((ptr) => ptr.hash)
    );
    const remA = nodeA.children.filter((ptr) => !shared.has(ptr.hash));
    const remB = nodeB.children.filter((ptr) => !shared.has(ptr.hash));
    let i = 0;
    let j = 0;
    while (i < remA.length || j < remB.length) {
      const pA = remA[i];
      const pB = remB[j];
      const cmp = compareOptionalPtrs(pA, pB);
      if (cmp === 0) {
        yield* collectDiffering(
          (pA as ProllyPointer).hash,
          (pB as ProllyPointer).hash,
          acc
        );
        i += 1;
        j += 1;
      } else if (cmp < 0) {
        yield* collectRangeForward(
          (pA as ProllyPointer).hash,
          acc.store,
          undefined,
          acc.beforeLeaves
        );
        i += 1;
      } else {
        yield* collectRangeForward(
          (pB as ProllyPointer).hash,
          acc.store,
          undefined,
          acc.afterLeaves
        );
        j += 1;
      }
    }
  });

const collectDiffering = (
  hashA: string,
  hashB: string,
  acc: DiffAcc
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (hashA === hashB) {
      return;
    }
    const nodeA = yield* readProllyNode(hashA, acc.store);
    const nodeB = yield* readProllyNode(hashB, acc.store);
    if (nodeA.kind === "internal" && nodeB.kind === "internal") {
      yield* collectDifferingInternal(nodeA, nodeB, acc);
      return;
    }
    yield* collectRangeForward(hashA, acc.store, undefined, acc.beforeLeaves);
    return yield* collectRangeForward(
      hashB,
      acc.store,
      undefined,
      acc.afterLeaves
    );
  });

const diffCollectedEntries = (
  beforeLeaves: readonly ProllyEntry[],
  afterLeaves: readonly ProllyEntry[]
): ProllyDiff => {
  const mapA = new Map(beforeLeaves.map((e) => [e.key, e.value]));
  const mapB = new Map(afterLeaves.map((e) => [e.key, e.value]));
  const added: ProllyEntry[] = [];
  const removed: ProllyEntry[] = [];
  const updated: ProllyDiffEntry[] = [];
  for (const [key, valA] of mapA) {
    const valB = mapB.get(key);
    if (valB === undefined) {
      removed.push({ key, value: valA });
    } else if (valA !== valB) {
      updated.push({ after: valB, before: valA, key });
    }
  }
  for (const [key, valB] of mapB) {
    if (!mapA.has(key)) {
      added.push({ key, value: valB });
    }
  }
  added.sort((a, b) => compareKeys(a.key, b.key));
  removed.sort((a, b) => compareKeys(a.key, b.key));
  updated.sort((a, b) => compareKeys(a.key, b.key));
  return { added, removed, updated };
};

/** Computes the diff between two Prolly trees in O(diff) time by skipping any subtrees whose content hashes match. */
export const diffProllyTrees = (
  before: ProllyRoot,
  after: ProllyRoot,
  store: BlockStore
): Effect.Effect<ProllyDiff, LogicError> =>
  Effect.gen(function* () {
    if (before.hash === after.hash) {
      return { added: [], removed: [], updated: [] };
    }
    const acc: DiffAcc = { afterLeaves: [], beforeLeaves: [], store };
    yield* collectDiffering(before.hash, after.hash, acc);
    return diffCollectedEntries(acc.beforeLeaves, acc.afterLeaves);
  });

const encodeDatabaseStructure = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown,
  out: ProllyEntry[]
): void => {
  const parts = databaseSnapshotParts(database, goal);
  for (const rel of parts.relations) {
    out.push({
      key: `${rel.custom ? "2z:rel:" : "0:rel:"}${rel.name}`,
      value: canonicalWireJson(rel.form),
    });
  }
  for (const { form, group } of parts.schemas) {
    out.push({
      key: `1:schema:${group.join(",")}`,
      value: canonicalWireJson(form),
    });
  }
  for (const { form, name } of parts.definitions) {
    out.push({ key: `2:def:${name}`, value: canonicalWireJson(form) });
  }
  for (const rule of parts.rules) {
    const encoded = canonicalWireJson(rule);
    out.push({ key: `3:rule:${encoded}`, value: encoded });
  }
  for (const invariant of parts.invariants) {
    const encoded = canonicalWireJson(invariant);
    out.push({ key: `5:inv:${encoded}`, value: encoded });
  }
};

const encodeDatabaseFacts = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown,
  out: ProllyEntry[]
): Effect.Effect<void, LogicError> =>
  Effect.sync(() => {
    for (const [name, rows] of database.facts) {
      for (const tuple of rows.values()) {
        out.push({
          key: `4:fact:${name}\u0000${valueKey(tuple)}`,
          value: canonicalWireJson([name, ...tuple.map(goal)]),
        });
      }
    }
  });

/** Encodes a `LogicDatabase` into a history-independent, content-addressed Prolly tree. */
export const snapshotDatabaseToProlly = (
  database: LogicDatabase,
  store: BlockStore,
  options: ProllyOptions & SnapshotOptions = {}
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    const written = snapshotWriter(database, options, () => {
      throw prollyOpError("encode", "opaque value");
    });
    const goal = (item: unknown) => write(item, written);
    const out: ProllyEntry[] = [];
    yield* Effect.try({
      catch: (error) => prollyOpError("build", errorMessage(error)),
      try: () => encodeDatabaseStructure(database, goal, out),
    });
    yield* encodeDatabaseFacts(database, goal, out);
    return yield* buildProllyTree(out, store, options);
  });

const decodeProllyEntry = (
  entry: ProllyEntry
): Effect.Effect<unknown, LogicError> =>
  Effect.gen(function* () {
    const parsed = yield* Effect.try({
      catch: (error) => prollyOpError("build", errorMessage(error)),
      try: () => JSON.parse(entry.value) as unknown,
    });
    return yield* decodeWire(parsed);
  });

/** Reconstructs a `LogicDatabase` from a Prolly checkpoint root. */
export const loadDatabaseFromProlly = (
  root: ProllyRoot,
  store: BlockStore,
  environment: Record<string, unknown>
): Effect.Effect<LogicDatabase, EvaluationError> =>
  Effect.gen(function* () {
    const cachedStore =
      store instanceof CachedBlockStore ? store : new CachedBlockStore(store);
    const preludeEntries = yield* scanProllyRange(root, cachedStore, {
      endKey: "4:",
      startKey: "0:",
    });
    const factEntries = yield* scanProllyRange(root, cachedStore, {
      prefix: "4:",
    });
    const invariantEntries = yield* scanProllyRange(root, cachedStore, {
      prefix: "5:",
    });
    const prelude: unknown[] = [];
    for (const entry of preludeEntries) {
      prelude.push(yield* decodeProllyEntry(entry));
    }
    const factAtoms: unknown[] = [];
    for (const entry of factEntries) {
      factAtoms.push(yield* decodeProllyEntry(entry));
    }
    if (factAtoms.length > 0) {
      prelude.push(["fact", ...factAtoms]);
    }
    const invariants: unknown[] = [];
    for (const entry of invariantEntries) {
      invariants.push(yield* decodeProllyEntry(entry));
    }
    const database = yield* loadDatabase(["begin", ...prelude], environment);
    if (invariants.length > 0) {
      database.restoringSnapshot = true;
      yield* run(["begin", ...invariants], environment, { database }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            database.restoringSnapshot = false;
          })
        )
      );
    }
    return database;
  });

const findMissingHashes = (
  pending: readonly string[],
  store: BlockStore
): Effect.Effect<string[], LogicError> =>
  Effect.gen(function* () {
    const missing: string[] = [];
    const seen = new Set<string>();
    for (const hash of pending) {
      if (seen.has(hash)) {
        continue;
      }
      seen.add(hash);
      if (!(yield* store.has(hash))) {
        missing.push(hash);
      }
    }
    return missing;
  });

const fetchSyncLevel = (
  missing: readonly string[],
  store: BlockStore,
  fetchRemoteBlocks: ProllyBlockFetcher
): Effect.Effect<
  {
    readonly internals: readonly (readonly [string, ProllyNode])[];
    readonly nextLevel: string[];
  },
  LogicError
> =>
  Effect.gen(function* () {
    const received = yield* fetchRemoteBlocks(missing);
    const internals: (readonly [string, ProllyNode])[] = [];
    const nextLevel: string[] = [];
    for (const hash of missing) {
      const node = yield* verifyProllyBlock(hash, received[hash]);
      if (node.kind === "leaf") {
        yield* store.put(hash, node);
      } else {
        internals.push([hash, node]);
        for (const child of node.children) {
          nextLevel.push(child.hash);
        }
      }
    }
    return { internals, nextLevel };
  });

/** Synchronizes a remote Prolly tree into `localStore` in O(height) round-trips and O(diff) blocks, persisting internal nodes bottom-up. */
export const syncProllyTrees = (
  localRoot: ProllyRoot,
  remoteRoot: ProllyRoot,
  localStore: BlockStore,
  fetchRemoteBlocks: ProllyBlockFetcher
): Effect.Effect<ProllySyncResult, LogicError> =>
  Effect.gen(function* () {
    if (localRoot.hash === remoteRoot.hash) {
      return {
        diff: { added: [], removed: [], updated: [] },
        fetchedBlocks: 0,
        roundTrips: 0,
      };
    }
    let pending: string[] = [remoteRoot.hash];
    let fetchedBlocks = 0;
    let roundTrips = 0;
    const deferredInternals: (readonly (readonly [string, ProllyNode])[])[] =
      [];
    while (pending.length > 0) {
      const missing = yield* findMissingHashes(pending, localStore);
      if (missing.length === 0) {
        break;
      }
      roundTrips += 1;
      const level = yield* fetchSyncLevel(
        missing,
        localStore,
        fetchRemoteBlocks
      );
      if (level.internals.length > 0) {
        deferredInternals.push(level.internals);
      }
      pending = level.nextLevel;
      fetchedBlocks += missing.length;
    }
    for (let i = deferredInternals.length - 1; i >= 0; i -= 1) {
      for (const [hash, node] of deferredInternals[i] ?? []) {
        yield* localStore.put(hash, node);
      }
    }
    const diff = yield* diffProllyTrees(localRoot, remoteRoot, localStore);
    return { diff, fetchedBlocks, roundTrips };
  });

/** Extracts wire-encoded `[relation, ...args]` fact entries from a `ProllyDiff` (added and updated entries under `4:fact:`), optionally restricted to `allowedRelations`. */
export const extractProllyDeltaFacts = (
  diff: ProllyDiff,
  allowedRelations?: ReadonlySet<string>
): Effect.Effect<ExtractedProllyFacts, LogicError> =>
  Effect.try({
    catch: (error) => prollyOpError("extract", errorMessage(error)),
    try: () => {
      const facts: (readonly unknown[])[] = [];
      const skipped = new Set<string>();
      const candidates = [
        ...diff.added.map((entry) => ({ key: entry.key, raw: entry.value })),
        ...diff.updated.map((entry) => ({ key: entry.key, raw: entry.after })),
      ];
      for (const { key, raw } of candidates) {
        if (!key.startsWith("4:fact:")) {
          continue;
        }
        const rest = key.slice("4:fact:".length);
        const sepIdx = rest.indexOf("\u0000");
        const relName = sepIdx >= 0 ? rest.slice(0, sepIdx) : rest;
        if (allowedRelations !== undefined && !allowedRelations.has(relName)) {
          skipped.add(relName);
          continue;
        }
        facts.push(JSON.parse(raw) as readonly unknown[]);
      }
      return { facts, skippedRelations: [...skipped].sort() };
    },
  });
