/**
 * Factory health metrics calculation and serialized local git merge-queue helper.
 */

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";

import { dirname, join } from "node:path";
import { runGitSync } from "./factory-exec.ts";
import type {
  CreateFactoryTaskInput,
  FactoryAutonomyMode,
  FactoryHealthMetrics,
  LiveFactoryTask,
} from "./factory-types.ts";
import {
  canAutoApproveGate,
  canAutoMergeBranch,
  canDispatchWithBudget,
  classifyChangeRisk,
  isCircuitBreakerOpen,
  isTreeShaVerificationFresh,
  type RiskTier,
  verifiedLanding,
} from "./runtime-kernel.ts";

export const DEFAULT_MAX_TASK_TOKENS = 12_800_000;
const DEFAULT_SHADOW_TOKEN_BUDGET = DEFAULT_MAX_TASK_TOKENS;

const computeP95 = (values: readonly number[]): number => {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * 0.95) - 1)
  );
  return sorted[idx] ?? 0;
};

/** Computes operational factory health metrics (autonomy, escalations, reverts, scout SNR, tokens, breaker, efficiency, calibration). */
export const computeFactoryHealthMetrics = (params: {
  readonly failureThreshold: number;
  readonly maxConcurrentWorkers: number;
  readonly runningWorkers: number;
  readonly shadowTokenBudget?: number;
  readonly tasks: readonly LiveFactoryTask[];
}): FactoryHealthMetrics => {
  const { failureThreshold, maxConcurrentWorkers, runningWorkers, tasks } =
    params;
  const shadowTokenBudget =
    params.shadowTokenBudget ?? DEFAULT_SHADOW_TOKEN_BUDGET;
  let totalCompleted = 0;
  let autoLandedCount = 0;
  let mergedCount = 0;
  let revertedCount = 0;
  let humanEscalations = 0;
  let actionableEscalations = 0;
  let scoutEnqueuedCount = 0;

  let totalTokens = 0;
  let wastedTokens = 0;
  let totalStageRuns = 0;
  let harnessFaultRuns = 0;
  let wouldHaveStoppedByBudget = 0;
  let totalScores = 0;
  let passedScores = 0;
  let consecutiveFailures = 0;
  let consecutiveReverts = 0;
  const changedFileCounts: number[] = [];
  const stageDurations: number[] = [];

  for (const t of tasks) {
    if (t.status === "completed") {
      totalCompleted += 1;
    }
    if (t.autoLanded === true) {
      autoLandedCount += 1;
    }
    if (t.mergedAt !== null) {
      mergedCount += 1;
    }
    if (t.revertedAt !== undefined && t.revertedAt !== null) {
      revertedCount += 1;
    }
    if (
      t.gate !== null &&
      t.gate.autoApproved !== true &&
      (t.status === "waiting_gate" || t.gate.decision !== "pending")
    ) {
      humanEscalations += 1;
      if (
        t.gate.decision === "revise" ||
        (t.gate.feedback !== undefined && t.gate.feedback.trim().length > 0)
      ) {
        actionableEscalations += 1;
      }
    }
    if (t.sourceAutomation === "health-scout") {
      scoutEnqueuedCount += 1;
    }
    if ((t.changedFiles?.length ?? 0) > 0) {
      changedFileCounts.push(t.changedFiles?.length ?? 0);
    }
    let taskTokens = 0;
    for (const r of t.stageRuns) {
      totalStageRuns += 1;
      if (r.faultKind === "harness") {
        harnessFaultRuns += 1;
      }
      if (
        typeof r.durationMs === "number" &&
        Number.isFinite(r.durationMs) &&
        r.durationMs >= 0
      ) {
        stageDurations.push(r.durationMs);
      }
      const rt = r.totalTokens ?? 0;
      totalTokens += rt;
      taskTokens += rt;
    }
    if (
      t.status === "failed" ||
      (t.revertedAt !== undefined && t.revertedAt !== null)
    ) {
      wastedTokens += taskTokens;
    }
    if (shadowTokenBudget > 0 && taskTokens >= shadowTokenBudget) {
      wouldHaveStoppedByBudget += 1;
    }
    for (const s of t.scores ?? []) {
      totalScores += 1;
      if (s.passed) {
        passedScores += 1;
      }
    }
  }

  for (let i = tasks.length - 1; i >= 0; i -= 1) {
    const t = tasks[i];
    if (t === undefined) {
      continue;
    }
    if (t.status === "failed" && t.failureKind !== "infra_transient") {
      consecutiveFailures += 1;
    } else if (t.status === "completed") {
      break;
    }
  }
  for (let i = tasks.length - 1; i >= 0; i -= 1) {
    const t = tasks[i];
    if (t === undefined) {
      continue;
    }
    if (t.revertedAt !== undefined && t.revertedAt !== null) {
      consecutiveReverts += 1;
    } else if (t.mergedAt !== null) {
      break;
    }
  }

  const circuitBreakerOpen = isCircuitBreakerOpen(
    consecutiveFailures,
    consecutiveReverts,
    failureThreshold
  );
  const terminal = tasks.filter(
    (t) => t.status === "failed" || t.status === "completed"
  );
  const accepted = terminal.filter((t) => {
    const last = t.stageRuns.findLast((r) => r.stage === "verify");
    return (
      t.status === "completed" &&
      t.mergedAt &&
      verifiedLanding(
        t.baseSha,
        t.headSha,
        t.mergedSha ?? "",
        last?.headSha ?? "",
        last?.acceptedSha ?? "",
        last?.ok === true,
        Boolean(t.revertedAt)
      )
    );
  });
  const scoutLandedCount = accepted.filter(
    (t) => t.sourceAutomation === "health-scout"
  ).length;
  const verifiedUnreverted = accepted.length;
  const neededRecovery = (t: LiveFactoryTask) =>
    t.stageRuns.some((r) => r.ok === false);
  const tasksWithFailures = terminal.filter(neededRecovery).length;
  const recoveredTasks = accepted.filter(neededRecovery).length;
  const humanInterventions = terminal.filter(
    (t) =>
      t.intervened ||
      (t.gate && !t.gate.autoApproved && t.gate.decision !== "pending")
  ).length;
  const runs = tasks.flatMap((t) => t.stageRuns);
  const missingUsage = runs.filter(
    (r) => !Number.isSafeInteger(r.totalTokens) || (r.totalTokens ?? -1) < 0
  ).length;
  const outcomes = {
    terminalTasks: terminal.length,
    independentCompletionRate: terminal.length
      ? verifiedUnreverted / terminal.length
      : null,
    tasksWithFailures,
    recoveredTasks,
    recoveryRate: tasksWithFailures ? recoveredTasks / tasksWithFailures : null,
    humanInterventions,
    interventionRate: terminal.length
      ? humanInterventions / terminal.length
      : null,
    verifiedUnreverted,
    missingUsage,
    retries: tasks.reduce(
      (n, t) =>
        n + t.stageRuns.length - new Set(t.stageRuns.map((r) => r.stage)).size,
      0
    ),
    verificationRejections: runs.filter(
      (r) => r.stage === "verify" && r.ok === false
    ).length,
    tokensPerVerifiedChange:
      !verifiedUnreverted || missingUsage
        ? null
        : totalTokens / verifiedUnreverted,
    millisecondsPerVerifiedChange:
      !verifiedUnreverted || stageDurations.length !== runs.length
        ? null
        : stageDurations.reduce((a, b) => a + b, 0) / verifiedUnreverted,
    promptBytesPerVerifiedChange:
      !verifiedUnreverted ||
      runs.some(
        (r) => !Number.isSafeInteger(r.promptBytes) || (r.promptBytes ?? -1) < 0
      )
        ? null
        : runs.reduce((a, r) => a + (r.promptBytes ?? 0), 0) /
          verifiedUnreverted,
  };
  return {
    outcomes,
    autoLandedCount,
    autonomyRate: totalCompleted > 0 ? autoLandedCount / totalCompleted : 0,
    circuitBreakerOpen,
    consecutiveFailures,
    consecutiveReverts,
    escalationPrecision:
      humanEscalations > 0 ? actionableEscalations / humanEscalations : 0,
    harnessFaultRate:
      totalStageRuns > 0 ? harnessFaultRuns / totalStageRuns : 0,
    humanEscalations,
    maxConcurrentWorkers,
    mergedCount,
    p95ChangedFiles: computeP95(changedFileCounts),
    p95StageDurationMs: computeP95(stageDurations),
    revertRate: mergedCount > 0 ? revertedCount / mergedCount : 0,
    revertedCount,
    runningWorkers,
    scorerPassRate: totalScores > 0 ? passedScores / totalScores : 0,
    scoutEnqueuedCount,
    scoutLandedCount,
    scoutSignalToNoise:
      scoutEnqueuedCount > 0 ? scoutLandedCount / scoutEnqueuedCount : 0,
    totalCompleted,
    totalScores,
    totalTasks: tasks.length,
    totalTokens,
    wastedTokenRatio: totalTokens > 0 ? wastedTokens / totalTokens : 0,
    wouldHaveStoppedByBudget,
  };
};

