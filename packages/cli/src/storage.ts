/**
 * Concrete I/O ObjectStore adapters (FsObjectStore, DiskCachedObjectStore, S3ObjectStore, SqlObjectStore, SqliteObjectStore) and verified store-spec openers (openObjectStoreFromSpec, openStoreFromSpec) for @lionlang/cli.
 */

import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LogicError } from "@lionlang/core/errors/evaluation";
import {
  type ObjectStore,
  ObjectStoreJournalStore,
  openObjectStoreJournal,
  probeObjectStoreConditionalWrites,
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import {
  DiskCachedObjectStore,
  type DiskCachedObjectStoreOptions,
} from "./disk-cached-object-store.ts";
import { FsObjectStore } from "./fs-object-store.ts";
import {
  S3ObjectStore,
  type S3ObjectStoreOptions,
  toLogicError,
} from "./s3-object-store.ts";
import { SqlObjectStore, type SqlStorageDriver } from "./sql-object-store.ts";
import { isS3CasProbeAccepted, shouldProbeS3Cas } from "./storage-kernel.ts";

export {
  DiskCachedObjectStore,
  type DiskCachedObjectStoreOptions,
} from "./disk-cached-object-store.ts";
export { FsObjectStore } from "./fs-object-store.ts";
export { S3ObjectStore, type S3ObjectStoreOptions } from "./s3-object-store.ts";
export { SqlObjectStore, type SqlStorageDriver } from "./sql-object-store.ts";

export interface RawSqliteStatement {
  readonly all: (...params: unknown[]) => unknown[];
  readonly run: (...params: unknown[]) => {
    readonly changes?: number | bigint;
  };
}

export interface RawSqliteDb {
  readonly close: () => void;
  readonly exec: (sql: string) => void;
  readonly prepare: (sql: string) => RawSqliteStatement;
}

export interface OpenedObjectStore {
  readonly close?: () => void;
  readonly objectStore: ObjectStore;
  readonly prefix: string;
}

export interface OpenObjectStoreOptions {
  readonly cacheDir?: string;
  readonly cacheMaxBytes?: number;
  readonly s3?: Partial<S3ObjectStoreOptions>;
}

export interface OpenedStore extends OpenedObjectStore {
  readonly casMode?: "multi_writer" | "single_writer";
  readonly journalStore: ObjectStoreJournalStore;
}

export interface OpenStoreOptions {
  readonly allowSingleWriterFallback?: boolean;
  readonly cacheDir?: string;
  readonly cacheMaxBytes?: number;
  readonly replica?: boolean;
  readonly s3?: Partial<S3ObjectStoreOptions>;
  readonly skipCasProbe?: boolean;
}

const SQLITE_PRAGMAS: string =
  "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;";

/** Zero-dependency SQLite-backed `ObjectStore` using `bun:sqlite` under Bun or built-in `node:sqlite` under Node 22+, with WAL mode and ACID primary-key CAS. */
export class SqliteObjectStore extends SqlObjectStore {
  private readonly rawDb: RawSqliteDb;

  private constructor(rawDb: RawSqliteDb, driver: SqlStorageDriver) {
    super(driver);
    this.rawDb = rawDb;
  }

  static open(dbPath: string): Effect.Effect<SqliteObjectStore, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`SqliteObjectStore.open("${dbPath}")`, error),
      try: async () => {
        const rawDb = await openNativeSqlite(dbPath);
        const driver = {
          execute: (sql: string, params: readonly unknown[] = []) => {
            const stmt = rawDb.prepare(sql);
            const info = stmt.run(...params);
            return { changes: Number(info?.changes ?? 0) };
          },
          query: ((sql: string, params: readonly unknown[] = []) => {
            const stmt = rawDb.prepare(sql);
            return stmt.all(...params);
          }) as SqlStorageDriver["query"],
        } as SqlStorageDriver;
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

const openNativeSqlite = async (dbPath: string): Promise<RawSqliteDb> => {
  if (dbPath !== ":memory:") {
    await mkdir(dirname(resolve(dbPath)), { recursive: true });
  }
  const isBun =
    typeof (globalThis as { readonly Bun?: unknown }).Bun !== "undefined";
  const modName = isBun ? "bun:sqlite" : "node:sqlite";
  const req = createRequire(import.meta.url);
  const mod = req(modName) as {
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

/** Parses a `--store` specification into a concrete `ObjectStore` + prefix (`sqlite://`, `s3://`, `file://`, or local path). */
export const openObjectStoreFromSpec = (
  spec: string,
  options: OpenObjectStoreOptions = {}
): Effect.Effect<OpenedObjectStore, LogicError> =>
  Effect.gen(function* () {
    const wrapCache = (store: ObjectStore) => {
      if (options.cacheDir === undefined) {
        return store;
      }
      const cacheOptions = (
        options.cacheMaxBytes === undefined
          ? { backing: store, cacheDir: options.cacheDir }
          : {
              backing: store,
              cacheDir: options.cacheDir,
              maxBytes: options.cacheMaxBytes,
            }
      ) as DiskCachedObjectStoreOptions;
      return new DiskCachedObjectStore(cacheOptions);
    };
    if (spec.startsWith("sqlite://")) {
      const dbPath = spec.slice(9);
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
      const rest = spec.slice(5);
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
        objectStore: wrapCache(
          new S3ObjectStore({ ...(options.s3 ?? {}), bucket })
        ),
        prefix,
      };
    }
    const dir = spec.startsWith("file://") ? fileURLToPath(spec) : spec;
    return { objectStore: wrapCache(new FsObjectStore(dir)), prefix: "" };
  });

/** Parses a `--store` specification into a concrete `ObjectStoreJournalStore`, probing S3 `If-None-Match: *` enforcement for writers unless skipped or replica mode is set. */
export const openStoreFromSpec = (
  spec: string,
  options: OpenStoreOptions = {}
): Effect.Effect<OpenedStore, LogicError> =>
  Effect.gen(function* () {
    const opened = yield* openObjectStoreFromSpec(spec, options);
    let casMode = undefined as "multi_writer" | "single_writer" | undefined;
    if (
      shouldProbeS3Cas(
        spec.startsWith("s3://"),
        options.replica === true,
        options.skipCasProbe === true
      )
    ) {
      const probe = yield* probeObjectStoreConditionalWrites(
        opened.objectStore,
        opened.prefix
      );
      if (
        !isS3CasProbeAccepted(
          probe.supported,
          options.allowSingleWriterFallback === true
        )
      ) {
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
    if (casMode === undefined) {
      return { ...opened, journalStore };
    }
    return { ...opened, casMode, journalStore };
  });
