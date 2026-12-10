/**
 * Content-addressed Prolly B-tree providing deterministic chunking, structural sharing, and O(diff) tree diffs.
 */

import { Effect } from "effect";
import { errorMessage, LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { decodeWire } from "@/evaluation/wire";
import type { LogicDatabase, RelationSpine } from "@/logic/database";
import { canonicalWireJson } from "@/logic/envelope";
import { type Tuple, TupleSet } from "@/logic/model";
import {
  clampChunkBounds,
  compareKeys,
  DEFAULT_MIN_CHUNK,
  DEFAULT_TARGET_CHUNK,
  HASH_BASE,
  HASH_MOD,
  shouldSplitChunk,
} from "@/logic/prolly-kernel";
import {
  databaseSnapshotParts,
  loadDatabase,
  type SnapshotOptions,
  snapshotWriter,
} from "@/logic/snapshot";
import { zoneMayOverlap } from "@/logic/spine-kernel";
import { valueKey, write } from "@/logic/terms";
import { sha256Utf8 } from "@/modules/lib/encoding";
import { isNumber, toNearest } from "@/numbers/exact";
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

export interface BlockCacheStats {
  readonly evictions: number;
  readonly hits: number;
  readonly maxBlocks: number;
  readonly misses: number;
  readonly pinned: number;
  readonly policy: BlockCachePolicy;
  readonly size: number;
  readonly tenantCounts?: Readonly<Record<string, number>>;
}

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

interface DiffAcc {
  readonly afterLeaves: ProllyEntry[];
  readonly beforeLeaves: ProllyEntry[];
  readonly store: BlockStore;
}

export interface ProllySyncResult {
  readonly diff: ProllyDiff;
  readonly fetchedBlocks: number;
  readonly roundTrips: number;
}

export interface ExtractedProllyFacts {
  readonly facts: readonly (readonly unknown[])[];
  readonly skippedRelations: readonly string[];
}

export interface CachedBlockStoreOptions {
  /** Eviction policy: `"s3-fifo"` (default, scan-resistant), `"sieve"`, or `"lru"`. */
  readonly policy?: BlockCachePolicy;
  /** Optional per-tenant relative cache share weights for fair multi-tenant eviction. */
  readonly tenantWeights?: Readonly<Record<string, number>>;
}

interface CacheEntry {
  freq: number;
  readonly node: ProllyNode;
  queue: "main" | "small";
  readonly tenant: string;
}

export type ProllyNode = ProllyLeafNode | ProllyInternalNode;

export type ProllyBlockFetcher = (
  hashes: readonly string[]
) => Effect.Effect<Readonly<Record<string, ProllyNode>>, LogicError>;

export type BlockCachePolicy = "lru" | "s3-fifo" | "sieve";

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

/** Scan-resistant bounded `BlockStore` cache (`s3-fifo` default, `sieve`, or `lru`) with active-read pinning and per-tenant fair weighted eviction. */
export class CachedBlockStore implements BlockStore {
  private readonly cache = new Map<string, CacheEntry>();

  private readonly smallQueue: string[] = [];

  private readonly mainQueue: string[] = [];

  private readonly ghost = new Set<string>();

  private readonly pinned = new Map<string, number>();

  private readonly tenantCounts = new Map<string, number>();

  private readonly tenantWeights: Readonly<Record<string, number>>;

  private readonly policy: BlockCachePolicy;

  private readonly maxBlocks: number;

  private readonly backing: BlockStore;

  private hand = 0;

  private _hits = 0;

  private _misses = 0;

  private _evictions = 0;

  constructor(
    backing: BlockStore,
    maxBlocks = 256,
    options: CachedBlockStoreOptions = {}
  ) {
    this.backing = backing;
    this.maxBlocks = Math.max(1, maxBlocks);
    this.policy = options.policy ?? "s3-fifo";
    this.tenantWeights = options.tenantWeights ?? {};
  }

  stats(): BlockCacheStats {
    return {
      evictions: this._evictions,
      hits: this._hits,
      maxBlocks: this.maxBlocks,
      misses: this._misses,
      pinned: this.pinned.size,
      policy: this.policy,
      size: this.cache.size,
      tenantCounts: Object.fromEntries(this.tenantCounts),
    };
  }

  clear(): void {
    this.cache.clear();
    this.smallQueue.length = 0;
    this.mainQueue.length = 0;
    this.ghost.clear();
    this.tenantCounts.clear();
    this.hand = 0;
  }

  /** Pins `hashes` against cache eviction while an active query reads them. */
  pin(hashes: readonly string[]): void {
    for (const h of hashes) {
      this.pinned.set(h, (this.pinned.get(h) ?? 0) + 1);
    }
  }

  /** Releases a prior `pin` reference for `hashes`. */
  unpin(hashes: readonly string[]): void {
    for (const h of hashes) {
      const cur = this.pinned.get(h) ?? 0;
      cur <= 1 ? this.pinned.delete(h) : this.pinned.set(h, cur - 1);
    }
  }

  private isPinned(hash: string): boolean {
    return (this.pinned.get(hash) ?? 0) > 0;
  }

  private dropKey(hash: string, recordGhost: boolean): void {
    const entry = this.cache.get(hash);
    if (entry === undefined) {
      return;
    }
    this.cache.delete(hash);
    const tc = (this.tenantCounts.get(entry.tenant) ?? 1) - 1;
    tc <= 0
      ? this.tenantCounts.delete(entry.tenant)
      : this.tenantCounts.set(entry.tenant, tc);
    this._evictions = this._evictions + 1;
    if (recordGhost) {
      this.ghost.add(hash);
      if (this.ghost.size > this.maxBlocks) {
        const firstGhost = this.ghost.values().next().value;
        if (firstGhost !== undefined) {
          this.ghost.delete(firstGhost);
        }
      }
    }
  }

  private pickOverShareTenant(): string | undefined {
    if (this.tenantCounts.size <= 1) {
      return undefined;
    }
    let victim = undefined as string | undefined;
    let worstRatio = -1;
    for (const [tenant, count] of this.tenantCounts) {
      const w = Math.max(0.001, this.tenantWeights[tenant] ?? 1);
      const ratio = count / w;
      if (ratio > worstRatio) {
        worstRatio = ratio;
        victim = tenant;
      }
    }
    return victim;
  }

  private evictFromTenant(tenant: string): boolean {
    for (const [k, e] of this.cache) {
      if (e.tenant === tenant && !this.isPinned(k)) {
        this.dropKey(k, true);
        return true;
      }
    }
    return false;
  }

  private evictLru(): boolean {
    for (const k of this.cache.keys()) {
      if (!this.isPinned(k)) {
        this.dropKey(k, false);
        return true;
      }
    }
    return false;
  }

  private evictSieve(): boolean {
    let budget = (this.mainQueue.length + 1) * 3;
    while (this.mainQueue.length > 0 && budget > 0) {
      budget -= 1;
      if (this.hand >= this.mainQueue.length) {
        this.hand = 0;
      }
      const k = this.mainQueue[this.hand] as string;
      const entry = this.cache.get(k);
      if (entry === undefined) {
        this.mainQueue.splice(this.hand, 1);
        continue;
      }
      if (this.isPinned(k) || entry.freq > 0) {
        if (entry.freq > 0) {
          entry.freq = entry.freq - 1;
        }
        this.hand = this.hand + 1;
        continue;
      }
      this.mainQueue.splice(this.hand, 1);
      this.dropKey(k, false);
      return true;
    }
    return false;
  }

  private evictQueue(
    queue: string[],
    minLen: number,
    promote: boolean,
    recordGhost: boolean
  ): boolean {
    let budget = (queue.length + 1) * 4;
    while (queue.length >= minLen && budget > 0) {
      budget -= 1;
      const k = queue.shift();
      const entry = k === undefined ? undefined : this.cache.get(k);
      if (k === undefined || entry === undefined) {
        continue;
      }
      if (this.isPinned(k)) {
        queue.push(k);
        continue;
      }
      if (entry.freq > 0) {
        entry.freq = entry.freq - 1;
        entry.queue = "main";
        (promote ? this.mainQueue : queue).push(k);
        continue;
      }
      this.dropKey(k, recordGhost);
      return true;
    }
    return false;
  }

  private evictOne(): void {
    const overTenant = this.pickOverShareTenant();
    if (overTenant !== undefined && this.evictFromTenant(overTenant)) {
      return;
    }
    if (this.policy === "lru") {
      this.evictLru();
      return;
    }
    if (this.policy === "sieve") {
      this.evictSieve();
      return;
    }
    const smallCap = Math.max(1, Math.floor(this.maxBlocks / 8));
    if (this.evictQueue(this.smallQueue, smallCap, true, true)) {
      return;
    }
    if (this.evictQueue(this.mainQueue, 1, false, false)) {
      return;
    }
    this.evictQueue(this.smallQueue, 1, false, true);
  }

  private remember(hash: string, node: ProllyNode, tenant = "_default"): void {
    const existing = this.cache.get(hash);
    if (existing !== undefined) {
      existing.freq = Math.min(3, existing.freq + 1);
      if (this.policy === "lru") {
        this.cache.delete(hash);
        this.cache.set(hash, existing);
      }
      return;
    }
    if (this.cache.size >= this.maxBlocks) {
      this.evictOne();
    }
    const inGhost = this.ghost.delete(hash);
    const toMain = this.policy !== "s3-fifo" || inGhost;
    const entry = {
      freq: 0,
      node,
      queue: toMain ? "main" : "small",
      tenant,
    } as CacheEntry;
    this.cache.set(hash, entry);
    this.tenantCounts.set(tenant, (this.tenantCounts.get(tenant) ?? 0) + 1);
    toMain ? this.mainQueue.push(hash) : this.smallQueue.push(hash);
  }

  get(
    hash: string,
    tenant = "_default"
  ): Effect.Effect<ProllyNode | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const cached = this.cache.get(hash);
      if (cached !== undefined) {
        this._hits = this._hits + 1;
        this.remember(hash, cached.node, cached.tenant);
        return cached.node;
      }
      this._misses = this._misses + 1;
      const loaded = yield* this.backing.get(hash);
      if (loaded !== undefined) {
        this.remember(hash, loaded, tenant);
      }
      return loaded;
    });
  }

  has(hash: string): Effect.Effect<boolean, LogicError> {
    return this.backing.has(hash);
  }

  put(
    hash: string,
    node: ProllyNode,
    tenant = "_default"
  ): Effect.Effect<void, LogicError> {
    return Effect.map(this.backing.put(hash, node), () => {
      return this.remember(hash, node, tenant);
    });
  }
}

