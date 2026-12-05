// Generated from specs/metrics/merge-queue-cli.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Live git-worktree speculative merge-queue conductor CLI (bun run merge-queue) driving runSpeculativeMergeCycle over detached temp worktrees with atomic git update-ref compare-and-swap.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { resolveComputeSlotDir } from "./compute-slots.ts";
import { cleanGitEnv } from "./git-env.ts";
import { type MergeBatchValidationResult, type MergeCycleResult, type MergeQueueCandidate, runSpeculativeMergeCycle } from "./merge-queue.ts";
import { openSharedQueueSession, queryQueueStatus } from "./queue-cli.ts";
import { reachMapStatus } from "./reach.ts";
import { classifyConflicts, generatedPathsOf, isGeneratedPath } from "./regen.ts";
import { REPOSITORY } from "./sources.ts";
import { clampWorkerConcurrency as clampMergeWindow } from "./agent-runner.ts";

export { clampWorkerConcurrency as clampMergeWindow } from "./agent-runner.ts";

export interface GitMergeCycleOptions {
  readonly branches?: readonly string[] | undefined;
  readonly dryRun?: boolean | undefined;
  readonly maxSlots?: number | undefined;
  readonly maxWindow?: number | undefined;
  readonly minEpoch?: number | undefined;
  readonly noDefaultValidate?: boolean | undefined;
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly slotDir?: string | undefined;
  readonly storePath?: string | undefined;
  readonly targetBranch?: string | undefined;
  readonly useDb?: boolean | undefined;
  readonly validateCmd?: string | undefined;
  readonly validateWorktree?: (worktreeDir: string, batch: readonly MergeQueueCandidate[]) => Promise<MergeBatchValidationResult>;
  readonly window?: number | undefined;
}

export interface GitMergeCycleReport {
  readonly cycle: MergeCycleResult;
  readonly dryRun: boolean;
  readonly finalTargetSha: string;
  readonly initialTargetSha: string;
  readonly targetBranch: string;
}

export interface MergeQueueCliOptions {
  readonly branches: readonly string[];
  readonly dryRun: boolean;
  readonly help: boolean;
  readonly json: boolean;
  readonly maxWindow: number;
  readonly minEpoch: number;
  readonly noDefaultValidate?: boolean | undefined;
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly statusOnly: boolean;
  readonly storePath?: string | undefined;
  readonly targetBranch: string;
  readonly unknownFlags: readonly string[];
  readonly validateCmd?: string | undefined;
  readonly window: number;
}

export const DEFAULT_MERGE_VALIDATE_CMD: string = "bun run extract --check && bun run policy && bun run check && bun run history check && bun run affected --run";

export const DEFAULT_MERGE_REGEN_CMD: string = "bun run extract --changed && bun run docs && bun run history write";

const MERGE_QUEUE_USAGE: string = "Usage: bun run merge-queue [options]\n\nOptions:\n  --branches <b1,b2,...>  Explicit branch list (default: queued work/merge_item rows from Project DB)\n  --target <branch>       Target branch to advance atomically (default: main)\n  --window <n>            Initial AIMD batch window (1..16, default: 4)\n  --max-window <n>        Maximum AIMD batch window (1..16, default: 8)\n  --min-epoch <n>         Minimum accepted fencing epoch (default: 1)\n  --validate-cmd <cmd>    Shell command executed in detached worktree to validate each batch\n  --no-default-validate   Disable default Lion repo validation gate on passing merge batches\n  --regen-cmd <cmd>       Optional single-batch regen command run once on passing batch\n  --store <path>          Override shared SQLite WAL path\n  --status                Show queued/testing/merged/rejected work/merge_item rows\n  --dry-run               Validate speculative batch merge without advancing target branch\n  --json                  Emit structured JSON output\n  --help                  Show this help message\n";

export const gitExec = (cwd: string, args: readonly string[]): { readonly ok: boolean; readonly stderr: string; readonly stdout: string } => {
  const res = spawnSync("git", [...(args)], { cwd, "encoding": "utf8", "env": cleanGitEnv() });
  return { "ok": (res.status === 0), "stderr": ((res.stderr ?? "")).trim(), "stdout": ((res.stdout ?? "")).trim() };
};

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

/** Atomically advances refs/heads/<targetBranch> from expectedOldSha to newSha using git update-ref compare-and-swap. */
export const advanceTargetRefCas = (repoRoot: string, targetBranch: string, newSha: string, expectedOldSha: string): void => {
  const ref = `refs/heads/${targetBranch}`;
  const upd = gitExec(repoRoot, ["update-ref", ref, newSha, expectedOldSha]);
  if (!(upd.ok)) {
    throw new Error(`Atomic CAS git update-ref failed for ${ref}: ${upd.stderr}`);
  }
  const curBranch = gitExec(repoRoot, ["symbolic-ref", "--short", "HEAD"]);
  if (curBranch.ok && (curBranch.stdout === targetBranch)) {
    gitExec(repoRoot, ["reset", "--hard", newSha]);
  }
  return;
};

