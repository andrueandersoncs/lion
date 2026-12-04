/**
 * Concrete I/O `ObjectStore` adapters for `@lionlang/cli`:
 * - `FsObjectStore`: local filesystem with atomic temp+rename writes and
 *   POSIX create-exclusive (`wx` / `O_CREAT | O_EXCL`) `putIfNotExists` CAS.
 * - `S3ObjectStore`: zero-dependency S3 / Cloudflare R2 / MinIO / Tigris / GCS
 *   HTTP adapter using Web Crypto AWS SigV4 and `If-None-Match: *` CAS.
 * - `openStoreFromSpec`: parses `file://`, local paths, or `s3://bucket/prefix`
 *   into an `ObjectStoreJournalStore` (writer or read-only replica).
 */
import { createHash, randomUUID } from "node:crypto";
import {
  open as fsOpen,
  stat as fsStat,
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ConflictError, LogicError } from "@lionlang/core/errors/evaluation";
import {
  type ObjectStore,
  ObjectStoreJournalStore,
  openObjectStoreJournal,
  probeObjectStoreConditionalWrites,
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
  normalizeObjectKey,
  S3ObjectStore as S3ObjectStoreImpl,
  type S3ObjectStoreOptions,
  toLogicError,
  type WarmSetEntry,
} from "./s3-object-store.ts";
import {
  SqlObjectStore as SqlObjectStoreImpl,
  type SqlStorageDriver,
} from "./sql-object-store.ts";

export type { S3ObjectStoreOptions } from "./s3-object-store.ts";
export type { SqlStorageDriver } from "./sql-object-store.ts";

/** Zero-dependency S3 / R2 / MinIO / Tigris / GCS `ObjectStore` (extracted to `./s3-object-store.ts`). */
export const S3ObjectStore = S3ObjectStoreImpl;

/** Portable SQL `ObjectStore` adapter (extracted to `./sql-object-store.ts`). */
export const SqlObjectStore = SqlObjectStoreImpl;

const walkFiles = async (
  dir: string,
  root: string,
  out: string[]
): Promise<void> => {
  let entries: readonly import("node:fs").Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return;
    }
    throw error;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(full, root, out);
    } else if (entry.isFile() && !entry.name.endsWith(".tmp")) {
      const rel = relative(root, full).split(sep).join("/");
      out.push(rel);
    }
  }
};

/**
 * Local filesystem `ObjectStore` using atomic `wx` (`O_CREAT | O_EXCL`)
 * creation for `putIfNotExists` CAS and temp-file rename for `put`.
 */
export class FsObjectStore implements ObjectStore {
  readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = resolve(rootDir);
  }

  private resolvePath(key: string): string {
    const normalized = normalizeObjectKey(key);
    const full = resolve(this.rootDir, normalized);
    if (full !== this.rootDir && !full.startsWith(`${this.rootDir}${sep}`)) {
      throw new Error(`Object key "${key}" escapes root directory.`);
    }
    return full;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`FsObjectStore.get("${path}")`, error),
      try: async () => {
        try {
          const buf = await readFile(this.resolvePath(path));
          return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        } catch (error) {
          if (errorCode(error) === "ENOENT") {
            return undefined;
          }
          throw error;
        }
      },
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
      return yield* Effect.tryPromise({
        catch: (error) =>
          toLogicError(`FsObjectStore.getRange("${path}")`, error),
        try: async () => {
          let fh: Awaited<ReturnType<typeof fsOpen>> | undefined;
          try {
            fh = await fsOpen(self.resolvePath(path), "r");
          } catch (error) {
            if (errorCode(error) === "ENOENT") {
              return undefined;
            }
            throw error;
          }
          try {
            const { size } = await fh.stat();
            const lo =
              start < 0
                ? Math.max(0, size + Math.trunc(start))
                : Math.max(0, Math.min(size, Math.floor(start)));
            const hi =
              end === undefined
                ? size
                : Math.max(lo, Math.min(size, Math.floor(end)));
            if (hi <= lo) {
              return new Uint8Array(0);
            }
            const buf = Buffer.alloc(hi - lo);
            const { bytesRead } = await fh.read(buf, 0, hi - lo, lo);
            return new Uint8Array(buf.buffer, buf.byteOffset, bytesRead);
          } finally {
            await fh.close();
          }
        },
      });
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`FsObjectStore.put("${path}")`, error),
      try: async () => {
        const target = this.resolvePath(path);
        const parent = dirname(target);
        await mkdir(parent, { recursive: true });
        const tmp = `${target}.${randomUUID()}.tmp`;
        await writeFile(tmp, data);
        await rename(tmp, target);
      },
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    return Effect.tryPromise({
      catch: (error) => {
        if (errorCode(error) === "EEXIST") {
          return new ConflictError({
            actual: 1,
            expected: 0,
            message: `Object "${path}" already exists (CAS failed).`,
          });
        }
        return toLogicError(`FsObjectStore.putIfNotExists("${path}")`, error);
      },
      try: async () => {
        const target = this.resolvePath(path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, data, { flag: "wx" });
      },
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`FsObjectStore.list("${prefix}")`, error),
      try: async () => {
        const normalized = normalizeObjectKey(prefix);
        const results: string[] = [];
        await walkFiles(this.rootDir, this.rootDir, results);
        return results.filter((key) => key.startsWith(normalized)).sort();
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`FsObjectStore.delete("${path}")`, error),
      try: async () => {
        try {
          await unlink(this.resolvePath(path));
        } catch (error) {
          if (errorCode(error) !== "ENOENT") {
            throw error;
          }
        }
      },
    });
  }

  stat(
    path: string
  ): Effect.Effect<
    { readonly modifiedAtMs: number; readonly size: number } | undefined,
    LogicError
  > {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`FsObjectStore.stat("${path}")`, error),
      try: async () => {
        try {
          const info = await fsStat(this.resolvePath(path));
          return {
            modifiedAtMs: info.mtimeMs,
            size: info.size,
          };
        } catch (error) {
          if (errorCode(error) === "ENOENT") {
            return undefined;
          }
          throw error;
        }
      },
    });
  }
}

