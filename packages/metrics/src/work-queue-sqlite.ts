// Generated from specs/metrics/work-queue-sqlite.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Sub-millisecond native SQLite WAL operational work queue (lion_work_tasks, lion_work_leases, lion_work_merge_items, lion_work_meta) inside <git-common-dir>/lion-project.sqlite eliminating 117MB ObjectStore journal replays and .write.lock contention on worker claims, heartbeats, and merge-train handoffs.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isSqliteTaskClaimableStatus allows open tasks and lease-expired claimed tasks while rejecting done, merging, quarantined, and active-lease claimed tasks (proved: true, proof/valid?: true)
 * - [prove] nextSqliteClaimEpoch is always >= 1 and strictly greater than any non-negative prior epoch (proved: true, proof/valid?: true)
 * - [prove] canMutateSqliteLeaseEpoch succeeds iff both epoch and agentId match exactly (proved: true, proof/valid?: true)
 * - [prove] shouldRunIsolatedSlotProcesses isolates multi-slot real workers while keeping single-slot children and test-injected executors in-process (proved: true, proof/valid?: true)
 */

import { existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";

export interface RawWorkSqliteStmt {
  readonly all: (...params: unknown[]) => unknown[];
  readonly get: (...params: unknown[]) => unknown;
  readonly run: (...params: unknown[]) => unknown;
}

export interface RawWorkSqliteDb {
  readonly close: () => void;
  readonly exec: (sql: string) => void;
  readonly prepare: (sql: string) => RawWorkSqliteStmt;
}

export interface SqliteScopeLock {
  readonly mode: "read" | "write";
  readonly pathPrefix: string;
}

export interface SqliteWorkTaskUpsert {
  readonly blockedBy?: readonly string[] | undefined;
  readonly createdAtMs?: number | undefined;
  readonly enqueuedBy?: string | undefined;
  readonly expedited?: boolean | undefined;
  readonly expeditedAtMs?: number | undefined;
  readonly goalId?: string | undefined;
  readonly id: string;
  readonly magnitude: string;
  readonly originKind?: string | undefined;
  readonly originRef?: string | undefined;
  readonly rationale?: string | undefined;
  readonly status?: string | undefined;
  readonly title: string;
}

export interface SqliteClaimRequest {
  readonly agentId: string;
  readonly branchPrefix?: string | undefined;
  readonly nowMs: number;
  readonly pid?: number | undefined;
  readonly scopeLocks?: readonly SqliteScopeLock[] | undefined;
  readonly taskId?: string | undefined;
  readonly ttlMs: number;
}

export interface SqliteClaimResult {
  readonly agentId: string;
  readonly epoch: number;
  readonly expiresAtMs: number;
  readonly magnitude: string;
  readonly revision: number;
  readonly taskId: string;
  readonly title: string;
}

export interface SqliteRenewRequest {
  readonly agentId: string;
  readonly branch?: string | undefined;
  readonly epoch: number;
  readonly heartbeatAtMs?: number | undefined;
  readonly nowMs: number;
  readonly phase?: "running" | "stopped" | "validating" | undefined;
  readonly pid?: number | undefined;
  readonly taskId: string;
  readonly ttlMs: number;
}

export interface SqliteHeartbeatRequest {
  readonly agentId: string;
  readonly branch: string;
  readonly epoch: number;
  readonly phase: "running" | "stopped" | "validating";
  readonly pid: number;
  readonly taskId: string;
  readonly updatedAtMs: number;
}

export interface SqliteMergeItemUpsert {
  readonly baseSha: string;
  readonly branch: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly reason?: string | undefined;
  readonly status?: string | undefined;
  readonly taskId?: string | undefined;
}

export interface SqliteMergeSettleInput {
  readonly baseSha: string;
  readonly branch: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly nowMs?: number | undefined;
  readonly outcome: "merged" | "rejected";
  readonly reason?: string | undefined;
  readonly requiresManualQa?: boolean | undefined;
  readonly taskId?: string | undefined;
}

export interface SqliteQueueSnapshot {
  readonly bootstrapped: boolean;
  readonly claimable: readonly { readonly createdAt: number; readonly expedited: boolean; readonly expeditedAt?: number | undefined; readonly magnitude: string; readonly taskId: string; readonly title: string }[];
  readonly expediteStreak: number;
  readonly expediteYielding: boolean;
  readonly expiredLeases: readonly Record<string, unknown>[];
  readonly heartbeats: readonly Record<string, unknown>[];
  readonly liveLeases: readonly Record<string, unknown>[];
  readonly mergeItems: readonly Record<string, unknown>[];
  readonly scopeLocks: readonly Record<string, unknown>[];
  readonly tasks: readonly Record<string, unknown>[];
}

export interface SqliteTaskProvenanceRow {
  readonly enqueuedBy: string;
  readonly goalId: string;
  readonly originKind: string;
  readonly originRef: string;
  readonly rationale: string;
  readonly recordedMs: number;
  readonly taskId: string;
}

const WORK_QUEUE_SQLITE_SCHEMA: string = "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; CREATE TABLE IF NOT EXISTS lion_work_tasks (task_id TEXT PRIMARY KEY, title TEXT NOT NULL, magnitude TEXT NOT NULL DEFAULT 'S', status TEXT NOT NULL DEFAULT 'open', created_at_ms INTEGER NOT NULL, blocked_by_json TEXT NOT NULL DEFAULT '[]', expedited INTEGER NOT NULL DEFAULT 0, expedited_at_ms INTEGER NOT NULL DEFAULT 0, origin_kind TEXT NOT NULL DEFAULT 'human', origin_ref TEXT NOT NULL DEFAULT '', enqueued_by TEXT NOT NULL DEFAULT '', rationale TEXT NOT NULL DEFAULT '', goal_id TEXT NOT NULL DEFAULT 'aligned-autonomy-100', updated_at_ms INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS lion_work_leases (task_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, epoch INTEGER NOT NULL, expires_at_ms INTEGER NOT NULL, branch TEXT NOT NULL DEFAULT '', pid INTEGER NOT NULL DEFAULT 0, phase TEXT NOT NULL DEFAULT 'running', heartbeat_at_ms INTEGER NOT NULL, scope_locks_json TEXT NOT NULL DEFAULT '[]'); CREATE TABLE IF NOT EXISTS lion_work_merge_items (item_id TEXT PRIMARY KEY, task_id TEXT NOT NULL DEFAULT '', branch TEXT NOT NULL, base_sha TEXT NOT NULL, head_sha TEXT NOT NULL, epoch INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'queued', reason TEXT NOT NULL DEFAULT '', updated_at_ms INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS lion_work_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);";

const SESSION_STORE_PATHS: WeakMap<object, string> = new WeakMap();

export const DEFAULT_EXPEDITE_MAX_STREAK: number = 3;

/** Returns true iff a task row in lion_work_tasks can be claimed: either status is open, or status is claimed with an expired lease. */
export const isSqliteTaskClaimableStatus = (status: string, leaseExpired: boolean): boolean =>
  (status === "open") || ((status === "claimed") && leaseExpired);

/** Computes the strictly increasing fencing epoch (>= 1) for a new SQLite task claim. */
export const nextSqliteClaimEpoch = (prevEpoch: number): number =>
  prevEpoch < 0 ? 1 : (prevEpoch + 1);

/** Fail-closed fencing predicate: only the exact active owner and epoch may renew, release, complete, or transition a claimed lease. */
export const canMutateSqliteLeaseEpoch = (currentEpoch: number, requestedEpoch: number, currentAgent: string, requestedAgent: string): boolean =>
  (currentEpoch === requestedEpoch) && (currentAgent === requestedAgent);

/** Returns true iff a multi-slot worker pool should isolate each worker into its own OS child process (1 process = 1 worktree = 1 event loop) instead of sharing one Bun process. */
export const shouldRunIsolatedSlotProcesses = (concurrency: number, isSlotChild: boolean, hasCustomExecutor: boolean, hasModelAdapter: boolean): boolean =>
  (concurrency > 1) && !(isSlotChild) && !(hasCustomExecutor) && !(hasModelAdapter);

/** Associates an open LionRuntimeSession with its backing SQLite file path so legacy work-queue writes mirror into lion_work_* automatically. */
export const registerOperationalQueueStorePath = (session: object, storePath: string): void => {
  SESSION_STORE_PATHS.set(session, storePath);
  return;
};

/** Looks up the registered SQLite store path for a LionRuntimeSession (undefined for ephemeral in-memory test sessions). */
export const resolveOperationalQueueStorePath = (session: object): string | undefined =>
  SESSION_STORE_PATHS.get(session);

const openWorkQueueSqlite = (storePath: string): RawWorkSqliteDb => {
  if (storePath !== ":memory:") {
    mkdirSync(dirname(resolve(storePath)), { "recursive": true });
  }
  const isBun = (typeof ((globalThis as { readonly Bun?: unknown })).Bun) !== "undefined";
  const modName = isBun ? "bun:sqlite" : "node:sqlite";
  const req = createRequire(import.meta.url);
  const mod = req(modName) as { readonly Database?: new (path: string) => RawWorkSqliteDb; readonly DatabaseSync?: new (path: string) => RawWorkSqliteDb };
  const Ctor = (isBun ? mod.Database : mod.DatabaseSync) as new (path: string) => RawWorkSqliteDb;
  const db = new Ctor(storePath);
  db.exec(WORK_QUEUE_SQLITE_SCHEMA);
  return db;
};

const parseJsonStringArray = (raw: unknown): readonly string[] => {
  try {
    const parsed = JSON.parse(String((raw ?? "[]")));
    if (Array.isArray(parsed)) {
      return (((parsed as readonly unknown[])).map(((x) => String(x)))).filter(((s) => s.length > 0));
    }
  } catch (_err) {
    undefined;
  }
  return [];
};

const parseJsonScopeLocks = (raw: unknown): readonly SqliteScopeLock[] => {
  try {
    const parsed = JSON.parse(String((raw ?? "[]")));
    if (Array.isArray(parsed)) {
      return parsed as readonly SqliteScopeLock[];
    }
  } catch (_err) {
    undefined;
  }
  return [];
};

const extractInlineTaskScopeLocks = (title: string): readonly SqliteScopeLock[] => {
  const out = [] as SqliteScopeLock[];
  let cursor: number = 0;
  while (cursor < title.length) {
    {
      const start = title.indexOf("[scope:", cursor);
      if (start < 0) {
        break;
      }
      const end = title.indexOf("]", (start + 7));
      if (end < 0) {
        break;
      }
      const body = (title.slice((start + 7), end)).trim();
      for (const part of body.split(",")) {
        {
          const t = part.trim();
          if (t.length === 0) {
            continue;
          }
          if (t.startsWith("read:")) {
            out.push({ "mode": "read", "pathPrefix": t.slice(5) });
          } else if (t.startsWith("write:")) {
            out.push({ "mode": "write", "pathPrefix": t.slice(6) });
          } else {
            out.push({ "mode": "write", "pathPrefix": t });
          }
        }
      }
      cursor = end + 1;
    }
  }
  return out;
};

const normalizeLockPrefix = (raw: string): string => {
  let p: string = (raw.trim()).replaceAll("\\", "/");
  while (p.startsWith("./")) {
    p = p.slice(2);
  }
  while ((p.length > 1) && p.endsWith("/")) {
    p = p.slice(0, -1);
  }
  return p;
};

const sqliteScopesConflict = (locksA: readonly SqliteScopeLock[], locksB: readonly SqliteScopeLock[]): boolean => {
  for (const la of locksA) {
    for (const lb of locksB) {
      if ((la.mode === "write") || (lb.mode === "write")) {
        const a = normalizeLockPrefix(la.pathPrefix);
        const b = normalizeLockPrefix(lb.pathPrefix);
        if ((a.length > 0) && (b.length > 0) && ((a === b) || (a === ".") || (b === ".") || (a === "/") || (b === "/") || a.startsWith(`${b}/`) || b.startsWith(`${a}/`))) {
          return true;
        }
      }
    }
  }
  return false;
};

const extractTaskIdFromSqliteMergeBranch = (itemId: string, branch: string): string => {
  const fromItem = itemId.match(/^mq-(.+)-e\d+$/);
  if ((fromItem !== null) && (fromItem[1] !== undefined)) {
    return fromItem[1];
  }
  const fromBr = branch.match(/^worker\/(.+)-e\d+$/);
  if ((fromBr !== null) && (fromBr[1] !== undefined)) {
    return fromBr[1];
  }
  return "";
};

/** Returns true iff lion_work_tasks has already been bootstrapped or populated in storePath. */
export const hasSqliteOperationalQueueBootstrapped = (storePath: string): boolean => {
  if ((storePath !== ":memory:") && !(existsSync(storePath))) {
    return false;
  }
  const db = openWorkQueueSqlite(storePath);
  try {
    const meta = (db.prepare("SELECT value FROM lion_work_meta WHERE key = 'journal_bootstrapped'")).get() as { readonly value?: unknown } | undefined;
    if (((meta !== undefined) && (meta !== null)) && (meta.value === "1")) {
      return true;
    }
    const cnt = (db.prepare("SELECT count(*) AS n FROM lion_work_tasks")).get() as { readonly n?: unknown } | undefined;
    return Number((cnt?.n ?? 0)) > 0;
  } finally {
    db.close();
  }
};

/** One-time fast (<5ms) bulk import of work/task, work/blocks, work/lease, work/task_expedite, work/scope_lock, work/worker_heartbeat, and work/merge_item from an open LogicDatabase facts map into lion_work_* SQLite tables without overwriting already-bootstrapped operational rows. */
export const bootstrapSqliteQueueFromFacts = (storePath: string, facts: ReadonlyMap<string, { readonly values: () => Iterable<readonly unknown[]> }>, nowMs: number = Date.now()): { readonly importedMergeItems: number; readonly importedTasks: number } => {
  const db = openWorkQueueSqlite(storePath);
  try {
    const blocksByTask = new Map() as Map<string, string[]>;
    const blockRel = facts.get("work/blocks");
    if (blockRel !== undefined) {
      for (const row of blockRel.values()) {
        {
          const blocker = String((row[0] ?? ""));
          const blocked = String((row[1] ?? ""));
          if ((blocker.length > 0) && (blocked.length > 0)) {
            const arr = blocksByTask.get(blocked) ?? ([] as string[]);
            if (!(arr.includes(blocker))) {
              arr.push(blocker);
            }
            blocksByTask.set(blocked, arr);
          }
        }
      }
    }
    const expByTask = new Map() as Map<string, { readonly active: number; readonly updatedAt: number }>;
    const expRel = facts.get("work/task_expedite");
    if (expRel !== undefined) {
      for (const row of expRel.values()) {
        {
          const tid = String((row[0] ?? ""));
          const act = Number((row[1] ?? 0));
          const upd = Number((row[3] ?? 0));
          if (tid.length > 0) {
            expByTask.set(tid, { "active": act, "updatedAt": upd });
          }
        }
      }
    }
    const provByTask = new Map() as Map<string, readonly unknown[]>;
    const provRel = facts.get("work/task_provenance");
    if (provRel !== undefined) {
      for (const row of provRel.values()) {
        {
          const tid = String((row[0] ?? ""));
          if (tid.length > 0) {
            provByTask.set(tid, row);
          }
        }
      }
    }
    const locksByTask = new Map() as Map<string, SqliteScopeLock[]>;
    const lockRel = facts.get("work/scope_lock");
    if (lockRel !== undefined) {
      for (const row of lockRel.values()) {
        {
          const tid = String((row[0] ?? ""));
          const pfx = String((row[2] ?? ""));
          const mode = String((row[3] ?? "write")) === "read" ? "read" : "write";
          if ((tid.length > 0) && (pfx.length > 0)) {
            const arr = locksByTask.get(tid) ?? ([] as SqliteScopeLock[]);
            arr.push({ mode, "pathPrefix": pfx });
            locksByTask.set(tid, arr);
          }
        }
      }
    }
    const hbByTask = new Map() as Map<string, { readonly branch: string; readonly epoch: number; readonly phase: string; readonly pid: number; readonly updatedAt: number }>;
    const hbRel = facts.get("work/worker_heartbeat");
    if (hbRel !== undefined) {
      for (const row of hbRel.values()) {
        {
          const tid = String((row[1] ?? ""));
          const ep = Number((row[2] ?? 0));
          const prev = hbByTask.get(tid);
          if ((tid.length > 0) && ((prev === undefined) || (ep >= prev.epoch))) {
            hbByTask.set(tid, { "branch": String((row[4] ?? "")), "epoch": ep, "phase": String((row[5] ?? "running")), "pid": Number((row[3] ?? 0)), "updatedAt": Number((row[6] ?? 0)) });
          }
        }
      }
    }
    let importedTasks: number = 0;
    let importedMergeItems: number = 0;
    db.exec("BEGIN IMMEDIATE");
    try {
      const insTask = db.prepare("INSERT OR IGNORE INTO lion_work_tasks (task_id, title, magnitude, status, created_at_ms, blocked_by_json, expedited, expedited_at_ms, origin_kind, origin_ref, enqueued_by, rationale, goal_id, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
      const taskRel = facts.get("work/task");
      if (taskRel !== undefined) {
        for (const row of taskRel.values()) {
          {
            const tid = String((row[0] ?? ""));
            if (tid.length === 0) {
              continue;
            }
            const exp = expByTask.get(tid);
            const prov = provByTask.get(tid);
            const deps = blocksByTask.get(tid) ?? [];
            insTask.run(tid, String((row[1] ?? tid)), String((row[2] ?? "S")), String((row[3] ?? "open")), Number((row[4] ?? nowMs)), JSON.stringify(deps), ((exp !== undefined) && (exp.active === 1) ? 1 : 0), (exp !== undefined ? exp.updatedAt : 0), (prov !== undefined ? String((prov[1] ?? "human")) : "human"), (prov !== undefined ? String((prov[2] ?? tid)) : tid), (prov !== undefined ? String((prov[3] ?? "bootstrap")) : "bootstrap"), (prov !== undefined ? String((prov[4] ?? "")) : ""), (prov !== undefined ? String((prov[5] ?? "aligned-autonomy-100")) : "aligned-autonomy-100"), nowMs);
            importedTasks += 1;
          }
        }
      }
      const insLease = db.prepare("INSERT OR IGNORE INTO lion_work_leases (task_id, agent_id, epoch, expires_at_ms, branch, pid, phase, heartbeat_at_ms, scope_locks_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
      const leaseRel = facts.get("work/lease");
      if (leaseRel !== undefined) {
        for (const row of leaseRel.values()) {
          {
            const tid = String((row[0] ?? ""));
            if (tid.length === 0) {
              continue;
            }
            const hb = hbByTask.get(tid);
            const locks = locksByTask.get(tid) ?? [];
            insLease.run(tid, String((row[1] ?? "")), Math.max(Number((row[2] ?? 1)), (hb !== undefined ? hb.epoch : 0)), Number((row[3] ?? 0)), (hb !== undefined ? hb.branch : ""), (hb !== undefined ? hb.pid : 0), (hb !== undefined ? hb.phase : "running"), (hb !== undefined ? hb.updatedAt : 0), JSON.stringify(locks));
          }
        }
      }
      const insMerge = db.prepare("INSERT OR IGNORE INTO lion_work_merge_items (item_id, task_id, branch, base_sha, head_sha, epoch, status, reason, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
      const mergeRel = facts.get("work/merge_item");
      if (mergeRel !== undefined) {
        for (const row of mergeRel.values()) {
          {
            const itemId = String((row[0] ?? ""));
            const br = String((row[1] ?? ""));
            if (itemId.length === 0) {
              continue;
            }
            insMerge.run(itemId, extractTaskIdFromSqliteMergeBranch(itemId, br), br, String((row[2] ?? "")), String((row[3] ?? "")), Number((row[4] ?? 1)), String((row[5] ?? "queued")), "", nowMs);
            importedMergeItems += 1;
          }
        }
      }
      (db.prepare("INSERT OR REPLACE INTO lion_work_meta (key, value) VALUES ('journal_bootstrapped', '1')")).run();
      db.exec("COMMIT");
    } catch (txErr) {
      db.exec("ROLLBACK");
      throw txErr;
    }
    return { importedMergeItems, importedTasks };
  } finally {
    db.close();
  }
};

/** Upserts a task into lion_work_tasks in <0.3ms SQLite WAL without touching lion_objects. */
export const upsertSqliteWorkTask = (storePath: string, task: SqliteWorkTaskUpsert): void => {
  const now = task.createdAtMs ?? Date.now();
  const db = openWorkQueueSqlite(storePath);
  try {
    (db.prepare("INSERT INTO lion_work_tasks (task_id, title, magnitude, status, created_at_ms, blocked_by_json, expedited, expedited_at_ms, origin_kind, origin_ref, enqueued_by, rationale, goal_id, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(task_id) DO UPDATE SET title = excluded.title, magnitude = excluded.magnitude, status = excluded.status, blocked_by_json = excluded.blocked_by_json, expedited = excluded.expedited, expedited_at_ms = excluded.expedited_at_ms, origin_kind = CASE WHEN TRIM(lion_work_tasks.rationale) = '' OR lion_work_tasks.enqueued_by = 'bootstrap' THEN excluded.origin_kind ELSE lion_work_tasks.origin_kind END, origin_ref = CASE WHEN TRIM(lion_work_tasks.rationale) = '' OR lion_work_tasks.enqueued_by = 'bootstrap' THEN excluded.origin_ref ELSE lion_work_tasks.origin_ref END, enqueued_by = CASE WHEN TRIM(lion_work_tasks.rationale) = '' OR lion_work_tasks.enqueued_by = 'bootstrap' THEN excluded.enqueued_by ELSE lion_work_tasks.enqueued_by END, rationale = CASE WHEN TRIM(lion_work_tasks.rationale) = '' OR lion_work_tasks.enqueued_by = 'bootstrap' THEN excluded.rationale ELSE lion_work_tasks.rationale END, goal_id = CASE WHEN TRIM(lion_work_tasks.rationale) = '' OR lion_work_tasks.enqueued_by = 'bootstrap' THEN excluded.goal_id ELSE lion_work_tasks.goal_id END, updated_at_ms = excluded.updated_at_ms")).run(task.id, task.title, task.magnitude, (task.status ?? "open"), now, JSON.stringify((task.blockedBy ?? [])), (task.expedited === true ? 1 : 0), (task.expedited === true ? (task.expeditedAtMs ?? now) : 0), (task.originKind ?? "human"), (task.originRef ?? task.id), (task.enqueuedBy ?? "queue"), (task.rationale ?? task.title), (task.goalId ?? "aligned-autonomy-100"), Date.now());
    (db.prepare("INSERT OR IGNORE INTO lion_work_meta (key, value) VALUES ('journal_bootstrapped', '1')")).run();
  } finally {
    db.close();
  }
  return;
};

/** Updates expedite lane status for a task in lion_work_tasks in <0.2ms. */
export const setSqliteWorkTaskExpedite = (storePath: string, taskId: string, active: boolean, nowMs: number = Date.now()): void => {
  const db = openWorkQueueSqlite(storePath);
  try {
    (db.prepare("UPDATE lion_work_tasks SET expedited = ?, expedited_at_ms = ?, updated_at_ms = ? WHERE task_id = ?")).run((active ? 1 : 0), (active ? nowMs : 0), nowMs, taskId);
  } finally {
    db.close();
  }
  return;
};

/** Atomically claims the highest-priority unblocked claimable task (or an explicit taskId) in <0.5ms via SQLite BEGIN IMMEDIATE with monotonic fencing epoch, starvation-free expedite aging, and disjoint scope lock checks. */
export const claimNextSqliteWorkTask = (storePath: string, req: SqliteClaimRequest): SqliteClaimResult | undefined => {
  const db = openWorkQueueSqlite(storePath);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      const allTasks = (db.prepare("SELECT task_id, title, magnitude, status, created_at_ms, blocked_by_json, expedited, expedited_at_ms FROM lion_work_tasks")).all() as readonly Record<string, unknown>[];
      const allLeases = (db.prepare("SELECT task_id, agent_id, epoch, expires_at_ms, scope_locks_json FROM lion_work_leases")).all() as readonly Record<string, unknown>[];
      const streakRow = (db.prepare("SELECT value FROM lion_work_meta WHERE key = 'expedite_streak'")).get() as { readonly value?: unknown } | undefined;
      const curStreak = Number((streakRow?.value ?? 0));
      const doneIds = new Set() as Set<string>;
      for (const t of allTasks) {
        if (t.status === "done") {
          doneIds.add(String(t.task_id));
        }
      }
      const leaseByTask = new Map() as Map<string, Record<string, unknown>>;
      const activeLocks = [] as SqliteScopeLock[];
      for (const l of allLeases) {
        {
          const ltid = String(l.task_id);
          leaseByTask.set(ltid, l);
        }
      }
      for (const t of allTasks) {
        if (t.status === "claimed") {
          const tid = String(t.task_id);
          const l = leaseByTask.get(tid);
          if ((l !== undefined) && (Number(l.expires_at_ms) > req.nowMs)) {
            for (const lk of parseJsonScopeLocks(l.scope_locks_json)) {
              activeLocks.push(lk);
            }
          }
        }
      }
      const candidates = [] as { readonly createdAt: number; readonly expedited: boolean; readonly expeditedAt: number; readonly magnitude: string; readonly prevEpoch: number; readonly taskId: string; readonly title: string }[];
      let hasNormal: boolean = false;
      for (const t of allTasks) {
        {
          const tid = String(t.task_id);
          if ((req.taskId !== undefined) && (tid !== req.taskId)) {
            continue;
          }
          const st = String(t.status);
          const l = leaseByTask.get(tid);
          const leaseExp = (l === undefined) || (Number(l.expires_at_ms) <= req.nowMs);
          if (!(isSqliteTaskClaimableStatus(st, leaseExp))) {
            continue;
          }
          const deps = parseJsonStringArray(t.blocked_by_json);
          if (deps.some(((d) => !(doneIds.has(d))))) {
            continue;
          }
          const isExp = Number((t.expedited ?? 0)) === 1;
          if (!(isExp)) {
            hasNormal = true;
          }
          candidates.push({ "createdAt": Number((t.created_at_ms ?? 0)), "expedited": isExp, "expeditedAt": Number((t.expedited_at_ms ?? 0)), "magnitude": String((t.magnitude ?? "S")), "prevEpoch": (l !== undefined ? Number((l.epoch ?? 0)) : 0), "taskId": tid, "title": String((t.title ?? tid)) });
        }
      }
      const yieldExp = hasNormal && (curStreak >= DEFAULT_EXPEDITE_MAX_STREAK);
      candidates.sort(((a, b) => {
  if (!(yieldExp)) {
    if (a.expedited && !(b.expedited)) {
      return -1;
    }
    if (!(a.expedited) && b.expedited) {
      return 1;
    }
    if (a.expedited && b.expedited && (a.expeditedAt !== b.expeditedAt)) {
      return a.expeditedAt - b.expeditedAt;
    }
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt - b.createdAt;
  }
  return a.taskId.localeCompare(b.taskId);
}));
      const baseLocks = req.scopeLocks ?? [];
      for (const cand of candidates) {
        {
          const candLocks = [...(baseLocks), ...(extractInlineTaskScopeLocks(cand.title))];
          if ((candLocks.length > 0) && sqliteScopesConflict(candLocks, activeLocks)) {
            continue;
          }
          const nextEp = nextSqliteClaimEpoch(cand.prevEpoch);
          const ttl = req.ttlMs > 1 ? req.ttlMs : 1;
          const expiresAt = req.nowMs + ttl;
          const brPrefix = req.branchPrefix ?? "worker";
          const branch = `${brPrefix}/${cand.taskId}-e${nextEp}`;
          (db.prepare("UPDATE lion_work_tasks SET status = 'claimed', updated_at_ms = ? WHERE task_id = ?")).run(req.nowMs, cand.taskId);
          (db.prepare("INSERT OR REPLACE INTO lion_work_leases (task_id, agent_id, epoch, expires_at_ms, branch, pid, phase, heartbeat_at_ms, scope_locks_json) VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?)")).run(cand.taskId, req.agentId, nextEp, expiresAt, branch, (req.pid ?? process.pid), req.nowMs, JSON.stringify(candLocks));
          const nextStreak = cand.expedited ? ((curStreak > 0 ? curStreak : 0) + 1) : 0;
          (db.prepare("INSERT OR REPLACE INTO lion_work_meta (key, value) VALUES ('expedite_streak', ?)")).run(String(nextStreak));
          db.exec("COMMIT");
          return { "agentId": req.agentId, "epoch": nextEp, "expiresAtMs": expiresAt, "magnitude": cand.magnitude, "revision": nextEp, "taskId": cand.taskId, "title": cand.title };
        }
      }
      db.exec("COMMIT");
      return undefined;
    } catch (txErr) {
      db.exec("ROLLBACK");
      throw txErr;
    }
  } finally {
    db.close();
  }
};

/** Renews an active fenced lease and updates worker heartbeat metadata in <0.2ms without touching lion_objects or .write.lock. */
export const renewSqliteWorkLease = (storePath: string, req: SqliteRenewRequest): boolean => {
  const db = openWorkQueueSqlite(storePath);
  try {
    const row = (db.prepare("SELECT agent_id, epoch, branch, pid, phase FROM lion_work_leases WHERE task_id = ?")).get(req.taskId) as { readonly agent_id?: unknown; readonly branch?: unknown; readonly epoch?: unknown; readonly phase?: unknown; readonly pid?: unknown } | undefined;
    if ((row === undefined) || (row === null)) {
      return false;
    }
    const curAgent = String((row.agent_id ?? ""));
    const curEpoch = Number((row.epoch ?? 0));
    if (!(canMutateSqliteLeaseEpoch(curEpoch, req.epoch, curAgent, req.agentId))) {
      return false;
    }
    const ttl = req.ttlMs > 1 ? req.ttlMs : 1;
    const nextExp = req.nowMs + ttl;
    (db.prepare("UPDATE lion_work_leases SET expires_at_ms = ?, heartbeat_at_ms = ?, phase = ?, branch = ?, pid = ? WHERE task_id = ? AND agent_id = ? AND epoch = ?")).run(nextExp, (req.heartbeatAtMs ?? req.nowMs), (req.phase ?? String((row.phase ?? "running"))), (req.branch ?? String((row.branch ?? ""))), (req.pid ?? Number((row.pid ?? 0))), req.taskId, req.agentId, req.epoch);
    return true;
  } finally {
    db.close();
  }
};

/** Updates worker heartbeat phase, PID, branch, and timestamp in lion_work_leases in <0.2ms. */
export const recordSqliteWorkHeartbeat = (storePath: string, req: SqliteHeartbeatRequest): void => {
  const db = openWorkQueueSqlite(storePath);
  try {
    (db.prepare("UPDATE lion_work_leases SET phase = ?, branch = ?, pid = ?, heartbeat_at_ms = ? WHERE task_id = ? AND agent_id = ? AND epoch = ?")).run(req.phase, req.branch, req.pid, req.updatedAtMs, req.taskId, req.agentId, req.epoch);
  } finally {
    db.close();
  }
  return;
};

/** Releases a fenced lease and reopens the task in lion_work_tasks. */
export const releaseSqliteWorkLease = (storePath: string, taskId: string, agentId: string, epoch: number, nowMs: number = Date.now()): boolean => {
  const db = openWorkQueueSqlite(storePath);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      const row = (db.prepare("SELECT agent_id, epoch FROM lion_work_leases WHERE task_id = ?")).get(taskId) as { readonly agent_id?: unknown; readonly epoch?: unknown } | undefined;
      if (((row === undefined) || (row === null)) || !(canMutateSqliteLeaseEpoch(Number((row.epoch ?? 0)), epoch, String((row.agent_id ?? "")), agentId))) {
        db.exec("COMMIT");
        return false;
      }
      (db.prepare("UPDATE lion_work_leases SET expires_at_ms = 0, phase = 'stopped', heartbeat_at_ms = ? WHERE task_id = ?")).run(nowMs, taskId);
      (db.prepare("UPDATE lion_work_tasks SET status = 'open', updated_at_ms = ? WHERE task_id = ? AND status = 'claimed'")).run(nowMs, taskId);
      db.exec("COMMIT");
      return true;
    } catch (txErr) {
      db.exec("ROLLBACK");
      throw txErr;
    }
  } finally {
    db.close();
  }
};

