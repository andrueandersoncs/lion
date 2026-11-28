/**
 * Content-addressed Probabilistic B-Trees (Prolly Trees) for Lion.
 *
 * Implements history-independent, key-defined chunking (Dolt-style) backed by
 * a pluggable `BlockStore` with SHA-256 content addressing. Identical sets of
 * sorted key-value pairs produce the exact same chunk boundaries and Merkle
 * root hash regardless of insertion, update, or deletion order:
 * - structural sharing across snapshots and branches,
 * - O(diff) tree comparison by skipping subtrees with identical content hashes,
 * - O(log N) point lookup and incremental copy-on-write mutations.
 */
import { Effect } from "effect";
import { LogicError } from "@/errors/evaluation";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import {
  type LogicDatabase,
  mergeOption,
  writtenRules,
} from "@/logic/database";
import { canonicalJson, sha256Hex } from "@/logic/envelope";
import { keyColumns } from "@/logic/model";
import { loadDatabase, type SnapshotOptions } from "@/logic/snapshot";
import { quoted, schemaOf, valueKey, type Writer, write } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export interface ProllyEntry {
  readonly key: string;
  readonly value: string;
}

export interface ProllyLeafNode {
  readonly entries: readonly ProllyEntry[];
  readonly kind: "leaf";
}

export interface ProllyPointer {
  readonly count: number;
  readonly hash: string;
  readonly maxKey: string;
}

export interface ProllyInternalNode {
  readonly children: readonly ProllyPointer[];
  readonly kind: "internal";
}

export type ProllyNode = ProllyLeafNode | ProllyInternalNode;

export interface ProllyRoot {
  readonly count: number;
  readonly hash: string;
  readonly height: number;
}

export interface ProllyMutation {
  readonly key: string;
  /** `undefined` deletes the key; any string inserts or updates it. */
  readonly value: string | undefined;
}

export interface ProllyDiffEntry {
  readonly after: string;
  readonly before: string;
  readonly key: string;
}

export interface ProllyDiff {
  readonly added: readonly ProllyEntry[];
  readonly removed: readonly ProllyEntry[];
  readonly updated: readonly ProllyDiffEntry[];
}

export interface ProllyOptions {
  /** Minimum entries before a probabilistic chunk split can trigger. */
  readonly minChunkEntries?: number;
  /** Target average entries per chunk (default 32). */
  readonly targetChunkEntries?: number;
}

/** Content-addressed storage backend for immutable Prolly tree nodes. */
export interface BlockStore {
  readonly get: (
    hash: string
  ) => Effect.Effect<ProllyNode | undefined, LogicError>;
  readonly has: (hash: string) => Effect.Effect<boolean, LogicError>;
  readonly put: (
    hash: string,
    node: ProllyNode
  ) => Effect.Effect<void, LogicError>;
}

/** Pure in-memory `BlockStore` for embedded hosts, browsers, and tests. */
export class MemoryBlockStore implements BlockStore {
  private readonly blocks = new Map<string, ProllyNode>();

  get size(): number {
    return this.blocks.size;
  }

  get(hash: string): Effect.Effect<ProllyNode | undefined, LogicError> {
    return Effect.sync(() => this.blocks.get(hash));
  }

  has(hash: string): Effect.Effect<boolean, LogicError> {
    return Effect.sync(() => this.blocks.has(hash));
  }

  put(hash: string, node: ProllyNode): Effect.Effect<void, LogicError> {
    return Effect.sync(() => {
      if (!this.blocks.has(hash)) {
        this.blocks.set(hash, node);
      }
    });
  }
}

export interface BlockCacheStats {
  readonly evictions: number;
  readonly hits: number;
  readonly maxBlocks: number;
  readonly misses: number;
  readonly size: number;
}

/**
 * Bounded LRU `BlockStore` cache wrapper so out-of-core spines and Prolly
 * readers keep resident heap memory strictly capped at `maxBlocks`.
 */
