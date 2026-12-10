/**
 * Zero-click autonomous Mission Control conductor loops: post-completion velocity re-triggering, lagging active goal hill-climbing, automatic QA video capture, circuit-breaker self-recovery, orphan branch/closed merge-item hygiene, immediate reactive inbox research dispatch, and incremental Lion-workspace trace-memory distillation with secret scrubbing and chronological supersedes drift evaluation.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import {
  collectRedactionSecrets,
  redactDiagnosticText,
} from "@lionlang/agent/diagnostics";
import {
  type LionRuntimeSession,
  MEMORY_SURFACE_SCHEMA_FORMS,
} from "@lionlang/cli/runtime";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { Effect } from "effect";
import {
  ingestTraceText,
  redactTraceText,
  TRACE_SCHEMA_FORMS,
} from "../../cli/src/trace-ingest.ts";
import { drainConsolidationOpportunitiesOnSession } from "./consolidator.ts";
import { gitExec } from "./hot-reload.ts";
import { readIterationSpeedSummary } from "./iteration-speed-telemetry.ts";
import { resolveGitSha } from "./merge-queue-cli-helpers.ts";
import {
  extractBranchEpoch,
  normalizeBranchSlug,
} from "./merge-queue-recovery.ts";
import type { OpsLiveQaItem } from "./ops-alignment.ts";
import type { OpsQaMediaSummary } from "./ops-autonomy-data.ts";
import { computeZeroPromptClosurePct } from "./ops-autonomy-kernel.ts";
import {
  classifyRejectedMergeItem,
  computeAutoDrainRetryCooldownMs,
  DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES,
  shouldTripAutoDrainCircuitBreaker,
} from "./ops-kernel.ts";
import {
  clearOpsBranchCache,
  type OpsSnapshot,
  type OpsWorkerBranchDetail,
} from "./ops-snapshot.ts";
import type { OpsAutonomyState } from "./ops-ui.ts";
import { enqueueVelocityBottleneckTasksOnSession } from "./post-landing-closure.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { captureQaVideoForTask } from "./qa-video-capture.ts";
import {
  type SharedQueueSessionHandle,
  withSharedQueueRetry,
} from "./queue-cli.ts";
import { canDispatchManagedResearchLoop } from "./research-autonomy-kernel.ts";
import { drainPendingSessionBottlenecksOnSession } from "./session-bottleneck.ts";
import {
  backfillMissingTaskProvenanceOnSession,
  queryTaskProvenance,
} from "./work-provenance.ts";
import { enqueueMergeItem, enqueueWorkTask, queryRows } from "./work-queue.ts";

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
  readonly traceMemoryDistillation?:
    | OpsTraceMemoryDistillationReport
    | undefined;
}

export interface TraceUserDirective {
  readonly domain: string;
  readonly runId: string;
  readonly stance: string;
  readonly ts: number;
  readonly turnId: string;
}

export interface TraceSupersedesEdge {
  readonly domain: string;
  readonly newerStance: string;
  readonly newerTs: number;
  readonly newerTurnId: string;
  readonly olderStance: string;
  readonly olderTs: number;
  readonly olderTurnId: string;
}

export interface TraceSupersedesDriftReport {
  readonly activeIntents: Readonly<Record<string, string>>;
  readonly ambiguousDomains: readonly string[];
  readonly driftDetected: boolean;
  readonly naiveContradictionDomains: readonly string[];
  readonly reversals: readonly TraceSupersedesEdge[];
  readonly supersededCount: number;
}

export interface OpsTraceMemoryDistillationOptions {
  readonly antigravityBrainDirs?: readonly string[] | undefined;
  readonly extraSecrets?: readonly string[] | undefined;
  readonly force?: boolean | undefined;
  readonly lionTraceDirs?: readonly string[] | undefined;
  readonly maxBytesPerFile?: number | undefined;
  readonly maxFilesPerTick?: number | undefined;
  readonly nowMs?: number | undefined;
}

export interface OpsTraceMemoryDistillationReport {
  readonly drift: TraceSupersedesDriftReport;
  readonly ingestedRunIds: readonly string[];
  readonly persistedLessonIds: readonly string[];
  readonly scrubbedRedactions: number;
  readonly skippedAlreadyIngested: number;
  readonly skippedContaminated: number;
  readonly skippedNonLion: number;
}

export const DEFAULT_ZERO_CLICK_TICK_COOLDOWN_MS: number = 30_000;

export const DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS: number = 300_000;

export const MAX_AUTO_GOAL_TASKS_PER_TICK: number = 2;

export const AUTONOMOUS_CHORE_BUTTON_ACTIONS: readonly string[] = [
  "archive-run",
  "auto-resolve-branch",
  "capture-qa-video",
  "compact-db",
  "discard-research-branch",
  "dismiss-merge-item",
  "enqueue-research-merge",
  "hill-climb-goal",
  "optimize-iteration-bottleneck",
  "promote-candidate",
  "prune-branch",
  "prune-closed-merge-items",
  "queue-branch",
  "queue-scout-lead",
  "requeue-merge-item",
  "reset-auto-drain-breaker",
  "retry-run",
  "run-inbox-research",
  "run-jaz-eval",
  "run-merge-queue",
  "run-research-cycle",
  "run-research-digest",
  "run-scout-harvest",
  "run-self-eval",
  "start-worker",
];

export const HUMAN_INTENT_BUTTON_ACTIONS: readonly string[] = [
  "add-inbox-lead",
  "add-user-principle",
  "adopt-user-principle",
  "approve-brief",
  "approve-child",
  "approve-proposal",
  "autofill-inbox-url",
  "board-ack",
  "board-post",
  "board-resolve",
  "demote-guardrail",
  "deny-child",
  "dismiss-user-principle",
  "enqueue-task",
  "expedite-task",
  "flag-task",
  "goal-feedback",
  "post-board",
  "record-intent-signal",
  "reject-proposal",
  "release-task",
  "remove-inbox-lead",
  "stop-process",
  "take-conductor",
  "toggle-user-principle",
  "unexpedite-task",
  "upsert-goal",
];

export const READONLY_NAV_BUTTON_ACTIONS: readonly string[] = [
  "board-eval",
  "board-eval-preset",
  "clear-toast",
  "select-live-worker",
  "select-process",
  "select-qa-item",
  "select-research-run",
  "select-run",
  "set-page",
  "set-page-size",
  "set-tab",
];

const ZERO_CLICK_LAST_TICK_BY_STORE = new Map<string, number>();

const ZERO_CLICK_QA_ATTEMPTED_KEYS = new Set<string>();

export const MAX_TRACE_FILES_PER_DISTILL_TICK: number = 12;

export const DEFAULT_TRACE_DISTILL_MAX_BYTES: number = 262_144;

export const TRACE_INTENT_DRIFT_SCHEMA_FORMS: readonly unknown[] = [
  [
    "relation",
    "user_directive",
    ["domain", "stance", "ts", "turn_id"],
    { certified: true, key: ["domain", "stance", "ts"] },
  ],
  [
    "relation",
    "trace_intent_drift",
    [
      "domain",
      "current_stance",
      "superseded_count",
      "drift_detected",
      "ambiguous",
      "evaluated_at_ms",
    ],
    { certified: true, key: ["domain"] },
  ],
];

const ZERO_CLICK_TRACE_FILE_FINGERPRINTS = new Map<string, string>();

const LION_WORKSPACE_ANCHORS: readonly string[] = [
  "@lionlang/",
  "specs/metrics/",
  "specs/core/",
  "specs/agent/",
  "packages/metrics/",
  "packages/agent/",
  "packages/core/",
  "packages/cli/",
  "packages/rex/",
  "ops-zero-click-autonomy",
  "bun run extract",
  "Mission Control",
  "worker://",
];

const RESIDUAL_TRACE_SECRET_RE: RegExp =
  /\bsk-[A-Za-z0-9_-]{20,}|\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}|\bAKIA[0-9A-Z]{16}\b|\bxox[abprs]-[A-Za-z0-9-]{10,}|\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|\bbearer\s+[A-Za-z0-9._~+/=-]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/i;

/** Returns `<branch>@<headSha>` for every rejected merge item. A branch whose current head is in this set has already failed the merge queue at that exact head, so re-queueing it unchanged would only fail again; it is retried after its head moves (a reconcile or repair commit). */
export const collectRejectedBranchHeads = (
  items: readonly {
    readonly branch: string;
    readonly headSha: string;
    readonly status: string;
  }[]
): ReadonlySet<string> => {
  const out = new Set<string>();
  for (const mi of items) {
    if (mi.status === "rejected") {
      out.add(`${mi.branch}@${mi.headSha}`);
    }
  }
  return out;
};

