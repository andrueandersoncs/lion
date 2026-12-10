/**
 * CALM-partitioned fenced multi-agent work queue helpers and formally verified lease/scope primitives.
 */

import type { LionRuntimeSession } from "@lionlang/cli/runtime";
import { Effect } from "effect";
import { computeRoundRobinRotatedTimestamp } from "./infinite-retry-kernel.ts";
import {
  buildMissingRelationDeclForm,
  validateTaskProvenance,
  type WorkTaskProvenanceInput,
} from "./work-provenance.ts";
import {
  commitFactRev,
  qStr,
  queryExpediteState,
  queryRows,
} from "./work-queue-hitl.ts";
import {
  compareClaimableTasksWithExpedite,
  computeLeaseExpiry,
  DEFAULT_LEASE_TTL_MS,
  DEFAULT_MAX_CONSECUTIVE_EXPEDITED,
  isLeaseExpired,
  nextExpediteStreak,
  nextLeaseEpoch,
  scopeModesConflict,
  shouldCloseParentTaskOnMerge,
  shouldYieldExpediteLane,
  type WorkClaimableTask,
  type WorkClaimRequest,
  type WorkCompleteRequest,
  type WorkFrictionInput,
  type WorkLeaseReceipt,
  type WorkMergeSettleRequest,
  type WorkRenewRequest,
  type WorkScopeLockInput,
  type WorkTelemetryInput,
  type WorkWorkerHeartbeatInput,
} from "./work-queue-kernel.ts";

export {
  backfillMissingTaskProvenance,
  DEFAULT_AUTONOMY_GOALS,
  DEFAULT_NORTH_STAR_GOAL_ID,
  ensureDefaultAutonomyGoals,
  inferDefaultTaskProvenance,
  isValidTaskOriginKindValue,
  normalizeTaskOriginKind,
  queryTaskProvenance,
  queryWorkFeatureWiring,
  queryWorkGoalFeedback,
  queryWorkGoals,
  queryWorkMetricSamples,
  queryWorkQaArtifacts,
  recordWorkFeatureWiring,
  recordWorkGoalFeedback,
  recordWorkMetricSample,
  recordWorkQaArtifact,
  upsertWorkGoal,
  VALID_TASK_ORIGIN_KINDS,
  validateTaskProvenance,
  type WorkFeatureWiringInput,
  type WorkFeatureWiringRow,
  type WorkGoalDirection,
  type WorkGoalFeedbackAction,
  type WorkGoalFeedbackInput,
  type WorkGoalFeedbackRow,
  type WorkGoalInput,
  type WorkGoalRow,
  type WorkGoalStatus,
  type WorkMetricSampleInput,
  type WorkMetricSampleRow,
  type WorkProvenanceBackfillReport,
  type WorkQaArtifactInput,
  type WorkQaArtifactKind,
  type WorkQaArtifactRow,
  type WorkTaskOriginKind,
  type WorkTaskProvenanceInput,
  type WorkTaskProvenanceRow,
} from "./work-provenance.ts";
export {
  approveWorkBrief,
  buildMilestoneHandoffContext,
  decideWorkChildApproval,
  expediteWorkTask,
  normalizeWorkBoardKind,
  postBoardMessage,
  queryBoardPosts,
  queryChildApprovalDecisions,
  queryExpediteState,
  queryPendingChildApprovals,
  queryRows,
  queryStalledTasks,
  queryVerificationGates,
  queryWorkBriefs,
  queryWorkMilestones,
  recordChildApprovalRequest,
  recordVerificationGate,
  recordWorkBrief,
  recordWorkMilestone,
  resolveWorkBoardChannel,
  unexpediteWorkTask,
  type WorkBoardPostInput,
  type WorkBoardPostRow,
  type WorkBriefInput,
  type WorkBriefRow,
  type WorkChildApprovalDecisionRow,
  type WorkChildApprovalPendingRow,
  type WorkChildApprovalRequestInput,
  type WorkExpediteEntry,
  type WorkExpediteState,
  type WorkMilestoneInput,
  type WorkMilestoneRow,
  type WorkStalledTaskRow,
  type WorkVerificationGateInput,
  type WorkVerificationGateRow,
} from "./work-queue-hitl.ts";
export {
  classifyClaimedTaskStall,
  compareClaimableTasksFifo,
  compareClaimableTasksWithExpedite,
  computeLeaseExpiry,
  DEFAULT_LEASE_TTL_MS,
  DEFAULT_MAX_CONSECUTIVE_EXPEDITED,
  DEFAULT_STALL_THRESHOLD_MS,
  DEFAULT_WORKER_PROGRESS_POST_INTERVAL_MS,
  isLeaseExpired,
  isProgressSignalFresh,
  MAX_WORKER_PROGRESS_POSTS_PER_EPOCH,
  nextExpediteStreak,
  nextLeaseEpoch,
  resolveWorkerHeartbeatTimestampMs,
  scopeModesConflict,
  shouldEmitWorkerProgressPost,
  shouldYieldExpediteLane,
  type WorkClaimableTask,
  type WorkClaimRequest,
  type WorkCompleteRequest,
  type WorkFrictionInput,
  type WorkLeaseReceipt,
  type WorkMergeItemInput,
  type WorkMergeItemRow,
  type WorkMergeRejectionInput,
  type WorkMergeRequeueInput,
  type WorkMergeSettleRequest,
  type WorkRenewRequest,
  type WorkScopeLockInput,
  type WorkTelemetryInput,
  type WorkWorkerHeartbeatInput,
} from "./work-queue-kernel.ts";
export {
  dedupeMergeItemsByBranch,
  dismissMergeItem,
  enqueueMergeItem,
  pruneOrphanMergeRejections,
  recordMergeRejection,
  requeueMergeItem,
} from "./work-queue-merge.ts";

