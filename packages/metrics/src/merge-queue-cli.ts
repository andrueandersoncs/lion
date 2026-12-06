// Generated from specs/metrics/merge-queue-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Live git-worktree speculative merge-queue conductor CLI (bun run merge-queue) driving runSpeculativeMergeCycle over detached temp worktrees with atomic git update-ref compare-and-swap.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Effect } from "effect";
import { countActiveLabeledComputeSlots, resolveComputeSlotDir } from "./compute-slots.ts";
import { cleanGitEnv, healAccidentalBareWorktreeConfig } from "./git-env.ts";
import { gitExec, isLocalPidAlive } from "./hot-reload.ts";
import { consumeMergedGeneratedPaths, findSemanticMergeRule, mergeFrictionJson, resolveGitDir } from "./merge-driver.ts";
import { classifyStrandedTestingItem, decideMergeLockAction, MERGE_QUEUE_LOCK_STALE_MS } from "./merge-queue-lock-kernel.ts";
import { type MergeBatchValidationResult, type MergeCycleResult, type MergeQueueCandidate, type ReconcileStuckMergeResult, reconcileStuckMergeStates, runSpeculativeMergeCycle } from "./merge-queue.ts";
import { advanceTargetRefCas, loadExistingMergeItemsByBranch, normalizeBranchSlug, reconcileMergedBranchesInDb, recoverStaleMergeQueueItems, tryAutoPushTargetBranch } from "./merge-queue-recovery.ts";
import { resolveSharedProjectDbPath } from "./project-db-collectors.ts";
import { isProcessAlive, openSharedQueueSession, queryQueueStatus, releasePidLockFile, type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { reachMapStatus } from "./reach.ts";
import { classifyConflicts, extractFailureDiagnostic, formatRegenFailedReason, generatedPathsOf, isGeneratedPath, resolveFrictionConflictsInRepo, shouldRunBatchRegen } from "./regen.ts";
import { settleMergedItemWithSelectiveQa } from "./ops-alignment.ts";
import { promoteRoadmapCandidatesToQueue } from "./research-promote.ts";
import { REPOSITORY } from "./sources.ts";
import { dedupeMergeItemsByBranch, enqueueMergeItem, enqueueWorkTask, extractTaskIdFromMergeItem, queryRows, recordMergeRejection, settleMergeItemAndTaskAtomic } from "./work-queue.ts";
import { type AgentRunnerKind, clampWorkerConcurrency as clampMergeWindow, DEFAULT_WORKER_MODEL, runAgentPromptAsync } from "./agent-runner.ts";
import { canEnqueueReconcile, shouldRunCasConflictResolve, shouldRunConflictResolve } from "./worker-procedure-kernel.ts";
import { checkMergeCandidateVerificationGate } from "./worker-verifier.ts";
import type { WorkVerificationGateRow } from "./work-queue.ts";

export { clampWorkerConcurrency as clampMergeWindow } from "./agent-runner.ts";
export { gitExec } from "./hot-reload.ts";
export { advanceTargetRefCas, findCheckedOutBranchWorktree } from "./merge-queue-recovery.ts";
export { extractFailureDiagnostic, formatRegenFailedReason, isCapabilityAtlasTriggerPath, shouldRunBatchRegen } from "./regen.ts";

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
  readonly dryRun?: boolean | undefined;
  readonly maxAttempts?: number | undefined;
  readonly maxConflictResolves?: number | undefined;
  readonly maxSlots?: number | undefined;
  readonly maxWindow?: number | undefined;
  readonly minEpoch?: number | undefined;
  readonly noDefaultValidate?: boolean | undefined;
  readonly refreshProbes?: boolean | undefined;
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly requireVerificationGate?: boolean | undefined;
  readonly resolveConflictBranch?: ((ctx: ConflictResolveContext) => Promise<{ readonly error?: string | undefined; readonly ok: boolean }>) | undefined;
  readonly slotDir?: string | undefined;
  readonly storePath?: string | undefined;
  readonly targetBranch?: string | undefined;
  readonly useDb?: boolean | undefined;
  readonly validateCmd?: string | undefined;
  readonly validateWorktree?: (worktreeDir: string, batch: readonly MergeQueueCandidate[]) => Promise<MergeBatchValidationResult>;
  readonly window?: number | undefined;
}

export interface GitMergeCycleReport {
  readonly closedReconciles?: readonly string[] | undefined;
  readonly conflictResolutions?: number | undefined;
  readonly cycle: MergeCycleResult;
  readonly dryRun: boolean;
  readonly enqueuedReconciles?: readonly string[] | undefined;
  readonly finalTargetSha: string;
  readonly initialTargetSha: string;
  readonly probesRefreshed?: boolean | undefined;
  readonly promotedTasks?: readonly string[] | undefined;
  readonly prunedBranches?: readonly string[] | undefined;
  readonly prunedPhantoms?: readonly string[] | undefined;
  readonly pushError?: string | undefined;
  readonly pushed?: boolean | undefined;
  readonly recoveredTesting?: readonly string[] | undefined;
  readonly skippedBusy?: boolean | undefined;
  readonly supersededMerged?: readonly string[] | undefined;
  readonly targetBranch: string;
}

export interface MergeQueueCliOptions {
  readonly autoPush?: boolean | undefined;
  readonly autoResolveConflicts?: boolean | undefined;
  readonly branches: readonly string[];
  readonly conflictEffort?: string | undefined;
  readonly conflictModel?: string | undefined;
  readonly conflictRunner?: AgentRunnerKind | undefined;
  readonly drainAll?: boolean | undefined;
  readonly dryRun: boolean;
  readonly help: boolean;
  readonly json: boolean;
  readonly maxAttempts?: number | undefined;
  readonly maxConflictResolves?: number | undefined;
  readonly maxWindow: number;
  readonly minEpoch: number;
  readonly noDefaultValidate?: boolean | undefined;
  readonly noRefreshProbes?: boolean | undefined;
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly requireVerificationGate?: boolean | undefined;
  readonly statusOnly: boolean;
  readonly storePath?: string | undefined;
  readonly targetBranch: string;
  readonly unknownFlags: readonly string[];
  readonly validateCmd?: string | undefined;
  readonly window: number;
}

export const DEFAULT_MERGE_VALIDATE_CMD: string = "bun run extract --check && bun run typecheck && bun run policy && bun run check && bun run history check && bun run affected --run";

export const DEFAULT_MERGE_REGEN_CMD: string = "bun run extract --changed && bun run docs && bun run --cwd packages/site-runtime artifacts && bun run history write";