/** Removes an isolated git worktree and deletes its directory cleanly. */
export const removeTaskWorktree = (
  repoRoot: string,
  worktreePath: string | null
): void => {
  if (worktreePath !== null && existsSync(worktreePath)) {
    runGitSync(repoRoot, ["worktree", "remove", "--force", worktreePath]);
    rmSync(worktreePath, { force: true, recursive: true });
  }
};

/** Creates an isolated `factory/<taskId>` git branch and worktree from current HEAD. */
export const createTaskWorktree = (
  repoRoot: string,
  worktreesDir: string,
  taskId: string
): {
  readonly baseSha: string;
  readonly branch: string | null;
  readonly worktreePath: string | null;
} => {
  const headRes = runGitSync(repoRoot, ["rev-parse", "HEAD"]);
  const baseSha =
    headRes.ok && headRes.stdout.trim().length === 40
      ? headRes.stdout.trim()
      : "0000000000000000000000000000000000000000";
  const branch = `factory/${taskId}`;
  const candidateWt = join(worktreesDir, taskId);
  let addRes = runGitSync(repoRoot, [
    "worktree",
    "add",
    "-b",
    branch,
    candidateWt,
    baseSha,
  ]);
  if (!addRes.ok) {
    // One automatic recovery attempt: prune stale worktree refs and clean orphaned target dir.
    runGitSync(repoRoot, ["worktree", "prune"]);
    if (existsSync(candidateWt)) {
      rmSync(candidateWt, { force: true, recursive: true });
    }
    addRes = runGitSync(repoRoot, [
      "worktree",
      "add",
      "-b",
      branch,
      candidateWt,
      baseSha,
    ]);
  }
  return addRes.ok
    ? { baseSha, branch, worktreePath: candidateWt }
    : { baseSha, branch: null, worktreePath: null };
};