/** Returns true iff an active measured goal currently lags its target and has zero active tasks working toward it. */
export const shouldAutoHillClimbGoal = (
  goalActive: boolean,
  directionCode: number,
  currentValue: number,
  targetValue: number,
  hasActiveGoalTask: boolean
): boolean =>
  goalActive &&
  !hasActiveGoalTask &&
  currentValue >= 0 &&
  ((directionCode === 1 && currentValue < targetValue) ||
    (directionCode === -1 && currentValue > targetValue));

/** Returns true iff a landed live-QA task is missing its QA walkthrough video and has not yet been attempted in this conductor lifecycle. */
export const shouldAutoCaptureQaVideo = (
  isLiveQaLanding: boolean,
  hasExistingVideo: boolean,
  alreadyAttempted: boolean
): boolean => isLiveQaLanding && !hasExistingVideo && !alreadyAttempted;

/** Returns true iff a tripped auto-drain circuit breaker has waited past its self-recovery cooldown and should automatically reset and resume without human clicks. */
export const shouldAutoResetAutoDrainBreaker = (
  fastFailures: number,
  maxFailures: number,
  elapsedSinceTripMs: number,
  recoveryCooldownMs: number
): boolean =>
  maxFailures > 0 &&
  fastFailures >= maxFailures &&
  recoveryCooldownMs >= 0 &&
  elapsedSinceTripMs >= recoveryCooldownMs;

/** Returns true iff queued human inbox research leads should dispatch immediately without clicking Research Now (non-positive daily/weekly caps mean uncapped subscription mode). */
export const shouldAutoDispatchInboxResearch = (
  queuedInboxCount: number,
  runningResearchCount: number,
  spentTodayCents: number,
  dailyCapCents: number,
  spentWeekCents: number,
  weeklyCapCents: number
): boolean =>
  queuedInboxCount > 0 &&
  runningResearchCount <= 0 &&
  (dailyCapCents <= 0 || spentTodayCents < dailyCapCents) &&
  (weeklyCapCents <= 0 || spentWeekCents < weeklyCapCents);

/** Resolves effective auto-drain fast-failure counter with automatic self-recovery after DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS. */
export const resolveEffectiveAutoDrainFailures = (
  fastFailures: number,
  maxFailures: number,
  lastAutoDrainAtMs: number,
  nowMs: number
): number =>
  shouldAutoResetAutoDrainBreaker(
    fastFailures,
    maxFailures,
    nowMs - lastAutoDrainAtMs,
    DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS
  )
    ? 0
    : fastFailures;

/** Evaluates the unified Mission Control research dispatch gate combining effective charter/yield-breaker allowance parity with self-recovering fast-crash exponential backoff. */
export const evaluateOpsResearchDispatchGate = (
  autoCfg: OpsAutonomyState,
  allowance: string,
  nowMs: number = Date.now()
): boolean => {
  const lastCrashMs = autoCfg.lastResearchCrashAtMs ?? 0;
  const effFails = resolveEffectiveAutoDrainFailures(
    autoCfg.researchFastFailures ?? 0,
    DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES,
    lastCrashMs,
    nowMs
  );
  const retryCooldownMs =
    effFails > 0
      ? computeAutoDrainRetryCooldownMs(
          30_000,
          effFails,
          DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS
        )
      : 0;
  const elapsedMs =
    lastCrashMs > 0 ? Math.max(0, nowMs - lastCrashMs) : retryCooldownMs;
  return canDispatchManagedResearchLoop(
    allowance,
    effFails,
    DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES,
    elapsedMs,
    retryCooldownMs
  );
};

/** Computes the effective merge-queue auto-land retry cooldown (30s -> 60s -> 120s), returning -1 while the self-recovering merge fast-crash breaker is tripped. */
export const computeOpsMergeLandCooldownMs = (
  autoCfg: OpsAutonomyState,
  nowMs: number = Date.now()
): number => {
  const lastCrashMs = autoCfg.lastMergeCrashAtMs ?? 0;
  const effFails = resolveEffectiveAutoDrainFailures(
    autoCfg.mergeFastFailures ?? 0,
    DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES,
    lastCrashMs,
    nowMs
  );
  if (
    shouldTripAutoDrainCircuitBreaker(
      effFails,
      DEFAULT_AUTO_DRAIN_MAX_FAST_FAILURES
    )
  ) {
    return -1;
  }
  return computeAutoDrainRetryCooldownMs(
    30_000,
    effFails,
    DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS
  );
};