const MERGE_QUEUE_USAGE: string = "Usage: bun run merge-queue [options]\n\nOptions:\n  --branches <b1,b2,...>      Explicit branch list (default: queued work/merge_item rows from Project DB)\n  --target <branch>           Target branch to advance atomically (default: main)\n  --window <n>                Initial AIMD batch window (1..16, default: 4)\n  --max-window <n>            Maximum AIMD batch window (1..16, default: 8)\n  --min-epoch <n>             Minimum accepted fencing epoch (default: 1)\n  --max-attempts <n>          Quarantine tasks after N rejected merge attempts (default: 3)\n  --drain-all                 Loop across deferred sub-batches until every queued item settles\n  --auto-push                 Push target branch to origin automatically after successful landings\n  --auto-resolve-conflicts    Run a bounded (<= 2) agent conflict-rebase pass on handwritten spec conflicts\n  --max-conflict-resolves <n> Max bounded handwritten conflict-resolve passes per branch (0..2, default: 1)\n  --runner <agy|claude|cmd>   Agent runner for conflict resolution (default: agy)\n  --model <id>                Model for conflict resolution (default: gemini-4-neon-high)\n  --effort <level>            Reasoning effort for conflict resolution (default: high)\n  --no-refresh-probes         Skip post-merge research/model.json capability probe refresh\n  --validate-cmd <cmd>        Shell command executed in detached worktree to validate each batch (runs AFTER regen)\n  --no-default-validate       Disable default Lion repo validation gate on passing merge batches\n  --regen-cmd <cmd>           Single-batch regen command run BEFORE validation on each batch\n  --store <path>              Override shared SQLite WAL path\n  --status                    Show queued/testing/merged/rejected work/merge_item rows\n  --dry-run                   Validate speculative batch merge without advancing target branch or mutating DB\n  --json                      Emit structured JSON output\n  --help                      Show this help message\n";

/** Resolves a git ref to its full commit SHA using cleanGitEnv. */
export const resolveGitSha = (repoRoot: string, ref: string): string => {
  const res = gitExec(repoRoot, ["rev-parse", ref]);
  if (!(res.ok)) {
    throw new Error(`git rev-parse ${ref} failed: ${res.stderr}`);
  }
  return res.stdout;
};

/** Returns the relative repository paths modified by branch relative to targetBranch. */
export const listBranchTouchedPaths = (repoRoot: string, targetBranch: string, branch: string): readonly string[] => {
  const res = gitExec(repoRoot, ["diff", "--name-only", `${targetBranch}...${branch}`]);
  if (!(res.ok) || (res.stdout.length === 0)) {
    return [];
  }
  const allPaths = ((res.stdout.split("\n")).map(((line) => line.trim()))).filter(((line) => line.length > 0));
  const genSet = new Set<string>(generatedPathsOf(repoRoot));
  genSet.add("packages/examples/capability-atlas.json");
  const semanticPaths = allPaths.filter(((p) => !(isGeneratedPath(p, genSet))));
  return semanticPaths.length > 0 ? semanticPaths : allPaths;
};

const batchKey = (batch: readonly MergeQueueCandidate[]): string =>
  (batch.map(((b) => b.id))).join(",");

const runShellInDir = (cwd: string, cmd: string): { readonly ok: boolean; readonly output: string } => {
  const res = spawnSync("sh", ["-c", cmd], { cwd, "encoding": "utf8", "env": cleanGitEnv() });
  return { "ok": (res.status === 0), "output": (`${res.stdout ?? ""}\n${res.stderr ?? ""}`).trim() };
};

const cleanupDetachedWorktree = (repoRoot: string, wtDir: string): void => {
  gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
  rmSync(wtDir, { "force": true, "recursive": true });
  return;
};

/** Normalizes a rejected worker, research/auto, or reconcile branch name into a canonical slug so repeated reconciliation attempts share the same bounded attempt counter. */
export const buildReconcileSlug = (branch: string): string =>
  normalizeBranchSlug(branch);

