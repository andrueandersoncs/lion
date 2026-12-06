// Generated from specs/agent/board-sqlite.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/agent/src/board-sqlite.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ConflictError, LogicError } from "@lionlang/core/errors/evaluation";
import { run } from "@lionlang/core/evaluation/evaluate";
import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import { openJournal, openReadReplica } from "@lionlang/core/logic/journal";
import { isObjectStoreFenceError, type ObjectStore, ObjectStoreJournalStore, openObjectStoreJournal } from "@lionlang/core/logic/object-store";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { type AgentBoardAdapter, BOARD_ONTOLOGY_PROGRAM, collectBoardSnapshotFromDatabase, createJournalBoard, DEFAULT_BOARD_LIMITS, evaluateAndCertifyBoardProof, stripDeclaredBoardRelations } from "./board.ts";

interface RawBoardSqliteStmt {
  readonly all: (...params: unknown[]) => unknown[];
  readonly run: (...params: unknown[]) => {
    readonly changes?: number | bigint;
  };
}

interface RawBoardSqliteDb {
  readonly close: () => void;
  readonly exec: (sql: string) => void;
  readonly prepare: (sql: string) => RawBoardSqliteStmt;
}

const SQLITE_BUSY_PATTERN = /SQLITE_BUSY|database is locked/i;

const BOARD_SQLITE_PRAGMAS = "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;";

const isTransientBoardWalError = (err: unknown): boolean =>
  isObjectStoreFenceError(err) || SQLITE_BUSY_PATTERN.test((err instanceof Error ? err.message : String(err)));

const sanitizeGitEnv = (): NodeJS.ProcessEnv => {
  const env: NodeJS.ProcessEnv = { ...(process.env) };
  Reflect.deleteProperty(env, "GIT_DIR");
  Reflect.deleteProperty(env, "GIT_WORK_TREE");
  Reflect.deleteProperty(env, "GIT_INDEX_FILE");
  Reflect.deleteProperty(env, "GIT_COMMON_DIR");
  Reflect.deleteProperty(env, "GIT_OBJECT_DIRECTORY");
  Reflect.deleteProperty(env, "GIT_ALTERNATE_OBJECT_DIRECTORIES");
  Reflect.deleteProperty(env, "GIT_PREFIX");
  return env;
};

const openRawSqliteObjectStore = async (dbPath: string): Promise<{ readonly close: () => void; readonly store: ObjectStore }> => {
  if (dbPath !== ":memory:") {
    {
      mkdirSync(dirname(resolve(dbPath)), { "recursive": true });
    }
  }
  const isBun = (typeof ((globalThis as { readonly Bun?: unknown })).Bun) !== "undefined";
  const mod = (await import((isBun ? "bun:sqlite" : "node:sqlite"))) as {
    readonly Database?: new (path: string) => RawBoardSqliteDb;
    readonly DatabaseSync?: new (path: string) => RawBoardSqliteDb;
  };
  const Ctor = (isBun ? mod.Database : mod.DatabaseSync) as new (
    path: string
  ) => RawBoardSqliteDb;
  const rawDb = new Ctor(dbPath);
  if (dbPath !== ":memory:") {
    {
      rawDb.exec(BOARD_SQLITE_PRAGMAS);
    }
  }
  rawDb.exec("CREATE TABLE IF NOT EXISTS lion_objects (path TEXT PRIMARY KEY, data BLOB NOT NULL, modified_at INTEGER NOT NULL DEFAULT 0)");
  const toErr = (op: string, err: unknown) => new LogicError({ "message": `${op}: ${err instanceof Error ? err.message : String(err)}` });
  const store: ObjectStore = { "delete": ((path) => Effect.try({ "catch": ((err) => toErr(`delete(${path})`, err)), "try": (() => {
  return (rawDb.prepare("DELETE FROM lion_objects WHERE path = ?")).run(path);
}) })), "get": ((path) => Effect.try({ "catch": ((err) => toErr(`get(${path})`, err)), "try": (() => {
  const rows = (rawDb.prepare("SELECT data FROM lion_objects WHERE path = ?")).all(path) as readonly { readonly data: Uint8Array }[];
  const row = rows[0];
  return row === undefined ? undefined : new Uint8Array(row.data);
}) })), "list": ((prefix) => Effect.try({ "catch": ((err) => toErr(`list(${prefix})`, err)), "try": (() => {
  const rows = (prefix === "" ? (rawDb.prepare("SELECT path FROM lion_objects ORDER BY path")).all() : (rawDb.prepare("SELECT path FROM lion_objects WHERE substr(path, 1, ?) = ? ORDER BY path")).all(prefix.length, prefix)) as readonly { readonly path: string }[];
  return rows.map(((r) => r.path));
}) })), "put": ((path, data) => Effect.try({ "catch": ((err) => toErr(`put(${path})`, err)), "try": (() => {
  return (rawDb.prepare("INSERT OR REPLACE INTO lion_objects (path, data, modified_at) VALUES (?, ?, ?)")).run(path, new Uint8Array(data), Date.now());
}) })), "putIfNotExists": ((path, data) => Effect.gen(function* () {
  const changes = yield* Effect.try({ "catch": ((err) => toErr(`putIfNotExists(${path})`, err)), "try": (() => {
  const info = (rawDb.prepare("INSERT OR IGNORE INTO lion_objects (path, data, modified_at) VALUES (?, ?, ?)")).run(path, new Uint8Array(data), Date.now());
  return Number((info?.changes ?? 0));
}) });
  if (changes === 0) {
    {
      return yield* Effect.fail(new ConflictError({ "actual": 1, "expected": 0, "message": `Object "${path}" already exists (CAS failed).` }));
    }
  }
})), "stat": ((path) => Effect.try({ "catch": ((err) => toErr(`stat(${path})`, err)), "try": (() => {
  const rows = (rawDb.prepare("SELECT length(data) AS sizeBytes, modified_at AS modifiedAt FROM lion_objects WHERE path = ?")).all(path) as readonly {
            readonly modifiedAt: number;
            readonly sizeBytes: number;
          }[];
  const row = rows[0];
  if (row === undefined) {
    {
      return undefined;
    }
  }
  return { "modifiedAtMs": Number((row.modifiedAt ?? Date.now())), "size": Number((row.sizeBytes ?? 0)) };
}) })) };
  return { "close": (() => rawDb.close()), store };
};