export interface WorkTaskInput {
  readonly blockedBy?: readonly string[];
  readonly createdAtMs?: number;
  readonly expedited?: boolean | undefined;
  readonly id: string;
  readonly magnitude: "XS" | "S" | "M" | "L" | "P-N";
  readonly provenance?: WorkTaskProvenanceInput | undefined;
  readonly title: string;
}

const normalizeScopePath = (raw: string): string => {
  let p = raw.trim().replaceAll("\\", "/");
  while (p.startsWith("./")) {
    p = p.slice(2);
  }
  while (p.length > 1 && p.endsWith("/")) {
    p = p.slice(0, -1);
  }
  return p;
};

/** Returns true iff two repository path prefixes match or one is an ancestor directory of the other. */
export const pathsOverlap = (pathA: string, pathB: string): boolean => {
  const a = normalizeScopePath(pathA);
  const b = normalizeScopePath(pathB);
  if (a.length === 0 || b.length === 0) {
    return false;
  }
  if (a === b || a === "." || b === "." || a === "/" || b === "/") {
    return true;
  }
  return a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
};

/** Returns true iff any scope lock in locksA conflicts with any scope lock in locksB. */
export const scopesConflict = (
  locksA: readonly WorkScopeLockInput[],
  locksB: readonly WorkScopeLockInput[]
): boolean => {
  for (const la of locksA) {
    for (const lb of locksB) {
      if (
        scopeModesConflict(la.mode, lb.mode) &&
        pathsOverlap(la.pathPrefix, lb.pathPrefix)
      ) {
        return true;
      }
    }
  }
  return false;
};

/** Enqueues an open work/task and optional work/blocks dependency edges (validated against graph/cycles). */
export const enqueueWorkTask = async (
  session: LionRuntimeSession,
  task: WorkTaskInput
): Promise<number> => {
  const atoms: unknown[] = [
    [
      "work/task",
      qStr(task.id),
      qStr(task.title),
      qStr(task.magnitude),
      qStr("open"),
      task.createdAtMs ?? Date.now(),
    ],
  ];
  for (const blocker of task.blockedBy ?? []) {
    atoms.push(["work/blocks", qStr(blocker), qStr(task.id)]);
  }
  const forms: unknown[] = [];
  const prov = validateTaskProvenance(task.id, task.title, task.provenance);
  const provDecl = buildMissingRelationDeclForm(
    session,
    "work/task_provenance"
  );
  if (provDecl !== undefined) {
    forms.push(provDecl);
  }
  atoms.push([
    "work/task_provenance",
    qStr(prov.taskId),
    qStr(prov.originKind),
    qStr(prov.originRef),
    qStr(prov.enqueuedBy),
    qStr(prov.rationale),
    qStr(prov.goalId),
    prov.recordedMs,
  ]);
  if (task.expedited === true) {
    if (!session.database.relations.has("work/task_expedite")) {
      forms.push([
        "relation",
        "work/task_expedite",
        ["task_id", "active", "reason", "updated_at"],
        { certified: true, key: ["task_id"] },
      ]);
    }
    atoms.push([
      "work/task_expedite",
      qStr(task.id),
      1,
      qStr("enqueue"),
      task.createdAtMs ?? Date.now(),
    ]);
  }
  forms.push(["fact", ...atoms]);
  const res = await Effect.runPromise(
    session.commit(forms.length === 1 ? forms[0] : ["begin", ...forms])
  );
  return Number(res.revision ?? session.revision);
};

/** Advances the conductor work/clock anchor so expired leases automatically become claimable. */
export const advanceWorkClock = async (
  session: LionRuntimeSession,
  nowMs: number
): Promise<number> => {
  const res = await Effect.runPromise(
    session.commit(["fact", ["work/clock", qStr("now"), nowMs]])
  );
  return Number(res.revision ?? session.revision);
};

