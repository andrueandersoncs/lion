/**
 * Antigravity ACP worker execution boundary for @lionlang/factory:
 * - AcpHarness: executes worker stages inside isolated git worktrees over Agent Client Protocol (`agy acp`).
 * - MockHarness: in-memory test double for pure reconciler & proof/trace verification.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AcpServerCommand, runAcpStage } from "./acp-client.ts";
import {
  executionModeForStage,
  type StageExecutionMode,
  type WorkerHarnessKind,
} from "./runtime-kernel.ts";

export interface StageRunRequest {
  readonly attempt: number;
  readonly headSha: string;
  readonly modelId?: string;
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
  readonly modelId?: string;
  readonly nextHeadSha: string;
  readonly ok: boolean;
  readonly output: string;
  readonly requestedNextStage?: string;
  readonly reviewVerdict?: "approved" | "changes_requested";
  readonly sessionId?: string;
  readonly stopReason?: string;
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

/** Deterministic scripted WorkerHarness test double for proofs, trajectory verification, and dry-run simulation. */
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
    const harness: WorkerHarnessKind = "agy-acp";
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
        `[acp-sim:${executionMode}] stage=${request.stage} worker=${request.worker} task=${request.taskId}`,
      ...(custom.reviewVerdict === undefined
        ? {}
        : { reviewVerdict: custom.reviewVerdict }),
      stopReason: custom.stopReason ?? "end_turn",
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

/** Executes factory worker stages inside isolated git worktrees over Antigravity ACP (`agy acp --stdio`). */
export const createAcpHarness = (options?: {
  readonly acpCommand?: AcpServerCommand;
  readonly isolateWorktree?: boolean;
}): WorkerHarness => ({
  executeStage: async (request) => {
    const executionMode = executionModeForStage(
      request.worker,
      request.scopeWorker
    );
    const harness: WorkerHarnessKind = "agy-acp";
    const env = buildSanitizedGitEnv();
    const timeoutMs = request.timeoutMs ?? 600_000;
    const useWorktree =
      options?.isolateWorktree === true && request.repoRoot !== undefined;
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
          return {
            capturedIntentExcerpts: [],
            executionMode,
            exitCode: 1,
            harness,
            nextHeadSha: request.headSha,
            ok: false,
            output: `Failed to create isolated worktree: ${addRes.stderr}`,
            stopReason: "worktree_error",
          };
        }
        workDir = tempWorktreeDir;
      }

      const addDirs: string[] = [];
      const commonDir = runGit(workDir, ["rev-parse", "--git-common-dir"], env);
      if (commonDir.ok && commonDir.stdout.trim().length > 0) {
        addDirs.push(commonDir.stdout.trim());
      }

      const acpRes = await runAcpStage({
        ...(options?.acpCommand === undefined
          ? {}
          : { acpCommand: options.acpCommand }),
        addDirs,
        cwd: workDir,
        env,
        ...(request.modelId === undefined ? {} : { modelId: request.modelId }),
        prompt: request.prompt,
        timeoutMs,
      });

      let nextHeadSha = request.headSha;
      if (useWorktree) {
        const rev = runGit(workDir, ["rev-parse", "HEAD"], env);
        if (rev.ok && rev.stdout.trim().length === 40) {
          nextHeadSha = rev.stdout.trim();
        }
      }
      return {
        capturedIntentExcerpts: [],
        executionMode,
        exitCode: acpRes.exitCode,
        harness,
        ...(acpRes.modelId === undefined ? {} : { modelId: acpRes.modelId }),
        nextHeadSha,
        ok: acpRes.ok,
        output: acpRes.output,
        ...(acpRes.sessionId === undefined
          ? {}
          : { sessionId: acpRes.sessionId }),
        stopReason: acpRes.stopReason,
      };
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
