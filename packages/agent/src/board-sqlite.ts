import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ConflictError, LogicError } from "@lionlang/core/errors/evaluation";
import { run } from "@lionlang/core/evaluation/evaluate";
import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import { stringifyWire } from "@lionlang/core/evaluation/wire";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import { openJournal, openReadReplica } from "@lionlang/core/logic/journal";
import {
  isObjectStoreFenceError,
  type ObjectStore,
  ObjectStoreJournalStore,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  type AgentBoardAdapter,
  BOARD_ONTOLOGY_PROGRAM,
  buildBoardPostForms,
  collectBoardSnapshotFromDatabase,
  createJournalBoard,
  DEFAULT_BOARD_LIMITS,
  evaluateAndCertifyBoardProof,
  stripDeclaredBoardRelations,
} from "./board.ts";
import {
  isAllowedBoardPresenceStatus,
  normalizeBoardChannel,
} from "./board-kernel.ts";
import { sanitizedGitEnv } from "./subagent-worktree.ts";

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

const BOARD_SQLITE_PRAGMAS =
  "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000;";

const isTransientBoardWalError = (err: unknown): boolean =>
  isObjectStoreFenceError(err) ||
  SQLITE_BUSY_PATTERN.test(err instanceof Error ? err.message : String(err));

const openRawSqliteObjectStore = async (
  dbPath: string
): Promise<{ readonly close: () => void; readonly store: ObjectStore }> => {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(resolve(dbPath)), { recursive: true });
  }
  const isBun =
    typeof (globalThis as { readonly Bun?: unknown }).Bun !== "undefined";
  const mod = (await import(isBun ? "bun:sqlite" : "node:sqlite")) as {
    readonly Database?: new (path: string) => RawBoardSqliteDb;
    readonly DatabaseSync?: new (path: string) => RawBoardSqliteDb;
  };
  const Ctor = (isBun ? mod.Database : mod.DatabaseSync) as new (
    path: string
  ) => RawBoardSqliteDb;
  const rawDb = new Ctor(dbPath);
  if (dbPath !== ":memory:") {
    rawDb.exec(BOARD_SQLITE_PRAGMAS);
  }
  rawDb.exec(
    "CREATE TABLE IF NOT EXISTS lion_objects (path TEXT PRIMARY KEY, data BLOB NOT NULL, modified_at INTEGER NOT NULL DEFAULT 0)"
  );
  const toErr = (op: string, err: unknown) =>
    new LogicError({
      message: `${op}: ${err instanceof Error ? err.message : String(err)}`,
    });
  const store: ObjectStore = {
    delete: (path) =>
      Effect.try({
        catch: (err) => toErr(`delete(${path})`, err),
        try: () => {
          return rawDb
            .prepare("DELETE FROM lion_objects WHERE path = ?")
            .run(path);
        },
      }),
    get: (path) =>
      Effect.try({
        catch: (err) => toErr(`get(${path})`, err),
        try: () => {
          const rows = rawDb
            .prepare("SELECT data FROM lion_objects WHERE path = ?")
            .all(path) as readonly { readonly data: Uint8Array }[];
          const row = rows[0];
          return row === undefined ? undefined : new Uint8Array(row.data);
        },
      }),
    list: (prefix) =>
      Effect.try({
        catch: (err) => toErr(`list(${prefix})`, err),
        try: () => {
          const rows = (
            prefix === ""
              ? rawDb
                  .prepare("SELECT path FROM lion_objects ORDER BY path")
                  .all()
              : rawDb
                  .prepare(
                    "SELECT path FROM lion_objects WHERE substr(path, 1, ?) = ? ORDER BY path"
                  )
                  .all(prefix.length, prefix)
          ) as readonly { readonly path: string }[];
          return rows.map((r) => r.path);
        },
      }),
    put: (path, data) =>
      Effect.try({
        catch: (err) => toErr(`put(${path})`, err),
        try: () => {
          return rawDb
            .prepare(
              "INSERT OR REPLACE INTO lion_objects (path, data, modified_at) VALUES (?, ?, ?)"
            )
            .run(path, new Uint8Array(data), Date.now());
        },
      }),
    putIfNotExists: (path, data) =>
      Effect.gen(function* () {
        const changes = yield* Effect.try({
          catch: (err) => toErr(`putIfNotExists(${path})`, err),
          try: () => {
            const info = rawDb
              .prepare(
                "INSERT OR IGNORE INTO lion_objects (path, data, modified_at) VALUES (?, ?, ?)"
              )
              .run(path, new Uint8Array(data), Date.now());
            return Number(info?.changes ?? 0);
          },
        });
        if (changes === 0) {
          return yield* Effect.fail(
            new ConflictError({
              actual: 1,
              expected: 0,
              message: `Object "${path}" already exists (CAS failed).`,
            })
          );
        }
      }),
    stat: (path) =>
      Effect.try({
        catch: (err) => toErr(`stat(${path})`, err),
        try: () => {
          const rows = rawDb
            .prepare(
              "SELECT length(data) AS sizeBytes, modified_at AS modifiedAt FROM lion_objects WHERE path = ?"
            )
            .all(path) as readonly {
            readonly modifiedAt: number;
            readonly sizeBytes: number;
          }[];
          const row = rows[0];
          if (row === undefined) {
            return undefined;
          }
          return {
            modifiedAtMs: Number(row.modifiedAt ?? Date.now()),
            size: Number(row.sizeBytes ?? 0),
          };
        },
      }),
  };
  return { close: () => rawDb.close(), store };
};

