/**
 * Acyclic leaf helpers extracted from merge-queue-cli for detached worktree validation, bounded handwritten conflict resolution, git SHA resolution, and post-merge research probe refresh.
 */

import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AgentRunnerKind,
  DEFAULT_WORKER_MODEL,
  runAgentPromptAsync,
} from "./agent-runner.ts";
import { cleanGitEnv } from "./git-env.ts";
import { gitExec } from "./hot-reload.ts";
import {
  normalizeIterationGatePhase,
  recordIterationTimingSafe,
} from "./iteration-speed-telemetry.ts";
import {
  consumeMergedGeneratedPaths,
  mergeFrictionJson,
  resolveGitDir,
} from "./merge-driver.ts";
import type {
  MergeBatchValidationResult,
  MergeQueueCandidate,
} from "./merge-queue.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { isProcessAlive } from "./queue-cli.ts";
import {
  buildSelectiveBatchRegenCmd,
  classifyConflicts,
  extractFailureDiagnostic,
  formatRegenFailedReason,
  generatedPathsOf,
  isGeneratedPath,
  resolveFrictionConflictsInRepo,
  shouldRunBatchRegen,
} from "./regen.ts";
import { REPOSITORY } from "./sources.ts";
import {
  shouldRunCasConflictResolve,
  shouldRunConflictResolve,
} from "./worker-procedure-kernel.ts";
import {
  ensureWorktreeDepsInstalled,
  removeWorktreeCleanly,
} from "./worktree-lifecycle.ts";

export { ensureWorktreeDepsInstalled } from "./worktree-lifecycle.ts";

export interface ConflictResolveContext {
  readonly branch: string;
  readonly conflictedFiles: readonly string[];
  readonly targetBranch: string;
  readonly worktreeDir: string;
}

export interface GitMergeCycleOptions {
  readonly autoEnqueueReconcile?: boolean | undefined;
  readonly autoPush?: boolean | undefined;
  readonly autoResolveConflicts?: boolean | undefined;
  readonly branches?: readonly string[] | undefined;
  readonly conflictEffort?: string | undefined;
  readonly conflictModel?: string | undefined;
  readonly conflictRunner?: AgentRunnerKind | undefined;
  readonly drainAll?: boolean | undefined;
  readonly drainBudgetMs?: number | undefined;
  readonly dryRun?: boolean | undefined;
  readonly maxConflictResolves?: number | undefined;
  readonly maxSlots?: number | undefined;
  readonly maxWindow?: number | undefined;
  readonly minEpoch?: number | undefined;
  readonly noDefaultValidate?: boolean | undefined;
  readonly onProgress?: ((line: string) => void) | undefined;
  readonly quiet?: boolean | undefined;
  readonly refreshProbes?: boolean | undefined;
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly requireVerificationGate?: boolean | undefined;
  readonly resolveConflictBranch?:
    | ((ctx: ConflictResolveContext) => Promise<{
        readonly error?: string | undefined;
        readonly ok: boolean;
      }>)
    | undefined;
  readonly slotDir?: string | undefined;
  readonly storePath?: string | undefined;
  readonly targetBranch?: string | undefined;
  readonly useDb?: boolean | undefined;
  readonly validateCmd?: string | undefined;
  readonly validateWorktree?: (
    worktreeDir: string,
    batch: readonly MergeQueueCandidate[]
  ) => Promise<MergeBatchValidationResult>;
  readonly window?: number | undefined;
}

export interface ExternalMergeQueueLockInfo {
  readonly elapsedLabel: string;
  readonly elapsedMs: number;
  readonly holder: string;
  readonly lockPath: string;
  readonly pid: number;
  readonly startedAtMs: number;
}

/** Resolves a git ref to its full commit SHA using cleanGitEnv. */
export const resolveGitSha = (repoRoot: string, ref: string): string => {
  const res = gitExec(repoRoot, ["rev-parse", ref]);
  if (!res.ok) {
    throw new Error(`git rev-parse ${ref} failed: ${res.stderr}`);
  }
  return res.stdout;
};

export const batchKey = (batch: readonly MergeQueueCandidate[]): string =>
  batch.map((b) => b.id).join(",");

/** Returns true when a shell command contains pipes, subshells, semicolons, newlines, or quotes that prevent safe top-level && splitting. */
const hasComplexShellSyntax = (cmd: string): boolean =>
  cmd.includes("||") ||
  cmd.includes("|") ||
  cmd.includes(";") ||
  cmd.includes("(") ||
  cmd.includes(")") ||
  cmd.includes("\n") ||
  cmd.includes('"') ||
  cmd.includes("'");

