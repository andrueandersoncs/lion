// Generated from specs/metrics/work-queue.lion.json by `bun run extract`. Do not edit by hand.
/**
 * CALM-partitioned fenced multi-agent work queue helpers and formally verified lease/scope primitives.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] nextLeaseEpoch is always >= 1 and strictly greater than non-negative currentEpoch (proved: true, proof/valid?: true)
 * - [prove] computeLeaseExpiry is always strictly greater than nowMs for every integer TTL (proved: true, proof/valid?: true)
 * - [prove] isLeaseExpired holds iff expiresAtMs <= nowMs (proved: true, proof/valid?: true)
 * - [prove] compareClaimableTasksFifo strictly orders older createdAt before newer createdAt regardless of lexical taskId (proved: true, proof/valid?: true)
 * - [prove] compareClaimableTasksFifo tie-breaks identical timestamps deterministically by taskId and returns 0 when identical (proved: true, proof/valid?: true)
 * - [prove] shouldYieldExpediteLane always yields once consecutiveExpedited >= maxConsecutiveExpedited with a normal task waiting, and never yields when 0 <= consecutiveExpedited < maxConsecutiveExpedited (proved: true, proof/valid?: true)
 * - [prove] nextExpediteStreak resets to 0 on normal FIFO claims and strictly increments non-negative streaks on expedited claims (proved: true, proof/valid?: true)
 * - [prove] compareClaimableTasksWithExpedite advances expedited ahead of normal until yieldExpedite holds, yields to normal FIFO on bound, and delegates same-tier normal tasks strictly to compareClaimableTasksFifo (proved: true, proof/valid?: true)
 * - [prove] isProgressSignalFresh holds iff stallThresholdMs > 0, signalMs > 0, and (nowMs - signalMs) < stallThresholdMs (proved: true, proof/valid?: true)
 * - [prove] resolveWorkerHeartbeatTimestampMs anchors to positive lastProgressMs during agent phase and uses hbNow outside agent phase (proved: true, proof/valid?: true)
 * - [prove] classifyClaimedTaskStall prevents false-positive stalls during fresh active heartbeats while flagging expired leases and genuinely silent tasks (proved: true, proof/valid?: true)
 * - [prove] shouldEmitWorkerProgressPost enforces strict post cap, requires advancing lastStepMs > lastPostMs, and honors minIntervalMs (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { computeRoundRobinRotatedTimestamp } from "./infinite-retry-kernel.ts";
import { commitFactRev, qStr, queryExpediteState, queryRows } from "./work-queue-hitl.ts";
import { buildMissingRelationDeclForm, validateTaskProvenance, type WorkTaskProvenanceInput } from "./work-provenance.ts";
import { mirrorSessionLeaseUpsert, mirrorSessionMergeDelete, mirrorSessionMergeEnqueue, mirrorSessionMergeSettle, mirrorSessionTaskStatus, mirrorSessionTaskUpsert } from "./work-queue-sqlite.ts";

export { approveWorkBrief, buildMilestoneHandoffContext, decideWorkChildApproval, expediteWorkTask, postBoardMessage, queryBoardPosts, queryChildApprovalDecisions, queryExpediteState, queryPendingChildApprovals, queryRows, queryStalledTasks, queryVerificationGates, queryWorkBriefs, queryWorkMilestones, recordChildApprovalRequest, recordVerificationGate, recordWorkBrief, recordWorkMilestone, unexpediteWorkTask, type WorkBoardPostInput, type WorkBoardPostRow, type WorkBriefInput, type WorkBriefRow, type WorkChildApprovalDecisionRow, type WorkChildApprovalPendingRow, type WorkChildApprovalRequestInput, type WorkExpediteEntry, type WorkExpediteState, type WorkMilestoneInput, type WorkMilestoneRow, type WorkStalledTaskRow, type WorkVerificationGateInput, type WorkVerificationGateRow } from "./work-queue-hitl.ts";
export { DEFAULT_AUTONOMY_GOALS, DEFAULT_NORTH_STAR_GOAL_ID, ensureDefaultAutonomyGoals, inferDefaultTaskProvenance, isValidTaskOriginKindValue, normalizeTaskOriginKind, queryTaskProvenance, queryWorkFeatureWiring, queryWorkGoalFeedback, queryWorkGoals, queryWorkMetricSamples, queryWorkQaArtifacts, recordWorkFeatureWiring, recordWorkGoalFeedback, recordWorkMetricSample, recordWorkQaArtifact, upsertWorkGoal, VALID_TASK_ORIGIN_KINDS, validateTaskProvenance, type WorkFeatureWiringInput, type WorkFeatureWiringRow, type WorkGoalDirection, type WorkGoalFeedbackAction, type WorkGoalFeedbackInput, type WorkGoalFeedbackRow, type WorkGoalInput, type WorkGoalRow, type WorkGoalStatus, type WorkMetricSampleInput, type WorkMetricSampleRow, type WorkQaArtifactInput, type WorkQaArtifactKind, type WorkQaArtifactRow, type WorkTaskOriginKind, type WorkTaskProvenanceInput, type WorkTaskProvenanceRow } from "./work-provenance.ts";

export interface WorkScopeLockInput {
  readonly mode: "read" | "write";
  readonly pathPrefix: string;
}

export interface WorkTaskInput {
  readonly blockedBy?: readonly string[];
  readonly createdAtMs?: number;
  readonly expedited?: boolean | undefined;
  readonly id: string;
  readonly magnitude: "XS" | "S" | "M" | "L" | "P-N";
  readonly provenance?: WorkTaskProvenanceInput | undefined;
  readonly title: string;
}

export interface WorkClaimableTask {
  readonly createdAt: number;
  readonly expedited?: boolean | undefined;
  readonly expeditedAt?: number | undefined;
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

export interface WorkMergeSettleRequest {
  readonly agentId?: string | undefined;
  readonly baseSha: string;
  readonly branch: string;
  readonly epoch: number;
  readonly headSha: string;
  readonly id: string;
  readonly outcome: "merged" | "rejected";
  readonly qaSurface?: string | undefined;
  readonly qaTouchedSummary?: string | undefined;
  readonly reason?: string | undefined;
  readonly requiresManualQa?: boolean | undefined;
}

export const DEFAULT_LEASE_TTL_MS: number = 300_000;

export const DEFAULT_MAX_CONSECUTIVE_EXPEDITED: number = 3;

export const DEFAULT_STALL_THRESHOLD_MS: number = 900_000;

export const DEFAULT_WORKER_PROGRESS_POST_INTERVAL_MS: number = 300_000;

export const MAX_WORKER_PROGRESS_POSTS_PER_EPOCH: number = 16;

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

/** Enqueues an open work/task and optional work/blocks dependency edges (validated against graph/cycles). */
export const enqueueWorkTask = async (session: LionRuntimeSession, task: WorkTaskInput): Promise<number> => {
  const atoms: unknown[] = [["work/task", qStr(task.id), qStr(task.title), qStr(task.magnitude), qStr("open"), (task.createdAtMs ?? Date.now())]];
  for (const blocker of task.blockedBy ?? []) {
    atoms.push(["work/blocks", qStr(blocker), qStr(task.id)]);
  }
  const forms: unknown[] = [];
  const prov = validateTaskProvenance(task.id, task.title, task.provenance);
  const provDecl = buildMissingRelationDeclForm(session, "work/task_provenance");
  if (provDecl !== undefined) {
    forms.push(provDecl);
  }
  atoms.push(["work/task_provenance", qStr(prov.taskId), qStr(prov.originKind), qStr(prov.originRef), qStr(prov.enqueuedBy), qStr(prov.rationale), qStr(prov.goalId), prov.recordedMs]);
  if (task.expedited === true) {
    if (!(session.database.relations.has("work/task_expedite"))) {
      forms.push(["relation", "work/task_expedite", ["task_id", "active", "reason", "updated_at"], { "certified": true, "key": ["task_id"] }]);
    }
    atoms.push(["work/task_expedite", qStr(task.id), 1, qStr("enqueue"), (task.createdAtMs ?? Date.now())]);
  }
  forms.push(["fact", ...(atoms)]);
  const res = await Effect.runPromise(session.commit((forms.length === 1 ? forms[0] : ["begin", ...(forms)])));
  mirrorSessionTaskUpsert(session, { "blockedBy": (task.blockedBy ?? []), "createdAtMs": (task.createdAtMs ?? Date.now()), "id": task.id, "magnitude": task.magnitude, "status": "open", "title": task.title });
  return Number((res.revision ?? session.revision));
};

