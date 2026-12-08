/**
 * Concrete I/O `ObjectStore` adapters for `@lionlang/cli`:
 * - `FsObjectStore`: local filesystem with atomic temp+rename writes and
 *   POSIX create-exclusive (`wx` / `O_CREAT | O_EXCL`) `putIfNotExists` CAS.
 * - `S3ObjectStore`: zero-dependency S3 / Cloudflare R2 / MinIO / Tigris / GCS
 *   HTTP adapter using Web Crypto AWS SigV4 and `If-None-Match: *` CAS.
 * - `openStoreFromSpec`: parses `file://`, local paths, or `s3://bucket/prefix`
 *   into an `ObjectStoreJournalStore` (writer or read-only replica).
 */
import { randomUUID } from "node:crypto";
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
  sliceByteRange,
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import { DiskCachedObjectStore as DiskCachedObjectStoreImpl } from "./disk-cached-object-store.ts";
import {
  errorCode,
  normalizeObjectKey,
  S3ObjectStore as S3ObjectStoreImpl,
  type S3ObjectStoreOptions,
  toLogicError,
} from "./s3-object-store.ts";
import {
  SqlObjectStore as SqlObjectStoreImpl,
  type SqlStorageDriver,
} from "./sql-object-store.ts";

export type { DiskCachedObjectStoreOptions } from "./disk-cached-object-store.ts";
export type { S3ObjectStoreOptions } from "./s3-object-store.ts";
export type { SqlStorageDriver } from "./sql-object-store.ts";

/** Local disk read-through cache in front of any `ObjectStore` (extracted to `./disk-cached-object-store.ts`). */
export const DiskCachedObjectStore = DiskCachedObjectStoreImpl;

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

  vacuum(): void {
    this.rawDb.exec("PRAGMA wal_checkpoint(TRUNCATE); VACUUM;");
  }

  close(): void {
    this.rawDb.close();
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