export class CachedBlockStore implements BlockStore {
  private readonly cache = new Map<string, ProllyNode>();
  private readonly maxBlocks: number;
  private readonly backing: BlockStore;
  private _hits = 0;
  private _misses = 0;
  private _evictions = 0;

  constructor(backing: BlockStore, maxBlocks = 256) {
    this.backing = backing;
    this.maxBlocks = Math.max(1, maxBlocks);
  }

  stats(): BlockCacheStats {
    return {
      evictions: this._evictions,
      hits: this._hits,
      maxBlocks: this.maxBlocks,
      misses: this._misses,
      size: this.cache.size,
    };
  }

  clear(): void {
    this.cache.clear();
  }

  private remember(hash: string, node: ProllyNode): void {
    if (this.cache.has(hash)) {
      this.cache.delete(hash);
    } else if (this.cache.size >= this.maxBlocks) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) {
        this.cache.delete(oldest);
        this._evictions += 1;
      }
    }
    this.cache.set(hash, node);
  }

  get(hash: string): Effect.Effect<ProllyNode | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const cached = self.cache.get(hash);
      if (cached !== undefined) {
        self._hits += 1;
        self.remember(hash, cached);
        return cached;
      }
      self._misses += 1;
      const loaded = yield* self.backing.get(hash);
      if (loaded !== undefined) {
        self.remember(hash, loaded);
      }
      return loaded;
    });
  }

  has(hash: string): Effect.Effect<boolean, LogicError> {
    if (this.cache.has(hash)) {
      return Effect.succeed(true);
    }
    return this.backing.has(hash);
  }

  put(hash: string, node: ProllyNode): Effect.Effect<void, LogicError> {
    return Effect.map(this.backing.put(hash, node), () => {
      this.remember(hash, node);
    });
  }
}

const DEFAULT_TARGET_CHUNK = 32;
const DEFAULT_MIN_CHUNK = 4;
const MAX_CHUNK_MULTIPLIER = 4;
const HASH_MOD = 2_147_483_647;
const HASH_BASE = 48_271;

/** Deterministic multiplicative hash of a key + level for boundary decisions. */
const hashKeyAtLevel = (key: string, level: number): number => {
  let hash = (level * 131 + 17) % HASH_MOD;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * HASH_BASE + key.charCodeAt(i) + 1) % HASH_MOD;
  }
  return hash;
};

/**
 * Key-only content-defined chunk boundary predicate.
 *
 * Uses only the key content and level (never insertion order or value bytes),
 * producing history-independent chunking with bounded chunk sizes.
 */
const isBoundary = (
  key: string,
  level: number,
  chunkLen: number,
  minChunk: number,
  target: number
): boolean => {
  if (chunkLen < minChunk) {
    return false;
  }
  if (chunkLen >= target * MAX_CHUNK_MULTIPLIER) {
    return true;
  }
  const threshold = Math.floor(HASH_MOD / target);
  return hashKeyAtLevel(key, level) < threshold;
};

const compareKeys = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
};

const putNode = (
  node: ProllyNode,
  store: BlockStore
): Effect.Effect<string, LogicError> =>
  Effect.gen(function* () {
    const hash = yield* sha256Hex(JSON.stringify(node));
    const exists = yield* store.has(hash);
    if (!exists) {
      yield* store.put(hash, node);
    }
    return hash;
  });

const readNode = (
  hash: string,
  store: BlockStore
): Effect.Effect<ProllyNode, LogicError> =>
  Effect.gen(function* () {
    const node = yield* store.get(hash);
    if (node === undefined) {
      return yield* Effect.fail(
        new LogicError({ message: `Missing Prolly block "${hash}".` })
      );
    }
    return node;
  });

const normalizeEntries = (entries: readonly ProllyEntry[]): ProllyEntry[] => {
  const byKey = new Map<string, string>();
  for (const entry of entries) {
    byKey.set(entry.key, entry.value);
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => compareKeys(a, b))
    .map(([key, value]) => ({ key, value }));
};

