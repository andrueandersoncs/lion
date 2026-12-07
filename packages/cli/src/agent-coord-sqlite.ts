// Generated from specs/cli/agent-coord-sqlite.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Fast ACID SQLite coordination index inside <git-common-dir>/lion-project.sqlite for cross-agent session presence, sliding-TTL edit locks, and sub-2ms board message feed across Antigravity, Claude Code, Codex, autonomous workers, and Mission Control.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative, resolve } from "node:path";
import { clampCoordTtlMs, COORD_DEFAULT_LOCK_TTL_MS, COORD_DEFAULT_SESSION_TTL_MS, type CoordAgentHost, type CoordLockMode, coordLocksConflict, type CoordSessionStatus, isCoordSessionLive, summarizeIntentText } from "./agent-coord-kernel.ts";

export interface RawCoordStmt {
  readonly all: (...params: unknown[]) => unknown[];
  readonly run: (...params: unknown[]) => unknown;
}

export interface RawCoordDb {
  readonly close: () => void;
  readonly exec: (sql: string) => void;
  readonly prepare: (sql: string) => RawCoordStmt;
}

export interface CoordRepoContext {
  readonly branch: string;
  readonly repoRoot: string;
  readonly storePath: string;
  readonly worktree: string;
}

export interface CoordSessionRecord {
  readonly agentId: string;
  readonly branch: string;
  readonly expiresAtMs: number;
  readonly heartbeatAtMs: number;
  readonly host: CoordAgentHost;
  readonly intent: string;
  readonly lastBriefHash: string;
  readonly pid: number;
  readonly startedAtMs: number;
  readonly status: CoordSessionStatus;
  readonly taskId: string;
  readonly worktree: string;
}

export interface CoordLockRecord {
  readonly acquiredAtMs: number;
  readonly agentId: string;
  readonly branch: string;
  readonly expiresAtMs: number;
  readonly mode: CoordLockMode;
  readonly path: string;
  readonly taskId: string;
}

export interface CoordBoardFeedMessage {
  readonly author: string;
  readonly body: string;
  readonly channel: string;
  readonly createdAtMs: number;
  readonly kind: string;
  readonly mentions: readonly string[];
  readonly msgId: string;
  readonly path: string;
  readonly resolved: boolean;
  readonly taskId: string;
}

export interface CoordConflictDetail {
  readonly lock: CoordLockRecord;
  readonly session?: CoordSessionRecord | undefined;
}

export interface CoordLockAttemptResult {
  readonly conflicts: readonly CoordConflictDetail[];
  readonly ok: boolean;
}

export interface CoordPeerSnapshot {
  readonly locks: readonly CoordLockRecord[];
  readonly messages: readonly CoordBoardFeedMessage[];
  readonly sessions: readonly CoordSessionRecord[];
}

export interface CoordSessionUpsertInput {
  readonly agentId: string;
  readonly branch: string;
  readonly host: CoordAgentHost;
  readonly intent?: string | undefined;
  readonly nowMs?: number | undefined;
  readonly pid?: number | undefined;
  readonly status?: CoordSessionStatus | undefined;
  readonly taskId?: string | undefined;
  readonly ttlMs?: number | undefined;
  readonly worktree: string;
}

export interface CoordLockAttemptInput {
  readonly acquireOnFree?: boolean | undefined;
  readonly agentId: string;
  readonly branch?: string | undefined;
  readonly mode?: CoordLockMode | undefined;
  readonly nowMs?: number | undefined;
  readonly path: string;
  readonly taskId?: string | undefined;
  readonly ttlMs?: number | undefined;
}

export interface CoordBoardFeedInput {
  readonly author: string;
  readonly body: string;
  readonly channel: string;
  readonly createdAtMs?: number | undefined;
  readonly kind: string;
  readonly mentions?: readonly string[] | undefined;
  readonly msgId: string;
  readonly path?: string | undefined;
  readonly taskId?: string | undefined;
}

export interface CoordPresenceViewItem {
  readonly agentId: string;
  readonly channel: string;
  readonly role: string;
  readonly status: string;
  readonly taskId: string;
  readonly updatedAtMs: number;
}

export interface CoordAgentEventRecord {
  readonly agentId: string;
  readonly branch: string;
  readonly detail: string;
  readonly eventId: string;
  readonly eventKind: string;
  readonly host: string;
  readonly pathOrTool: string;
  readonly recordedAtMs: number;
  readonly taskId: string;
}

