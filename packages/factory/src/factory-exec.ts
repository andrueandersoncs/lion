/**
 * Git worktree utilities, Antigravity ACP streaming stage execution (`agy acp --stdio`),
 * and live Intent DB directive capture for the Factory Orchestrator.
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { query } from "@lionlang/core";
import {
  type AcpActiveSessionHandle,
  type AcpServerCommand,
  runAcpStage,
} from "./acp-client.ts";
import { assembleStagePrompt } from "./factory-prompts.ts";
import type { LiveFactoryTask, LiveStageRun } from "./factory-types.ts";
import {
  buildSanitizedGitEnv,
  type StageRunRequest,
  type StageRunResult,
  type WorkerHarness,
} from "./harness.ts";
import { openIntentDatabase } from "./intent-db.ts";
import {
  classifyIntentPolarity,
  classifyIntentScope,
  isSecretBearingText,
} from "./intent-kernel.ts";
import { loadFactoryDatabase } from "./ofs-loader.ts";
import { executionModeForStage } from "./runtime-kernel.ts";

const MAX_LOG_CHARS = 32_000;

/** Runs a synchronous git command with sanitized GIT_* environment variables. */
export const runGitSync = (
  cwd: string,
  args: readonly string[]
): {
  readonly ok: boolean;
  readonly stderr: string;
  readonly stdout: string;
} => {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: buildSanitizedGitEnv(),
  });
  return {
    ok: res.status === 0,
    stderr: res.stderr ?? "",
    stdout: res.stdout ?? "",
  };
};

/** Refreshes live HEAD SHA, git status, and git diff from the task's isolated worktree. */
export const refreshTaskGitState = (
  task: LiveFactoryTask,
  repoRoot: string
): void => {
  const cwd =
    task.worktreePath !== null && existsSync(task.worktreePath)
      ? task.worktreePath
      : repoRoot;
  const rev = runGitSync(cwd, ["rev-parse", "HEAD"]);
  if (rev.ok && rev.stdout.trim().length === 40) {
    task.headSha = rev.stdout.trim();
  }
  const st = runGitSync(cwd, ["status", "--short"]);
  task.gitStatus = st.ok ? st.stdout.trim() : "";
  const diff = runGitSync(cwd, ["diff", task.baseSha]);
  const wtDiff = runGitSync(cwd, ["diff"]);
  const combined = diff.stdout.trim() || wtDiff.stdout.trim();
  task.gitDiff = combined.slice(0, 24_000);
  const nameDiff = runGitSync(cwd, ["diff", "--name-only", task.baseSha]);
  const untracked = runGitSync(cwd, [
    "ls-files",
    "--others",
    "--exclude-standard",
  ]);
  const paths = new Set<string>();
  for (const raw of [nameDiff.stdout, untracked.stdout]) {
    for (const line of raw.split("\n")) {
      const trimmed = line.trim();
      if (trimmed.length > 0) {
        paths.add(trimmed);
      }
    }
  }
  task.changedFiles = [...paths].sort();
};

const parseReviewVerdict = (
  output: string
): "approved" | "changes_requested" =>
  /VERDICT:\s*CHANGES_REQUESTED/i.test(output)
    ? "changes_requested"
    : "approved";

const deriveWorkerModel = async (
  factoryDir: string,
  worker: string
): Promise<string | undefined> => {
  try {
    const { database } = await loadFactoryDatabase(factoryDir);
    const rows = (await query(database, [
      "effective_worker_model",
      worker,
      "?m",
    ])) as readonly { readonly m: string }[];
    const derivedModel = rows[0]?.m;
    return derivedModel !== undefined && derivedModel.length > 0
      ? derivedModel
      : undefined;
  } catch {
    return undefined;
  }
};

