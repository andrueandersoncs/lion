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
} from "./runtime-kernel.ts";

export interface StageRunRequest {
  readonly allowedSecrets?: readonly string[];
  readonly attempt: number;
  readonly headSha: string;
  readonly idempotencyKey?: string;
  readonly mcpServers?: readonly unknown[];
  readonly modelId?: string;
  readonly prompt: string;
  readonly readOnly?: boolean;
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
  readonly faultKind?: "harness" | "model";
  readonly modelId?: string;
  readonly nextHeadSha: string;
  readonly ok: boolean;
  readonly output: string;
  readonly requestedNextStage?: string;
  readonly reviewVerdict?: "approved" | "changes_requested";
  readonly sessionId?: string;
  readonly stopReason?: string;
  readonly totalTokens?: number;
}

export interface WorkerHarness {
  readonly executeStage: (request: StageRunRequest) => Promise<StageRunResult>;
}

const GIT_ENV_PREFIX = "GIT_";

const BASE_WORKER_ENV_KEYS = new Set([
  "HOME",
  "LANG",
  "LOGNAME",
  "NODE_ENV",
  "PATH",
  "PWD",
  "SHELL",
  "TERM",
  "TMPDIR",
  "TZ",
  "USER",
]);

const BASE_WORKER_ENV_PREFIXES = ["AGY_", "BUN_", "LC_", "XDG_"] as const;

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

/**
 * Builds a least-privilege allowlisted environment for ACP workers:
 * passes only safe base toolchain/locale vars plus secrets explicitly declared in `worker.md` (`secrets:`).
 * Strips host credentials (`GITHUB_TOKEN`, `NPM_PUBLISH_TOKEN`, `AWS_*`, etc.) unless allowlisted.
 */
export const buildWorkerEnv = (
  allowedSecrets: readonly string[] = [],
  baseEnv: NodeJS.ProcessEnv = process.env
): Record<string, string> => {
  const secretAllow = new Set(allowedSecrets.map((s) => s.trim()));
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(baseEnv)) {
    if (v === undefined || k.startsWith(GIT_ENV_PREFIX)) {
      continue;
    }
    const isBase =
      BASE_WORKER_ENV_KEYS.has(k) ||
      BASE_WORKER_ENV_PREFIXES.some((prefix) => k.startsWith(prefix));
    if (isBase || secretAllow.has(k)) {
      clean[k] = v;
    }
  }
  return clean;
};

/** Deterministic scripted WorkerHarness test double for proofs, trajectory verification, and dry-run simulation. */
export const createMockHarness = (
  handler?: (
    req: StageRunRequest,
    mode: StageExecutionMode
  ) => Partial<StageRunResult>
): WorkerHarness => ({
  executeStage: (request) => {
    const executionMode = executionModeForStage(
      request.worker,
      request.scopeWorker
    );
    const custom = handler?.(request, executionMode) ?? {};
    return Promise.resolve({
      capturedIntentExcerpts: custom.capturedIntentExcerpts ?? [],
      executionMode,
      exitCode: custom.exitCode ?? 0,
      nextHeadSha: custom.nextHeadSha ?? request.headSha,
      ok: custom.ok ?? true,
      output:
        custom.output ??
        `[acp-sim:${executionMode}] stage=${request.stage} worker=${request.worker} task=${request.taskId}`,
      ...(custom.requestedNextStage === undefined
        ? {}
        : { requestedNextStage: custom.requestedNextStage }),
      ...(custom.reviewVerdict === undefined
        ? {}
        : { reviewVerdict: custom.reviewVerdict }),
      stopReason: custom.stopReason ?? "end_turn",
      ...(custom.totalTokens === undefined
        ? {}
        : { totalTokens: custom.totalTokens }),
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
    const gitEnv = buildSanitizedGitEnv();
    const workerEnv = buildWorkerEnv(request.allowedSecrets ?? []);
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
          gitEnv
        );
        if (!addRes.ok) {
          return {
            capturedIntentExcerpts: [],
            executionMode,
            exitCode: 1,
            faultKind: "harness",
            nextHeadSha: request.headSha,
            ok: false,
            output: `Failed to create isolated worktree: ${addRes.stderr}`,
            stopReason: "worktree_error",
          };
        }
        workDir = tempWorktreeDir;
      }

      const addDirs: string[] = [];
      const commonDir = runGit(
        workDir,
        ["rev-parse", "--git-common-dir"],
        gitEnv
      );
      if (commonDir.ok && commonDir.stdout.trim().length > 0) {
        addDirs.push(commonDir.stdout.trim());
      }

      const acpRes = await runAcpStage({
        ...(options?.acpCommand === undefined
          ? {}
          : { acpCommand: options.acpCommand }),
        addDirs,
        cwd: workDir,
        env: workerEnv,
        ...(request.mcpServers === undefined
          ? {}
          : { mcpServers: request.mcpServers }),
        ...(request.modelId === undefined ? {} : { modelId: request.modelId }),
        prompt: request.prompt,
        ...(request.readOnly === undefined
          ? {}
          : { readOnly: request.readOnly }),
        timeoutMs,
      });

      let nextHeadSha = request.headSha;
      if (useWorktree) {
        const rev = runGit(workDir, ["rev-parse", "HEAD"], gitEnv);
        if (rev.ok && rev.stdout.trim().length === 40) {
          nextHeadSha = rev.stdout.trim();
        }
      }
      const isHarnessFault =
        !acpRes.ok &&
        (acpRes.stopReason === "spawn_error" ||
          acpRes.stopReason === "rpc_error" ||
          acpRes.stopReason === "closed_early" ||
          acpRes.stopReason === "timeout");
      return {
        capturedIntentExcerpts: [],
        executionMode,
        exitCode: acpRes.exitCode,
        ...(acpRes.ok
          ? {}
          : { faultKind: isHarnessFault ? "harness" : "model" }),
        ...(acpRes.modelId === undefined ? {} : { modelId: acpRes.modelId }),
        nextHeadSha,
        ok: acpRes.ok,
        output: acpRes.output,
        ...(acpRes.sessionId === undefined
          ? {}
          : { sessionId: acpRes.sessionId }),
        stopReason: acpRes.stopReason,
        ...(acpRes.totalTokens === undefined
          ? {}
          : { totalTokens: acpRes.totalTokens }),
      };
    } finally {
      if (tempWorktreeDir !== undefined && request.repoRoot !== undefined) {
        runGit(
          request.repoRoot,
          ["worktree", "remove", "--force", tempWorktreeDir],
          gitEnv
        );
        rmSync(tempWorktreeDir, { force: true, recursive: true });
      }
    }
  },
});