/** Atomically transitions a completed worker branch to merging and enqueues its lion_work_merge_items row in <0.5ms. */
export const markSqliteWorkTaskMerging = (storePath: string, req: { readonly agentId: string; readonly baseSha: string; readonly branch: string; readonly epoch: number; readonly headSha: string; readonly itemId?: string | undefined; readonly nowMs?: number | undefined; readonly taskId: string }): void => {
  const now = req.nowMs ?? Date.now();
  const itemId = req.itemId ?? `mq-${req.taskId}-e${req.epoch}`;
  const db = openWorkQueueSqlite(storePath);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      (db.prepare("UPDATE lion_work_tasks SET status = 'merging', updated_at_ms = ? WHERE task_id = ?")).run(now, req.taskId);
      (db.prepare("UPDATE lion_work_leases SET expires_at_ms = 0, phase = 'stopped', heartbeat_at_ms = ? WHERE task_id = ?")).run(now, req.taskId);
      (db.prepare("INSERT OR REPLACE INTO lion_work_merge_items (item_id, task_id, branch, base_sha, head_sha, epoch, status, reason, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, 'queued', '', ?)")).run(itemId, req.taskId, req.branch, req.baseSha, req.headSha, req.epoch, now);
      db.exec("COMMIT");
    } catch (txErr) {
      db.exec("ROLLBACK");
      throw txErr;
    }
  } finally {
    db.close();
  }
  return;
};

