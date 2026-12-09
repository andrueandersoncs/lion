// Generated from specs/metrics/work-queue-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure lease fencing, expedite fairness, progress stall detection, constants, and core work-queue interfaces for @lionlang/metrics.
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
 * - [prove] shouldCloseParentTaskOnMerge never closes non-reconcile/non-auto merges, non-matching tasks, done or awaiting_qa tasks, or tasks with failed QA at or after epoch (proved: true, proof/valid?: true)
 * - [prove] shouldCloseParentTaskOnMerge always closes matching active parent tasks when a reconcile or mq-auto branch lands without done, awaiting_qa, or newer failed QA (proved: true, proof/valid?: true)
 */

export interface WorkScopeLockInput {
  readonly mode: "read" | "write";
  readonly pathPrefix: string;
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

/** Fail-closed parent task closure guard when a reconcile-* or mq-auto-* branch lands: never closes non-reconcile/non-auto merges, non-matching tasks, already-done tasks, awaiting_qa tasks, or tasks reopened by human QA failure at or after the merged epoch; always closes matching open/claimed/merging parent tasks. */
export const shouldCloseParentTaskOnMerge = (isReconcileOrAutoMerge: boolean, isParentMatch: boolean, currentTaskStatusIsDone: boolean, currentTaskStatusIsAwaitingQa: boolean, hasFailedQaAtOrAfterEpoch: boolean): boolean =>
  isReconcileOrAutoMerge && isParentMatch && !(currentTaskStatusIsDone) && !(currentTaskStatusIsAwaitingQa) && !(hasFailedQaAtOrAfterEpoch);