/** Splits a simple &&-chained shell pipeline into ordered gate commands while keeping complex shell expressions atomic. */
export const splitShellGateSteps = (cmd: string): readonly string[] => {
  const trimmed = cmd.trim();
  if (trimmed.length === 0) {
    return [];
  }
  if (hasComplexShellSyntax(trimmed)) {
    return [trimmed];
  }
  const parts = trimmed
    .split("&&")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  if (parts.length > 0) {
    return parts;
  }
  return [trimmed];
};

/** Produces a concise human-readable gate label from a shell step command for Managed Process Logs and worker heartbeats. */
export const labelGateCommand = (stepCmd: string): string => {
  const trimmed = stepCmd.trim();
  const raw =
    trimmed.length === 0
      ? "validate"
      : trimmed.startsWith("bun run --cwd packages/")
        ? trimmed.slice(23)
        : trimmed.startsWith("bun run ")
          ? trimmed.slice(8)
          : trimmed.startsWith("bunx ")
            ? trimmed.slice(5)
            : trimmed;
  if (raw.length > 48) {
    return raw.slice(0, 48);
  }
  return raw;
};

/** Formats non-negative milliseconds as a deterministic tenths-of-a-second string such as 1.4s. */
const formatElapsedSecondsText = (elapsedMs: number): string => {
  const clamped = elapsedMs < 0 ? 0 : elapsedMs;
  const tenths = Math.round(clamped / 100);
  const whole = Math.floor(tenths / 10);
  const rem = tenths - whole * 10;
  return `${String(whole)}${"."}${String(rem)}${"s"}`;
};

/** Formats a structured [merge-queue] phase or gate progress line with optional [step/total] counters and elapsed seconds. */
export const formatMergeQueueProgressLine = (
  phase: string,
  detail: string,
  stepIndex: number,
  totalSteps: number,
  status: string,
  elapsedMs: number
): string => {
  const pTrim = phase.trim();
  const dTrim = detail.trim();
  const cleanPhase = pTrim.length === 0 ? "phase" : pTrim;
  const cleanDetail = dTrim.length === 0 ? "step" : dTrim;
  const hasStep = totalSteps > 0 && stepIndex >= 1;
  const hasTime = elapsedMs >= 0 && (status === "ok" || status === "failed");
  const statusTag = hasTime
    ? `${"("}${status}${", "}${formatElapsedSecondsText(elapsedMs)}${")"}`
    : `${"("}${status}${")"}`;
  if (hasStep) {
    return `${"[merge-queue] "}${cleanPhase}${" ["}${String(stepIndex)}${"/"}${String(totalSteps)}${"] "}${cleanDetail}${" "}${statusTag}`;
  }
  return `${"[merge-queue] "}${cleanPhase}${": "}${cleanDetail}${" "}${statusTag}`;
};

/** Streams one merge-queue progress line to options.onProgress or process.stderr unless quiet mode is enabled. */
export const emitMergeQueueProgress = (
  options: GitMergeCycleOptions,
  line: string
): void => {
  if (options.onProgress !== undefined) {
    options.onProgress(line);
    return;
  }
  if (options.quiet !== true) {
    process.stderr.write(`${line}\n`);
  }
};

/** Executes one shell command asynchronously in cwd with cleanGitEnv without blocking the event loop. */
const runShellInDirAsync = (
  cwd: string,
  cmd: string
): Promise<{ readonly ok: boolean; readonly output: string }> => {
  return new Promise<{ readonly ok: boolean; readonly output: string }>(
    (resolvePromise) => {
      const child = spawn("sh", ["-c", cmd], {
        cwd,
        env: cleanGitEnv(),
        stdio: ["ignore", "pipe", "pipe"],
      });
      const chunks: string[] = [];
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (c) => chunks.push(String(c)));
      child.stderr.on("data", (c) => chunks.push(String(c)));
      let done = false;
      const finish: (ok: boolean, extraErr: string | undefined) => void = (
        ok,
        extraErr
      ) => {
        if (done) {
          return;
        }
        done = true;
        const joined = chunks.join("").trim();
        return resolvePromise({
          ok,
          output:
            extraErr === undefined ? joined : `${joined}\n${extraErr}`.trim(),
        });
      };
      child.on("error", (e) => finish(false, String(e)));
      return child.on("close", (code) => finish(code === 0, undefined));
    }
  );
};