const buildLeaves = (
  sorted: readonly ProllyEntry[],
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<ProllyPointer[], LogicError> =>
  Effect.gen(function* () {
    const leaves: ProllyPointer[] = [];
    let chunk: ProllyEntry[] = [];
    for (let i = 0; i < sorted.length; i += 1) {
      const entry = sorted[i];
      if (entry === undefined) {
        continue;
      }
      chunk.push(entry);
      const isLast = i === sorted.length - 1;
      if (isLast || isBoundary(entry.key, 0, chunk.length, minChunk, target)) {
        const leaf: ProllyLeafNode = { entries: chunk, kind: "leaf" };
        const hash = yield* putNode(leaf, store);
        leaves.push({ count: chunk.length, hash, maxKey: entry.key });
        chunk = [];
      }
    }
    return leaves;
  });

const buildLevel = (
  pointers: readonly ProllyPointer[],
  level: number,
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<ProllyPointer[], LogicError> =>
  Effect.gen(function* () {
    const parents: ProllyPointer[] = [];
    let current: ProllyPointer[] = [];
    let currentCount = 0;

    for (let i = 0; i < pointers.length; i += 1) {
      const pointer = pointers[i];
      if (pointer === undefined) {
        continue;
      }
      current.push(pointer);
      currentCount += pointer.count;
      const isLast = i === pointers.length - 1;
      if (
        isLast ||
        isBoundary(pointer.maxKey, level, current.length, minChunk, target)
      ) {
        const node: ProllyInternalNode = {
          children: current,
          kind: "internal",
        };
        const hash = yield* putNode(node, store);
        parents.push({
          count: currentCount,
          hash,
          maxKey: pointer.maxKey,
        });
        current = [];
        currentCount = 0;
      }
    }
    return parents;
  });

/**
 * Builds a history-independent content-addressed Prolly tree from `entries`
 * and stores its immutable chunks in `store`.
 */
export const buildProllyTree = (
  entries: readonly ProllyEntry[],
  store: BlockStore,
  options: ProllyOptions = {}
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    const target = Math.max(
      2,
      options.targetChunkEntries ?? DEFAULT_TARGET_CHUNK
    );
    const minChunk = Math.max(
      1,
      Math.min(target - 1, options.minChunkEntries ?? DEFAULT_MIN_CHUNK)
    );
    const sorted = normalizeEntries(entries);

    if (sorted.length === 0) {
      const hash = yield* putNode({ entries: [], kind: "leaf" }, store);
      return { count: 0, hash, height: 1 };
    }

    let current = yield* buildLeaves(sorted, store, minChunk, target);
    let height = 1;
    while (current.length > 1) {
      current = yield* buildLevel(current, height, store, minChunk, target);
      height += 1;
    }
    const top = current[0];
    return {
      count: top?.count ?? 0,
      hash: top?.hash ?? "",
      height,
    };
  });

const searchLeaf = (
  entries: readonly ProllyEntry[],
  key: string
): string | undefined => {
  let lo = 0;
  let hi = entries.length - 1;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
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

/** Looks up a single key in O(log N) blocks. */
export const getProllyEntry = (
  root: ProllyRoot,
  key: string,
  store: BlockStore
): Effect.Effect<string | undefined, LogicError> =>
  Effect.gen(function* () {
    let hash = root.hash;
    for (;;) {
      const node = yield* readNode(hash, store);
      if (node.kind === "leaf") {
        return searchLeaf(node.entries, key);
      }
      const child = node.children.find(
        (ptr) => compareKeys(key, ptr.maxKey) <= 0
      );
      if (child === undefined) {
        return undefined;
      }
      hash = child.hash;
    }
  });

const collectEntries = (
  hash: string,
  store: BlockStore,
  out: ProllyEntry[]
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    const node = yield* readNode(hash, store);
    if (node.kind === "leaf") {
      for (const entry of node.entries) {
        out.push(entry);
      }
      return;
    }
    for (const child of node.children) {
      yield* collectEntries(child.hash, store, out);
    }
  });

/** Reads every key-value entry in sorted key order. */
export const readProllyEntries = (
  root: ProllyRoot,
  store: BlockStore
): Effect.Effect<readonly ProllyEntry[], LogicError> =>
  Effect.gen(function* () {
    const out: ProllyEntry[] = [];
    yield* collectEntries(root.hash, store, out);
    return out;
  });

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

/**
 * Collects every content-addressed block hash reachable from `root` into
 * `visited` (skipping subtrees already marked). Used by mark-and-sweep GC.
 */
export const collectProllyBlockHashes = (
  root: ProllyRoot,
  store: BlockStore,
  visited = new Set<string>()
): Effect.Effect<ReadonlySet<string>, LogicError> =>
  Effect.map(walkBlockHashes(root.hash, store, visited), () => visited);

export interface ProllyRangeOptions {
  /** Exclusive upper bound on keys. */
  readonly endKey?: string;
  /** Maximum number of entries to return. */
  readonly limit?: number;
  /** Convenience prefix filter (equivalent to `[prefix, prefix + "\uffff")`). */
  readonly prefix?: string;
  /** Inclusive lower bound on keys. */
  readonly startKey?: string;
}

const isBelowRange = (key: string, options: ProllyRangeOptions): boolean => {
  if (
    options.startKey !== undefined &&
    compareKeys(key, options.startKey) < 0
  ) {
    return true;
  }
  return (
    options.prefix !== undefined &&
    !key.startsWith(options.prefix) &&
    compareKeys(key, options.prefix) < 0
  );
};

const isPastRange = (key: string, options: ProllyRangeOptions): boolean => {
  if (options.endKey !== undefined && compareKeys(key, options.endKey) >= 0) {
    return true;
  }
  return (
    options.prefix !== undefined &&
    !key.startsWith(options.prefix) &&
    compareKeys(key, options.prefix) > 0
  );
};

const collectLeafRange = (
  entries: readonly ProllyEntry[],
  options: ProllyRangeOptions,
  out: ProllyEntry[]
): void => {
  for (const entry of entries) {
    if (options.limit !== undefined && out.length >= options.limit) {
      return;
    }
    if (isBelowRange(entry.key, options)) {
      continue;
    }
    if (isPastRange(entry.key, options)) {
      return;
    }
    out.push(entry);
  }
};

const collectRangeEntries = (
  hash: string,
  store: BlockStore,
  options: ProllyRangeOptions,
  out: ProllyEntry[]
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (options.limit !== undefined && out.length >= options.limit) {
      return;
    }
    const node = yield* readNode(hash, store);
    if (node.kind === "leaf") {
      collectLeafRange(node.entries, options, out);
      return;
    }
    for (const child of node.children) {
      if (options.limit !== undefined && out.length >= options.limit) {
        return;
      }
      if (isBelowRange(child.maxKey, options)) {
        continue;
      }
      yield* collectRangeEntries(child.hash, store, options, out);
      if (isPastRange(child.maxKey, options)) {
        return;
      }
    }
  });

