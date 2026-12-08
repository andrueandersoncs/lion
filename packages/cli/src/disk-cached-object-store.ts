/**
 * Non-authoritative local disk read-through cache in front of any `ObjectStore`
 * (extracted from `./storage.ts`).
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import {
  type ConflictError,
  LogicError,
} from "@lionlang/core/errors/evaluation";
import {
  type ObjectStore,
  readObjectRange,
  sliceByteRange,
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import {
  type AlignedRangeBlock,
  alignedRangeBlocks,
  DiskCacheIndex,
  defaultShouldCacheKey,
  defaultTenantFromKey,
  diskRangeBlockKey,
  errorCode,
  mergeWarmSetEntries,
  toLogicError,
  type WarmSetEntry,
} from "./s3-object-store.ts";

export interface DiskCachedObjectStoreOptions {
  /** Backing authoritative `ObjectStore`. */
  readonly backing: ObjectStore;
  /** Local cache directory (non-authoritative; safe to wipe at any time). */
  readonly cacheDir: string;
  /** Maximum cached bytes on local disk (default 256 MiB). */
  readonly maxBytes?: number;
  /** Aligned block size in bytes for cached `getRange` reads (default 1 MiB). */
  readonly rangeBlockBytes?: number;
  /** Predicate deciding whether an object key is immutable/safe to cache locally. */
  readonly shouldCache?: (key: string) => boolean;
  /** Optional tenant classifier for per-tenant fair weighted eviction. */
  readonly tenantFromKey?: (key: string) => string;
  /** Relative eviction share weights per tenant (default 1.0). */
  readonly tenantWeights?: Readonly<Record<string, number>>;
  /** Exponential decay factor applied when persisting `_warmset.json` (default 0.5). */
  readonly warmSetDecay?: number;
}

interface WarmSetRecord {
  readonly entries: readonly WarmSetEntry[];
  readonly savedAtMs: number;
}

const DEFAULT_DISK_CACHE_MAX_BYTES = 256 * 1024 * 1024;
const DEFAULT_RANGE_BLOCK_BYTES = 1024 * 1024;
const WARM_SET_FILE = "_warmset.json";

/**
 * Non-authoritative local disk read-through cache in front of any `ObjectStore`.
 *
 * Features SIEVE scan-resistant eviction, active-read `pin`/`unpin`, per-tenant
 * weighted fair eviction, single-flight miss coalescing, aligned byte-range block
 * caching, atomic temp+rename writes, and decayed `_warmset.json` prewarming.
 */
export class DiskCachedObjectStore implements ObjectStore {
  readonly backing: ObjectStore;
  readonly cacheDir: string;
  readonly maxBytes: number;
  readonly rangeBlockBytes: number;
  private readonly shouldCache: (key: string) => boolean;
  private readonly tenantFromKey: (key: string) => string;
  private readonly warmSetDecay: number;

  private readonly index: DiskCacheIndex;
  private readonly inflight = new Map<
    string,
    Promise<Uint8Array | undefined>
  >();
  private _coalesced = 0;
  private _hits = 0;
  private _misses = 0;

  constructor(options: DiskCachedObjectStoreOptions) {
    this.backing = options.backing;
    this.cacheDir = resolve(options.cacheDir);
    this.maxBytes = Math.max(
      1024,
      Math.floor(options.maxBytes ?? DEFAULT_DISK_CACHE_MAX_BYTES)
    );
    this.rangeBlockBytes = Math.max(
      64,
      Math.floor(options.rangeBlockBytes ?? DEFAULT_RANGE_BLOCK_BYTES)
    );
    this.shouldCache = options.shouldCache ?? defaultShouldCacheKey;
    this.tenantFromKey = options.tenantFromKey ?? defaultTenantFromKey;
    this.warmSetDecay = options.warmSetDecay ?? 0.5;
    this.index = new DiskCacheIndex(options.tenantWeights ?? {});
  }