/** Runs a regen or validation shell command gate-by-gate asynchronously, streaming explicit [merge-queue] phase/gate start, pass, and fail lines with elapsed time. */
export const runGatePipelineInDir = async (
  cwd: string,
  cmd: string,
  phase: string,
  options: GitMergeCycleOptions
): Promise<{
  readonly failedGate?: string | undefined;
  readonly ok: boolean;
  readonly output: string;
}> => {
  const steps = splitShellGateSteps(cmd);
  const total = steps.length;
  for (let i = 0; i < total; i += 1) {
    const step = steps[i] ?? "";
    const gate = labelGateCommand(step);
    const stepNum = i + 1;
    emitMergeQueueProgress(
      options,
      formatMergeQueueProgressLine(phase, gate, stepNum, total, "running", -1)
    );
    const t0 = Date.now();
    const res = await runShellInDirAsync(cwd, step);
    const elapsed = Date.now() - t0;
    recordIterationTimingSafe(
      {
        detail: gate,
        durationMs: elapsed,
        loopKind: "merge_queue",
        ok: res.ok,
        phase: normalizeIterationGatePhase(phase, gate),
        source: "merge-queue",
      },
      { storePath: options.storePath }
    );
    if (!res.ok) {
      emitMergeQueueProgress(
        options,
        formatMergeQueueProgressLine(
          phase,
          gate,
          stepNum,
          total,
          "failed",
          elapsed
        )
      );
      return { failedGate: gate, ok: false, output: res.output };
    }
    emitMergeQueueProgress(
      options,
      formatMergeQueueProgressLine(phase, gate, stepNum, total, "ok", elapsed)
    );
  }
  return { ok: true, output: "" };
};

export const cleanupDetachedWorktree = (
  repoRoot: string,
  wtDir: string
): void => removeWorktreeCleanly(repoRoot, wtDir);

