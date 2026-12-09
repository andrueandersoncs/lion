// Generated from specs/metrics/ops-zero-click-autonomy.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Zero-click autonomous Mission Control conductor loops: post-completion velocity re-triggering, lagging active goal hill-climbing, automatic QA video capture, circuit-breaker self-recovery, orphan branch/closed merge-item hygiene, and immediate reactive inbox research dispatch.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldAutoHillClimbGoal suppresses paused goals, unmeasured metrics, and goals with active tasks (proved: true, proof/valid?: true)
 * - [prove] shouldAutoHillClimbGoal automatically triggers for every lagging active goal with zero active tasks (proved: true, proof/valid?: true)
 * - [prove] shouldAutoCaptureQaVideo captures iff awaiting_qa has no video and has not yet been attempted (proved: true, proof/valid?: true)
 * - [prove] shouldAutoResetAutoDrainBreaker only self-recovers tripped breakers after recovery cooldown elapses (proved: true, proof/valid?: true)
 * - [prove] shouldAutoDispatchInboxResearch enforces non-empty inbox, zero overlap, and optional positive budget caps (uncapped when <= 0) (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { gitExec } from "./hot-reload.ts";
import { readIterationSpeedSummary } from "./iteration-speed-telemetry.ts";
import { resolveGitSha } from "./merge-queue-cli-helpers.ts";
import { extractBranchEpoch, normalizeBranchSlug } from "./merge-queue-recovery.ts";
import type { OpsPendingQaItem } from "./ops-alignment.ts";
import type { OpsQaMediaSummary } from "./ops-autonomy-data.ts";
import { classifyRejectedMergeItem, computeAutoDrainRetryCooldownMs, DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES, shouldTripAutoDrainCircuitBreaker } from "./ops-kernel.ts";
import type { OpsAutonomyState } from "./ops-ui.ts";
import { canDispatchManagedResearchLoop } from "./research-autonomy-kernel.ts";
import { clearOpsBranchCache, type OpsSnapshot, type OpsWorkerBranchDetail } from "./ops-snapshot.ts";
import { enqueueVelocityBottleneckTasksOnSession } from "./post-landing-closure.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { captureQaVideoForTask } from "./qa-video-capture.ts";
import { type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { drainPendingSessionBottlenecksOnSession } from "./session-bottleneck.ts";
import { drainConsolidationOpportunitiesOnSession } from "./consolidator.ts";
import { backfillMissingTaskProvenanceOnSession, queryTaskProvenance } from "./work-provenance.ts";
import { enqueueMergeItem, enqueueWorkTask, queryRows } from "./work-queue.ts";
import { computeZeroPromptClosurePct } from "./ops-autonomy-kernel.ts";

export interface OpsZeroClickTickReport {
  readonly backfilledProvenanceTasks?: readonly string[] | undefined;
  readonly capturedQaVideos: readonly string[];
  readonly enqueuedConsolidationTasks?: readonly string[] | undefined;
  readonly enqueuedGoalTasks: readonly string[];
  readonly enqueuedOrphanBranches: readonly string[];
  readonly enqueuedSessionBottlenecks: readonly string[];
  readonly enqueuedVelocityTasks: readonly string[];
  readonly prunedBranches: readonly string[];
  readonly prunedMergeItems: number;
}

export const DEFAULT_ZERO_CLICK_TICK_COOLDOWN_MS: number = 30_000;

export const DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS: number = 300_000;

export const MAX_AUTO_GOAL_TASKS_PER_TICK: number = 2;

export const AUTONOMOUS_CHORE_BUTTON_ACTIONS: readonly string[] = ["archive-run", "auto-resolve-branch", "capture-qa-video", "compact-db", "discard-research-branch", "dismiss-merge-item", "enqueue-research-merge", "hill-climb-goal", "optimize-iteration-bottleneck", "promote-candidate", "prune-branch", "prune-closed-merge-items", "queue-branch", "queue-scout-lead", "requeue-merge-item", "reset-auto-drain-breaker", "retry-run", "run-inbox-research", "run-jaz-eval", "run-merge-queue", "run-research-cycle", "run-research-digest", "run-scout-harvest", "run-self-eval", "start-worker"];

export const HUMAN_INTENT_BUTTON_ACTIONS: readonly string[] = ["add-inbox-lead", "add-user-principle", "adopt-user-principle", "approve-brief", "approve-child", "approve-proposal", "approve-qa", "autofill-inbox-url", "board-ack", "board-post", "board-resolve", "demote-guardrail", "deny-child", "dismiss-user-principle", "enqueue-task", "expedite-task", "fail-qa", "goal-feedback", "post-board", "record-intent-signal", "reject-proposal", "release-task", "remove-inbox-lead", "stop-process", "take-conductor", "toggle-user-principle", "unexpedite-task", "upsert-goal"];

export const READONLY_NAV_BUTTON_ACTIONS: readonly string[] = ["board-eval", "board-eval-preset", "clear-toast", "select-live-worker", "select-process", "select-qa-item", "select-research-run", "select-run", "set-page", "set-page-size", "set-tab"];

const ZERO_CLICK_LAST_TICK_BY_STORE = new Map<string, number>();

const ZERO_CLICK_QA_ATTEMPTED_KEYS = new Set<string>();

/** Returns true iff an active measured goal currently lags its target and has zero active tasks working toward it. */
export const shouldAutoHillClimbGoal = (goalActive: boolean, directionCode: number, currentValue: number, targetValue: number, hasActiveGoalTask: boolean): boolean =>
  goalActive && !(hasActiveGoalTask) && (currentValue >= 0) && (((directionCode === 1) && (currentValue < targetValue)) || ((directionCode === -1) && (currentValue > targetValue)));

/** Returns true iff an awaiting_qa task is missing its QA walkthrough video and has not yet been attempted in this conductor lifecycle. */
export const shouldAutoCaptureQaVideo = (isAwaitingQa: boolean, hasExistingVideo: boolean, alreadyAttempted: boolean): boolean =>
  isAwaitingQa && !(hasExistingVideo) && !(alreadyAttempted);

/** Returns true iff a tripped auto-drain circuit breaker has waited past its self-recovery cooldown and should automatically reset and resume without human clicks. */
export const shouldAutoResetAutoDrainBreaker = (fastFailures: number, maxFailures: number, elapsedSinceTripMs: number, recoveryCooldownMs: number): boolean =>
  (maxFailures > 0) && (fastFailures >= maxFailures) && (recoveryCooldownMs >= 0) && (elapsedSinceTripMs >= recoveryCooldownMs);

/** Returns true iff queued human inbox research leads should dispatch immediately without clicking Research Now (non-positive daily/weekly caps mean uncapped subscription mode). */
export const shouldAutoDispatchInboxResearch = (queuedInboxCount: number, runningResearchCount: number, spentTodayCents: number, dailyCapCents: number, spentWeekCents: number, weeklyCapCents: number): boolean =>
  (queuedInboxCount > 0) && (runningResearchCount <= 0) && ((dailyCapCents <= 0) || (spentTodayCents < dailyCapCents)) && ((weeklyCapCents <= 0) || (spentWeekCents < weeklyCapCents));

/** Resolves effective auto-drain fast-failure counter with automatic self-recovery after DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS. */
export const resolveEffectiveAutoDrainFailures = (fastFailures: number, maxFailures: number, lastAutoDrainAtMs: number, nowMs: number): number =>
  shouldAutoResetAutoDrainBreaker(fastFailures, maxFailures, (nowMs - lastAutoDrainAtMs), DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS) ? 0 : fastFailures;

/** Evaluates the unified Mission Control research dispatch gate combining effective charter/yield-breaker allowance parity with self-recovering fast-crash exponential backoff. */
export const evaluateOpsResearchDispatchGate = (autoCfg: OpsAutonomyState, allowance: string, nowMs: number = Date.now()): boolean => {
  const lastCrashMs = autoCfg.lastResearchCrashAtMs ?? 0;
  const effFails = resolveEffectiveAutoDrainFailures((autoCfg.researchFastFailures ?? 0), DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES, lastCrashMs, nowMs);
  const retryCooldownMs = effFails > 0 ? computeAutoDrainRetryCooldownMs(30_000, effFails, DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS) : 0;
  const elapsedMs = lastCrashMs > 0 ? Math.max(0, (nowMs - lastCrashMs)) : retryCooldownMs;
  return canDispatchManagedResearchLoop(allowance, effFails, DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES, elapsedMs, retryCooldownMs);
};

/** Computes the effective merge-queue auto-land retry cooldown (30s -> 60s -> 120s), returning -1 while the self-recovering merge fast-crash breaker is tripped. */
export const computeOpsMergeLandCooldownMs = (autoCfg: OpsAutonomyState, nowMs: number = Date.now()): number => {
  const lastCrashMs = autoCfg.lastMergeCrashAtMs ?? 0;
  const effFails = resolveEffectiveAutoDrainFailures((autoCfg.mergeFastFailures ?? 0), DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES, lastCrashMs, nowMs);
  if (shouldTripAutoDrainCircuitBreaker(effFails, DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES)) {
    return -1;
  }
  return computeAutoDrainRetryCooldownMs(30_000, effFails, DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS);
};

/** Partitions every Mission Control button action type into autonomous_chore, human_intent, readonly_nav, or unknown. */
export const classifyOpsButtonActionType = (actionType: string): "autonomous_chore" | "human_intent" | "readonly_nav" | "unknown" => {
  if (AUTONOMOUS_CHORE_BUTTON_ACTIONS.includes(actionType)) {
    return "autonomous_chore";
  }
  if (HUMAN_INTENT_BUTTON_ACTIONS.includes(actionType)) {
    return "human_intent";
  }
  if (READONLY_NAV_BUTTON_ACTIONS.includes(actionType)) {
    return "readonly_nav";
  }
  return "unknown";
};

/** Runs all zero-click autonomous Conductor duties in one throttled cycle: velocity re-triggering, lagging goal hill-climbing, orphan branch queueing/pruning, closed rejected merge-item cleanup, and automatic Playwright QA video capture. */
export const reconcileOpsZeroClickAutonomyTick = async (repoRoot: string, storePath: string | undefined, snap: OpsSnapshot, nowMs: number = Date.now(), force = false, opsBaseUrl: string | undefined = undefined, authToken: string | undefined = undefined): Promise<OpsZeroClickTickReport> => {
  const effectiveStorePath = storePath ?? resolveSharedProjectDbPath(repoRoot);
  const lastTick = ZERO_CLICK_LAST_TICK_BY_STORE.get(effectiveStorePath) ?? 0;
  if (!(force) && ((nowMs - lastTick) < DEFAULT_ZERO_CLICK_TICK_COOLDOWN_MS)) {
    return { "backfilledProvenanceTasks": [], "capturedQaVideos": [], "enqueuedConsolidationTasks": [], "enqueuedGoalTasks": [], "enqueuedOrphanBranches": [], "enqueuedSessionBottlenecks": [], "enqueuedVelocityTasks": [], "prunedBranches": [], "prunedMergeItems": 0 };
  }
  ZERO_CLICK_LAST_TICK_BY_STORE.set(effectiveStorePath, nowMs);
  const backfilledProvenanceTasks = [] as string[];
  const enqueuedVelocityTasks = [] as string[];
  const enqueuedSessionBottlenecks = [] as string[];
  const enqueuedConsolidationTasks = [] as string[];
  const enqueuedGoalTasks = [] as string[];
  const enqueuedOrphanBranches = [] as string[];
  const prunedBranches = [] as string[];
  const capturedQaVideos = [] as string[];
  let prunedMergeItems: number = 0;
  try {
    const iterSummary = readIterationSpeedSummary(effectiveStorePath, 500);
    const velIds = await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (h: SharedQueueSessionHandle) => await enqueueVelocityBottleneckTasksOnSession(h.session, iterSummary)));
    for (const vid of velIds) {
      enqueuedVelocityTasks.push(vid);
    }
  } catch (_velErr) {
    undefined;
  }
  try {
    const sbDrain = await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (h: SharedQueueSessionHandle) => await drainPendingSessionBottlenecksOnSession(h.session, effectiveStorePath)));
    for (const sid of sbDrain.enqueuedTaskIds) {
      enqueuedSessionBottlenecks.push(sid);
    }
  } catch (_sbErr) {
    undefined;
  }
  try {
    const ccDrain = await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (h: SharedQueueSessionHandle) => await drainConsolidationOpportunitiesOnSession(h.session, repoRoot, 1, nowMs, force)));
    for (const cid of ccDrain.enqueuedTaskIds) {
      enqueuedConsolidationTasks.push(cid);
    }
  } catch (_ccErr) {
    undefined;
  }
  try {
    const provCount = snap.autonomyData?.provenanceRows?.length ?? 0;
    if ((snap.tasks.length > 0) && (provCount < snap.tasks.length)) {
      const bfIds = await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (h: SharedQueueSessionHandle) => await backfillMissingTaskProvenanceOnSession(h.session, snap.tasks, effectiveStorePath)));
      for (const bfId of bfIds) {
        backfilledProvenanceTasks.push(bfId);
      }
    }
  } catch (_bfErr) {
    undefined;
  }
  try {
    const goals = snap.autonomyData?.goals ?? ([] as readonly { readonly currentValue: number | null; readonly direction: string; readonly goalId: string; readonly metricName: string; readonly status: string; readonly targetValue: number; readonly title: string }[]);
    if (goals.length > 0) {
      await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (h: SharedQueueSessionHandle) => {
  const allTasks = await queryRows(h.session, ["query", ["work/task", "?id", "?_t", "?_m", "?status", "?at"]]);
  const provs = await queryTaskProvenance(h.session);
  const statusById = new Map<string, string>();
  for (const tr of allTasks) {
    statusById.set(String((tr["id"] ?? "")), String((tr["status"] ?? "")));
  }
  const activeGoals = new Set<string>();
  for (const pr of provs) {
    const st = statusById.get(pr.taskId) ?? "";
    if ((st.length > 0) && (st !== "done")) {
      activeGoals.add(pr.goalId);
    }
  }
  for (const g of goals) {
    if (enqueuedGoalTasks.length >= MAX_AUTO_GOAL_TASKS_PER_TICK) {
      break;
    }
    if ((g.goalId === "iteration-speed-fast") || (g.goalId === "iteration-landing-latency-sla") || (g.goalId === "power-density-100") || (g.goalId === "zero-dead-surface") || (g.goalId === "command-surface-parsimony-100") || (g.goalId === "zero-unjustified-scripts")) {
      continue;
    }
    const cur = (g.metricName === "zero_prompt_closure_pct") && (backfilledProvenanceTasks.length > 0) ? computeZeroPromptClosurePct(allTasks.length, provs.length) : (g.currentValue === null ? -1 : g.currentValue);
    const dirCode = g.direction === "down" ? -1 : 1;
    const slug = (normalizeBranchSlug(g.goalId)).slice(0, 28);
    const hillPrefix = `hill-${slug}`;
    let hasActive: boolean = activeGoals.has(g.goalId);
    let doneCount: number = 0;
    for (const tr of allTasks) {
      const rid = String((tr["id"] ?? ""));
      if ((rid !== hillPrefix) && !(rid.startsWith(`${hillPrefix}-r`))) {
        continue;
      }
      const st = String((tr["status"] ?? ""));
      if (st === "done") {
        doneCount += 1;
      } else {
        hasActive = true;
      }
    }
    if (!(shouldAutoHillClimbGoal((g.status === "active"), dirCode, cur, g.targetValue, hasActive))) {
      continue;
    }
    const nextId = doneCount === 0 ? hillPrefix : `${hillPrefix}-r${doneCount + 1}`;
    await enqueueWorkTask(h.session, { "createdAtMs": nowMs, "id": nextId, "magnitude": "M", "provenance": { "enqueuedBy": "ops-zero-click-conductor", "goalId": g.goalId, "originKind": "goal_optimization", "originRef": g.goalId, "rationale": `Zero-click conductor detected lagging goal ${g.goalId} (${g.metricName}=${cur} vs target ${g.targetValue})` }, "title": `Hill-climb goal ${g.goalId} (${g.metricName} ${cur} -> ${g.targetValue}): ${g.title} [qa:auto]` });
    enqueuedGoalTasks.push(nextId);
    activeGoals.add(g.goalId);
  }
}));
    }
  } catch (_goalErr) {
    undefined;
  }
  try {
    const details = snap.branches?.workerBranchDetails ?? ([] as readonly OpsWorkerBranchDetail[]);
    const doneTaskSlugs = new Set<string>();
    for (const tk of snap.tasks ?? []) {
      if (tk.status === "done") {
        doneTaskSlugs.add(normalizeBranchSlug(tk.id));
      }
    }
    const activeMergeSlugs = new Set<string>();
    for (const mi of snap.mergeItems ?? []) {
      if ((mi.status === "queued") || (mi.status === "testing") || (mi.status === "bisected")) {
        activeMergeSlugs.add(normalizeBranchSlug(mi.branch));
      }
    }
    const maxEpochBySlug = new Map<string, number>();
    for (const bdAll of details) {
      if (!(bdAll.branch.startsWith("worker/"))) {
        continue;
      }
      const slAll = normalizeBranchSlug(bdAll.branch);
      const epAll = extractBranchEpoch(bdAll.branch);
      const prevEp = maxEpochBySlug.get(slAll) ?? 0;
      if (epAll > prevEp) {
        maxEpochBySlug.set(slAll, epAll);
      }
    }
    const toQueue = [] as { readonly baseSha: string; readonly branch: string; readonly headSha: string; readonly id: string }[];
    const queuedSlugs = new Set<string>();
    for (const bd of details) {
      if (!(bd.branch.startsWith("worker/")) || (bd.status !== "orphan")) {
        continue;
      }
      const slug = normalizeBranchSlug(bd.branch);
      const ep = extractBranchEpoch(bd.branch);
      const maxEp = maxEpochBySlug.get(slug) ?? ep;
      const isSuperseded = (ep > 0) && (maxEp > ep);
      const isDone = doneTaskSlugs.has(slug);
      if ((bd.ahead === 0) || isSuperseded || isDone) {
        const delRes = gitExec(repoRoot, ["branch", "-D", bd.branch]);
        if (delRes.ok) {
          prunedBranches.push(bd.branch);
        }
      } else if (!(activeMergeSlugs.has(slug)) && !(queuedSlugs.has(slug))) {
        const baseSha = resolveGitSha(repoRoot, "main");
        const headSha = resolveGitSha(repoRoot, bd.branch);
        const subjRes = gitExec(repoRoot, ["log", "-1", "--format=%s", bd.branch]);
        const isPartialWip = subjRes.ok && (subjRes.stdout.trim()).startsWith("wip(worker):");
        if (!(isPartialWip) && (headSha.length > 0) && (headSha !== baseSha)) {
          queuedSlugs.add(slug);
          toQueue.push({ baseSha, "branch": bd.branch, headSha, "id": `mq-auto-${bd.branch.slice(7)}` });
        }
      }
    }
    if (toQueue.length > 0) {
      await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (h: SharedQueueSessionHandle) => {
  for (const q of toQueue) {
    await enqueueMergeItem(h.session, { "baseSha": q.baseSha, "branch": q.branch, "epoch": 1, "headSha": q.headSha, "id": q.id, "status": "queued" });
    enqueuedOrphanBranches.push(q.branch);
  }
}));
    }
    if ((prunedBranches.length > 0) || (enqueuedOrphanBranches.length > 0)) {
      clearOpsBranchCache();
    }
  } catch (_brErr) {
    undefined;
  }
  try {
    const closedIds = await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (h: SharedQueueSessionHandle) => {
  const baseRev = h.session.revision;
  const rows = await queryRows(h.session, ["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", "?status"]]);
  const mergedSet = new Set<string>();
  for (const r of rows) {
    if (String((r["status"] ?? "")) === "merged") {
      mergedSet.add(String((r["branch"] ?? "")));
    }
  }
  const retracts = [] as unknown[];
  for (const r of rows) {
    if (String((r["status"] ?? "")) !== "rejected") {
      continue;
    }
    const br = String((r["branch"] ?? ""));
    const isManaged = br.startsWith("worker/") || br.startsWith("research/auto/");
    const refCheck = gitExec(repoRoot, ["rev-parse", "--verify", `refs/heads/${br}`]);
    const brExists = (br.length > 0) && refCheck.ok;
    let cAhead: number = 0;
    if (brExists) {
      const cnt = gitExec(repoRoot, ["rev-list", "--count", `main..${br}`]);
      const parsed = cnt.ok ? Number.parseInt(cnt.stdout.trim(), 10) : 0;
      if (Number.isFinite(parsed) && (parsed > 0)) {
        cAhead = parsed;
      }
    }
    const cls = classifyRejectedMergeItem("rejected", isManaged, brExists, cAhead, mergedSet.has(br));
    if ((cls === "closed_gone") || (cls === "already_landed") || (cls === "superseded_merged")) {
      retracts.push(["retract", ["work/merge_item", ["quote", String((r["id"] ?? ""))], ["quote", br], ["quote", String((r["base_sha"] ?? ""))], ["quote", String((r["head_sha"] ?? ""))], Number((r["epoch"] ?? 1)), ["quote", "rejected"]]]);
    }
  }
  if (retracts.length > 0) {
    await Effect.runPromise(h.session.commit(["begin", ...(retracts)], { "expectedRevision": baseRev }));
  }
  return retracts.length;
}));
    prunedMergeItems = closedIds;
  } catch (_pruneErr) {
    undefined;
  }
  try {
    const qaPending = snap.alignment?.pendingQaItems ?? ([] as readonly OpsPendingQaItem[]);
    const qaMap = snap.autonomyData?.qaMediaByTask ?? ({  } as Readonly<Record<string, OpsQaMediaSummary>>);
    for (const qi of qaPending) {
      const tid = qi.taskId;
      const key = `${effectiveStorePath}:${tid}`;
      const media = qaMap[tid];
      const hasVid = (media !== undefined) && (media.videoUrl !== undefined) && (media.videoUrl.length > 0);
      if (!(shouldAutoCaptureQaVideo(true, hasVid, ZERO_CLICK_QA_ATTEMPTED_KEYS.has(key)))) {
        continue;
      }
      ZERO_CLICK_QA_ATTEMPTED_KEYS.add(key);
      await withSharedQueueRetry(repoRoot, effectiveStorePath, (async (h: SharedQueueSessionHandle) => await captureQaVideoForTask(h.session, { authToken, "commitSha": (qi.commitSha ?? "HEAD"), "epoch": (qi.epoch ?? 1), opsBaseUrl, repoRoot, "storePath": effectiveStorePath, "surface": (qi.surface ?? "ui"), "taskId": tid, "touchedSummary": ((qi.blogPath || qi.touchedSummary) ?? "") })));
      capturedQaVideos.push(tid);
      break;
    }
  } catch (_qaErr) {
    undefined;
  }
  return { backfilledProvenanceTasks, capturedQaVideos, enqueuedConsolidationTasks, enqueuedGoalTasks, enqueuedOrphanBranches, enqueuedSessionBottlenecks, enqueuedVelocityTasks, prunedBranches, prunedMergeItems };
};