export const prollyOpError = (op: string, detail: string): LogicError =>
  new LogicError({ message: `Cannot ${op} Prolly data: ${detail}.` });

/** Deterministic multiplicative hash of a key + level for boundary decisions. */
const hashKeyAtLevel = (key: string, level: number): number => {
  let hash = (level * 131 + 17) % HASH_MOD;
  for (let i = 0; i < key.length; i += 1) {
    hash = (hash * HASH_BASE + key.charCodeAt(i) + 1) % HASH_MOD;
  }
  return hash;
};

/** Key-only content-defined chunk boundary predicate. Uses only the key content and level (never insertion order or value bytes), producing history-independent chunking with bounded chunk sizes. */
const isBoundary = (
  key: string,
  level: number,
  chunkLen: number,
  minChunk: number,
  target: number
): boolean =>
  shouldSplitChunk(chunkLen, minChunk, target, hashKeyAtLevel(key, level));

const missingBlockError = (hash: string): LogicError =>
  prollyOpError("read", `missing ${hash}`);

/** Computes the canonical SHA-256 content hash of a serialized Prolly tree node. */
export const hashProllyNode = (node: ProllyNode): string =>
  sha256Utf8(JSON.stringify(node));

const putNode = (
  node: ProllyNode,
  store: BlockStore
): Effect.Effect<string, LogicError> =>
  Effect.gen(function* () {
    const hash = hashProllyNode(node);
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
      return yield* Effect.fail(missingBlockError(hash));
    }
    return node;
  });