const ensureWorktreeDepsInstalled = (wtDir: string): void => {
  if (!(existsSync(join(wtDir, "bun.lock")))) {
    return;
  }
  const inst = spawnSync("bun", ["install", "--frozen-lockfile", "--offline"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
  if (inst.status !== 0) {
    spawnSync("bun", ["install", "--frozen-lockfile"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
  }
  return;
};

/** Auto-resolves merge conflicts in a detached merge-queue worktree when every conflicted path is a Lion generated artifact, deferring regeneration to single-batch extract/docs/history regen. */
export const resolveGeneratedMergeConflicts = (wtDir: string, branch: string, mergeStderr: string = ""): { readonly error?: string | undefined; readonly handwritten?: readonly string[] | undefined; readonly ok: boolean; readonly resolvedGenerated: number } => {
  const uRes = gitExec(wtDir, ["diff", "--name-only", "--diff-filter=U"]);
  const conflicted = uRes.ok && (uRes.stdout.length > 0) ? ((uRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0)) : ([] as string[]);
  if (conflicted.length === 0) {
    {
      gitExec(wtDir, ["merge", "--abort"]);
      return { "error": (mergeStderr.length > 0 ? `git-merge-failed:${branch}:${mergeStderr.slice(0, 200)}` : `git-merge-conflict:${branch}`), "ok": false, "resolvedGenerated": 0 };
    }
  }
  const sem = resolveFrictionConflictsInRepo(wtDir, conflicted, mergeFrictionJson);
  const wtGenSet = new Set<string>(generatedPathsOf(wtDir));
  wtGenSet.add("packages/examples/capability-atlas.json");
  const classified = classifyConflicts(sem.remaining, wtGenSet);
  const allHandwritten = [...(classified.handwritten), ...(sem.failed.map(((f: { readonly path: string }) => f.path)))];
  if (allHandwritten.length > 0) {
    {
      gitExec(wtDir, ["merge", "--abort"]);
      return { "error": `git-merge-conflict:${branch} (${(allHandwritten.slice(0, 4)).join(",")})`, "handwritten": allHandwritten, "ok": false, "resolvedGenerated": 0 };
    }
  }
  for (const genPath of classified.generated) {
    {
      const coRes = gitExec(wtDir, ["checkout", "--ours", "--", genPath]);
      if (coRes.ok) {
        gitExec(wtDir, ["add", "--", genPath]);
      } else {
        gitExec(wtDir, ["rm", "-f", "--", genPath]);
      }
    }
  }
  const commitRes = gitExec(wtDir, ["commit", "--no-verify", "--no-edit"]);
  if (!(commitRes.ok)) {
    {
      gitExec(wtDir, ["merge", "--abort"]);
      return { "error": `git-merge-commit-failed:${branch}`, "ok": false, "resolvedGenerated": 0 };
    }
  }
  return { "ok": true, "resolvedGenerated": classified.generated.length };
};

/** Merges targetBranch into an isolated detached worktree of a conflicting worker branch, auto-resolves generated/semantic paths, delegates remaining handwritten conflicts to an injectable resolver or headless agy turn, verifies zero conflict markers, and CAS-updates refs/heads/<branch>. */
export const resolveHandwrittenMergeConflicts = async (repoRoot: string, branch: string, targetBranch: string, baseSha: string, options: GitMergeCycleOptions, semanticError: string | undefined = undefined): Promise<{ readonly error?: string | undefined; readonly newBranchSha?: string | undefined; readonly ok: boolean }> => {
  const oldBranchSha = resolveGitSha(repoRoot, branch);
  const resWt = mkdtempSync(join(tmpdir(), "lion-mq-resolve-"));
  try {
    const addRes = gitExec(repoRoot, ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--detach", resWt, oldBranchSha]);
    if (!(addRes.ok)) {
      return { "error": `resolve-worktree-add-failed:${addRes.stderr}`, "ok": false };
    }
    const mRes = gitExec(resWt, ["merge", "--no-ff", "--no-edit", baseSha]);
    if (!(mRes.ok)) {
      {
        const uRes = gitExec(resWt, ["diff", "--name-only", "--diff-filter=U"]);
        const conflicted = uRes.ok && (uRes.stdout.length > 0) ? ((uRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0)) : ([] as string[]);
        const sem = resolveFrictionConflictsInRepo(resWt, conflicted, mergeFrictionJson);
        const wtGenSet = new Set<string>(generatedPathsOf(resWt));
        wtGenSet.add("packages/examples/capability-atlas.json");
        const classified = classifyConflicts(sem.remaining, wtGenSet);
        for (const genPath of classified.generated) {
          {
            const coRes = gitExec(resWt, ["checkout", "--theirs", "--", genPath]);
            if (coRes.ok) {
              gitExec(resWt, ["add", "--", genPath]);
            } else {
              gitExec(resWt, ["rm", "-f", "--", genPath]);
            }
          }
        }
        const handwritten = [...(classified.handwritten), ...(sem.failed.map(((f: { readonly path: string }) => f.path)))];
        if (handwritten.length > 0) {
          {
            if ((options.resolveConflictBranch === undefined) && existsSync(join(resWt, "bun.lock"))) {
              {
                const inst = spawnSync("bun", ["install", "--frozen-lockfile", "--offline"], { "cwd": resWt, "encoding": "utf8", "env": cleanGitEnv() });
                if (inst.status !== 0) {
                  spawnSync("bun", ["install", "--frozen-lockfile"], { "cwd": resWt, "encoding": "utf8", "env": cleanGitEnv() });
                }
              }
            }
            if (options.resolveConflictBranch !== undefined) {
              {
                const customRes = await options.resolveConflictBranch({ branch, "conflictedFiles": handwritten, targetBranch, "worktreeDir": resWt });
                if (!(customRes.ok)) {
                  return { "error": (customRes.error ?? `conflict-resolver-failed:${branch}`), "ok": false };
                }
              }
            } else {
              {
                const prompt = `You are resolving git merge conflicts for verified Lion worker branch ${branch} merging latest ${targetBranch}.\nConflicted handwritten files:\n- ${handwritten.join("\n- ")}\n\nRules:\n1. Preserve BOTH ${targetBranch}'s features/fixes AND ${branch}'s complete feature/fix.\n2. Resolve every conflict marker in the listed handwritten files only (NEVER hand-edit generated .ts or docs/* files).\n3. After resolving all conflict markers, run: git diff --check && bun run extract --changed && bun run typecheck && bun run check && bun run policy\n4. Stage resolved files (git add -A) but do NOT switch branches or push.\n`;
                process.stderr.write(`[merge-queue] auto-resolving ${handwritten.length} handwritten conflict(s) on ${branch} (model=${options.conflictModel ?? DEFAULT_WORKER_MODEL})...\n`);
                const agRes = await runAgentPromptAsync({ "cwd": resWt, "effort": (options.conflictEffort ?? "high"), "model": (options.conflictModel ?? DEFAULT_WORKER_MODEL), "onProgress": ((line: string) => process.stderr.write(`[merge-resolve] ${line}\n`)), "printTimeout": "0s", prompt, "runner": (options.conflictRunner ?? "agy") });
                if (agRes.exitCode !== 0) {
                  return { "error": `conflict-resolver-agent-exit:${agRes.exitCode}`, "ok": false };
                }
              }
            }
          }
        }
        const chkRes = gitExec(resWt, ["diff", "--check"]);
        if (!(chkRes.ok)) {
          return { "error": `conflict-markers-remain:${branch}`, "ok": false };
        }
        gitExec(resWt, ["add", "-A"]);
        const stillU = gitExec(resWt, ["diff", "--name-only", "--diff-filter=U"]);
        if (stillU.stdout.length > 0) {
          return { "error": `unresolved-conflicts-remain:${branch}`, "ok": false };
        }
        const cmRes = gitExec(resWt, ["commit", "--no-verify", "-m", `chore(merge-queue): resolve conflicts with ${targetBranch}`]);
        if (!(cmRes.ok)) {
          return { "error": `conflict-resolve-commit-failed:${cmRes.stderr}`, "ok": false };
        }
      }
    } else if (semanticError !== undefined) {
      {
        const semMsg = semanticError.length > 0 ? semanticError : "regeneration/validation command exited non-zero";
        if (options.resolveConflictBranch === undefined) {
          ensureWorktreeDepsInstalled(resWt);
        }
        if (options.resolveConflictBranch !== undefined) {
          {
            const customRes = await options.resolveConflictBranch({ branch, "conflictedFiles": ["<semantic-merge-failure>"], targetBranch, "worktreeDir": resWt });
            if (!(customRes.ok)) {
              return { "error": (customRes.error ?? `conflict-resolver-failed:${branch}`), "ok": false };
            }
          }
        } else {
          {
            const semPrompt = `You are resolving a semantic merge incompatibility for verified Lion worker branch ${branch} after cleanly merging latest ${targetBranch}.\nRegeneration/validation failed with:\n${extractFailureDiagnostic(semMsg, 1500)}\n\nRules:\n1. Preserve BOTH ${targetBranch}'s features/fixes AND ${branch}'s complete feature/fix.\n2. Fix the root cause in declarative specs/*.lion.json or source files (NEVER hand-edit generated .ts or docs/* files).\n3. Run: bun run extract --changed && bun run build && bun run check && bun run policy\n4. Stage resolved files (git add -A) without switching branches or pushing.\n`;
            process.stderr.write(`[merge-queue] auto-resolving semantic merge failure on ${branch} (model=${options.conflictModel ?? DEFAULT_WORKER_MODEL})...\n`);
            const agRes = await runAgentPromptAsync({ "cwd": resWt, "effort": (options.conflictEffort ?? "high"), "model": (options.conflictModel ?? DEFAULT_WORKER_MODEL), "onProgress": ((line: string) => process.stderr.write(`[merge-resolve] ${line}\n`)), "printTimeout": "0s", "prompt": semPrompt, "runner": (options.conflictRunner ?? "agy") });
            if (agRes.exitCode !== 0) {
              return { "error": `conflict-resolver-agent-exit:${agRes.exitCode}`, "ok": false };
            }
          }
        }
        const chkRes = gitExec(resWt, ["diff", "--check"]);
        if (!(chkRes.ok)) {
          return { "error": `conflict-markers-remain:${branch}`, "ok": false };
        }
        const semDirty = gitExec(resWt, ["status", "--porcelain"]);
        if (semDirty.stdout.length > 0) {
          {
            gitExec(resWt, ["add", "-A"]);
            const cmSem = gitExec(resWt, ["commit", "--no-verify", "-m", `chore(merge-queue): resolve semantic conflict with ${targetBranch}`]);
            if (!(cmSem.ok)) {
              return { "error": `conflict-resolve-commit-failed:${cmSem.stderr}`, "ok": false };
            }
          }
        }
      }
    }
    const newSha = resolveGitSha(resWt, "HEAD");
    if (newSha !== oldBranchSha) {
      {
        const upd = gitExec(repoRoot, ["update-ref", `refs/heads/${branch}`, newSha, oldBranchSha]);
        if (!(upd.ok)) {
          return { "error": `conflict-resolve-cas-failed:${upd.stderr}`, "ok": false };
        }
      }
    }
    return { "newBranchSha": newSha, "ok": true };
  } catch (resErr) {
    return { "error": `conflict-resolve-error:${String(resErr)}`, "ok": false };
  } finally {
    cleanupDetachedWorktree(repoRoot, resWt);
  }
};

/** Best-effort post-merge refresh of research/model.json capability probes when one or more research-backed (res-*) branches land on the target branch. */
export const refreshResearchProbesAfterMerge = (repoRoot: string, mergedItems: readonly MergeQueueCandidate[]): boolean => {
  const hasResearch = mergedItems.some(((it: MergeQueueCandidate) => it.branch.startsWith("research/auto/") || it.branch.includes("res-") || it.id.includes("res-")));
  if (!(hasResearch)) {
    return false;
  }
  const researchDir = join(repoRoot, "research");
  const replayScript = join(repoRoot, "skills/lion-research/scripts/replay.mjs");
  if (!(existsSync(researchDir)) || !(existsSync(replayScript))) {
    return false;
  }
  const res = spawnSync("node", [replayScript], { "cwd": researchDir, "encoding": "utf8", "env": cleanGitEnv() });
  return res.status === 0;
};

const validateBatchInWorktree = async (repoRoot: string, wtDir: string, baseSha: string, batch: readonly MergeQueueCandidate[], options: GitMergeCycleOptions, validatedShas: Map<string, { readonly expectedBase: string; readonly mergedSha: string }>, resolveStats: { count: number; readonly attemptsByBranch: Map<string, number>; readonly conflictedFilesByBranch: Map<string, readonly string[]> }, casTry = 0): Promise<MergeBatchValidationResult> => {
  const addRes = gitExec(repoRoot, ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--detach", wtDir, baseSha]);
  if (!(addRes.ok)) {
    return { "error": `worktree-add-failed:${addRes.stderr}`, "ok": false };
  }
  let depsInstalled: boolean = false;
  let needsGeneratedRegen: boolean = false;
  for (const item of batch) {
    {
      const mRes = gitExec(wtDir, ["merge", "--no-ff", "--no-edit", item.branch]);
      if (!(mRes.ok)) {
        {
          const genRes = resolveGeneratedMergeConflicts(wtDir, item.branch, mRes.stderr);
          if (!(genRes.ok)) {
            {
              const maxRes = Math.min(2, Math.max(0, Math.floor((options.maxConflictResolves ?? 2))));
              const prevAtt = resolveStats.attemptsByBranch.get(item.branch) ?? 0;
              const hasHw = (genRes.handwritten !== undefined) && (genRes.handwritten.length > 0);
              if (hasHw) {
                resolveStats.conflictedFilesByBranch.set(item.branch, (genRes.handwritten ?? []));
              }
              const canAutoResolve = casTry > 0 ? shouldRunCasConflictResolve(hasHw, (batch.length === 1), prevAtt, maxRes, casTry, 3) : ((batch.length === 1) && shouldRunConflictResolve(hasHw, prevAtt, maxRes));
              if ((options.autoResolveConflicts === true) && (options.dryRun !== true) && canAutoResolve) {
                {
                  resolveStats.attemptsByBranch.set(item.branch, (prevAtt + 1));
                  const rRes = await resolveHandwrittenMergeConflicts(repoRoot, item.branch, (options.targetBranch ?? "main"), baseSha, options, undefined);
                  if (!(rRes.ok)) {
                    return { "error": (rRes.error ?? `git-merge-conflict:${item.branch}`), "ok": false };
                  }
                  resolveStats.count = resolveStats.count + 1;
                  needsGeneratedRegen = true;
                  const retryMerge = gitExec(wtDir, ["merge", "--no-ff", "--no-edit", item.branch]);
                  if (!(retryMerge.ok)) {
                    {
                      const retryGen = resolveGeneratedMergeConflicts(wtDir, item.branch, retryMerge.stderr);
                      if ((retryGen.handwritten !== undefined) && (retryGen.handwritten.length > 0)) {
                        resolveStats.conflictedFilesByBranch.set(item.branch, retryGen.handwritten);
                      }
                      if (!(retryGen.ok)) {
                        return { "error": (retryGen.error ?? `git-merge-conflict:${item.branch}`), "ok": false };
                      }
                    }
                  }
                }
              } else {
                return { "error": (genRes.error ?? `git-merge-conflict:${item.branch}`), "ok": false };
              }
            }
          }
          if (genRes.resolvedGenerated > 0) {
            needsGeneratedRegen = true;
          }
        }
      }
    }
  }
  const wtGitDir = resolveGitDir(wtDir);
  if ((wtGitDir !== undefined) && ((consumeMergedGeneratedPaths(wtGitDir)).length > 0)) {
    needsGeneratedRegen = true;
  }
  const isLionRepo = existsSync(join(wtDir, "policy"));
  const diffRes = isLionRepo ? gitExec(wtDir, ["diff", "--name-only", baseSha, "HEAD"]) : { "ok": false, "stderr": "", "stdout": "" };
  const mergedChangedPaths = diffRes.ok && (diffRes.stdout.length > 0) ? ((diffRes.stdout.split("\n")).map((function (l: string) {
  return l.trim();
}))).filter((function (l: string) {
  return l.length > 0;
})) : ([] as string[]);
  const effectiveRegenCmd = options.regenCmd !== undefined ? options.regenCmd : (shouldRunBatchRegen(isLionRepo, needsGeneratedRegen, batch.length, mergedChangedPaths) ? DEFAULT_MERGE_REGEN_CMD : undefined);
  const effectiveValidateCmd = options.validateCmd !== undefined ? options.validateCmd : ((options.validateWorktree === undefined) && (options.noDefaultValidate !== true) && isLionRepo ? DEFAULT_MERGE_VALIDATE_CMD : undefined);
  if (!(depsInstalled) && ((effectiveValidateCmd !== undefined) || (effectiveRegenCmd !== undefined)) && existsSync(join(wtDir, "bun.lock"))) {
    {
      ensureWorktreeDepsInstalled(wtDir);
      depsInstalled = true;
    }
  }
  if (effectiveRegenCmd !== undefined) {
    {
      const rRes = runShellInDir(wtDir, effectiveRegenCmd);
      if (!(rRes.ok)) {
        {
          const singleItem = batch.length === 1 ? batch[0] : undefined;
          const maxRes = Math.min(2, Math.max(0, Math.floor((options.maxConflictResolves ?? 2))));
          const prevAtt = singleItem !== undefined ? (resolveStats.attemptsByBranch.get(singleItem.branch) ?? 0) : 99;
          const canSemResolve = casTry > 0 ? shouldRunCasConflictResolve(true, (singleItem !== undefined), prevAtt, maxRes, casTry, 3) : ((singleItem !== undefined) && shouldRunConflictResolve(true, prevAtt, maxRes));
          if ((singleItem !== undefined) && (options.autoResolveConflicts === true) && (options.dryRun !== true) && canSemResolve) {
            {
              resolveStats.attemptsByBranch.set(singleItem.branch, (prevAtt + 1));
              const srRes = await resolveHandwrittenMergeConflicts(repoRoot, singleItem.branch, (options.targetBranch ?? "main"), baseSha, options, rRes.output);
              if (!(srRes.ok)) {
                return { "error": (srRes.error ?? formatRegenFailedReason(rRes.output)), "ok": false };
              }
              resolveStats.count = resolveStats.count + 1;
              gitExec(wtDir, ["reset", "--hard", baseSha]);
              const reMerge = gitExec(wtDir, ["merge", "--no-ff", "--no-edit", singleItem.branch]);
              if (!(reMerge.ok)) {
                {
                  const reGen = resolveGeneratedMergeConflicts(wtDir, singleItem.branch, reMerge.stderr);
                  if (!(reGen.ok)) {
                    return { "error": (reGen.error ?? `git-merge-conflict:${singleItem.branch}`), "ok": false };
                  }
                }
              }
              const rRes2 = runShellInDir(wtDir, effectiveRegenCmd);
              if (!(rRes2.ok)) {
                return { "error": formatRegenFailedReason(rRes2.output), "ok": false };
              }
            }
          } else {
            return { "error": formatRegenFailedReason(rRes.output), "ok": false };
          }
        }
      }
      const dirty = gitExec(wtDir, ["status", "--porcelain"]);
      if (dirty.stdout.length > 0) {
        {
          gitExec(wtDir, ["add", "-A"]);
          gitExec(wtDir, ["commit", "--no-verify", "-m", "chore: single-batch merge-queue regen"]);
        }
      }
    }
  }
  if (options.validateWorktree !== undefined) {
    {
      const vRes = await options.validateWorktree(wtDir, batch);
      if (!(vRes.ok)) {
        return vRes;
      }
    }
  } else if (effectiveValidateCmd !== undefined) {
    {
      const shRes = runShellInDir(wtDir, effectiveValidateCmd);
      if (!(shRes.ok)) {
        return { "error": `validate-failed:${extractFailureDiagnostic(shRes.output)}`, "ok": false };
      }
    }
  }
  const mergedSha = resolveGitSha(wtDir, "HEAD");
  validatedShas.set(batchKey(batch), { "expectedBase": baseSha, mergedSha });
  return { "ok": true };
};

const acquireMergeQueueLock = (lockPath: string, staleMs: number = MERGE_QUEUE_LOCK_STALE_MS): boolean => {
  mkdirSync(dirname(lockPath), { "recursive": true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      writeFileSync(lockPath, JSON.stringify({ "pid": process.pid, "startedAtMs": Date.now() }), { "encoding": "utf8", "flag": "wx" });
      return true;
    } catch (err) {
      const errCode = ((err as { readonly code?: string } | undefined))?.code;
      if (errCode !== "EEXIST") {
        throw err;
      }
      let ownerPid: number = -1;
      let startedAtMs: number = 0;
      let lockExists: boolean = true;
      try {
        const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as { readonly pid?: unknown; readonly startedAtMs?: unknown };
        const rawPid = Number(parsed.pid);
        const rawStart = Number(parsed.startedAtMs);
        if (Number.isInteger(rawPid)) {
          ownerPid = rawPid;
        }
        if (Number.isFinite(rawStart)) {
          startedAtMs = rawStart;
        }
      } catch (readErr) {
        if (((readErr as { readonly code?: string } | undefined))?.code === "ENOENT") {
          lockExists = false;
        }
      }
      const ageMs = startedAtMs > 0 ? Math.max(0, (Date.now() - startedAtMs)) : staleMs;
      const action = decideMergeLockAction(lockExists, isLocalPidAlive(ownerPid), ageMs, staleMs);
      if (action === "skip_busy") {
        return false;
      }
      if (action === "reclaim_stale") {
        try {
          unlinkSync(lockPath);
        } catch (unlinkErr) {
          undefined;
        }
      }
    }
  }
  return false;
};

const recoverStrandedTestingItems = async (repoRoot: string, targetBranch: string, initialTargetSha: string, storePath: string | undefined, testingRows: readonly Record<string, unknown>[], candidates: MergeQueueCandidate[], seenIds: Set<string>, maxAttempts: number = 3): Promise<readonly string[]> => {
  const recovered: string[] = [];
  for (const row of testingRows) {
    const branch = String((row.branch ?? ""));
    const id = String((row.id ?? branch));
    const baseSha = String((row.base_sha ?? initialTargetSha));
    const rawHeadSha = String((row.head_sha ?? ""));
    const epoch = Number((row.epoch ?? 1));
    const branchExists = (branch.length > 0) && (gitExec(repoRoot, ["rev-parse", "--verify", `refs/heads/${branch}`])).ok;
    let commitsAhead: number = 0;
    if (branchExists) {
      {
        const aheadRes = gitExec(repoRoot, ["rev-list", "--count", `${targetBranch}..${branch}`]);
        const parsedAhead = aheadRes.ok ? Number(aheadRes.stdout) : 0;
        commitsAhead = Number.isFinite(parsedAhead) ? parsedAhead : 0;
      }
    }
    const decision = classifyStrandedTestingItem(branchExists, commitsAhead);
    if (decision === "mark_rejected") {
      {
        await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await settleMergeItemAndTaskAtomic(h.session, { "agentId": "merge-queue", baseSha, branch, epoch, "headSha": rawHeadSha, id, maxAttempts, "outcome": "rejected", "reason": `stranded-branch-missing:${branch}` })));
        recovered.push(`${id}:rejected`);
      }
    } else if (decision === "mark_merged") {
      {
        await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await settleMergedItemWithSelectiveQa(h.session, repoRoot, { baseSha, branch, epoch, "headSha": rawHeadSha, id })));
        recovered.push(`${id}:merged`);
      }
    } else {
      {
        const liveHeadSha = rawHeadSha.length > 0 ? rawHeadSha : resolveGitSha(repoRoot, branch);
        await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, branch, epoch, "headSha": liveHeadSha, id, "status": "queued" })));
        recovered.push(`${id}:requeued`);
        if (!(seenIds.has(id))) {
          {
            seenIds.add(id);
            candidates.push({ baseSha, branch, epoch, "headSha": liveHeadSha, id, "touchedPaths": listBranchTouchedPaths(repoRoot, targetBranch, branch) });
          }
        }
      }
    }
  }
  return recovered;
};

