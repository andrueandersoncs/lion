/**
 * Factory health metrics calculation and serialized local git merge-queue helper.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { refreshTaskGitState, runGitSync } from "./factory-exec.ts";
import type {
  CreateFactoryTaskInput,
  FactoryHealthMetrics,
  LiveFactoryTask,
} from "./factory-types.ts";
import { isCircuitBreakerOpen } from "./runtime-kernel.ts";

/** Computes the 6 operational factory health metrics (autonomy, escalations, reverts, scout SNR, tokens, breaker). */
export const computeFactoryHealthMetrics = (params: {
  readonly failureThreshold: number;
  readonly maxConcurrentWorkers: number;
  readonly runningWorkers: number;
  readonly tasks: readonly LiveFactoryTask[];
}): FactoryHealthMetrics => {
  const { failureThreshold, maxConcurrentWorkers, runningWorkers, tasks } =
    params;
  let totalCompleted = 0;
  let autoLandedCount = 0;
  let mergedCount = 0;
  let revertedCount = 0;
  let humanEscalations = 0;
  let scoutEnqueuedCount = 0;
  let scoutLandedCount = 0;
  let totalTokens = 0;
  let totalScores = 0;
  let passedScores = 0;
  let consecutiveFailures = 0;
  let consecutiveReverts = 0;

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
    }
    if (t.sourceAutomation !== undefined && t.sourceAutomation.length > 0) {
      scoutEnqueuedCount += 1;
      if (t.mergedAt !== null || t.status === "completed") {
        scoutLandedCount += 1;
      }
    }
    for (const r of t.stageRuns) {
      totalTokens += r.totalTokens ?? 0;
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
    if (t.status === "failed") {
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
  return {
    autoLandedCount,
    autonomyRate: totalCompleted > 0 ? autoLandedCount / totalCompleted : 0,
    circuitBreakerOpen,
    consecutiveFailures,
    consecutiveReverts,
    humanEscalations,
    maxConcurrentWorkers,
    mergedCount,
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
  };
};

/** Records a rollback pre-merge ref, rebases onto moved HEAD if needed, performs local --no-ff merge, and cleans worktree. */
export const executeLocalVerifiedMerge = (
  task: LiveFactoryTask,
  repoRoot: string
): void => {
  if (task.branch === null) {
    throw new Error(`Task "${task.id}" has no git branch to merge.`);
  }
  const headBefore = runGitSync(repoRoot, ["rev-parse", "HEAD"]);
  const beforeSha = headBefore.ok ? headBefore.stdout.trim() : "";
  if (beforeSha.length === 40) {
    const refName = `refs/factory/pre-merge/${task.id}`;
    runGitSync(repoRoot, ["update-ref", refName, beforeSha]);
    task.preMergeRef = refName;
    if (
      beforeSha !== task.baseSha &&
      task.worktreePath !== null &&
      existsSync(task.worktreePath)
    ) {
      const rebaseRes = runGitSync(task.worktreePath, ["rebase", beforeSha]);
      if (!rebaseRes.ok) {
        runGitSync(task.worktreePath, ["rebase", "--abort"]);
        throw new Error(
          `Serialized merge queue rebase conflict for ${task.branch}: ${rebaseRes.stderr || rebaseRes.stdout}`
        );
      }
      refreshTaskGitState(task, repoRoot);
    }
  }
  const mergeRes = runGitSync(repoRoot, [
    "merge",
    "--no-ff",
    task.branch,
    "-m",
    `factory: merge ${task.id} (${task.title})`,
  ]);
  if (!mergeRes.ok) {
    throw new Error(
      `git merge failed for ${task.branch}: ${mergeRes.stderr || mergeRes.stdout}`
    );
  }
  const shaRes = runGitSync(repoRoot, ["rev-parse", "HEAD"]);
  task.mergedAt = new Date().toISOString();
  task.mergedSha = shaRes.ok ? shaRes.stdout.trim() : task.headSha;
  if (task.worktreePath !== null && existsSync(task.worktreePath)) {
    removeTaskWorktree(repoRoot, task.worktreePath);
    task.worktreePath = null;
  }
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
  const addRes = runGitSync(repoRoot, [
    "worktree",
    "add",
    "-b",
    branch,
    candidateWt,
    baseSha,
  ]);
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
