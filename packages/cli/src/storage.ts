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
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import {
  defaultShouldCacheKey,
  defaultTenantFromKey,
  errorCode,
  normalizeObjectKey,
  S3ObjectStore as S3ObjectStoreImpl,
  type S3ObjectStoreOptions,
  toLogicError,
} from "./s3-object-store.ts";

export type { S3ObjectStoreOptions } from "./s3-object-store.ts";

/** Zero-dependency S3 / R2 / MinIO / Tigris / GCS `ObjectStore` (extracted to `./s3-object-store.ts`). */
export const S3ObjectStore = S3ObjectStoreImpl;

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

/** Minimal SQL driver contract compatible with `bun:sqlite`, `node:sqlite`, D1, and DO SQLite. */
export interface SqlStorageDriver {
  readonly execute: (
    sql: string,
    params?: readonly unknown[]
  ) => { readonly changes: number } | Promise<{ readonly changes: number }>;
  readonly query: <Row extends Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[]
  ) => readonly Row[] | Promise<readonly Row[]>;
}

/**
 * `ObjectStore` backed by any SQLite-compatible `SqlStorageDriver`, using a
 * single `PRIMARY KEY` table (`lion_objects`) and `INSERT OR IGNORE` for
 * ACID-enforced `putIfNotExists` CAS.
 */
export class SqlObjectStore implements ObjectStore {
  private readonly driver: SqlStorageDriver;
  private readonly tableName: string;
  private initialized = false;

  constructor(driver: SqlStorageDriver, tableName = "lion_objects") {
    this.driver = driver;
    this.tableName = tableName;
  }