export const createSqliteSharedBoard = (options: {
  readonly limits?: ExecutionLimits | undefined;
  readonly maxRetries?: number | undefined;
  readonly prefix?: string | undefined;
  readonly storePath: string;
}): AgentBoardAdapter => {
  const storePath = resolve(options.storePath);
  const prefix = options.prefix ?? "project-db/";
  const maxRetries = Math.max(1, Math.min(12, Math.floor((options.maxRetries ?? 6))));
  const limits = options.limits ?? DEFAULT_BOARD_LIMITS;
  const withReadReplica = async <T>(fn: (database: LogicDatabase, revision: number) => T): Promise<T> => {
  const opened = await openRawSqliteObjectStore(storePath);
  try {
    {
      const journalStore = new ObjectStoreJournalStore(opened.store, prefix);
      const replica = await Effect.runPromise(openReadReplica(journalStore, safeStdlib));
      await Effect.runPromise(replica.sync());
      if (!(replica.database.relations.has("board/message"))) {
        {
          const filtered = stripDeclaredBoardRelations(replica.database.relations, BOARD_ONTOLOGY_PROGRAM);
          if (filtered !== undefined) {
            {
              Effect.runSync(run(filtered, safeStdlib, { "database": replica.database }));
            }
          }
        }
      }
      return fn(replica.database, replica.revision);
    }
  } finally {
    {
      opened.close();
    }
  }
};
  const withWriterRetry = async <T>(fn: (board: AgentBoardAdapter) => Promise<T>): Promise<T> => {
  let lastErr: unknown;
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    {
      const opened = await openRawSqliteObjectStore(storePath);
      try {
        {
          const journalStore = await Effect.runPromise(openObjectStoreJournal(opened.store, prefix));
          const journal = await Effect.runPromise(openJournal(journalStore, safeStdlib));
          const board = createJournalBoard(journal, { limits, storePath });
          const result = await fn(board);
          opened.close();
          return result;
        }
      } catch (err) {
        {
          opened.close();
          lastErr = err;
          if (!(isTransientBoardWalError(err)) || ((attempt + 1) >= maxRetries)) {
            {
              throw err;
            }
          }
          await new Promise(((r) => setTimeout(r, (25 * (attempt + 1)))));
        }
      }
    }
  }
  throw lastErr;
};
  return { "ack": ((req) => withWriterRetry(((b) => b.ack(req)))), "commit": ((programOrJson, commitOpts) => withWriterRetry(((b) => b.commit(programOrJson, commitOpts)))), "eval": ((programOrJson) => withReadReplica(((db, rev) => {
  const cert = evaluateAndCertifyBoardProof(db, programOrJson, limits);
  return { "engine": cert.engine, ...((cert.error !== undefined ? { "error": cert.error } : {  })), "holds": cert.holds, "ok": cert.ok, "revision": rev, "summary": cert.summary, "valid": cert.valid, ...((cert.value !== undefined ? { "value": cert.value } : {  })) };
}))), "post": ((req) => withWriterRetry(((b) => b.post(req)))), "resolve": ((req) => withWriterRetry(((b) => b.resolve(req)))), "setPresence": ((req) => withWriterRetry(((b) => b.setPresence(req)))), "snapshot": ((snapOpts) => withReadReplica(((db, rev) => collectBoardSnapshotFromDatabase(db, rev, { ...((snapOpts ?? {  })), storePath })))), storePath };
};

export const resolveDefaultBoardDbPath = (cwd: string = process.cwd()): string => {
  const envBoard = process.env.LION_BOARD_DB?.trim();
  if ((envBoard !== undefined) && (envBoard.length > 0)) {
    {
      return resolve(cwd, envBoard);
    }
  }
  const envProj = process.env.LION_PROJECT_DB?.trim();
  if ((envProj !== undefined) && (envProj.length > 0)) {
    {
      return resolve(cwd, envProj);
    }
  }
  const gitRes = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd, "encoding": "utf8", "env": sanitizeGitEnv() });
  if ((gitRes.status === 0) && ((((gitRes.stdout ?? "")).trim()).length > 0)) {
    {
      return join(resolve(cwd, gitRes.stdout.trim()), "lion-project.sqlite");
    }
  }
  const fallbackDir = join(cwd, "out");
  if (!(existsSync(fallbackDir))) {
    {
      mkdirSync(fallbackDir, { "recursive": true });
    }
  }
  return join(fallbackDir, "lion-project.sqlite");
};