/** Merges targetBranch into an isolated detached worktree of a conflicting worker branch, auto-resolves generated/semantic paths, delegates remaining handwritten conflicts to an injectable resolver or headless agy turn, verifies zero conflict markers, and CAS-updates refs/heads/<branch>. */
export const resolveHandwrittenMergeConflicts = async (
  repoRoot: string,
  branch: string,
  targetBranch: string,
  baseSha: string,
  options: GitMergeCycleOptions,
  semanticError: string | undefined = undefined
): Promise<{
  readonly error?: string | undefined;
  readonly newBranchSha?: string | undefined;
  readonly ok: boolean;
}> => {
  const oldBranchSha = resolveGitSha(repoRoot, branch);
  const resWt = mkdtempSync(join(tmpdir(), "lion-mq-resolve-"));
  try {
    const addRes = gitExec(repoRoot, [
      "-c",
      "core.hooksPath=/dev/null",
      "worktree",
      "add",
      "--detach",
      resWt,
      oldBranchSha,
    ]);
    if (!addRes.ok) {
      return {
        error: `resolve-worktree-add-failed:${addRes.stderr}`,
        ok: false,
      };
    }
    const mRes = gitExec(resWt, ["merge", "--no-ff", "--no-edit", baseSha]);
    if (!mRes.ok) {
      const uRes = gitExec(resWt, ["diff", "--name-only", "--diff-filter=U"]);
      const conflicted =
        uRes.ok && uRes.stdout.length > 0
          ? uRes.stdout
              .split("\n")
              .map((l: string) => l.trim())
              .filter((l: string) => l.length > 0)
          : ([] as string[]);
      const sem = resolveFrictionConflictsInRepo(
        resWt,
        conflicted,
        mergeFrictionJson
      );
      const wtGenSet = new Set<string>(generatedPathsOf(resWt));
      wtGenSet.add("packages/examples/capability-atlas.json");
      const classified = classifyConflicts(sem.remaining, wtGenSet);
      for (const genPath of classified.generated) {
        const coRes = gitExec(resWt, ["checkout", "--theirs", "--", genPath]);
        if (coRes.ok) {
          gitExec(resWt, ["add", "--", genPath]);
        } else {
          gitExec(resWt, ["rm", "-f", "--", genPath]);
        }
      }
      const handwritten = [
        ...classified.handwritten,
        ...sem.failed.map((f: { readonly path: string }) => f.path),
      ];
      if (handwritten.length > 0) {
        if (options.resolveConflictBranch === undefined) {
          ensureWorktreeDepsInstalled(resWt);
        }
        if (options.resolveConflictBranch === undefined) {
          const prompt = `You are resolving git merge conflicts for verified Lion worker branch ${branch} merging latest ${targetBranch}.\nConflicted handwritten files:\n- ${handwritten.join("\n- ")}\n\nRules:\n1. Preserve BOTH ${targetBranch}'s features/fixes AND ${branch}'s complete feature/fix.\n2. Resolve every conflict marker in the listed handwritten files only (NEVER hand-edit generated .ts or docs/* files).\n3. After resolving all conflict markers, run: git diff --check && bun run extract --changed && bun run typecheck && bun run check && bun run policy\n4. Stage resolved files (git add -A) but do NOT switch branches or push.\n`;
          process.stderr.write(
            `[merge-queue] auto-resolving ${handwritten.length} handwritten conflict(s) on ${branch} (model=${options.conflictModel ?? DEFAULT_WORKER_MODEL})...\n`
          );
          const agRes = await runAgentPromptAsync({
            cwd: resWt,
            effort: options.conflictEffort ?? "high",
            model: options.conflictModel ?? DEFAULT_WORKER_MODEL,
            onProgress: (line: string) =>
              process.stderr.write(`[merge-resolve] ${line}\n`),
            printTimeout: "0s",
            prompt,
            runner: options.conflictRunner ?? "agy",
          });
          if (agRes.exitCode !== 0) {
            return {
              error: `conflict-resolver-agent-exit:${agRes.exitCode}`,
              ok: false,
            };
          }
        } else {
          const customRes = await options.resolveConflictBranch({
            branch,
            conflictedFiles: handwritten,
            targetBranch,
            worktreeDir: resWt,
          });
          if (!customRes.ok) {
            return {
              error: customRes.error ?? `conflict-resolver-failed:${branch}`,
              ok: false,
            };
          }
        }
      }
      const chkRes = gitExec(resWt, ["diff", "--check"]);
      if (!chkRes.ok) {
        return { error: `conflict-markers-remain:${branch}`, ok: false };
      }
      gitExec(resWt, ["add", "-A"]);
      const stillU = gitExec(resWt, ["diff", "--name-only", "--diff-filter=U"]);
      if (stillU.stdout.length > 0) {
        return { error: `unresolved-conflicts-remain:${branch}`, ok: false };
      }
      const cmRes = gitExec(resWt, [
        "commit",
        "-m",
        `chore(merge-queue): resolve conflicts with ${targetBranch}`,
      ]);
      if (!cmRes.ok) {
        return {
          error: `conflict-resolve-commit-failed:${cmRes.stderr}`,
          ok: false,
        };
      }
    } else if (semanticError !== undefined) {
      const semMsg =
        semanticError.length > 0
          ? semanticError
          : "regeneration/validation command exited non-zero";
      if (options.resolveConflictBranch === undefined) {
        ensureWorktreeDepsInstalled(resWt);
      }
      if (options.resolveConflictBranch === undefined) {
        const semPrompt = `You are resolving a semantic merge incompatibility for verified Lion worker branch ${branch} after cleanly merging latest ${targetBranch}.\nRegeneration/validation failed with:\n${extractFailureDiagnostic(semMsg, 1500)}\n\nRules:\n1. Preserve BOTH ${targetBranch}'s features/fixes AND ${branch}'s complete feature/fix.\n2. Fix the root cause in declarative specs/*.lion.json or source files (NEVER hand-edit generated .ts or docs/* files).\n3. Run: bun run extract --changed && bun run build && bun run check && bun run policy\n4. Stage resolved files (git add -A) without switching branches or pushing.\n`;
        process.stderr.write(
          `[merge-queue] auto-resolving semantic merge failure on ${branch} (model=${options.conflictModel ?? DEFAULT_WORKER_MODEL})...\n`
        );
        const agRes = await runAgentPromptAsync({
          cwd: resWt,
          effort: options.conflictEffort ?? "high",
          model: options.conflictModel ?? DEFAULT_WORKER_MODEL,
          onProgress: (line: string) =>
            process.stderr.write(`[merge-resolve] ${line}\n`),
          printTimeout: "0s",
          prompt: semPrompt,
          runner: options.conflictRunner ?? "agy",
        });
        if (agRes.exitCode !== 0) {
          return {
            error: `conflict-resolver-agent-exit:${agRes.exitCode}`,
            ok: false,
          };
        }
      } else {
        const customRes = await options.resolveConflictBranch({
          branch,
          conflictedFiles: ["<semantic-merge-failure>"],
          targetBranch,
          worktreeDir: resWt,
        });
        if (!customRes.ok) {
          return {
            error: customRes.error ?? `conflict-resolver-failed:${branch}`,
            ok: false,
          };
        }
      }
      const chkRes = gitExec(resWt, ["diff", "--check"]);
      if (!chkRes.ok) {
        return { error: `conflict-markers-remain:${branch}`, ok: false };
      }
      const semDirty = gitExec(resWt, ["status", "--porcelain"]);
      if (semDirty.stdout.length > 0) {
        gitExec(resWt, ["add", "-A"]);
        const cmSem = gitExec(resWt, [
          "commit",
          "-m",
          `chore(merge-queue): resolve semantic conflict with ${targetBranch}`,
        ]);
        if (!cmSem.ok) {
          return {
            error: `conflict-resolve-commit-failed:${cmSem.stderr}`,
            ok: false,
          };
        }
      }
    }
    const newSha = resolveGitSha(resWt, "HEAD");
    if (newSha !== oldBranchSha) {
      const upd = gitExec(repoRoot, [
        "update-ref",
        `refs/heads/${branch}`,
        newSha,
        oldBranchSha,
      ]);
      if (!upd.ok) {
        return {
          error: `conflict-resolve-cas-failed:${upd.stderr}`,
          ok: false,
        };
      }
    }
    return { newBranchSha: newSha, ok: true };
  } catch (resErr) {
    return { error: `conflict-resolve-error:${String(resErr)}`, ok: false };
  } finally {
    cleanupDetachedWorktree(repoRoot, resWt);
  }
};

