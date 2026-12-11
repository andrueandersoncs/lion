/**
 * Real live Open Factory Spec orchestrator.
 * Manages persistent factory tasks backed by Lion's durable JournaledDatabase WAL,
 * isolated per-task git worktree branches (`factory/<taskId>`), live streaming workers,
 * SHA-pinned human gate approvals with Intent DB capture, and live proof/trace envelopes.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
import type {
  FactoryEventListener,
  FactoryOrchestrator,
  LiveFactoryTask,
} from "./factory-types.ts";
import { type FactoryRuntime, openFactoryRuntime } from "./runtime.ts";
import { canMergeOrDismiss } from "./runtime-kernel.ts";

export type {
  CreateFactoryTaskInput,
  FactoryEventListener,
  FactoryOrchestrator,
  LiveFactoryTask,
  LiveGateState,
  LiveStageRun,
} from "./factory-types.ts";

/** Opens a live Open Factory Spec orchestrator managing durable tasks, worktrees, Antigravity ACP workers, and gates. */
export const createFactoryOrchestrator = (options: {
  readonly acpCommand?: AcpServerCommand;
  readonly factoryDir: string;
  readonly intentDbPath?: string;
  readonly repoRoot: string;
  readonly runtimeDir?: string;
}): FactoryOrchestrator => {
  const repoRoot = resolve(options.repoRoot);
  const factoryDir = resolve(options.factoryDir);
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
  const stopRequested = new Set<string>();
  const listeners = new Set<FactoryEventListener>();

  if (existsSync(tasksFile)) {
    try {
      const saved = JSON.parse(
        readFileSync(tasksFile, "utf8")
      ) as LiveFactoryTask[];
      for (const t of saved) {
        t.activeStageRunning = false;
        t.autoRunning = false;
        tasks.set(t.id, t);
      }
    } catch {
      // Fresh registry starts cleanly if saved file is unreadable.
    }
  }

  const persistTasks = (): void => {
    try {
      writeFileSync(
        tasksFile,
        JSON.stringify([...tasks.values()], null, 2),
        "utf8"
      );
    } catch {
      // Best-effort snapshot persistence.
    }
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
    const humanOk = task.gate?.decision === "approved";
    task.mergeAuthorized = canMergeOrDismiss(
      humanOk,
      reviewOk,
      verified.report.proved && verified.report.kernelValid
    );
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
      stopRequested.delete(taskId);
      task.autoRunning = true;
      persistAndBroadcast(task);
      try {
        for (let i = 0; i < 12; i += 1) {
          if (
            stopRequested.has(taskId) ||
            task.status === "waiting_gate" ||
            task.status === "completed" ||
            task.status === "failed"
          ) {
            break;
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
        }
      } finally {
        task.autoRunning = false;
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
      if (task.worktreePath !== null && existsSync(task.worktreePath)) {
        runGitSync(repoRoot, [
          "worktree",
          "remove",
          "--force",
          task.worktreePath,
        ]);
        rmSync(task.worktreePath, { force: true, recursive: true });
      }
      task.worktreePath = null;
      persistAndBroadcast(task);
      return Promise.resolve(task);
    },

    createTask: async (input) => {
      const id = `task-${String(tasks.size + 1).padStart(3, "0")}-${Date.now().toString(36).slice(-4)}`;
      const headRes = runGitSync(repoRoot, ["rev-parse", "HEAD"]);
      const baseSha =
        headRes.ok && headRes.stdout.trim().length === 40
          ? headRes.stdout.trim()
          : "0000000000000000000000000000000000000000";

      let branch: string | null = `factory/${id}`;
      let worktreePath: string | null = null;
      const candidateWt = join(worktreesDir, id);
      const addRes = runGitSync(repoRoot, [
        "worktree",
        "add",
        "-b",
        branch,
        candidateWt,
        baseSha,
      ]);
      if (addRes.ok) {
        worktreePath = candidateWt;
      } else {
        branch = null;
      }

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
        stage: "triage",
        stageRuns: [],
        status: "running",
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
      if (task.worktreePath !== null && existsSync(task.worktreePath)) {
        runGitSync(repoRoot, [
          "worktree",
          "remove",
          "--force",
          task.worktreePath,
        ]);
        rmSync(task.worktreePath, { force: true, recursive: true });
      }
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

    getTask: (taskId) => tasks.get(taskId),
    listTasks: () => [...tasks.values()].reverse(),

    mergeTaskBranch: async (taskId) => {
      const task = tasks.get(taskId);
      if (task === undefined) {
        throw new Error(`Unknown task "${taskId}"`);
      }
      if (!task.mergeAuthorized) {
        await verifyTaskTraceInternal(taskId);
      }
      if (!task.mergeAuthorized) {
        throw new Error(
          `Fail-closed merge guard rejected "${taskId}": requires explicit human gate approval, passing clean-context review, and verified proof/trace.`
        );
      }
      if (task.branch === null) {
        throw new Error(`Task "${taskId}" has no git branch to merge.`);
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
        runGitSync(repoRoot, [
          "worktree",
          "remove",
          "--force",
          task.worktreePath,
        ]);
        rmSync(task.worktreePath, { force: true, recursive: true });
        task.worktreePath = null;
      }
      persistAndBroadcast(task);
      return task;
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