/** Partitions every Mission Control button action type into autonomous_chore, human_intent, readonly_nav, or unknown. */
export const classifyOpsButtonActionType = (
  actionType: string
): "autonomous_chore" | "human_intent" | "readonly_nav" | "unknown" => {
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
export const reconcileOpsZeroClickAutonomyTick = async (
  repoRoot: string,
  storePath: string | undefined,
  snap: OpsSnapshot,
  nowMs: number = Date.now(),
  force = false,
  opsBaseUrl: string | undefined = undefined,
  authToken: string | undefined = undefined
): Promise<OpsZeroClickTickReport> => {
  const effectiveStorePath = storePath ?? resolveSharedProjectDbPath(repoRoot);
  const lastTick = ZERO_CLICK_LAST_TICK_BY_STORE.get(effectiveStorePath) ?? 0;
  if (!force && nowMs - lastTick < DEFAULT_ZERO_CLICK_TICK_COOLDOWN_MS) {
    return {
      backfilledProvenanceTasks: [],
      capturedQaVideos: [],
      enqueuedConsolidationTasks: [],
      enqueuedGoalTasks: [],
      enqueuedOrphanBranches: [],
      enqueuedSessionBottlenecks: [],
      enqueuedVelocityTasks: [],
      prunedBranches: [],
      prunedMergeItems: 0,
    };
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
  let prunedMergeItems = 0;
  let traceMemoryDistillation: OpsTraceMemoryDistillationReport | undefined;
  try {
    const iterSummary = readIterationSpeedSummary(effectiveStorePath, 500);
    const velIds = await withSharedQueueRetry(
      repoRoot,
      effectiveStorePath,
      async (h: SharedQueueSessionHandle) =>
        await enqueueVelocityBottleneckTasksOnSession(h.session, iterSummary)
    );
    for (const vid of velIds) {
      enqueuedVelocityTasks.push(vid);
    }
  } catch (_velErr) {
    undefined;
  }
  try {
    const sbDrain = await withSharedQueueRetry(
      repoRoot,
      effectiveStorePath,
      async (h: SharedQueueSessionHandle) =>
        await drainPendingSessionBottlenecksOnSession(
          h.session,
          effectiveStorePath
        )
    );
    for (const sid of sbDrain.enqueuedTaskIds) {
      enqueuedSessionBottlenecks.push(sid);
    }
  } catch (_sbErr) {
    undefined;
  }
  try {
    const ccDrain = await withSharedQueueRetry(
      repoRoot,
      effectiveStorePath,
      async (h: SharedQueueSessionHandle) =>
        await drainConsolidationOpportunitiesOnSession(
          h.session,
          repoRoot,
          1,
          nowMs,
          force
        )
    );
    for (const cid of ccDrain.enqueuedTaskIds) {
      enqueuedConsolidationTasks.push(cid);
    }
  } catch (_ccErr) {
    undefined;
  }
  try {
    const provCount = snap.autonomyData?.provenanceRows?.length ?? 0;
    if (snap.tasks.length > 0 && provCount < snap.tasks.length) {
      const bfIds = await withSharedQueueRetry(
        repoRoot,
        effectiveStorePath,
        async (h: SharedQueueSessionHandle) =>
          await backfillMissingTaskProvenanceOnSession(
            h.session,
            snap.tasks,
            effectiveStorePath
          )
      );
      for (const bfId of bfIds) {
        backfilledProvenanceTasks.push(bfId);
      }
    }
  } catch (_bfErr) {
    undefined;
  }
  try {
    const goals =
      snap.autonomyData?.goals ??
      ([] as readonly {
        readonly currentValue: number | null;
        readonly direction: string;
        readonly goalId: string;
        readonly metricName: string;
        readonly status: string;
        readonly targetValue: number;
        readonly title: string;
      }[]);
    if (goals.length > 0) {
      await withSharedQueueRetry(
        repoRoot,
        effectiveStorePath,
        async (h: SharedQueueSessionHandle) => {
          const allTasks = await queryRows(h.session, [
            "query",
            ["work/task", "?id", "?_t", "?_m", "?status", "?at"],
          ]);
          const provs = await queryTaskProvenance(h.session);
          const statusById = new Map<string, string>();
          for (const tr of allTasks) {
            statusById.set(String(tr["id"] ?? ""), String(tr["status"] ?? ""));
          }
          const activeGoals = new Set<string>();
          for (const pr of provs) {
            const st = statusById.get(pr.taskId) ?? "";
            if (st.length > 0 && st !== "done") {
              activeGoals.add(pr.goalId);
            }
          }
          for (const g of goals) {
            if (enqueuedGoalTasks.length >= MAX_AUTO_GOAL_TASKS_PER_TICK) {
              break;
            }
            if (
              g.goalId === "iteration-speed-fast" ||
              g.goalId === "iteration-landing-latency-sla" ||
              g.goalId === "power-density-100" ||
              g.goalId === "zero-dead-surface" ||
              g.goalId === "command-surface-parsimony-100" ||
              g.goalId === "zero-unjustified-scripts"
            ) {
              continue;
            }
            const cur =
              g.metricName === "zero_prompt_closure_pct" &&
              backfilledProvenanceTasks.length > 0
                ? computeZeroPromptClosurePct(allTasks.length, provs.length)
                : g.currentValue === null
                  ? -1
                  : g.currentValue;
            const dirCode = g.direction === "down" ? -1 : 1;
            const slug = normalizeBranchSlug(g.goalId).slice(0, 28);
            const hillPrefix = `hill-${slug}`;
            let hasActive: boolean = activeGoals.has(g.goalId);
            let doneCount = 0;
            for (const tr of allTasks) {
              const rid = String(tr["id"] ?? "");
              if (rid !== hillPrefix && !rid.startsWith(`${hillPrefix}-r`)) {
                continue;
              }
              const st = String(tr["status"] ?? "");
              if (st === "done") {
                doneCount += 1;
              } else {
                hasActive = true;
              }
            }
            if (
              !shouldAutoHillClimbGoal(
                g.status === "active",
                dirCode,
                cur,
                g.targetValue,
                hasActive
              )
            ) {
              continue;
            }
            const nextId =
              doneCount === 0 ? hillPrefix : `${hillPrefix}-r${doneCount + 1}`;
            await enqueueWorkTask(h.session, {
              createdAtMs: nowMs,
              id: nextId,
              magnitude: "M",
              provenance: {
                enqueuedBy: "ops-zero-click-conductor",
                goalId: g.goalId,
                originKind: "goal_optimization",
                originRef: g.goalId,
                rationale: `Zero-click conductor detected lagging goal ${g.goalId} (${g.metricName}=${cur} vs target ${g.targetValue})`,
              },
              title: `Hill-climb goal ${g.goalId} (${g.metricName} ${cur} -> ${g.targetValue}): ${g.title} [qa:auto]`,
            });
            enqueuedGoalTasks.push(nextId);
            activeGoals.add(g.goalId);
          }
        }
      );
    }
  } catch (_goalErr) {
    undefined;
  }
  try {
    const details =
      snap.branches?.workerBranchDetails ??
      ([] as readonly OpsWorkerBranchDetail[]);
    const doneTaskSlugs = new Set<string>();
    for (const tk of snap.tasks ?? []) {
      if (tk.status === "done") {
        doneTaskSlugs.add(normalizeBranchSlug(tk.id));
      }
    }
    const activeMergeSlugs = new Set<string>();
    for (const mi of snap.mergeItems ?? []) {
      if (
        mi.status === "queued" ||
        mi.status === "testing" ||
        mi.status === "bisected"
      ) {
        activeMergeSlugs.add(normalizeBranchSlug(mi.branch));
      }
    }
    const rejectedHeads = collectRejectedBranchHeads(snap.mergeItems ?? []);
    const maxEpochBySlug = new Map<string, number>();
    for (const bdAll of details) {
      if (!bdAll.branch.startsWith("worker/")) {
        continue;
      }
      const slAll = normalizeBranchSlug(bdAll.branch);
      const epAll = extractBranchEpoch(bdAll.branch);
      const prevEp = maxEpochBySlug.get(slAll) ?? 0;
      if (epAll > prevEp) {
        maxEpochBySlug.set(slAll, epAll);
      }
    }
    const toQueue = [] as {
      readonly baseSha: string;
      readonly branch: string;
      readonly headSha: string;
      readonly id: string;
    }[];
    const queuedSlugs = new Set<string>();
    for (const bd of details) {
      if (!bd.branch.startsWith("worker/") || bd.status !== "orphan") {
        continue;
      }
      const slug = normalizeBranchSlug(bd.branch);
      const ep = extractBranchEpoch(bd.branch);
      const maxEp = maxEpochBySlug.get(slug) ?? ep;
      const isSuperseded = ep > 0 && maxEp > ep;
      const isDone = doneTaskSlugs.has(slug);
      if (bd.ahead === 0 || isSuperseded || isDone) {
        const delRes = gitExec(repoRoot, ["branch", "-D", bd.branch]);
        if (delRes.ok) {
          prunedBranches.push(bd.branch);
        }
      } else if (!(activeMergeSlugs.has(slug) || queuedSlugs.has(slug))) {
        const baseSha = resolveGitSha(repoRoot, "main");
        const headSha = resolveGitSha(repoRoot, bd.branch);
        const subjRes = gitExec(repoRoot, [
          "log",
          "-1",
          "--format=%s",
          bd.branch,
        ]);
        const isPartialWip =
          subjRes.ok && subjRes.stdout.trim().startsWith("wip(worker):");
        if (
          !isPartialWip &&
          headSha.length > 0 &&
          headSha !== baseSha &&
          !rejectedHeads.has(`${bd.branch}@${headSha}`)
        ) {
          queuedSlugs.add(slug);
          toQueue.push({
            baseSha,
            branch: bd.branch,
            headSha,
            id: `mq-auto-${bd.branch.slice(7)}`,
          });
        }
      }
    }
    if (toQueue.length > 0) {
      await withSharedQueueRetry(
        repoRoot,
        effectiveStorePath,
        async (h: SharedQueueSessionHandle) => {
          for (const q of toQueue) {
            await enqueueMergeItem(h.session, {
              baseSha: q.baseSha,
              branch: q.branch,
              epoch: 1,
              headSha: q.headSha,
              id: q.id,
              status: "queued",
            });
            enqueuedOrphanBranches.push(q.branch);
          }
        }
      );
    }
    if (prunedBranches.length > 0 || enqueuedOrphanBranches.length > 0) {
      clearOpsBranchCache();
    }
  } catch (_brErr) {
    undefined;
  }
  try {
    const closedIds = await withSharedQueueRetry(
      repoRoot,
      effectiveStorePath,
      async (h: SharedQueueSessionHandle) => {
        const baseRev = h.session.revision;
        const rows = await queryRows(h.session, [
          "query",
          [
            "work/merge_item",
            "?id",
            "?branch",
            "?base_sha",
            "?head_sha",
            "?epoch",
            "?status",
          ],
        ]);
        const mergedSet = new Set<string>();
        for (const r of rows) {
          if (String(r["status"] ?? "") === "merged") {
            mergedSet.add(String(r["branch"] ?? ""));
          }
        }
        const retracts = [] as unknown[];
        for (const r of rows) {
          if (String(r["status"] ?? "") !== "rejected") {
            continue;
          }
          const br = String(r["branch"] ?? "");
          const isManaged =
            br.startsWith("worker/") || br.startsWith("research/auto/");
          const refCheck = gitExec(repoRoot, [
            "rev-parse",
            "--verify",
            `refs/heads/${br}`,
          ]);
          const brExists = br.length > 0 && refCheck.ok;
          let cAhead = 0;
          if (brExists) {
            const cnt = gitExec(repoRoot, [
              "rev-list",
              "--count",
              `main..${br}`,
            ]);
            const parsed = cnt.ok ? Number.parseInt(cnt.stdout.trim(), 10) : 0;
            if (Number.isFinite(parsed) && parsed > 0) {
              cAhead = parsed;
            }
          }
          const cls = classifyRejectedMergeItem(
            "rejected",
            isManaged,
            brExists,
            cAhead,
            mergedSet.has(br)
          );
          if (
            cls === "closed_gone" ||
            cls === "already_landed" ||
            cls === "superseded_merged"
          ) {
            retracts.push([
              "retract",
              [
                "work/merge_item",
                ["quote", String(r["id"] ?? "")],
                ["quote", br],
                ["quote", String(r["base_sha"] ?? "")],
                ["quote", String(r["head_sha"] ?? "")],
                Number(r["epoch"] ?? 1),
                ["quote", "rejected"],
              ],
            ]);
          }
        }
        if (retracts.length > 0) {
          await Effect.runPromise(
            h.session.commit(["begin", ...retracts], {
              expectedRevision: baseRev,
            })
          );
        }
        return retracts.length;
      }
    );
    prunedMergeItems = closedIds;
  } catch (_pruneErr) {
    undefined;
  }
  try {
    const qaPending =
      snap.alignment?.liveQaItems ?? ([] as readonly OpsLiveQaItem[]);
    const qaMap =
      snap.autonomyData?.qaMediaByTask ??
      ({} as Readonly<Record<string, OpsQaMediaSummary>>);
    for (const qi of qaPending) {
      const tid = qi.taskId;
      const key = `${effectiveStorePath}:${tid}`;
      const media = qaMap[tid];
      const hasVid =
        media !== undefined &&
        media.videoUrl !== undefined &&
        media.videoUrl.length > 0;
      if (
        !shouldAutoCaptureQaVideo(
          true,
          hasVid,
          ZERO_CLICK_QA_ATTEMPTED_KEYS.has(key)
        )
      ) {
        continue;
      }
      ZERO_CLICK_QA_ATTEMPTED_KEYS.add(key);
      await withSharedQueueRetry(
        repoRoot,
        effectiveStorePath,
        async (h: SharedQueueSessionHandle) =>
          await captureQaVideoForTask(h.session, {
            authToken,
            commitSha: qi.commitSha ?? "HEAD",
            epoch: qi.epoch ?? 1,
            opsBaseUrl,
            repoRoot,
            storePath: effectiveStorePath,
            surface: qi.surface ?? "ui",
            taskId: tid,
            touchedSummary: (qi.blogPath || qi.touchedSummary) ?? "",
          })
      );
      capturedQaVideos.push(tid);
      break;
    }
  } catch (_qaErr) {
    undefined;
  }
  try {
    traceMemoryDistillation = await withSharedQueueRetry(
      repoRoot,
      effectiveStorePath,
      async (h: SharedQueueSessionHandle) =>
        await distillTraceMemoryOnSession(h.session, repoRoot, { force, nowMs })
    );
  } catch (_tmErr) {
    undefined;
  }
  return {
    backfilledProvenanceTasks,
    capturedQaVideos,
    enqueuedConsolidationTasks,
    enqueuedGoalTasks,
    enqueuedOrphanBranches,
    enqueuedSessionBottlenecks,
    enqueuedVelocityTasks,
    prunedBranches,
    prunedMergeItems,
    traceMemoryDistillation,
  };
};

/** Returns true iff a trace belongs to a Lion workspace, has not already been ingested at its current hash, contains substantive turns, and passed contamination screening. */
export const shouldIngestAutonomousTrace = (
  isLionWorkspace: boolean,
  alreadyIngested: boolean,
  hasSubstantiveTurns: boolean,
  isContaminated: boolean
): boolean =>
  isLionWorkspace && !alreadyIngested && hasSubstantiveTurns && !isContaminated;

/** Returns true iff an older user directive is strictly chronologically superseded by a newer directive with a different stance in the same domain. */
export const isDirectiveSupersededByTimestamp = (
  olderTs: number,
  newerTs: number,
  sameStance: boolean
): boolean => olderTs < newerTs && !sameStance;

/** Returns true iff a distilled trace lesson may be persisted automatically without human approval clicks: strictly Lion-workspace, cleanly scrubbed of secrets, non-empty, and uncontaminated. */
export const shouldAutoPersistDistilledTraceLesson = (
  isLionWorkspace: boolean,
  scrubbedClean: boolean,
  hasLessonText: boolean,
  isContaminated: boolean
): boolean =>
  isLionWorkspace && scrubbedClean && hasLessonText && !isContaminated;

/** Unconditionally scrubs API keys, bearer tokens, JWTs, private keys, env secrets, and home paths from raw trace text and verifies zero residual secret patterns remain. */
export const scrubTraceSecrets = (
  rawText: string,
  extraSecrets: readonly string[] = []
): {
  readonly clean: boolean;
  readonly redactionCount: number;
  readonly scrubbed: string;
} => {
  const secrets = collectRedactionSecrets(process.env, extraSecrets);
  const pass1 = redactDiagnosticText(rawText, { secrets });
  const scrubbed = redactTraceText(pass1);
  const matches = scrubbed.match(/\[REDACTED\]/g);
  const redactionCount = matches === null ? 0 : matches.length;
  const clean = !RESIDUAL_TRACE_SECRET_RE.test(scrubbed);
  return { clean, redactionCount, scrubbed };
};

/** Fail-closed privacy filter verifying a trace belongs to a Lion workspace: rejects traces whose Active Workspaces exclude Lion and ignores non-Lion prose without concrete Lion codebase anchors. */
export const isLionWorkspaceTrace = (
  rawText: string,
  repoRoot: string,
  sourceKind: "antigravity" | "lion_agent" = "antigravity"
): boolean => {
  const normRoot = resolve(repoRoot);
  const normTmp = resolve(tmpdir());
  const isTmpRepo =
    normRoot.startsWith(normTmp) ||
    normRoot.startsWith("/tmp/") ||
    normRoot.startsWith("/var/folders/") ||
    normRoot.startsWith("/private/var/folders/");
  const wsIdx = rawText.indexOf("Active Workspaces:");
  if (wsIdx >= 0) {
    const wsLines = rawText.slice(wsIdx, wsIdx + 1200).split("\n");
    let listedCount = 0;
    let matched = false;
    let i = 1;
    while (i < wsLines.length && i < 14) {
      const line = (wsLines[i] ?? "").trim();
      if (!line.startsWith("- ") && listedCount > 0) {
        break;
      }
      if (line.startsWith("- ")) {
        listedCount += 1;
        const wsPath = line.slice(2).trim();
        if (
          wsPath === normRoot ||
          wsPath.startsWith(`${normRoot}/`) ||
          normRoot.startsWith(`${wsPath}/`) ||
          (!isTmpRepo &&
            (wsPath.endsWith("/lion") ||
              wsPath.includes("/lion-worker-wt-") ||
              wsPath.includes("/lionlang")))
        ) {
          matched = true;
        }
      }
      i += 1;
    }
    if (listedCount > 0) {
      return matched;
    }
  }
  if (rawText.includes(normRoot)) {
    return true;
  }
  for (const anchor of LION_WORKSPACE_ANCHORS) {
    if (rawText.includes(anchor)) {
      return true;
    }
  }
  return (
    sourceKind === "lion_agent" &&
    rawText.includes("ATIF-v1.6") &&
    rawText.includes(basename(normRoot))
  );
};

/** Resolves default Antigravity brain trace directories (hermetic repo-local cache for temp test repos; ~/.gemini/antigravity/brain and ~/.gemini/antigravity-cli/brain for real checkouts). */
const resolveDefaultAntigravityBrainDirs = (
  repoRoot: string
): readonly string[] => {
  const normRoot = resolve(repoRoot);
  const normTmp = resolve(tmpdir());
  const isTmpRepo =
    normRoot.startsWith(normTmp) ||
    normRoot.startsWith("/tmp/") ||
    normRoot.startsWith("/var/folders/") ||
    normRoot.startsWith("/private/var/folders/");
  if (isTmpRepo) {
    return [join(normRoot, ".cache", "antigravity-brain")];
  }
  const home = homedir();
  return [
    join(home, ".gemini", "antigravity", "brain"),
    join(home, ".gemini", "antigravity-cli", "brain"),
  ];
};

/** Reads a trace file bounded by maxBytes while preserving the header workspace metadata and newest chronological tail turns. */
const readBoundedTraceFile = (filePath: string, maxBytes: number): string => {
  const raw = readFileSync(filePath, "utf8");
  if (raw.length <= maxBytes) {
    return raw;
  }
  const headLen = Math.min(4096, maxBytes / 2);
  const tailLen = maxBytes - headLen;
  return `${raw.slice(0, headLen)}\n${raw.slice(raw.length - tailLen)}`;
};

/** Parses numeric or ISO-8601 trace turn timestamps into epoch milliseconds with deterministic fallback. */
const parseTraceTimestampMs = (rawVal: unknown, fallback: number): number => {
  if (typeof rawVal === "number") {
    return Number.isFinite(rawVal) ? rawVal : fallback;
  }
  if (typeof rawVal === "string") {
    const parsed = Date.parse(rawVal);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
};

/** Unwraps Antigravity <USER_REQUEST> tags and strips trailing <ADDITIONAL_METADATA> blocks from a user turn. */
const unwrapTraceUserText = (text: string): string => {
  let s: string = text.trim();
  const reqStart = s.indexOf("<USER_REQUEST>");
  if (reqStart >= 0) {
    const reqEnd = s.indexOf("</USER_REQUEST>", reqStart);
    s = (
      reqEnd > reqStart
        ? s.slice(reqStart + 14, reqEnd)
        : s.slice(reqStart + 14)
    ).trim();
  }
  const metaIdx = s.indexOf("<ADDITIONAL_METADATA>");
  if (metaIdx >= 0) {
    s = s.slice(0, metaIdx).trim();
  }
  return s;
};

/** Extracts chronologically ordered substantive user turns from scrubbed Antigravity JSONL or Lion Agent ATIF-v1.6 transcripts. */
export const extractTraceUserTurns = (
  scrubbedText: string
): readonly {
  readonly content: string;
  readonly ts: number;
  readonly turnIdx: number;
}[] => {
  const turns = [] as {
    readonly content: string;
    readonly ts: number;
    readonly turnIdx: number;
  }[];
  const records = [] as Record<string, unknown>[];
  const trimmed = scrubbedText.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        Array.isArray((parsed as Record<string, unknown>)["steps"])
      ) {
        for (const st of (parsed as Record<string, unknown>)[
          "steps"
        ] as unknown[]) {
          if (typeof st === "object" && st !== null) {
            records.push(st as Record<string, unknown>);
          }
        }
      }
    } catch (_jsonErr) {
      undefined;
    }
  }
  if (records.length === 0) {
    for (const rawLine of scrubbedText.split("\n")) {
      const line = rawLine.trim();
      if (!line.startsWith("{")) {
        continue;
      }
      try {
        const obj = JSON.parse(line);
        if (typeof obj === "object" && obj !== null) {
          records.push(obj as Record<string, unknown>);
        }
      } catch (_lineErr) {
        undefined;
      }
    }
  }
  let idx = 0;
  for (const rec of records) {
    idx += 1;
    const role = String(
      rec["role"] ?? rec["type"] ?? rec["author"] ?? ""
    ).toLowerCase();
    if (role !== "user") {
      continue;
    }
    const msgObj = rec["message"];
    const rawBody =
      rec["content"] ??
      rec["text"] ??
      (typeof msgObj === "object" && msgObj !== null
        ? (msgObj as Record<string, unknown>)["content"]
        : "");
    const bodyStr =
      typeof rawBody === "string" ? unwrapTraceUserText(rawBody) : "";
    const lower = bodyStr.toLowerCase();
    if (
      bodyStr.length < 6 ||
      lower === "thanks" ||
      lower === "sounds good" ||
      lower === "continue"
    ) {
      continue;
    }
    const tsVal = parseTraceTimestampMs(
      rec["timestamp"] ?? rec["ts"] ?? rec["createdAt"] ?? rec["created_at"],
      idx
    );
    turns.push({ content: bodyStr, ts: tsVal, turnIdx: idx });
  }
  turns.sort(
    (
      a: { readonly ts: number; readonly turnIdx: number },
      b: { readonly ts: number; readonly turnIdx: number }
    ) => (a.ts === b.ts ? a.turnIdx - b.turnIdx : a.ts - b.ts)
  );
  return turns;
};