/**
 * Scans entries within `[startKey, endKey)` or matching `prefix` in O(log N + K)
 * blocks by pruning Prolly subtrees outside the requested key bounds.
 */
export const scanProllyRange = (
  root: ProllyRoot,
  store: BlockStore,
  options: ProllyRangeOptions = {}
): Effect.Effect<readonly ProllyEntry[], LogicError> =>
  Effect.gen(function* () {
    const out: ProllyEntry[] = [];
    yield* collectRangeEntries(root.hash, store, options, out);
    return out;
  });

const collectLeafPointers = (
  hash: string,
  store: BlockStore,
  out: ProllyPointer[]
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    const node = yield* readNode(hash, store);
    if (node.kind === "leaf") {
      const last = node.entries.at(-1);
      if (last !== undefined) {
        out.push({ count: node.entries.length, hash, maxKey: last.key });
      }
      return;
    }
    for (const child of node.children) {
      const childNode = yield* readNode(child.hash, store);
      if (childNode.kind === "leaf") {
        out.push(child);
      } else {
        yield* collectLeafPointers(child.hash, store, out);
      }
    }
  });

const mergeAffectedEntries = (
  entries: readonly ProllyEntry[],
  mutations: ReadonlyMap<string, string | undefined>
): ProllyEntry[] => {
  const merged = new Map<string, string>();
  for (const entry of entries) {
    merged.set(entry.key, entry.value);
  }
  for (const [key, value] of mutations) {
    if (value === undefined) {
      merged.delete(key);
    } else {
      merged.set(key, value);
    }
  }
  return [...merged.entries()]
    .sort(([a], [b]) => compareKeys(a, b))
    .map(([key, value]) => ({ key, value }));
};

