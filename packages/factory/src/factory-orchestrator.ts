/**
 * Real live Open Factory Spec orchestrator.
 * Manages persistent factory tasks backed by Lion's durable JournaledDatabase WAL,
 * isolated per-task git worktree branches (`factory/<taskId>`), live streaming workers,
 * SHA-pinned human gate approvals with Intent DB capture, and live proof/trace envelopes.
 */

import { mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { generateSigningKeyPair } from "@lionlang/core/logic";
import { Effect } from "effect";
import type { AcpActiveSessionHandle, AcpServerCommand } from "./acp-client.ts";
import {
  createTaskStreamingHarness,
  recordLiveTaskIntent,
  refreshTaskGitState,
  runGitSync,
} from "./factory-exec.ts";
import {
  computeFactoryHealthMetrics,
  createTaskWorktree,
  executeLocalVerifiedMerge,
  loadPersistedTasks,
  persistTasksToFile,
  removeTaskWorktree,
} from "./factory-metrics.ts";
import type {
  FactoryAutonomyMode,
  FactoryEventListener,
  FactoryHealthMetrics,
  FactoryOrchestrator,
  LiveFactoryTask,
} from "./factory-types.ts";
import { type FactoryRuntime, openFactoryRuntime } from "./runtime.ts";
import {
  canAutoApproveGate,
  canAutoMergeBranch,
  canMergeOrDismiss,
  classifyChangeRisk,
} from "./runtime-kernel.ts";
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
  readonly intentDbPath?: string;
  readonly maxAutoFiles?: number;
  readonly maxConcurrentWorkers?: number;
  readonly repoRoot: string;
  readonly runtimeDir?: string;
}): FactoryOrchestrator => {
  const repoRoot = resolve(options.repoRoot);
  const factoryDir = resolve(options.factoryDir);
  const autonomyMode: FactoryAutonomyMode = options.autonomyMode ?? "manual";
  const maxConcurrentWorkers = Math.max(1, options.maxConcurrentWorkers ?? 2);
  const maxAutoFiles = Math.max(1, options.maxAutoFiles ?? 12);
  const failureThreshold = Math.max(1, options.failureThreshold ?? 2);
  const runtimeDir = resolve(
    options.runtimeDir ?? join(repoRoot, ".lion", "factory")
  );
  const worktreesDir = join(runtimeDir, "worktrees");
  const journalsDir = join(runtimeDir, "journals");
  const tasksFile = join(runtimeDir, "tasks.json");
  mkdirSync(worktreesDir, { recursive: true });
  mkdirSync(journalsDir, { recursive: true });

  const tasks = new Map<string, LiveFactoryTask>();
  const runtimes = new Map<string, FactoryRuntime>();
  const activeSessions = new Map<string, AcpActiveSessionHandle>();
  const activeLoops = new Map<string, Promise<LiveFactoryTask>>();
  const activeWorkers = new Set<string>();
  const workerWaiters: (() => void)[] = [];
  let mergeQueue: Promise<unknown> = Promise.resolve();
  const stopRequested = new Set<string>();
  const listeners = new Set<FactoryEventListener>();

  const acquireWorkerSlot = async (taskId: string): Promise<void> => {
    while (
      activeWorkers.size >= maxConcurrentWorkers &&
      !activeWorkers.has(taskId)
    ) {
      await new Promise<void>((res) => {
        workerWaiters.push(res);
      });
    }
    activeWorkers.add(taskId);
  };

  const releaseWorkerSlot = (taskId: string): void => {
    activeWorkers.delete(taskId);
    const next = workerWaiters.shift();
    if (next !== undefined) {
      next();
    }
  };

  const computeMetrics = (): FactoryHealthMetrics =>
    computeFactoryHealthMetrics({
      failureThreshold,
      maxConcurrentWorkers,
      runningWorkers: activeWorkers.size,
      tasks: [...tasks.values()],
    });

  for (const t of loadPersistedTasks(tasksFile)) {
    tasks.set(t.id, t);
  }

  const persistTasks = (): void => {
    persistTasksToFile(tasksFile, tasks.values());
  };

  const persistAndBroadcast = (task: LiveFactoryTask): void => {
    task.updatedAt = new Date().toISOString();
    persistTasks();
    for (const listener of listeners) {
      listener({ task, taskId: task.id, type: "task_updated" });
    }
  };

  const syncRuntimeState = async (
    task: LiveFactoryTask,
    rt: FactoryRuntime
  ): Promise<void> => {
    const acts = await rt.previewNextActs();
    task.proposedActs = acts.map((a) => ({
      id: a.id,
      kind: a.kind,
      payload: a.payload,
    }));
    task.revision = rt.journal.revision;
    const tip = rt.trace().at(-1);
    if (tip !== undefined) {
      task.stage = tip.state.stage;
      task.status = tip.state.status;
      task.headSha = tip.state.headSha || task.headSha;
      if (tip.state.status === "waiting_gate") {
        task.gate = {
          decision: "pending",
          gateName: "proof_architecture_signoff",
          requiredSha: task.headSha,
          stage: task.stage,
        };
      }
    }
    refreshTaskGitState(task, repoRoot);
    persistAndBroadcast(task);
  };

  const ensureRuntime = async (
    task: LiveFactoryTask
  ): Promise<FactoryRuntime> => {
    const existing = runtimes.get(task.id);
    if (existing !== undefined) {
      return existing;
    }
    const storeDir = join(journalsDir, task.id);
    mkdirSync(storeDir, { recursive: true });
    const rt = await openFactoryRuntime({
      factoryDir,
      harness: createTaskStreamingHarness({
        ...(options.acpCommand === undefined
          ? {}
          : { acpCommand: options.acpCommand }),
        activeSessions,
        factoryDir,
        ...(options.intentDbPath === undefined
          ? {}
          : { intentDbPath: options.intentDbPath }),
        onUpdate: persistAndBroadcast,
        repoRoot,
        task,
      }),
      repoRoot: task.worktreePath ?? repoRoot,
      storeDir,
    });
    runtimes.set(task.id, rt);
    return rt;
  };

  const verifyTaskTraceInternal = async (
    taskId: string
  ): Promise<LiveFactoryTask> => {
    const task = tasks.get(taskId);
    if (task === undefined) {
      throw new Error(`Unknown task "${taskId}"`);
    }
    const rt = await ensureRuntime(task);
    const keyPair = await Effect.runPromise(generateSigningKeyPair());
    const verified = await rt.verifyRunTrace(keyPair);
    task.traceReport = verified.report;
    task.envelopeHash = verified.envelope?.payloadHash ?? null;
    const reviewOk = task.stageRuns.some(
      (r) => r.stage === "review" && r.reviewVerdict === "approved"
    );
    const verifyOk = task.stageRuns.some(
      (r) => r.stage === "verify" && r.ok === true
    );
    const traceOk = verified.report.proved && verified.report.kernelValid;
    const explicitHumanOk =
      task.gate?.decision === "approved" && task.gate.autoApproved !== true;
    const riskTier = classifyChangeRisk(task.changedFiles ?? [], maxAutoFiles);
    task.riskTier = riskTier;
    const metrics = computeMetrics();
    task.mergeAuthorized =
      autonomyMode === "risk_tiered"
        ? canAutoMergeBranch(
            riskTier,
            explicitHumanOk,
            reviewOk,
            traceOk,
            verifyOk,
            metrics.circuitBreakerOpen
          )
        : canMergeOrDismiss(explicitHumanOk, reviewOk, traceOk);
    await recordApplicableTaskScores({
      factoryDir,
      ...(options.intentDbPath === undefined
        ? {}
        : { intentDbPath: options.intentDbPath }),
      isTaskComplete: task.status === "completed",
      recordScore: rt.recordScore,
      stage: task.stage,
      task,
    });
    persistAndBroadcast(task);
    return task;
  };

  const stepTaskInternal = async (taskId: string): Promise<LiveFactoryTask> => {
    const task = tasks.get(taskId);
    if (task === undefined) {
      throw new Error(`Unknown task "${taskId}"`);
    }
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
      const task = tasks.get(taskId);
      if (task === undefined) {
        throw new Error(`Unknown task "${taskId}"`);
      }
      if (!task.mergeAuthorized) {
        await verifyTaskTraceInternal(taskId);
      }
      if (!task.mergeAuthorized) {
        throw new Error(
          `Fail-closed merge guard rejected "${taskId}": requires authorization, passing clean-context review, and verified proof/trace.`
        );
      }
      executeLocalVerifiedMerge(task, repoRoot);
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
      await acquireWorkerSlot(taskId);
      stopRequested.delete(taskId);
      task.autoRunning = true;
      persistAndBroadcast(task);
      try {
        for (let i = 0; i < 12; i += 1) {
          if (
            stopRequested.has(taskId) ||
            task.status === "completed" ||
            task.status === "failed"
          ) {
            break;
          }
          if (task.status === "waiting_gate") {
            if (autonomyMode !== "risk_tiered") {
              break;
            }
            const candidatePaths =
              (task.changedFiles?.length ?? 0) > 0
                ? (task.changedFiles ?? [])
                : (task.targetPaths ?? []);
            const tier = classifyChangeRisk(candidatePaths, maxAutoFiles);
            task.riskTier = tier;
            const metrics = computeMetrics();
            if (!canAutoApproveGate(tier, metrics.circuitBreakerOpen)) {
              persistAndBroadcast(task);
              break;
            }
            const rtGate = await ensureRuntime(task);
            const gateName =
              task.gate?.gateName ?? "proof_architecture_signoff";
            await rtGate.approveGate(
              taskId,
              gateName,
              task.headSha,
              "approved"
            );
            task.gate = {
              autoApproved: true,
              decidedAt: new Date().toISOString(),
              decision: "approved",
              feedback: "Auto-approved (low-risk tier, circuit breaker closed)",
              gateName,
              requiredSha: task.headSha,
              stage: task.stage,
            };
            await syncRuntimeState(task, rtGate);
            continue;
          }
          const rt = await ensureRuntime(task);
          const res = await rt.step();
          await syncRuntimeState(task, rt);
          if (res.idle) {
            break;
          }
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
        releaseWorkerSlot(taskId);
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
    cleanupWorktree: (taskId) => {
      const task = tasks.get(taskId);
      if (task === undefined) {
        return Promise.reject(new Error(`Unknown task "${taskId}"`));
      }
      removeTaskWorktree(repoRoot, task.worktreePath);
      task.worktreePath = null;
      persistAndBroadcast(task);
      return Promise.resolve(task);
    },

    createTask: async (input) => {
      const id = `task-${String(tasks.size + 1).padStart(3, "0")}-${Date.now().toString(36).slice(-4)}`;
      const { baseSha, branch, worktreePath } = createTaskWorktree(
        repoRoot,
        worktreesDir,
        id
      );

      const now = new Date().toISOString();
      const task: LiveFactoryTask = {
        activeStageRunning: false,
        autoRunning: false,
        baseSha,
        branch,
        createdAt: now,
        envelopeHash: null,
        gate: null,
        gitDiff: "",
        gitStatus: "",
        goal: input.goal.trim(),
        headSha: baseSha,
        id,
        mergeAuthorized: false,
        mergedAt: null,
        mergedSha: null,
        proposedActs: [],
        revision: 0,
        ...(input.sourceAutomation === undefined
          ? {}
          : { sourceAutomation: input.sourceAutomation }),
        stage: "triage",
        stageRuns: [],
        status: "running",
        ...(input.targetPaths === undefined
          ? {}
          : { targetPaths: [...input.targetPaths] }),
        title: input.title.trim(),
        traceReport: null,
        updatedAt: now,
        worktreePath,
      };
      tasks.set(id, task);

      const rt = await ensureRuntime(task);
      await rt.enqueueTask({
        deliveryId: `ui-${id}`,
        headSha: baseSha,
        maxRetries: 3,
        sourceKind: "studio",
        stage: "triage",
        taskId: id,
        worker: "triage",
      });
      await syncRuntimeState(task, rt);

      if (input.recordIntent === true) {
        await recordLiveTaskIntent({
          intentDbPath: options.intentDbPath,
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
      const task = tasks.get(taskId);
      if (task === undefined) {
        throw new Error(`Unknown task "${taskId}"`);
      }
      const rt = await ensureRuntime(task);
      const gateName = task.gate?.gateName ?? "proof_architecture_signoff";
      await rt.approveGate(taskId, gateName, task.headSha, input.decision);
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
          intentDbPath: options.intentDbPath,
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
      const session = activeSessions.get(taskId);
      if (session !== undefined) {
        session.cancel();
        activeSessions.delete(taskId);
      }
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
      const task = tasks.get(taskId);
      if (task === undefined) {
        throw new Error(`Unknown task "${taskId}"`);
      }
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
      const task = tasks.get(taskId);
      if (task === undefined) {
        throw new Error(`Unknown task "${taskId}"`);
      }
      stopRequested.delete(taskId);
      if (task.status === "failed") {
        task.status = "running";
        persistAndBroadcast(task);
      }
      return await runTaskUntilPauseInternal(taskId);
    },

    runTaskUntilPause: runTaskUntilPauseInternal,
    stepTask: stepTaskInternal,

    stopTask: (taskId) => {
      const task = tasks.get(taskId);
      if (task === undefined) {
        throw new Error(`Unknown task "${taskId}"`);
      }
      stopRequested.add(taskId);
      task.autoRunning = false;
      const session = activeSessions.get(taskId);
      if (session !== undefined) {
        session.cancel();
        activeSessions.delete(taskId);
      }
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