/** Returns all currently claimable unblocked tasks without an active lease, ordered strictly oldest-first FIFO (createdAt ASC, taskId ASC tie-break). */
export const queryClaimableWork = async (
  session: LionRuntimeSession
): Promise<readonly WorkClaimableTask[]> => {
  const rows = await queryRows(session, [
    "query",
    [
      "and",
      ["work/claimable", "?id", "?title", "?mag"],
      ["work/task", "?id", "?_t", "?_m", "?_s", "?created"],
    ],
  ]);
  const expState = await queryExpediteState(session);
  const out: WorkClaimableTask[] = [];
  let hasNormal = false;
  for (const row of rows) {
    const tid = String(row.id ?? "");
    const expEntry = expState.expeditedByTask.get(tid);
    const isExp = expEntry !== undefined;
    if (!isExp) {
      hasNormal = true;
    }
    out.push({
      createdAt: Number(row.created ?? 0),
      expedited: isExp,
      expeditedAt: expEntry === undefined ? undefined : expEntry.updatedAt,
      magnitude: String(row.mag ?? ""),
      taskId: tid,
      title: String(row.title ?? ""),
    });
  }
  const yieldExpedite = shouldYieldExpediteLane(
    expState.consecutiveExpedited,
    DEFAULT_MAX_CONSECUTIVE_EXPEDITED,
    hasNormal
  );
  out.sort((a, b) =>
    compareClaimableTasksWithExpedite(
      a.expedited === true,
      a.expeditedAt ?? 0,
      a.createdAt,
      a.taskId,
      b.expedited === true,
      b.expeditedAt ?? 0,
      b.createdAt,
      b.taskId,
      yieldExpedite
    )
  );
  return out;
};

/** Atomically claims an open or lease-expired task using a single atomic snapshot read + OCC fencing, strictly increasing epoch, TTL lease, and disjoint scope locks. */
export const claimWorkTask = async (
  session: LionRuntimeSession,
  req: WorkClaimRequest
): Promise<WorkLeaseReceipt> => {
  const hasExpRel = session.database.relations.has("work/task_expedite");
  const hasStreakRel = session.database.relations.has("work/expedite_streak");
  const snapProg = [
    "array/make",
    [
      "query",
      ["work/task", qStr(req.taskId), "?title", "?mag", "?status", "?created"],
    ],
    ["query", ["work/blocked", qStr(req.taskId)]],
    ["query", ["work/lease", qStr(req.taskId), "?agent", "?epoch", "?expires"]],
    [
      "query",
      ["work/scope_lock", qStr(req.taskId), "?agent", "?prefix", "?mode"],
    ],
    hasExpRel
      ? ["query", ["work/task_expedite", "?tid", "?active", "?reason", "?ts"]]
      : ["array/make"],
    hasStreakRel
      ? ["query", ["work/expedite_streak", qStr("global"), "?c", "?_ts"]]
      : ["array/make"],
  ];
  const snapRes = await Effect.runPromise(session.evalReadOnly(snapProg));
  const baseRev = Number(snapRes.revision ?? session.revision);
  const parts = Array.isArray(snapRes.value)
    ? (snapRes.value as readonly (readonly Record<string, unknown>[])[])
    : ([] as readonly (readonly Record<string, unknown>[])[]);
  const taskRows = parts[0] ?? [];
  const taskRow = taskRows[0];
  if (taskRow === undefined) {
    throw new Error(`Unknown work/task: ${req.taskId}`);
  }
  const status = String(taskRow.status ?? "");
  if (status !== "open" && status !== "claimed") {
    throw new Error(`Task ${req.taskId} is not claimable (status=${status})`);
  }
  const blockedRows = parts[1] ?? [];
  if (blockedRows.length > 0) {
    throw new Error(`Task ${req.taskId} is blocked by unfinished dependencies`);
  }
  const leaseRows = parts[2] ?? [];
  const prevLease = leaseRows[0];
  let prevEpoch = 0;
  if (prevLease !== undefined) {
    const prevAgent = String(prevLease.agent ?? "");
    const prevExpires = Number(prevLease.expires ?? 0);
    prevEpoch = Number(prevLease.epoch ?? 0);
    if (!isLeaseExpired(prevExpires, req.nowMs) && prevAgent !== req.agentId) {
      throw new Error(
        `Task ${req.taskId} is actively leased by ${prevAgent} at epoch ${prevEpoch}`
      );
    }
  }
  const epoch = nextLeaseEpoch(prevEpoch);
  const expiresAtMs = computeLeaseExpiry(
    req.nowMs,
    req.ttlMs ?? DEFAULT_LEASE_TTL_MS
  );
  const oldLocks = parts[3] ?? [];
  const forms: unknown[] = [];
  for (const oldLock of oldLocks) {
    forms.push([
      "retract",
      [
        "work/scope_lock",
        qStr(req.taskId),
        qStr(String(oldLock.agent ?? "")),
        qStr(String(oldLock.prefix ?? "")),
        qStr(String(oldLock.mode ?? "")),
      ],
    ]);
  }
  const facts: unknown[] = [
    [
      "work/task",
      qStr(req.taskId),
      qStr(String(taskRow.title ?? "")),
      qStr(String(taskRow.mag ?? "S")),
      qStr("claimed"),
      Number(taskRow.created ?? 0),
    ],
    ["work/lease", qStr(req.taskId), qStr(req.agentId), epoch, expiresAtMs],
  ];
  for (const lock of req.scopeLocks ?? []) {
    facts.push([
      "work/scope_lock",
      qStr(req.taskId),
      qStr(req.agentId),
      qStr(normalizeScopePath(lock.pathPrefix)),
      qStr(lock.mode),
    ]);
  }
  const expRows = parts[4] ?? [];
  let activeExpCount = 0;
  let taskIsExp = false;
  for (const er of expRows) {
    if (Number(er.active ?? 0) === 1) {
      activeExpCount += 1;
      if (String(er.tid ?? "") === req.taskId) {
        taskIsExp = true;
      }
    }
  }
  const streakRows = parts[5] ?? [];
  const streakRow = streakRows[0];
  const consecutiveExpedited =
    streakRow === undefined ? 0 : Math.max(0, Number(streakRow.c ?? 0));
  if (activeExpCount > 0 || consecutiveExpedited > 0) {
    if (!hasStreakRel) {
      forms.push([
        "relation",
        "work/expedite_streak",
        ["slot", "consecutive", "updated_at"],
        { certified: true, key: ["slot"] },
      ]);
    }
    facts.push([
      "work/expedite_streak",
      qStr("global"),
      nextExpediteStreak(consecutiveExpedited, taskIsExp),
      req.nowMs,
    ]);
  }
  forms.push(["fact", ...facts]);
  const res = await Effect.runPromise(
    session.commit(["begin", ...forms], { expectedRevision: baseRev })
  );
  return {
    agentId: req.agentId,
    epoch,
    expiresAtMs,
    revision: Number(res.revision ?? session.revision),
    taskId: req.taskId,
  };
};