/** Loads persisted tasks from disk and resets transient running flags. */
export const loadPersistedTasks = (
  tasksFile: string
): readonly LiveFactoryTask[] => {
  if (!existsSync(tasksFile)) {
    return [];
  }
  try {
    const saved = JSON.parse(
      readFileSync(tasksFile, "utf8")
    ) as LiveFactoryTask[];
    for (const t of saved) {
      t.activeStageRunning = false;
      t.autoRunning = false;
    }
    return saved;
  } catch {
    return [];
  }
};

/** Best-effort snapshot persistence of factory task registry to JSON. */
export const persistTasksToFile = (
  tasksFile: string,
  tasks: Iterable<LiveFactoryTask>
): void => {
  try {
    writeFileSync(tasksFile, JSON.stringify([...tasks], null, 2), "utf8");
  } catch {
    // Best-effort snapshot persistence.
  }
};

/** Constructs a fresh LiveFactoryTask record from input + worktree metadata. */
export const buildInitialFactoryTask = (params: {
  readonly baseSha: string;
  readonly branch: string | null;
  readonly id: string;
  readonly input: CreateFactoryTaskInput;
  readonly worktreePath: string | null;
}): LiveFactoryTask => {
  const now = new Date().toISOString();
  return {
    activeStageRunning: false,
    autoRunning: false,
    baseSha: params.baseSha,
    branch: params.branch,
    createdAt: now,
    envelopeHash: null,
    gate: null,
    gitDiff: "",
    gitStatus: "",
    goal: params.input.goal.trim(),
    headSha: params.baseSha,
    id: params.id,
    mergeAuthorized: false,
    mergedAt: null,
    mergedSha: null,
    proposedActs: [],
    revision: 0,
    ...(params.input.detectorDigest
      ? { detectorDigest: params.input.detectorDigest }
      : {}),
    ...(params.input.findingKey ? { findingKey: params.input.findingKey } : {}),
    ...(params.input.sourceAutomation === undefined
      ? {}
      : { sourceAutomation: params.input.sourceAutomation }),
    stage: "triage",
    stageRuns: [],
    status: "running",
    ...(params.input.targetPaths === undefined
      ? {}
      : { targetPaths: [...params.input.targetPaths] }),
    title: params.input.title.trim(),
    traceReport: null,
    updatedAt: now,
    worktreePath: params.worktreePath,
  };
};

