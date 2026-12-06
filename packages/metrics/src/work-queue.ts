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
import { effectiveSchedulePriority, taskSchedulePriorityBucket } from "./worker-procedure-kernel.ts";
import { classifyWorkTaskLane, computeWorkTaskRank } from "./ops-kernel.ts";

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
  readonly createdAtMs?: number | undefined;
  readonly magnitude: string;
  readonly priorityBucket?: number | undefined;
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

export interface WorkMergeItemRow {
  readonly baseSha: string;
  readonly branch: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly status: string;
}

export interface WorkMergeRejectionInput {
  readonly branch: string;
  readonly conflictedFiles?: readonly string[] | undefined;
  readonly epoch: number;
  readonly itemId: string;
  readonly reason: string;
  readonly updatedAtMs?: number | undefined;
}

export interface WorkMergeRequeueInput {
  readonly baseSha: string;
  readonly branch: string;
  readonly headSha: string;
  readonly id?: string | undefined;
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
  readonly qaSurface?: string | undefined;
  readonly qaTouchedSummary?: string | undefined;
  readonly reason?: string | undefined;
  readonly requiresManualQa?: boolean | undefined;
}

export interface WorkBoardPostInput {
  readonly author: string;
  readonly body: string;
  readonly createdMs?: number;
  readonly kind: "blocker" | "handoff" | "human" | "status" | "verifier" | "watchdog";
  readonly postId: string;
  readonly taskId: string;
}

export interface WorkBoardPostRow {
  readonly author: string;
  readonly body: string;
  readonly createdMs: number;
  readonly kind: string;
  readonly postId: string;
  readonly taskId: string;
}

export interface WorkStalledTaskRow {
  readonly agentId: string;
  readonly epoch: number;
  readonly reason: string;
  readonly taskId: string;
}

export interface WorkVerificationGateInput {
  readonly cheatingFlags: number;
  readonly epoch: number;
  readonly evidenceHash: string;
  readonly integrityMode: "benchmark" | "standard" | "strict";
  readonly taskId: string;
  readonly verdict: "blocked_cheating" | "failed" | "passed";
  readonly verifiedMs?: number;
  readonly verifierId: string;
  readonly verifierModel: string;
}

export interface WorkVerificationGateRow {
  readonly cheatingFlags: number;
  readonly epoch: number;
  readonly evidenceHash: string;
  readonly integrityMode: string;
  readonly taskId: string;
  readonly verdict: string;
  readonly verifiedMs: number;
  readonly verifierId: string;
  readonly verifierModel: string;
}

export interface WorkBriefInput {
  readonly acceptanceCmd: string;
  readonly approvedBy?: string;
  readonly briefId: string;
  readonly scopeSummary: string;
  readonly status?: "approved" | "draft" | "rejected";
  readonly taskId: string;
  readonly updatedMs?: number;
}

export interface WorkBriefRow {
  readonly acceptanceCmd: string;
  readonly approvedBy: string;
  readonly briefId: string;
  readonly scopeSummary: string;
  readonly status: string;
  readonly taskId: string;
  readonly updatedMs: number;
}

export interface WorkMilestoneInput {
  readonly createdMs?: number;
  readonly epoch: number;
  readonly gitSha: string;
  readonly milestoneId: string;
  readonly openObligations: string;
  readonly summary: string;
  readonly taskId: string;
}

export interface WorkMilestoneRow {
  readonly createdMs: number;
  readonly epoch: number;
  readonly gitSha: string;
  readonly milestoneId: string;
  readonly openObligations: string;
  readonly summary: string;
  readonly taskId: string;
}

export interface WorkChildApprovalRequestInput {
  readonly argsJson: string;
  readonly callId: string;
  readonly childRunId: string;
  readonly requestId: string;
  readonly requestedMs?: number;
  readonly taskId: string;
  readonly toolName: string;
}

export interface WorkChildApprovalPendingRow {
  readonly argsJson: string;
  readonly callId: string;
  readonly childRunId: string;
  readonly requestId: string;
  readonly requestedMs: number;
  readonly taskId: string;
  readonly toolName: string;
}

export interface WorkChildApprovalDecisionRow {
  readonly decidedBy: string;
  readonly decidedMs: number;
  readonly decision: string;
  readonly note: string;
  readonly requestId: string;
}

