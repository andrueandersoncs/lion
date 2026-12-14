import { executeLocalVerifiedMerge } from "./verified-merge.ts";

/**
 * Real live Open Factory Spec orchestrator.
 * Manages persistent factory tasks backed by Lion's durable JournaledDatabase WAL,
 * isolated per-task git worktree branches (`factory/<taskId>`), live streaming workers,
 * SHA-pinned human gate approvals with Intent DB capture, and live proof/trace envelopes.
 */

import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { type CandidateVerifier, freezeAcceptance } from "./acceptance.ts";
import type { AcpActiveSessionHandle, AcpServerCommand } from "./acp-client.ts";
import {
  createTaskStreamingHarness,
  loadOrCreateFactorySigningKey,
  recordLiveTaskIntent,
  refreshTaskGitState,
  runGitSync,
} from "./factory-exec.ts";
import {
  buildInitialFactoryTask,
  computeFactoryHealthMetrics,
  createTaskWorktree,
  createWorkerSlotPool,
  enforceTaskTokenBudget,
  evaluateTaskMergeAuthorization,
  removeTaskWorktree,
  shouldAutoApproveWaitingGate,
} from "./factory-metrics.ts";
import type {
  FactoryAutonomyMode,
  FactoryEventListener,
  FactoryHealthMetrics,
  FactoryOrchestrator,
  LiveFactoryTask,
} from "./factory-types.ts";
import { openProjectTasks } from "./project.ts";
import {
  currentHandoff,
  type FactoryRuntime,
  openFactoryRuntime,
} from "./runtime.ts";
import { recordApplicableTaskScores } from "./scorers.ts";

export type {
  CreateFactoryTaskInput,
  FactoryAutonomyMode,
  FactoryEventListener,
  FactoryHealthMetrics,
  FactoryOrchestrator,
  LiveFactoryTask,
  LiveGateState,
  LiveStageRun,
  StageScoreRecord,
} from "./factory-types.ts";