/** Marks a task done and stops its active lease in lion_work_tasks in <0.3ms. */
export const completeSqliteWorkTask = (storePath: string, taskId: string, nowMs: number = Date.now()): void => {
  const db = openWorkQueueSqlite(storePath);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      (db.prepare("UPDATE lion_work_tasks SET status = 'done', updated_at_ms = ? WHERE task_id = ?")).run(nowMs, taskId);
      (db.prepare("UPDATE lion_work_leases SET expires_at_ms = 0, phase = 'stopped', heartbeat_at_ms = ? WHERE task_id = ?")).run(nowMs, taskId);
      db.exec("COMMIT");
    } catch (txErr) {
      db.exec("ROLLBACK");
      throw txErr;
    }
  } finally {
    db.close();
  }
  return;
};

/** Reopens a task to open with round-robin tail rotation and stops its active lease for continuous WIP-resuming retry in <0.3ms. */
export const reopenSqliteWorkTaskForRetry = (storePath: string, taskId: string, nowMs: number = Date.now()): void => {
  const db = openWorkQueueSqlite(storePath);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      const maxRow = (db.prepare("SELECT MAX(created_at_ms) AS max_ts FROM lion_work_tasks WHERE status = 'open'")).get() as { readonly max_ts?: unknown } | undefined;
      const maxTs = (maxRow !== undefined) && (maxRow !== null) ? Number((maxRow.max_ts ?? 0)) : 0;
      const rotatedTs = maxTs >= nowMs ? (maxTs + 1) : nowMs;
      (db.prepare("UPDATE lion_work_tasks SET status = 'open', created_at_ms = ?, updated_at_ms = ? WHERE task_id = ? AND status != 'done' AND status != 'awaiting_qa'")).run(rotatedTs, nowMs, taskId);
      (db.prepare("UPDATE lion_work_leases SET expires_at_ms = 0, phase = 'stopped', heartbeat_at_ms = ? WHERE task_id = ?")).run(nowMs, taskId);
      db.exec("COMMIT");
    } catch (txErr) {
      db.exec("ROLLBACK");
      throw txErr;
    }
  } finally {
    db.close();
  }
  return;
};