/** Evaluates tree-SHA-pinned review/verify freshness, risk tier, and merge authorization for a task. */
export const evaluateTaskMergeAuthorization = (params: {
  readonly autonomyMode: FactoryAutonomyMode;
  readonly circuitBreakerOpen: boolean;
  readonly maxAutoFiles: number;
  readonly task: LiveFactoryTask;
  readonly traceOk: boolean;
}): { readonly mergeAuthorized: boolean; readonly riskTier: RiskTier } => {
  const { task } = params;
  const isRunFreshForTask = (r: {
    readonly headSha: string;
    readonly treeSha?: string;
  }): boolean =>
    task.treeSha !== undefined &&
    task.treeSha.length > 0 &&
    r.treeSha !== undefined &&
    r.treeSha.length > 0
      ? isTreeShaVerificationFresh(r.treeSha, task.treeSha)
      : r.headSha === task.headSha;
  const review = task.stageRuns.findLast((r) => r.stage === "review");
  const verification = task.stageRuns.findLast((r) => r.stage === "verify");
  const reviewOk =
    review?.ok === true &&
    review.reviewVerdict === "approved" &&
    isRunFreshForTask(review);
  const verifyOk =
    verification?.ok === true &&
    verification.acceptedSha === task.headSha &&
    isRunFreshForTask(verification);
  const explicitHumanOk =
    task.gate?.decision === "approved" && task.gate.autoApproved !== true;
  const riskTier = classifyChangeRisk(
    task.changedFiles ?? [],
    params.maxAutoFiles
  );
  const latest = new Map(
    (task.scores ?? []).map((s) => [`${s.slug}/${s.stage}`, s])
  );
  const scoresPassed =
    latest.size > 0 && [...latest.values()].every((s) => s.passed);
  const mergeAuthorized =
    task.status === "completed" &&
    !task.mergedAt &&
    !task.gitStatus &&
    task.headSha !== task.baseSha &&
    (params.autonomyMode === "risk_tiered" || explicitHumanOk) &&
    canAutoMergeBranch(
      riskTier,
      explicitHumanOk,
      reviewOk,
      params.traceOk,
      verifyOk,
      scoresPassed,
      params.circuitBreakerOpen
    );
  return { mergeAuthorized, riskTier };
};