interface RawSqliteStatement {
  readonly all: (...params: unknown[]) => unknown[];
  readonly run: (...params: unknown[]) => {
    readonly changes?: number | bigint;
  };
}

interface RawSqliteDb {
  readonly close: () => void;
  readonly exec: (sql: string) => void;
  readonly prepare: (sql: string) => RawSqliteStatement;
}

const openNativeSqlite = async (dbPath: string): Promise<RawSqliteDb> => {
  if (dbPath !== ":memory:") {
    await mkdir(dirname(resolve(dbPath)), { recursive: true });
  }
  const isBun =
    typeof (globalThis as { readonly Bun?: unknown }).Bun !== "undefined";
  if (isBun) {
    const modName = "bun:sqlite";
    const mod = (await import(modName)) as {
      readonly Database: new (path: string) => RawSqliteDb;
    };
    const db = new mod.Database(dbPath);
    if (dbPath !== ":memory:") {
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    }
    return db;
  }
  const modName = "node:sqlite";
  const mod = (await import(modName)) as {
    readonly DatabaseSync: new (path: string) => RawSqliteDb;
  };
  const db = new mod.DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
  }
  return db;
};

/**
 * Zero-dependency SQLite-backed `ObjectStore` using `bun:sqlite` under Bun or
 * built-in `node:sqlite` under Node 22+, with WAL mode and ACID primary-key CAS.
 */
export class SqliteObjectStore extends SqlObjectStoreImpl {
  private readonly rawDb: RawSqliteDb;

  private constructor(rawDb: RawSqliteDb, driver: SqlStorageDriver) {
    super(driver);
    this.rawDb = rawDb;
  }

  static open(dbPath: string): Effect.Effect<SqliteObjectStore, LogicError> {
    return Effect.tryPromise({
      catch: (error) =>
        toLogicError(`SqliteObjectStore.open("${dbPath}")`, error),
      try: async () => {
        const rawDb = await openNativeSqlite(dbPath);
        const driver: SqlStorageDriver = {
          execute: (sql, params = []) => {
            const stmt = rawDb.prepare(sql);
            const info = stmt.run(...params);
            return { changes: Number(info?.changes ?? 0) };
          },
          query: <Row extends Record<string, unknown>>(
            sql: string,
            params: readonly unknown[] = []
          ) => {
            const stmt = rawDb.prepare(sql);
            return stmt.all(...params) as readonly Row[];
          },
        };
        return new SqliteObjectStore(rawDb, driver);
      },
    });
  }

  close(): void {
    this.rawDb.close();
  }
}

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

export interface OpenedObjectStore {
  readonly close?: () => void;
  readonly objectStore: ObjectStore;
  readonly prefix: string;
}