/** Upserts a merge-queue candidate row in lion_work_merge_items in <0.3ms. */
export const enqueueSqliteMergeItem = (storePath: string, item: SqliteMergeItemUpsert): void => {
  const now = Date.now();
  const tid = (item.taskId !== undefined) && (item.taskId.length > 0) ? item.taskId : extractTaskIdFromSqliteMergeBranch(item.id, item.branch);
  const db = openWorkQueueSqlite(storePath);
  try {
    (db.prepare("INSERT OR REPLACE INTO lion_work_merge_items (item_id, task_id, branch, base_sha, head_sha, epoch, status, reason, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")).run(item.id, tid, item.branch, item.baseSha, item.headSha, item.epoch, (item.status ?? "queued"), (item.reason ?? ""), now);
  } finally {
    db.close();
  }
  return;
};

/** Atomically settles a merge item (merged or rejected) and updates its linked lion_work_tasks row (done/awaiting_qa vs open with round-robin tail rotation) in <0.5ms. */
export const settleSqliteMergeItem = (storePath: string, req: SqliteMergeSettleInput): void => {
  const now = req.nowMs ?? Date.now();
  const tid = (req.taskId !== undefined) && (req.taskId.length > 0) ? req.taskId : extractTaskIdFromSqliteMergeBranch(req.id, req.branch);
  const db = openWorkQueueSqlite(storePath);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      (db.prepare("INSERT OR REPLACE INTO lion_work_merge_items (item_id, task_id, branch, base_sha, head_sha, epoch, status, reason, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")).run(req.id, tid, req.branch, req.baseSha, req.headSha, req.epoch, req.outcome, (req.reason ?? ""), now);
      if (tid.length > 0) {
        if (req.outcome === "merged") {
          const doneStatus = req.requiresManualQa === true ? "awaiting_qa" : "done";
          (db.prepare("UPDATE lion_work_tasks SET status = ?, updated_at_ms = ? WHERE task_id = ?")).run(doneStatus, now, tid);
          (db.prepare("UPDATE lion_work_leases SET expires_at_ms = 0, phase = 'stopped', heartbeat_at_ms = ? WHERE task_id = ?")).run(now, tid);
        } else {
          const maxRow = (db.prepare("SELECT MAX(created_at_ms) AS max_ts FROM lion_work_tasks WHERE status = 'open'")).get() as { readonly max_ts?: unknown } | undefined;
          const maxTs = (maxRow !== undefined) && (maxRow !== null) ? Number((maxRow.max_ts ?? 0)) : 0;
          const rotatedTs = maxTs >= now ? (maxTs + 1) : now;
          (db.prepare("UPDATE lion_work_tasks SET status = 'open', created_at_ms = ?, updated_at_ms = ? WHERE task_id = ? AND status != 'done' AND status != 'awaiting_qa'")).run(rotatedTs, now, tid);
          (db.prepare("UPDATE lion_work_leases SET expires_at_ms = 0, phase = 'stopped', heartbeat_at_ms = ? WHERE task_id = ?")).run(now, tid);
        }
      }
      db.exec("COMMIT");
    } catch (txErr) {
      db.exec("ROLLBACK");
      throw txErr;
    }
  } finally {
    db.close();
  }
  return;
};