const splitPrefixAndTail = (
  leafPtrs: readonly ProllyPointer[],
  minMutKey: string,
  store: BlockStore
): Effect.Effect<
  {
    readonly prefixLeaves: readonly ProllyPointer[];
    readonly tailEntries: readonly ProllyEntry[];
  },
  LogicError
> =>
  Effect.gen(function* () {
    const prefixLeaves: ProllyPointer[] = [];
    const tailEntries: ProllyEntry[] = [];
    let splitReached = false;
    for (let i = 0; i < leafPtrs.length; i += 1) {
      const ptr = leafPtrs[i];
      if (ptr === undefined) {
        continue;
      }
      const isLastLeaf = i === leafPtrs.length - 1;
      if (
        !(splitReached || isLastLeaf) &&
        compareKeys(ptr.maxKey, minMutKey) < 0
      ) {
        prefixLeaves.push(ptr);
      } else {
        splitReached = true;
        yield* collectEntries(ptr.hash, store, tailEntries);
      }
    }
    return { prefixLeaves, tailEntries };
  });

/**
 * Applies a batch of key inserts, updates, and deletes while maintaining
 * history-independent chunking and structurally sharing unchanged blocks in
 * `store`. Untouched leaf chunks strictly before the first mutated key are
 * reused directly as pointers without reading or re-hashing their contents.
 */
export const applyProllyMutations = (
  root: ProllyRoot,
  mutations: readonly ProllyMutation[],
  store: BlockStore,
  options: ProllyOptions = {}
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    if (mutations.length === 0) {
      return root;
    }
    const target = Math.max(
      2,
      options.targetChunkEntries ?? DEFAULT_TARGET_CHUNK
    );
    const minChunk = Math.max(
      1,
      Math.min(target - 1, options.minChunkEntries ?? DEFAULT_MIN_CHUNK)
    );
    const mutMap = new Map(mutations.map((m) => [m.key, m.value]));
    const minMutKey = [...mutMap.keys()].sort(compareKeys)[0];
    if (minMutKey === undefined) {
      return root;
    }

    const leafPtrs: ProllyPointer[] = [];
    yield* collectLeafPointers(root.hash, store, leafPtrs);
    const { prefixLeaves, tailEntries } = yield* splitPrefixAndTail(
      leafPtrs,
      minMutKey,
      store
    );

    const updatedTail = mergeAffectedEntries(tailEntries, mutMap);
    const tailLeaves =
      updatedTail.length === 0
        ? []
        : yield* buildLeaves(updatedTail, store, minChunk, target);
    let current: ProllyPointer[] = [...prefixLeaves, ...tailLeaves];

    if (current.length === 0) {
      const hash = yield* putNode({ entries: [], kind: "leaf" }, store);
      return { count: 0, hash, height: 1 };
    }

    let height = 1;
    while (current.length > 1) {
      current = yield* buildLevel(current, height, store, minChunk, target);
      height += 1;
    }
    const top = current[0];
    return {
      count: top?.count ?? 0,
      hash: top?.hash ?? "",
      height,
    };
  });