/** Advances the conductor work/clock anchor so expired leases automatically become claimable. */
export const advanceWorkClock = async (session: LionRuntimeSession, nowMs: number): Promise<number> => {
  const res = await Effect.runPromise(session.commit(["fact", ["work/clock", qStr("now"), nowMs]]));
  return Number((res.revision ?? session.revision));
};

/** Returns all currently claimable unblocked tasks without an active lease, ordered strictly oldest-first FIFO (createdAt ASC, taskId ASC tie-break). */
export const queryClaimableWork = async (session: LionRuntimeSession): Promise<readonly WorkClaimableTask[]> => {
  const rows = await queryRows(session, ["query", ["and", ["work/claimable", "?id", "?title", "?mag"], ["work/task", "?id", "?_t", "?_m", "?_s", "?created"]]]);
  const expState = await queryExpediteState(session);
  const out: WorkClaimableTask[] = [];
  let hasNormal: boolean = false;
  for (const row of rows) {
    {
      const tid = String((row.id ?? ""));
      const expEntry = expState.expeditedByTask.get(tid);
      const isExp = expEntry !== undefined;
      if (!(isExp)) {
        hasNormal = true;
      }
      out.push({ "createdAt": Number((row.created ?? 0)), "expedited": isExp, "expeditedAt": (expEntry !== undefined ? expEntry.updatedAt : undefined), "magnitude": String((row.mag ?? "")), "taskId": tid, "title": String((row.title ?? "")) });
    }
  }
  const yieldExpedite = shouldYieldExpediteLane(expState.consecutiveExpedited, DEFAULT_MAX_CONSECUTIVE_EXPEDITED, hasNormal);
  out.sort(((a, b) => compareClaimableTasksWithExpedite((a.expedited === true), (a.expeditedAt ?? 0), a.createdAt, a.taskId, (b.expedited === true), (b.expeditedAt ?? 0), b.createdAt, b.taskId, yieldExpedite)));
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
  const expState = await queryExpediteState(session);
  if ((expState.expeditedByTask.size > 0) || (expState.consecutiveExpedited > 0)) {
    if (!(session.database.relations.has("work/expedite_streak"))) {
      forms.push(["relation", "work/expedite_streak", ["slot", "consecutive", "updated_at"], { "certified": true, "key": ["slot"] }]);
    }
    facts.push(["work/expedite_streak", qStr("global"), nextExpediteStreak(expState.consecutiveExpedited, expState.expeditedByTask.has(req.taskId)), req.nowMs]);
  }
  forms.push(["fact", ...(facts)]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  mirrorSessionLeaseUpsert(session, { "agentId": req.agentId, epoch, expiresAtMs, "nowMs": req.nowMs, "scopeLocks": (req.scopeLocks ?? []), "taskId": req.taskId });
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
  mirrorSessionLeaseUpsert(session, { "agentId": req.agentId, "epoch": req.epoch, expiresAtMs, "nowMs": req.nowMs, "taskId": req.taskId });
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
  mirrorSessionTaskStatus(session, req.taskId, nextStatus);
  return Number((res.revision ?? session.revision));
};

/** Derives the owning work/task ID from a merge-queue item ID (`mq-<taskId>-e<epoch>` or `mq-auto-<taskId>-e<epoch>`) or branch (`worker/<taskId>-e<epoch>`). */
export const extractTaskIdFromMergeItem = (itemId: string, branch: string): string | undefined => {
  let raw: string = "";
  if (itemId.startsWith("mq-auto-")) {
    raw = itemId.slice(8);
  } else if (itemId.startsWith("mq-")) {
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
    {
      if ((taskRow === undefined) || (String((taskRow.status ?? "")) === "done")) {
        mirrorSessionTaskStatus(session, taskId, "done");
      }
      return baseRev;
    }
  }
  const locks = await queryRows(session, ["query", ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"]]);
  const forms: unknown[] = [];
  for (const lock of locks) {
    forms.push(["retract", ["work/scope_lock", qStr(taskId), qStr(String((lock.agent ?? ""))), qStr(String((lock.prefix ?? ""))), qStr(String((lock.mode ?? "")))]]);
  }
  forms.push(["fact", ["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr("done"), Number((taskRow.created ?? 0))]]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  mirrorSessionTaskStatus(session, taskId, "done");
  return Number((res.revision ?? session.revision));
};

/** Queries open work/task timestamps and returns a strictly greater FIFO tail timestamp via computeRoundRobinRotatedTimestamp for starvation-free round-robin rotation. */
const computeNextOpenTailTimestamp = async (session: LionRuntimeSession, originalCreatedAt: number): Promise<number> => {
  const openRows = await queryRows(session, ["query", ["work/task", "?_id", "?_t", "?_m", qStr("open"), "?created"]]);
  let newestOpen: number = 0;
  for (const orow of openRows) {
    newestOpen = Math.max(newestOpen, Number((orow.created ?? 0)));
  }
  return computeRoundRobinRotatedTimestamp(originalCreatedAt, newestOpen, Date.now());
};

/** Queries existing work/lease holder (preserving Kleppmann epoch fence), active work/scope_lock retract forms, and rotated FIFO tail timestamp for continuous retry reopening. */
const resolveTaskLeaseAndTail = async (session: LionRuntimeSession, taskId: string, originalCreatedAt: number, defaultAgent: string, defaultEpoch: number): Promise<{ readonly leaseAgent: string; readonly leaseEpoch: number; readonly retractForms: readonly unknown[]; readonly rotatedCreatedAt: number }> => {
  const rotatedCreatedAt = await computeNextOpenTailTimestamp(session, originalCreatedAt);
  const existingLeases = await queryRows(session, ["query", ["work/lease", qStr(taskId), "?agent", "?ep", "?_exp"]]);
  let leaseAgent: string = defaultAgent;
  let leaseEpoch: number = defaultEpoch;
  for (const lr of existingLeases) {
    {
      const lep = Number((lr.ep ?? 0));
      if (lep >= leaseEpoch) {
        leaseEpoch = lep;
        leaseAgent = String((lr.agent ?? leaseAgent));
      }
    }
  }
  const locks = await queryRows(session, ["query", ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"]]);
  const retractForms: unknown[] = [];
  for (const lock of locks) {
    retractForms.push(["retract", ["work/scope_lock", qStr(taskId), qStr(String((lock.agent ?? ""))), qStr(String((lock.prefix ?? ""))), qStr(String((lock.mode ?? "")))]]);
  }
  return { leaseAgent, leaseEpoch, retractForms, rotatedCreatedAt };
};

/** Reopens any non-done work/task back to open (never quarantined), preserving its monotonic Kleppmann lease epoch, expiring its lease, retracting scope locks, and rotating created_at behind every currently open task for starvation-free round-robin retry. */
export const reopenWorkTaskForContinuousRetry = async (session: LionRuntimeSession, req: { readonly agentId: string; readonly epoch: number; readonly reason: string; readonly taskId: string }): Promise<{ readonly revision: number; readonly rotatedCreatedAt: number }> => {
  const baseRev = session.revision;
  const taskId = req.taskId;
  const taskRows = await queryRows(session, ["query", ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"]]);
  const taskRow = taskRows[0];
  if ((taskRow === undefined) || (String((taskRow.status ?? "")) === "done") || (String((taskRow.status ?? "")) === "awaiting_qa")) {
    return { "revision": baseRev, "rotatedCreatedAt": Number((taskRow?.created ?? 0)) };
  }
  const meta = await resolveTaskLeaseAndTail(session, taskId, Number((taskRow.created ?? 0)), req.agentId, req.epoch);
  const facts: unknown[] = [["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr("open"), meta.rotatedCreatedAt], ["work/lease", qStr(taskId), qStr(meta.leaseAgent), meta.leaseEpoch, 0], ["work/friction_event", qStr(`fr-reopen-${taskId}-e${req.epoch}`), qStr(req.agentId), qStr("agent"), qStr("task-retrying"), qStr(req.reason), req.epoch]];
  const res = await Effect.runPromise(session.commit(["begin", ...(meta.retractForms), ["fact", ...(facts)]], { "expectedRevision": baseRev }));
  mirrorSessionTaskStatus(session, req.taskId, "open");
  return { "revision": Number((res.revision ?? session.revision)), "rotatedCreatedAt": meta.rotatedCreatedAt };
};

/** Atomically commits both work/merge_item terminal status (merged or rejected) and the owning work/task transition (done/awaiting_qa on merge, or open rotated to the tail of FIFO on rejection — never quarantined) in one single transaction. */
export const settleMergeItemAndTaskAtomic = async (session: LionRuntimeSession, req: WorkMergeSettleRequest): Promise<{ readonly revision: number; readonly taskId: string | undefined; readonly taskStatus: string | undefined }> => {
  const baseRev = session.revision;
  const taskId = extractTaskIdFromMergeItem(req.id, req.branch);
  const forms: unknown[] = [];
  const facts: unknown[] = [["work/merge_item", qStr(req.id), qStr(req.branch), qStr(req.baseSha), qStr(req.headSha), req.epoch, qStr(req.outcome)]];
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
              const meta = await resolveTaskLeaseAndTail(session, taskId, Number((taskRow.created ?? 0)), (req.agentId ?? "merge-queue"), req.epoch);
              nextTaskStatus = "open";
              forms.push(...(meta.retractForms));
              facts.push(["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr("open"), meta.rotatedCreatedAt]);
              facts.push(["work/lease", qStr(taskId), qStr(meta.leaseAgent), meta.leaseEpoch, 0]);
              facts.push(["work/friction_event", qStr(`fr-reopen-${taskId}-e${meta.leaseEpoch}`), qStr((req.agentId ?? "merge-queue")), qStr("agent"), qStr("task-retrying"), qStr((req.reason ?? "merge-rejected")), meta.leaseEpoch]);
            }
          }
        }
      }
    }
  }
  forms.push(["fact", ...(facts)]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  mirrorSessionMergeSettle(session, { "baseSha": req.baseSha, "branch": req.branch, "epoch": req.epoch, "headSha": req.headSha, "id": req.id, "outcome": req.outcome, "reason": req.reason, "requiresManualQa": req.requiresManualQa, taskId });
  return { "revision": Number((res.revision ?? session.revision)), taskId, "taskStatus": nextTaskStatus };
};

/** Fenced task completion: marks work/task done, expires lease while preserving monotonic epoch, and retracts its work/scope_lock facts. */
export const completeWorkTask = async (session: LionRuntimeSession, req: WorkCompleteRequest): Promise<number> =>
  transitionOwnedTask(session, req, "done", true);

/** Fenced lease release: reopens work/task, expires lease while preserving monotonic epoch, and retracts work/scope_lock facts. */
export const releaseWorkLease = async (session: LionRuntimeSession, req: WorkCompleteRequest): Promise<number> =>
  transitionOwnedTask(session, req, "open", true);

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
  mirrorSessionMergeEnqueue(session, { "baseSha": item.baseSha, "branch": item.branch, "epoch": item.epoch, "headSha": item.headSha, "id": item.id, "status": nextStatus });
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
  mirrorSessionMergeDelete(session, idOrBranch);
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

/** Strict oldest-first FIFO comparator over (createdAt, taskId): older createdAt always sorts first regardless of taskId, with deterministic lexicographic taskId tie-breaking for identical timestamps. */
export const compareClaimableTasksFifo = (aCreatedAt: number, aTaskId: string, bCreatedAt: number, bTaskId: string): number => {
  if (aCreatedAt < bCreatedAt) {
    return -1;
  }
  if (aCreatedAt > bCreatedAt) {
    return 1;
  }
  if (aTaskId < bTaskId) {
    return -1;
  }
  if (aTaskId > bTaskId) {
    return 1;
  }
  return 0;
};

/** Starvation-free bounded aging guard for the operator expedite lane: returns true iff at least one normal FIFO task is claimable and consecutiveExpedited has reached maxConsecutiveExpedited (or maxConsecutiveExpedited <= 0). */
export const shouldYieldExpediteLane = (consecutiveExpedited: number, maxConsecutiveExpedited: number, hasNormalTask: boolean): boolean =>
  hasNormalTask && ((maxConsecutiveExpedited <= 0) || (consecutiveExpedited >= maxConsecutiveExpedited));

/** Advances the bounded consecutive expedite streak: resets strictly to 0 whenever a normal FIFO task is claimed, and increments by 1 (from max(0, prevStreak)) on each expedited claim. */
export const nextExpediteStreak = (prevStreak: number, claimedExpedited: boolean): number => {
  if (!(claimedExpedited)) {
    return 0;
  }
  if (prevStreak < 0) {
    return 1;
  }
  return prevStreak + 1;
};

/** Starvation-free expedite comparator built atop compareClaimableTasksFifo: expedited tasks precede normal tasks until yieldExpedite holds (forcing the oldest normal FIFO task to take the next slot), with oldest-expedited FIFO within expedited tasks and strict oldest-first FIFO within normal tasks. */
export const compareClaimableTasksWithExpedite = (aExpedited: boolean, aExpeditedAt: number, aCreatedAt: number, aTaskId: string, bExpedited: boolean, bExpeditedAt: number, bCreatedAt: number, bTaskId: string, yieldExpedite: boolean): number => {
  if (aExpedited && !(bExpedited)) {
    if (yieldExpedite) {
      return 1;
    }
    return -1;
  }
  if (!(aExpedited) && bExpedited) {
    if (yieldExpedite) {
      return -1;
    }
    return 1;
  }
  if (aExpedited && bExpedited && (aExpeditedAt < bExpeditedAt)) {
    return -1;
  }
  if (aExpedited && bExpedited && (aExpeditedAt > bExpeditedAt)) {
    return 1;
  }
  return compareClaimableTasksFifo(aCreatedAt, aTaskId, bCreatedAt, bTaskId);
};

/** Reopens a stalled or claimed non-done work/task back to open while preserving its original created_at (oldest-first FIFO position) and monotonic Kleppmann lease epoch, expiring any lease and retracting stale scope locks. */
export const reopenWorkTaskForRetry = async (session: LionRuntimeSession, taskId: string): Promise<number> => {
  const baseRev = session.revision;
  const taskRows = await queryRows(session, ["query", ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"]]);
  const taskRow = taskRows[0];
  if ((taskRow === undefined) || (String((taskRow.status ?? "")) === "done")) {
    return baseRev;
  }
  const locks = await queryRows(session, ["query", ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"]]);
  const leases = await queryRows(session, ["query", ["work/lease", qStr(taskId), "?agent", "?ep", "?_exp"]]);
  const forms: unknown[] = [];
  for (const lock of locks) {
    forms.push(["retract", ["work/scope_lock", qStr(taskId), qStr(String((lock.agent ?? ""))), qStr(String((lock.prefix ?? ""))), qStr(String((lock.mode ?? "")))]]);
  }
  const facts: unknown[] = [["work/task", qStr(taskId), qStr(String((taskRow.title ?? ""))), qStr(String((taskRow.mag ?? "S"))), qStr("open"), Number((taskRow.created ?? 0))]];
  const leaseRow = leases[0];
  if (leaseRow !== undefined) {
    facts.push(["work/lease", qStr(taskId), qStr(String((leaseRow.agent ?? "operator"))), Number((leaseRow.ep ?? 1)), 0]);
  }
  forms.push(["fact", ...(facts)]);
  const res = await Effect.runPromise(session.commit(["begin", ...(forms)], { "expectedRevision": baseRev }));
  mirrorSessionTaskStatus(session, taskId, "open");
  return Number((res.revision ?? session.revision));
};

/** Returns true iff a positive worker heartbeat or progress timestamp signalMs is strictly within stallThresholdMs of nowMs. */
export const isProgressSignalFresh = (nowMs: number, signalMs: number, stallThresholdMs: number): boolean =>
  (stallThresholdMs > 0) && (signalMs > 0) && ((nowMs - signalMs) < stallThresholdMs);

/** Computes the worker_heartbeat updated_at timestamp: during agent inference, anchors to the latest advancing NDJSON/log step (lastProgressMs > 0) so advancing workers stay fresh while hung agents age out; outside agent inference, uses hbNow. */
export const resolveWorkerHeartbeatTimestampMs = (hbNow: number, lastProgressMs: number, isAgentPhase: boolean): number => {
  if (isAgentPhase) {
    if (lastProgressMs > 0) {
      return lastProgressMs;
    }
    return hbNow;
  }
  return hbNow;
};

/** Deterministic stall-watchdog classifier matching policy/work-queue.json: flags lease_expired first, suppresses false-positive no_progress_since_claim/no_recent_progress whenever an active worker heartbeat is fresh, and flags silent tasks past stallThresholdMs. */
export const classifyClaimedTaskStall = (nowMs: number, createdAtMs: number, latestBoardPostMs: number, latestHeartbeatMs: number, heartbeatActive: boolean, leaseExpired: boolean, stallThresholdMs: number): string => {
  if (leaseExpired) {
    return "lease_expired";
  }
  if (stallThresholdMs <= 0) {
    return "";
  }
  if (heartbeatActive && isProgressSignalFresh(nowMs, latestHeartbeatMs, stallThresholdMs)) {
    return "";
  }
  if (latestBoardPostMs > 0) {
    if ((nowMs - latestBoardPostMs) >= stallThresholdMs) {
      return "no_recent_progress";
    }
    return "";
  }
  if ((nowMs - createdAtMs) >= stallThresholdMs) {
    return "no_progress_since_claim";
  }
  return "";
};

/** Bounded progress board-post throttle guard: returns true iff postsEmitted stays strictly below maxPosts, live step progress advanced (lastStepMs > lastPostMs), and either this is the first step post or minIntervalMs has elapsed. */
export const shouldEmitWorkerProgressPost = (nowMs: number, lastStepMs: number, lastPostMs: number, postsEmitted: number, minIntervalMs: number, maxPosts: number): boolean =>
  !((maxPosts <= 0) || (postsEmitted < 0) || (postsEmitted >= maxPosts)) && (!((lastStepMs <= 0) || (lastStepMs <= lastPostMs)) && ((lastPostMs <= 0) || ((nowMs - lastPostMs) >= (minIntervalMs < 1 ? 1 : minIntervalMs))));