export interface CoordAgentEventInput {
  readonly agentId: string;
  readonly branch?: string | undefined;
  readonly detail?: string | undefined;
  readonly eventId?: string | undefined;
  readonly eventKind: string;
  readonly host: string;
  readonly pathOrTool?: string | undefined;
  readonly recordedAtMs?: number | undefined;
  readonly taskId?: string | undefined;
}

export interface CoordIterationTimingRecord {
  readonly branch: string;
  readonly detail: string;
  readonly durationMs: number;
  readonly loopKind: string;
  readonly ok: boolean;
  readonly phase: string;
  readonly recordedAtMs: number;
  readonly source: string;
  readonly timingId: string;
}

export interface CoordIterationTimingInput {
  readonly branch?: string | undefined;
  readonly detail?: string | undefined;
  readonly durationMs: number;
  readonly loopKind: string;
  readonly ok?: boolean | undefined;
  readonly phase: string;
  readonly recordedAtMs?: number | undefined;
  readonly source?: string | undefined;
  readonly timingId?: string | undefined;
}

const COORD_SQLITE_SCHEMA: string = "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 2000; CREATE TABLE IF NOT EXISTS lion_agent_sessions (agent_id TEXT PRIMARY KEY, host TEXT NOT NULL, worktree TEXT NOT NULL, branch TEXT NOT NULL, task_id TEXT NOT NULL DEFAULT '', intent TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active', pid INTEGER NOT NULL DEFAULT 0, started_at_ms INTEGER NOT NULL, heartbeat_at_ms INTEGER NOT NULL, expires_at_ms INTEGER NOT NULL, last_brief_hash TEXT NOT NULL DEFAULT ''); CREATE TABLE IF NOT EXISTS lion_agent_locks (path TEXT NOT NULL, agent_id TEXT NOT NULL, mode TEXT NOT NULL DEFAULT 'write', task_id TEXT NOT NULL DEFAULT '', branch TEXT NOT NULL DEFAULT '', acquired_at_ms INTEGER NOT NULL, expires_at_ms INTEGER NOT NULL, PRIMARY KEY (path, agent_id)); CREATE TABLE IF NOT EXISTS lion_board_feed (msg_id TEXT PRIMARY KEY, channel TEXT NOT NULL, author TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, mentions_csv TEXT NOT NULL DEFAULT '', task_id TEXT NOT NULL DEFAULT '', path TEXT NOT NULL DEFAULT '', resolved INTEGER NOT NULL DEFAULT 0, created_at_ms INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS lion_board_feed_acks (msg_id TEXT NOT NULL, agent_id TEXT NOT NULL, ack_at_ms INTEGER NOT NULL, PRIMARY KEY (msg_id, agent_id)); CREATE TABLE IF NOT EXISTS lion_agent_events (event_id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, host TEXT NOT NULL, event_kind TEXT NOT NULL, task_id TEXT NOT NULL DEFAULT '', path_or_tool TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', branch TEXT NOT NULL DEFAULT '', recorded_at_ms INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS lion_iteration_timings (timing_id TEXT PRIMARY KEY, loop_kind TEXT NOT NULL, phase TEXT NOT NULL, duration_ms INTEGER NOT NULL, ok INTEGER NOT NULL DEFAULT 1, branch TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '', detail TEXT NOT NULL DEFAULT '', recorded_at_ms INTEGER NOT NULL);";

/** Normalizes a file path relative to repoRoot with forward slashes, returning empty string if empty or outside repoRoot. */
export const normalizeRepoRelativePath = (repoRoot: string, rawPath: string): string => {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    return "";
  }
  const rootAbs = resolve(repoRoot);
  const targetAbs = resolve(rootAbs, trimmed);
  const relRaw = relative(rootAbs, targetAbs);
  if ((relRaw.length === 0) || relRaw.startsWith("..")) {
    return "";
  }
  return relRaw.replaceAll("\\", "/");
};

const readGitBranchFromDir = (gitDir: string): string => {
  const headPath = join(gitDir, "HEAD");
  if (!(existsSync(headPath))) {
    return "detached";
  }
  try {
    const raw = (readFileSync(headPath, "utf8")).trim();
    if (raw.startsWith("ref: refs/heads/")) {
      return raw.slice(16);
    }
    if (raw.startsWith("ref: ")) {
      return raw.slice(5);
    }
    return raw.length > 8 ? raw.slice(0, 8) : "detached";
  } catch (err) {
    return "detached";
  }
};