const collectDifferingInternal = (
  nodeA: ProllyInternalNode,
  nodeB: ProllyInternalNode,
  store: BlockStore,
  beforeLeaves: ProllyEntry[],
  afterLeaves: ProllyEntry[]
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
    while (i < remA.length && j < remB.length) {
      const pA = remA[i];
      const pB = remB[j];
      if (pA === undefined || pB === undefined) {
        break;
      }
      const cmp = compareKeys(pA.maxKey, pB.maxKey);
      if (cmp === 0) {
        yield* collectDiffering(
          pA.hash,
          pB.hash,
          store,
          beforeLeaves,
          afterLeaves
        );
        i += 1;
        j += 1;
      } else if (cmp < 0) {
        yield* collectEntries(pA.hash, store, beforeLeaves);
        i += 1;
      } else {
        yield* collectEntries(pB.hash, store, afterLeaves);
        j += 1;
      }
    }
    for (; i < remA.length; i += 1) {
      const pA = remA[i];
      if (pA !== undefined) {
        yield* collectEntries(pA.hash, store, beforeLeaves);
      }
    }
    for (; j < remB.length; j += 1) {
      const pB = remB[j];
      if (pB !== undefined) {
        yield* collectEntries(pB.hash, store, afterLeaves);
      }
    }
  });

const collectDiffering = (
  hashA: string,
  hashB: string,
  store: BlockStore,
  beforeLeaves: ProllyEntry[],
  afterLeaves: ProllyEntry[]
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (hashA === hashB) {
      return;
    }
    const nodeA = yield* readNode(hashA, store);
    const nodeB = yield* readNode(hashB, store);
    if (nodeA.kind === "internal" && nodeB.kind === "internal") {
      yield* collectDifferingInternal(
        nodeA,
        nodeB,
        store,
        beforeLeaves,
        afterLeaves
      );
      return;
    }
    yield* collectEntries(hashA, store, beforeLeaves);
    yield* collectEntries(hashB, store, afterLeaves);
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

/**
 * Computes the diff between two Prolly trees in O(diff) time by skipping any
 * subtrees whose content hashes match.
 */
export const diffProllyTrees = (
  before: ProllyRoot,
  after: ProllyRoot,
  store: BlockStore
): Effect.Effect<ProllyDiff, LogicError> =>
  Effect.gen(function* () {
    if (before.hash === after.hash) {
      return { added: [], removed: [], updated: [] };
    }
    const beforeLeaves: ProllyEntry[] = [];
    const afterLeaves: ProllyEntry[] = [];
    yield* collectDiffering(
      before.hash,
      after.hash,
      store,
      beforeLeaves,
      afterLeaves
    );
    return diffCollectedEntries(beforeLeaves, afterLeaves);
  });

const dbWriter = (
  database: LogicDatabase,
  options: SnapshotOptions = {}
): Writer => ({
  data: quoted(
    (text) =>
      database.relations.has(text) ||
      database.schemas.has(text) ||
      database.definitions.has(text) ||
      (options.isBound?.(text) ?? false)
  ),
  opaque: () => {
    throw new Error("Opaque value cannot be snapshotted into a Prolly tree");
  },
});

const encodeDatabaseMetadata = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown,
  out: ProllyEntry[]
): void => {
  for (const relation of database.relations.values()) {
    const merge = mergeOption(relation);
    const form =
      relation.key === undefined
        ? ["relation", relation.name, relation.columns]
        : [
            "relation",
            relation.name,
            relation.columns,
            {
              key: keyColumns(relation),
              ...(merge === undefined ? {} : { merge }),
            },
          ];
    out.push({
      key: `0:rel:${relation.name}`,
      value: canonicalJson(encodeWire(form)),
    });
  }
  const writtenSchemas = new Set<string>();
  for (const schema of database.schemas.values()) {
    const group = schemaOf(schema)?.group ?? [];
    if (group.length > 0 && !group.some((name) => writtenSchemas.has(name))) {
      const form = [
        "schema",
        ...group.flatMap((name) => {
          writtenSchemas.add(name);
          return [name, goal(schemaOf(database.schemas.get(name))?.definition)];
        }),
      ];
      out.push({
        key: `1:schema:${group.join(",")}`,
        value: canonicalJson(encodeWire(form)),
      });
    }
  }
  for (const [name, entry] of database.definitions) {
    out.push({
      key: `2:def:${name}`,
      value: canonicalJson(
        encodeWire(["define", name, goal(entry.definition), { persist: true }])
      ),
    });
  }
};