const assertActiveLeaseOwner = async (
  session: LionRuntimeSession,
  taskId: string,
  agentId: string,
  epoch: number
): Promise<void> => {
  const rows = await queryRows(session, [
    "query",
    ["work/lease", qStr(taskId), "?agent", "?epoch", "?_"],
  ]);
  const row = rows[0];
  if (
    row === undefined ||
    String(row.agent ?? "") !== agentId ||
    Number(row.epoch ?? -1) !== epoch
  ) {
    throw new Error(
      `Stale lease fence for task ${taskId}: agent ${agentId} at epoch ${epoch} is not the active owner`
    );
  }
};

/** Extends TTL for the active owner at the same fencing epoch; fails closed on stale zombie epochs. */
export const renewWorkLease = async (
  session: LionRuntimeSession,
  req: WorkRenewRequest
): Promise<WorkLeaseReceipt> => {
  const baseRev = session.revision;
  await assertActiveLeaseOwner(session, req.taskId, req.agentId, req.epoch);
  const expiresAtMs = computeLeaseExpiry(
    req.nowMs,
    req.ttlMs ?? DEFAULT_LEASE_TTL_MS
  );
  const res = await Effect.runPromise(
    session.commit(
      [
        "fact",
        [
          "work/lease",
          qStr(req.taskId),
          qStr(req.agentId),
          req.epoch,
          expiresAtMs,
        ],
      ],
      { expectedRevision: baseRev }
    )
  );
  return {
    agentId: req.agentId,
    epoch: req.epoch,
    expiresAtMs,
    revision: Number(res.revision ?? session.revision),
    taskId: req.taskId,
  };
};

const transitionOwnedTask = async (
  session: LionRuntimeSession,
  req: WorkCompleteRequest,
  nextStatus: string,
  expireLease: boolean
): Promise<number> => {
  const baseRev = session.revision;
  await assertActiveLeaseOwner(session, req.taskId, req.agentId, req.epoch);
  const taskRows = await queryRows(session, [
    "query",
    ["work/task", qStr(req.taskId), "?title", "?mag", "?_", "?created"],
  ]);
  const taskRow = taskRows[0];
  if (taskRow === undefined) {
    throw new Error(`Unknown work/task: ${req.taskId}`);
  }
  const locks = await queryRows(session, [
    "query",
    ["work/scope_lock", qStr(req.taskId), "?agent", "?prefix", "?mode"],
  ]);
  const forms: unknown[] = [];
  for (const lock of locks) {
    forms.push([
      "retract",
      [
        "work/scope_lock",
        qStr(req.taskId),
        qStr(String(lock.agent ?? "")),
        qStr(String(lock.prefix ?? "")),
        qStr(String(lock.mode ?? "")),
      ],
    ]);
  }
  const facts: unknown[] = [
    [
      "work/task",
      qStr(req.taskId),
      qStr(String(taskRow.title ?? "")),
      qStr(String(taskRow.mag ?? "S")),
      qStr(nextStatus),
      Number(taskRow.created ?? 0),
    ],
  ];
  if (expireLease) {
    facts.push([
      "work/lease",
      qStr(req.taskId),
      qStr(req.agentId),
      req.epoch,
      0,
    ]);
  }
  forms.push(["fact", ...facts]);
  const res = await Effect.runPromise(
    session.commit(["begin", ...forms], { expectedRevision: baseRev })
  );
  return Number(res.revision ?? session.revision);
};