const runGitSpeculativeMergeCycleBody = async (options: GitMergeCycleOptions, repoRoot: string, targetBranch: string, dryRun: boolean, useDb: boolean, initialTargetSha: string): Promise<GitMergeCycleReport> => {
  let currentTargetSha = initialTargetSha;
  const maxAttempts = Math.max(1, Math.floor((options.maxAttempts ?? 3)));
  const repoGeneratedTargets = generatedPathsOf(repoRoot);
  const slotDir = options.slotDir ?? resolveComputeSlotDir(((reachMapStatus(repoRoot)).shared)?.path, repoRoot);
  let recoveredTesting: readonly string[] = [];
  const candidates: MergeQueueCandidate[] = [];
  const seenIds = new Set<string>();
  const explicitBranches = options.branches ?? [];
  let prunedPhantoms: readonly string[] = [] as readonly string[];
  let prunedBranches: string[] = [] as string[];
  let supersededMerged: string[] = [] as string[];
  let closedReconciles: string[] = [] as string[];
  if (useDb && !(dryRun) && (explicitBranches.length === 0)) {
    {
      const recRep = await recoverStaleMergeQueueItems(repoRoot, targetBranch, options.storePath, true);
      recoveredTesting = [...(recoveredTesting), ...(recRep.recoveredTesting)];
      prunedPhantoms = recRep.prunedPhantoms;
      prunedBranches = [...((recRep.prunedBranches ?? []))];
      supersededMerged = [...(recRep.supersededMerged)];
      closedReconciles = [...(recRep.closedReconciles)];
    }
  }
  if (useDb && !(dryRun)) {
    {
      const recRes = await reconcileMergeQueueInRepo(repoRoot, options.storePath, targetBranch, slotDir, maxAttempts);
      recoveredTesting = recoveredTesting.concat(recRes.settledRejectedItems.map(((rid) => `${rid}:rejected`)), recRes.settledMergedItems.map(((rid) => `${rid}:merged`)), recRes.requeuedItems.map(((rid) => `${rid}:requeued`)));
      if (recRes.settledRejectedItems.length > 0) {
        prunedPhantoms = prunedPhantoms.concat(recRes.settledRejectedItems);
      }
    }
  }
  if (explicitBranches.length > 0) {
    {
      const existingMergeByBranch = useDb ? (await loadExistingMergeItemsByBranch(repoRoot, options.storePath)) : new Map<string, { readonly epoch: number; readonly id: string; readonly status: string }>();
      for (const branch of explicitBranches) {
        const headSha = resolveGitSha(repoRoot, branch);
        const reused = existingMergeByBranch.get(branch);
        const candId = reused !== undefined ? reused.id : `branch:${branch}`;
        const candEpoch = Math.max((options.minEpoch ?? 1), (reused !== undefined ? reused.epoch : 1));
        candidates.push({ "baseSha": initialTargetSha, branch, "epoch": candEpoch, headSha, "id": candId, "touchedPaths": listBranchTouchedPaths(repoRoot, targetBranch, branch) });
      }
    }
  } else if (useDb) {
    {
      let testingRows: readonly Record<string, unknown>[] = [];
      const readHandle = await openSharedQueueSession(repoRoot, options.storePath, { "readOnly": true });
      try {
        const rows = (((await Effect.runPromise(readHandle.session.evalReadOnly(["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", ["quote", "queued"]]])))).value ?? []) as readonly Record<string, unknown>[];
        testingRows = (((await Effect.runPromise(readHandle.session.evalReadOnly(["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", ["quote", "testing"]]])))).value ?? []) as readonly Record<string, unknown>[];
        const gateRows = (((await Effect.runPromise(readHandle.session.evalReadOnly(["query", ["work/verification_gate", "?task_id", "?epoch", "?verifier_id", "?verifier_model", "?verdict", "?evidence_hash", "?cheating_flags", "?integrity_mode", "?verified_ms"]])))).value ?? []) as readonly Record<string, unknown>[];
        const leaseRows = (((await Effect.runPromise(readHandle.session.evalReadOnly(["query", ["work/lease", "?task_id", "?agent_id", "?epoch", "?_exp"]])))).value ?? []) as readonly Record<string, unknown>[];
        const gates = gateRows.map(((g) => ({ "cheatingFlags": Number((g.cheating_flags ?? 0)), "epoch": Number((g.epoch ?? 0)), "evidenceHash": String((g.evidence_hash ?? "")), "integrityMode": String((g.integrity_mode ?? "standard")), "taskId": String((g.task_id ?? "")), "verdict": String((g.verdict ?? "failed")), "verifiedMs": Number((g.verified_ms ?? 0)), "verifierId": String((g.verifier_id ?? "")), "verifierModel": String((g.verifier_model ?? "")) }))) as readonly WorkVerificationGateRow[];
        readHandle.close();
        const dedupRows = dedupeMergeItemsByBranch(rows.map(((row: Record<string, unknown>) => ({ "baseSha": String((row.base_sha ?? initialTargetSha)), "branch": String((row.branch ?? "")), "epoch": Number((row.epoch ?? 1)), "headSha": String((row.head_sha ?? "")), "id": String((row.id ?? "")), "status": "queued" }))));
        for (const drow of dedupRows) {
          const branch = drow.branch;
          const itemId = drow.id.length > 0 ? drow.id : branch;
          const itemEpoch = drow.epoch;
          const taskId = extractTaskIdFromMergeItem(itemId, branch);
          const leaseMatch = taskId === undefined ? undefined : leaseRows.find(((lr) => (String((lr.task_id ?? "")) === taskId) && (Number((lr.epoch ?? 0)) === itemEpoch)));
          const workerId = leaseMatch === undefined ? undefined : String((leaseMatch.agent_id ?? ""));
          if (taskId !== undefined) {
            {
              const vgCheck = checkMergeCandidateVerificationGate(gates, taskId, itemEpoch, workerId, (options.requireVerificationGate === true));
              if (!(vgCheck.admitted)) {
                continue;
              }
            }
          }
          seenIds.add(itemId);
          candidates.push({ "baseSha": drow.baseSha, branch, "epoch": itemEpoch, "headSha": drow.headSha, "id": itemId, "touchedPaths": listBranchTouchedPaths(repoRoot, targetBranch, branch) });
        }
      } catch (readErr) {
        {
          readHandle.close();
          throw readErr;
        }
      }
      if (!(dryRun) && (testingRows.length > 0)) {
        recoveredTesting = [...(recoveredTesting), ...((await recoverStrandedTestingItems(repoRoot, targetBranch, initialTargetSha, options.storePath, testingRows, candidates, seenIds, maxAttempts)))];
      }
    }
  }
  const validatedShas = new Map<string, { readonly expectedBase: string; readonly mergedSha: string }>();
  const resolveStats = { "attemptsByBranch": new Map<string, number>(), "conflictedFilesByBranch": new Map<string, readonly string[]>(), "count": 0 };
  const cycle = await runSpeculativeMergeCycle(candidates, (async (batch: readonly MergeQueueCandidate[]) => {
  const wtDir = mkdtempSync(join(tmpdir(), "lion-mq-wt-"));
  const baseSha = currentTargetSha;
  try {
    const res = await validateBatchInWorktree(repoRoot, wtDir, baseSha, batch, options, validatedShas, resolveStats);
    cleanupDetachedWorktree(repoRoot, wtDir);
    return res;
  } catch (err) {
    {
      cleanupDetachedWorktree(repoRoot, wtDir);
      return { "error": String(err), "ok": false };
    }
  }
}), { "atomicSettlement": true, "currentWindow": clampMergeWindow((options.window ?? 4)), "drainAll": (options.drainAll === true), "isIgnoredPath": ((p: string) => isGeneratedPath(p, repoGeneratedTargets) || (findSemanticMergeRule(p) !== undefined)), "maxWindow": clampMergeWindow((options.maxWindow ?? 8)), "minEpoch": (options.minEpoch ?? 1), "onBatchMerged": (async (batch: readonly MergeQueueCandidate[]) => {
  if (dryRun) {
    return;
  }
  const entry = validatedShas.get(batchKey(batch));
  if (entry !== undefined) {
    {
      let shaToLand: string = entry.mergedSha;
      let expectedBase: string = entry.expectedBase;
      let casTries: number = 0;
      while (true) {
        {
          const liveTargetSha = resolveGitSha(repoRoot, targetBranch);
          if (liveTargetSha === expectedBase) {
            try {
              {
                advanceTargetRefCas(repoRoot, targetBranch, shaToLand, expectedBase);
                break;
              }
            } catch (updErr) {
              if ((resolveGitSha(repoRoot, targetBranch) === expectedBase) || (casTries >= 3)) {
                throw updErr;
              }
            }
          }
          if (casTries >= 3) {
            throw new Error(`CAS-race retry budget exhausted (3) for ${targetBranch}`);
          }
          casTries += 1;
          const retryWt = mkdtempSync(join(tmpdir(), "lion-mq-cas-"));
          try {
            const retryRes = await validateBatchInWorktree(repoRoot, retryWt, resolveGitSha(repoRoot, targetBranch), batch, options, validatedShas, resolveStats, casTries);
            cleanupDetachedWorktree(repoRoot, retryWt);
            if (!(retryRes.ok)) {
              throw new Error(`CAS-race re-validation failed for ${targetBranch}: ${retryRes.error ?? "unknown"}`);
            }
            const nextEntry = validatedShas.get(batchKey(batch));
            if (nextEntry !== undefined) {
              {
                shaToLand = nextEntry.mergedSha;
                expectedBase = nextEntry.expectedBase;
              }
            }
          } catch (casErr) {
            {
              cleanupDetachedWorktree(repoRoot, retryWt);
              throw casErr;
            }
          }
        }
      }
      currentTargetSha = shaToLand;
    }
  }
  if (useDb) {
    await withSharedQueueRetry(repoRoot, options.storePath, (async (h: SharedQueueSessionHandle) => {
  for (const mergedItem of batch) {
    await settleMergedItemWithSelectiveQa(h.session, repoRoot, { "agentId": "merge-queue", "baseSha": mergedItem.baseSha, "branch": mergedItem.branch, "epoch": mergedItem.epoch, "headSha": mergedItem.headSha, "id": mergedItem.id, maxAttempts });
  }
}));
  }
}), "onItemRejected": (async (item: MergeQueueCandidate, reason: string) => {
  if (useDb && !(dryRun)) {
    {
      const confFiles = resolveStats.conflictedFilesByBranch.get(item.branch) ?? [];
      await withSharedQueueRetry(repoRoot, options.storePath, (async (h: SharedQueueSessionHandle) => {
  await recordMergeRejection(h.session, { "branch": item.branch, "conflictedFiles": confFiles, "epoch": item.epoch, "itemId": item.id, reason });
  await settleMergeItemAndTaskAtomic(h.session, { "agentId": "merge-queue", "baseSha": item.baseSha, "branch": item.branch, "epoch": item.epoch, "headSha": item.headSha, "id": item.id, maxAttempts, "outcome": "rejected", reason });
}));
    }
  }
}), "recordStatusOverride": (async (item: MergeQueueCandidate, status: "bisected" | "merged" | "queued" | "rejected" | "testing") => {
  if (useDb && !(dryRun)) {
    await withSharedQueueRetry(repoRoot, options.storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { "baseSha": item.baseSha, "branch": item.branch, "epoch": item.epoch, "headSha": item.headSha, "id": item.id, status })));
  }
}), slotDir });
  const autoEnqueueReconcile = (options.autoEnqueueReconcile !== false) && !(dryRun) && useDb;
  const enqueuedReconciles = [] as string[];
  if (autoEnqueueReconcile && (cycle.rejected.length > 0)) {
    await withSharedQueueRetry(repoRoot, options.storePath, (async (h: SharedQueueSessionHandle) => {
  const existingTaskRows = await queryRows(h.session, ["query", ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"]]);
  const activeRecPrefixes = new Set<string>();
  for (const rej of cycle.rejected) {
    {
      if (rej.reason.startsWith("stale-epoch")) {
        continue;
      }
      const parentTid = extractTaskIdFromMergeItem(rej.item.id, rej.item.branch);
      let parentDone: boolean = false;
      if (parentTid !== undefined) {
        for (const pRow of existingTaskRows) {
          if ((String((pRow["id"] ?? "")) === parentTid) && (String((pRow["status"] ?? "")) === "done")) {
            parentDone = true;
          }
        }
      }
      if (parentDone) {
        continue;
      }
      const slug = buildReconcileSlug(rej.item.branch);
      const prefix = `reconcile-${slug}-r`;
      if (activeRecPrefixes.has(prefix)) {
        continue;
      }
      let attemptCount: number = 0;
      let hasActive: boolean = false;
      for (const tRow of existingTaskRows) {
        {
          const tid = String((tRow["id"] ?? ""));
          if (tid.startsWith(prefix)) {
            {
              attemptCount += 1;
              const tst = String((tRow["status"] ?? ""));
              if (tst !== "done") {
                hasActive = true;
              }
            }
          }
        }
      }
      const nextAttempt = attemptCount + 1;
      if (!(hasActive) && canEnqueueReconcile(nextAttempt, 2)) {
        {
          const recId = `${prefix}${nextAttempt}`;
          await enqueueWorkTask(h.session, { "createdAtMs": Date.now(), "id": recId, "magnitude": "M", "title": `Reconcile and land branch ${rej.item.branch} onto ${targetBranch} (rejection: ${rej.reason.slice(0, 120)}) — merge ${rej.item.branch} into this worktree (forked from latest ${targetBranch}), resolve handwritten conflicts preserving both sides, regenerate derived outputs, verify, and leave changes ready for automatic merge-queue landing.` });
          activeRecPrefixes.add(prefix);
          enqueuedReconciles.push(recId);
        }
      }
    }
  }
}));
  }
  const probesRefreshed = !(dryRun) && (options.refreshProbes !== false) && (cycle.merged.length > 0) ? refreshResearchProbesAfterMerge(repoRoot, cycle.merged) : false;
  if (!(dryRun) && useDb && (cycle.merged.length > 0)) {
    try {
      {
        const postDedup = await reconcileMergedBranchesInDb(repoRoot, options.storePath, cycle.merged.map(((m: MergeQueueCandidate) => m.branch)), targetBranch);
        for (const si of postDedup.supersededItems) {
          supersededMerged.push(si);
        }
        for (const cr of postDedup.closedReconciles) {
          closedReconciles.push(cr);
        }
        for (const pb of postDedup.prunedBranches) {
          prunedBranches.push(pb);
        }
      }
    } catch (dedupErr) {
      undefined;
    }
  }
  const promotedTasks = [] as string[];
  if (!(dryRun) && useDb && (cycle.merged.length > 0)) {
    for (const mItem of cycle.merged) {
      if (mItem.branch.startsWith("research/auto/")) {
        try {
          {
            const rawTail = mItem.branch.slice(14);
            const runSlug = rawTail.replace(new RegExp("^\\d{8}-"), "");
            const promRep = await promoteRoadmapCandidatesToQueue({ "dryRun": false, repoRoot, "runId": runSlug, "storePath": options.storePath });
            for (const pRow of promRep.results) {
              if (pRow.status === "enqueued") {
                promotedTasks.push(pRow.taskId);
              }
            }
          }
        } catch (promErr) {
          undefined;
        }
      }
    }
  }
  let pushed: boolean = false;
  let pushError: string | undefined = undefined;
  if (!(dryRun) && (options.autoPush === true) && (cycle.merged.length > 0) && (currentTargetSha !== initialTargetSha)) {
    {
      const pRes = tryAutoPushTargetBranch(repoRoot, targetBranch);
      pushed = pRes.pushed;
      pushError = pRes.error;
    }
  }
  return { closedReconciles, "conflictResolutions": resolveStats.count, cycle, dryRun, enqueuedReconciles, "finalTargetSha": currentTargetSha, initialTargetSha, probesRefreshed, promotedTasks, prunedPhantoms, pushError, pushed, recoveredTesting, "skippedBusy": false, supersededMerged, targetBranch, prunedBranches };
};

/** Returns true when another live OS process currently holds the shared merge-queue PID lock (<storePath>.merge.lock), preventing cross-process reconciler races between batches and redundant Mission Control merge-queue spawns. */
export const isExternalMergeQueueLockActive = (repoRoot: string = REPOSITORY, storePath: string | undefined = undefined): boolean => {
  const lockPath = `${resolveSharedProjectDbPath(repoRoot, storePath)}.merge.lock`;
  if (!(existsSync(lockPath))) {
    return false;
  }
  try {
    const parsed = JSON.parse(readFileSync(lockPath, "utf8")) as { readonly pid?: unknown };
    const pid = (typeof parsed.pid) === "number" ? (parsed.pid as number) : -1;
    return (pid > 0) && (pid !== process.pid) && isProcessAlive(pid);
  } catch (lockErr) {
    return false;
  }
};

/** Single blessed reconciler for crashed testing/bisected merge items and orphaned merging tasks in a repository: skips writer acquisition on idle queues via a fast read-only probe, checks both live merge-queue compute slots and external merge PID locks before touching testing rows, and prunes stale worktrees safely. */
export const reconcileMergeQueueInRepo = async (repoRoot: string = REPOSITORY, storePath: string | undefined = undefined, targetBranch = "main", slotDir: string | undefined = undefined, maxAttempts = 3): Promise<ReconcileStuckMergeResult> => {
  const empty = { "completedTasks": ([] as string[]), "quarantinedTasks": ([] as string[]), "reopenedTasks": ([] as string[]), "requeuedItems": ([] as string[]), "settledMergedItems": ([] as string[]), "settledRejectedItems": ([] as string[]) };
  const effSlotDir = slotDir ?? resolveComputeSlotDir(((reachMapStatus(repoRoot)).shared)?.path, repoRoot);
  const activeRunner = (countActiveLabeledComputeSlots(effSlotDir, "merge-queue") > 0) || isExternalMergeQueueLockActive(repoRoot, storePath);
  let needsWork: boolean = false;
  const ro = await openSharedQueueSession(repoRoot, storePath, { "readOnly": true });
  try {
    const mRows = (((await Effect.runPromise(ro.session.evalReadOnly(["query", ["work/merge_item", "?id", "?_b", "?_base", "?_head", "?_ep", "?status"]])))).value ?? []) as readonly Record<string, unknown>[];
    const tRows = (((await Effect.runPromise(ro.session.evalReadOnly(["query", ["work/task", "?id", "?_t", "?_m", ["quote", "merging"], "?_ts"]])))).value ?? []) as readonly Record<string, unknown>[];
    ro.close();
    const hasStuckTesting = !(activeRunner) && mRows.some(((r) => (String((r.status ?? "")) === "testing") || (String((r.status ?? "")) === "bisected")));
    needsWork = hasStuckTesting || (tRows.length > 0);
  } catch (roErr) {
    {
      ro.close();
      return empty;
    }
  }
  if (!(needsWork)) {
    return empty;
  }
  if (!(activeRunner)) {
    gitExec(repoRoot, ["worktree", "prune"]);
  }
  return await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await reconcileStuckMergeStates(h.session, { "activeMergeRunner": activeRunner, "branchExists": ((br: string) => (gitExec(repoRoot, ["rev-parse", "--verify", "--quiet", `refs/heads/${br}`])).ok), "isAncestorOfTarget": ((sha: string) => (gitExec(repoRoot, ["merge-base", "--is-ancestor", sha, targetBranch])).ok), maxAttempts })));
};