const encodeDatabaseRulesAndInvariants = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown,
  out: ProllyEntry[]
): void => {
  const seenRules = new Set<unknown>();
  for (const rule of writtenRules(database.rules)) {
    if (!(seenRules.has(rule.source) || rule.given)) {
      seenRules.add(rule.source);
      const encoded = canonicalJson(
        encodeWire(["rule", ...(rule.definition ?? []).map(goal)])
      );
      out.push({ key: `3:rule:${encoded}`, value: encoded });
    }
  }
  for (const invariant of database.invariants) {
    const encoded = canonicalJson(
      encodeWire([
        "invariant",
        goal(invariant.goal),
        { assert: invariant.assert },
      ])
    );
    out.push({ key: `5:inv:${encoded}`, value: encoded });
  }
};

const encodeDatabaseFacts = (
  database: LogicDatabase,
  goal: (item: unknown) => unknown,
  out: ProllyEntry[]
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    for (const [name, rows] of database.facts) {
      const spine = database.spines.get(name);
      if (spine !== undefined && !database.hydratedSpines.has(name)) {
        const scanned = yield* spine.scan();
        for (const { tuple } of scanned) {
          out.push({
            key: `4:fact:${name}\0${valueKey(tuple)}`,
            value: JSON.stringify(encodeWire([name, ...tuple.map(goal)])),
          });
        }
        continue;
      }
      for (const tuple of rows.values()) {
        out.push({
          key: `4:fact:${name}\0${valueKey(tuple)}`,
          value: JSON.stringify(encodeWire([name, ...tuple.map(goal)])),
        });
      }
    }
  });

/**
 * Encodes a `LogicDatabase` (relations, schemas, definitions, rules, facts,
 * invariants — including unhydrated spilled spines) into a history-independent,
 * content-addressed Prolly tree.
 *
 * Identical logical database states yield the exact same Merkle root hash
 * regardless of the order facts were inserted, and two snapshots share every
 * unmodified chunk in `store`.
 */
export const snapshotDatabaseToProlly = (
  database: LogicDatabase,
  store: BlockStore,
  options: ProllyOptions & SnapshotOptions = {}
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    const written = dbWriter(database, options);
    const goal = (item: unknown) => write(item, written);
    const out: ProllyEntry[] = [];
    yield* Effect.try({
      catch: (error) =>
        new LogicError({
          message: `Cannot build Prolly snapshot: ${error instanceof Error ? error.message : String(error)}.`,
        }),
      try: () => {
        encodeDatabaseMetadata(database, goal, out);
        encodeDatabaseRulesAndInvariants(database, goal, out);
      },
    });
    yield* encodeDatabaseFacts(database, goal, out);
    return yield* buildProllyTree(out, store, options);
  });

/**
 * Reconstructs a `LogicDatabase` directly from an incremental content-addressed
 * Prolly checkpoint root stored in `store`.
 */