  private async ensureTable(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await this.driver.execute(
      `CREATE TABLE IF NOT EXISTS ${this.tableName} (path TEXT PRIMARY KEY, data BLOB NOT NULL, modified_at INTEGER NOT NULL DEFAULT 0)`
    );
    try {
      await this.driver.execute(
        `ALTER TABLE ${this.tableName} ADD COLUMN modified_at INTEGER NOT NULL DEFAULT 0`
      );
    } catch {
      // Column already exists on fresh or migrated tables.
    }
    this.initialized = true;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`SqlObjectStore.get("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        const rows = await this.driver.query<{ readonly data: Uint8Array }>(
          `SELECT data FROM ${this.tableName} WHERE path = ?`,
          [path]
        );
        const data = rows[0]?.data;
        return data === undefined ? undefined : new Uint8Array(data);
      },
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`SqlObjectStore.put("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        await this.driver.execute(
          `INSERT OR REPLACE INTO ${this.tableName} (path, data, modified_at) VALUES (?, ?, ?)`,
          [path, new Uint8Array(data), Date.now()]
        );
      },
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const result = yield* Effect.tryPromise({
        catch: (error) =>
          toLogicError(`SqlObjectStore.putIfNotExists("${path}")`, error),
        try: async () => {
          await self.ensureTable();
          return self.driver.execute(
            `INSERT OR IGNORE INTO ${self.tableName} (path, data, modified_at) VALUES (?, ?, ?)`,
            [path, new Uint8Array(data), Date.now()]
          );
        },
      });
      if (result.changes === 0) {
        return yield* Effect.fail(
          new ConflictError({
            actual: 1,
            expected: 0,
            message: `Object "${path}" already exists (CAS failed).`,
          })
        );
      }
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`SqlObjectStore.list("${prefix}")`, error),
      try: async () => {
        await this.ensureTable();
        const rows =
          prefix === ""
            ? await this.driver.query<{ readonly path: string }>(
                `SELECT path FROM ${this.tableName} ORDER BY path`
              )
            : await this.driver.query<{ readonly path: string }>(
                `SELECT path FROM ${this.tableName} WHERE substr(path, 1, ?) = ? ORDER BY path`,
                [prefix.length, prefix]
              );
        return rows.map((row) => row.path);
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`SqlObjectStore.delete("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        await this.driver.execute(
          `DELETE FROM ${this.tableName} WHERE path = ?`,
          [path]
        );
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
      catch: (error) => toLogicError(`SqlObjectStore.stat("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        const rows = await this.driver.query<{
          readonly modifiedAt: number;
          readonly sizeBytes: number;
        }>(
          `SELECT length(data) AS sizeBytes, modified_at AS modifiedAt FROM ${this.tableName} WHERE path = ?`,
          [path]
        );
        const row = rows[0];
        if (row === undefined) {
          return undefined;
        }
        const persisted = Number(row.modifiedAt ?? 0);
        return {
          modifiedAtMs: persisted > 0 ? persisted : Date.now(),
          size: Number(row.sizeBytes ?? 0),
        };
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

const SQLITE_PRAGMAS =
  "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;";

const openNativeSqlite = async (dbPath: string): Promise<RawSqliteDb> => {
  if (dbPath !== ":memory:") {
    await mkdir(dirname(resolve(dbPath)), { recursive: true });
  }
  const isBun =
    typeof (globalThis as { readonly Bun?: unknown }).Bun !== "undefined";
  const mod = (await import(isBun ? "bun:sqlite" : "node:sqlite")) as {
    readonly Database?: new (path: string) => RawSqliteDb;
    readonly DatabaseSync?: new (path: string) => RawSqliteDb;
  };
  const Ctor = (isBun ? mod.Database : mod.DatabaseSync) as new (
    path: string
  ) => RawSqliteDb;
  const db = new Ctor(dbPath);
  if (dbPath !== ":memory:") {
    db.exec(SQLITE_PRAGMAS);
  }
  return db;
};

/**
 * Zero-dependency SQLite-backed `ObjectStore` using `bun:sqlite` under Bun or
 * built-in `node:sqlite` under Node 22+, with WAL mode and ACID primary-key CAS.
 */
export class SqliteObjectStore extends SqlObjectStore {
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
  /** Predicate deciding whether an object key is immutable/safe to cache locally. */
  readonly shouldCache?: (key: string) => boolean;
  /** Optional tenant classifier for per-tenant fair weighted eviction. */
  readonly tenantFromKey?: (key: string) => string;
  /** Relative eviction share weights per tenant (default 1.0). */
  readonly tenantWeights?: Readonly<Record<string, number>>;
  /** Exponential decay factor applied when persisting `_warmset.json` (default 0.5). */
  readonly warmSetDecay?: number;
}

interface DiskCacheEntry {
  readonly filePath: string;
  hits: number;
  readonly key: string;
  readonly sizeBytes: number;
  readonly tenant: string;
  visited: boolean;
}

interface WarmSetRecord {
  readonly entries: readonly { readonly key: string; readonly score: number }[];
  readonly savedAtMs: number;
}

const DEFAULT_DISK_CACHE_MAX_BYTES = 256 * 1024 * 1024;
const WARM_SET_FILE = "_warmset.json";

/**
 * Non-authoritative local disk read-through cache in front of any `ObjectStore`.
 *
 * Features SIEVE scan-resistant eviction, active-read `pin`/`unpin`, per-tenant
 * weighted fair eviction, atomic temp+rename writes, and decayed `_warmset.json`
 * persistence with budgeted restart `prewarm()`.
 */
export class DiskCachedObjectStore implements ObjectStore {
  readonly backing: ObjectStore;
  readonly cacheDir: string;
  readonly maxBytes: number;
  private readonly shouldCache: (key: string) => boolean;
  private readonly tenantFromKey: (key: string) => string;
  private readonly tenantWeights: Readonly<Record<string, number>>;
  private readonly warmSetDecay: number;

  private readonly entries = new Map<string, DiskCacheEntry>();
  private readonly order: string[] = [];
  private readonly pins = new Map<string, number>();
  private readonly tenantBytes = new Map<string, number>();
  private hand = 0;
  private bytesUsed = 0;
  private _hits = 0;
  private _misses = 0;
  private _evictions = 0;

  constructor(options: DiskCachedObjectStoreOptions) {
    this.backing = options.backing;
    this.cacheDir = resolve(options.cacheDir);
    this.maxBytes = Math.max(
      1024,
      Math.floor(options.maxBytes ?? DEFAULT_DISK_CACHE_MAX_BYTES)
    );
    this.shouldCache = options.shouldCache ?? defaultShouldCacheKey;
    this.tenantFromKey = options.tenantFromKey ?? defaultTenantFromKey;
    this.tenantWeights = options.tenantWeights ?? {};
    this.warmSetDecay = options.warmSetDecay ?? 0.5;
  }

  private diskPathForKey(key: string): string {
    const digest = createHash("sha256").update(key, "utf8").digest("hex");
    return join(this.cacheDir, "objects", digest.slice(0, 2), `${digest}.bin`);
  }

  stats(): {
    readonly bytesUsed: number;
    readonly entries: number;
    readonly evictions: number;
    readonly hits: number;
    readonly misses: number;
  } {
    return {
      bytesUsed: this.bytesUsed,
      entries: this.entries.size,
      evictions: this._evictions,
      hits: this._hits,
      misses: this._misses,
    };
  }

  pin(key: string): void {
    this.pins.set(key, (this.pins.get(key) ?? 0) + 1);
  }

  unpin(key: string): void {
    const next = (this.pins.get(key) ?? 0) - 1;
    if (next <= 0) {
      this.pins.delete(key);
    } else {
      this.pins.set(key, next);
    }
  }

  private isPinned(key: string): boolean {
    return (this.pins.get(key) ?? 0) > 0;
  }

  private removeEntry(key: string): DiskCacheEntry | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return undefined;
    }
    this.entries.delete(key);
    const idx = this.order.indexOf(key);
    if (idx >= 0) {
      this.order.splice(idx, 1);
      if (this.order.length === 0) {
        this.hand = 0;
      } else if (idx < this.hand) {
        this.hand -= 1;
      } else if (this.hand >= this.order.length) {
        this.hand = 0;
      }
    }
    this.bytesUsed = Math.max(0, this.bytesUsed - entry.sizeBytes);
    const prevTenantBytes = this.tenantBytes.get(entry.tenant) ?? 0;
    const nextTenantBytes = Math.max(0, prevTenantBytes - entry.sizeBytes);
    if (nextTenantBytes === 0) {
      this.tenantBytes.delete(entry.tenant);
    } else {
      this.tenantBytes.set(entry.tenant, nextTenantBytes);
    }
    return entry;
  }

  private pickOverQuotaTenant(): string | undefined {
    let bestTenant: string | undefined;
    let bestRatio = 0;
    for (const [tenant, used] of this.tenantBytes) {
      const weight = Math.max(0.01, this.tenantWeights[tenant] ?? 1);
      const ratio = used / weight;
      if (ratio > bestRatio) {
        bestRatio = ratio;
        bestTenant = tenant;
      }
    }
    return this.tenantBytes.size > 1 ? bestTenant : undefined;
  }

  private async evictInPass(
    preferTenant: string | undefined
  ): Promise<boolean> {
    const maxSteps = this.order.length * 2 + 1;
    for (let step = 0; step < maxSteps && this.order.length > 0; step++) {
      const idx = this.hand % this.order.length;
      const key = this.order[idx];
      if (key === undefined) {
        break;
      }
      const entry = this.entries.get(key);
      this.hand = (idx + 1) % this.order.length;
      if (
        entry === undefined ||
        this.isPinned(key) ||
        (preferTenant !== undefined && entry.tenant !== preferTenant)
      ) {
        continue;
      }
      if (entry.visited) {
        entry.visited = false;
        continue;
      }
      const removed = this.removeEntry(key);
      if (removed !== undefined) {
        this._evictions += 1;
        try {
          await unlink(removed.filePath);
        } catch {
          // Ignore ENOENT on non-authoritative cache file
        }
        return true;
      }
    }
    return false;
  }

  private async evictOne(): Promise<boolean> {
    if (this.order.length === 0) {
      return false;
    }
    const preferTenant = this.pickOverQuotaTenant();
    if (preferTenant !== undefined && (await this.evictInPass(preferTenant))) {
      return true;
    }
    return this.evictInPass(undefined);
  }

  private async writeCacheFile(key: string, data: Uint8Array): Promise<void> {
    if (data.byteLength > this.maxBytes) {
      return;
    }
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      this.removeEntry(key);
    }
    while (this.bytesUsed + data.byteLength > this.maxBytes) {
      const evicted = await this.evictOne();
      if (!evicted) {
        return;
      }
    }
    const filePath = this.diskPathForKey(key);
    await mkdir(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${randomUUID()}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, filePath);
    const tenant = this.tenantFromKey(key);
    this.entries.set(key, {
      filePath,
      hits: 1,
      key,
      sizeBytes: data.byteLength,
      tenant,
      visited: false,
    });
    this.order.push(key);
    this.bytesUsed += data.byteLength;
    this.tenantBytes.set(
      tenant,
      (this.tenantBytes.get(tenant) ?? 0) + data.byteLength
    );
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      if (!self.shouldCache(path)) {
        return yield* self.backing.get(path);
      }
      self.pin(path);
      try {
        const entry = self.entries.get(path);
        if (entry !== undefined) {
          const cached = yield* Effect.tryPromise({
            catch: (error) =>
              toLogicError(`DiskCachedObjectStore.read("${path}")`, error),
            try: async () => {
              try {
                const buf = await readFile(entry.filePath);
                return new Uint8Array(
                  buf.buffer,
                  buf.byteOffset,
                  buf.byteLength
                );
              } catch (error) {
                if (errorCode(error) === "ENOENT") {
                  return undefined;
                }
                throw error;
              }
            },
          });
          if (cached !== undefined) {
            entry.visited = true;
            entry.hits += 1;
            self._hits += 1;
            return cached;
          }
          self.removeEntry(path);
        }
        self._misses += 1;
        const fresh = yield* self.backing.get(path);
        if (fresh !== undefined) {
          yield* Effect.tryPromise({
            catch: (error) =>
              toLogicError(`DiskCachedObjectStore.write("${path}")`, error),
            try: () => self.writeCacheFile(path, fresh),
          });
        }
        return fresh;
      } finally {
        self.unpin(path);
      }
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
      const removed = self.removeEntry(path);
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
        const merged = new Map<string, number>();
        try {
          const prevRaw = await readFile(warmPath, "utf8");
          const prev = JSON.parse(prevRaw) as WarmSetRecord;
          for (const item of prev.entries ?? []) {
            const decayed = item.score * this.warmSetDecay;
            if (decayed >= 0.1) {
              merged.set(item.key, decayed);
            }
          }
        } catch {
          // No prior warm set
        }
        for (const entry of this.entries.values()) {
          merged.set(entry.key, (merged.get(entry.key) ?? 0) + entry.hits);
        }
        const entries = [...merged.entries()]
          .map(([key, score]) => ({ key, score: Number(score.toFixed(4)) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, maxEntries);
        const payload: WarmSetRecord = {
          entries,
          savedAtMs: Date.now(),
        };
        const tmp = `${warmPath}.${randomUUID()}.tmp`;
        await writeFile(tmp, JSON.stringify(payload), "utf8");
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
  readonly journalStore: ObjectStoreJournalStore;
}

/**
 * Parses a `--store` specification into a concrete `ObjectStoreJournalStore`:
 * - `sqlite:///path/to/store.db` or `sqlite://:memory:` -> `SqliteObjectStore`
 * - `s3://bucket/optional/prefix` -> `S3ObjectStore`
 * - `file:///path/to/dir` or local path -> `FsObjectStore`
 *
 * When `replica` is false (default), claims writer ownership by CAS-bumping
 * `writerEpoch`; when `replica` is true, opens read-only without fencing.
 */
export const openStoreFromSpec = (
  spec: string,
  options: {
    readonly cacheDir?: string;
    readonly cacheMaxBytes?: number;
    readonly replica?: boolean;
    readonly s3?: Partial<S3ObjectStoreOptions>;
  } = {}
): Effect.Effect<OpenedStore, LogicError> =>
  Effect.gen(function* () {
    const opened = yield* openObjectStoreFromSpec(spec, options);
    const journalStore = options.replica
      ? new ObjectStoreJournalStore(opened.objectStore, opened.prefix)
      : yield* openObjectStoreJournal(opened.objectStore, opened.prefix);
    return { ...opened, journalStore };
  });