/** Derives the owning work/task ID from a merge-queue item ID (`mq-<taskId>-e<epoch>` or `mq-auto-<taskId>-e<epoch>`) or branch (`worker/<taskId>-e<epoch>`, `mq-auto-<taskId>-e<epoch>`, or `reconcile-<slug>-r<n>`). */
export const extractTaskIdFromMergeItem = (
  itemId: string,
  branch: string
): string | undefined => {
  let raw = "";
  if (itemId.startsWith("mq-auto-")) {
    raw = itemId.slice(8);
  } else if (itemId.startsWith("mq-")) {
    raw = itemId.slice(3);
  }
  if (raw.length === 0) {
    if (branch.startsWith("worker/")) {
      raw = branch.slice(7);
    } else if (branch.startsWith("mq-auto-")) {
      raw = branch.slice(8);
    } else if (branch.startsWith("reconcile-")) {
      raw = branch;
    }
  }
  if (raw.startsWith("worker/")) {
    raw = raw.slice(7);
  }
  if (raw.startsWith("mq-auto-")) {
    raw = raw.slice(8);
  }
  if (raw.length === 0) {
    return undefined;
  }
  const epIdx = raw.lastIndexOf("-e");
  if (epIdx > 0) {
    const suffix = raw.slice(epIdx + 2);
    const parsed = Number.parseInt(suffix, 10);
    if (Number.isFinite(parsed) && `${parsed}` === suffix) {
      return raw.slice(0, epIdx);
    }
  }
  return raw;
};

/** Fenced pre-merge transition: marks work/task as merging (not done until merge-queue CAS succeeds) and retracts its work/scope_lock facts. */
export const markWorkTaskMerging = async (
  session: LionRuntimeSession,
  req: WorkCompleteRequest
): Promise<number> => transitionOwnedTask(session, req, "merging", false);

/** Transitions a work/task from merging (or claimed) to done after its branch is atomically merged onto the target branch. */
export const completeMergedWorkTask = async (
  session: LionRuntimeSession,
  taskId: string
): Promise<number> => {
  const baseRev = session.revision;
  const taskRows = await queryRows(session, [
    "query",
    ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"],
  ]);
  const taskRow = taskRows[0];
  if (taskRow === undefined || String(taskRow.status ?? "") === "done") {
    return baseRev;
  }
  const locks = await queryRows(session, [
    "query",
    ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"],
  ]);
  const forms: unknown[] = [];
  for (const lock of locks) {
    forms.push([
      "retract",
      [
        "work/scope_lock",
        qStr(taskId),
        qStr(String(lock.agent ?? "")),
        qStr(String(lock.prefix ?? "")),
        qStr(String(lock.mode ?? "")),
      ],
    ]);
  }
  forms.push([
    "fact",
    [
      "work/task",
      qStr(taskId),
      qStr(String(taskRow.title ?? "")),
      qStr(String(taskRow.mag ?? "S")),
      qStr("done"),
      Number(taskRow.created ?? 0),
    ],
  ]);
  const res = await Effect.runPromise(
    session.commit(["begin", ...forms], { expectedRevision: baseRev })
  );
  return Number(res.revision ?? session.revision);
};

/** Queries open work/task timestamps and returns a strictly greater FIFO tail timestamp via computeRoundRobinRotatedTimestamp for starvation-free round-robin rotation. */
const computeNextOpenTailTimestamp = async (
  session: LionRuntimeSession,
  originalCreatedAt: number
): Promise<number> => {
  const openRows = await queryRows(session, [
    "query",
    ["work/task", "?_id", "?_t", "?_m", qStr("open"), "?created"],
  ]);
  let newestOpen = 0;
  for (const orow of openRows) {
    newestOpen = Math.max(newestOpen, Number(orow.created ?? 0));
  }
  return computeRoundRobinRotatedTimestamp(
    originalCreatedAt,
    newestOpen,
    Date.now()
  );
};

/** Queries existing work/lease holder (preserving Kleppmann epoch fence), active work/scope_lock retract forms, and rotated FIFO tail timestamp for continuous retry reopening. */
const resolveTaskLeaseAndTail = async (
  session: LionRuntimeSession,
  taskId: string,
  originalCreatedAt: number,
  defaultAgent: string,
  defaultEpoch: number
): Promise<{
  readonly leaseAgent: string;
  readonly leaseEpoch: number;
  readonly retractForms: readonly unknown[];
  readonly rotatedCreatedAt: number;
}> => {
  const rotatedCreatedAt = await computeNextOpenTailTimestamp(
    session,
    originalCreatedAt
  );
  const existingLeases = await queryRows(session, [
    "query",
    ["work/lease", qStr(taskId), "?agent", "?ep", "?_exp"],
  ]);
  let leaseAgent: string = defaultAgent;
  let leaseEpoch: number = defaultEpoch;
  for (const lr of existingLeases) {
    const lep = Number(lr.ep ?? 0);
    if (lep >= leaseEpoch) {
      leaseEpoch = lep;
      leaseAgent = String(lr.agent ?? leaseAgent);
    }
  }
  const locks = await queryRows(session, [
    "query",
    ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"],
  ]);
  const retractForms: unknown[] = [];
  for (const lock of locks) {
    retractForms.push([
      "retract",
      [
        "work/scope_lock",
        qStr(taskId),
        qStr(String(lock.agent ?? "")),
        qStr(String(lock.prefix ?? "")),
        qStr(String(lock.mode ?? "")),
      ],
    ]);
  }
  return { leaseAgent, leaseEpoch, retractForms, rotatedCreatedAt };
};