const findGitMetadataFast = (startDir: string): { readonly branch: string; readonly commonDir: string; readonly repoRoot: string } | undefined => {
  let cur = resolve(startDir);
  for (let depth = 0; depth < 24; depth += 1) {
    {
      const dotGit = join(cur, ".git");
      if (existsSync(dotGit)) {
        try {
          const st = statSync(dotGit);
          if (st.isDirectory()) {
            return { "branch": readGitBranchFromDir(dotGit), "commonDir": dotGit, "repoRoot": cur };
          }
          const gitFileText = (readFileSync(dotGit, "utf8")).trim();
          if (gitFileText.startsWith("gitdir:")) {
            const gitDirRel = (gitFileText.slice(7)).trim();
            const gitDir = resolve(cur, gitDirRel);
            const commonDirFile = join(gitDir, "commondir");
            const commonDir = existsSync(commonDirFile) ? resolve(gitDir, (readFileSync(commonDirFile, "utf8")).trim()) : gitDir;
            return { "branch": readGitBranchFromDir(gitDir), commonDir, "repoRoot": cur };
          }
        } catch (err) {
          return undefined;
        }
      }
      const parent = dirname(cur);
      if (parent === cur) {
        break;
      }
      cur = parent;
    }
  }
  return undefined;
};

/** Zero-subprocess (<0.1ms) resolver for the shared lion-project.sqlite coordination DB, git branch, and worktree across linked git worktrees. */
export const resolveFastCoordRepoContext = (cwd: string, createIfMissing = false): CoordRepoContext | undefined => {
  const absCwd = resolve(cwd);
  const envBoard = ((process.env.LION_BOARD_DB ?? "")).trim();
  const envProj = ((process.env.LION_PROJECT_DB ?? "")).trim();
  const envOverride = envBoard.length > 0 ? envBoard : (envProj.length > 0 ? envProj : "");
  const gitMeta = findGitMetadataFast(absCwd);
  if (envOverride.length > 0) {
    const storePath = resolve(absCwd, envOverride);
    if (!(createIfMissing) && !(existsSync(storePath))) {
      return undefined;
    }
    const repoRoot = !(((gitMeta) === undefined)) ? gitMeta.repoRoot : absCwd;
    const branch = !(((gitMeta) === undefined)) ? gitMeta.branch : "main";
    return { branch, repoRoot, storePath, "worktree": basename(repoRoot) };
  }
  if ((gitMeta) === undefined) {
    return undefined;
  }
  const storePath = join(gitMeta.commonDir, "lion-project.sqlite");
  if (existsSync(storePath)) {
    return { "branch": gitMeta.branch, "repoRoot": gitMeta.repoRoot, storePath, "worktree": basename(gitMeta.repoRoot) };
  }
  if (!(createIfMissing)) {
    return undefined;
  }
  const isLionRepo = existsSync(join(gitMeta.repoRoot, ".lion")) || existsSync(join(gitMeta.repoRoot, "policy", "work-queue.json"));
  if (!(isLionRepo)) {
    return undefined;
  }
  return { "branch": gitMeta.branch, "repoRoot": gitMeta.repoRoot, storePath, "worktree": basename(gitMeta.repoRoot) };
};

const openCoordSqlite = (storePath: string): RawCoordDb => {
  if (storePath !== ":memory:") {
    mkdirSync(dirname(resolve(storePath)), { "recursive": true });
  }
  const isBun = (typeof ((globalThis as { readonly Bun?: unknown })).Bun) !== "undefined";
  const modName = isBun ? "bun:sqlite" : "node:sqlite";
  const req = createRequire(import.meta.url);
  const mod = req(modName) as { readonly Database?: new (path: string) => RawCoordDb; readonly DatabaseSync?: new (path: string) => RawCoordDb };
  const Ctor = (isBun ? mod.Database : mod.DatabaseSync) as new (path: string) => RawCoordDb;
  const db = new Ctor(storePath);
  db.exec(COORD_SQLITE_SCHEMA);
  return db;
};

