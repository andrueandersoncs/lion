/**
 * Concrete I/O `ObjectStore` adapters (`FsObjectStore`, `SqlObjectStore`,
 * `SqliteObjectStore`) and verified store-spec openers
 * (`openObjectStoreFromSpec`, `openStoreFromSpec`).
 */

import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type DistributedStore,
  openDistributedStore,
} from "./distributed-store.ts";
import { FsObjectStore } from "./fs-object-store.ts";
import {
  type ObjectStore,
  probeObjectStoreConditionalWrites,
  StoreError,
  toStoreError,
} from "./object-store.ts";
import { S3ObjectStore, type S3ObjectStoreOptions } from "./s3-object-store.ts";
import { SqlObjectStore, type SqlStorageDriver } from "./sql-object-store.ts";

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
  readonly distributed: DistributedStore;
}

export interface OpenStoreOptions extends OpenObjectStoreOptions {
  readonly prefix?: string;
  readonly replica?: boolean;
}

const SQLITE_PRAGMAS =
  "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;";

/** Zero-dependency SQLite-backed `ObjectStore` using `bun:sqlite` under Bun or built-in `node:sqlite` under Node 22+, with WAL mode and ACID primary-key CAS. */
export class SqliteObjectStore extends SqlObjectStore {
  private readonly rawDb: RawSqliteDb;

  private constructor(rawDb: RawSqliteDb, driver: SqlStorageDriver) {
    super(driver);
    this.rawDb = rawDb;
  }

  static async open(dbPath: string): Promise<SqliteObjectStore> {
    try {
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
    } catch (error) {
      throw toStoreError(`SqliteObjectStore.open("${dbPath}")`, error);
    }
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
    throw new StoreError("Expected s3://bucket/prefix.", "INVALID_SPEC");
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
    throw new StoreError(
      "S3 requires an access key ID, secret access key and region.",
      "INVALID_SPEC"
    );
  }
  return new S3ObjectStore({ ...credentials, bucket, prefix });
};

/** Opens a scoped `ObjectStore` adapter for `sqlite://`, `s3://`, `file://`, or a local path. */
export const openObjectStoreFromSpec = async (
  spec: string,
  options: OpenObjectStoreOptions = {}
): Promise<OpenedObjectStore> => {
  if (spec.startsWith("sqlite://")) {
    const dbPath = spec.slice(9);
    if (dbPath === "") {
      throw new StoreError(
        `Invalid SQLite store URL "${spec}": expected sqlite://<path> or sqlite://:memory:.`,
        "INVALID_SPEC"
      );
    }
    const sqlite = await SqliteObjectStore.open(dbPath);
    return {
      close: () => sqlite.close(),
      objectStore: sqlite,
      prefix: "",
    };
  }
  try {
    let objectStore: ObjectStore;
    if (spec.startsWith("s3://")) {
      objectStore = s3Store(spec, options);
    } else if (spec.startsWith("file://")) {
      objectStore = new FsObjectStore(fileURLToPath(spec));
    } else if (
      !spec.trim() ||
      (uriScheme.test(spec.trimStart()) && !drivePath.test(spec))
    ) {
      throw new StoreError(
        "Expected a local path, file://, sqlite:// or s3:// URL.",
        "INVALID_SPEC"
      );
    } else {
      objectStore = new FsObjectStore(spec);
    }
    return { objectStore, prefix: "" };
  } catch (error) {
    throw toStoreError("Invalid storage spec", error, "INVALID_SPEC");
  }
};

/** Opens a store specification into `{ objectStore, distributed }`, probing conditional writes unless `replica: true`. */
export const openStoreFromSpec = async (
  spec: string,
  options: OpenStoreOptions = {}
): Promise<OpenedStore> => {
  const opened = await openObjectStoreFromSpec(spec, options);
  const effectivePrefix = options.prefix ?? opened.prefix;
  if (options.replica) {
    return {
      ...opened,
      distributed: openDistributedStore(opened.objectStore, {
        prefix: effectivePrefix,
      }),
    };
  }
  try {
    const probe = await probeObjectStoreConditionalWrites(
      opened.objectStore,
      effectivePrefix
    );
    if (!probe.supported) {
      throw new StoreError(
        "This store does not enforce conditional writes.",
        "UNSUPPORTED"
      );
    }
    return {
      ...opened,
      distributed: openDistributedStore(opened.objectStore, {
        prefix: effectivePrefix,
      }),
    };
  } catch (error) {
    opened.close?.();
    throw error;
  }
};
