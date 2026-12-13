/**
 * Concrete I/O ObjectStore adapters (FsObjectStore, SqlObjectStore, SqliteObjectStore) and verified store-spec openers (openObjectStoreFromSpec, openStoreFromSpec).
 */

import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LogicError } from "@lionlang/core/errors";
import {
  type ObjectStore,
  ObjectStoreJournalStore,
  openObjectStoreJournal,
  probeObjectStoreConditionalWrites,
} from "@lionlang/core/logic";
import { Effect } from "effect";
import { FsObjectStore } from "./fs-object-store.ts";
import { S3ObjectStore, type S3ObjectStoreOptions } from "./s3-object-store.ts";
import { SqlObjectStore, type SqlStorageDriver } from "./sql-object-store.ts";
import { toLogicError } from "./storage-helpers.ts";

export { FsObjectStore } from "./fs-object-store.ts";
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
  /** The URI supplies bucket and prefix. Omit to use AWS credentials and region from the environment. */
  readonly s3?: Omit<S3ObjectStoreOptions, "bucket" | "prefix">;
}

export interface OpenedStore extends OpenedObjectStore {
  readonly journalStore: ObjectStoreJournalStore;
}

export interface OpenStoreOptions extends OpenObjectStoreOptions {
  readonly replica?: boolean;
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

const uriScheme = /^[A-Za-z][A-Za-z0-9+.-]*:/u;
const drivePath = /^[A-Za-z]:[\\/](?![\\/])/u;
const s3Path = /^s3:\/\/([a-z0-9][a-z0-9.-]*[a-z0-9])(?:\/([^?#]*))?$/u;

const s3Store = (
  spec: string,
  options: OpenObjectStoreOptions
): S3ObjectStore => {
  const match = s3Path.exec(spec);
  const bucket = match?.[1];
  const prefix = decodeURIComponent(match?.[2] ?? "");
  if (
    !bucket ||
    bucket.includes("..") ||
    prefix.includes("\\") ||
    prefix.startsWith("/") ||
    prefix.split("/").includes(".")
  ) {
    throw new Error("Expected s3://bucket/prefix.");
  }
  const credentials = options.s3 ?? {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? "",
    region: process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "",
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "",
    ...(process.env.AWS_SESSION_TOKEN
      ? { sessionToken: process.env.AWS_SESSION_TOKEN }
      : {}),
  };
  if (
    !(
      credentials.accessKeyId &&
      credentials.secretAccessKey &&
      credentials.region
    )
  ) {
    throw new Error(
      "S3 requires an access key ID, secret access key and region."
    );
  }
  return new S3ObjectStore({ ...credentials, bucket, prefix });
};

/** Open a scoped adapter for `sqlite://`, `s3://`, `file://` or a local path. */
export const openObjectStoreFromSpec = (
  spec: string,
  options: OpenObjectStoreOptions = {}
): Effect.Effect<OpenedObjectStore, LogicError> =>
  Effect.gen(function* () {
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
        objectStore: sqlite,
        prefix: "",
      };
    }
    const objectStore = yield* Effect.try({
      catch: (error) => toLogicError("Invalid storage spec", error),
      try: () => {
        if (spec.startsWith("s3://")) {
          return s3Store(spec, options);
        }
        if (spec.startsWith("file://")) {
          return new FsObjectStore(fileURLToPath(spec));
        }
        if (
          !spec.trim() ||
          (uriScheme.test(spec.trimStart()) && !drivePath.test(spec))
        ) {
          throw new Error(
            "Expected a local path, file://, sqlite:// or s3:// URL."
          );
        }
        return new FsObjectStore(spec);
      },
    });
    return { objectStore, prefix: "" };
  });

/** Parses a `--store` specification into a concrete `ObjectStoreJournalStore`. */
export const openStoreFromSpec = (
  spec: string,
  options: OpenStoreOptions = {}
): Effect.Effect<OpenedStore, LogicError> =>
  Effect.gen(function* () {
    const opened = yield* openObjectStoreFromSpec(spec, options);
    const { objectStore, prefix } = opened;
    if (options.replica) {
      return {
        ...opened,
        journalStore: new ObjectStoreJournalStore(objectStore, prefix),
      };
    }
    const journalStore = yield* Effect.gen(function* () {
      const probe = yield* probeObjectStoreConditionalWrites(
        objectStore,
        prefix
      );
      if (!probe.supported) {
        return yield* Effect.fail(
          new LogicError({
            message: "This store does not enforce conditional writes.",
          })
        );
      }
      return yield* openObjectStoreJournal(objectStore, prefix);
    }).pipe(Effect.onError(() => Effect.sync(() => opened.close?.())));
    return { ...opened, journalStore };
  });