/** Routes board/* writes to a live loopback Mission Control single-writer Datalog RPC host when available for project-db/, eliminating external SQLite writer fencing from worker agent presence/post calls. */
const tryCommitBoardViaDatalogRpc = async (
  storePath: string,
  prefix: string,
  program: unknown,
  commitOpts:
    | { readonly expectedRevision?: number | undefined }
    | undefined = undefined
): Promise<
  | { readonly ok: boolean; readonly revision: number; readonly error?: string }
  | undefined
> => {
  if (storePath === ":memory:" || prefix !== "project-db/") {
    return undefined;
  }
  const discPath = `${storePath}.datalog-rpc.json`;
  if (!existsSync(discPath)) {
    return undefined;
  }
  let url = "";
  let token = "";
  try {
    const raw = JSON.parse(readFileSync(discPath, "utf8")) as Record<
      string,
      unknown
    >;
    const pid = Number(raw["pid"] ?? 0);
    if (pid <= 0 || pid === process.pid) {
      return undefined;
    }
    process.kill(pid, 0);
    const u = String(raw["url"] ?? "").trim();
    const t = String(raw["token"] ?? "").trim();
    if (
      t.length < 16 ||
      !(
        u.startsWith("http://127.0.0.1:") ||
        u.startsWith("http://localhost:") ||
        u.startsWith("http://[::1]:")
      )
    ) {
      return undefined;
    }
    url = u;
    token = t;
  } catch (_discErr) {
    return undefined;
  }
  try {
    const resp = await fetch(`${url}/api/datalog/commit`, {
      body: stringifyWire({ options: commitOpts, program }),
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Lion-Ops": "1",
      },
      method: "POST",
    });
    const txt = await resp.text();
    const parsed =
      txt.trim().length > 0 ? (JSON.parse(txt) as Record<string, unknown>) : {};
    const rev = Number(parsed["revision"] ?? 0);
    if (resp.status === 200 && parsed["ok"] === true) {
      return { ok: true, revision: rev };
    }
    return {
      error: String(parsed["error"] ?? "Datalog RPC board commit failed"),
      ok: false,
      revision: rev,
    };
  } catch (_rpcErr) {
    return undefined;
  }
};