/** Executes one live speculative merge cycle over real git branches using detached temporary worktrees, TCP-AIMD batching, binary bisection, atomic PID-stamped advisory lock, stranded-[testing] recovery, bare-worktree self-heal, and atomic git update-ref compare-and-swap. */
export const runGitSpeculativeMergeCycle = async (options: GitMergeCycleOptions = {  }): Promise<GitMergeCycleReport> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const targetBranch = options.targetBranch ?? "main";
  const dryRun = options.dryRun === true;
  const useDb = options.useDb !== false;
  healAccidentalBareWorktreeConfig(repoRoot);
  const initialTargetSha = resolveGitSha(repoRoot, targetBranch);
  const lockPath = useDb && !(dryRun) ? `${resolveSharedProjectDbPath(repoRoot, options.storePath)}.merge.lock` : undefined;
  if ((lockPath !== undefined) && !(acquireMergeQueueLock(lockPath))) {
    return { "conflictResolutions": 0, "cycle": { "batchSize": 0, "bisectionSteps": 0, "deferred": [], "merged": [], "nextWindow": clampMergeWindow((options.window ?? 4)), "rejected": [], "validationsRun": 0 }, dryRun, "enqueuedReconciles": [], "finalTargetSha": initialTargetSha, initialTargetSha, "probesRefreshed": false, "promotedTasks": [], "recoveredTesting": [], "skippedBusy": true, targetBranch };
  }
  try {
    const report = await runGitSpeculativeMergeCycleBody(options, repoRoot, targetBranch, dryRun, useDb, initialTargetSha);
    if (lockPath !== undefined) {
      releasePidLockFile(lockPath);
    }
    return report;
  } catch (cycleErr) {
    {
      if (lockPath !== undefined) {
        releasePidLockFile(lockPath);
      }
      throw cycleErr;
    }
  }
};