export const DEFAULT_LEASE_TTL_MS: number = 300_000;

export const DEFAULT_FOLLOWUP_AGING_MS: number = 14_400_000;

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

/** Ranks claimable work/tasks using verified weighted fair-share scheduling (urgent repairs first, roadmap vs followup anti-starvation via computeWorkTaskRank, oldest-first within each lane, deterministic taskId tie-break). */
export const rankClaimableWorkTasks = (tasks: readonly (WorkClaimableTask & { readonly createdAtMs?: number | undefined })[], recentRoadmapDone = 0, recentFollowupDone = 0, roadmapQuota = 2, maxConsecutiveFollowups = 1): readonly WorkClaimableTask[] => {
  const ranked = tasks.map(((t) => ({ "createdAtMs": (t.createdAtMs ?? 0), "magnitude": t.magnitude, "rank": computeWorkTaskRank(classifyWorkTaskLane(t.taskId), recentRoadmapDone, roadmapQuota, recentFollowupDone, maxConsecutiveFollowups), "taskId": t.taskId, "title": t.title })));
  ranked.sort(((a, b) => {
  if (a.rank !== b.rank) {
    return a.rank - b.rank;
  }
  if (a.createdAtMs !== b.createdAtMs) {
    return a.createdAtMs - b.createdAtMs;
  }
  return a.taskId.localeCompare(b.taskId);
}));
  return ranked.map(((r) => ({ "magnitude": r.magnitude, "taskId": r.taskId, "title": r.title })));
};