/**
 * Parses a `--store` specification into a concrete `ObjectStore` + prefix:
 * - `sqlite:///path/to/store.db` or `sqlite://:memory:` -> `SqliteObjectStore`
 * - `s3://bucket/optional/prefix` -> `S3ObjectStore`
 * - `file:///path/to/dir` or local path -> `FsObjectStore`
 */
export const openObjectStoreFromSpec = (
  spec: string,
  options: {
    readonly cacheDir?: string;
    readonly cacheMaxBytes?: number;
    readonly s3?: Partial<S3ObjectStoreOptions>;
  } = {}
): Effect.Effect<OpenedObjectStore, LogicError> =>
  Effect.gen(function* () {
    const wrapCache = (store: ObjectStore): ObjectStore =>
      options.cacheDir === undefined
        ? store
        : new DiskCachedObjectStore({
            backing: store,
            cacheDir: options.cacheDir,
            ...(options.cacheMaxBytes === undefined
              ? {}
              : { maxBytes: options.cacheMaxBytes }),
          });
    if (spec.startsWith("sqlite://")) {
      const dbPath = spec.slice("sqlite://".length);
      if (dbPath === "") {
        return yield* Effect.fail(
          new LogicError({
            message: `Invalid SQLite store URL "${spec}": expected sqlite://<path> or sqlite://:memory:.`,
          })
        );
      }
      const sqlite = yield* SqliteObjectStore.open(dbPath);
      return {
        close: () => sqlite.close(),
        objectStore: wrapCache(sqlite),
        prefix: "",
      };
    }
    if (spec.startsWith("s3://")) {
      const rest = spec.slice("s3://".length);
      const slash = rest.indexOf("/");
      const bucket = slash < 0 ? rest : rest.slice(0, slash);
      const prefix = slash < 0 ? "" : rest.slice(slash + 1);
      if (bucket === "") {
        return yield* Effect.fail(
          new LogicError({
            message: `Invalid S3 store URL "${spec}": expected s3://<bucket>[/<prefix>].`,
          })
        );
      }
      return {
        objectStore: wrapCache(new S3ObjectStore({ ...options.s3, bucket })),
        prefix,
      };
    }
    const dir = spec.startsWith("file://") ? fileURLToPath(spec) : spec;
    return {
      objectStore: wrapCache(new FsObjectStore(dir)),
      prefix: "",
    };
  });

export interface OpenedStore extends OpenedObjectStore {
  readonly casMode?: "multi_writer" | "single_writer";
  readonly journalStore: ObjectStoreJournalStore;
}

/**
 * Parses a `--store` specification into a concrete `ObjectStoreJournalStore`:
 * - `sqlite:///path/to/store.db` or `sqlite://:memory:` -> `SqliteObjectStore`
 * - `s3://bucket/optional/prefix` -> `S3ObjectStore`
 * - `file:///path/to/dir` or local path -> `FsObjectStore`
 *
 * When `replica` is false (default), probes S3 `If-None-Match: *` enforcement
 * (failing closed unless `allowSingleWriterFallback` is set) and claims writer
 * ownership by CAS-bumping `writerEpoch`; when `replica` is true, opens
 * read-only without probing or fencing.
 */
export const openStoreFromSpec = (
  spec: string,
  options: {
    readonly allowSingleWriterFallback?: boolean;
    readonly cacheDir?: string;
    readonly cacheMaxBytes?: number;
    readonly replica?: boolean;
    readonly s3?: Partial<S3ObjectStoreOptions>;
    readonly skipCasProbe?: boolean;
  } = {}
): Effect.Effect<OpenedStore, LogicError> =>
  Effect.gen(function* () {
    const opened = yield* openObjectStoreFromSpec(spec, options);
    let casMode: "multi_writer" | "single_writer" | undefined;
    if (
      !(options.replica || options.skipCasProbe) &&
      spec.startsWith("s3://")
    ) {
      const probe = yield* probeObjectStoreConditionalWrites(
        opened.objectStore,
        opened.prefix
      );
      if (!(probe.supported || options.allowSingleWriterFallback)) {
        return yield* Effect.fail(
          new LogicError({
            message: `S3 endpoint for "${spec}" did not enforce If-None-Match: * conditional writes; pass allowSingleWriterFallback: true to open in single_writer mode.`,
          })
        );
      }
      casMode = probe.mode;
    }
    const journalStore = options.replica
      ? new ObjectStoreJournalStore(opened.objectStore, opened.prefix)
      : yield* openObjectStoreJournal(opened.objectStore, opened.prefix);
    return {
      ...opened,
      ...(casMode === undefined ? {} : { casMode }),
      journalStore,
    };
  });