/** Updates a task status in lion_work_tasks in <0.2ms without touching lion_objects. */
export const setSqliteWorkTaskStatus = (storePath: string, taskId: string, status: string, nowMs: number = Date.now()): void => {
  const db = openWorkQueueSqlite(storePath);
  try {
    (db.prepare("UPDATE lion_work_tasks SET status = ?, updated_at_ms = ? WHERE task_id = ?")).run(status, nowMs, taskId);
  } finally {
    db.close();
  }
  return;
};

/** Mirrors a legacy work/lease claim or renewal into lion_work_leases and marks the task claimed in <0.3ms. */
export const mirrorSqliteLeaseUpsert = (storePath: string, req: { readonly agentId: string; readonly epoch: number; readonly expiresAtMs: number; readonly nowMs: number; readonly scopeLocks?: readonly SqliteScopeLock[] | undefined; readonly taskId: string }): void => {
  const db = openWorkQueueSqlite(storePath);
  try {
    (db.prepare("UPDATE lion_work_tasks SET status = 'claimed', updated_at_ms = ? WHERE task_id = ?")).run(req.nowMs, req.taskId);
    (db.prepare("INSERT INTO lion_work_leases (task_id, agent_id, epoch, expires_at_ms, branch, pid, phase, heartbeat_at_ms, scope_locks_json) VALUES (?, ?, ?, ?, '', 0, 'running', ?, ?) ON CONFLICT(task_id) DO UPDATE SET agent_id = excluded.agent_id, epoch = excluded.epoch, expires_at_ms = excluded.expires_at_ms, phase = 'running', heartbeat_at_ms = excluded.heartbeat_at_ms, scope_locks_json = excluded.scope_locks_json")).run(req.taskId, req.agentId, req.epoch, req.expiresAtMs, req.nowMs, JSON.stringify((req.scopeLocks ?? [])));
  } finally {
    db.close();
  }
  return;
};

