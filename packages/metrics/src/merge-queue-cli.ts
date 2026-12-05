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
import { classifyConflicts, generatedPathsOf, resolveFrictionConflictsInRepo } from "./regen.ts";
import { REPOSITORY } from "./sources.ts";
import { enqueueWorkTask, queryRows } from "./work-queue.ts";
import { canEnqueueReconcile } from "./worker-procedure-kernel.ts";
import { clampWorkerConcurrency as clampMergeWindow } from "./agent-runner.ts";

export { clampWorkerConcurrency as clampMergeWindow } from "./agent-runner.ts";

export interface GitMergeCycleOptions {
  readonly autoEnqueueReconcile?: boolean | undefined;
  readonly branches?: readonly string[] | undefined;
  readonly dryRun?: boolean | undefined;
  readonly maxSlots?: number | undefined;
  readonly maxWindow?: number | undefined;
  readonly minEpoch?: number | undefined;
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
  readonly enqueuedReconciles?: readonly string[] | undefined;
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
  readonly regenCmd?: string | undefined;
  readonly repoRoot?: string | undefined;
  readonly statusOnly: boolean;
  readonly storePath?: string | undefined;
  readonly targetBranch: string;
  readonly unknownFlags: readonly string[];
  readonly validateCmd?: string | undefined;
  readonly window: number;
}

const MERGE_QUEUE_USAGE: string = "Usage: bun run merge-queue [options]\n\nOptions:\n  --branches <b1,b2,...>  Explicit branch list (default: queued work/merge_item rows from Project DB)\n  --target <branch>       Target branch to advance atomically (default: main)\n  --window <n>            Initial AIMD batch window (1..16, default: 4)\n  --max-window <n>        Maximum AIMD batch window (1..16, default: 8)\n  --min-epoch <n>         Minimum accepted fencing epoch (default: 1)\n  --validate-cmd <cmd>    Shell command executed in detached worktree to validate each batch\n  --regen-cmd <cmd>       Optional single-batch regen command run once on passing batch\n  --store <path>          Override shared SQLite WAL path\n  --status                Show queued/testing/merged/rejected work/merge_item rows\n  --dry-run               Validate speculative batch merge without advancing target branch\n  --json                  Emit structured JSON output\n  --help                  Show this help message\n";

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
  return ((res.stdout.split("\n")).map(((line) => line.trim()))).filter(((line) => line.length > 0));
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

/** Normalizes a rejected worker or reconcile branch name into a canonical slug so repeated reconciliation attempts share the same bounded attempt counter. */
export const buildReconcileSlug = (branch: string): string => {
  const step1 = branch.startsWith("worker/") ? branch.slice(7) : branch;
  const step2 = step1.replace(/-e\d+$/, "");
  const step3 = (step2.replace(/^reconcile-/, "")).replace(/-r\d+$/, "");
  const clean = (((step3.toLowerCase()).replace(/[^a-z0-9-]+/g, "-")).replace(/^-+|-+$/g, "")).slice(0, 56);
  return clean.length > 0 ? clean : "branch";
};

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