export const createSqliteSharedBoard = (options: {
  readonly limits?: ExecutionLimits | undefined;
  readonly maxRetries?: number | undefined;
  readonly prefix?: string | undefined;
  readonly storePath: string;
}): AgentBoardAdapter => {
  const storePath = resolve(options.storePath);
  const prefix = options.prefix ?? "project-db/";
  const maxRetries = Math.max(
    1,
    Math.min(12, Math.floor(options.maxRetries ?? 6))
  );
  const limits = options.limits ?? DEFAULT_BOARD_LIMITS;
  const withReadReplica = async <T>(
    fn: (database: LogicDatabase, revision: number) => T
  ): Promise<T> => {
    const opened = await openRawSqliteObjectStore(storePath);
    try {
      const journalStore = new ObjectStoreJournalStore(opened.store, prefix);
      const replica = await Effect.runPromise(
        openReadReplica(journalStore, safeStdlib)
      );
      await Effect.runPromise(replica.sync());
      if (!replica.database.relations.has("board/message")) {
        const filtered = stripDeclaredBoardRelations(
          replica.database.relations,
          BOARD_ONTOLOGY_PROGRAM
        );
        if (filtered !== undefined) {
          Effect.runSync(
            run(filtered, safeStdlib, { database: replica.database })
          );
        }
      }
      return fn(replica.database, replica.revision);
    } finally {
      opened.close();
    }
  };
  const withWriterRetry = async <T>(
    fn: (board: AgentBoardAdapter) => Promise<T>
  ): Promise<T> => {
    let lastErr: unknown;
    for (let attempt = 0; attempt < maxRetries; attempt += 1) {
      const opened = await openRawSqliteObjectStore(storePath);
      try {
        const journalStore = await Effect.runPromise(
          openObjectStoreJournal(opened.store, prefix)
        );
        const journal = await Effect.runPromise(
          openJournal(journalStore, safeStdlib)
        );
        const board = createJournalBoard(journal, { limits, storePath });
        const result = await fn(board);
        opened.close();
        return result;
      } catch (err) {
        opened.close();
        lastErr = err;
        if (!isTransientBoardWalError(err) || attempt + 1 >= maxRetries) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
      }
    }
    throw lastErr;
  };
  return {
    ack: async (req) => {
      const prog = [
        "fact",
        [
          "board/ack",
          ["quote", req.msgId.trim()],
          ["quote", req.agentId.trim()],
          req.nowMs ?? Date.now(),
          ["quote", (req.note ?? "").trim()],
        ],
      ];
      const rpcOut = await tryCommitBoardViaDatalogRpc(storePath, prefix, prog);
      if (rpcOut !== undefined) {
        return rpcOut;
      }
      return await withWriterRetry((b) => b.ack(req));
    },
    commit: (programOrJson, commitOpts) =>
      withWriterRetry((b) => b.commit(programOrJson, commitOpts)),
    eval: (programOrJson) =>
      withReadReplica((db, rev) => {
        const cert = evaluateAndCertifyBoardProof(db, programOrJson, limits);
        return {
          engine: cert.engine,
          ...(cert.error === undefined ? {} : { error: cert.error }),
          holds: cert.holds,
          ok: cert.ok,
          revision: rev,
          summary: cert.summary,
          valid: cert.valid,
          ...(cert.value === undefined ? {} : { value: cert.value }),
        };
      }),
    post: async (req) => {
      const hasProof =
        req.proofProgramJson !== undefined &&
        req.proofProgramJson !== null &&
        (typeof req.proofProgramJson !== "string" ||
          req.proofProgramJson.trim().length > 0);
      if (!hasProof && req.requireValidProof !== true) {
        const built = buildBoardPostForms(req, undefined);
        const rpcOut = await tryCommitBoardViaDatalogRpc(storePath, prefix, [
          "begin",
          ...built.forms,
        ]);
        if (rpcOut !== undefined) {
          return rpcOut.ok
            ? {
                messageId: built.messageId,
                ok: true,
                revision: rpcOut.revision,
              }
            : rpcOut;
        }
      }
      return await withWriterRetry((b) => b.post(req));
    },
    resolve: async (req) => {
      const prog = [
        "fact",
        [
          "board/resolved",
          ["quote", req.msgId.trim()],
          ["quote", req.resolvedBy.trim()],
          ["quote", (req.resolutionMsgId ?? "").trim()],
          req.nowMs ?? Date.now(),
        ],
      ];
      const rpcOut = await tryCommitBoardViaDatalogRpc(storePath, prefix, prog);
      if (rpcOut !== undefined) {
        return rpcOut;
      }
      return await withWriterRetry((b) => b.resolve(req));
    },
    setPresence: async (req) => {
      const status = (req.status ?? "active").trim().toLowerCase();
      if (isAllowedBoardPresenceStatus(status)) {
        const prog = [
          "fact",
          [
            "board/presence",
            ["quote", req.agentId.trim()],
            ["quote", req.role.trim() || "agent"],
            ["quote", status],
            ["quote", normalizeBoardChannel(req.channel ?? "general")],
            ["quote", (req.taskId ?? "").trim()],
            req.nowMs ?? Date.now(),
          ],
        ];
        const rpcOut = await tryCommitBoardViaDatalogRpc(
          storePath,
          prefix,
          prog
        );
        if (rpcOut !== undefined) {
          return rpcOut;
        }
      }
      return await withWriterRetry((b) => b.setPresence(req));
    },
    snapshot: (snapOpts) =>
      withReadReplica((db, rev) =>
        collectBoardSnapshotFromDatabase(db, rev, {
          ...(snapOpts ?? {}),
          storePath,
        })
      ),
    storePath,
  };
};

export const resolveDefaultBoardDbPath = (
  cwd: string = process.cwd()
): string => {
  const envBoard = process.env.LION_BOARD_DB?.trim();
  if (envBoard !== undefined && envBoard.length > 0) {
    return resolve(cwd, envBoard);
  }
  const envProj = process.env.LION_PROJECT_DB?.trim();
  if (envProj !== undefined && envProj.length > 0) {
    return resolve(cwd, envProj);
  }
  const gitRes = spawnSync("git", ["rev-parse", "--git-common-dir"], {
    cwd,
    encoding: "utf8",
    env: sanitizedGitEnv(),
  });
  if (gitRes.status === 0 && (gitRes.stdout ?? "").trim().length > 0) {
    return join(resolve(cwd, gitRes.stdout.trim()), "lion-project.sqlite");
  }
  const fallbackDir = join(cwd, "out");
  if (!existsSync(fallbackDir)) {
    mkdirSync(fallbackDir, { recursive: true });
  }
  return join(fallbackDir, "lion-project.sqlite");
};