/** Extracts chronological user-intent directives (structured [directive:domain=stance] tags and canonical Lion reversal domains) from scrubbed user turns. */
export const extractDirectivesFromTraceTurns = (
  turns: readonly {
    readonly content: string;
    readonly ts: number;
    readonly turnIdx: number;
  }[],
  runId: string
): readonly TraceUserDirective[] => {
  const out = [] as TraceUserDirective[];
  const tagRe = /\[directive:([a-z0-9_/-]+)=([a-z0-9_.-]+)\]/gi;
  for (const turn of turns) {
    const turnId = `${runId}#${turn.turnIdx}`;
    const text = turn.content;
    const lower = text.toLowerCase();
    const matchedTag = [] as string[];
    for (const m of text.matchAll(tagRe)) {
      const dom = (m[1] ?? "").toLowerCase();
      const st = (m[2] ?? "").toLowerCase();
      if (dom.length > 0 && st.length > 0) {
        matchedTag.push(dom);
        out.push({ domain: dom, runId, stance: st, ts: turn.ts, turnId });
      }
    }
    if (matchedTag.length === 0) {
      if (
        lower.includes("lion agent") &&
        (lower.includes("maximum parallelism") ||
          lower.includes("max parallelism") ||
          lower.includes("no timeout") ||
          lower.includes("zero timeout"))
      ) {
        out.push({
          domain: "agent_runner",
          runId,
          stance: "lion-agent-max-parallel-zero-timeout",
          ts: turn.ts,
          turnId,
        });
      } else if (
        lower.includes("claude") &&
        (lower.includes("do not want") ||
          lower.includes("ban") ||
          lower.includes("no claude") ||
          lower.includes("never use claude"))
      ) {
        out.push({
          domain: "agent_runner",
          runId,
          stance: "ban-claude-agy-gemini4",
          ts: turn.ts,
          turnId,
        });
      } else if (lower.includes("claude -p")) {
        out.push({
          domain: "agent_runner",
          runId,
          stance: "claude-cli",
          ts: turn.ts,
          turnId,
        });
      } else if (lower.includes("antigravity") && lower.includes("cli")) {
        out.push({
          domain: "agent_runner",
          runId,
          stance: "agy-cli",
          ts: turn.ts,
          turnId,
        });
      }
      if (
        lower.includes("updates") &&
        (lower.includes("consolidat") || lower.includes("single view"))
      ) {
        out.push({
          domain: "announcements",
          runId,
          stance: "single-consolidated-updates-view",
          ts: turn.ts,
          turnId,
        });
      } else if (lower.includes("blog post") && lower.includes("website")) {
        out.push({
          domain: "announcements",
          runId,
          stance: "live-website-blog-posts",
          ts: turn.ts,
          turnId,
        });
      } else if (lower.includes("marketing materials")) {
        out.push({
          domain: "announcements",
          runId,
          stance: "chat-marketing-copy",
          ts: turn.ts,
          turnId,
        });
      }
      if (
        (lower.includes("remove as many acronyms") ||
          lower.includes("plain english") ||
          lower.includes("get rid of the numbers")) &&
        (lower.includes("landing") ||
          lower.includes("copy") ||
          lower.includes("apps"))
      ) {
        out.push({
          domain: "landing_copy",
          runId,
          stance: "plain-english-no-hardcoded-numbers",
          ts: turn.ts,
          turnId,
        });
      } else if (lower.includes("acronyms") && lower.includes("landing")) {
        out.push({
          domain: "landing_copy",
          runId,
          stance: "technical-acronyms-and-counts",
          ts: turn.ts,
          turnId,
        });
      }
      if (
        lower.includes("no more buttons") ||
        lower.includes("remove the spend caps") ||
        lower.includes("not require my approval to store memories") ||
        lower.includes("zero hitl")
      ) {
        out.push({
          domain: "autonomy_surface",
          runId,
          stance: "zero-buttons-no-usd-caps-minimal-cli-ops-only",
          ts: turn.ts,
          turnId,
        });
      } else if (
        lower.includes("hitl") &&
        (lower.includes("review stage") || lower.includes("spend cap"))
      ) {
        out.push({
          domain: "autonomy_surface",
          runId,
          stance: "staged-hitl-and-usd-caps",
          ts: turn.ts,
          turnId,
        });
      }
      if (
        lower.includes("no backwards compatibility") ||
        lower.includes("zero backwards compatibility") ||
        lower.includes("ban backwards compatibility") ||
        lower.includes("no legacy code")
      ) {
        out.push({
          domain: "backwards_compat",
          runId,
          stance: "hard-ban-zero-backwards-compatibility",
          ts: turn.ts,
          turnId,
        });
      } else if (
        lower.includes("grandfathered") ||
        lower.includes("keep backwards compat")
      ) {
        out.push({
          domain: "backwards_compat",
          runId,
          stance: "legacy-toleration-and-grandfathered-ceilings",
          ts: turn.ts,
          turnId,
        });
      }
    }
  }
  return out;
};