const mapSessionRow = (row: Record<string, unknown>): CoordSessionRecord => {
  return { "agentId": String((row.agent_id ?? "")), "branch": String((row.branch ?? "")), "expiresAtMs": Number((row.expires_at_ms ?? 0)), "heartbeatAtMs": Number((row.heartbeat_at_ms ?? 0)), "host": (String((row.host ?? "antigravity")) as CoordAgentHost), "intent": String((row.intent ?? "")), "lastBriefHash": String((row.last_brief_hash ?? "")), "pid": Number((row.pid ?? 0)), "startedAtMs": Number((row.started_at_ms ?? 0)), "status": (String((row.status ?? "active")) as CoordSessionStatus), "taskId": String((row.task_id ?? "")), "worktree": String((row.worktree ?? "")) };
};

const mapLockRow = (row: Record<string, unknown>): CoordLockRecord => {
  return { "acquiredAtMs": Number((row.acquired_at_ms ?? 0)), "agentId": String((row.agent_id ?? "")), "branch": String((row.branch ?? "")), "expiresAtMs": Number((row.expires_at_ms ?? 0)), "mode": (String((row.mode ?? "write")) as CoordLockMode), "path": String((row.path ?? "")), "taskId": String((row.task_id ?? "")) };
};

const mapFeedRow = (row: Record<string, unknown>): CoordBoardFeedMessage => {
  const csv = String((row.mentions_csv ?? ""));
  const mentions = ((csv.split(",")).map(((s) => s.trim()))).filter(((s) => s.length > 0));
  return { "author": String((row.author ?? "")), "body": String((row.body ?? "")), "channel": String((row.channel ?? "general")), "createdAtMs": Number((row.created_at_ms ?? 0)), "kind": String((row.kind ?? "note")), mentions, "msgId": String((row.msg_id ?? "")), "path": String((row.path ?? "")), "resolved": (Number((row.resolved ?? 0)) === 1), "taskId": String((row.task_id ?? "")) };
};

/** Atomically registers or refreshes an agent session's presence, branch, worktree, intent, and sliding TTL in lion-project.sqlite, returning its previous briefing hash. */
export const upsertCoordSession = (storePath: string, input: CoordSessionUpsertInput): { readonly previousBriefHash: string } => {
  const nowMs = input.nowMs ?? Date.now();
  const ttlMs = clampCoordTtlMs((input.ttlMs ?? COORD_DEFAULT_SESSION_TTL_MS));
  const expiresAtMs = nowMs + ttlMs;
  const db = openCoordSqlite(storePath);
  try {
    const existingRows = (db.prepare("SELECT started_at_ms, intent, task_id, last_brief_hash FROM lion_agent_sessions WHERE agent_id = ?")).all(input.agentId) as readonly Record<string, unknown>[];
    const prev = existingRows[0];
    const startedAtMs = !(((prev) === undefined)) ? Number((prev.started_at_ms ?? nowMs)) : nowMs;
    const prevHash = !(((prev) === undefined)) ? String((prev.last_brief_hash ?? "")) : "";
    const prevIntent = !(((prev) === undefined)) ? String((prev.intent ?? "")) : "";
    const prevTask = !(((prev) === undefined)) ? String((prev.task_id ?? "")) : "";
    const nextIntentRaw = summarizeIntentText((input.intent ?? ""));
    const intent = nextIntentRaw.length > 0 ? nextIntentRaw : prevIntent;
    const nextTaskRaw = ((input.taskId ?? "")).trim();
    const taskId = nextTaskRaw.length > 0 ? nextTaskRaw : prevTask;
    const status = input.status ?? "active";
    const pid = input.pid ?? process.pid;
    (db.prepare("DELETE FROM lion_agent_locks WHERE expires_at_ms <= ?")).run(nowMs);
    (db.prepare("INSERT INTO lion_agent_sessions (agent_id, host, worktree, branch, task_id, intent, status, pid, started_at_ms, heartbeat_at_ms, expires_at_ms, last_brief_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(agent_id) DO UPDATE SET host=excluded.host, worktree=excluded.worktree, branch=excluded.branch, task_id=excluded.task_id, intent=excluded.intent, status=excluded.status, pid=excluded.pid, heartbeat_at_ms=excluded.heartbeat_at_ms, expires_at_ms=excluded.expires_at_ms")).run(input.agentId, input.host, input.worktree, input.branch, taskId, intent, status, pid, startedAtMs, nowMs, expiresAtMs, prevHash);
    return { "previousBriefHash": prevHash };
  } finally {
    db.close();
  }
};