const validateBatchInWorktree = async (repoRoot: string, wtDir: string, baseSha: string, batch: readonly MergeQueueCandidate[], options: GitMergeCycleOptions, validatedShas: Map<string, { readonly expectedBase: string; readonly mergedSha: string }>): Promise<MergeBatchValidationResult> => {
  const addRes = gitExec(repoRoot, ["worktree", "add", "--detach", wtDir, baseSha]);
  if (!(addRes.ok)) {
    return { "error": `worktree-add-failed:${addRes.stderr}`, "ok": false };
  }
  let depsInstalled: boolean = false;
  for (const item of batch) {
    const mRes = gitExec(wtDir, ["merge", "--no-ff", "--no-edit", item.branch]);
    if (!(mRes.ok)) {
      {
        const uRes = gitExec(wtDir, ["diff", "--name-only", "--diff-filter=U"]);
        const conflicted = uRes.ok && (uRes.stdout.length > 0) ? ((uRes.stdout.split("\n")).map(((l: string) => l.trim()))).filter(((l: string) => l.length > 0)) : [];
        if (conflicted.length === 0) {
          {
            gitExec(wtDir, ["merge", "--abort"]);
            return { "error": `git-merge-conflict:${item.branch}`, "ok": false };
          }
        }
        const semRes = resolveFrictionConflictsInRepo(wtDir, conflicted);
        const genTargets = generatedPathsOf(wtDir);
        const classified = classifyConflicts(semRes.remaining, genTargets);
        if (classified.handwritten.length > 0) {
          {
            gitExec(wtDir, ["merge", "--abort"]);
            return { "error": `git-merge-conflict:${item.branch}:${(classified.handwritten.slice(0, 6)).join(",")}`, "ok": false };
          }
        }
        if (classified.generated.length > 0) {
          {
            for (const gFile of classified.generated) {
              {
                const coTheirs = gitExec(wtDir, ["checkout", "--theirs", "--", gFile]);
                if (!(coTheirs.ok)) {
                  gitExec(wtDir, ["checkout", "--ours", "--", gFile]);
                }
                gitExec(wtDir, ["add", "--", gFile]);
              }
            }
            const autoRegenCmd = options.regenCmd !== undefined ? options.regenCmd : (existsSync(join(wtDir, "specs")) && existsSync(join(wtDir, "package.json")) ? "bun run extract --changed && bun run build && bun run docs && bun run history write" : undefined);
            if (autoRegenCmd !== undefined) {
              {
                if (!(depsInstalled)) {
                  {
                    ensureWorktreeDepsInstalled(wtDir);
                    depsInstalled = true;
                  }
                }
                const arRes = runShellInDir(wtDir, autoRegenCmd);
                if (!(arRes.ok)) {
                  {
                    gitExec(wtDir, ["merge", "--abort"]);
                    return { "error": `generated-regen-failed:${item.branch}:${arRes.output.slice(0, 180)}`, "ok": false };
                  }
                }
              }
            }
          }
        }
        gitExec(wtDir, ["add", "-A"]);
        const cmRes = gitExec(wtDir, ["commit", "--no-verify", "--no-edit"]);
        if (!(cmRes.ok)) {
          {
            gitExec(wtDir, ["merge", "--abort"]);
            return { "error": `git-merge-commit-failed:${item.branch}:${cmRes.stderr.slice(0, 160)}`, "ok": false };
          }
        }
      }
    }
  }
  if (!(depsInstalled) && ((options.validateCmd !== undefined) || (options.regenCmd !== undefined)) && existsSync(join(wtDir, "bun.lock"))) {
    {
      ensureWorktreeDepsInstalled(wtDir);
      depsInstalled = true;
    }
  }
  if (options.validateWorktree !== undefined) {
    {
      const vRes = await options.validateWorktree(wtDir, batch);
      if (!(vRes.ok)) {
        return vRes;
      }
    }
  } else if (options.validateCmd !== undefined) {
    {
      const shRes = runShellInDir(wtDir, options.validateCmd);
      if (!(shRes.ok)) {
        return { "error": `validate-failed:${shRes.output.slice(0, 200)}`, "ok": false };
      }
    }
  }
  if (options.regenCmd !== undefined) {
    {
      const rRes = runShellInDir(wtDir, options.regenCmd);
      if (!(rRes.ok)) {
        return { "error": `regen-failed:${rRes.output.slice(0, 200)}`, "ok": false };
      }
      const dirty = gitExec(wtDir, ["status", "--porcelain"]);
      if (dirty.stdout.length > 0) {
        {
          gitExec(wtDir, ["add", "-A"]);
          gitExec(wtDir, ["commit", "-m", "chore: single-batch merge-queue regen"]);
        }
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
    const autoEnqueueReconcile = (options.autoEnqueueReconcile !== false) && !(dryRun) && (dbHandle !== undefined);
    const enqueuedReconciles = [] as string[];
    if (autoEnqueueReconcile && (dbHandle !== undefined) && (cycle.rejected.length > 0)) {
      {
        const existingTaskRows = await queryRows(dbHandle.session, ["query", ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"]]);
        const activeRecPrefixes = new Set<string>();
        for (const rej of cycle.rejected) {
          {
            if (rej.reason.startsWith("stale-epoch")) {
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
                await enqueueWorkTask(dbHandle.session, { "createdAtMs": Date.now(), "id": recId, "magnitude": "M", "title": `Reconcile and land branch ${rej.item.branch} onto ${targetBranch} (rejection: ${rej.reason.slice(0, 120)}) — merge ${rej.item.branch} into this worktree (forked from latest ${targetBranch}), resolve handwritten conflicts preserving both sides, regenerate derived outputs, verify, and leave changes ready for automatic merge-queue landing.` });
                activeRecPrefixes.add(prefix);
                enqueuedReconciles.push(recId);
              }
            }
          }
        }
      }
    }
    if (dbHandle !== undefined) {
      dbHandle.close();
    }
    return { cycle, dryRun, enqueuedReconciles, "finalTargetSha": currentTargetSha, initialTargetSha, targetBranch };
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
  const report = await runGitSpeculativeMergeCycle({ "branches": args.branches, "dryRun": args.dryRun, "maxWindow": args.maxWindow, "minEpoch": args.minEpoch, "regenCmd": args.regenCmd, repoRoot, "storePath": args.storePath, "targetBranch": args.targetBranch, "validateCmd": args.validateCmd, "window": args.window });
  if (args.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`Merge queue (${report.targetBranch}, dryRun=${report.dryRun}): merged=${report.cycle.merged.length} rejected=${report.cycle.rejected.length} deferred=${report.cycle.deferred.length} bisections=${report.cycle.bisectionSteps} nextWindow=${report.cycle.nextWindow}\n`);
  }
  return report;
};
