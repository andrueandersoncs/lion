/**
 * Driver-agnostic SQL ObjectStore adapter (compatible with bun:sqlite, node:sqlite, D1, and DO SQLite) with ACID PRIMARY KEY putIfNotExists CAS and byte-range reads.
 */

import { ConflictError, type LogicError } from "@lionlang/core/errors";
import { type ObjectStore, sliceByteRange } from "@lionlang/core/logic";
import { Effect } from "effect";
import { toLogicError } from "./storage-helpers.ts";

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

/** `ObjectStore` backed by any SQLite-compatible `SqlStorageDriver`, using a single `PRIMARY KEY` table (`lion_objects`) and `INSERT OR IGNORE` for ACID-enforced `putIfNotExists` CAS. */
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
    } catch (_err) {}
    this.initialized = true;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`SqlObjectStore.get("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        const rows = (await this.driver.query(
          `SELECT data FROM ${this.tableName} WHERE path = ?`,
          [path]
        )) as readonly { readonly data: Uint8Array }[];
        const row = rows[0];
        if (row === undefined) {
          return undefined;
        }
        return new Uint8Array(row.data);
      },
    });
  }

  getRange(
    path: string,
    start: number,
    end?: number
  ): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      yield* sliceByteRange(new Uint8Array(0), start, end);
      const bytes = yield* this.get(path);
      if (bytes === undefined) {
        return undefined;
      }
      return yield* sliceByteRange(bytes, start, end);
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`SqlObjectStore.put("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        return await this.driver.execute(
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
    return Effect.gen({ self: this }, function* () {
      const result = yield* Effect.tryPromise({
        catch: (error: unknown) =>
          toLogicError(`SqlObjectStore.putIfNotExists("${path}")`, error),
        try: async () => {
          await this.ensureTable();
          return this.driver.execute(
            `INSERT OR IGNORE INTO ${this.tableName} (path, data, modified_at) VALUES (?, ?, ?)`,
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
      catch: (error: unknown) =>
        toLogicError(`SqlObjectStore.list("${prefix}")`, error),
      try: async () => {
        await this.ensureTable();
        if (prefix === "") {
          const allRows = (await this.driver.query(
            `SELECT path FROM ${this.tableName} ORDER BY path`
          )) as readonly { readonly path: string }[];
          return allRows.map((row) => row.path);
        }
        const upper = nextLexPrefixBound(prefix);
        const rows = (await (upper === undefined
          ? this.driver.query(
              `SELECT path FROM ${this.tableName} WHERE path >= ? ORDER BY path`,
              [prefix]
            )
          : this.driver.query(
              `SELECT path FROM ${this.tableName} WHERE path >= ? AND path < ? ORDER BY path`,
              [prefix, upper]
            ))) as readonly { readonly path: string }[];
        return rows.map((row) => row.path).filter((p) => p.startsWith(prefix));
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`SqlObjectStore.delete("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        return await this.driver.execute(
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
      catch: (error: unknown) =>
        toLogicError(`SqlObjectStore.stat("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        const rows = (await this.driver.query(
          `SELECT length(data) AS sizeBytes, modified_at AS modifiedAt FROM ${this.tableName} WHERE path = ?`,
          [path]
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
      },
    });
  }
}

/** Computes the exclusive lexicographic upper bound for a primary-key B-tree prefix range scan (skipping UTF-16 surrogates for UTF-8 safety). */
const nextLexPrefixBound = (prefix: string): string | undefined => {
  for (let i = prefix.length - 1; i >= 0; i -= 1) {
    const code = prefix.charCodeAt(i);
    if (code >= 0xd8_00 && code <= 0xdf_ff) {
      return undefined;
    }
    if (code < 0xff_ff) {
      const nextCode = code === 0xd7_ff ? 0xe0_00 : code + 1;
      return prefix.slice(0, i) + String.fromCharCode(nextCode);
    }
  }
  return undefined;
};