const cleanupDetachedWorktree = (repoRoot: string, wtDir: string): void => {
  gitExec(repoRoot, ["worktree", "remove", "--force", wtDir]);
  rmSync(wtDir, { "force": true, "recursive": true });
  return;
};

/** Auto-resolves merge conflicts in a detached merge-queue worktree when every conflicted path is a Lion generated artifact, deferring regeneration to single-batch extract/docs/history regen. */
export const resolveGeneratedMergeConflicts = (wtDir: string, branch: string): { readonly error?: string | undefined; readonly ok: boolean; readonly resolvedGenerated: number } => {
  const uRes = gitExec(wtDir, ["diff", "--name-only", "--diff-filter=U"]);
  const conflicted = uRes.ok && (uRes.stdout.length > 0) ? ((uRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0)) : ([] as string[]);
  if (conflicted.length === 0) {
    {
      gitExec(wtDir, ["merge", "--abort"]);
      return { "error": `git-merge-conflict:${branch}`, "ok": false, "resolvedGenerated": 0 };
    }
  }
  const wtGenSet = new Set<string>(generatedPathsOf(wtDir));
  wtGenSet.add("packages/examples/capability-atlas.json");
  const classified = classifyConflicts(conflicted, wtGenSet);
  if (classified.handwritten.length > 0) {
    {
      gitExec(wtDir, ["merge", "--abort"]);
      return { "error": `git-merge-conflict:${branch} (${(classified.handwritten.slice(0, 4)).join(",")})`, "ok": false, "resolvedGenerated": 0 };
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

const validateBatchInWorktree = async (repoRoot: string, wtDir: string, baseSha: string, batch: readonly MergeQueueCandidate[], options: GitMergeCycleOptions, validatedShas: Map<string, { readonly expectedBase: string; readonly mergedSha: string }>): Promise<MergeBatchValidationResult> => {
  const addRes = gitExec(repoRoot, ["worktree", "add", "--detach", wtDir, baseSha]);
  if (!(addRes.ok)) {
    return { "error": `worktree-add-failed:${addRes.stderr}`, "ok": false };
  }
  let needsGeneratedRegen: boolean = false;
  for (const item of batch) {
    const mRes = gitExec(wtDir, ["merge", "--no-ff", "--no-edit", item.branch]);
    if (!(mRes.ok)) {
      {
        const genRes = resolveGeneratedMergeConflicts(wtDir, item.branch);
        if (!(genRes.ok)) {
          return { "error": (genRes.error ?? `git-merge-conflict:${item.branch}`), "ok": false };
        }
        needsGeneratedRegen = true;
      }
    }
  }
  const isLionRepo = existsSync(join(wtDir, "policy"));
  const effectiveRegenCmd = options.regenCmd !== undefined ? options.regenCmd : (isLionRepo && (needsGeneratedRegen || (batch.length > 1)) ? DEFAULT_MERGE_REGEN_CMD : undefined);
  const effectiveValidateCmd = options.validateCmd !== undefined ? options.validateCmd : ((options.validateWorktree === undefined) && (options.noDefaultValidate !== true) && isLionRepo ? DEFAULT_MERGE_VALIDATE_CMD : undefined);
  if (((effectiveValidateCmd !== undefined) || (effectiveRegenCmd !== undefined)) && existsSync(join(wtDir, "bun.lock"))) {
    {
      const inst = spawnSync("bun", ["install", "--frozen-lockfile", "--offline"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
      if (inst.status !== 0) {
        spawnSync("bun", ["install", "--frozen-lockfile"], { "cwd": wtDir, "encoding": "utf8", "env": cleanGitEnv() });
      }
    }
  }
  if (effectiveRegenCmd !== undefined) {
    {
      const rRes = runShellInDir(wtDir, effectiveRegenCmd);
      if (!(rRes.ok)) {
        return { "error": `regen-failed:${rRes.output.slice(0, 200)}`, "ok": false };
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
        return { "error": `validate-failed:${shRes.output.slice(0, 200)}`, "ok": false };
      }
    }
  }
  const mergedSha = resolveGitSha(wtDir, "HEAD");
  validatedShas.set(batchKey(batch), { "expectedBase": baseSha, mergedSha });
  return { "ok": true };
};

/** Executes one live speculative merge cycle over real git branches using detached temporary worktrees, TCP-AIMD batching, binary bisection, and atomic git update-ref compare-and-swap. */
export const runGitSpeculativeMergeCycle = async (options: GitMergeCycleOptions = {  }): Promise<GitMergeCycleReport> => {
  const repoRoot = options.repoRoot ?? REPOSITORY;
  const targetBranch = options.targetBranch ?? "main";
  const dryRun = options.dryRun === true;
  const initialTargetSha = resolveGitSha(repoRoot, targetBranch);
  let currentTargetSha = initialTargetSha;
  const useDb = options.useDb !== false;
  const dbHandle = useDb ? (await openSharedQueueSession(repoRoot, options.storePath)) : undefined;
  try {
    const candidates: MergeQueueCandidate[] = [];
    const explicitBranches = options.branches ?? [];
    if (explicitBranches.length > 0) {
      for (const branch of explicitBranches) {
        const headSha = resolveGitSha(repoRoot, branch);
        candidates.push({ "baseSha": initialTargetSha, branch, "epoch": (options.minEpoch ?? 1), headSha, "id": `branch:${branch}`, "touchedPaths": listBranchTouchedPaths(repoRoot, targetBranch, branch) });
      }
    } else if (dbHandle !== undefined) {
      {
        const rows = (((await Effect.runPromise(dbHandle.session.evalReadOnly(["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", ["quote", "queued"]]])))).value ?? []) as readonly Record<string, unknown>[];
        for (const row of rows) {
          const branch = String((row.branch ?? ""));
          candidates.push({ "baseSha": String((row.base_sha ?? initialTargetSha)), branch, "epoch": Number((row.epoch ?? 1)), "headSha": String((row.head_sha ?? "")), "id": String((row.id ?? branch)), "touchedPaths": listBranchTouchedPaths(repoRoot, targetBranch, branch) });
        }
      }
    }
    const validatedShas = new Map<string, { readonly expectedBase: string; readonly mergedSha: string }>();
    const slotDir = options.slotDir ?? resolveComputeSlotDir(((reachMapStatus(repoRoot)).shared)?.path, repoRoot);
    const cycle = await runSpeculativeMergeCycle(candidates, (async (batch: readonly MergeQueueCandidate[]) => {
  const wtDir = mkdtempSync(join(tmpdir(), "lion-mq-wt-"));
  const baseSha = currentTargetSha;
  try {
    const res = await validateBatchInWorktree(repoRoot, wtDir, baseSha, batch, options, validatedShas);
    cleanupDetachedWorktree(repoRoot, wtDir);
    return res;
  } catch (err) {
    {
      cleanupDetachedWorktree(repoRoot, wtDir);
      return { "error": String(err), "ok": false };
    }
  }
}), (dbHandle === undefined ? { "currentWindow": clampMergeWindow((options.window ?? 4)), "maxWindow": clampMergeWindow((options.maxWindow ?? 8)), "minEpoch": (options.minEpoch ?? 1), "onBatchMerged": (async (batch: readonly MergeQueueCandidate[]) => {
  if (dryRun) {
    return;
  }
  const entry = validatedShas.get(batchKey(batch));
  if (entry !== undefined) {
    {
      advanceTargetRefCas(repoRoot, targetBranch, entry.mergedSha, entry.expectedBase);
      currentTargetSha = entry.mergedSha;
    }
  }
}), slotDir } : { "currentWindow": clampMergeWindow((options.window ?? 4)), "maxWindow": clampMergeWindow((options.maxWindow ?? 8)), "minEpoch": (options.minEpoch ?? 1), "onBatchMerged": (async (batch: readonly MergeQueueCandidate[]) => {
  if (dryRun) {
    return;
  }
  const entry = validatedShas.get(batchKey(batch));
  if (entry !== undefined) {
    {
      advanceTargetRefCas(repoRoot, targetBranch, entry.mergedSha, entry.expectedBase);
      currentTargetSha = entry.mergedSha;
    }
  }
}), "session": dbHandle.session, slotDir }));
    if (dbHandle !== undefined) {
      dbHandle.close();
    }
    return { cycle, dryRun, "finalTargetSha": currentTargetSha, initialTargetSha, targetBranch };
  } catch (err) {
    {
      if (dbHandle !== undefined) {
        dbHandle.close();
      }
      throw err;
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
  const report = await runGitSpeculativeMergeCycle({ "branches": args.branches, "dryRun": args.dryRun, "maxWindow": args.maxWindow, "minEpoch": args.minEpoch, "noDefaultValidate": args.noDefaultValidate, "regenCmd": args.regenCmd, repoRoot, "storePath": args.storePath, "targetBranch": args.targetBranch, "validateCmd": args.validateCmd, "window": args.window });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`Merge queue (${report.targetBranch}, dryRun=${report.dryRun}): merged=${report.cycle.merged.length} rejected=${report.cycle.rejected.length} deferred=${report.cycle.deferred.length} bisections=${report.cycle.bisectionSteps} nextWindow=${report.cycle.nextWindow}\n`);
  }
  return report;
};