  private diskPathForKey(key: string): string {
    const digest = createHash("sha256").update(key, "utf8").digest("hex");
    return join(this.cacheDir, "objects", digest.slice(0, 2), `${digest}.bin`);
  }

  stats(): {
    readonly bytesUsed: number;
    readonly coalesced: number;
    readonly entries: number;
    readonly evictions: number;
    readonly hits: number;
    readonly misses: number;
  } {
    return {
      bytesUsed: this.index.bytesUsed,
      coalesced: this._coalesced,
      entries: this.index.entries.size,
      evictions: this.index.evictions,
      hits: this._hits,
      misses: this._misses,
    };
  }

  pin(key: string): void {
    this.index.pin(key);
  }

  unpin(key: string): void {
    this.index.unpin(key);
  }

  private async evictOne(): Promise<boolean> {
    const victim = this.index.evictVictim();
    if (victim === undefined) {
      return false;
    }
    try {
      await unlink(victim.filePath);
    } catch {
      // Ignore ENOENT on non-authoritative cache file
    }
    return true;
  }

  private async writeCacheFile(key: string, data: Uint8Array): Promise<void> {
    if (data.byteLength > this.maxBytes) {
      return;
    }
    if (this.index.entries.has(key)) {
      this.index.removeEntry(key);
    }
    while (this.index.bytesUsed + data.byteLength > this.maxBytes) {
      if (!(await this.evictOne())) {
        return;
      }
    }
    const filePath = this.diskPathForKey(key);
    await mkdir(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${randomUUID()}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, filePath);
    this.index.putEntry({
      filePath,
      hits: 1,
      key,
      sizeBytes: data.byteLength,
      tenant: this.tenantFromKey(key),
      visited: false,
    });
  }