/** Persists the last peer-briefing digest hash shown to an agent session so unchanged PreInvocation turns stay silent. */
export const updateCoordSessionBriefHash = (storePath: string, agentId: string, briefHash: string): void => {
  const db = openCoordSqlite(storePath);
  try {
    (db.prepare("UPDATE lion_agent_sessions SET last_brief_hash = ? WHERE agent_id = ?")).run(briefHash, agentId);
  } finally {
    db.close();
  }
};

/** Reads all live peer sessions, active edit/scope locks, and recent board feed messages from lion-project.sqlite in ~1-2ms. */
export const readCoordSnapshot = (storePath: string, nowMs: number | undefined = undefined): CoordPeerSnapshot => {
  const now = nowMs ?? Date.now();
  if ((storePath !== ":memory:") && !(existsSync(storePath))) {
    return { "locks": [], "messages": [], "sessions": [] };
  }
  const db = openCoordSqlite(storePath);
  try {
    const rawSessions = (db.prepare("SELECT * FROM lion_agent_sessions WHERE expires_at_ms > ? AND status != 'offline' ORDER BY heartbeat_at_ms DESC")).all(now) as readonly Record<string, unknown>[];
    const sessions = (rawSessions.map(((r) => mapSessionRow(r)))).filter(((s) => isCoordSessionLive(s.status, s.expiresAtMs, now)));
    const rawLocks = (db.prepare("SELECT * FROM lion_agent_locks WHERE expires_at_ms > ? ORDER BY path ASC, agent_id ASC")).all(now) as readonly Record<string, unknown>[];
    const locks = rawLocks.map(((r) => mapLockRow(r)));
    const rawMsgs = (db.prepare("SELECT * FROM lion_board_feed ORDER BY created_at_ms DESC LIMIT 40")).all() as readonly Record<string, unknown>[];
    const messages = rawMsgs.map(((r) => mapFeedRow(r)));
    return { locks, messages, sessions };
  } finally {
    db.close();
  }
};

/** Returns unread board feed messages targeting agentId, broadcast all, or open blocker/handoff/alert posts not authored or acked by agentId. */
export const listUnreadCoordFeedMessages = (storePath: string, agentId: string, limit = 8): readonly CoordBoardFeedMessage[] => {
  if ((storePath !== ":memory:") && !(existsSync(storePath))) {
    return [];
  }
  const db = openCoordSqlite(storePath);
  try {
    const rawMsgs = (db.prepare("SELECT f.* FROM lion_board_feed f LEFT JOIN lion_board_feed_acks a ON a.msg_id = f.msg_id AND a.agent_id = ? WHERE a.msg_id IS NULL AND f.author != ? ORDER BY f.created_at_ms DESC LIMIT 40")).all(agentId, agentId) as readonly Record<string, unknown>[];
    const out = [] as CoordBoardFeedMessage[];
    for (const raw of rawMsgs) {
      {
        const m = mapFeedRow(raw);
        const direct = m.mentions.includes(agentId) || m.mentions.includes("all");
        const urgent = !(m.resolved) && ((m.kind === "blocker") || (m.kind === "handoff") || (m.kind === "alert"));
        if (direct || urgent) {
          out.push(m);
          if (out.length >= limit) {
            break;
          }
        }
      }
    }
    return out;
  } finally {
    db.close();
  }
};