/** Returns all currently claimable unblocked tasks without an active lease, ordered by combined urgent-first (reconcile/fix-* = 0), FIFO aging (effectiveSchedulePriority), and 2:1 fair-share anti-starvation (computeWorkTaskRank), breaking ties by oldest createdAtMs and taskId. */
export const queryClaimableWork = async (session: LionRuntimeSession, nowMs: number | undefined = undefined, followupAgingMs: number = DEFAULT_FOLLOWUP_AGING_MS): Promise<readonly WorkClaimableTask[]> => {
  const rows = await queryRows(session, ["query", ["work/claimable", "?id", "?title", "?mag"]]);
  if (rows.length === 0) {
    return [];
  }
  const taskRows = await queryRows(session, ["query", ["work/task", "?id", "?_t", "?_m", "?st", "?created"]]);
  const createdById = new Map() as Map<string, number>;
  const doneRows = [] as { readonly created: number; readonly id: string }[];
  let maxCreatedAt: number = 0;
  for (const tr of taskRows) {
    {
      const tid = String((tr.id ?? ""));
      const created = Number((tr.created ?? 0));
      createdById.set(tid, created);
      if (created > maxCreatedAt) {
        maxCreatedAt = created;
      }
      if (String((tr.st ?? "")) === "done") {
        doneRows.push({ created, "id": tid });
      }
    }
  }
  doneRows.sort(((a, b) => b.created !== a.created ? (b.created - a.created) : b.id.localeCompare(a.id)));
  let recentRoadmapDone: number = 0;
  let recentFollowupDone: number = 0;
  let streakLane: number = -1;
  for (const dr of doneRows) {
    {
      const ln = classifyWorkTaskLane(dr.id);
      if (ln === 0) {
        continue;
      }
      if (streakLane === -1) {
        streakLane = ln;
      }
      if (ln !== streakLane) {
        break;
      }
      if (ln === 1) {
        recentRoadmapDone += 1;
      } else {
        recentFollowupDone += 1;
      }
    }
  }
  const refNow = nowMs ?? (maxCreatedAt > 0 ? maxCreatedAt : Date.now());
  const ranked = [] as (WorkClaimableTask & { readonly _rank: number })[];
  for (const row of rows) {
    {
      const id = String((row.id ?? ""));
      const createdAtMs = createdById.get(id) ?? 0;
      const ageMs = refNow > createdAtMs ? (refNow - createdAtMs) : 0;
      const isUrgent = classifyWorkTaskLane(id) === 0;
      const isFollowup = id.startsWith("followup-");
      const baseBucket = taskSchedulePriorityBucket(isUrgent, isFollowup);
      const priorityBucket = effectiveSchedulePriority(baseBucket, ageMs, followupAgingMs);
      const fairRank = computeWorkTaskRank(priorityBucket, recentRoadmapDone, 2, recentFollowupDone, 1);
      ranked.push({ "_rank": fairRank, createdAtMs, "magnitude": String((row.mag ?? "")), priorityBucket, "taskId": id, "title": String((row.title ?? "")) });
    }
  }
  ranked.sort(((a, b) => {
  if (a._rank !== b._rank) {
    return a._rank - b._rank;
  }
  if ((a.createdAtMs ?? 0) !== (b.createdAtMs ?? 0)) {
    return (a.createdAtMs ?? 0) - (b.createdAtMs ?? 0);
  }
  return a.taskId.localeCompare(b.taskId);
}));
  return ranked.map(((r) => ({ "createdAtMs": r.createdAtMs, "magnitude": r.magnitude, "priorityBucket": r.priorityBucket, "taskId": r.taskId, "title": r.title })));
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
  if ((taskRow === undefined) || (String((taskRow.status ?? "")) === "done") || (String((taskRow.status ?? "")) === "awaiting_qa")) {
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
  if ((taskRow === undefined) || (String((taskRow.status ?? "")) === "done") || (String((taskRow.status ?? "")) === "awaiting_qa")) {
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
              const needsQa = req.requiresManualQa === true;
              nextTaskStatus = needsQa ? "awaiting_qa" : "done";
              const locks = await queryRows(session, ["query", ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"]]);
              for (const lock of locks) {
                forms.push(["retract", ["work/scope_lock", qStr(taskId), qStr(String((lock.agent ?? ""))), qStr(String((lock.prefix ?? ""))), qStr(String((lock.mode ?? "")))]]);
              }
              facts.push(["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr(nextTaskStatus), Number((taskRow.created ?? 0))]);
              if (!(session.database.relations.has("work/qa_gate"))) {
                forms.push(["relation", "work/qa_gate", ["task_id", "epoch", "commit_sha", "surface", "touched_summary", "mode", "landed_ms"], { "certified": true, "key": ["task_id", "epoch"] }]);
              }
              facts.push(["work/qa_gate", qStr(taskId), req.epoch, qStr(req.headSha), qStr((req.qaSurface ?? "internal")), qStr(((req.qaTouchedSummary ?? "")).slice(0, 400)), qStr((needsQa ? "manual_qa" : "auto_done")), Date.now()]);
            }
          } else if ((curStatus !== "done") && (curStatus !== "awaiting_qa")) {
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

/** Commits a single work/* fact expression and returns the updated database revision. */
const commitFactRev = async (session: LionRuntimeSession, fact: readonly unknown[]): Promise<number> => {
  const res = await Effect.runPromise(session.commit(["fact", fact]));
  return Number((res.revision ?? session.revision));
};

/** Appends a work/friction_event fact for AFI/HFI procedure tracking. */
export const recordWorkFriction = async (session: LionRuntimeSession, event: WorkFrictionInput): Promise<number> =>
  commitFactRev(session, ["work/friction_event", qStr(event.id), qStr(event.agentId), qStr(event.source), qStr(event.category), qStr(event.summary), event.turn]);

/** Records a per-run work/telemetry fact for GEPA procedure evaluation. */
export const recordWorkTelemetry = async (session: LionRuntimeSession, telemetry: WorkTelemetryInput): Promise<number> =>
  commitFactRev(session, ["work/telemetry", qStr(telemetry.runId), qStr(telemetry.agentId), qStr(telemetry.magnitude), telemetry.turns, telemetry.tokens, telemetry.costUsd, telemetry.afi, telemetry.hfi, telemetry.passed]);

const MERGE_STATUS_RANK_TABLE: Readonly<Record<string, number>> = {
  "merged": 2,
  "queued": 4,
  "rejected": 1,
  "testing": 3,
};

/** Deterministic priority rank for merge-item status deduplication (queued > testing > merged > rejected > bisected). */
const mergeStatusRank = (status: string): number =>
  MERGE_STATUS_RANK_TABLE[status] ?? 0;

/** Deduplicates work/merge_item rows by branch, keeping at most one canonical row per branch (preferring highest epoch, then queued > testing > merged > rejected > bisected). */
export const dedupeMergeItemsByBranch = (items: readonly WorkMergeItemRow[]): readonly WorkMergeItemRow[] => {
  const byBranch = new Map<string, WorkMergeItemRow>();
  for (const it of items) {
    {
      const key = it.branch.length > 0 ? it.branch : it.id;
      const prev = byBranch.get(key);
      if ((prev === undefined) || (it.epoch > prev.epoch) || ((it.epoch === prev.epoch) && (mergeStatusRank(it.status) >= mergeStatusRank(prev.status)))) {
        byBranch.set(key, it);
      }
    }
  }
  return (Array.from(byBranch.values())).sort(((a: WorkMergeItemRow, b: WorkMergeItemRow) => a.branch.localeCompare(b.branch)));
};

/** Records or updates a fenced work/merge_item in the Unified Project Database, atomically retracting superseded duplicate rows for the same branch and clearing stale work/merge_rejection diagnostics when queued or merged. */
export const enqueueMergeItem = async (session: LionRuntimeSession, item: WorkMergeItemInput): Promise<number> => {
  const nextStatus = item.status ?? "queued";
  const existing = await queryRows(session, ["query", ["work/merge_item", "?id", qStr(item.branch), "?base_sha", "?head_sha", "?epoch", "?status"]]);
  const forms = [] as unknown[];
  for (const row of existing) {
    {
      const rid = String((row["id"] ?? ""));
      if ((rid.length > 0) && (rid !== item.id)) {
        forms.push(["retract", ["work/merge_item", qStr(rid), qStr(item.branch), qStr(String((row["base_sha"] ?? ""))), qStr(String((row["head_sha"] ?? ""))), Number((row["epoch"] ?? 1)), qStr(String((row["status"] ?? "queued")))]]);
      }
    }
  }
  if (((nextStatus === "queued") || (nextStatus === "merged")) && session.database.relations.has("work/merge_rejection")) {
    {
      const rejs = await queryRows(session, ["query", ["work/merge_rejection", qStr(item.branch), "?iid", "?ep", "?rsn", "?cf", "?ts"]]);
      for (const rj of rejs) {
        forms.push(["retract", ["work/merge_rejection", qStr(item.branch), qStr(String((rj["iid"] ?? ""))), Number((rj["ep"] ?? 1)), qStr(String((rj["rsn"] ?? ""))), qStr(String((rj["cf"] ?? ""))), Number((rj["ts"] ?? 0))]]);
      }
    }
  }
  forms.push(["fact", ["work/merge_item", qStr(item.id), qStr(item.branch), qStr(item.baseSha), qStr(item.headSha), item.epoch, qStr(nextStatus)]]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  return Number((res.revision ?? session.revision));
};

/** Persists structured merge-queue rejection diagnostics (reason and conflicted file list) keyed by branch in work/merge_rejection. */
export const recordMergeRejection = async (session: LionRuntimeSession, rej: WorkMergeRejectionInput): Promise<number> => {
  const forms = [] as unknown[];
  if (!(session.database.relations.has("work/merge_rejection"))) {
    forms.push(["relation", "work/merge_rejection", ["branch", "item_id", "epoch", "reason", "conflicted_files", "updated_at"], { "certified": true, "key": ["branch"] }]);
  }
  const cfList = ((rej.conflictedFiles ?? [])).join(", ");
  forms.push(["fact", ["work/merge_rejection", qStr(rej.branch), qStr(rej.itemId), rej.epoch, qStr(rej.reason.slice(0, 500)), qStr(cfList.slice(0, 500)), (rej.updatedAtMs ?? Date.now())]]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  return Number((res.revision ?? session.revision));
};

/** Atomically retracts work/merge_item row(s) matching an item ID or branch and clears any associated work/merge_rejection diagnostic. */
export const dismissMergeItem = async (session: LionRuntimeSession, idOrBranch: string): Promise<{ readonly dismissed: number; readonly revision: number }> => {
  const allItems = await queryRows(session, ["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", "?status"]]);
  const forms = [] as unknown[];
  const branchesToClear = new Set<string>();
  let dismissed: number = 0;
  for (const row of allItems) {
    {
      const rid = String((row["id"] ?? ""));
      const rbr = String((row["branch"] ?? ""));
      if ((rid === idOrBranch) || (rbr === idOrBranch)) {
        {
          forms.push(["retract", ["work/merge_item", qStr(rid), qStr(rbr), qStr(String((row["base_sha"] ?? ""))), qStr(String((row["head_sha"] ?? ""))), Number((row["epoch"] ?? 1)), qStr(String((row["status"] ?? "queued")))]]);
          if (rbr.length > 0) {
            branchesToClear.add(rbr);
          }
          dismissed += 1;
        }
      }
    }
  }
  branchesToClear.add(idOrBranch);
  if (session.database.relations.has("work/merge_rejection")) {
    for (const br of branchesToClear) {
      {
        const rejs = await queryRows(session, ["query", ["work/merge_rejection", qStr(br), "?iid", "?ep", "?rsn", "?cf", "?ts"]]);
        for (const rj of rejs) {
          forms.push(["retract", ["work/merge_rejection", qStr(br), qStr(String((rj["iid"] ?? ""))), Number((rj["ep"] ?? 1)), qStr(String((rj["rsn"] ?? ""))), qStr(String((rj["cf"] ?? ""))), Number((rj["ts"] ?? 0))]]);
        }
      }
    }
  }
  if (forms.length === 0) {
    return { "dismissed": 0, "revision": session.revision };
  }
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  return { dismissed, "revision": Number((res.revision ?? session.revision)) };
};

/** Atomically requeues a branch into work/merge_item at a strictly bumped epoch, deduplicating superseded rows and clearing stale work/merge_rejection diagnostics. */
export const requeueMergeItem = async (session: LionRuntimeSession, req: WorkMergeRequeueInput): Promise<{ readonly epoch: number; readonly id: string; readonly revision: number }> => {
  const existing = await queryRows(session, ["query", ["work/merge_item", "?id", qStr(req.branch), "?_b", "?_h", "?epoch", "?_s"]]);
  let maxEp: number = 0;
  let canonicalId: string = req.id ?? "";
  for (const row of existing) {
    {
      const ep = Number((row["epoch"] ?? 0));
      if (ep > maxEp) {
        maxEp = ep;
      }
      if (canonicalId.length === 0) {
        canonicalId = String((row["id"] ?? ""));
      }
    }
  }
  const nextEp = nextLeaseEpoch(maxEp);
  const finalId = canonicalId.length > 0 ? canonicalId : `mq-${req.branch.replace(/[^a-zA-Z0-9._-]+/g, "-")}`;
  const rev = await enqueueMergeItem(session, { "baseSha": req.baseSha, "branch": req.branch, "epoch": nextEp, "headSha": req.headSha, "id": finalId, "status": "queued" });
  return { "epoch": nextEp, "id": finalId, "revision": rev };
};

/** Atomically retracts work/merge_rejection rows whose branch has no active rejected work/merge_item row so stale diagnostics never linger after merges, reconciles, or dismissals. */
export const pruneOrphanMergeRejections = async (session: LionRuntimeSession): Promise<{ readonly pruned: readonly string[]; readonly revision: number }> => {
  if (!(session.database.relations.has("work/merge_rejection"))) {
    return { "pruned": [], "revision": session.revision };
  }
  const rejs = await queryRows(session, ["query", ["work/merge_rejection", "?branch", "?iid", "?ep", "?rsn", "?cf", "?ts"]]);
  if (rejs.length === 0) {
    return { "pruned": [], "revision": session.revision };
  }
  const items = await queryRows(session, ["query", ["work/merge_item", "?_id", "?branch", "?_b", "?_h", "?_e", "?status"]]);
  const rejectedBranches = new Set<string>();
  for (const it of items) {
    if (String((it["status"] ?? "")) === "rejected") {
      rejectedBranches.add(String((it["branch"] ?? "")));
    }
  }
  const forms = [] as unknown[];
  const pruned = [] as string[];
  for (const rj of rejs) {
    {
      const br = String((rj["branch"] ?? ""));
      if (!(rejectedBranches.has(br))) {
        {
          forms.push(["retract", ["work/merge_rejection", qStr(br), qStr(String((rj["iid"] ?? ""))), Number((rj["ep"] ?? 1)), qStr(String((rj["rsn"] ?? ""))), qStr(String((rj["cf"] ?? ""))), Number((rj["ts"] ?? 0))]]);
          pruned.push(br);
        }
      }
    }
  }
  if (forms.length === 0) {
    return { "pruned": [], "revision": session.revision };
  }
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)]));
  return { pruned, "revision": Number((res.revision ?? session.revision)) };
};

/** Records a live worker process heartbeat (agentId, taskId, epoch, pid, branch, phase, updatedAtMs) in the shared SQLite Project DB. */
export const recordWorkerHeartbeat = async (session: LionRuntimeSession, hb: WorkWorkerHeartbeatInput): Promise<number> =>
  commitFactRev(session, ["work/worker_heartbeat", qStr(hb.agentId), qStr(hb.taskId), hb.epoch, hb.pid, qStr(hb.branch), qStr(hb.phase), (hb.updatedAtMs ?? Date.now())]);

/** Appends a typed coordination post to the CALM work/board_post feed (enforced <= 64 posts per task by kernel invariant). */
export const postBoardMessage = async (session: LionRuntimeSession, post: WorkBoardPostInput): Promise<number> =>
  commitFactRev(session, ["work/board_post", qStr(post.postId), qStr(post.taskId), qStr(post.author), qStr(post.kind), qStr(post.body), (post.createdMs ?? Date.now())]);

/** Queries append-only work/board_post facts ordered newest-first, optionally filtered by taskId. */
export const queryBoardPosts = async (session: LionRuntimeSession, taskId?: string): Promise<readonly WorkBoardPostRow[]> => {
  const atom = taskId === undefined ? ["work/board_post", "?post_id", "?task_id", "?author", "?kind", "?body", "?created_ms"] : ["work/board_post", "?post_id", qStr(taskId), "?author", "?kind", "?body", "?created_ms"];
  const rows = await queryRows(session, ["query", atom]);
  return (rows.map(((r) => ({ "author": String((r.author ?? "")), "body": String((r.body ?? "")), "createdMs": Number((r.created_ms ?? 0)), "kind": String((r.kind ?? "status")), "postId": String((r.post_id ?? "")), "taskId": (taskId === undefined ? String((r.task_id ?? "")) : taskId) })))).sort(((a, b) => b.createdMs - a.createdMs));
};

/** Advances work/clock and queries the zero-token deterministic Datalog work/stalled_task watchdog. */
export const queryStalledTasks = async (session: LionRuntimeSession, nowMs?: number): Promise<readonly WorkStalledTaskRow[]> => {
  if (nowMs !== undefined) {
    await Effect.runPromise(session.commit(["fact", ["work/clock", qStr("now"), nowMs]]));
  }
  const rows = await queryRows(session, ["query", ["work/stalled_task", "?task_id", "?agent_id", "?epoch", "?reason"]]);
  return rows.map(((r) => ({ "agentId": String((r.agent_id ?? "")), "epoch": Number((r.epoch ?? 0)), "reason": String((r.reason ?? "")), "taskId": String((r.task_id ?? "")) })));
};

/** Records an independent post-implementation work/verification_gate fact (distinct verifier, evidence hash, cheating flags, integrity mode). */
export const recordVerificationGate = async (session: LionRuntimeSession, gate: WorkVerificationGateInput): Promise<number> =>
  commitFactRev(session, ["work/verification_gate", qStr(gate.taskId), gate.epoch, qStr(gate.verifierId), qStr(gate.verifierModel), qStr(gate.verdict), qStr(gate.evidenceHash), gate.cheatingFlags, qStr(gate.integrityMode), (gate.verifiedMs ?? Date.now())]);

/** Queries recorded work/verification_gate facts ordered newest-first, optionally filtered by taskId. */
export const queryVerificationGates = async (session: LionRuntimeSession, taskId?: string): Promise<readonly WorkVerificationGateRow[]> => {
  const atom = taskId === undefined ? ["work/verification_gate", "?task_id", "?epoch", "?verifier_id", "?verifier_model", "?verdict", "?evidence_hash", "?cheating_flags", "?integrity_mode", "?verified_ms"] : ["work/verification_gate", qStr(taskId), "?epoch", "?verifier_id", "?verifier_model", "?verdict", "?evidence_hash", "?cheating_flags", "?integrity_mode", "?verified_ms"];
  const rows = await queryRows(session, ["query", atom]);
  return (rows.map(((r) => ({ "cheatingFlags": Number((r.cheating_flags ?? 0)), "epoch": Number((r.epoch ?? 0)), "evidenceHash": String((r.evidence_hash ?? "")), "integrityMode": String((r.integrity_mode ?? "standard")), "taskId": (taskId === undefined ? String((r.task_id ?? "")) : taskId), "verdict": String((r.verdict ?? "failed")), "verifiedMs": Number((r.verified_ms ?? 0)), "verifierId": String((r.verifier_id ?? "")), "verifierModel": String((r.verifier_model ?? "")) })))).sort(((a, b) => b.verifiedMs - a.verifiedMs));
};

/** Records or updates a HITL work/brief scoping artifact with objective acceptance command. */
export const recordWorkBrief = async (session: LionRuntimeSession, brief: WorkBriefInput): Promise<number> =>
  commitFactRev(session, ["work/brief", qStr(brief.briefId), qStr(brief.taskId), qStr(brief.scopeSummary), qStr(brief.acceptanceCmd), qStr((brief.status ?? "draft")), qStr((brief.approvedBy ?? "")), (brief.updatedMs ?? Date.now())]);

/** One-click HITL approval (or rejection) of an existing work/brief scoping artifact. */
export const approveWorkBrief = async (session: LionRuntimeSession, briefId: string, approvedBy: string, decision: "approved" | "rejected" = "approved"): Promise<number> => {
  const rows = await queryRows(session, ["query", ["work/brief", qStr(briefId), "?task_id", "?scope", "?cmd", "?_st", "?_by", "?_ts"]]);
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`Unknown work/brief: ${briefId}`);
  }
  return await recordWorkBrief(session, { "acceptanceCmd": String((row.cmd ?? "")), approvedBy, briefId, "scopeSummary": String((row.scope ?? "")), "status": decision, "taskId": String((row.task_id ?? "")) });
};

/** Queries HITL work/brief records ordered newest-first, optionally filtered by taskId. */
export const queryWorkBriefs = async (session: LionRuntimeSession, taskId?: string): Promise<readonly WorkBriefRow[]> => {
  const atom = taskId === undefined ? ["work/brief", "?brief_id", "?task_id", "?scope", "?cmd", "?status", "?approved_by", "?updated_ms"] : ["work/brief", "?brief_id", qStr(taskId), "?scope", "?cmd", "?status", "?approved_by", "?updated_ms"];
  const rows = await queryRows(session, ["query", atom]);
  return (rows.map(((r) => ({ "acceptanceCmd": String((r.cmd ?? "")), "approvedBy": String((r.approved_by ?? "")), "briefId": String((r.brief_id ?? "")), "scopeSummary": String((r.scope ?? "")), "status": String((r.status ?? "draft")), "taskId": (taskId === undefined ? String((r.task_id ?? "")) : taskId), "updatedMs": Number((r.updated_ms ?? 0)) })))).sort(((a, b) => b.updatedMs - a.updatedMs));
};

/** Records a structured clean-context work/milestone handoff anchored to exact git SHA and open obligations. */
export const recordWorkMilestone = async (session: LionRuntimeSession, milestone: WorkMilestoneInput): Promise<number> =>
  commitFactRev(session, ["work/milestone", qStr(milestone.milestoneId), qStr(milestone.taskId), milestone.epoch, qStr(milestone.gitSha), qStr(milestone.summary), qStr(milestone.openObligations), (milestone.createdMs ?? Date.now())]);

/** Queries structured work/milestone handoff facts ordered newest-first, optionally filtered by taskId. */
export const queryWorkMilestones = async (session: LionRuntimeSession, taskId?: string): Promise<readonly WorkMilestoneRow[]> => {
  const atom = taskId === undefined ? ["work/milestone", "?milestone_id", "?task_id", "?epoch", "?git_sha", "?summary", "?open_obligations", "?created_ms"] : ["work/milestone", "?milestone_id", qStr(taskId), "?epoch", "?git_sha", "?summary", "?open_obligations", "?created_ms"];
  const rows = await queryRows(session, ["query", atom]);
  return (rows.map(((r) => ({ "createdMs": Number((r.created_ms ?? 0)), "epoch": Number((r.epoch ?? 0)), "gitSha": String((r.git_sha ?? "")), "milestoneId": String((r.milestone_id ?? "")), "openObligations": String((r.open_obligations ?? "")), "summary": String((r.summary ?? "")), "taskId": (taskId === undefined ? String((r.task_id ?? "")) : taskId) })))).sort(((a, b) => b.createdMs - a.createdMs));
};

/** Builds a bounded, zero-prose-drift successor context block seeded strictly from work/brief and latest work/milestone facts. */
export const buildMilestoneHandoffContext = (brief: WorkBriefRow | undefined, milestone: WorkMilestoneRow | undefined): string => {
  const lines = [] as string[];
  if (brief !== undefined) {
    lines.push(`[work/brief ${brief.briefId} status=${brief.status}] scope=${brief.scopeSummary} | acceptance=${brief.acceptanceCmd}`);
  }
  if (milestone !== undefined) {
    lines.push(`[work/milestone ${milestone.milestoneId} e${milestone.epoch} sha=${milestone.gitSha.slice(0, 12)}] ${milestone.summary} | open=${milestone.openObligations.length > 0 ? milestone.openObligations : "none"}`);
  }
  return lines.join("\n");
};

/** Records a bubbled child subagent approval request in work/child_approval_request for non-delegable human operator decision. */
export const recordChildApprovalRequest = async (session: LionRuntimeSession, req: WorkChildApprovalRequestInput): Promise<number> =>
  commitFactRev(session, ["work/child_approval_request", qStr(req.requestId), qStr(req.taskId), qStr(req.childRunId), qStr(req.callId), qStr(req.toolName), qStr(req.argsJson), (req.requestedMs ?? Date.now())]);

/** Records a non-delegable human operator approval or denial decision for a bubbled child approval request (rejects self-approval and unknown requests). */
export const decideWorkChildApproval = async (session: LionRuntimeSession, requestId: string, decision: "approve" | "deny", decidedBy: string, note = ""): Promise<number> => {
  const reqId = requestId.trim();
  const actor = decidedBy.trim();
  if (reqId.length === 0) {
    throw new Error("Missing requestId for child approval decision.");
  }
  if (actor.length === 0) {
    throw new Error("Missing decidedBy for child approval decision.");
  }
  const rows = await queryRows(session, ["query", ["work/child_approval_request", qStr(reqId), "?_tid", "?child_run_id", "?_cid", "?_tool", "?_args", "?_ts"]]);
  const row = rows[0];
  if (row === undefined) {
    throw new Error(`Unknown work/child_approval_request: ${reqId}`);
  }
  const childRunId = String((row.child_run_id ?? ""));
  if (actor === childRunId) {
    throw new Error(`Self-approval forbidden: child ${childRunId} cannot decide its own approval request.`);
  }
  const ts = Date.now();
  const res = await Effect.runPromise(session.commit(["fact", ["work/child_approval_decision", qStr(reqId), qStr(decision), qStr(actor), qStr(note), ts]]));
  return Number((res.revision ?? session.revision));
};

/** Queries derived work/child_approval_pending rows ordered newest-first, optionally filtered by taskId. */
export const queryPendingChildApprovals = async (session: LionRuntimeSession, taskId?: string): Promise<readonly WorkChildApprovalPendingRow[]> => {
  const atom = taskId === undefined ? ["work/child_approval_pending", "?request_id", "?task_id", "?child_run_id", "?call_id", "?tool_name", "?args_json", "?requested_ms"] : ["work/child_approval_pending", "?request_id", qStr(taskId), "?child_run_id", "?call_id", "?tool_name", "?args_json", "?requested_ms"];
  const rows = await queryRows(session, ["query", atom]);
  return (rows.map(((r) => ({ "argsJson": String((r.args_json ?? "{}")), "callId": String((r.call_id ?? "")), "childRunId": String((r.child_run_id ?? "")), "requestId": String((r.request_id ?? "")), "requestedMs": Number((r.requested_ms ?? 0)), "taskId": (taskId === undefined ? String((r.task_id ?? "")) : taskId), "toolName": String((r.tool_name ?? "")) })))).sort(((a, b) => b.requestedMs - a.requestedMs));
};

/** Queries recorded work/child_approval_decision facts ordered newest-first. */
export const queryChildApprovalDecisions = async (session: LionRuntimeSession): Promise<readonly WorkChildApprovalDecisionRow[]> => {
  const rows = await queryRows(session, ["query", ["work/child_approval_decision", "?request_id", "?decision", "?decided_by", "?note", "?decided_ms"]]);
  return (rows.map(((r) => ({ "decidedBy": String((r.decided_by ?? "")), "decidedMs": Number((r.decided_ms ?? 0)), "decision": String((r.decision ?? "")), "note": String((r.note ?? "")), "requestId": String((r.request_id ?? "")) })))).sort(((a, b) => b.decidedMs - a.decidedMs));
};