  private async readCachedKey(key: string): Promise<Uint8Array | undefined> {
    const entry = this.index.entries.get(key);
    if (entry === undefined) {
      return undefined;
    }
    try {
      const buf = await readFile(entry.filePath);
      entry.visited = true;
      entry.hits += 1;
      this._hits += 1;
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch (error) {
      if (errorCode(error) === "ENOENT") {
        this.index.removeEntry(key);
        return undefined;
      }
      throw error;
    }
  }

  /** Coalesces concurrent cold misses for `flightKey` into one backing fetch. */
  private singleFlight(
    flightKey: string,
    load: () => Promise<Uint8Array | undefined>
  ): Effect.Effect<Uint8Array | undefined, LogicError> {
    const existing = this.inflight.get(flightKey);
    if (existing !== undefined) {
      this._coalesced += 1;
      return Effect.tryPromise({
        catch: (error) =>
          error instanceof LogicError
            ? error
            : toLogicError(`DiskCachedObjectStore("${flightKey}")`, error),
        try: async () => {
          const data = await existing;
          return data === undefined ? undefined : new Uint8Array(data);
        },
      });
    }
    const promise = load().finally(() => {
      this.inflight.delete(flightKey);
    });
    this.inflight.set(flightKey, promise);
    return Effect.tryPromise({
      catch: (error) =>
        error instanceof LogicError
          ? error
          : toLogicError(`DiskCachedObjectStore("${flightKey}")`, error),
      try: async () => {
        const data = await promise;
        return data === undefined ? undefined : new Uint8Array(data);
      },
    });
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      if (!self.shouldCache(path)) {
        return yield* self.backing.get(path);
      }
      self.pin(path);
      try {
        const cached = yield* Effect.tryPromise({
          catch: (error) =>
            toLogicError(`DiskCachedObjectStore.read("${path}")`, error),
          try: () => self.readCachedKey(path),
        });
        if (cached !== undefined) {
          return cached;
        }
        return yield* self.singleFlight(`get:${path}`, async () => {
          const raced = await self.readCachedKey(path);
          if (raced !== undefined) {
            return raced;
          }
          self._misses += 1;
          const fresh = await Effect.runPromise(self.backing.get(path));
          if (fresh !== undefined) {
            await self.writeCacheFile(path, fresh);
          }
          return fresh;
        });
      } finally {
        self.unpin(path);
      }
    });
  }

  private readRangeBlock(
    path: string,
    blk: AlignedRangeBlock
  ): Effect.Effect<Uint8Array | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const blockKey = diskRangeBlockKey(
        path,
        self.rangeBlockBytes,
        blk.blockIndex
      );
      self.pin(blockKey);
      try {
        const cached = yield* Effect.tryPromise({
          catch: (error) =>
            toLogicError(`DiskCachedObjectStore.read("${blockKey}")`, error),
          try: () => self.readCachedKey(blockKey),
        });
        if (cached !== undefined) {
          return cached;
        }
        return yield* self.singleFlight(`blk:${blockKey}`, async () => {
          const raced = await self.readCachedKey(blockKey);
          if (raced !== undefined) {
            return raced;
          }
          self._misses += 1;
          const fetched = await Effect.runPromise(
            readObjectRange(self.backing, path, blk.blockStart, blk.blockEnd)
          );
          if (fetched !== undefined) {
            await self.writeCacheFile(blockKey, fetched);
          }
          return fetched;
        });
      } finally {
        self.unpin(blockKey);
      }
    });
  }

  private readAlignedBlocks(
    path: string,
    lo: number,
    hi: number
  ): Effect.Effect<Uint8Array | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const blocks = alignedRangeBlocks(lo, hi, self.rangeBlockBytes);
      const chunks: Uint8Array[] = [];
      let totalLen = 0;
      for (const blk of blocks) {
        const blockBytes = yield* self.readRangeBlock(path, blk);
        if (blockBytes === undefined) {
          return undefined;
        }
        const sliceStart = Math.max(0, lo - blk.blockStart);
        const sliceEnd = Math.min(blockBytes.byteLength, hi - blk.blockStart);
        if (sliceEnd > sliceStart) {
          const part = blockBytes.subarray(sliceStart, sliceEnd);
          chunks.push(part);
          totalLen += part.byteLength;
        }
        if (blockBytes.byteLength < blk.blockEnd - blk.blockStart) {
          break;
        }
      }
      const merged = new Uint8Array(totalLen);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      return merged;
    });
  }

  getRange(
    path: string,
    start: number,
    end?: number
  ): Effect.Effect<Uint8Array | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* sliceByteRange(new Uint8Array(0), start, end);
      if (!self.shouldCache(path)) {
        return yield* readObjectRange(self.backing, path, start, end);
      }
      const cachedFull = yield* Effect.tryPromise({
        catch: (error) =>
          toLogicError(`DiskCachedObjectStore.read("${path}")`, error),
        try: () => self.readCachedKey(path),
      });
      if (cachedFull !== undefined) {
        return yield* sliceByteRange(cachedFull, start, end);
      }
      if (start < 0 || end === undefined) {
        return yield* self.singleFlight(
          `range:${path}:${start}:${end ?? "eof"}`,
          () =>
            Effect.runPromise(readObjectRange(self.backing, path, start, end))
        );
      }
      const lo = Math.floor(start);
      const hi = Math.floor(end);
      if (hi <= lo) {
        const probe = yield* readObjectRange(self.backing, path, lo, lo);
        return probe === undefined ? undefined : new Uint8Array(0);
      }
      return yield* self.readAlignedBlocks(path, lo, hi);
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.backing.put(path, data);
      if (self.shouldCache(path)) {
        yield* Effect.tryPromise({
          catch: (error) =>
            toLogicError(`DiskCachedObjectStore.putCache("${path}")`, error),
          try: () => self.writeCacheFile(path, data),
        });
      }
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.backing.putIfNotExists(path, data);
      if (self.shouldCache(path)) {
        yield* Effect.tryPromise({
          catch: (error) =>
            toLogicError(
              `DiskCachedObjectStore.putIfNotExistsCache("${path}")`,
              error
            ),
          try: () => self.writeCacheFile(path, data),
        });
      }
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return this.backing.list(prefix);
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.backing.delete(path);
      const removed = self.index.removeEntry(path);
      if (removed !== undefined) {
        yield* Effect.tryPromise({
          catch: (error) =>
            toLogicError(`DiskCachedObjectStore.deleteCache("${path}")`, error),
          try: async () => {
            try {
              await unlink(removed.filePath);
            } catch (error) {
              if (errorCode(error) !== "ENOENT") {
                throw error;
              }
            }
          },
        });
      }
    });
  }

  stat(
    path: string
  ): Effect.Effect<
    { readonly modifiedAtMs: number; readonly size: number } | undefined,
    LogicError
  > {
    return this.backing.stat === undefined
      ? Effect.succeed(undefined)
      : this.backing.stat(path);
  }

  /** Persists decayed hit scores into `_warmset.json` for fast restart prewarming. */
  saveWarmSet(maxEntries = 1024): Effect.Effect<number, LogicError> {
    return Effect.tryPromise({
      catch: (error) =>
        toLogicError("DiskCachedObjectStore.saveWarmSet()", error),
      try: async () => {
        await mkdir(this.cacheDir, { recursive: true });
        const warmPath = join(this.cacheDir, WARM_SET_FILE);
        let previous: readonly WarmSetEntry[] = [];
        try {
          const prev = JSON.parse(
            await readFile(warmPath, "utf8")
          ) as WarmSetRecord;
          previous = prev.entries ?? [];
        } catch {
          // No prior warm set
        }
        const entries = mergeWarmSetEntries(
          previous,
          [...this.index.entries.values()],
          this.warmSetDecay,
          maxEntries
        );
        const tmp = `${warmPath}.${randomUUID()}.tmp`;
        await writeFile(
          tmp,
          JSON.stringify({ entries, savedAtMs: Date.now() }),
          "utf8"
        );
        await rename(tmp, warmPath);
        return entries.length;
      },
    });
  }

  /** Pre-populates local disk cache from `_warmset.json` within `budgetBytes`. */
  prewarm(
    budgetBytes = Math.floor(this.maxBytes * 0.5)
  ): Effect.Effect<
    { readonly bytesLoaded: number; readonly keysLoaded: number },
    LogicError
  > {
    const self = this;
    return Effect.gen(function* () {
      const warmPath = join(self.cacheDir, WARM_SET_FILE);
      const raw = yield* Effect.tryPromise({
        catch: (error) =>
          toLogicError("DiskCachedObjectStore.prewarm(read)", error),
        try: async () => {
          try {
            return await readFile(warmPath, "utf8");
          } catch (error) {
            if (errorCode(error) === "ENOENT") {
              return undefined;
            }
            throw error;
          }
        },
      });
      if (raw === undefined) {
        return { bytesLoaded: 0, keysLoaded: 0 };
      }
      const parsed = JSON.parse(raw) as WarmSetRecord;
      let bytesLoaded = 0;
      let keysLoaded = 0;
      for (const item of parsed.entries ?? []) {
        if (bytesLoaded >= budgetBytes) {
          break;
        }
        if (!self.shouldCache(item.key)) {
          continue;
        }
        const data = yield* self.backing.get(item.key);
        if (data === undefined) {
          continue;
        }
        if (bytesLoaded + data.byteLength > budgetBytes) {
          continue;
        }
        yield* Effect.tryPromise({
          catch: (error) =>
            toLogicError(`DiskCachedObjectStore.prewarm("${item.key}")`, error),
          try: () => self.writeCacheFile(item.key, data),
        });
        bytesLoaded += data.byteLength;
        keysLoaded += 1;
      }
      return { bytesLoaded, keysLoaded };
    });
  }
}
