/**
 * Driver-agnostic SQL `ObjectStore` adapter (compatible with `bun:sqlite`,
 * `node:sqlite`, D1, and Durable Object SQLite) with ACID `PRIMARY KEY`
 * `putIfAbsent` CAS and indexed prefix range scans.
 */

import {
  ConflictError,
  normalizeObjectKey,
  type ObjectStat,
  type ObjectStore,
  type ObjectStoreOpOptions,
  type ObjectStorePutResult,
  resolveByteRange,
  StoreError,
  sliceByteRange,
  toStoreError,
} from "./object-store.ts";
import { nextLexPrefixBound } from "./storage-helpers.ts";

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

const SQL_IDENT = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** `ObjectStore` backed by any SQLite-compatible `SqlStorageDriver`, using a single `PRIMARY KEY` table (`lion_objects`) and `INSERT OR IGNORE` for ACID-enforced `putIfAbsent` CAS. */
export class SqlObjectStore implements ObjectStore {
  private readonly driver: SqlStorageDriver;

  private readonly tableName: string;

  private initialized = false;

  constructor(driver: SqlStorageDriver, tableName = "lion_objects") {
    if (!SQL_IDENT.test(tableName)) {
      throw new StoreError(
        `Invalid SQL table name "${tableName}".`,
        "INVALID_SPEC"
      );
    }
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
      // Column already exists on newer tables.
    }
    this.initialized = true;
  }

  async get(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    try {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      await this.ensureTable();
      const rows = (await this.driver.query(
        `SELECT data FROM ${this.tableName} WHERE path = ?`,
        [key]
      )) as readonly { readonly data: Uint8Array }[];
      const row = rows[0];
      if (row === undefined) {
        return undefined;
      }
      return new Uint8Array(row.data);
    } catch (error) {
      throw toStoreError(`SqlObjectStore.get("${path}")`, error);
    }
  }

  async getRange(
    path: string,
    start: number,
    end?: number,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    try {
      opts?.signal?.throwIfAborted();
      resolveByteRange(0, start, end);
      const bytes = await this.get(path, opts);
      if (bytes === undefined) {
        return undefined;
      }
      return sliceByteRange(bytes, start, end);
    } catch (error) {
      throw toStoreError(`SqlObjectStore.getRange("${path}")`, error);
    }
  }

  async put(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    try {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      await this.ensureTable();
      const copy = new Uint8Array(data);
      await this.driver.execute(
        `INSERT OR REPLACE INTO ${this.tableName} (path, data, modified_at) VALUES (?, ?, ?)`,
        [key, copy, Date.now()]
      );
      return { size: copy.byteLength };
    } catch (error) {
      throw toStoreError(`SqlObjectStore.put("${path}")`, error);
    }
  }

  async putIfAbsent(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    try {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      await this.ensureTable();
      const copy = new Uint8Array(data);
      const result = await this.driver.execute(
        `INSERT OR IGNORE INTO ${this.tableName} (path, data, modified_at) VALUES (?, ?, ?)`,
        [key, copy, Date.now()]
      );
      if (result.changes === 0) {
        throw new ConflictError(
          `Object "${path}" already exists (CAS failed).`,
          { actual: 1, expected: 0 }
        );
      }
      return { size: copy.byteLength };
    } catch (error) {
      throw toStoreError(`SqlObjectStore.putIfAbsent("${path}")`, error);
    }
  }

  async list(
    prefix: string,
    opts?: ObjectStoreOpOptions
  ): Promise<readonly string[]> {
    try {
      opts?.signal?.throwIfAborted();
      const normalized = normalizeObjectKey(prefix);
      await this.ensureTable();
      if (normalized === "") {
        const allRows = (await this.driver.query(
          `SELECT path FROM ${this.tableName} ORDER BY path`
        )) as readonly { readonly path: string }[];
        return allRows.map((row) => row.path);
      }
      const upper = nextLexPrefixBound(normalized);
      const rows = (await (upper === undefined
        ? this.driver.query(
            `SELECT path FROM ${this.tableName} WHERE path >= ? ORDER BY path`,
            [normalized]
          )
        : this.driver.query(
            `SELECT path FROM ${this.tableName} WHERE path >= ? AND path < ? ORDER BY path`,
            [normalized, upper]
          ))) as readonly { readonly path: string }[];
      return rows
        .map((row) => row.path)
        .filter((p) => p.startsWith(normalized));
    } catch (error) {
      throw toStoreError(`SqlObjectStore.list("${prefix}")`, error);
    }
  }

  async delete(path: string, opts?: ObjectStoreOpOptions): Promise<void> {
    try {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      await this.ensureTable();
      await this.driver.execute(
        `DELETE FROM ${this.tableName} WHERE path = ?`,
        [key]
      );
    } catch (error) {
      throw toStoreError(`SqlObjectStore.delete("${path}")`, error);
    }
  }

  async stat(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStat | undefined> {
    try {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      await this.ensureTable();
      const rows = (await this.driver.query(
        `SELECT length(data) AS sizeBytes, modified_at AS modifiedAt FROM ${this.tableName} WHERE path = ?`,
        [key]
      )) as readonly {
        readonly modifiedAt: number;
        readonly sizeBytes: number;
      }[];
      const row = rows[0];
      if (row === undefined) {
        return undefined;
      }
      const persisted = Number(row.modifiedAt ?? 0);
      return {
        modifiedAtMs: persisted > 0 ? persisted : Date.now(),
        size: Number(row.sizeBytes ?? 0),
      };
    } catch (error) {
      throw toStoreError(`SqlObjectStore.stat("${path}")`, error);
    }
  }
}