/** Reopens any non-done work/task back to open (never quarantined), preserving its monotonic Kleppmann lease epoch, expiring its lease, retracting scope locks, and rotating created_at behind every currently open task for starvation-free round-robin retry. */
export const reopenWorkTaskForContinuousRetry = async (
  session: LionRuntimeSession,
  req: {
    readonly agentId: string;
    readonly epoch: number;
    readonly reason: string;
    readonly recordFriction?: boolean | undefined;
    readonly taskId: string;
  }
): Promise<{
  readonly revision: number;
  readonly rotatedCreatedAt: number;
}> => {
  const baseRev = session.revision;
  const taskId = req.taskId;
  const taskRows = await queryRows(session, [
    "query",
    ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"],
  ]);
  const taskRow = taskRows[0];
  if (taskRow === undefined || String(taskRow.status ?? "") === "done") {
    return {
      revision: baseRev,
      rotatedCreatedAt: Number(taskRow?.created ?? 0),
    };
  }
  const meta = await resolveTaskLeaseAndTail(
    session,
    taskId,
    Number(taskRow.created ?? 0),
    req.agentId,
    req.epoch
  );
  const facts: unknown[] = [
    [
      "work/task",
      qStr(taskId),
      qStr(String(taskRow.title ?? "")),
      qStr(String(taskRow.mag ?? "S")),
      qStr("open"),
      meta.rotatedCreatedAt,
    ],
    ["work/lease", qStr(taskId), qStr(meta.leaseAgent), meta.leaseEpoch, 0],
  ];
  if (req.recordFriction !== false) {
    facts.push([
      "work/friction_event",
      qStr(`fr-reopen-${taskId}-e${req.epoch}`),
      qStr(req.agentId),
      qStr("agent"),
      qStr("task-retrying"),
      qStr(req.reason),
      req.epoch,
    ]);
  }
  const res = await Effect.runPromise(
    session.commit(["begin", ...meta.retractForms, ["fact", ...facts]], {
      expectedRevision: baseRev,
    })
  );
  return {
    revision: Number(res.revision ?? session.revision),
    rotatedCreatedAt: meta.rotatedCreatedAt,
  };
};

