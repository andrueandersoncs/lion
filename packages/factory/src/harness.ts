/**
 * Pluggable worker execution boundary for @lionlang/factory:
 * - MockHarness: deterministic scripted/replayable adapter for proofs, benchmarks, and property tests.
 * - LocalCliHarness: real local execution in isolated git worktrees via claude-code, codex, or shell.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  executionModeForStage,
  type StageExecutionMode,
  selectWorkerHarness,
  type WorkerHarnessKind,
} from "./runtime-kernel.ts";

export interface StageRunRequest {
  readonly attempt: number;
  readonly defaultHarness?: string;
  readonly explicitHarness?: string;
  readonly headSha: string;
  readonly prompt: string;
  readonly repoRoot?: string;
  readonly scopeWorker: string;
  readonly stage: string;
  readonly taskId: string;
  readonly timeoutMs?: number;
  readonly worker: string;
}

export interface StageRunResult {
  readonly capturedIntentExcerpts: readonly string[];
  readonly executionMode: StageExecutionMode;
  readonly exitCode: number;
  readonly harness: WorkerHarnessKind;
  readonly nextHeadSha: string;
  readonly ok: boolean;
  readonly output: string;
  readonly requestedNextStage?: string;
  readonly reviewVerdict?: "approved" | "changes_requested";
}

export interface WorkerHarness {
  readonly executeStage: (request: StageRunRequest) => Promise<StageRunResult>;
}

const GIT_ENV_PREFIX = "GIT_";

/** Builds a clean environment for git subprocesses so outer repo GIT_* vars never leak into worktrees. */
export const buildSanitizedGitEnv = (
  baseEnv: NodeJS.ProcessEnv = process.env
): Record<string, string> => {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v !== undefined && !k.startsWith(GIT_ENV_PREFIX)) {
      clean[k] = v;
    }
  }
  return clean;
};

/** Deterministic scripted harness for proofs, trajectory verification, and dry-run simulation. */
export const createMockHarness = (
  handler?: (
    req: StageRunRequest,
    mode: StageExecutionMode,
    harness: WorkerHarnessKind
  ) => Partial<StageRunResult>
): WorkerHarness => ({
  executeStage: (request) => {
    const executionMode = executionModeForStage(
      request.worker,
      request.scopeWorker
    );
    const harness = selectWorkerHarness(
      request.explicitHarness ?? "",
      request.defaultHarness ?? "mock"
    );
    const custom = handler?.(request, executionMode, harness) ?? {};
    return Promise.resolve({
      capturedIntentExcerpts: custom.capturedIntentExcerpts ?? [],
      executionMode,
      exitCode: custom.exitCode ?? 0,
      harness,
      nextHeadSha: custom.nextHeadSha ?? request.headSha,
      ok: custom.ok ?? true,
      output:
        custom.output ??
        `[mock:${harness}:${executionMode}] stage=${request.stage} worker=${request.worker} task=${request.taskId}`,
      ...(custom.reviewVerdict === undefined
        ? {}
        : { reviewVerdict: custom.reviewVerdict }),
    });
  },
});

const runGit = (
  cwd: string,
  args: readonly string[],
  env: Record<string, string>
): {
  readonly ok: boolean;
  readonly stdout: string;
  readonly stderr: string;
} => {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env,
  });
  return {
    ok: res.status === 0,
    stderr: res.stderr ?? "",
    stdout: res.stdout ?? "",
  };
};

const invokeLocalCli = (
  harness: WorkerHarnessKind,
  cwd: string,
  prompt: string,
  env: Record<string, string>,
  timeoutMs: number
): { readonly exitCode: number; readonly output: string } => {
  const cmdMap: Readonly<
    Record<
      Exclude<WorkerHarnessKind, "mock">,
      readonly [string, readonly string[]]
    >
  > = {
    agy: [
      "agy",
      [
        "-p",
        prompt,
        "--output-format",
        "text",
        "--mode",
        "auto",
        "--sandbox",
        "--disable-slash-commands",
      ],
    ],
    "claude-code": ["claude", ["-p", prompt, "--output-format", "text"]],
    codex: ["codex", ["exec", prompt]],
    shell: ["sh", ["-lc", prompt]],
  };
  if (harness === "mock") {
    return { exitCode: 0, output: `[mock] ${prompt.slice(0, 120)}` };
  }
  const [cmd, args] = cmdMap[harness];
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: "utf8",
    env,
    timeout: timeoutMs,
  });
  const combined =
    `${res.stdout ?? ""}${res.stderr ? `\n${res.stderr}` : ""}`.trim();
  return {
    exitCode: res.status ?? 1,
    output: combined,
  };
};

/** Real local harness executing worker stages inside isolated temporary git worktrees (claude-code / codex / shell). */
export const createLocalCliHarness = (options?: {
  readonly defaultHarness?: WorkerHarnessKind;
  readonly isolateWorktree?: boolean;
}): WorkerHarness => ({
  executeStage: (request) => {
    const executionMode = executionModeForStage(
      request.worker,
      request.scopeWorker
    );
    const harness = selectWorkerHarness(
      request.explicitHarness ?? "",
      request.defaultHarness ?? options?.defaultHarness ?? "shell"
    );
    const env = buildSanitizedGitEnv();
    const timeoutMs = request.timeoutMs ?? 120_000;
    const useWorktree =
      options?.isolateWorktree === true &&
      request.repoRoot !== undefined &&
      harness !== "mock";
    let workDir = request.repoRoot ?? process.cwd();
    let tempWorktreeDir: string | undefined;
    try {
      if (useWorktree && request.repoRoot !== undefined) {
        tempWorktreeDir = mkdtempSync(join(tmpdir(), "lion-factory-wt-"));
        const addRes = runGit(
          request.repoRoot,
          ["worktree", "add", "--detach", tempWorktreeDir, request.headSha],
          env
        );
        if (!addRes.ok) {
          return Promise.resolve({
            capturedIntentExcerpts: [],
            executionMode,
            exitCode: 1,
            harness,
            nextHeadSha: request.headSha,
            ok: false,
            output: `Failed to create isolated worktree: ${addRes.stderr}`,
          });
        }
        workDir = tempWorktreeDir;
      }
      const { exitCode, output } = invokeLocalCli(
        harness,
        workDir,
        request.prompt,
        env,
        timeoutMs
      );
      let nextHeadSha = request.headSha;
      if (useWorktree) {
        const rev = runGit(workDir, ["rev-parse", "HEAD"], env);
        if (rev.ok && rev.stdout.trim().length === 40) {
          nextHeadSha = rev.stdout.trim();
        }
      }
      return Promise.resolve({
        capturedIntentExcerpts: [],
        executionMode,
        exitCode,
        harness,
        nextHeadSha,
        ok: exitCode === 0,
        output,
      });
    } finally {
      if (tempWorktreeDir !== undefined && request.repoRoot !== undefined) {
        runGit(
          request.repoRoot,
          ["worktree", "remove", "--force", tempWorktreeDir],
          env
        );
        rmSync(tempWorktreeDir, { force: true, recursive: true });
      }
    }
  },
});