/** Atomically checks active peer write/scope locks (including spec/target counterparts) for conflicts and acquires/renews the lock when free. */
export const checkAndAcquireCoordLock = (storePath: string, input: CoordLockAttemptInput): CoordLockAttemptResult => {
  const nowMs = input.nowMs ?? Date.now();
  const ttlMs = clampCoordTtlMs((input.ttlMs ?? COORD_DEFAULT_LOCK_TTL_MS));
  const mode = input.mode ?? "write";
  const acquireOnFree = input.acquireOnFree !== false;
  const db = openCoordSqlite(storePath);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      (db.prepare("DELETE FROM lion_agent_locks WHERE expires_at_ms <= ?")).run(nowMs);
      const rawLocks = (db.prepare("SELECT * FROM lion_agent_locks WHERE expires_at_ms > ?")).all(nowMs) as readonly Record<string, unknown>[];
      const conflicts = [] as CoordConflictDetail[];
      for (const raw of rawLocks) {
        {
          const lock = mapLockRow(raw);
          if (coordLocksConflict(input.agentId, input.path, mode, lock.agentId, lock.path, lock.mode, lock.expiresAtMs, nowMs)) {
            const sRows = (db.prepare("SELECT * FROM lion_agent_sessions WHERE agent_id = ?")).all(lock.agentId) as readonly Record<string, unknown>[];
            const sess = !(((sRows[0]) === undefined)) ? mapSessionRow(sRows[0]) : undefined;
            conflicts.push({ lock, "session": sess });
          }
        }
      }
      if (conflicts.length > 0) {
        db.exec("ROLLBACK");
        return { conflicts, "ok": false };
      }
      if (acquireOnFree) {
        (db.prepare("INSERT INTO lion_agent_locks (path, agent_id, mode, task_id, branch, acquired_at_ms, expires_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(path, agent_id) DO UPDATE SET mode=excluded.mode, task_id=excluded.task_id, branch=excluded.branch, expires_at_ms=excluded.expires_at_ms")).run(input.path, input.agentId, mode, (input.taskId ?? ""), (input.branch ?? ""), nowMs, (nowMs + ttlMs));
      }
      db.exec("COMMIT");
      return { "conflicts": [], "ok": true };
    } catch (txErr) {
      try {
        db.exec("ROLLBACK");
      } catch (rbErr) {
        {

        }
      }
      throw txErr;
    }
  } finally {
    db.close();
  }
};

/** Releases all ephemeral edit/scope locks owned by agentId and transitions its session status (default: idle). */
export const releaseCoordSessionLocks = (storePath: string, agentId: string, nextStatus: CoordSessionStatus = "idle", nowMs: number | undefined = undefined): void => {
  if ((storePath !== ":memory:") && !(existsSync(storePath))) {
    return;
  }
  const now = nowMs ?? Date.now();
  const db = openCoordSqlite(storePath);
  try {
    (db.prepare("DELETE FROM lion_agent_locks WHERE agent_id = ?")).run(agentId);
    (db.prepare("UPDATE lion_agent_sessions SET status = ?, heartbeat_at_ms = ? WHERE agent_id = ?")).run(nextStatus, now, agentId);
  } finally {
    db.close();
  }
};

/** Mirrors a committed board/message into lion_board_feed so peer hooks observe new messages in <2ms. */
export const recordCoordBoardFeedMessage = (storePath: string, msg: CoordBoardFeedInput): void => {
  const now = msg.createdAtMs ?? Date.now();
  const mentionsCsv = ((msg.mentions ?? [])).join(",");
  const db = openCoordSqlite(storePath);
  try {
    (db.prepare("INSERT OR REPLACE INTO lion_board_feed (msg_id, channel, author, kind, body, mentions_csv, task_id, path, resolved, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)")).run(msg.msgId, msg.channel, msg.author, msg.kind, msg.body, mentionsCsv, (msg.taskId ?? ""), (msg.path ?? ""), now);
  } finally {
    db.close();
  }
};

/** Records a board message acknowledgment in lion_board_feed_acks. */
export const ackCoordBoardFeedMessage = (storePath: string, msgId: string, agentId: string, ackAtMs: number | undefined = undefined): void => {
  if ((storePath !== ":memory:") && !(existsSync(storePath))) {
    return;
  }
  const now = ackAtMs ?? Date.now();
  const db = openCoordSqlite(storePath);
  try {
    (db.prepare("INSERT OR REPLACE INTO lion_board_feed_acks (msg_id, agent_id, ack_at_ms) VALUES (?, ?, ?)")).run(msgId, agentId, now);
  } finally {
    db.close();
  }
};

/** Marks a board message resolved in lion_board_feed so urgent open-item banners clear immediately for peers. */
export const resolveCoordBoardFeedMessage = (storePath: string, msgId: string): void => {
  if ((storePath !== ":memory:") && !(existsSync(storePath))) {
    return;
  }
  const db = openCoordSqlite(storePath);
  try {
    (db.prepare("UPDATE lion_board_feed SET resolved = 1 WHERE msg_id = ?")).run(msgId);
  } finally {
    db.close();
  }
};