const mergeAffectedEntries = (
  entries: readonly ProllyEntry[],
  mutations?: ReadonlyMap<string, string | undefined>
): ProllyEntry[] => {
  const merged = new Map<string, string>();
  for (const entry of entries) {
    merged.set(entry.key, entry.value);
  }
  if (mutations !== undefined) {
    for (const [key, value] of mutations) {
      if (value === undefined) {
        merged.delete(key);
      } else {
        merged.set(key, value);
      }
    }
  }
  return [...merged.entries()]
    .sort(([a], [b]) => compareKeys(a, b))
    .map(([key, value]) => ({ key, value }));
};

const chunkLevel = <T>(
  items: readonly T[],
  level: number,
  store: BlockStore,
  minChunk: number,
  target: number,
  keyOf: (item: T) => string,
  countOf: (item: T) => number,
  toNode: (chunk: T[]) => ProllyNode
): Effect.Effect<ProllyPointer[], LogicError> =>
  Effect.gen(function* () {
    const out: ProllyPointer[] = [];
    let chunk: T[] = [];
    let count = 0;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item === undefined) {
        continue;
      }
      chunk.push(item);
      count += countOf(item);
      const maxKey = keyOf(item);
      if (
        i === items.length - 1 ||
        isBoundary(maxKey, level, chunk.length, minChunk, target)
      ) {
        const hash = yield* putNode(toNode(chunk), store);
        out.push({ count, hash, maxKey });
        chunk = [];
        count = 0;
      }
    }
    return out;
  });

