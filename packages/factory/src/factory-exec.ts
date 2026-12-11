/**
 * Git worktree utilities, streaming worker subprocess execution (`claude-code` / `codex` /
 * `shell` / `mock`), and live Intent DB directive capture for the Factory Orchestrator.
 */

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { query } from "@lionlang/core";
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
import {
  executionModeForStage,
  isAgySuccessStatus,
  selectWorkerHarness,
} from "./runtime-kernel.ts";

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
};

const parseReviewVerdict = (
  output: string
): "approved" | "changes_requested" =>
  /VERDICT:\s*CHANGES_REQUESTED/i.test(output)
    ? "changes_requested"
    : "approved";

export interface AgyStreamEventSummary {
  readonly failed?: boolean;
  readonly text: string;
}

/** Formats one `agy --output-format stream-json` NDJSON event line for live terminal streaming. */
export const formatAgyStreamEvent = (line: string): AgyStreamEventSummary => {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return { text: "" };
  }
  try {
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    if (obj.event === "init") {
      const init = (obj.init ?? {}) as Record<string, unknown>;
      const cid = String(obj.conversation_id ?? "");
      const perm = String(init.permission_mode ?? "auto");
      const model =
        init.model === undefined ? "" : ` model=${String(init.model)}`;
      return {
        text: `[agy:init] conversation=${cid.slice(0, 8)} mode=${perm}${model}\n`,
      };
    }
    if (obj.event === "step_update") {
      const su = (obj.step_update ?? {}) as Record<string, unknown>;
      if (
        su.step_type === "agent_response" &&
        typeof su.text_delta === "string"
      ) {
        return { text: su.text_delta };
      }
      if (su.step_type === "tool" && su.state === "DONE") {
        const ti = (su.tool_info ?? {}) as Record<string, unknown>;
        const name = String(ti.name ?? su.tool_name ?? "tool");
        const params = (ti.parameters ?? {}) as Record<string, unknown>;
        const detail =
          typeof params.CommandLine === "string"
            ? ` $ ${params.CommandLine}`
            : typeof params.Path === "string"
              ? ` ${params.Path}`
              : "";
        const err = ti.error as Record<string, unknown> | undefined;
        const suffix =
          err === undefined
            ? ""
            : ` ERROR: ${String(err.message ?? err.type ?? "failed")}`;
        return { text: `\n[agy:tool:${name}]${detail}${suffix}\n` };
      }
      return { text: "" };
    }
    if (obj.event === "result") {
      const res = (obj.result ?? {}) as Record<string, unknown>;
      const status = String(res.status ?? "UNKNOWN");
      const usage = (res.usage ?? {}) as Record<string, unknown>;
      const tokens =
        typeof usage.total_tokens === "number"
          ? ` tokens=${usage.total_tokens}`
          : "";
      const errText =
        typeof res.error === "string" && res.error.length > 0
          ? ` error=${res.error}`
          : "";
      return {
        failed: !isAgySuccessStatus(status),
        text: `\n[agy:result] status=${status}${tokens}${errText}\n`,
      };
    }
    return { text: "" };
  } catch {
    return { text: `${trimmed}\n` };
  }
};

