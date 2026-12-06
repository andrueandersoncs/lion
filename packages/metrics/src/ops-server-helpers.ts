// Generated from specs/metrics/ops-server-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Leaf helpers extracted from ops-server for branch-isolated safety actions (prune-branch, prune-closed-merge-items, queue-branch, enqueue-research-merge, discard-research-branch).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import { gitExec, resolveGitSha } from "./merge-queue-cli.ts";
import { classifyRejectedMergeItem } from "./ops-kernel.ts";
import { type SharedQueueSessionHandle, withSharedQueueRetry } from "./queue-cli.ts";
import { assertBranchIsolatedSafety } from "./research-runner-kernel.ts";
import { enqueueMergeItem, queryRows } from "./work-queue.ts";

/** Executes branch-isolated safety actions (prune-branch, queue-branch, enqueue-research-merge, discard-research-branch) and returns the confirmation toast message, or undefined for other action types. */
export const runOpsBranchAction = async (repoRoot: string, storePath: string | undefined, type: string, action: Record<string, unknown>): Promise<string | undefined> => {
  if (type === "prune-branch") {
    {
      const br = (String((action["branch"] ?? ""))).trim();
      if (!(br.startsWith("worker/"))) {
        throw new Error("Only worker/* branches may be pruned from Mission Control.");
      }
      const delRes = gitExec(repoRoot, ["branch", "-D", br]);
      if (!(delRes.ok)) {
        throw new Error(`Failed to prune branch ${br}: ${delRes.stderr}`);
      }
      return `Pruned orphaned branch ${br}`;
    }
  }
  if (type === "queue-branch") {
    {
      const br = (String((action["branch"] ?? ""))).trim();
      if (!(br.startsWith("worker/"))) {
        throw new Error("Only worker/* branches may be queued for merge from Mission Control.");
      }
      const baseSha = resolveGitSha(repoRoot, "main");
      const headSha = resolveGitSha(repoRoot, br);
      if (headSha === baseSha) {
        throw new Error(`Branch ${br} has 0 commits ahead of main.`);
      }
      const miId = `mq-manual-${br.slice(7)}`;
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, "branch": br, "epoch": 1, headSha, "id": miId, "status": "queued" })));
      return `Queued ${br} into speculative merge queue`;
    }
  }
  if (type === "enqueue-research-merge") {
    {
      const br = (String((action["branchName"] ?? ""))).trim();
      if (!(assertBranchIsolatedSafety(br, true))) {
        throw new Error(`Refused non-research branch for merge enqueue: ${br}`);
      }
      const baseSha = resolveGitSha(repoRoot, "HEAD");
      const headSha = resolveGitSha(repoRoot, br);
      const mqId = `mq-res-${br.slice(14)}`;
      await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => await enqueueMergeItem(h.session, { baseSha, "branch": br, "epoch": 1, headSha, "id": mqId, "status": "queued" })));
      return `Enqueued verified research branch ${br} into speculative merge queue for automatic landing`;
    }
  }
  if (type === "discard-research-branch") {
    {
      const br = (String((action["branchName"] ?? ""))).trim();
      if (!(assertBranchIsolatedSafety(br, false))) {
        throw new Error(`Refused to discard non-research branch: ${br}`);
      }
      const delRes = gitExec(repoRoot, ["branch", "-D", br]);
      if (!(delRes.ok)) {
        throw new Error(`Failed to delete branch ${br}: ${delRes.stderr}`);
      }
      return `Discarded staged research branch ${br}`;
    }
  }
  if (type === "prune-closed-merge-items") {
    {
      const prunedCount = await withSharedQueueRetry(repoRoot, storePath, (async (h: SharedQueueSessionHandle) => {
  const baseRev = h.session.revision;
  const rows = await queryRows(h.session, ["query", ["work/merge_item", "?id", "?branch", "?base_sha", "?head_sha", "?epoch", "?status"]]);
  const mergedSet = new Set<string>();
  for (const r of rows) {
    if (String((r["status"] ?? "")) === "merged") {
      mergedSet.add(String((r["branch"] ?? "")));
    }
  }
  const retracts = [] as unknown[];
  for (const r of rows) {
    {
      const st = String((r["status"] ?? ""));
      if (st !== "rejected") {
        continue;
      }
      const br = String((r["branch"] ?? ""));
      const isManaged = br.startsWith("worker/") || br.startsWith("research/auto/");
      const bExists = (br.length > 0) && (gitExec(repoRoot, ["rev-parse", "--verify", `refs/heads/${br}`])).ok;
      let cAhead: number = 0;
      if (bExists) {
        {
          const cnt = gitExec(repoRoot, ["rev-list", "--count", `main..${br}`]);
          const parsed = cnt.ok ? Number.parseInt(cnt.stdout.trim(), 10) : 0;
          cAhead = Number.isFinite(parsed) && (parsed > 0) ? parsed : 0;
        }
      }
      const disp = classifyRejectedMergeItem(st, isManaged, bExists, cAhead, mergedSet.has(br));
      if ((disp === "closed_gone") || (disp === "already_landed") || (disp === "superseded_merged")) {
        retracts.push(["retract", ["work/merge_item", ["quote", String((r["id"] ?? ""))], ["quote", br], ["quote", String((r["base_sha"] ?? ""))], ["quote", String((r["head_sha"] ?? ""))], Number((r["epoch"] ?? 1)), ["quote", st]]]);
      }
    }
  }
  if (retracts.length > 0) {
    await Effect.runPromise(h.session.commit(["begin", ...(retracts)], { "expectedRevision": baseRev }));
  }
  return retracts.length;
}));
      return prunedCount === 0 ? "No closed or already-landed rejected merge items to prune." : `Pruned ${prunedCount} closed/already-landed rejected merge item(s)`;
    }
  }
  return undefined;
};