const buildLeaves = (
  sorted: readonly ProllyEntry[],
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<ProllyPointer[], LogicError> =>
  chunkLevel(
    sorted,
    0,
    store,
    minChunk,
    target,
    (entry) => entry.key,
    () => 1,
    (entries) => ({ entries, kind: "leaf" })
  );

const resolveChunkBounds = (options: ProllyOptions) =>
  clampChunkBounds(
    options.targetChunkEntries ?? DEFAULT_TARGET_CHUNK,
    options.minChunkEntries ?? DEFAULT_MIN_CHUNK
  );

const assembleProllyRoot = (
  leaves: ProllyPointer[],
  store: BlockStore,
  minChunk: number,
  target: number
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    if (leaves.length === 0) {
      const hash = yield* putNode({ entries: [], kind: "leaf" }, store);
      return { count: 0, hash, height: 1 };
    }
    let current = leaves;
    let height = 1;
    while (current.length > 1) {
      current = yield* chunkLevel(
        current,
        height,
        store,
        minChunk,
        target,
        (ptr) => ptr.maxKey,
        (ptr) => ptr.count,
        (children) => ({ children, kind: "internal" })
      );
      height += 1;
    }
    const top = current[0];
    return { count: top?.count ?? 0, hash: top?.hash ?? "", height };
  });

