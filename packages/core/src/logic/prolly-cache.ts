/**
 * Pure zero-I/O Prolly `BlockStore` implementations: `MemoryBlockStore`, scan-resistant `CachedBlockStore`, and multi-tier `TieredBlockStore`.
 */

import { Effect } from "effect";
import type { LogicError } from "@/errors/evaluation";
import type { BlockStore, ProllyNode } from "@/logic/prolly-store";

export type BlockCachePolicy = "lru" | "s3-fifo" | "sieve";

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

export interface CachedBlockStoreOptions {
  /** Eviction policy: `"s3-fifo"` (default, scan-resistant), `"sieve"`, or `"lru"`. */
  readonly policy?: BlockCachePolicy;
  /** Optional per-tenant relative cache share weights for fair multi-tenant eviction. */
  readonly tenantWeights?: Readonly<Record<string, number>>;
}

export interface TieredBlockStoreOptions {
  /** Optional L3 cold/remote backing store populated on demand. */
  readonly cold?: BlockStore;
  /** L1 fast/local tier (typically a `CachedBlockStore` or `MemoryBlockStore`). */
  readonly hot: BlockStore;
  /** L2 persistent tier (e.g. `ObjectStoreBlockStore`). */
  readonly warm: BlockStore;
  /** When true, writes also propagate to `cold` (default false). */
  readonly writeThroughCold?: boolean;
}

interface CacheEntry {
  freq: number;
  readonly node: ProllyNode;
  queue: "main" | "small";
  readonly tenant: string;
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

/** Pure zero-I/O multi-tier `BlockStore` (L1 hot -> L2 warm -> optional L3 cold) with read-through promotion. */
export class TieredBlockStore implements BlockStore {
  private readonly hot: BlockStore;

  private readonly warm: BlockStore;

  private readonly cold: BlockStore | undefined;

  private readonly writeThroughCold: boolean;

  constructor(options: TieredBlockStoreOptions) {
    this.hot = options.hot;
    this.warm = options.warm;
    this.cold = options.cold;
    this.writeThroughCold = options.writeThroughCold ?? false;
  }

  get(hash: string): Effect.Effect<ProllyNode | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      const fromHot = yield* this.hot.get(hash);
      if (fromHot !== undefined) {
        return fromHot;
      }
      const fromWarm = yield* this.warm.get(hash);
      if (fromWarm !== undefined) {
        yield* this.hot.put(hash, fromWarm);
        return fromWarm;
      }
      if (this.cold === undefined) {
        return undefined;
      }
      const fromCold = yield* this.cold.get(hash);
      if (fromCold !== undefined) {
        yield* this.warm.put(hash, fromCold);
        yield* this.hot.put(hash, fromCold);
      }
      return fromCold;
    });
  }

  has(hash: string): Effect.Effect<boolean, LogicError> {
    return Effect.gen({ self: this }, function* () {
      if (yield* this.hot.has(hash)) {
        return true;
      }
      if (yield* this.warm.has(hash)) {
        return true;
      }
      return this.cold === undefined ? false : yield* this.cold.has(hash);
    });
  }

  put(hash: string, node: ProllyNode): Effect.Effect<void, LogicError> {
    return Effect.gen({ self: this }, function* () {
      yield* this.warm.put(hash, node);
      if (this.writeThroughCold && this.cold !== undefined) {
        yield* this.cold.put(hash, node);
      }
      yield* this.hot.put(hash, node);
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

  pin(hashes: readonly string[]): void {
    for (const h of hashes) {
      this.pinned.set(h, (this.pinned.get(h) ?? 0) + 1);
    }
  }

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
    this._evictions += 1;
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
      const ratio = count / Math.max(0.001, this.tenantWeights[tenant] ?? 1);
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
          entry.freq -= 1;
        }
        this.hand += 1;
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
        entry.freq -= 1;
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
    const entry: CacheEntry = {
      freq: 0,
      node,
      queue: toMain ? "main" : "small",
      tenant,
    };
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
        this._hits += 1;
        this.remember(hash, cached.node, cached.tenant);
        return cached.node;
      }
      this._misses += 1;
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
    return Effect.map(this.backing.put(hash, node), () =>
      this.remember(hash, node, tenant)
    );
  }
}