/** Deletes matching merge item rows by item_id or branch from lion_work_merge_items in <0.2ms. */
export const deleteSqliteMergeItem = (storePath: string, idOrBranch: string): void => {
  const db = openWorkQueueSqlite(storePath);
  try {
    (db.prepare("DELETE FROM lion_work_merge_items WHERE item_id = ? OR branch = ?")).run(idOrBranch, idOrBranch);
  } finally {
    db.close();
  }
  return;
};

/** Reads all tasks, claimable queue, active/expired leases, scope locks, heartbeats, and merge items directly from lion_work_* SQLite tables in <1ms. */
export const querySqliteQueueSnapshot = (storePath: string, nowMs: number = Date.now()): SqliteQueueSnapshot => {
  if ((storePath !== ":memory:") && !(existsSync(storePath))) {
    return { "bootstrapped": false, "claimable": [], "expediteStreak": 0, "expediteYielding": false, "expiredLeases": [], "heartbeats": [], "liveLeases": [], "mergeItems": [], "scopeLocks": [], "tasks": [] };
  }
  const db = openWorkQueueSqlite(storePath);
  try {
    const meta = (db.prepare("SELECT value FROM lion_work_meta WHERE key = 'journal_bootstrapped'")).get() as { readonly value?: unknown } | undefined;
    const streakRow = (db.prepare("SELECT value FROM lion_work_meta WHERE key = 'expedite_streak'")).get() as { readonly value?: unknown } | undefined;
    const expediteStreak = Number((streakRow?.value ?? 0));
    const rawTasks = (db.prepare("SELECT task_id, title, magnitude, status, created_at_ms, blocked_by_json, expedited, expedited_at_ms FROM lion_work_tasks ORDER BY created_at_ms ASC, task_id ASC")).all() as readonly Record<string, unknown>[];
    const rawLeases = (db.prepare("SELECT task_id, agent_id, epoch, expires_at_ms, branch, pid, phase, heartbeat_at_ms, scope_locks_json FROM lion_work_leases")).all() as readonly Record<string, unknown>[];
    const rawMerges = (db.prepare("SELECT item_id, task_id, branch, base_sha, head_sha, epoch, status, reason, updated_at_ms FROM lion_work_merge_items ORDER BY updated_at_ms ASC")).all() as readonly Record<string, unknown>[];
    const bootstrapped = (((meta !== undefined) && (meta !== null)) && (meta.value === "1")) || (rawTasks.length > 0);
    const doneIds = new Set() as Set<string>;
    const tasks = [] as Record<string, unknown>[];
    const leaseByTask = new Map() as Map<string, Record<string, unknown>>;
    for (const l of rawLeases) {
      leaseByTask.set(String(l.task_id), l);
    }
    for (const t of rawTasks) {
      {
        const tid = String(t.task_id);
        const st = String(t.status);
        if (st === "done") {
          doneIds.add(tid);
        }
        tasks.push({ "created_at": Number((t.created_at_ms ?? 0)), "id": tid, "magnitude": String((t.magnitude ?? "S")), "status": st, "title": String((t.title ?? tid)) });
      }
    }
    const claimable = [] as { readonly createdAt: number; readonly expedited: boolean; readonly expeditedAt?: number | undefined; readonly magnitude: string; readonly taskId: string; readonly title: string }[];
    const liveLeases = [] as Record<string, unknown>[];
    const expiredLeases = [] as Record<string, unknown>[];
    const scopeLocks = [] as Record<string, unknown>[];
    const heartbeats = [] as Record<string, unknown>[];
    let hasNormal: boolean = false;
    for (const t of rawTasks) {
      {
        const tid = String(t.task_id);
        const st = String(t.status);
        const l = leaseByTask.get(tid);
        const leaseExp = (l === undefined) || (Number(l.expires_at_ms) <= nowMs);
        if ((st === "claimed") && (l !== undefined)) {
          if (leaseExp) {
            expiredLeases.push({ "agent_id": l.agent_id, "epoch": l.epoch, "task_id": tid });
          } else {
            liveLeases.push({ "agent_id": l.agent_id, "epoch": l.epoch, "task_id": tid });
            for (const lk of parseJsonScopeLocks(l.scope_locks_json)) {
              scopeLocks.push({ "agent_id": l.agent_id, "mode": lk.mode, "path_prefix": lk.pathPrefix, "task_id": tid });
            }
          }
        }
        if (isSqliteTaskClaimableStatus(st, leaseExp)) {
          const deps = parseJsonStringArray(t.blocked_by_json);
          if (!(deps.some(((d) => !(doneIds.has(d)))))) {
            const isExp = Number((t.expedited ?? 0)) === 1;
            if (!(isExp)) {
              hasNormal = true;
            }
            claimable.push({ "createdAt": Number((t.created_at_ms ?? 0)), "expedited": isExp, "expeditedAt": (isExp ? Number((t.expedited_at_ms ?? 0)) : undefined), "magnitude": String((t.magnitude ?? "S")), "taskId": tid, "title": String((t.title ?? tid)) });
          }
        }
      }
    }
    for (const l of rawLeases) {
      if (Number((l.heartbeat_at_ms ?? 0)) > 0) {
        heartbeats.push({ "agent": l.agent_id, "branch": l.branch, "epoch": l.epoch, "phase": l.phase, "pid": l.pid, "task": l.task_id, "updated_at": l.heartbeat_at_ms });
      }
    }
    const expediteYielding = hasNormal && (expediteStreak >= DEFAULT_EXPEDITE_MAX_STREAK);
    claimable.sort(((a, b) => {
  if (!(expediteYielding)) {
    if (a.expedited && !(b.expedited)) {
      return -1;
    }
    if (!(a.expedited) && b.expedited) {
      return 1;
    }
    if (a.expedited && b.expedited && ((a.expeditedAt ?? 0) !== (b.expeditedAt ?? 0))) {
      return (a.expeditedAt ?? 0) - (b.expeditedAt ?? 0);
    }
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt - b.createdAt;
  }
  return a.taskId.localeCompare(b.taskId);
}));
    const mergeItems = [] as Record<string, unknown>[];
    for (const m of rawMerges) {
      mergeItems.push({ "base_sha": m.base_sha, "branch": m.branch, "epoch": m.epoch, "head_sha": m.head_sha, "id": m.item_id, "status": m.status });
    }
    return { bootstrapped, claimable, expediteStreak, expediteYielding, expiredLeases, heartbeats, liveLeases, mergeItems, scopeLocks, tasks };
  } finally {
    db.close();
  }
};