/** Atomically commits both work/merge_item terminal status (merged or rejected) and the owning work/task transition (done on merge, automatically closing the original parent work/task when a reconcile-* or mq-auto-* branch lands, or open rotated to the tail of FIFO on rejection — never quarantined) in one single transaction. */
export const settleMergeItemAndTaskAtomic = async (
  session: LionRuntimeSession,
  req: WorkMergeSettleRequest
): Promise<{
  readonly revision: number;
  readonly taskId: string | undefined;
  readonly taskStatus: string | undefined;
}> => {
  const baseRev = session.revision;
  const taskId = extractTaskIdFromMergeItem(req.id, req.branch);
  const forms: unknown[] = [];
  const facts: unknown[] = [
    [
      "work/merge_item",
      qStr(req.id),
      qStr(req.branch),
      qStr(req.baseSha),
      qStr(req.headSha),
      req.epoch,
      qStr(req.outcome),
    ],
  ];
  let nextTaskStatus: string | undefined;
  if (taskId !== undefined) {
    const taskRows = await queryRows(session, [
      "query",
      ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"],
    ]);
    const taskRow = taskRows[0];
    if (taskRow !== undefined) {
      const curStatus = String(taskRow.status ?? "");
      if (req.outcome === "merged") {
        const needsQa = req.requiresLiveQa === true;
        nextTaskStatus = "done";
        const locks = await queryRows(session, [
          "query",
          ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"],
        ]);
        for (const lock of locks) {
          forms.push([
            "retract",
            [
              "work/scope_lock",
              qStr(taskId),
              qStr(String(lock.agent ?? "")),
              qStr(String(lock.prefix ?? "")),
              qStr(String(lock.mode ?? "")),
            ],
          ]);
        }
        facts.push([
          "work/task",
          qStr(taskId),
          qStr(String(taskRow.title ?? "")),
          qStr(String(taskRow.mag ?? "S")),
          qStr(nextTaskStatus),
          Number(taskRow.created ?? 0),
        ]);
        if (!session.database.relations.has("work/qa_gate")) {
          forms.push([
            "relation",
            "work/qa_gate",
            [
              "task_id",
              "epoch",
              "commit_sha",
              "surface",
              "touched_summary",
              "mode",
              "landed_ms",
            ],
            { certified: true, key: ["task_id", "epoch"] },
          ]);
        }
        facts.push([
          "work/qa_gate",
          qStr(taskId),
          req.epoch,
          qStr(req.headSha),
          qStr(req.qaSurface ?? "internal"),
          qStr((req.qaTouchedSummary ?? "").slice(0, 400)),
          qStr(needsQa ? "live_qa" : "auto_done"),
          Date.now(),
        ]);
      } else if (curStatus !== "done") {
        const meta = await resolveTaskLeaseAndTail(
          session,
          taskId,
          Number(taskRow.created ?? 0),
          req.agentId ?? "merge-queue",
          req.epoch
        );
        nextTaskStatus = "open";
        forms.push(...meta.retractForms);
        facts.push([
          "work/task",
          qStr(taskId),
          qStr(String(taskRow.title ?? "")),
          qStr(String(taskRow.mag ?? "S")),
          qStr("open"),
          meta.rotatedCreatedAt,
        ]);
        facts.push([
          "work/lease",
          qStr(taskId),
          qStr(meta.leaseAgent),
          meta.leaseEpoch,
          0,
        ]);
        facts.push([
          "work/friction_event",
          qStr(`fr-reopen-${taskId}-e${meta.leaseEpoch}`),
          qStr(req.agentId ?? "merge-queue"),
          qStr("agent"),
          qStr("task-retrying"),
          qStr(req.reason ?? "merge-rejected"),
          meta.leaseEpoch,
        ]);
      }
    }
  }
  if (
    req.outcome === "merged" &&
    isReconcileOrAutoMergeItem(req.id, req.branch)
  ) {
    const slugInput = req.branch.length > 0 ? req.branch : req.id;
    const landedSlug = canonicalWorkTaskSlug(slugInput);
    const originTaskIds = new Set<string>();
    if (
      taskId !== undefined &&
      session.database.relations.has("work/task_provenance")
    ) {
      const provRows = await queryRows(session, [
        "query",
        [
          "work/task_provenance",
          qStr(taskId),
          "?_ok",
          "?oref",
          "?_by",
          "?_rat",
          "?_gid",
          "?_ts",
        ],
      ]);
      for (const pRow of provRows) {
        const oref = String(pRow.oref ?? "");
        if (oref.length > 0) {
          originTaskIds.add(oref);
          const extractedOrigin = extractTaskIdFromMergeItem("", oref);
          if (extractedOrigin !== undefined) {
            originTaskIds.add(extractedOrigin);
          }
        }
      }
    }
    const allTaskRows = await queryRows(session, [
      "query",
      ["work/task", "?id", "?title", "?mag", "?status", "?created"],
    ]);
    for (const pTask of allTaskRows) {
      const pTid = String(pTask.id ?? "");
      if (pTid.length === 0 || pTid === taskId) {
        continue;
      }
      const pStatus = String(pTask.status ?? "");
      const isParentMatch =
        originTaskIds.has(pTid) || canonicalWorkTaskSlug(pTid) === landedSlug;
      if (
        shouldCloseParentTaskOnMerge(
          true,
          isParentMatch,
          pStatus === "done",
          false
        )
      ) {
        const pLocks = await queryRows(session, [
          "query",
          ["work/scope_lock", qStr(pTid), "?agent", "?prefix", "?mode"],
        ]);
        for (const pLock of pLocks) {
          forms.push([
            "retract",
            [
              "work/scope_lock",
              qStr(pTid),
              qStr(String(pLock.agent ?? "")),
              qStr(String(pLock.prefix ?? "")),
              qStr(String(pLock.mode ?? "")),
            ],
          ]);
        }
        facts.push([
          "work/task",
          qStr(pTid),
          qStr(String(pTask.title ?? "")),
          qStr(String(pTask.mag ?? "S")),
          qStr("done"),
          Number(pTask.created ?? 0),
        ]);
        if (nextTaskStatus === undefined) {
          nextTaskStatus = "done";
        }
      }
    }
  }
  forms.push(["fact", ...facts]);
  const res = await Effect.runPromise(
    session.commit(["begin", ...forms], { expectedRevision: baseRev })
  );
  return {
    revision: Number(res.revision ?? session.revision),
    taskId,
    taskStatus: nextTaskStatus,
  };
};

/** Fenced task completion: marks work/task done, expires lease while preserving monotonic epoch, and retracts its work/scope_lock facts. */
export const completeWorkTask = async (
  session: LionRuntimeSession,
  req: WorkCompleteRequest
): Promise<number> => transitionOwnedTask(session, req, "done", true);

/** Fenced lease release: reopens work/task, expires lease while preserving monotonic epoch, and retracts work/scope_lock facts. */
export const releaseWorkLease = async (
  session: LionRuntimeSession,
  req: WorkCompleteRequest
): Promise<number> => transitionOwnedTask(session, req, "open", true);

/** Appends a work/friction_event fact for AFI/HFI procedure tracking. */
export const recordWorkFriction = async (
  session: LionRuntimeSession,
  event: WorkFrictionInput
): Promise<number> =>
  commitFactRev(session, [
    "work/friction_event",
    qStr(event.id),
    qStr(event.agentId),
    qStr(event.source),
    qStr(event.category),
    qStr(event.summary),
    event.turn,
  ]);

