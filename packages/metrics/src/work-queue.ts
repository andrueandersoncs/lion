// Generated from specs/metrics/work-queue.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CALM-partitioned fenced multi-agent work queue helpers and formally verified lease/scope primitives.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] nextLeaseEpoch is always >= 1 and strictly greater than non-negative currentEpoch (proved: true, proof/valid?: true)
 * - [prove] computeLeaseExpiry is always strictly greater than nowMs for every integer TTL (proved: true, proof/valid?: true)
 * - [prove] isLeaseExpired holds iff expiresAtMs <= nowMs (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import type { LionRuntimeSession } from "../../cli/src/mcp.ts";

export interface WorkScopeLockInput {
  readonly mode: "read" | "write";
  readonly pathPrefix: string;
}

export interface WorkTaskInput {
  readonly blockedBy?: readonly string[];
  readonly createdAtMs?: number;
  readonly id: string;
  readonly magnitude: "XS" | "S" | "M" | "L" | "P-N";
  readonly title: string;
}

export interface WorkClaimableTask {
  readonly magnitude: string;
  readonly taskId: string;
  readonly title: string;
}

export interface WorkClaimRequest {
  readonly agentId: string;
  readonly nowMs: number;
  readonly scopeLocks?: readonly WorkScopeLockInput[];
  readonly taskId: string;
  readonly ttlMs?: number;
}

export interface WorkLeaseReceipt {
  readonly agentId: string;
  readonly epoch: number;
  readonly expiresAtMs: number;
  readonly revision: number;
  readonly taskId: string;
}

export interface WorkRenewRequest {
  readonly agentId: string;
  readonly epoch: number;
  readonly nowMs: number;
  readonly taskId: string;
  readonly ttlMs?: number;
}

export interface WorkCompleteRequest {
  readonly agentId: string;
  readonly epoch: number;
  readonly taskId: string;
}

export interface WorkFrictionInput {
  readonly agentId: string;
  readonly category: string;
  readonly id: string;
  readonly source: "agent" | "human";
  readonly summary: string;
  readonly turn: number;
}

export interface WorkTelemetryInput {
  readonly afi: number;
  readonly agentId: string;
  readonly costUsd: number;
  readonly hfi: number;
  readonly magnitude: string;
  readonly passed: boolean;
  readonly runId: string;
  readonly tokens: number;
  readonly turns: number;
}

export interface WorkMergeItemInput {
  readonly baseSha: string;
  readonly branch: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly status?: "bisected" | "merged" | "queued" | "rejected" | "testing";
}

export interface WorkWorkerHeartbeatInput {
  readonly agentId: string;
  readonly branch: string;
  readonly epoch: number;
  readonly phase: "running" | "stopped" | "validating";
  readonly pid: number;
  readonly taskId: string;
  readonly updatedAtMs?: number;
}

export interface WorkTaskFilter {
  readonly matchPattern?: string | undefined;
  readonly runFilter?: string | undefined;
  readonly taskIds?: readonly string[] | undefined;
}

export interface WorkMergeSettleRequest {
  readonly agentId?: string | undefined;
  readonly baseSha: string;
  readonly branch: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly maxAttempts?: number | undefined;
  readonly outcome: "merged" | "rejected";
  readonly reason?: string | undefined;
}

export const DEFAULT_LEASE_TTL_MS: number = 300_000;

/** Computes the strictly increasing Kleppmann fencing epoch for a new or reclaimed lease. */
export const nextLeaseEpoch = (currentEpoch: number): number =>
  currentEpoch < 0 ? 1 : (currentEpoch + 1);

/** Returns true when a lease expires_at timestamp is at or behind the current clock nowMs. */
export const isLeaseExpired = (expiresAtMs: number, nowMs: number): boolean =>
  expiresAtMs <= nowMs;

/** Computes a strictly future lease expiry timestamp from nowMs and a positive TTL. */
export const computeLeaseExpiry = (nowMs: number, ttlMs: number): number =>
  nowMs + (ttlMs > 1 ? ttlMs : 1);

/** Two lock modes conflict iff at least one is a write lock. */
export const scopeModesConflict = (modeA: string, modeB: string): boolean =>
  (modeA === "write") || (modeB === "write");

const normalizeScopePath = (raw: string): string => {
  let p = (raw.trim()).replaceAll("\\", "/");
  while (p.startsWith("./")) {
    p = p.slice(2);
  }
  while ((p.length > 1) && p.endsWith("/")) {
    p = p.slice(0, -1);
  }
  return p;
};

/** Returns true iff two repository path prefixes match or one is an ancestor directory of the other. */
export const pathsOverlap = (pathA: string, pathB: string): boolean => {
  const a = normalizeScopePath(pathA);
  const b = normalizeScopePath(pathB);
  if ((a.length === 0) || (b.length === 0)) {
    return false;
  }
  if ((a === b) || (a === ".") || (b === ".") || (a === "/") || (b === "/")) {
    return true;
  }
  return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
};

/** Returns true iff any scope lock in locksA conflicts with any scope lock in locksB. */
export const scopesConflict = (locksA: readonly WorkScopeLockInput[], locksB: readonly WorkScopeLockInput[]): boolean => {
  for (const la of locksA) {
    for (const lb of locksB) {
      if (scopeModesConflict(la.mode, lb.mode) && pathsOverlap(la.pathPrefix, lb.pathPrefix)) {
        return true;
      }
    }
  }
  return false;
};

const qStr = (s: string): readonly ["quote", string] =>
  ["quote", s];

export const queryRows = async (session: LionRuntimeSession, program: unknown): Promise<readonly Record<string, unknown>[]> => {
  const res = await Effect.runPromise(session.evalReadOnly(program));
  return (res.value ?? []) as readonly Record<string, unknown>[];
};

/** Enqueues an open work/task and optional work/blocks dependency edges (validated against graph/cycles). */
export const enqueueWorkTask = async (session: LionRuntimeSession, task: WorkTaskInput): Promise<number> => {
  const atoms: unknown[] = [["work/task", qStr(task.id), qStr(task.title), qStr(task.magnitude), qStr("open"), (task.createdAtMs ?? Date.now())]];
  for (const blocker of task.blockedBy ?? []) {
    atoms.push(["work/blocks", qStr(blocker), qStr(task.id)]);
  }
  const res = await Effect.runPromise(session.commit(["fact", ...(atoms)]));
  return Number((res.revision ?? session.revision));
};

/** Advances the conductor work/clock anchor so expired leases automatically become claimable. */
export const advanceWorkClock = async (session: LionRuntimeSession, nowMs: number): Promise<number> => {
  const res = await Effect.runPromise(session.commit(["fact", ["work/clock", qStr("now"), nowMs]]));
  return Number((res.revision ?? session.revision));
};

/** Returns all currently claimable unblocked tasks without an active lease, sorted by taskId. */
export const queryClaimableWork = async (session: LionRuntimeSession): Promise<readonly WorkClaimableTask[]> => {
  const rows = await queryRows(session, ["query", ["work/claimable", "?id", "?title", "?mag"]]);
  const out: WorkClaimableTask[] = [];
  for (const row of rows) {
    out.push({ "magnitude": String((row.mag ?? "")), "taskId": String((row.id ?? "")), "title": String((row.title ?? "")) });
  }
  out.sort(((a, b) => a.taskId.localeCompare(b.taskId)));
  return out;
};

/** Atomically claims an open or lease-expired task with OCC fencing, strictly increasing epoch, TTL lease, and disjoint scope locks. */
export const claimWorkTask = async (session: LionRuntimeSession, req: WorkClaimRequest): Promise<WorkLeaseReceipt> => {
  const baseRev = session.revision;
  const taskRows = await queryRows(session, ["query", ["work/task", qStr(req.taskId), "?title", "?mag", "?status", "?created"]]);
  const taskRow = taskRows[0];
  if (taskRow === undefined) {
    throw new Error(`Unknown work/task: ${req.taskId}`);
  }
  const status = String((taskRow.status ?? ""));
  if ((status !== "open") && (status !== "claimed")) {
    throw new Error(`Task ${req.taskId} is not claimable (status=${status})`);
  }
  const blockedRows = await queryRows(session, ["query", ["work/blocked", qStr(req.taskId)]]);
  if (blockedRows.length > 0) {
    throw new Error(`Task ${req.taskId} is blocked by unfinished dependencies`);
  }
  const leaseRows = await queryRows(session, ["query", ["work/lease", qStr(req.taskId), "?agent", "?epoch", "?expires"]]);
  const prevLease = leaseRows[0];
  let prevEpoch = 0;
  if (prevLease !== undefined) {
    {
      const prevAgent = String((prevLease.agent ?? ""));
      const prevExpires = Number((prevLease.expires ?? 0));
      prevEpoch = Number((prevLease.epoch ?? 0));
      if (!(isLeaseExpired(prevExpires, req.nowMs)) && (prevAgent !== req.agentId)) {
        throw new Error(`Task ${req.taskId} is actively leased by ${prevAgent} at epoch ${prevEpoch}`);
      }
    }
  }
  const epoch = nextLeaseEpoch(prevEpoch);
  const expiresAtMs = computeLeaseExpiry(req.nowMs, (req.ttlMs ?? DEFAULT_LEASE_TTL_MS));
  const oldLocks = await queryRows(session, ["query", ["work/scope_lock", qStr(req.taskId), "?agent", "?prefix", "?mode"]]);
  const forms: unknown[] = [];
  for (const oldLock of oldLocks) {
    forms.push(["retract", ["work/scope_lock", qStr(req.taskId), qStr(String((oldLock.agent ?? ""))), qStr(String((oldLock.prefix ?? ""))), qStr(String((oldLock.mode ?? "")))]]);
  }
  const facts: unknown[] = [["work/task", qStr(req.taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr("claimed"), Number((taskRow.created ?? 0))], ["work/lease", qStr(req.taskId), qStr(req.agentId), epoch, expiresAtMs]];
  for (const lock of req.scopeLocks ?? []) {
    facts.push(["work/scope_lock", qStr(req.taskId), qStr(req.agentId), qStr(normalizeScopePath(lock.pathPrefix)), qStr(lock.mode)]);
  }
  forms.push(["fact", ...(facts)]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  return { "agentId": req.agentId, epoch, expiresAtMs, "revision": Number((res.revision ?? session.revision)), "taskId": req.taskId };
};

const assertActiveLeaseOwner = async (session: LionRuntimeSession, taskId: string, agentId: string, epoch: number): Promise<void> => {
  const rows = await queryRows(session, ["query", ["work/lease", qStr(taskId), "?agent", "?epoch", "?_"]]);
  const row = rows[0];
  if ((row === undefined) || (String((row.agent ?? "")) !== agentId) || (Number((row.epoch ?? -1)) !== epoch)) {
    throw new Error(`Stale lease fence for task ${taskId}: agent ${agentId} at epoch ${epoch} is not the active owner`);
  }
};

/** Extends TTL for the active owner at the same fencing epoch; fails closed on stale zombie epochs. */
export const renewWorkLease = async (session: LionRuntimeSession, req: WorkRenewRequest): Promise<WorkLeaseReceipt> => {
  const baseRev = session.revision;
  await assertActiveLeaseOwner(session, req.taskId, req.agentId, req.epoch);
  const expiresAtMs = computeLeaseExpiry(req.nowMs, (req.ttlMs ?? DEFAULT_LEASE_TTL_MS));
  const res = await Effect.runPromise(session.commit(["fact", ["work/lease", qStr(req.taskId), qStr(req.agentId), req.epoch, expiresAtMs]], { "expectedRevision": baseRev }));
  return { "agentId": req.agentId, "epoch": req.epoch, expiresAtMs, "revision": Number((res.revision ?? session.revision)), "taskId": req.taskId };
};

const transitionOwnedTask = async (session: LionRuntimeSession, req: WorkCompleteRequest, nextStatus: string, expireLease: boolean): Promise<number> => {
  const baseRev = session.revision;
  await assertActiveLeaseOwner(session, req.taskId, req.agentId, req.epoch);
  const taskRows = await queryRows(session, ["query", ["work/task", qStr(req.taskId), "?title", "?mag", "?_", "?created"]]);
  const taskRow = taskRows[0];
  if (taskRow === undefined) {
    throw new Error(`Unknown work/task: ${req.taskId}`);
  }
  const locks = await queryRows(session, ["query", ["work/scope_lock", qStr(req.taskId), "?agent", "?prefix", "?mode"]]);
  const forms: unknown[] = [];
  for (const lock of locks) {
    forms.push(["retract", ["work/scope_lock", qStr(req.taskId), qStr(String((lock.agent ?? ""))), qStr(String((lock.prefix ?? ""))), qStr(String((lock.mode ?? "")))]]);
  }
  const facts: unknown[] = [["work/task", qStr(req.taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr(nextStatus), Number((taskRow.created ?? 0))]];
  if (expireLease) {
    facts.push(["work/lease", qStr(req.taskId), qStr(req.agentId), req.epoch, 0]);
  }
  forms.push(["fact", ...(facts)]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  return Number((res.revision ?? session.revision));
};

/** Returns true iff a claimable task matches optional runFilter ([run] title prefix), explicit taskIds allowlist, and substring matchPattern. */
export const matchesWorkTaskFilter = (task: WorkClaimableTask, filter: WorkTaskFilter | undefined = undefined): boolean => {
  if (filter === undefined) {
    return true;
  }
  const tids = filter.taskIds;
  if ((tids !== undefined) && (tids.length > 0) && !(tids.includes(task.taskId))) {
    return false;
  }
  const rf = filter.runFilter;
  if ((rf !== undefined) && (rf.length > 0) && !((task.title.startsWith(`[${rf}]`) || task.title.includes(`research/runs/${rf}/`)))) {
    return false;
  }
  const mp = filter.matchPattern;
  if ((mp !== undefined) && (mp.length > 0) && !((task.taskId.includes(mp) || task.title.includes(mp)))) {
    return false;
  }
  return true;
};

/** Derives the owning work/task ID from a merge-queue item ID (`mq-<taskId>-e<epoch>`) or branch (`worker/<taskId>-e<epoch>`). */
export const extractTaskIdFromMergeItem = (itemId: string, branch: string): string | undefined => {
  let raw: string = "";
  if (itemId.startsWith("mq-")) {
    raw = itemId.slice(3);
  }
  if ((raw.length === 0) && branch.startsWith("worker/")) {
    raw = branch.slice(7);
  }
  if (raw.length === 0) {
    return undefined;
  }
  const epIdx = raw.lastIndexOf("-e");
  if (epIdx > 0) {
    const suffix = raw.slice((epIdx + 2));
    const parsed = Number.parseInt(suffix, 10);
    if (Number.isFinite(parsed) && (`${parsed}` === suffix)) {
      return raw.slice(0, epIdx);
    }
  }
  return raw;
};

/** Fenced pre-merge transition: marks work/task as merging (not done until merge-queue CAS succeeds) and retracts its work/scope_lock facts. */
export const markWorkTaskMerging = async (session: LionRuntimeSession, req: WorkCompleteRequest): Promise<number> =>
  transitionOwnedTask(session, req, "merging", false);

/** Transitions a work/task from merging (or claimed) to done after its branch is atomically merged onto the target branch. */
export const completeMergedWorkTask = async (session: LionRuntimeSession, taskId: string): Promise<number> => {
  const baseRev = session.revision;
  const taskRows = await queryRows(session, ["query", ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"]]);
  const taskRow = taskRows[0];
  if (taskRow === undefined) {
    return baseRev;
  }
  const locks = await queryRows(session, ["query", ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"]]);
  const forms: unknown[] = [];
  for (const lock of locks) {
    forms.push(["retract", ["work/scope_lock", qStr(taskId), qStr(String((lock.agent ?? ""))), qStr(String((lock.prefix ?? ""))), qStr(String((lock.mode ?? "")))]]);
  }
  forms.push(["fact", ["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr("done"), Number((taskRow.created ?? 0))]]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  return Number((res.revision ?? session.revision));
};

/** Reopens a failed or merge-rejected work/task to open (preserving monotonic lease epoch) unless its epoch reached maxAttempts, in which case it transitions to quarantined. */
export const reopenOrQuarantineWorkTask = async (session: LionRuntimeSession, req: { readonly agentId: string; readonly epoch: number; readonly maxAttempts?: number; readonly reason: string; readonly taskId: string }): Promise<{ readonly quarantined: boolean; readonly revision: number }> => {
  const baseRev = session.revision;
  const taskId = req.taskId;
  const maxAtt = (req.maxAttempts ?? 3) > 0 ? (req.maxAttempts ?? 3) : 3;
  const quarantined = req.epoch >= maxAtt;
  const nextStatus = quarantined ? "quarantined" : "open";
  const taskRows = await queryRows(session, ["query", ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"]]);
  const taskRow = taskRows[0];
  if ((taskRow === undefined) || (String((taskRow.status ?? "")) === "done")) {
    return { "quarantined": false, "revision": baseRev };
  }
  const existingLeases = await queryRows(session, ["query", ["work/lease", qStr(taskId), "?agent", "?ep", "?_exp"]]);
  let leaseAgent: string = req.agentId;
  let leaseEpoch: number = req.epoch;
  for (const lr of existingLeases) {
    {
      const lep = Number((lr.ep ?? 0));
      if (lep >= leaseEpoch) {
        {
          leaseEpoch = lep;
          leaseAgent = String((lr.agent ?? req.agentId));
        }
      }
    }
  }
  const locks = await queryRows(session, ["query", ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"]]);
  const forms: unknown[] = [];
  for (const lock of locks) {
    forms.push(["retract", ["work/scope_lock", qStr(taskId), qStr(String((lock.agent ?? ""))), qStr(String((lock.prefix ?? ""))), qStr(String((lock.mode ?? "")))]]);
  }
  const facts: unknown[] = [["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr(nextStatus), Number((taskRow.created ?? 0))], ["work/lease", qStr(taskId), qStr(leaseAgent), leaseEpoch, 0], ["work/friction_event", qStr(`fr-${quarantined ? "quarantine-" : "reopen-"}${taskId}-e${req.epoch}`), qStr(req.agentId), qStr("agent"), qStr((quarantined ? "task-quarantined" : "task-reopened")), qStr(req.reason), req.epoch]];
  forms.push(["fact", ...(facts)]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  return { quarantined, "revision": Number((res.revision ?? session.revision)) };
};

/** Atomically commits both work/merge_item terminal status (merged or rejected) and the owning work/task transition (done, open, or quarantined) in one single transaction, eliminating split-brain rejection stranding. */
export const settleMergeItemAndTaskAtomic = async (session: LionRuntimeSession, req: WorkMergeSettleRequest): Promise<{ readonly quarantined: boolean; readonly revision: number; readonly taskId: string | undefined; readonly taskStatus: string | undefined }> => {
  const baseRev = session.revision;
  const taskId = extractTaskIdFromMergeItem(req.id, req.branch);
  const forms: unknown[] = [];
  const facts: unknown[] = [["work/merge_item", qStr(req.id), qStr(req.branch), qStr(req.baseSha), qStr(req.headSha), req.epoch, qStr(req.outcome)]];
  let quarantined: boolean = false;
  let nextTaskStatus: string | undefined = undefined;
  if (taskId !== undefined) {
    {
      const taskRows = await queryRows(session, ["query", ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"]]);
      const taskRow = taskRows[0];
      if (taskRow !== undefined) {
        {
          const curStatus = String((taskRow.status ?? ""));
          if (req.outcome === "merged") {
            {
              nextTaskStatus = "done";
              const locks = await queryRows(session, ["query", ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"]]);
              for (const lock of locks) {
                forms.push(["retract", ["work/scope_lock", qStr(taskId), qStr(String((lock.agent ?? ""))), qStr(String((lock.prefix ?? ""))), qStr(String((lock.mode ?? "")))]]);
              }
              facts.push(["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr("done"), Number((taskRow.created ?? 0))]);
            }
          } else if (curStatus !== "done") {
            {
              const maxAtt = (req.maxAttempts ?? 3) > 0 ? (req.maxAttempts ?? 3) : 3;
              const existingLeases = await queryRows(session, ["query", ["work/lease", qStr(taskId), "?agent", "?ep", "?_exp"]]);
              let leaseAgent: string = req.agentId ?? "merge-queue";
              let leaseEpoch: number = req.epoch;
              for (const lr of existingLeases) {
                {
                  const lep = Number((lr.ep ?? 0));
                  if (lep >= leaseEpoch) {
                    {
                      leaseEpoch = lep;
                      leaseAgent = String((lr.agent ?? leaseAgent));
                    }
                  }
                }
              }
              quarantined = leaseEpoch >= maxAtt;
              nextTaskStatus = quarantined ? "quarantined" : "open";
              const locks = await queryRows(session, ["query", ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"]]);
              for (const lock of locks) {
                forms.push(["retract", ["work/scope_lock", qStr(taskId), qStr(String((lock.agent ?? ""))), qStr(String((lock.prefix ?? ""))), qStr(String((lock.mode ?? "")))]]);
              }
              facts.push(["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr(nextTaskStatus), Number((taskRow.created ?? 0))]);
              facts.push(["work/lease", qStr(taskId), qStr(leaseAgent), leaseEpoch, 0]);
              facts.push(["work/friction_event", qStr(`fr-${quarantined ? "quarantine-" : "reopen-"}${taskId}-e${leaseEpoch}`), qStr((req.agentId ?? "merge-queue")), qStr("agent"), qStr((quarantined ? "task-quarantined" : "task-reopened")), qStr((req.reason ?? "merge-rejected")), leaseEpoch]);
            }
          }
        }
      }
    }
  }
  forms.push(["fact", ...(facts)]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  return { quarantined, "revision": Number((res.revision ?? session.revision)), taskId, "taskStatus": nextTaskStatus };
};

/** Fenced task completion: marks work/task done, expires lease while preserving monotonic epoch, and retracts its work/scope_lock facts. */
export const completeWorkTask = async (session: LionRuntimeSession, req: WorkCompleteRequest): Promise<number> =>
  transitionOwnedTask(session, req, "done", true);

/** Fenced lease release: reopens work/task, expires lease while preserving monotonic epoch, and retracts work/scope_lock facts. */
export const releaseWorkLease = async (session: LionRuntimeSession, req: WorkCompleteRequest): Promise<number> =>
  transitionOwnedTask(session, req, "open", true);

/** Appends a work/friction_event fact for AFI/HFI procedure tracking. */
export const recordWorkFriction = async (session: LionRuntimeSession, event: WorkFrictionInput): Promise<number> => {
  const res = await Effect.runPromise(session.commit(["fact", ["work/friction_event", qStr(event.id), qStr(event.agentId), qStr(event.source), qStr(event.category), qStr(event.summary), event.turn]]));
  return Number((res.revision ?? session.revision));
};

/** Records a per-run work/telemetry fact for GEPA procedure evaluation. */
export const recordWorkTelemetry = async (session: LionRuntimeSession, telemetry: WorkTelemetryInput): Promise<number> => {
  const res = await Effect.runPromise(session.commit(["fact", ["work/telemetry", qStr(telemetry.runId), qStr(telemetry.agentId), qStr(telemetry.magnitude), telemetry.turns, telemetry.tokens, telemetry.costUsd, telemetry.afi, telemetry.hfi, telemetry.passed]]));
  return Number((res.revision ?? session.revision));
};

/** Records or updates a fenced work/merge_item in the Unified Project Database. */
export const enqueueMergeItem = async (session: LionRuntimeSession, item: WorkMergeItemInput): Promise<number> => {
  const res = await Effect.runPromise(session.commit(["fact", ["work/merge_item", qStr(item.id), qStr(item.branch), qStr(item.baseSha), qStr(item.headSha), item.epoch, qStr((item.status ?? "queued"))]]));
  return Number((res.revision ?? session.revision));
};

/** Records a live worker process heartbeat (agentId, taskId, epoch, pid, branch, phase, updatedAtMs) in the shared SQLite Project DB. */
export const recordWorkerHeartbeat = async (session: LionRuntimeSession, hb: WorkWorkerHeartbeatInput): Promise<number> => {
  const res = await Effect.runPromise(session.commit(["fact", ["work/worker_heartbeat", qStr(hb.agentId), qStr(hb.taskId), hb.epoch, hb.pid, qStr(hb.branch), qStr(hb.phase), (hb.updatedAtMs ?? Date.now())]]));
  return Number((res.revision ?? session.revision));
};
