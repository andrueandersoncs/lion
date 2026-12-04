// Generated from specs/cli/sql-object-store.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Driver-agnostic SQL ObjectStore adapter (compatible with bun:sqlite, node:sqlite, D1, and DO SQLite) with ACID PRIMARY KEY putIfNotExists CAS and byte-range reads.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { ConflictError, LogicError } from "@lionlang/core/errors/evaluation";
import { type ObjectStore, sliceByteRange } from "@lionlang/core/logic/object-store";
import { Effect } from "effect";
import { toLogicError } from "./s3-object-store.ts";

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

  private readonly modifiedAt = new Map<string, number>();

  constructor(driver: SqlStorageDriver, tableName = "lion_objects") {
    this.driver = driver;
    this.tableName = tableName;
  }

  private async ensureTable(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await this.driver.execute(`CREATE TABLE IF NOT EXISTS ${this.tableName} (path TEXT PRIMARY KEY, data BLOB NOT NULL)`);
    this.initialized = true;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`SqlObjectStore.get("${path}")`, error)), "try": (async () => {
  await this.ensureTable();
  const rows = (await this.driver.query(`SELECT data FROM ${this.tableName} WHERE path = ?`, [path])) as readonly { readonly data: Uint8Array }[];
  const row = rows[0];
  if (row === undefined) {
    return undefined;
  }
  return new Uint8Array(row.data);
}) });
  }

  getRange(path: string, start: number, end?: number): Effect.Effect<Uint8Array | undefined, LogicError> {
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
    return Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`SqlObjectStore.put("${path}")`, error)), "try": (async () => {
  await this.ensureTable();
  await this.driver.execute(`INSERT OR REPLACE INTO ${this.tableName} (path, data) VALUES (?, ?)`, [path, new Uint8Array(data)]);
  return this.modifiedAt.set(path, Date.now());
}) });
  }

  putIfNotExists(path: string, data: Uint8Array): Effect.Effect<void, ConflictError | LogicError> {
    return Effect.gen({ self: this }, function* () {
  const result = yield* Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`SqlObjectStore.putIfNotExists("${path}")`, error)), "try": (async () => {
  await this.ensureTable();
  return this.driver.execute(`INSERT OR IGNORE INTO ${this.tableName} (path, data) VALUES (?, ?)`, [path, new Uint8Array(data)]);
}) });
  if (result.changes === 0) {
    return yield* Effect.fail(new ConflictError({ "actual": 1, "expected": 0, "message": `Object "${path}" already exists (CAS failed).` }));
  }
  return this.modifiedAt.set(path, Date.now());
});
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`SqlObjectStore.list("${prefix}")`, error)), "try": (async () => {
  await this.ensureTable();
  const rows = (await (prefix === "" ? this.driver.query(`SELECT path FROM ${this.tableName} ORDER BY path`) : this.driver.query(`SELECT path FROM ${this.tableName} WHERE substr(path, 1, ?) = ? ORDER BY path`, [prefix.length, prefix]))) as readonly { readonly path: string }[];
  return rows.map(((row) => row.path));
}) });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`SqlObjectStore.delete("${path}")`, error)), "try": (async () => {
  await this.ensureTable();
  await this.driver.execute(`DELETE FROM ${this.tableName} WHERE path = ?`, [path]);
  return this.modifiedAt.delete(path);
}) });
  }

  stat(path: string): Effect.Effect<{ readonly modifiedAtMs: number; readonly size: number } | undefined, LogicError> {
    return Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`SqlObjectStore.stat("${path}")`, error)), "try": (async () => {
  await this.ensureTable();
  const rows = (await this.driver.query(`SELECT length(data) AS sizeBytes FROM ${this.tableName} WHERE path = ?`, [path])) as readonly { readonly sizeBytes: number }[];
  const row = rows[0];
  if (row === undefined) {
    return undefined;
  }
  return { "modifiedAtMs": (this.modifiedAt.get(path) ?? Date.now()), "size": Number((row.sizeBytes ?? 0)) };
}) });
  }
}