/** Builds a history-independent content-addressed Prolly tree from `entries` and stores its immutable chunks in `store`. */
export const buildProllyTree = (
  entries: readonly ProllyEntry[],
  store: BlockStore,
  options: ProllyOptions = {}
): Effect.Effect<ProllyRoot, LogicError> =>
  Effect.gen(function* () {
    const { minChunk, target } = resolveChunkBounds(options);
    const sorted = mergeAffectedEntries(entries);
    const leaves =
      sorted.length === 0
        ? []
        : yield* buildLeaves(sorted, store, minChunk, target);
    return yield* assembleProllyRoot(leaves, store, minChunk, target);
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

const isBelowRange = (key: string, options: ProllyRangeOptions): boolean =>
  (options.startKey !== undefined && compareKeys(key, options.startKey) < 0) ||
  (options.prefix !== undefined &&
    !key.startsWith(options.prefix) &&
    compareKeys(key, options.prefix) < 0);

const isPastRange = (key: string, options: ProllyRangeOptions): boolean =>
  (options.endKey !== undefined && compareKeys(key, options.endKey) >= 0) ||
  (options.prefix !== undefined &&
    !key.startsWith(options.prefix) &&
    compareKeys(key, options.prefix) > 0);

const collectLeafRange = (
  entries: readonly ProllyEntry[],
  options: ProllyRangeOptions | undefined,
  out: ProllyEntry[]
): void => {
  if (options === undefined) {
    out.push(...entries);
    return;
  }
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

const atRangeLimit = (
  options: ProllyRangeOptions | undefined,
  count: number
): boolean => options?.limit !== undefined && count >= options.limit;

const collectRangeEntries = (
  hash: string,
  store: BlockStore,
  options: ProllyRangeOptions | undefined,
  out: ProllyEntry[]
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    if (atRangeLimit(options, out.length)) {
      return;
    }
    const node = yield* readNode(hash, store);
    if (node.kind === "leaf") {
      collectLeafRange(node.entries, options, out);
      return;
    }
    for (const child of node.children) {
      if (atRangeLimit(options, out.length)) {
        return;
      }
      if (options !== undefined && isBelowRange(child.maxKey, options)) {
        continue;
      }
      yield* collectRangeEntries(child.hash, store, options, out);
      if (options !== undefined && isPastRange(child.maxKey, options)) {
        return;
      }
    }
  });

/** Scans entries within `[startKey, endKey)` or matching `prefix` in O(log N + K) blocks by pruning Prolly subtrees outside the requested key bounds. */
export const scanProllyRange = (
  root: ProllyRoot,
  store: BlockStore,
  options?: ProllyRangeOptions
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
      if (
        !(splitReached || i === leafPtrs.length - 1) &&
        compareKeys(ptr.maxKey, minMutKey) < 0
      ) {
        prefixLeaves.push(ptr);
      } else {
        splitReached = true;
        yield* collectRangeEntries(ptr.hash, store, undefined, tailEntries);
      }
    }
    return { prefixLeaves, tailEntries };
  });