/** Opens a live Open Factory Spec orchestrator managing durable tasks, worktrees, Antigravity ACP workers, and gates. */
export const createFactoryOrchestrator = (options: {
  readonly acpCommand?: AcpServerCommand;
  readonly autonomyMode?: FactoryAutonomyMode;
  readonly factoryDir: string;
  readonly failureThreshold?: number;
  readonly projectDbPath?: string;
  readonly maxAutoFiles?: number;
  readonly maxConcurrentWorkers?: number;
  readonly maxStageTransitions?: number;
  readonly maxTaskTokens?: number;
  readonly verifyCandidate?: CandidateVerifier;
  readonly repoRoot: string;
  readonly runtimeDir?: string;
  readonly shadowTokenBudget?: number;
}): FactoryOrchestrator => {
  const repoRoot = resolve(options.repoRoot);
  const factoryDir = resolve(options.factoryDir);
  const autonomyMode: FactoryAutonomyMode = options.autonomyMode ?? "manual";
  const maxConcurrentWorkers = Math.max(1, options.maxConcurrentWorkers ?? 2);
  const maxAutoFiles = Math.max(1, options.maxAutoFiles ?? 12);
  const failureThreshold = Math.max(1, options.failureThreshold ?? 2);
  const maxStageTransitions = Math.max(1, options.maxStageTransitions ?? 16);
  const maxTaskTokens = Math.max(0, options.maxTaskTokens ?? 0);
  const shadowTokenBudget = options.shadowTokenBudget;
  const runtimeDir = resolve(
    options.runtimeDir ?? join(repoRoot, ".lion/factory")
  );
  const worktreesDir = join(runtimeDir, "worktrees");
  const journalsDir = join(runtimeDir, "journals");
  mkdirSync(worktreesDir, { recursive: true });
  mkdirSync(journalsDir, { recursive: true });

  const tasks = new Map<string, LiveFactoryTask>();
  const runtimes = new Map<string, Promise<FactoryRuntime>>();
  const activeSessions = new Map<string, AcpActiveSessionHandle>();
  const activeLoops = new Map<string, Promise<LiveFactoryTask>>();
  const workerPool = createWorkerSlotPool(maxConcurrentWorkers);
  let mergeQueue: Promise<unknown> = Promise.resolve();
  const stopRequested = new Set<string>();
  const listeners = new Set<FactoryEventListener>();

  const computeMetrics = (): FactoryHealthMetrics =>
    computeFactoryHealthMetrics({
      failureThreshold,
      maxConcurrentWorkers,
      runningWorkers: workerPool.runningCount(),
      ...(shadowTokenBudget === undefined ? {} : { shadowTokenBudget }),
      tasks: [...tasks.values()],
    });

  const project = openProjectTasks(
    options.projectDbPath ?? join(factoryDir, "project.json"),
    runtimeDir
  );
  for (const t of project.tasks) {
    tasks.set(t.id, t);
  }

  const requireTask = (taskId: string) => {
    const task = tasks.get(taskId);
    if (!task) {
      throw new Error(`Unknown task "${taskId}"`);
    }
    return task;
  };

  const persistTasks = () => project.commit(tasks.values());

  const persistAndBroadcast = (task: LiveFactoryTask): void => {
    task.updatedAt = new Date().toISOString();
    persistTasks();
    for (const listener of listeners) {
      listener({ task, taskId: task.id, type: "task_updated" });
    }
  };

  const score = (
    task: LiveFactoryTask,
    rt: FactoryRuntime,
    stage: string,
    isTaskComplete: boolean
  ) =>
    recordApplicableTaskScores({
      attempt: task.stageRuns.length,
      factoryDir,
      ...(options.projectDbPath === undefined
        ? {}
        : { projectDbPath: options.projectDbPath }),
      isTaskComplete,
      recordScore: rt.recordScore,
      stage,
      task,
    });

  const syncRuntimeState = async (
    task: LiveFactoryTask,
    rt: FactoryRuntime
  ): Promise<void> => {
    task.activeStageRunning = false;
    task.proposedActs = [...(await rt.previewNextActs())];
    task.revision = rt.journal.revision;
    const tip = rt.trace().at(-1);
    if (tip !== undefined) {
      task.stage = tip.state.stage;
      task.status = tip.state.status;
      task.headSha = tip.state.headSha || task.headSha;
      if (tip.state.status === "waiting_gate") {
        task.gate = {
          decision: "pending",
          gateName: rt.gateFor(task.stage),
          requiredSha: task.headSha,
          stage: task.stage,
        };
      }
    }
    const lastRun = task.stageRuns.at(-1);
    if (lastRun?.finishedAt === null) {
      Object.assign(lastRun, {
        ok: false,
        exitCode: 1,
        faultKind: "harness",
        finishedAt: new Date().toISOString(),
      });
    }
    if (lastRun !== undefined && lastRun.finishedAt !== null) {
      if (lastRun.stage === "verify") {
        task.traceReport = (await rt.verifyRunTrace()).report;
      }
      await score(task, rt, lastRun.stage, false);
    }
    refreshTaskGitState(task, repoRoot);
    persistAndBroadcast(task);
  };

  const ensureRuntime = (task: LiveFactoryTask): Promise<FactoryRuntime> => {
    const existing = runtimes.get(task.id);
    if (existing !== undefined) {
      return existing;
    }
    const rt = openFactoryRuntime({
      factoryDir,
      harness: createTaskStreamingHarness({
        ...(options.acpCommand === undefined
          ? {}
          : { acpCommand: options.acpCommand }),
        activeSessions,
        verifyCandidate:
          options.verifyCandidate ??
          ((cwd, sha) => freezeAcceptance(repoRoot, task.baseSha)(cwd, sha)),
        factoryDir,
        ...(options.projectDbPath === undefined
          ? {}
          : { projectDbPath: options.projectDbPath }),
        maxAutoFiles,
        maxTaskTokens,
        onUpdate: persistAndBroadcast,
        repoRoot,
        task,
      }),
      repoRoot: task.worktreePath ?? repoRoot,
      storeDir: join(journalsDir, task.id),
    });
    runtimes.set(task.id, rt);
    rt.catch(() => runtimes.delete(task.id));
    return rt;
  };

  const verifyTaskTraceInternal = async (
    taskId: string
  ): Promise<LiveFactoryTask> => {
    const task = requireTask(taskId);
    const rt = await ensureRuntime(task);
    task.mergeAuthorized = false;
    task.traceReport = (await rt.verifyRunTrace()).report;
    await score(task, rt, task.stage, task.status === "completed");
    // Score writes update the journal. Sign and authorize the final snapshot.
    const keyPair = await loadOrCreateFactorySigningKey(runtimeDir);
    const verified = await rt.verifyRunTrace(keyPair);
    task.traceReport = verified.report;
    task.envelopeHash = verified.envelope?.payloadHash ?? null;
    task.revision = rt.journal.revision;
    const tip = rt.trace().at(-1);
    const traceOk =
      currentHandoff(rt.journal, verified.report) &&
      tip?.taskId === taskId &&
      tip.state.headSha === task.headSha;
    const metrics = computeMetrics();
    const auth = evaluateTaskMergeAuthorization({
      autonomyMode,
      circuitBreakerOpen: metrics.circuitBreakerOpen,
      maxAutoFiles,
      task,
      traceOk,
    });
    task.riskTier = auth.riskTier;
    task.mergeAuthorized = auth.mergeAuthorized;
    persistAndBroadcast(task);
    return task;
  };

  const stepTaskInternal = async (taskId: string): Promise<LiveFactoryTask> => {
    const task = requireTask(taskId);
    if (task.activeStageRunning) {
      return task;
    }
    const rt = await ensureRuntime(task);
    await rt.step();
    await syncRuntimeState(task, rt);
    if (task.status === "completed") {
      await verifyTaskTraceInternal(taskId);
    }
    return task;
  };

  const mergeTaskBranchInternal = (
    taskId: string
  ): Promise<LiveFactoryTask> => {
    const runMerge = async (): Promise<LiveFactoryTask> => {
      const task = requireTask(taskId);
      const rt = await ensureRuntime(task);
      refreshTaskGitState(task, repoRoot);
      await verifyTaskTraceInternal(taskId);
      if (
        !(task.mergeAuthorized && currentHandoff(rt.journal, task.traceReport))
      ) {
        task.mergeAuthorized = false;
        throw new Error(
          `Fail-closed merge guard rejected "${taskId}": requires authorization, passing clean-context review, and verified proof/trace.`
        );
      }
      executeLocalVerifiedMerge(
        task,
        repoRoot,
        options.verifyCandidate ?? freezeAcceptance(repoRoot, task.baseSha)
      );
      persistAndBroadcast(task);
      return task;
    };
    const next = mergeQueue.then(runMerge, runMerge);
    mergeQueue = next.catch(() => undefined);
    return next;
  };

  const runTaskUntilPauseInternal = (
    taskId: string
  ): Promise<LiveFactoryTask> => {
    const existing = activeLoops.get(taskId);
    if (existing !== undefined) {
      return existing;
    }
    const task = tasks.get(taskId);
    if (task === undefined) {
      return Promise.reject(new Error(`Unknown task "${taskId}"`));
    }
    const loopPromise = (async (): Promise<LiveFactoryTask> => {
      await workerPool.acquire(taskId);
      stopRequested.delete(taskId);
      task.autoRunning = true;
      persistAndBroadcast(task);
      try {
        let hitLoopCap = true;
        for (let i = 0; i < maxStageTransitions; i += 1) {
          if (
            stopRequested.has(taskId) ||
            task.status === "completed" ||
            task.status === "failed"
          ) {
            hitLoopCap = false;
            break;
          }
          if (enforceTaskTokenBudget(task, maxTaskTokens)) {
            persistAndBroadcast(task);
            hitLoopCap = false;
            break;
          }
          if (task.status === "waiting_gate") {
            const metrics = computeMetrics();
            if (
              !shouldAutoApproveWaitingGate({
                autonomyMode,
                circuitBreakerOpen: metrics.circuitBreakerOpen,
                maxAutoFiles,
                task,
              })
            ) {
              persistAndBroadcast(task);
              hitLoopCap = false;
              break;
            }
            const rt = await ensureRuntime(task);
            const gateName = rt.gateFor(task.stage);
            await rt.approveGate(taskId, gateName, task.headSha, "approved");
            task.gate = {
              autoApproved: true,
              decidedAt: new Date().toISOString(),
              decision: "approved",
              feedback: "Auto-approved (low-risk tier, circuit breaker closed)",
              gateName,
              requiredSha: task.headSha,
              stage: task.stage,
            };
            await syncRuntimeState(task, rt);
            continue;
          }
          const rt = await ensureRuntime(task);
          const res = await rt.step();
          await syncRuntimeState(task, rt);
          if ((task.status as LiveFactoryTask["status"]) === "failed") {
            const lastFault = task.stageRuns.at(-1)?.faultKind;
            task.failureKind =
              lastFault === "harness" ? "infra_transient" : "task_failed";
            persistAndBroadcast(task);
            hitLoopCap = false;
            break;
          }
          if (res.idle) {
            hitLoopCap = false;
            break;
          }
        }
        if (hitLoopCap && task.status === "running") {
          task.status = "waiting_gate";
          task.gate = {
            decision: "pending",
            feedback: `Stage transition limit (${maxStageTransitions}) reached without completion; operator review required.`,
            gateName: "loop_limit_reached",
            requiredSha: task.headSha,
            stage: task.stage,
          };
          persistAndBroadcast(task);
        }
        if (task.status === "completed") {
          await verifyTaskTraceInternal(taskId);
          if (
            autonomyMode === "risk_tiered" &&
            task.mergeAuthorized &&
            task.mergedAt === null &&
            task.branch !== null
          ) {
            await mergeTaskBranchInternal(taskId);
            task.autoLanded = true;
            persistAndBroadcast(task);
          }
        }
      } finally {
        task.autoRunning = false;
        workerPool.release(taskId);
        persistAndBroadcast(task);
      }
      return task;
    })().finally(() => {
      activeLoops.delete(taskId);
    });
    activeLoops.set(taskId, loopPromise);
    return loopPromise;
  };

  return {
    cleanupWorktree: async (taskId) => {
      const task = requireTask(taskId);
      removeTaskWorktree(repoRoot, task.worktreePath);
      task.worktreePath = null;
      persistAndBroadcast(task);
      return await Promise.resolve(task);
    },

    createTask: async (input) => {
      const id = `task-${String(tasks.size + 1).padStart(3, "0")}-${Date.now().toString(36).slice(-4)}`;
      project.validateTask(id, input.title.trim(), input.goal.trim());
      const { baseSha, branch, worktreePath } = createTaskWorktree(
        repoRoot,
        worktreesDir,
        id
      );
      const task = buildInitialFactoryTask({
        baseSha,
        branch,
        id,
        input,
        worktreePath,
      });
      tasks.set(id, task);

      const rt = await ensureRuntime(task);
      await rt.enqueueTask({
        deliveryId: `ui-${id}`,
        headSha: baseSha,
        maxRetries: 3,
        sourceKind: "studio",
        stage: "triage",
        taskId: id,
        worker: input.initialWorker ?? "triage",
      });
      await syncRuntimeState(task, rt);

      if (input.recordIntent === true) {
        await recordLiveTaskIntent({
          projectDbPath: options.projectDbPath,
          locator: `task:${id}:prompt`,
          sourceKind: "user_explicit",
          task,
          text: `${task.title}: ${task.goal}`,
        });
      }
      if (input.autoStart !== false) {
        runTaskUntilPauseInternal(id).catch(() => undefined);
      }
      return task;
    },

    decideGate: async (taskId, input) => {
      const task = requireTask(taskId);
      const rt = await ensureRuntime(task);
      const gateName = task.gate?.gateName;
      if (!gateName || task.status !== "waiting_gate") {
        throw new Error("No pending gate");
      }
      if (input.recordIntent && input.feedback?.trim()) {
        project.validateGoal(taskId, input.feedback);
      }
      if (
        gateName !== "loop_limit_reached" &&
        gateName !== "budget_exhausted"
      ) {
        await rt.approveGate(taskId, gateName, task.headSha, input.decision);
      }
      task.intervened = true;
      task.gate = {
        decidedAt: new Date().toISOString(),
        decision: input.decision,
        ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
        gateName,
        requiredSha: task.headSha,
        stage: task.stage,
      };
      await syncRuntimeState(task, rt);
      if (
        input.recordIntent === true &&
        input.feedback !== undefined &&
        input.feedback.trim().length > 0
      ) {
        await recordLiveTaskIntent({
          projectDbPath: options.projectDbPath,
          locator: `gate:${taskId}:${gateName}`,
          sourceKind: "gate_answer",
          task,
          text: input.feedback,
        });
      }
      if (input.decision === "approved") {
        runTaskUntilPauseInternal(taskId).catch(() => undefined);
      }
      return task;
    },

    deleteTask: (taskId) => {
      const task = tasks.get(taskId);
      if (task === undefined) {
        return Promise.resolve();
      }
      stopRequested.add(taskId);
      activeSessions.get(taskId)?.cancel();
      activeSessions.delete(taskId);
      removeTaskWorktree(repoRoot, task.worktreePath);
      if (task.branch !== null) {
        runGitSync(repoRoot, ["branch", "-D", task.branch]);
      }
      rmSync(join(journalsDir, taskId), { force: true, recursive: true });
      runtimes.delete(taskId);
      tasks.delete(taskId);
      persistTasks();
      for (const listener of listeners) {
        listener({ taskId, type: "task_deleted" });
      }
      return Promise.resolve();
    },

    dispose: () => {
      for (const session of activeSessions.values()) {
        session.cancel();
      }
      activeSessions.clear();
    },

    getMetrics: computeMetrics,
    getTask: (taskId) => tasks.get(taskId),
    listTasks: () => [...tasks.values()].reverse(),

    mergeTaskBranch: mergeTaskBranchInternal,

    recordRevert: (taskId) => {
      const task = requireTask(taskId);
      task.revertedAt = new Date().toISOString();
      persistAndBroadcast(task);
      return task;
    },

    resumeInFlightTasks: () => {
      for (const task of tasks.values()) {
        if (task.status === "running" && !activeLoops.has(task.id)) {
          runTaskUntilPauseInternal(task.id).catch(() => undefined);
        }
      }
    },

    retryTask: async (taskId) => {
      const task = requireTask(taskId);
      stopRequested.delete(taskId);
      if (task.status === "failed") {
        const rt = await ensureRuntime(task);
        await rt.resetTaskForRetry(taskId);
        task.status = "running";
        task.failureKind = undefined;
        await syncRuntimeState(task, rt);
      }
      return await runTaskUntilPauseInternal(taskId);
    },

    runTaskUntilPause: runTaskUntilPauseInternal,
    stepTask: stepTaskInternal,

    stopTask: (taskId) => {
      const task = requireTask(taskId);
      stopRequested.add(taskId);
      task.autoRunning = false;
      activeSessions.get(taskId)?.cancel();
      activeSessions.delete(taskId);
      persistAndBroadcast(task);
      return task;
    },

    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    verifyTaskTrace: verifyTaskTraceInternal,
  };
};