/** Creates a live streaming Antigravity ACP WorkerHarness wired to a task's worktree, prompt assembly, and SSE emitter. */
export const createTaskStreamingHarness = (params: {
  readonly acpCommand?: AcpServerCommand;
  readonly activeSessions: Map<string, AcpActiveSessionHandle>;
  readonly factoryDir: string;
  readonly intentDbPath?: string;
  readonly onUpdate: (task: LiveFactoryTask) => void;
  readonly repoRoot: string;
  readonly task: LiveFactoryTask;
}): WorkerHarness => {
  const {
    acpCommand,
    activeSessions,
    factoryDir,
    intentDbPath,
    onUpdate,
    repoRoot,
    task,
  } = params;
  return {
    executeStage: async (req: StageRunRequest): Promise<StageRunResult> => {
      const executionMode = executionModeForStage(req.worker, req.scopeWorker);
      const modelId =
        req.modelId ?? (await deriveWorkerModel(factoryDir, req.worker));
      const promptCtx = {
        baseSha: task.baseSha,
        factoryDir,
        ...(task.gate?.feedback === undefined
          ? {}
          : { gateFeedback: task.gate.feedback }),
        gitDiff: task.gitDiff,
        goal: task.goal,
        headSha: task.headSha,
        ...(intentDbPath === undefined ? {} : { intentDbPath }),
        priorOutputs: task.stageRuns
          .filter((r) => r.finishedAt !== null)
          .map((r) => ({ output: r.output, stage: r.stage, worker: r.worker })),
        stage: req.stage,
        taskId: task.id,
        title: task.title,
        worker: req.worker,
      };
      const assembledPrompt = await assembleStagePrompt(promptCtx);
      const runEntry: LiveStageRun = {
        executionMode,
        exitCode: null,
        finishedAt: null,
        headSha: req.headSha,
        ...(modelId === undefined ? {} : { modelId }),
        ok: null,
        output: "",
        promptPreview: assembledPrompt.slice(0, 8000),
        stage: req.stage,
        startedAt: new Date().toISOString(),
        worker: req.worker,
      };
      task.stageRuns.push(runEntry);
      task.activeStageRunning = true;
      onUpdate(task);

      const cwd =
        task.worktreePath !== null && existsSync(task.worktreePath)
          ? task.worktreePath
          : repoRoot;
      const addDirs: string[] = [];
      const commonDir = runGitSync(cwd, ["rev-parse", "--git-common-dir"]);
      if (commonDir.ok && commonDir.stdout.trim().length > 0) {
        addDirs.push(commonDir.stdout.trim());
      }

      let logBuf = "";
      const acpRes = await runAcpStage({
        ...(acpCommand === undefined ? {} : { acpCommand }),
        addDirs,
        cwd,
        env: buildSanitizedGitEnv(),
        ...(modelId === undefined ? {} : { modelId }),
        onHandle: (handle) => {
          activeSessions.set(task.id, handle);
        },
        onText: (chunk) => {
          logBuf = (logBuf + chunk).slice(-MAX_LOG_CHARS);
          runEntry.output = logBuf;
          onUpdate(task);
        },
        onUsage: (tokens) => {
          runEntry.totalTokens = tokens;
          onUpdate(task);
        },
        prompt: assembledPrompt,
      });
      activeSessions.delete(task.id);

      const output = logBuf.length > 0 ? logBuf : acpRes.output;
      refreshTaskGitState(task, repoRoot);
      const verdict =
        req.stage === "review" ? parseReviewVerdict(output) : undefined;
      const requestedNextStage =
        req.stage === "triage" && /NEXT_STAGE:\s*end\b/i.test(output)
          ? "end"
          : undefined;
      const finished: LiveStageRun = {
        ...runEntry,
        durationMs: acpRes.durationMs,
        exitCode: acpRes.exitCode,
        finishedAt: new Date().toISOString(),
        headSha: task.headSha,
        ...(acpRes.modelId === undefined ? {} : { modelId: acpRes.modelId }),
        ok: acpRes.ok,
        output,
        ...(verdict === undefined ? {} : { reviewVerdict: verdict }),
        ...(acpRes.sessionId === undefined
          ? {}
          : { sessionId: acpRes.sessionId }),
        stopReason: acpRes.stopReason,
        ...(acpRes.totalTokens === undefined
          ? {}
          : { totalTokens: acpRes.totalTokens }),
      };
      task.stageRuns[task.stageRuns.length - 1] = finished;
      task.activeStageRunning = false;
      onUpdate(task);
      return {
        capturedIntentExcerpts: [],
        executionMode,
        exitCode: acpRes.exitCode,
        ...(acpRes.modelId === undefined ? {} : { modelId: acpRes.modelId }),
        nextHeadSha: task.headSha,
        ok: acpRes.ok,
        output,
        ...(requestedNextStage === undefined ? {} : { requestedNextStage }),
        ...(verdict === undefined ? {} : { reviewVerdict: verdict }),
        ...(acpRes.sessionId === undefined
          ? {}
          : { sessionId: acpRes.sessionId }),
        stopReason: acpRes.stopReason,
      };
    },
  };
};

/** Captures a human task prompt or gate answer directly into the live Lion Intent Fact Database. */
export const recordLiveTaskIntent = async (params: {
  readonly intentDbPath: string | undefined;
  readonly locator: string;
  readonly sourceKind: "gate_answer" | "user_explicit";
  readonly task: LiveFactoryTask;
  readonly text: string;
}): Promise<void> => {
  const { intentDbPath, locator, sourceKind, task, text } = params;
  if (
    intentDbPath === undefined ||
    text.trim().length < 12 ||
    isSecretBearingText(text)
  ) {
    return;
  }
  const handle = await openIntentDatabase(intentDbPath);
  const cleaned = text.trim().replaceAll(/\s+/g, " ").slice(0, 220);
  const hasProhib = /\b(never|must not|do not|don't|forbid|avoid)\b/i.test(
    cleaned
  );
  const hasReq = /\b(must|always|require|enforce|ensure|keep|prove)\b/i.test(
    cleaned
  );
  const polarity = classifyIntentPolarity(hasProhib, hasReq);
  const scope = classifyIntentScope(
    /\bfactory|gate|worker|blueprint\b/i.test(cleaned),
    /\bproof|test|verify|vacuous\b/i.test(cleaned),
    /\bperf|speed|bench\b/i.test(cleaned),
    /\bui|visual|studio|ux\b/i.test(cleaned),
    /\barchitecture|spec|lion\b/i.test(cleaned)
  );
  await handle.recordIntent(
    {
      cwd: "lion",
      gitBranch: task.branch ?? "open_factory_spec_lion",
      sessionId: `factory:${task.id}`,
      sourcePath: `factory:${task.id}`,
      sourceTool: "factory",
      startedAt: task.createdAt,
    },
    {
      excerpt: cleaned,
      locator,
      polarity,
      recordedAt: new Date().toISOString(),
      revision: task.revision + 1,
      scope,
      sessionId: `factory:${task.id}`,
      sourceFile: `factory:${task.id}`,
      sourceKind,
      statement: cleaned,
      tags: ["factory-live", task.id, scope],
      topic: `factory:${task.id}:${polarity}`,
    }
  );
  handle.saveToFile(intentDbPath);
};