/** Best-effort write-through of a task upsert into lion_work_tasks when the session is bound to an operational storePath. */
export const mirrorSessionTaskUpsert = (session: object, task: SqliteWorkTaskUpsert): void => {
  const sp = resolveOperationalQueueStorePath(session);
  if (sp !== undefined) {
    upsertSqliteWorkTask(sp, task);
  }
  return;
};

/** Best-effort write-through of a task status transition into lion_work_tasks (with round-robin reopen for open). */
export const mirrorSessionTaskStatus = (session: object, taskId: string, status: string): void => {
  const sp = resolveOperationalQueueStorePath(session);
  if (sp !== undefined) {
    if (status === "open") {
      reopenSqliteWorkTaskForRetry(sp, taskId);
    } else if (status === "done") {
      completeSqliteWorkTask(sp, taskId);
    } else {
      setSqliteWorkTaskStatus(sp, taskId, status);
    }
  }
  return;
};

/** Best-effort write-through of task expedite lane state into lion_work_tasks. */
export const mirrorSessionTaskExpedite = (session: object, taskId: string, active: boolean, nowMs: number = Date.now()): void => {
  const sp = resolveOperationalQueueStorePath(session);
  if (sp !== undefined) {
    setSqliteWorkTaskExpedite(sp, taskId, active, nowMs);
  }
  return;
};