/** Records a per-run work/telemetry fact for GEPA procedure evaluation. */
export const recordWorkTelemetry = async (
  session: LionRuntimeSession,
  telemetry: WorkTelemetryInput
): Promise<number> =>
  commitFactRev(session, [
    "work/telemetry",
    qStr(telemetry.runId),
    qStr(telemetry.agentId),
    qStr(telemetry.magnitude),
    telemetry.turns,
    telemetry.tokens,
    telemetry.costUsd,
    telemetry.afi,
    telemetry.hfi,
    telemetry.passed,
  ]);

/** Records a live worker process heartbeat (agentId, taskId, epoch, pid, branch, phase, updatedAtMs) in the shared SQLite Project DB. */
export const recordWorkerHeartbeat = async (
  session: LionRuntimeSession,
  hb: WorkWorkerHeartbeatInput
): Promise<number> =>
  commitFactRev(session, [
    "work/worker_heartbeat",
    qStr(hb.agentId),
    qStr(hb.taskId),
    hb.epoch,
    hb.pid,
    qStr(hb.branch),
    qStr(hb.phase),
    hb.updatedAtMs ?? Date.now(),
  ]);

/** Reopens a stalled or claimed non-done work/task back to open while preserving its original created_at (oldest-first FIFO position) and monotonic Kleppmann lease epoch, expiring any lease and retracting stale scope locks. */
export const reopenWorkTaskForRetry = async (
  session: LionRuntimeSession,
  taskId: string
): Promise<number> => {
  const baseRev = session.revision;
  const taskRows = await queryRows(session, [
    "query",
    ["work/task", qStr(taskId), "?title", "?mag", "?status", "?created"],
  ]);
  const taskRow = taskRows[0];
  if (taskRow === undefined || String(taskRow.status ?? "") === "done") {
    return baseRev;
  }
  const locks = await queryRows(session, [
    "query",
    ["work/scope_lock", qStr(taskId), "?agent", "?prefix", "?mode"],
  ]);
  const leases = await queryRows(session, [
    "query",
    ["work/lease", qStr(taskId), "?agent", "?ep", "?_exp"],
  ]);
  const forms: unknown[] = [];
  for (const lock of locks) {
    forms.push([
      "retract",
      [
        "work/scope_lock",
        qStr(taskId),
        qStr(String(lock.agent ?? "")),
        qStr(String(lock.prefix ?? "")),
        qStr(String(lock.mode ?? "")),
      ],
    ]);
  }
  const facts: unknown[] = [
    [
      "work/task",
      qStr(taskId),
      qStr(String(taskRow.title ?? "")),
      qStr(String(taskRow.mag ?? "S")),
      qStr("open"),
      Number(taskRow.created ?? 0),
    ],
  ];
  const leaseRow = leases[0];
  if (leaseRow !== undefined) {
    facts.push([
      "work/lease",
      qStr(taskId),
      qStr(String(leaseRow.agent ?? "operator")),
      Number(leaseRow.ep ?? 1),
      0,
    ]);
  }
  forms.push(["fact", ...facts]);
  const res = await Effect.runPromise(
    session.commit(["begin", ...forms], { expectedRevision: baseRev })
  );
  return Number(res.revision ?? session.revision);
};

/** Normalizes a task ID, merge item ID, or worker/research/reconcile/mq-auto branch name into an idempotent <=56-char canonical slug without trailing hyphens so parent tasks and reconcile-*\/mq-auto-* branches always share one identity. */
export const canonicalWorkTaskSlug = (raw: string): string => {
  let s: string = raw.trim();
  if (s.startsWith("branch:")) {
    s = s.slice(7);
  }
  if (s.startsWith("worker/")) {
    s = s.slice(7);
  } else if (s.startsWith("research/auto/")) {
    s = s.slice(14);
  }
  if (s.startsWith("mq-auto-")) {
    s = s.slice(8);
  }
  if (s.startsWith("worker/")) {
    s = s.slice(7);
  }
  const step1 = s.replace(/-e\d+$/, "");
  const step2 = step1.replace(/^reconcile-/, "").replace(/-r\d+$/, "");
  const clean = step2
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 56)
    .replace(/^-+|-+$/g, "");
  return clean.length > 0 ? clean : "branch";
};

/** Returns true iff a merge item ID or branch name represents a reconcile-* or mq-auto-* merge landing whose completion must automatically close the original parent work/task. */
export const isReconcileOrAutoMergeItem = (
  itemId: string,
  branch: string
): boolean => {
  const id = itemId.trim();
  const br = branch.trim();
  return (
    id.startsWith("mq-auto-") ||
    id.startsWith("mq-reconcile-") ||
    id.startsWith("reconcile-") ||
    id.startsWith("branch:reconcile-") ||
    id.startsWith("branch:worker/reconcile-") ||
    id.startsWith("branch:mq-auto-") ||
    id.startsWith("branch:worker/mq-auto-") ||
    br.startsWith("reconcile-") ||
    br.startsWith("worker/reconcile-") ||
    br.startsWith("mq-auto-") ||
    br.startsWith("worker/mq-auto-")
  );
};
