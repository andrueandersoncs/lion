/**
 * Automatic speculative merge-queue landing and fail-closed post-merge branch cleanup for 12/12-verified research/auto/* branches.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { gitExec, runGitSpeculativeMergeCycle } from "./merge-queue-cli.ts";
import { pruneMergedResearchBranches } from "./merge-queue-recovery.ts";
import {
  type SharedQueueSessionHandle,
  withSharedQueueRetry,
} from "./queue-cli.ts";
import { canAutoLandResearchBranch } from "./research-runner-kernel.ts";
import { enqueueMergeItem } from "./work-queue.ts";

export interface ResearchAutoLandOptions {
  readonly allowAutoMergeToMain: boolean;
  readonly autoLand?: boolean | undefined;
  readonly baseSha: string;
  readonly branchName: string;
  readonly commitSha: string;
  readonly landResearchBranch?: ResearchLandHook | undefined;
  readonly mergeValidateCmd?: string | undefined;
  readonly noDefaultMergeValidate?: boolean | undefined;
  readonly ok: boolean;
  readonly onQueued?: (() => void) | undefined;
  readonly repoRoot: string;
  readonly runId: string;
  readonly storePath?: string | undefined;
  readonly targetBranch: string;
}

export interface ResearchAutoLandResult {
  readonly branchDeleted: boolean;
  readonly merged: boolean;
  readonly mergedSha: string | undefined;
  readonly mergeQueued: boolean;
}

export interface ResearchBranchDetail {
  readonly ahead: number;
  readonly branch: string;
  readonly status: "merged" | "pending" | "queued-merge";
}

export type ResearchLandHook = (ctx: {
  readonly branchName: string;
  readonly repoRoot: string;
  readonly storePath: string | undefined;
  readonly targetBranch: string;
}) => Promise<{
  readonly branchDeleted?: boolean | undefined;
  readonly merged: boolean;
  readonly mergedSha?: string | undefined;
  readonly skippedBusy?: boolean | undefined;
}>;

/** Computes commits ahead of main and lifecycle status (merged, queued-merge, or pending) for one local research/auto/* branch. */
export const inspectResearchBranchDetail = (
  repoRoot: string,
  branch: string,
  isQueued: boolean
): ResearchBranchDetail => {
  const cntRes = gitExec(repoRoot, ["rev-list", "--count", `main..${branch}`]);
  const parsed = cntRes.ok ? Number.parseInt(cntRes.stdout.trim(), 10) : 0;
  const ahead = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  const status = (
    ahead === 0 ? "merged" : isQueued ? "queued-merge" : "pending"
  ) as "merged" | "pending" | "queued-merge";
  return { ahead, branch, status };
};

/** Resolves the landing target branch for a research worktree (explicit override, main when refs/heads/main exists, else current branch). */
export const resolveResearchTargetBranch = (
  repoRoot: string,
  explicitTarget: string | undefined
): string => {
  if (explicitTarget !== undefined) {
    return explicitTarget;
  }
  if (
    gitExec(repoRoot, ["rev-parse", "--verify", "--quiet", "refs/heads/main"])
      .ok
  ) {
    return "main";
  }
  const headRes = gitExec(repoRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const headName = headRes.ok ? headRes.stdout.trim() : "";
  return headName !== "HEAD" && headName.length > 0 ? headName : "main";
};

/** Enqueues a 12/12-verified research/auto/* branch into the speculative merge queue, runs runGitSpeculativeMergeCycle onto targetBranch, and prunes the temporary local branch upon verified merge. */
export const autoLandVerifiedResearchBranch = async (
  options: ResearchAutoLandOptions
): Promise<ResearchAutoLandResult> => {
  let mergeQueued = false;
  let merged = false;
  let mergedSha: string | undefined;
  let branchDeleted = false;
  if (
    !(
      options.ok &&
      options.autoLand !== false &&
      options.commitSha.length > 0 &&
      canAutoLandResearchBranch(
        options.allowAutoMergeToMain,
        options.ok,
        options.branchName
      )
    )
  ) {
    return {
      branchDeleted: false,
      merged: false,
      mergedSha: undefined,
      mergeQueued: false,
    };
  }
  try {
    const mqId = `mq-res-${options.runId}`;
    await withSharedQueueRetry(
      options.repoRoot,
      options.storePath,
      async (h: SharedQueueSessionHandle) =>
        await enqueueMergeItem(h.session, {
          baseSha: options.baseSha,
          branch: options.branchName,
          epoch: 1,
          headSha: options.commitSha,
          id: mqId,
          status: "queued",
        })
    );
    mergeQueued = true;
    if (options.onQueued !== undefined) {
      options.onQueued();
    }
    process.stderr.write(
      `[research] 12/12 gates passed — auto-enqueued ${options.branchName} into speculative merge queue (${mqId}); landing onto ${options.targetBranch}...\n`
    );
    if (options.landResearchBranch === undefined) {
      const skipDefaultVal =
        options.noDefaultMergeValidate === undefined
          ? !existsSync(join(options.repoRoot, "specs"))
          : options.noDefaultMergeValidate;
      const cycleRep = await runGitSpeculativeMergeCycle({
        autoResolveConflicts: true,
        branches: [options.branchName],
        drainAll: true,
        noDefaultValidate: skipDefaultVal,
        repoRoot: options.repoRoot,
        storePath: options.storePath,
        targetBranch: options.targetBranch,
        useDb: true,
        validateCmd: options.mergeValidateCmd,
      });
      if (
        cycleRep.skippedBusy !== true &&
        cycleRep.cycle.merged.some(
          (m: (typeof cycleRep.cycle.merged)[number]) =>
            m.branch === options.branchName
        )
      ) {
        merged = true;
        mergedSha = cycleRep.finalTargetSha;
        const prunedNow = pruneMergedResearchBranches(
          options.repoRoot,
          options.targetBranch
        );
        const stillExists = gitExec(options.repoRoot, [
          "rev-parse",
          "--verify",
          "--quiet",
          `refs/heads/${options.branchName}`,
        ]).ok;
        branchDeleted = !stillExists || prunedNow.includes(options.branchName);
        process.stderr.write(
          `[research] auto-merged ${options.branchName} onto ${options.targetBranch} at ${(mergedSha ?? "").slice(0, 8)} (branchDeleted=${branchDeleted})\n`
        );
      } else if (cycleRep.skippedBusy === true) {
        process.stderr.write(
          `[research] merge-queue lock busy; ${options.branchName} stays queued for automatic drain onto ${options.targetBranch}\n`
        );
      } else {
        process.stderr.write(
          `[research] auto-merge deferred for ${options.branchName} (remains queued in merge-queue for inspection/retry)\n`
        );
      }
    } else {
      const customLand = await options.landResearchBranch({
        branchName: options.branchName,
        repoRoot: options.repoRoot,
        storePath: options.storePath,
        targetBranch: options.targetBranch,
      });
      merged = customLand.merged === true;
      mergedSha = customLand.mergedSha;
      branchDeleted = customLand.branchDeleted === true;
    }
  } catch (mqErr) {
    process.stderr.write(
      `[research] merge-queue auto-land warning: ${String(mqErr)}\n`
    );
  }
  return { branchDeleted, merged, mergedSha, mergeQueued };
};