/** Best-effort write-through of a lease claim/renewal into lion_work_leases. */
export const mirrorSessionLeaseUpsert = (session: object, req: { readonly agentId: string; readonly epoch: number; readonly expiresAtMs: number; readonly nowMs: number; readonly scopeLocks?: readonly SqliteScopeLock[] | undefined; readonly taskId: string }): void => {
  const sp = resolveOperationalQueueStorePath(session);
  if (sp !== undefined) {
    mirrorSqliteLeaseUpsert(sp, req);
  }
  return;
};

/** Best-effort write-through of a merge-item upsert into lion_work_merge_items. */
export const mirrorSessionMergeEnqueue = (session: object, item: SqliteMergeItemUpsert): void => {
  const sp = resolveOperationalQueueStorePath(session);
  if (sp !== undefined) {
    enqueueSqliteMergeItem(sp, item);
  }
  return;
};

/** Best-effort write-through of an atomic merge-item settlement into lion_work_merge_items and lion_work_tasks. */
export const mirrorSessionMergeSettle = (session: object, req: SqliteMergeSettleInput): void => {
  const sp = resolveOperationalQueueStorePath(session);
  if (sp !== undefined) {
    settleSqliteMergeItem(sp, req);
  }
  return;
};

/** Best-effort write-through of a dismissed merge item deletion from lion_work_merge_items. */
export const mirrorSessionMergeDelete = (session: object, idOrBranch: string): void => {
  const sp = resolveOperationalQueueStorePath(session);
  if (sp !== undefined) {
    deleteSqliteMergeItem(sp, idOrBranch);
  }
  return;
};

/** Reads all tasks with complete non-empty provenance directly from lion_work_tasks in <1ms without replaying lion_objects. */
export const querySqliteTaskProvenance = (storePath: string): readonly SqliteTaskProvenanceRow[] => {
  if ((storePath !== ":memory:") && !(existsSync(storePath))) {
    return [];
  }
  const db = openWorkQueueSqlite(storePath);
  try {
    const rows = (db.prepare("SELECT task_id, origin_kind, origin_ref, enqueued_by, rationale, goal_id, updated_at_ms FROM lion_work_tasks WHERE TRIM(origin_ref) != '' AND TRIM(enqueued_by) != '' AND TRIM(rationale) != ''")).all() as readonly Record<string, unknown>[];
    const out = [] as SqliteTaskProvenanceRow[];
    for (const r of rows) {
      out.push({ "enqueuedBy": String((r.enqueued_by ?? "")), "goalId": String((r.goal_id ?? "aligned-autonomy-100")), "originKind": String((r.origin_kind ?? "human")), "originRef": String((r.origin_ref ?? "")), "rationale": String((r.rationale ?? "")), "recordedMs": Number((r.updated_at_ms ?? 0)), "taskId": String((r.task_id ?? "")) });
    }
    return out;
  } finally {
    db.close();
  }
};

/** Atomically backfills missing or bootstrap-placeholder provenance columns in lion_work_tasks without clobbering existing complete provenance. */
export const updateSqliteTaskProvenanceBatch = (storePath: string, rows: readonly SqliteTaskProvenanceRow[]): number => {
  if ((rows.length === 0) || ((storePath !== ":memory:") && !(existsSync(storePath)))) {
    return 0;
  }
  const db = openWorkQueueSqlite(storePath);
  try {
    let updated: number = 0;
    db.exec("BEGIN IMMEDIATE");
    try {
      {
        const stmt = db.prepare("UPDATE lion_work_tasks SET origin_kind = ?, origin_ref = ?, enqueued_by = ?, rationale = ?, goal_id = ?, updated_at_ms = ? WHERE task_id = ? AND (TRIM(rationale) = '' OR enqueued_by = 'bootstrap')");
        for (const r of rows) {
          {
            const res = stmt.run(r.originKind, r.originRef, r.enqueuedBy, r.rationale, r.goalId, r.recordedMs, r.taskId) as { readonly changes?: number } | undefined;
            if ((res?.changes ?? 0) > 0) {
              updated += 1;
            }
          }
        }
        db.exec("COMMIT");
      }
    } catch (txErr) {
      {
        db.exec("ROLLBACK");
        throw txErr;
      }
    }
    return updated;
  } finally {
    db.close();
  }
};