/** Formats active peer sessions, their locks, and unread board messages into a compact briefing + deterministic SHA-256 hash. */
export const formatCoordPeerBriefing = (selfAgentId: string, peers: readonly CoordSessionRecord[], locks: readonly CoordLockRecord[], unreadMessages: readonly CoordBoardFeedMessage[]): { readonly briefHash: string; readonly text: string } => {
  const otherPeers = peers.filter(((p) => p.agentId !== selfAgentId));
  if ((otherPeers.length === 0) && (unreadMessages.length === 0)) {
    return { "briefHash": "", "text": "" };
  }
  const lines = [`[Lion Peer Coordination] (you=${selfAgentId})`] as string[];
  if (otherPeers.length > 0) {
    lines.push(`Active peers (${otherPeers.length}):`);
    for (const p of otherPeers.slice(0, 10)) {
      {
        const pLocks = (locks.filter(((l) => l.agentId === p.agentId))).map(((l) => l.path));
        const lockSuffix = pLocks.length > 0 ? ` | locks: ${(pLocks.slice(0, 5)).join(", ")}` : "";
        const intentSuffix = p.intent.length > 0 ? ` — ${p.intent}` : "";
        lines.push(`- ${p.agentId} [${p.host}, ${p.status}, branch=${p.branch}]${intentSuffix}${lockSuffix}`);
      }
    }
  }
  if (unreadMessages.length > 0) {
    lines.push(`Unread board messages (${unreadMessages.length}):`);
    for (const m of unreadMessages.slice(0, 6)) {
      lines.push(`- [${m.kind}] ${m.msgId} (#${m.channel}, from ${m.author}): ${summarizeIntentText(m.body)}`);
    }
  }
  lines.push(`Coordinate via: bun run board post --author ${selfAgentId} --mention <peer|all> --body "..." | bun run board status`);
  const text = lines.join("\n");
  const briefHash = (((createHash("sha256")).update(text)).digest("hex")).slice(0, 16);
  return { briefHash, text };
};

/** Merges live lion_agent_sessions into a board presence roster (deduplicating by agentId and preferring newer timestamps) and computes the unified activeAgents count. */
export const mergeCoordSessionsIntoPresence = (basePresence: readonly CoordPresenceViewItem[], sessions: readonly CoordSessionRecord[]): { readonly activeAgents: number; readonly presence: readonly CoordPresenceViewItem[] } => {
  const byAgent = new Map<string, CoordPresenceViewItem>();
  for (const p of basePresence) {
    byAgent.set(p.agentId, p);
  }
  for (const s of sessions) {
    {
      const existing = byAgent.get(s.agentId);
      if ((existing === undefined) || (s.heartbeatAtMs >= existing.updatedAtMs)) {
        byAgent.set(s.agentId, { "agentId": s.agentId, "channel": (s.branch.length > 0 ? s.branch : "general"), "role": s.host, "status": s.status, "taskId": (s.taskId.length > 0 ? s.taskId : s.intent), "updatedAtMs": s.heartbeatAtMs });
      }
    }
  }
  const presence = (Array.from(byAgent.values())).sort(((a, b) => b.updatedAtMs - a.updatedAtMs));
  const activeAgents = (presence.filter(((p) => p.status !== "offline"))).length;
  return { activeAgents, presence };
};

/** Appends a live agent activity event into lion_agent_events (auto-pruned to the latest 1000 rows for bounded <2ms hook/worker telemetry). */
export const appendCoordAgentEvent = (storePath: string, input: CoordAgentEventInput): void => {
  const now = input.recordedAtMs ?? Date.now();
  const evId = input.eventId ?? `ev-${now}-${((Math.random()).toString(36)).slice(2, 8)}`;
  const db = openCoordSqlite(storePath);
  try {
    (db.prepare("INSERT OR REPLACE INTO lion_agent_events (event_id, agent_id, host, event_kind, task_id, path_or_tool, detail, branch, recorded_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")).run(evId, input.agentId, input.host, input.eventKind, ((input.taskId ?? "")).slice(0, 120), ((input.pathOrTool ?? "")).slice(0, 200), ((input.detail ?? "")).slice(0, 320), ((input.branch ?? "")).slice(0, 120), now);
    (db.prepare("DELETE FROM lion_agent_events WHERE event_id NOT IN (SELECT event_id FROM lion_agent_events ORDER BY recorded_at_ms DESC LIMIT 1000)")).run();
  } finally {
    db.close();
  }
};

