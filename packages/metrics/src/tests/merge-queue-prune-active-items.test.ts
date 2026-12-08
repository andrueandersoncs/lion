import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  canPruneWorkerBranch,
  pruneSupersededWorkerBranches,
  reconcileMergedBranchesInDb,
  recoverStaleMergeQueueItems,
} from "../merge-queue-recovery.ts";
import { isActiveMergeItemStatus } from "../ops-kernel.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  completeMergedWorkTask,
  enqueueMergeItem,
  enqueueWorkTask,
} from "../work-queue.ts";

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

const branchExists = (cwd: string, branch: string): boolean => {
  try {
    git(cwd, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    return true;
  } catch {
    return false;
  }
};

const initRepo = (dir: string): string => {
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "qa@lionlang.dev"]);
  git(dir, ["config", "user.name", "Lion QA"]);
  writeFileSync(join(dir, "base.txt"), "base\n", "utf8");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: init"]);
  return git(dir, ["rev-parse", "HEAD"]);
};

const createCommitBranch = (
  dir: string,
  branch: string,
  fileName: string,
  content: string
): string => {
  git(dir, ["checkout", "-b", branch, "main"]);
  writeFileSync(join(dir, fileName), content, "utf8");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", `feat: ${branch}`]);
  const sha = git(dir, ["rev-parse", "HEAD"]);
  git(dir, ["checkout", "main"]);
  return sha;
};

const ACTIVE_STATUSES = ["queued", "testing", "bisected"] as const;
const slugArb = Schema.String.check(Schema.isPattern(/^[a-z]{4,8}$/));
const statusOffsetArb = Schema.Int.check(
  Schema.isBetween({ maximum: 2, minimum: 0 })
);
const mergeStatusArb = Schema.Literals([
  "queued",
  "testing",
  "bisected",
  "merged",
  "rejected",
  "cancelled",
]);