/** Best-effort post-merge refresh of research/model.json capability probes when one or more research-backed (res-*) branches land on the target branch. */
export const refreshResearchProbesAfterMerge = (
  repoRoot: string,
  mergedItems: readonly MergeQueueCandidate[]
): boolean => {
  const hasResearch = mergedItems.some(
    (it: MergeQueueCandidate) =>
      it.branch.startsWith("research/auto/") ||
      it.branch.includes("res-") ||
      it.id.includes("res-")
  );
  if (!hasResearch) {
    return false;
  }
  const researchDir = join(repoRoot, "research");
  const replayScript = join(
    repoRoot,
    "skills/lion-research/scripts/replay.mjs"
  );
  if (!(existsSync(researchDir) && existsSync(replayScript))) {
    return false;
  }
  const res = spawnSync("node", [replayScript], {
    cwd: researchDir,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  return res.status === 0;
};

export const validateBatchInWorktree = async (
  resolveGeneratedFn: (
    wtDir: string,
    branch: string,
    mergeStderr?: string
  ) => {
    readonly error?: string | undefined;
    readonly handwritten?: readonly string[] | undefined;
    readonly ok: boolean;
    readonly resolvedGenerated: number;
  },
  defaultRegenCmd: string,
  defaultValidateCmd: string,
  repoRoot: string,
  wtDir: string,
  baseSha: string,
  batch: readonly MergeQueueCandidate[],
  options: GitMergeCycleOptions,
  validatedShas: Map<
    string,
    { readonly expectedBase: string; readonly mergedSha: string }
  >,
  resolveStats: {
    count: number;
    readonly attemptsByBranch: Map<string, number>;
    readonly conflictedFilesByBranch: Map<string, readonly string[]>;
  },
  casTry = 0
): Promise<MergeBatchValidationResult> => {
  const batchStartMs = Date.now();
  const branchList = batch.map((b) => b.branch).join(", ");
  emitMergeQueueProgress(
    options,
    formatMergeQueueProgressLine(
      "batch",
      `${batch.length} branch(es): ${branchList} @ ${baseSha.slice(0, 7)}${casTry > 0 ? ` [cas-retry ${casTry}/3]` : ""}`,
      0,
      0,
      "running",
      -1
    )
  );
  const addRes = gitExec(repoRoot, [
    "-c",
    "core.hooksPath=/dev/null",
    "worktree",
    "add",
    "--detach",
    wtDir,
    baseSha,
  ]);
  if (!addRes.ok) {
    return { error: `worktree-add-failed:${addRes.stderr}`, ok: false };
  }
  let depsInstalled = false;
  let needsGeneratedRegen = false;
  for (const item of batch) {
    const mRes = gitExec(wtDir, ["merge", "--no-ff", "--no-edit", item.branch]);
    if (!mRes.ok) {
      const genRes = resolveGeneratedFn(wtDir, item.branch, mRes.stderr);
      if (!genRes.ok) {
        const maxRes = Math.max(
          0,
          Math.floor(options.maxConflictResolves ?? 3)
        );
        const prevAtt = resolveStats.attemptsByBranch.get(item.branch) ?? 0;
        const hasHw =
          genRes.handwritten !== undefined && genRes.handwritten.length > 0;
        if (hasHw) {
          resolveStats.conflictedFilesByBranch.set(
            item.branch,
            genRes.handwritten ?? []
          );
        }
        const canAutoResolve =
          casTry > 0
            ? shouldRunCasConflictResolve(
                hasHw,
                batch.length === 1,
                prevAtt,
                maxRes,
                casTry,
                3
              )
            : batch.length === 1 &&
              shouldRunConflictResolve(hasHw, prevAtt, maxRes);
        if (
          options.autoResolveConflicts === true &&
          options.dryRun !== true &&
          canAutoResolve
        ) {
          resolveStats.attemptsByBranch.set(item.branch, prevAtt + 1);
          const rRes = await resolveHandwrittenMergeConflicts(
            repoRoot,
            item.branch,
            options.targetBranch ?? "main",
            baseSha,
            options,
            undefined
          );
          if (!rRes.ok) {
            return {
              error: rRes.error ?? `git-merge-conflict:${item.branch}`,
              ok: false,
            };
          }
          resolveStats.count = resolveStats.count + 1;
          needsGeneratedRegen = true;
          const retryMerge = gitExec(wtDir, [
            "merge",
            "--no-ff",
            "--no-edit",
            item.branch,
          ]);
          if (!retryMerge.ok) {
            const retryGen = resolveGeneratedFn(
              wtDir,
              item.branch,
              retryMerge.stderr
            );
            if (
              retryGen.handwritten !== undefined &&
              retryGen.handwritten.length > 0
            ) {
              resolveStats.conflictedFilesByBranch.set(
                item.branch,
                retryGen.handwritten
              );
            }
            if (!retryGen.ok) {
              return {
                error: retryGen.error ?? `git-merge-conflict:${item.branch}`,
                ok: false,
              };
            }
          }
        } else {
          return {
            error: genRes.error ?? `git-merge-conflict:${item.branch}`,
            ok: false,
          };
        }
      }
      if (genRes.resolvedGenerated > 0) {
        needsGeneratedRegen = true;
      }
    }
  }
  const wtGitDir = resolveGitDir(wtDir);
  if (
    wtGitDir !== undefined &&
    consumeMergedGeneratedPaths(wtGitDir).length > 0
  ) {
    needsGeneratedRegen = true;
  }
  const isLionRepo = existsSync(join(wtDir, "policy"));
  const diffRes = isLionRepo
    ? gitExec(wtDir, ["diff", "--name-only", baseSha, "HEAD"])
    : { ok: false, stderr: "", stdout: "" };
  const mergedChangedPaths =
    diffRes.ok && diffRes.stdout.length > 0
      ? diffRes.stdout
          .split("\n")
          .map((l: string) => l.trim())
          .filter((l: string) => l.length > 0)
      : ([] as string[]);
  const selRegenCmd = buildSelectiveBatchRegenCmd(
    needsGeneratedRegen,
    mergedChangedPaths
  );
  const effectiveRegenCmd =
    options.regenCmd === undefined
      ? shouldRunBatchRegen(
          isLionRepo,
          needsGeneratedRegen,
          batch.length,
          mergedChangedPaths
        ) && selRegenCmd.length > 0
        ? selRegenCmd
        : undefined
      : options.regenCmd;
  const effectiveValidateCmd =
    options.validateCmd === undefined
      ? options.validateWorktree === undefined &&
        options.noDefaultValidate !== true &&
        isLionRepo
        ? defaultValidateCmd
        : undefined
      : options.validateCmd;
  if (
    !depsInstalled &&
    (effectiveValidateCmd !== undefined || effectiveRegenCmd !== undefined) &&
    existsSync(join(wtDir, "bun.lock"))
  ) {
    emitMergeQueueProgress(
      options,
      formatMergeQueueProgressLine(
        "deps",
        "installing worktree dependencies",
        0,
        0,
        "running",
        -1
      )
    );
    const depsT0 = Date.now();
    ensureWorktreeDepsInstalled(wtDir);
    const depsElapsed = Date.now() - depsT0;
    recordIterationTimingSafe(
      {
        detail: branchList,
        durationMs: depsElapsed,
        loopKind: "merge_queue",
        ok: true,
        phase: "deps",
        source: "merge-queue",
      },
      { storePath: options.storePath }
    );
    emitMergeQueueProgress(
      options,
      formatMergeQueueProgressLine(
        "deps",
        "worktree dependencies ready",
        0,
        0,
        "ok",
        depsElapsed
      )
    );
    depsInstalled = true;
  }
  if (effectiveRegenCmd !== undefined) {
    const rRes = await runGatePipelineInDir(
      wtDir,
      effectiveRegenCmd,
      "regen",
      options
    );
    if (!rRes.ok) {
      const singleItem = batch.length === 1 ? batch[0] : undefined;
      const maxRes = Math.max(0, Math.floor(options.maxConflictResolves ?? 3));
      const prevAtt =
        singleItem === undefined
          ? 99
          : (resolveStats.attemptsByBranch.get(singleItem.branch) ?? 0);
      const canSemResolve =
        casTry > 0
          ? shouldRunCasConflictResolve(
              true,
              singleItem !== undefined,
              prevAtt,
              maxRes,
              casTry,
              3
            )
          : singleItem !== undefined &&
            shouldRunConflictResolve(true, prevAtt, maxRes);
      if (
        singleItem !== undefined &&
        options.autoResolveConflicts === true &&
        options.dryRun !== true &&
        canSemResolve
      ) {
        resolveStats.attemptsByBranch.set(singleItem.branch, prevAtt + 1);
        const srRes = await resolveHandwrittenMergeConflicts(
          repoRoot,
          singleItem.branch,
          options.targetBranch ?? "main",
          baseSha,
          options,
          rRes.output
        );
        if (!srRes.ok) {
          return {
            error: srRes.error ?? formatRegenFailedReason(rRes.output),
            ok: false,
          };
        }
        resolveStats.count = resolveStats.count + 1;
        gitExec(wtDir, ["reset", "--hard", baseSha]);
        const reMerge = gitExec(wtDir, [
          "merge",
          "--no-ff",
          "--no-edit",
          singleItem.branch,
        ]);
        if (!reMerge.ok) {
          const reGen = resolveGeneratedFn(
            wtDir,
            singleItem.branch,
            reMerge.stderr
          );
          if (!reGen.ok) {
            return {
              error: reGen.error ?? `git-merge-conflict:${singleItem.branch}`,
              ok: false,
            };
          }
        }
        const rRes2 = await runGatePipelineInDir(
          wtDir,
          effectiveRegenCmd,
          "regen",
          options
        );
        if (!rRes2.ok) {
          return { error: formatRegenFailedReason(rRes2.output), ok: false };
        }
      } else {
        return { error: formatRegenFailedReason(rRes.output), ok: false };
      }
    }
    const dirty = gitExec(wtDir, ["status", "--porcelain"]);
    if (dirty.stdout.length > 0) {
      gitExec(wtDir, ["add", "-A"]);
      gitExec(wtDir, ["commit", "-m", "chore: single-batch merge-queue regen"]);
      emitMergeQueueProgress(
        options,
        formatMergeQueueProgressLine(
          "regen",
          "committed single-batch regen artifacts",
          0,
          0,
          "ok",
          -1
        )
      );
    }
  }
  if (options.validateWorktree !== undefined) {
    emitMergeQueueProgress(
      options,
      formatMergeQueueProgressLine(
        "validate",
        "custom-worktree-validator",
        1,
        1,
        "running",
        -1
      )
    );
    const valT0 = Date.now();
    const vRes = await options.validateWorktree(wtDir, batch);
    const valElapsed = Date.now() - valT0;
    if (!vRes.ok) {
      emitMergeQueueProgress(
        options,
        formatMergeQueueProgressLine(
          "validate",
          "custom-worktree-validator",
          1,
          1,
          "failed",
          valElapsed
        )
      );
      return vRes;
    }
    emitMergeQueueProgress(
      options,
      formatMergeQueueProgressLine(
        "validate",
        "custom-worktree-validator",
        1,
        1,
        "ok",
        valElapsed
      )
    );
  } else if (effectiveValidateCmd !== undefined) {
    const shRes = await runGatePipelineInDir(
      wtDir,
      effectiveValidateCmd,
      "validate",
      options
    );
    if (!shRes.ok) {
      return {
        error: `validate-failed:${extractFailureDiagnostic(shRes.output)}`,
        ok: false,
      };
    }
  }
  const mergedSha = resolveGitSha(wtDir, "HEAD");
  validatedShas.set(batchKey(batch), { expectedBase: baseSha, mergedSha });
  const batchElapsed = Date.now() - batchStartMs;
  recordIterationTimingSafe(
    {
      detail: branchList,
      durationMs: batchElapsed,
      loopKind: "merge_queue",
      ok: true,
      phase: "total",
      source: "merge-queue",
    },
    { storePath: options.storePath }
  );
  emitMergeQueueProgress(
    options,
    formatMergeQueueProgressLine(
      "batch",
      `validated ${batch.length} branch(es) -> ${mergedSha.slice(0, 7)}`,
      0,
      0,
      "ok",
      batchElapsed
    )
  );
  return { ok: true };
};

/** Returns the relative repository paths modified by branch relative to targetBranch. */
export const listBranchTouchedPaths = (
  repoRoot: string,
  targetBranch: string,
  branch: string
): readonly string[] => {
  const res = gitExec(repoRoot, [
    "diff",
    "--name-only",
    `${targetBranch}...${branch}`,
  ]);
  if (!res.ok || res.stdout.length === 0) {
    return [];
  }
  const allPaths = res.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  const genSet = new Set<string>(generatedPathsOf(repoRoot));
  genSet.add("packages/examples/capability-atlas.json");
  const semanticPaths = allPaths.filter((p) => !isGeneratedPath(p, genSet));
  return semanticPaths.length > 0 ? semanticPaths : allPaths;
};

/** Normalizes the holder label stored in <storePath>.merge.lock, falling back to 'merge-queue' when omitted or blank. */
export const normalizeExternalMergeLockHolder = (rawHolder: string): string => {
  const trimmed = rawHolder.trim();
  if (trimmed.length > 0) {
    return trimmed;
  }
  return "merge-queue";
};

/** Computes non-negative elapsed milliseconds since startedAtMs for an active external merge lock, clamping missing timestamps (<= 0) and clock skew (nowMs < startedAtMs) to 0. */
export const computeExternalMergeLockElapsedMs = (
  startedAtMs: number,
  nowMs: number
): number => {
  if (startedAtMs <= 0) {
    return 0;
  }
  if (nowMs <= startedAtMs) {
    return 0;
  }
  return nowMs - startedAtMs;
};

/** Fail-closed visibility predicate for an external <storePath>.merge.lock holder: true iff the lock file exists, pid > 0, pid !== selfPid, and the OS process is alive. */
export const isExternalMergeLockVisible = (
  lockExists: boolean,
  pid: number,
  selfPid: number,
  pidAlive: boolean
): boolean => lockExists && pid > 0 && pid !== selfPid && pidAlive;

/** Formats a non-negative external merge lock elapsed duration in ms into a concise human-readable duration label (Ns, Nm Ns, or Nh Nm). */
export const formatExternalMergeLockDuration = (elapsedMs: number): string => {
  const safeMs = elapsedMs > 0 ? elapsedMs : 0;
  const totalSec = Math.floor(safeMs / 1000);
  if (totalSec < 60) {
    return `${String(totalSec)}${"s"}`;
  }
  if (totalSec < 3600) {
    const mins = Math.floor(totalSec / 60);
    const remSec = totalSec - mins * 60;
    return `${String(mins)}${"m "}${String(remSec)}${"s"}`;
  }
  const hrs = Math.floor(totalSec / 3600);
  const remMins = Math.floor((totalSec - hrs * 3600) / 60);
  return `${String(hrs)}${"h "}${String(remMins)}${"m"}`;
};

/** Reads the shared merge-queue PID lock (<storePath>.merge.lock) and returns holder metadata (holder name, PID, startedAtMs, elapsedMs, elapsedLabel, lockPath) iff another live OS process currently owns the lock. */
export const readExternalMergeQueueLock = (
  repoRoot: string = REPOSITORY,
  storePath: string | undefined = undefined,
  nowMs: number = Date.now()
): ExternalMergeQueueLockInfo | undefined => {
  const lockPath = `${resolveSharedProjectDbPath(repoRoot, storePath)}.merge.lock`;
  if (!existsSync(lockPath)) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as {
      readonly holder?: unknown;
      readonly pid?: unknown;
      readonly startedAtMs?: unknown;
    };
    const rawPid = typeof parsed.pid === "number" ? (parsed.pid as number) : -1;
    const pid = Number.isInteger(rawPid) ? rawPid : -1;
    const alive = pid > 0 && isProcessAlive(pid);
    if (!isExternalMergeLockVisible(true, pid, process.pid, alive)) {
      return undefined;
    }
    const holder = normalizeExternalMergeLockHolder(
      typeof parsed.holder === "string" ? (parsed.holder as string) : ""
    );
    const rawStart =
      typeof parsed.startedAtMs === "number"
        ? (parsed.startedAtMs as number)
        : 0;
    const startedAtMs =
      Number.isFinite(rawStart) && rawStart > 0 ? rawStart : 0;
    const elapsedMs = computeExternalMergeLockElapsedMs(startedAtMs, nowMs);
    return {
      elapsedLabel: formatExternalMergeLockDuration(elapsedMs),
      elapsedMs,
      holder,
      lockPath,
      pid,
      startedAtMs,
    };
  } catch (lockErr) {
    return undefined;
  }
};

/** Returns true when another live OS process currently holds the shared merge-queue PID lock (<storePath>.merge.lock), preventing cross-process reconciler races between batches and redundant Mission Control merge-queue spawns. */
export const isExternalMergeQueueLockActive = (
  repoRoot: string = REPOSITORY,
  storePath: string | undefined = undefined
): boolean => readExternalMergeQueueLock(repoRoot, storePath) !== undefined;

/** Merge candidate priority: research branches first, then fewest prior attempts (the task's lease epoch, which every retry raises) so freshly re-queued repeat failures cannot starve the rest of the queue, then fewer commits behind the target, then id order. */
export const compareMergeCandidatePriority = (
  aIsResearch: boolean,
  aAttempts: number,
  aBehind: number,
  aId: string,
  bIsResearch: boolean,
  bAttempts: number,
  bBehind: number,
  bId: string
): number => {
  if (aIsResearch && !bIsResearch) {
    return -1;
  }
  if (bIsResearch && !aIsResearch) {
    return 1;
  }
  if (aAttempts < bAttempts) {
    return -1;
  }
  if (aAttempts > bAttempts) {
    return 1;
  }
  if (aBehind < bBehind) {
    return -1;
  }
  if (aBehind > bBehind) {
    return 1;
  }
  if (aId < bId) {
    return -1;
  }
  if (bId < aId) {
    return 1;
  }
  return 0;
};