/** Creates a live streaming WorkerHarness wired to a task's worktree, prompt assembly, and SSE emitter. */
export const createTaskStreamingHarness = (params: {
  readonly activeProcs: Map<string, ChildProcess>;
  readonly factoryDir: string;
  readonly intentDbPath?: string;
  readonly onUpdate: (task: LiveFactoryTask) => void;
  readonly repoRoot: string;
  readonly task: LiveFactoryTask;
}): WorkerHarness => {
  const { activeProcs, factoryDir, intentDbPath, onUpdate, repoRoot, task } =
    params;
  return {
    executeStage: async (req: StageRunRequest): Promise<StageRunResult> => {
      const executionMode = executionModeForStage(req.worker, req.scopeWorker);
      const harnessKind = selectWorkerHarness(task.harness, "mock");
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
        ...(task.shellCommand === undefined
          ? {}
          : { shellCommand: task.shellCommand }),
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
        harness: harnessKind,
        headSha: req.headSha,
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

      if (harnessKind === "mock") {
        runEntry.output = `[mock:${executionMode}] Stage "${req.stage}" (${req.worker}) completed against SHA ${req.headSha.slice(0, 10)}.\nPrompt assembled from factory/stages/${req.stage}.md + factory/workers/${req.worker}/worker.md (${assembledPrompt.length} chars).${req.stage === "review" ? "\nClean-context adversarial review passed.\nVERDICT: APPROVED" : ""}`;
        const verdict =
          req.stage === "review" ? ("approved" as const) : undefined;
        const finished: LiveStageRun = {
          ...runEntry,
          exitCode: 0,
          finishedAt: new Date().toISOString(),
          ok: true,
          ...(verdict === undefined ? {} : { reviewVerdict: verdict }),
        };
        task.stageRuns[task.stageRuns.length - 1] = finished;
        task.activeStageRunning = false;
        onUpdate(task);
        return {
          capturedIntentExcerpts: [],
          executionMode,
          exitCode: 0,
          harness: harnessKind,
          nextHeadSha: req.headSha,
          ok: true,
          output: finished.output,
          ...(verdict === undefined ? {} : { reviewVerdict: verdict }),
        };
      }

      const cwd =
        task.worktreePath !== null && existsSync(task.worktreePath)
          ? task.worktreePath
          : repoRoot;
      const agyExtraArgs: string[] = [];
      if (harnessKind === "agy") {
        const commonDir = runGitSync(cwd, ["rev-parse", "--git-common-dir"]);
        if (commonDir.ok && commonDir.stdout.trim().length > 0) {
          agyExtraArgs.push("--add-dir", commonDir.stdout.trim());
        }
        try {
          const { database } = await loadFactoryDatabase(factoryDir);
          const rows = (await query(database, [
            "effective_worker_model",
            req.worker,
            "?m",
          ])) as readonly { readonly m: string }[];
          const derivedModel = rows[0]?.m;
          if (derivedModel !== undefined && derivedModel.length > 0) {
            agyExtraArgs.push("--model", derivedModel);
          }
        } catch {
          // Fall back to agy default model if factory tree lookup fails.
        }
      }
      const explicitShellCmd = task.shellCommand?.trim();
      if (
        harnessKind === "shell" &&
        (explicitShellCmd === undefined || explicitShellCmd.length === 0)
      ) {
        throw new Error(
          "The shell harness requires an explicit command; select agy, claude-code, or codex for autonomous AI worker stages."
        );
      }
      const [cmd, args]: readonly [string, readonly string[]] =
        harnessKind === "agy"
          ? [
              "agy",
              [
                "-p",
                assembledPrompt,
                "--output-format",
                "stream-json",
                "--mode",
                "auto",
                "--sandbox",
                "--disable-slash-commands",
                ...agyExtraArgs,
              ],
            ]
          : harnessKind === "claude-code"
            ? ["claude", ["-p", assembledPrompt, "--output-format", "text"]]
            : harnessKind === "codex"
              ? ["codex", ["exec", assembledPrompt]]
              : ["sh", ["-lc", explicitShellCmd ?? "true"]];

      const { exitCode, output } = await new Promise<{
        readonly exitCode: number;
        readonly output: string;
      }>((resolveRun) => {
        const child = spawn(cmd, args, {
          cwd,
          env: buildSanitizedGitEnv(),
          stdio: ["ignore", "pipe", "pipe"],
        });
        activeProcs.set(task.id, child);
        let buf = "";
        let ndjsonRemainder = "";
        let agyFailed = false;
        const appendText = (text: string): void => {
          if (text.length === 0) {
            return;
          }
          buf = (buf + text).slice(-MAX_LOG_CHARS);
          runEntry.output = buf;
          onUpdate(task);
        };
        child.stdout?.on("data", (chunk: Buffer) => {
          const raw = chunk.toString("utf8");
          if (harnessKind !== "agy") {
            appendText(raw);
            return;
          }
          ndjsonRemainder += raw;
          const lines = ndjsonRemainder.split("\n");
          ndjsonRemainder = lines.pop() ?? "";
          let formatted = "";
          for (const line of lines) {
            const ev = formatAgyStreamEvent(line);
            if (ev.failed === true) {
              agyFailed = true;
            }
            formatted += ev.text;
          }
          appendText(formatted);
        });
        child.stderr?.on("data", (chunk: Buffer) => {
          appendText(chunk.toString("utf8"));
        });
        child.once("error", (err) => {
          activeProcs.delete(task.id);
          const hint =
            harnessKind === "agy"
              ? "\nInstall Antigravity CLI (`agy`): curl -fsSL https://antigravity.google/cli/install.sh | bash"
              : "";
          buf = `${buf}\n[spawn error] ${err.message}${hint}`.trim();
          runEntry.output = buf;
          resolveRun({ exitCode: 1, output: buf });
        });
        child.once("close", (code) => {
          activeProcs.delete(task.id);
          if (harnessKind === "agy" && ndjsonRemainder.trim().length > 0) {
            const ev = formatAgyStreamEvent(ndjsonRemainder);
            if (ev.failed === true) {
              agyFailed = true;
            }
            appendText(ev.text);
          }
          const finalCode = agyFailed ? 1 : (code ?? 1);
          resolveRun({ exitCode: finalCode, output: buf });
        });
      });

      refreshTaskGitState(task, repoRoot);
      const ok = exitCode === 0;
      const verdict =
        req.stage === "review" ? parseReviewVerdict(output) : undefined;
      const requestedNextStage =
        req.stage === "triage" && /NEXT_STAGE:\s*end\b/i.test(output)
          ? "end"
          : undefined;
      const finished: LiveStageRun = {
        ...runEntry,
        exitCode,
        finishedAt: new Date().toISOString(),
        headSha: task.headSha,
        ok,
        output,
        ...(verdict === undefined ? {} : { reviewVerdict: verdict }),
      };
      task.stageRuns[task.stageRuns.length - 1] = finished;
      task.activeStageRunning = false;
      onUpdate(task);
      return {
        capturedIntentExcerpts: [],
        executionMode,
        exitCode,
        harness: harnessKind,
        nextHeadSha: task.headSha,
        ok,
        output,
        ...(requestedNextStage === undefined ? {} : { requestedNextStage }),
        ...(verdict === undefined ? {} : { reviewVerdict: verdict }),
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