/** Applies a batch of key inserts, updates, and deletes while maintaining history-independent chunking and structurally sharing unchanged blocks in `store`. Untouched leaf chunks strictly before the first mutated key are reused directly as pointers without reading or re-hashing their contents. */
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
    const { minChunk, target } = resolveChunkBounds(options);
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
    return yield* assembleProllyRoot(
      [...prefixLeaves, ...tailLeaves],
      store,
      minChunk,
      target
    );
  });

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
        yield* collectRangeEntries(
          (pA as ProllyPointer).hash,
          acc.store,
          undefined,
          acc.beforeLeaves
        );
        i += 1;
      } else {
        yield* collectRangeEntries(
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
    const nodeA = yield* readNode(hashA, acc.store);
    const nodeB = yield* readNode(hashB, acc.store);
    if (nodeA.kind === "internal" && nodeB.kind === "internal") {
      yield* collectDifferingInternal(nodeA, nodeB, acc);
      return;
    }
    yield* collectRangeEntries(hashA, acc.store, undefined, acc.beforeLeaves);
    return yield* collectRangeEntries(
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
  Effect.gen(function* () {
    for (const [name, rows] of database.facts) {
      const spine = database.spines.get(name);
      const tuples =
        spine !== undefined && !database.hydratedSpines.has(name)
          ? (yield* spine.scan()).map(({ tuple }) => tuple)
          : rows.values();
      for (const tuple of tuples) {
        out.push({
          key: `4:fact:${name}\u0000${valueKey(tuple)}`,
          value: canonicalWireJson([name, ...tuple.map(goal)]),
        });
      }
    }
  });

/** Encodes a `LogicDatabase` (relations, schemas, definitions, rules, facts, invariants — including unhydrated spilled spines) into a history-independent, content-addressed Prolly tree. Identical logical database states yield the exact same Merkle root hash regardless of the order facts were inserted, and two snapshots share every unmodified chunk in `store`. */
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

const tupleMatchesPositions = (
  tuple: Tuple,
  positions: readonly number[],
  expectedKeys: readonly string[]
): boolean => {
  for (let i = 0; i < positions.length; i += 1) {
    const pos = positions[i] as number;
    if (valueKey(tuple[pos]) !== expectedKeys[i]) {
      return false;
    }
  }
  return true;
};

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

const decodeProllyFactTuple = (
  entry: ProllyEntry,
  database: LogicDatabase,
  environment: Record<string, unknown>
): Effect.Effect<Tuple, LogicError> =>
  Effect.gen(function* () {
    const decoded = yield* decodeProllyEntry(entry);
    if (!Array.isArray(decoded)) {
      return yield* Effect.fail(
        prollyOpError("decode", "expected tuple array")
      );
    }
    const tuple: unknown[] = [];
    for (let i = 1; i < decoded.length; i += 1) {
      const raw = decoded[i];
      if (
        raw === null ||
        typeof raw === "number" ||
        typeof raw === "boolean" ||
        typeof raw === "string"
      ) {
        tuple.push(raw);
      } else if (Array.isArray(raw) && raw.length === 2 && raw[0] === "quote") {
        tuple.push(raw[1]);
      } else {
        const val = yield* run(raw, environment, { database }).pipe(
          Effect.mapError((err) => prollyOpError("decode", errorMessage(err)))
        );
        tuple.push(val);
      }
    }
    return tuple;
  });

/** Reconstructs a `LogicDatabase` from a Prolly checkpoint root, attaching demand-paged `LazyProllySpine` handles for every relation (including databases with schemas/invariants) so open performs zero fact-block reads while keeping invariants enforced on writes. */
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
    const invariantEntries = yield* scanProllyRange(root, cachedStore, {
      prefix: "5:",
    });
    const prelude: unknown[] = [];
    for (const entry of preludeEntries) {
      prelude.push(yield* decodeProllyEntry(entry));
    }
    const invariants: unknown[] = [];
    for (const entry of invariantEntries) {
      invariants.push(yield* decodeProllyEntry(entry));
    }
    const database = yield* loadDatabase(["begin", ...prelude], environment);
    for (const [name, rel] of database.relations) {
      database.spines.set(
        name,
        new LazyProllySpine(
          root,
          cachedStore,
          name,
          rel.columns.length,
          database,
          environment
        )
      );
    }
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

/** Verifies a Prolly block's SHA-256 content hash against its expected digest, failing closed with LogicError on missing or tampered blocks. */
export const verifyProllyBlock = (
  hash: string,
  node: ProllyNode | undefined
): Effect.Effect<ProllyNode, LogicError> => {
  if (node === undefined) {
    return Effect.fail(missingBlockError(hash));
  }
  const actual = hashProllyNode(node);
  if (actual !== hash) {
    return Effect.fail(prollyOpError("verify", `corrupt block ${hash}`));
  }
  return Effect.succeed(node);
};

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

/** Synchronizes a remote Prolly tree into `localStore` in O(height) round-trips and O(diff) blocks by level-walking `remoteRoot`, skipping every subtree whose content hash already exists in `localStore`, verifying each fetched block's SHA-256 hash, persisting internal nodes bottom-up so no aborted sync can leave dangling pointers, and computing the exact diff against `localRoot`. */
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

/** Extracts wire-encoded `[relation, ...args]` fact entries from a `ProllyDiff` (added and updated entries under `4:fact:`), optionally restricted to `allowedRelations` (such as CALM-confluent relations). */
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

/** Demand-paged `RelationSpine` backed directly by a Prolly checkpoint root and LRU `CachedBlockStore`, avoiding eager fact hydration on open. */
export class LazyProllySpine implements RelationSpine {
  private readonly root: ProllyRoot;

  private readonly store: BlockStore;

  private readonly relationName: string;

  private readonly arity: number;

  private readonly database: LogicDatabase;

  private readonly environment: Record<string, unknown>;

  private readonly added = new Map<string, Tuple>();

  private readonly removed = new Set<string>();

  constructor(
    root: ProllyRoot,
    store: BlockStore,
    relationName: string,
    arity: number,
    database: LogicDatabase,
    environment: Record<string, unknown>
  ) {
    this.root = root;
    this.store = store;
    this.relationName = relationName;
    this.arity = arity;
    this.database = database;
    this.environment = environment;
  }

  add(tuple: Tuple): Effect.Effect<void, LogicError> {
    const k = valueKey(tuple);
    this.removed.delete(k);
    this.added.set(k, tuple);
    return Effect.void;
  }

  remove(tuple: Tuple): Effect.Effect<void, LogicError> {
    const k = valueKey(tuple);
    this.added.delete(k);
    this.removed.add(k);
    return Effect.void;
  }

  lookup(
    positions: readonly number[],
    values: readonly unknown[]
  ): Effect.Effect<readonly Tuple[], LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const posMap = new Map<number, unknown>();
      for (let i = 0; i < positions.length; i += 1) {
        posMap.set(positions[i] as number, values[i]);
      }
      const prefixVals: unknown[] = [];
      let col = 0;
      while (posMap.has(col)) {
        prefixVals.push(posMap.get(col));
        col += 1;
      }
      const base = `4:fact:${self.relationName}\u0000`;
      let prefix = base;
      if (prefixVals.length > 0) {
        if (prefixVals.length === self.arity) {
          prefix = `${base}${valueKey(prefixVals)}`;
        } else {
          prefix = `${base}[${(prefixVals.map(valueKey)).join(",")},`;
        }
      }
      const entries = yield* scanProllyRange(self.root, self.store, { prefix });
      const expectedKeys = values.map(valueKey);
      const seen = new Map<string, Tuple>();
      for (const entry of entries) {
        const tuple = yield* decodeProllyFactTuple(
          entry,
          self.database,
          self.environment
        );
        const tk = valueKey(tuple);
        if (self.removed.has(tk)) {
          continue;
        }
        if (tupleMatchesPositions(tuple, positions, expectedKeys)) {
          seen.set(tk, tuple);
        }
      }
      for (const [tk, tuple] of self.added) {
        if (tupleMatchesPositions(tuple, positions, expectedKeys)) {
          seen.set(tk, tuple);
        }
      }
      return [...seen.values()];
    });
  }

  /** Numeric range scan over column `position` in `[min, max]` backed directly by the lazy Prolly tree without hydrating the full relation. */
  rangeLookup(
    position: number,
    min: number | undefined = undefined,
    max: number | undefined = undefined
  ): Effect.Effect<readonly Tuple[], LogicError> {
    const qMin = min ?? Number.NEGATIVE_INFINITY;
    const qMax = max ?? Number.POSITIVE_INFINITY;
    return Effect.map(this.scan(), (rows) => {
      const matched: Tuple[] = [];
      for (const entry of rows) {
        const val = entry.tuple[position];
        if (
          isNumber(val) &&
          zoneMayOverlap(toNearest(val), toNearest(val), qMin, qMax)
        ) {
          matched.push(entry.tuple);
        }
      }
      return matched;
    });
  }

  scan(): Effect.Effect<
    readonly { readonly tuple: Tuple; readonly weight: number }[],
    LogicError
  > {
    const self = this;
    return Effect.gen(function* () {
      const entries = yield* scanProllyRange(self.root, self.store, {
        prefix: `4:fact:${self.relationName}\u0000`,
      });
      const seen = new Map<string, Tuple>();
      for (const entry of entries) {
        const tuple = yield* decodeProllyFactTuple(
          entry,
          self.database,
          self.environment
        );
        const tk = valueKey(tuple);
        if (!self.removed.has(tk)) {
          seen.set(tk, tuple);
        }
      }
      for (const [tk, tuple] of self.added) {
        seen.set(tk, tuple);
      }
      const out: { readonly tuple: Tuple; readonly weight: number }[] = [];
      for (const tuple of seen.values()) {
        out.push({ tuple, weight: 1 });
      }
      return out;
    });
  }

  toTupleSet(): Effect.Effect<TupleSet, LogicError> {
    return Effect.map(this.scan(), (rows) => {
      const set = new TupleSet();
      for (const row of rows) {
        set.add(row.tuple);
      }
      return set;
    });
  }
}