/** FIFO concurrency semaphore capping simultaneously active worker loops. */
export const createWorkerSlotPool = (maxConcurrentWorkers: number) => {
  const activeWorkers = new Set<string>();
  const workerWaiters: (() => void)[] = [];
  return {
    acquire: async (taskId: string): Promise<void> => {
      while (
        activeWorkers.size >= maxConcurrentWorkers &&
        !activeWorkers.has(taskId)
      ) {
        await new Promise<void>((res) => {
          workerWaiters.push(res);
        });
      }
      activeWorkers.add(taskId);
    },
    release: (taskId: string): void => {
      activeWorkers.delete(taskId);
      const next = workerWaiters.shift();
      if (next !== undefined) {
        next();
      }
    },
    runningCount: (): number => activeWorkers.size,
  };
};

/** Checks per-task token budget and pauses the task into `waiting_gate` when exhausted. Returns true if paused. */
export const enforceTaskTokenBudget = (
  task: LiveFactoryTask,
  maxTaskTokens: number
): boolean => {
  if (maxTaskTokens <= 0 || task.gate?.gateName === "budget_exhausted") {
    return false;
  }
  const tokensUsed = task.stageRuns.reduce(
    (sum, r) => sum + (r.totalTokens ?? 0),
    0
  );
  if (
    canDispatchWithBudget(false, true, 0, 1, true, tokensUsed, maxTaskTokens)
  ) {
    return false;
  }
  task.status = "waiting_gate";
  task.gate = {
    decision: "pending",
    feedback: `Token budget reached (${tokensUsed}/${maxTaskTokens}). Approve to continue with expanded budget.`,
    gateName: "budget_exhausted",
    requiredSha: task.headSha,
    stage: task.stage,
  };
  return true;
};

/** Evaluates whether a waiting_gate task qualifies for automatic low-risk gate approval. */
export const shouldAutoApproveWaitingGate = (params: {
  readonly autonomyMode: FactoryAutonomyMode;
  readonly circuitBreakerOpen: boolean;
  readonly maxAutoFiles: number;
  readonly task: LiveFactoryTask;
}): boolean => {
  const { autonomyMode, circuitBreakerOpen, maxAutoFiles, task } = params;
  if (
    autonomyMode !== "risk_tiered" ||
    task.gate?.gateName === "budget_exhausted" ||
    task.gate?.gateName === "loop_limit_reached"
  ) {
    return false;
  }
  const candidatePaths =
    (task.changedFiles?.length ?? 0) > 0
      ? (task.changedFiles ?? [])
      : (task.targetPaths ?? []);
  const tier = classifyChangeRisk(candidatePaths, maxAutoFiles);
  task.riskTier = tier;
  return canAutoApproveGate(tier, circuitBreakerOpen);
};

/** Resolves $(git rev-parse --git-common-dir)/lion-factory-metrics.jsonl and appends one JSONL telemetry record. */
export const appendLongitudinalMetricRecord = (
  repoRoot: string,
  record: Readonly<Record<string, unknown>>
): string | null => {
  try {
    const common = runGitSync(repoRoot, ["rev-parse", "--git-common-dir"]);
    if (!common.ok || common.stdout.trim().length === 0) {
      return null;
    }
    const gitCommonDir = common.stdout.trim();
    const outPath = join(
      gitCommonDir.startsWith("/")
        ? gitCommonDir
        : join(repoRoot, gitCommonDir),
      "lion-factory-metrics.jsonl"
    );
    mkdirSync(dirname(outPath), { recursive: true });
    const head = runGitSync(repoRoot, ["rev-parse", "--short", "HEAD"]);
    const entry = {
      ts: new Date().toISOString(),
      ...(head.ok && head.stdout.trim().length > 0
        ? { sha: head.stdout.trim() }
        : {}),
      ...record,
    };
    appendFileSync(outPath, `${JSON.stringify(entry)}\n`, "utf8");
    return outPath;
  } catch {
    return null;
  }
};