/** Evaluates chronological supersedes ordering across user-intent directives using the proved isDirectiveSupersededByTimestamp predicate, resolving temporal reversals into unique active intents and surfacing any same-timestamp ambiguities. */
export const evaluateChronologicalSupersedesDrift = (
  directives: readonly TraceUserDirective[]
): TraceSupersedesDriftReport => {
  const byDomain = new Map<string, TraceUserDirective[]>();
  for (const d of directives) {
    const list = byDomain.get(d.domain) ?? ([] as TraceUserDirective[]);
    list.push(d);
    byDomain.set(d.domain, list);
  }
  const activeEntries = [] as [string, string][];
  const ambiguousDomains = [] as string[];
  const naiveContradictionDomains = [] as string[];
  const reversals = [] as TraceSupersedesEdge[];
  let supersededCount = 0;
  const sortedDomains = Array.from(byDomain.keys()).sort();
  for (const domain of sortedDomains) {
    const rows = byDomain.get(domain) ?? ([] as TraceUserDirective[]);
    rows.sort((a: TraceUserDirective, b: TraceUserDirective) =>
      a.ts === b.ts ? a.turnId.localeCompare(b.turnId) : a.ts - b.ts
    );
    const allStances = new Set<string>();
    for (const r of rows) {
      allStances.add(r.stance);
    }
    if (allStances.size > 1) {
      naiveContradictionDomains.push(domain);
    }
    const activeStances = new Set<string>();
    let latestActive = "";
    for (const older of rows) {
      let superseder: TraceUserDirective | undefined;
      for (const newer of rows) {
        if (
          isDirectiveSupersededByTimestamp(
            older.ts,
            newer.ts,
            older.stance === newer.stance
          )
        ) {
          superseder = newer;
          break;
        }
      }
      if (superseder === undefined) {
        activeStances.add(older.stance);
        latestActive = older.stance;
      } else {
        supersededCount += 1;
        reversals.push({
          domain,
          newerStance: superseder.stance,
          newerTs: superseder.ts,
          newerTurnId: superseder.turnId,
          olderStance: older.stance,
          olderTs: older.ts,
          olderTurnId: older.turnId,
        });
      }
    }
    if (activeStances.size > 1) {
      ambiguousDomains.push(domain);
    }
    if (latestActive.length > 0) {
      activeEntries.push([domain, latestActive]);
    }
  }
  const activeIntents = Object.fromEntries(activeEntries) as Readonly<
    Record<string, string>
  >;
  return {
    activeIntents,
    ambiguousDomains,
    driftDetected: reversals.length > 0 || ambiguousDomains.length > 0,
    naiveContradictionDomains,
    reversals,
    supersededCount,
  };
};