export const loadDatabaseFromProlly = (
  root: ProllyRoot,
  store: BlockStore,
  environment: Record<string, unknown>
): Effect.Effect<LogicDatabase, EvaluationError> =>
  Effect.gen(function* () {
    const entries = yield* readProllyEntries(root, store);
    const prelude: unknown[] = [];
    const facts: unknown[] = [];
    const invariants: unknown[] = [];
    for (const entry of entries) {
      const parsed = yield* Effect.try({
        catch: (error) =>
          new LogicError({
            message: `Cannot build Prolly snapshot: ${error instanceof Error ? error.message : String(error)}.`,
          }),
        try: () => JSON.parse(entry.value) as unknown,
      });
      const decoded = yield* decodeWire(parsed);
      if (entry.key.startsWith("4:fact:")) {
        facts.push(decoded);
      } else if (entry.key.startsWith("5:inv:")) {
        invariants.push(decoded);
      } else {
        prelude.push(decoded);
      }
    }
    const forms: unknown[] = [
      ...prelude,
      ...(facts.length > 0 ? [["fact", ...facts]] : []),
      ...invariants,
    ];
    return yield* loadDatabase(["begin", ...forms], environment);
  });

/** Batch fetcher returning content-addressed Prolly nodes from a remote peer. */
export type ProllyBlockFetcher = (
  hashes: readonly string[]
) => Effect.Effect<Readonly<Record<string, ProllyNode>>, LogicError>;

export interface ProllySyncResult {
  readonly diff: ProllyDiff;
  readonly fetchedBlocks: number;
  readonly roundTrips: number;
}

const verifyBlock = (
  hash: string,
  node: ProllyNode | undefined
): Effect.Effect<ProllyNode, LogicError> =>
  Effect.gen(function* () {
    if (node === undefined) {
      return yield* Effect.fail(
        new LogicError({ message: `Missing Prolly block "${hash}".` })
      );
    }
    const actual = yield* sha256Hex(JSON.stringify(node));
    if (actual !== hash) {
      return yield* Effect.fail(
        new LogicError({
          message: `Corrupt Prolly block "${hash}": hash mismatch.`,
        })
      );
    }
    return node;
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
      const node = yield* verifyBlock(hash, received[hash]);
      if (node.kind === "leaf") {
        // Persist verified leaf blocks immediately (no children to dangle).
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

/**
 * Synchronizes a remote Prolly tree into `localStore` in O(height) round-trips
 * and O(diff) blocks by level-walking `remoteRoot`, skipping every subtree
 * whose content hash already exists in `localStore`, verifying each fetched
 * block's SHA-256 hash, persisting internal nodes bottom-up so no aborted sync
 * can leave dangling pointers, and computing the exact diff against `localRoot`.
 */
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

    // Commit internal nodes strictly bottom-up after all descendants are present.
    for (let i = deferredInternals.length - 1; i >= 0; i -= 1) {
      for (const [hash, node] of deferredInternals[i] ?? []) {
        yield* localStore.put(hash, node);
      }
    }

    const diff = yield* diffProllyTrees(localRoot, remoteRoot, localStore);
    return { diff, fetchedBlocks, roundTrips };
  });

export interface ExtractedProllyFacts {
  readonly facts: readonly (readonly unknown[])[];
  readonly skippedRelations: readonly string[];
}

/**
 * Extracts wire-encoded `[relation, ...args]` fact entries from a `ProllyDiff`
 * (added and updated entries under `4:fact:`), optionally restricted to
 * `allowedRelations` (such as CALM-confluent relations).
 */
export const extractProllyDeltaFacts = (
  diff: ProllyDiff,
  allowedRelations?: ReadonlySet<string>
): Effect.Effect<ExtractedProllyFacts, LogicError> =>
  Effect.try({
    catch: (error) =>
      new LogicError({
        message: `Cannot extract Prolly delta facts: ${error instanceof Error ? error.message : String(error)}.`,
      }),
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
        const sepIdx = rest.indexOf("\0");
        const relName = sepIdx >= 0 ? rest.slice(0, sepIdx) : rest;
        if (allowedRelations !== undefined && !allowedRelations.has(relName)) {
          skipped.add(relName);
          continue;
        }
        facts.push(JSON.parse(raw) as readonly unknown[]);
      }
      return {
        facts,
        skippedRelations: [...skipped].sort(),
      };
    },
  });