describe("pruneSupersededWorkerBranches active merge-item protection", () => {
  it.prop(
    "canPruneWorkerBranch never allows pruning when hasActiveMergeItem is true across all boolean combinations and matches isActiveMergeItemStatus",
    {
      hasActiveMergeItem: Schema.Boolean,
      hasActiveWorktree: Schema.Boolean,
      isMergedIntoTarget: Schema.Boolean,
      isSupersededEpoch: Schema.Boolean,
      isTaskDone: Schema.Boolean,
      isWorkerBranch: Schema.Boolean,
      status: mergeStatusArb,
    },
    ({
      hasActiveMergeItem,
      hasActiveWorktree,
      isMergedIntoTarget,
      isSupersededEpoch,
      isTaskDone,
      isWorkerBranch,
      status,
    }) => {
      const allowed = canPruneWorkerBranch(
        isWorkerBranch,
        hasActiveWorktree,
        hasActiveMergeItem,
        isMergedIntoTarget,
        isTaskDone,
        isSupersededEpoch
      );
      const expected =
        isWorkerBranch &&
        !hasActiveWorktree &&
        !hasActiveMergeItem &&
        (isMergedIntoTarget || isTaskDone || isSupersededEpoch);

      expect(allowed).toBe(expected);
      if (hasActiveMergeItem || hasActiveWorktree || !isWorkerBranch) {
        expect(allowed).toBe(false);
      }

      expect(isActiveMergeItemStatus(status)).toBe(
        status === "queued" || status === "testing" || status === "bisected"
      );
    },
    { arbitrary: { runs: 100 } }
  );

  it.effect.prop(
    "recoverStaleMergeQueueItems and pruneSupersededWorkerBranches never delete worker/* branches with active queued/testing/bisected merge items even when earlier epochs or reconcile tasks for the same slug are done",
    {
      slug: slugArb,
      statusOffset: statusOffsetArb,
    },
    ({ slug, statusOffset }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-mq-prune-active-"));
        try {
          const baseSha = initRepo(tmpDir);
          const stDone = ACTIVE_STATUSES[statusOffset % 3] ?? "queued";
          const stRec = ACTIVE_STATUSES[(statusOffset + 1) % 3] ?? "testing";
          const stSup = ACTIVE_STATUSES[(statusOffset + 2) % 3] ?? "bisected";

          // 1. Original task is done; e1 is dead orphan, e2 has an active merge item
          const doneTaskId = `done-${slug}`;
          const doneDeadBranch = `worker/${doneTaskId}-e1`;
          const doneActiveBranch = `worker/${doneTaskId}-e2`;
          createCommitBranch(tmpDir, doneDeadBranch, "done-e1.txt", "e1\n");
          const doneActiveSha = createCommitBranch(
            tmpDir,
            doneActiveBranch,
            "done-e2.txt",
            "e2\n"
          );

          // 2. Reconcile task for the same slug is done; e1 is dead orphan, e2 has an active merge item
          const recBaseSlug = `rec-${slug}`;
          const doneReconcileTaskId = `reconcile-${recBaseSlug}-r1`;
          const recDeadBranch = `worker/${recBaseSlug}-e1`;
          const recActiveBranch = `worker/${recBaseSlug}-e2`;
          createCommitBranch(tmpDir, recDeadBranch, "rec-e1.txt", "rec1\n");
          const recActiveSha = createCommitBranch(
            tmpDir,
            recActiveBranch,
            "rec-e2.txt",
            "rec2\n"
          );

          // 3. Earlier epoch e1 itself has an active merge item while higher epoch e2 also exists
          const supSlug = `sup-${slug}`;
          const supActiveOldBranch = `worker/${supSlug}-e1`;
          const supNewBranch = `worker/${supSlug}-e2`;
          const supActiveOldSha = createCommitBranch(
            tmpDir,
            supActiveOldBranch,
            "sup-e1.txt",
            "sup1\n"
          );
          createCommitBranch(tmpDir, supNewBranch, "sup-e2.txt", "sup2\n");

          const dbPath = join(tmpDir, "queue.sqlite");
          const h = await openSharedQueueSession(REPOSITORY, dbPath);
          try {
            await enqueueWorkTask(h.session, {
              blockedBy: [],
              createdAtMs: 1_700_000_000_000,
              id: doneTaskId,
              magnitude: "S",
              title: "Earlier epoch done task",
            });
            await completeMergedWorkTask(h.session, doneTaskId);

            await enqueueWorkTask(h.session, {
              blockedBy: [],
              createdAtMs: 1_700_000_000_001,
              id: doneReconcileTaskId,
              magnitude: "S",
              title: "Done reconcile task for same slug",
            });
            await completeMergedWorkTask(h.session, doneReconcileTaskId);

            await enqueueMergeItem(h.session, {
              baseSha,
              branch: doneActiveBranch,
              epoch: 2,
              headSha: doneActiveSha,
              id: `mq-done-${slug}`,
              status: stDone,
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: recActiveBranch,
              epoch: 2,
              headSha: recActiveSha,
              id: `mq-rec-${slug}`,
              status: stRec,
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: supActiveOldBranch,
              epoch: 1,
              headSha: supActiveOldSha,
              id: `mq-sup-${slug}`,
              status: stSup,
            });
          } finally {
            h.close();
          }

          const directProtected = new Set<string>([
            doneActiveBranch,
            recActiveBranch,
            supActiveOldBranch,
          ]);
          const recReport = await recoverStaleMergeQueueItems(
            tmpDir,
            "main",
            dbPath,
            true
          );

          // Dead inactive branches for done slugs are still pruned
          expect(recReport.prunedBranches).toContain(doneDeadBranch);
          expect(recReport.prunedBranches).toContain(recDeadBranch);
          expect(branchExists(tmpDir, doneDeadBranch)).toBe(false);
          expect(branchExists(tmpDir, recDeadBranch)).toBe(false);

          // Every branch with an active queued/testing/bisected merge item is preserved
          expect(recReport.prunedBranches).not.toContain(doneActiveBranch);
          expect(recReport.prunedBranches).not.toContain(recActiveBranch);
          expect(recReport.prunedBranches).not.toContain(supActiveOldBranch);
          expect(recReport.prunedBranches).not.toContain(supNewBranch);
          expect(branchExists(tmpDir, doneActiveBranch)).toBe(true);
          expect(branchExists(tmpDir, recActiveBranch)).toBe(true);
          expect(branchExists(tmpDir, supActiveOldBranch)).toBe(true);
          expect(branchExists(tmpDir, supNewBranch)).toBe(true);

          // Direct pruneSupersededWorkerBranches with activeMergeBranches is a zero-prune no-op on protected branches
          const directPruned = pruneSupersededWorkerBranches(
            tmpDir,
            "main",
            new Map([
              [doneTaskId, "done"],
              [doneReconcileTaskId, "done"],
            ]),
            directProtected
          );
          expect(directPruned).toEqual([]);
          expect(branchExists(tmpDir, doneActiveBranch)).toBe(true);
          expect(branchExists(tmpDir, recActiveBranch)).toBe(true);
          expect(branchExists(tmpDir, supActiveOldBranch)).toBe(true);
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "reconcileMergedBranchesInDb preserves sibling worker/* branches that still have active queued, testing, or bisected merge items when an earlier epoch lands",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-mq-reconcile-active-"));
        try {
          const baseSha = initRepo(tmpDir);
          const taskId = `land-${slug}`;
          const mergedBranch = `worker/${taskId}-e1`;
          const queuedSibling = `worker/${taskId}-e2`;
          const testingSibling = `worker/${taskId}-e3`;
          const bisectedSibling = `worker/${taskId}-e4`;

          const mergedSha = createCommitBranch(
            tmpDir,
            mergedBranch,
            "land-e1.txt",
            "landed\n"
          );
          const queuedSha = createCommitBranch(
            tmpDir,
            queuedSibling,
            "land-e2.txt",
            "queued\n"
          );
          const testingSha = createCommitBranch(
            tmpDir,
            testingSibling,
            "land-e3.txt",
            "testing\n"
          );
          const bisectedSha = createCommitBranch(
            tmpDir,
            bisectedSibling,
            "land-e4.txt",
            "bisected\n"
          );

          git(tmpDir, ["merge", "--ff-only", mergedBranch]);

          const dbPath = join(tmpDir, "queue.sqlite");
          const h = await openSharedQueueSession(REPOSITORY, dbPath);
          try {
            await enqueueWorkTask(h.session, {
              blockedBy: [],
              createdAtMs: 1_700_000_000_000,
              id: taskId,
              magnitude: "S",
              title: "Landed task",
            });
            await completeMergedWorkTask(h.session, taskId);
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: mergedBranch,
              epoch: 1,
              headSha: mergedSha,
              id: `mq-land-e1-${slug}`,
              status: "merged",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: queuedSibling,
              epoch: 2,
              headSha: queuedSha,
              id: `mq-land-e2-${slug}`,
              status: "queued",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: testingSibling,
              epoch: 3,
              headSha: testingSha,
              id: `mq-land-e3-${slug}`,
              status: "testing",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: bisectedSibling,
              epoch: 4,
              headSha: bisectedSha,
              id: `mq-land-e4-${slug}`,
              status: "bisected",
            });
          } finally {
            h.close();
          }

          const recRes = await reconcileMergedBranchesInDb(
            tmpDir,
            dbPath,
            [mergedBranch],
            "main"
          );

          expect(recRes.prunedBranches).toContain(mergedBranch);
          expect(recRes.prunedBranches).not.toContain(queuedSibling);
          expect(recRes.prunedBranches).not.toContain(testingSibling);
          expect(recRes.prunedBranches).not.toContain(bisectedSibling);
          expect(branchExists(tmpDir, mergedBranch)).toBe(false);
          expect(branchExists(tmpDir, queuedSibling)).toBe(true);
          expect(branchExists(tmpDir, testingSibling)).toBe(true);
          expect(branchExists(tmpDir, bisectedSibling)).toBe(true);
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 1 } }
  );
});