/** Incrementally ingests Lion-workspace Antigravity and Lion Agent traces onto a live LionRuntimeSession (skipping non-Lion workspaces, scrubbing secrets/tokens, automatically persisting distilled host-attested lessons with zero approval clicks, and evaluating chronological supersedes drift). */
export const distillTraceMemoryOnSession = async (
  session: LionRuntimeSession,
  repoRoot: string,
  options: OpsTraceMemoryDistillationOptions = {}
): Promise<OpsTraceMemoryDistillationReport> => {
  const nowMs = options.nowMs ?? Date.now();
  const maxFiles = options.maxFilesPerTick ?? MAX_TRACE_FILES_PER_DISTILL_TICK;
  const maxBytes = options.maxBytesPerFile ?? DEFAULT_TRACE_DISTILL_MAX_BYTES;
  const force = options.force === true;
  const brainDirs =
    options.antigravityBrainDirs ??
    resolveDefaultAntigravityBrainDirs(repoRoot);
  const lionDirs = options.lionTraceDirs ?? [
    join(repoRoot, ".cache", "lion-agent-traces"),
    join(repoRoot, ".cache", "worker-runs"),
  ];
  const candidates = [] as {
    readonly filePath: string;
    readonly mtimeMs: number;
    readonly relName: string;
    readonly runId: string;
    readonly size: number;
    readonly sourceKind: "antigravity" | "lion_agent";
  }[];
  for (const bDir of brainDirs) {
    if (!existsSync(bDir)) {
      continue;
    }
    try {
      for (const entry of readdirSync(bDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) {
          continue;
        }
        const convId = entry.name;
        const pNested = join(
          bDir,
          convId,
          ".system_generated",
          "logs",
          "transcript.jsonl"
        );
        const pDirect = join(bDir, convId, "transcript.jsonl");
        const chosen = existsSync(pNested)
          ? pNested
          : existsSync(pDirect)
            ? pDirect
            : "";
        if (chosen.length === 0) {
          continue;
        }
        const st = statSync(chosen);
        if (st.size <= 0) {
          continue;
        }
        candidates.push({
          filePath: chosen,
          mtimeMs: st.mtimeMs,
          relName: convId,
          runId: `ag:${convId}`,
          size: st.size,
          sourceKind: "antigravity",
        });
      }
    } catch (_bErr) {
      undefined;
    }
  }
  for (const lDir of lionDirs) {
    if (!existsSync(lDir)) {
      continue;
    }
    try {
      for (const entry of readdirSync(lDir, { withFileTypes: true })) {
        if (!entry.isFile()) {
          continue;
        }
        const name = entry.name;
        if (
          !(
            name.endsWith(".atif.json") ||
            name.endsWith(".trace.json") ||
            name.endsWith(".jsonl")
          )
        ) {
          continue;
        }
        const full = join(lDir, name);
        const st = statSync(full);
        if (st.size <= 0) {
          continue;
        }
        const slug = normalizeBranchSlug(name);
        candidates.push({
          filePath: full,
          mtimeMs: st.mtimeMs,
          relName: name,
          runId: `la:${slug}`,
          size: st.size,
          sourceKind: "lion_agent",
        });
      }
    } catch (_lErr) {
      undefined;
    }
  }
  candidates.sort(
    (a: { readonly mtimeMs: number }, b: { readonly mtimeMs: number }) =>
      b.mtimeMs - a.mtimeMs
  );
  const selected = candidates.slice(0, maxFiles);
  const existingHashes = new Map<string, string>();
  const traceRunRel = session.database.facts.get("trace_run");
  if (traceRunRel !== undefined) {
    for (const trow of traceRunRel.values()) {
      existingHashes.set(String(trow[0] ?? ""), String(trow[3] ?? ""));
    }
  }
  const allDirectives = [] as TraceUserDirective[];
  const seenDirKeys = new Set<string>();
  const dirRel = session.database.facts.get("user_directive");
  if (dirRel !== undefined) {
    for (const drow of dirRel.values()) {
      const dom = String(drow[0] ?? "");
      const st = String(drow[1] ?? "");
      const ts = Number(drow[2] ?? 0);
      const tid = String(drow[3] ?? "");
      const dk = `${dom}|${st}|${ts}`;
      if (!seenDirKeys.has(dk)) {
        seenDirKeys.add(dk);
        allDirectives.push({
          domain: dom,
          runId: tid,
          stance: st,
          ts,
          turnId: tid,
        });
      }
    }
  }
  const ingestedRunIds = [] as string[];
  const persistedLessonIds = [] as string[];
  let scrubbedRedactions = 0;
  let skippedNonLion = 0;
  let skippedAlreadyIngested = 0;
  let skippedContaminated = 0;
  const commitForms = ["begin"] as unknown[];
  const addedDecls = new Set<string>();
  const ensureDecls = (schemaForms: readonly unknown[]) => {
    for (const decl of schemaForms) {
      if (Array.isArray(decl)) {
        const relName = decl[1];
        if (
          typeof relName === "string" &&
          !session.database.relations.has(relName) &&
          !addedDecls.has(relName)
        ) {
          addedDecls.add(relName);
          commitForms.push(decl);
        }
      }
    }
  };
  const extraSecrets = options.extraSecrets ?? ([] as readonly string[]);
  for (const cand of selected) {
    const fpKey = `${repoRoot}::${cand.filePath}`;
    const fpVal = `${cand.mtimeMs}:${cand.size}`;
    const cachedFp = ZERO_CLICK_TRACE_FILE_FINGERPRINTS.get(fpKey);
    if (!force && cachedFp === `non_lion:${fpVal}`) {
      skippedNonLion += 1;
      continue;
    }
    if (!force && cachedFp === fpVal && existingHashes.has(cand.runId)) {
      skippedAlreadyIngested += 1;
      continue;
    }
    let rawText = "";
    try {
      rawText = readBoundedTraceFile(cand.filePath, maxBytes);
    } catch (_rdErr) {
      continue;
    }
    const isLion = isLionWorkspaceTrace(rawText, repoRoot, cand.sourceKind);
    if (!isLion) {
      skippedNonLion += 1;
      ZERO_CLICK_TRACE_FILE_FINGERPRINTS.set(fpKey, `non_lion:${fpVal}`);
      continue;
    }
    const scrubbedRes = scrubTraceSecrets(rawText, extraSecrets);
    scrubbedRedactions += scrubbedRes.redactionCount;
    const turns = extractTraceUserTurns(scrubbedRes.scrubbed);
    const ingested = ingestTraceText(scrubbedRes.scrubbed, {
      agentId: cand.sourceKind,
      format: "auto",
      includeSchema: false,
      keepText: true,
      nowMs,
      redact: true,
      runId: cand.runId,
      sourceUri: `${cand.sourceKind}://${cand.relName}`,
      trustTier: "host_attested",
    });
    const alreadyInDb = existingHashes.get(cand.runId) === ingested.contentHash;
    const isContam = ingested.screening.contaminatedPass;
    if (alreadyInDb) {
      skippedAlreadyIngested += 1;
      ZERO_CLICK_TRACE_FILE_FINGERPRINTS.set(fpKey, fpVal);
      continue;
    }
    if (isContam) {
      skippedContaminated += 1;
      continue;
    }
    if (
      !shouldIngestAutonomousTrace(
        isLion,
        alreadyInDb,
        turns.length > 0,
        isContam
      )
    ) {
      continue;
    }
    ensureDecls(TRACE_SCHEMA_FORMS);
    ensureDecls(MEMORY_SURFACE_SCHEMA_FORMS);
    ensureDecls(TRACE_INTENT_DRIFT_SCHEMA_FORMS);
    commitForms.push(ingested.lionProgram);
    existingHashes.set(cand.runId, ingested.contentHash);
    ingestedRunIds.push(cand.runId);
    ZERO_CLICK_TRACE_FILE_FINGERPRINTS.set(fpKey, fpVal);
    const extractedDirs = extractDirectivesFromTraceTurns(turns, cand.runId);
    for (const ed of extractedDirs) {
      const edk = `${ed.domain}|${ed.stance}|${ed.ts}`;
      if (!seenDirKeys.has(edk)) {
        seenDirKeys.add(edk);
        allDirectives.push(ed);
        commitForms.push([
          "fact",
          [
            "user_directive",
            quoteData(ed.domain),
            quoteData(ed.stance),
            ed.ts,
            quoteData(ed.turnId),
          ],
        ]);
      }
    }
    const latestTurn = turns[turns.length - 1];
    const rawLesson =
      latestTurn === undefined
        ? ""
        : latestTurn.content.replace(/\s+/g, " ").slice(0, 260);
    if (
      shouldAutoPersistDistilledTraceLesson(
        isLion,
        scrubbedRes.clean,
        rawLesson.length > 0,
        isContam
      )
    ) {
      const lessonId = `proc:trace:${cand.runId}`;
      const topic =
        extractedDirs.length > 0
          ? (extractedDirs[extractedDirs.length - 1]?.domain ?? "lion-trace")
          : `trace:${cand.sourceKind}`;
      const guidance = `Distilled from ${cand.sourceKind} (${cand.runId}): ${rawLesson}`;
      commitForms.push([
        "fact",
        [
          "procedural_memory",
          quoteData(lessonId),
          quoteData(topic),
          quoteData("trace_distilled_lesson"),
          quoteData(topic),
          quoteData(guidance),
          quoteData("host_attested"),
          nowMs,
          null,
          0,
          nowMs,
          quoteData(cand.runId),
          quoteData([0]),
        ],
      ]);
      commitForms.push([
        "fact",
        [
          "l0_entry",
          quoteData(`tm:${lessonId}`),
          quoteData(topic),
          quoteData(`[trace-lesson] ${guidance}`),
          quoteData([0]),
          1,
          0,
          null,
        ],
      ]);
      persistedLessonIds.push(lessonId);
    }
  }
  const drift = evaluateChronologicalSupersedesDrift(allDirectives);
  if (
    allDirectives.length > 0 &&
    (ingestedRunIds.length > 0 ||
      !session.database.relations.has("trace_intent_drift"))
  ) {
    ensureDecls(MEMORY_SURFACE_SCHEMA_FORMS);
    ensureDecls(TRACE_INTENT_DRIFT_SCHEMA_FORMS);
    const ambigSet = new Set<string>(drift.ambiguousDomains);
    const revCountByDomain = new Map<string, number>();
    for (const rev of drift.reversals) {
      revCountByDomain.set(
        rev.domain,
        (revCountByDomain.get(rev.domain) ?? 0) + 1
      );
      const newerMemId = `sem:intent:${rev.domain}:${rev.newerStance}@${rev.newerTs}`;
      const olderMemId = `sem:intent:${rev.domain}:${rev.olderStance}@${rev.olderTs}`;
      commitForms.push([
        "fact",
        [
          "supersedes_memory",
          quoteData(newerMemId),
          quoteData(olderMemId),
          quoteData(
            `chronological supersedes (${rev.olderTs} -> ${rev.newerTs})`
          ),
        ],
      ]);
    }
    for (const entry of Object.entries(drift.activeIntents)) {
      const dom = entry[0];
      const activeStance = entry[1];
      const semId = `sem:intent:${dom}:${activeStance}`;
      const supCnt = revCountByDomain.get(dom) ?? 0;
      const isAmbig = ambigSet.has(dom);
      commitForms.push([
        "fact",
        [
          "semantic_memory",
          quoteData(semId),
          quoteData("user_intent"),
          quoteData(dom),
          quoteData(activeStance),
          quoteData("host_attested"),
          nowMs,
          null,
          quoteData("trace-intent-drift"),
          quoteData([0]),
        ],
      ]);
      commitForms.push([
        "fact",
        [
          "l0_entry",
          quoteData(`tm:intent:${dom}`),
          quoteData(`user_intent:${dom}`),
          quoteData(`[current_intent] ${dom}=${activeStance}`),
          quoteData([0]),
          1,
          0,
          null,
        ],
      ]);
      commitForms.push([
        "fact",
        [
          "trace_intent_drift",
          quoteData(dom),
          quoteData(activeStance),
          supCnt,
          supCnt > 0 || isAmbig,
          isAmbig,
          nowMs,
        ],
      ]);
    }
  }
  if (commitForms.length > 1) {
    await Effect.runPromise(session.commit(commitForms));
  }
  return {
    drift,
    ingestedRunIds,
    persistedLessonIds,
    scrubbedRedactions,
    skippedAlreadyIngested,
    skippedContaminated,
    skippedNonLion,
  };
};

/** Runs the autonomous trace-memory distillation and chronological supersedes drift loop against the shared SQLite Unified Project Database. */
export const reconcileAutonomousTraceMemoryLoop = async (
  repoRoot: string,
  storePath: string | undefined,
  options: OpsTraceMemoryDistillationOptions = {}
): Promise<OpsTraceMemoryDistillationReport> => {
  const effectiveStorePath = storePath ?? resolveSharedProjectDbPath(repoRoot);
  return await withSharedQueueRetry(
    repoRoot,
    effectiveStorePath,
    async (h: SharedQueueSessionHandle) =>
      await distillTraceMemoryOnSession(h.session, repoRoot, options)
  );
};