/** Reads recent live agent activity events from lion_agent_events ordered newest-first for Mission Control visibility. */
export const readCoordAgentEvents = (storePath: string, limit = 250): readonly CoordAgentEventRecord[] => {
  if ((storePath !== ":memory:") && !(existsSync(storePath))) {
    return [];
  }
  const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
  const db = openCoordSqlite(storePath);
  try {
    const rows = (db.prepare("SELECT event_id, agent_id, host, event_kind, task_id, path_or_tool, detail, branch, recorded_at_ms FROM lion_agent_events ORDER BY recorded_at_ms DESC LIMIT ?")).all(safeLimit) as readonly Record<string, unknown>[];
    return rows.map(((r) => ({ "agentId": String((r.agent_id ?? "")), "branch": String((r.branch ?? "")), "detail": String((r.detail ?? "")), "eventId": String((r.event_id ?? "")), "eventKind": String((r.event_kind ?? "")), "host": String((r.host ?? "")), "pathOrTool": String((r.path_or_tool ?? "")), "recordedAtMs": Number((r.recorded_at_ms ?? 0)), "taskId": String((r.task_id ?? "")) })));
  } finally {
    db.close();
  }
};

/** Appends one or more iteration speed timing samples into lion_iteration_timings in a single ACID SQLite transaction (auto-pruned to latest 2000 rows for sub-2ms commit/merge/worker telemetry). */
export const appendCoordIterationTimingsBatch = (storePath: string, inputs: readonly CoordIterationTimingInput[]): void => {
  if (inputs.length === 0) {
    return;
  }
  const db = openCoordSqlite(storePath);
  try {
    db.exec("BEGIN IMMEDIATE");
    try {
      const stmt = db.prepare("INSERT OR REPLACE INTO lion_iteration_timings (timing_id, loop_kind, phase, duration_ms, ok, branch, source, detail, recorded_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
      let idx: number = 0;
      for (const item of inputs) {
        {
          const now = item.recordedAtMs ?? Date.now();
          const rawMs = Math.round(item.durationMs);
          const safeMs = Number.isFinite(rawMs) && (rawMs >= 0) ? rawMs : 0;
          const tid = item.timingId ?? `it-${now}-${idx}-${((Math.random()).toString(36)).slice(2, 8)}`;
          idx += 1;
          stmt.run(tid, item.loopKind.slice(0, 60), item.phase.slice(0, 80), safeMs, (item.ok === false ? 0 : 1), ((item.branch ?? "")).slice(0, 120), ((item.source ?? "")).slice(0, 80), ((item.detail ?? "")).slice(0, 320), now);
        }
      }
      (db.prepare("DELETE FROM lion_iteration_timings WHERE timing_id NOT IN (SELECT timing_id FROM lion_iteration_timings ORDER BY recorded_at_ms DESC LIMIT 2000)")).run();
      db.exec("COMMIT");
    } catch (txErr) {
      try {
        db.exec("ROLLBACK");
      } catch (_rbErr) {
        undefined;
      }
      throw txErr;
    }
  } finally {
    db.close();
  }
};

/** Appends a single iteration speed timing sample into lion_iteration_timings (<2ms ACID SQLite write). */
export const appendCoordIterationTiming = (storePath: string, input: CoordIterationTimingInput): void =>
  appendCoordIterationTimingsBatch(storePath, [input]);

/** Reads recent iteration speed timing samples from lion_iteration_timings ordered newest-first for Mission Control velocity tracking. */
export const readCoordIterationTimings = (storePath: string, limit = 500): readonly CoordIterationTimingRecord[] => {
  if ((storePath !== ":memory:") && !(existsSync(storePath))) {
    return [];
  }
  const safeLimit = Math.max(1, Math.min(2000, Math.floor(limit)));
  const db = openCoordSqlite(storePath);
  try {
    const rows = (db.prepare("SELECT timing_id, loop_kind, phase, duration_ms, ok, branch, source, detail, recorded_at_ms FROM lion_iteration_timings ORDER BY recorded_at_ms DESC LIMIT ?")).all(safeLimit) as readonly Record<string, unknown>[];
    return rows.map(((r) => ({ "branch": String((r.branch ?? "")), "detail": String((r.detail ?? "")), "durationMs": Number((r.duration_ms ?? 0)), "loopKind": String((r.loop_kind ?? "")), "ok": (Number((r.ok ?? 1)) === 1), "phase": String((r.phase ?? "")), "recordedAtMs": Number((r.recorded_at_ms ?? 0)), "source": String((r.source ?? "")), "timingId": String((r.timing_id ?? "")) })));
  } finally {
    db.close();
  }
};