/** Executes bun run merge-queue CLI against the shared Project DB and detached git worktrees. */
export const runMergeQueueCli = async (args: MergeQueueCliOptions): Promise<unknown> => {
  if (args.unknownFlags.length > 0) {
    {
      console.error(`Unknown option(s): ${args.unknownFlags.join(", ")}`);
      console.error(MERGE_QUEUE_USAGE);
      process.exit(2);
    }
  }
  if (args.help) {
    {
      process.stdout.write(MERGE_QUEUE_USAGE);
      return undefined;
    }
  }
  const repoRoot = args.repoRoot ?? REPOSITORY;
  if (args.statusOnly) {
    {
      const handle = await openSharedQueueSession(repoRoot, args.storePath, { "readOnly": true });
      try {
        const snap = await queryQueueStatus(handle.session, handle.storePath);
        handle.close();
        if (args.json) {
          process.stdout.write(`${JSON.stringify({ "mergeItems": snap.mergeItems, "storePath": snap.storePath }, null, 2)}\n`);
        } else {
          process.stdout.write(`Merge queue (${snap.storePath}): ${snap.mergeItems.length} item(s)\n`);
        }
        return snap.mergeItems;
      } catch (err) {
        {
          handle.close();
          throw err;
        }
      }
    }
  }
  const report = await runGitSpeculativeMergeCycle({ "autoPush": args.autoPush, "autoResolveConflicts": args.autoResolveConflicts, "branches": args.branches, "conflictEffort": args.conflictEffort, "conflictModel": args.conflictModel, "conflictRunner": args.conflictRunner, "drainAll": args.drainAll, "dryRun": args.dryRun, "maxAttempts": args.maxAttempts, "maxConflictResolves": args.maxConflictResolves, "maxWindow": args.maxWindow, "minEpoch": args.minEpoch, "noDefaultValidate": args.noDefaultValidate, "refreshProbes": (args.noRefreshProbes !== true), "regenCmd": args.regenCmd, repoRoot, "requireVerificationGate": args.requireVerificationGate, "storePath": args.storePath, "targetBranch": args.targetBranch, "validateCmd": args.validateCmd, "window": args.window });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`Merge queue (${report.targetBranch}, dryRun=${report.dryRun}): merged=${report.cycle.merged.length} rejected=${report.cycle.rejected.length} deferred=${report.cycle.deferred.length} bisections=${report.cycle.bisectionSteps} nextWindow=${report.cycle.nextWindow}\n`);
  }
  return report;
};
