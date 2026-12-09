import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { reconcileStuckMergeStates } from "../merge-queue.ts";
import {
  resolveGitSha,
  runGitSpeculativeMergeCycle,
} from "../merge-queue-cli.ts";
import {
  normalizeBranchSlug,
  reconcileMergedBranchesInDb,
  recoverStaleMergeQueueItems,
} from "../merge-queue-recovery.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  canonicalWorkTaskSlug,
  claimWorkTask,
  enqueueMergeItem,
  enqueueWorkTask,
  extractTaskIdFromMergeItem,
  isReconcileOrAutoMergeItem,
  markWorkTaskMerging,
  queryClaimableWork,
  queryRows,
  settleMergeItemAndTaskAtomic,
} from "../work-queue.ts";
import { shouldCloseParentTaskOnMerge } from "../work-queue-kernel.ts";

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

const initRepo = (dir: string): string => {
  git(dir, ["init", "-b", "main"]);
  git(dir, ["config", "user.email", "qa@lionlang.dev"]);
  git(dir, ["config", "user.name", "Lion QA"]);
  writeFileSync(join(dir, "base.txt"), "base\n", "utf8");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-m", "chore: init"]);
  return git(dir, ["rev-parse", "HEAD"]);
};

const createBranchCommit = (
  dir: string,
  branch: string,
  fileName: string,
  content: string
): string => {
  git(dir, ["checkout", "-b", branch, "main"]);
  writeFileSync(join(dir, fileName), content, "utf8");
  git(dir, ["add", fileName]);
  git(dir, ["commit", "-m", `feat: ${branch}`]);
  const sha = git(dir, ["rev-parse", "HEAD"]);
  git(dir, ["checkout", "main"]);
  return sha;
};

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{4,7}$/))
);

const queryTaskStatusMap = async (
  repoRoot: string,
  storePath: string
): Promise<Map<string, string>> => {
  const ro = await openSharedQueueSession(repoRoot, storePath, {
    readOnly: true,
  });
  try {
    const rows = await queryRows(ro.session, [
      "query",
      ["work/task", "?id", "?_t", "?_m", "?status", "?_ts"],
    ]);
    return new Map(
      rows.map((r) => [String(r.id ?? ""), String(r.status ?? "")])
    );
  } finally {
    ro.close();
  }
};

describe("automatic parent work/task closure on reconcile-* and mq-auto-* merge landing", () => {
  it.prop(
    "shouldCloseParentTaskOnMerge matches exhaustive fail-closed guard and canonicalWorkTaskSlug / isReconcileOrAutoMergeItem / extractTaskIdFromMergeItem agree across reconcile-*, mq-auto-*, and 56-char hyphen-boundary IDs",
    {
      epoch: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 25, minimum: 1 }))
      ),
      failedQa: Arbitrary.schema(Schema.Boolean),
      isAwaitingQa: Arbitrary.schema(Schema.Boolean),
      isDone: Arbitrary.schema(Schema.Boolean),
      isMatch: Arbitrary.schema(Schema.Boolean),
      isRecAuto: Arbitrary.schema(Schema.Boolean),
      round: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 9, minimum: 1 }))
      ),
      slug: slugArb,
    },
    ({
      epoch,
      failedQa,
      isAwaitingQa,
      isDone,
      isMatch,
      isRecAuto,
      round,
      slug,
    }) => {
      const expected =
        isRecAuto && isMatch && !isDone && !isAwaitingQa && !failedQa;
      expect(
        shouldCloseParentTaskOnMerge(
          isRecAuto,
          isMatch,
          isDone,
          isAwaitingQa,
          failedQa
        )
      ).toBe(expected);

      // 56-char boundary with hyphen at index 55 must canonicalize identically for parent and reconcile branch
      const longParent = `followup-very-long-prefix-for-slug-boundary-testing-abc-${slug}-tail`;
      const longSlug = canonicalWorkTaskSlug(longParent);
      expect(longSlug.endsWith("-")).toBe(false);
      expect(longSlug.length).toBeLessThanOrEqual(56);
      expect(canonicalWorkTaskSlug(longSlug)).toBe(longSlug);
      expect(normalizeBranchSlug(longParent)).toBe(longSlug);
      expect(
        canonicalWorkTaskSlug(
          `worker/reconcile-${longSlug}-r${round}-e${epoch}`
        )
      ).toBe(longSlug);
      expect(
        canonicalWorkTaskSlug(
          `worker/reconcile-${longSlug}--r${round}-e${epoch}`
        )
      ).toBe(longSlug);

      // mq-auto-* branches and merge item IDs canonicalize to the same parent slug
      const baseTask = `task-${slug}`;
      expect(canonicalWorkTaskSlug(`mq-auto-${baseTask}-e${epoch}`)).toBe(
        baseTask
      );
      expect(
        canonicalWorkTaskSlug(`worker/mq-auto-${baseTask}-e${epoch}`)
      ).toBe(baseTask);
      expect(
        canonicalWorkTaskSlug(`branch:mq-auto-${baseTask}-e${epoch}`)
      ).toBe(baseTask);
      expect(
        extractTaskIdFromMergeItem("", `mq-auto-${baseTask}-e${epoch}`)
      ).toBe(baseTask);
      expect(
        extractTaskIdFromMergeItem("", `worker/mq-auto-${baseTask}-e${epoch}`)
      ).toBe(baseTask);
      expect(
        extractTaskIdFromMergeItem("", `reconcile-${baseTask}-r${round}`)
      ).toBe(`reconcile-${baseTask}-r${round}`);

      // Positive & negative checks for isReconcileOrAutoMergeItem (no false positives on mid-string "reconcile-")
      expect(
        isReconcileOrAutoMergeItem(
          `mq-reconcile-${baseTask}-r${round}-e${epoch}`,
          `worker/reconcile-${baseTask}-r${round}-e${epoch}`
        )
      ).toBe(true);
      expect(
        isReconcileOrAutoMergeItem(
          `mq-auto-${baseTask}-e${epoch}`,
          `worker/${baseTask}-e${epoch}`
        )
      ).toBe(true);
      expect(
        isReconcileOrAutoMergeItem(
          `branch:mq-auto-${baseTask}-e${epoch}`,
          `mq-auto-${baseTask}-e${epoch}`
        )
      ).toBe(true);
      expect(
        isReconcileOrAutoMergeItem(
          `mq-fix-reconcile-${slug}-e${epoch}`,
          `worker/fix-reconcile-${slug}-e${epoch}`
        )
      ).toBe(false);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "settleMergeItemAndTaskAtomic atomically closes open/claimed/merging original work/task rows when reconcile-* or mq-auto-* lands, retracts parent scope locks, preserves awaiting_qa, and removes closed tasks from queryClaimableWork",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-close-parent-atomic-"));
        const storePath = join(tmpDir, "queue.sqlite");
        const longParentId = `followup-close-long-parent-task-with-boundary-hyphen-id-${slug}-extra`;
        const longSlug = canonicalWorkTaskSlug(longParentId);
        const recTaskId = `reconcile-${longSlug}-r1`;
        const dotParentId = `feat.${slug}.item`;
        const dotSlug = canonicalWorkTaskSlug(dotParentId);
        const qaParentId = `qa-hold-${slug}`;
        try {
          const h = await openSharedQueueSession(tmpDir, storePath);
          try {
            // 1. Long (>56 char) original task in claimed status with active scope lock + reconcile task with provenance
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_001,
              id: longParentId,
              magnitude: "S",
              title: "Original long parent task",
            });
            await claimWorkTask(h.session, {
              agentId: "worker-orig",
              nowMs: 1_700_000_000_010,
              scopeLocks: [
                {
                  mode: "write",
                  pathPrefix: "specs/metrics/work-queue.lion.json",
                },
              ],
              taskId: longParentId,
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_020,
              id: recTaskId,
              magnitude: "M",
              provenance: {
                enqueuedBy: "merge-queue-conductor",
                goalId: "aligned-autonomy-100",
                originKind: "reconcile",
                originRef: `worker/${longParentId}-e1`,
                rationale: `Reconcile ${longParentId}`,
              },
              title: `Reconcile worker/${longParentId}-e1`,
            });

            // 2. Sanitized-ID original task closed by an mq-auto-* branch landing
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_030,
              id: dotParentId,
              magnitude: "S",
              title: "Original task with dots in ID",
            });

            // 3. Parent task already in awaiting_qa must NOT be clobbered to done
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_040,
              id: qaParentId,
              magnitude: "S",
              title: "Parent task already awaiting QA",
            });
            await Effect.runPromise(
              h.session.commit([
                "fact",
                [
                  "work/task",
                  ["quote", qaParentId],
                  ["quote", "Parent task already awaiting QA"],
                  ["quote", "S"],
                  ["quote", "awaiting_qa"],
                  1_700_000_000_040,
                ],
              ])
            );

            // Land reconcile task atomically -> MUST mark BOTH recTaskId AND longParentId done and retract parent scope lock
            await settleMergeItemAndTaskAtomic(h.session, {
              agentId: "merge-queue",
              baseSha: "aaa1111",
              branch: `worker/${recTaskId}-e1`,
              epoch: 1,
              headSha: "bbb2222",
              id: `mq-${recTaskId}-e1`,
              outcome: "merged",
            });

            // Land mq-auto-* branch for dotParentId -> MUST mark dotParentId done
            await settleMergeItemAndTaskAtomic(h.session, {
              agentId: "merge-queue",
              baseSha: "aaa1111",
              branch: `mq-auto-${dotSlug}-e2`,
              epoch: 2,
              headSha: "ccc3333",
              id: `branch:mq-auto-${dotSlug}-e2`,
              outcome: "merged",
            });

            // Land reconcile branch for qaParentId -> MUST leave qaParentId in awaiting_qa
            await settleMergeItemAndTaskAtomic(h.session, {
              agentId: "merge-queue",
              baseSha: "aaa1111",
              branch: `worker/reconcile-${qaParentId}-r1-e1`,
              epoch: 1,
              headSha: "ddd4444",
              id: `mq-reconcile-${qaParentId}-r1-e1`,
              outcome: "merged",
            });

            const parentLocks = await queryRows(h.session, [
              "query",
              ["work/scope_lock", ["quote", longParentId], "?_a", "?_p", "?_m"],
            ]);
            expect(parentLocks).toHaveLength(0);

            const claimable = await queryClaimableWork(h.session);
            const claimableIds = new Set(claimable.map((c) => c.taskId));
            expect(claimableIds.has(longParentId)).toBe(false);
            expect(claimableIds.has(recTaskId)).toBe(false);
            expect(claimableIds.has(dotParentId)).toBe(false);
            expect(claimableIds.has(qaParentId)).toBe(false);
          } finally {
            h.close();
          }

          const statuses = await queryTaskStatusMap(tmpDir, storePath);
          expect(statuses.get(longParentId)).toBe("done");
          expect(statuses.get(recTaskId)).toBe("done");
          expect(statuses.get(dotParentId)).toBe("done");
          expect(statuses.get(qaParentId)).toBe("awaiting_qa");
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "live git merge-queue landing, crash recovery, post-merge dedup, and orphan merging reconciliation all mark original work/task done on reconcile-* / mq-auto-* merges while honoring failed human QA",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-close-parent-git-"));
        const storePath = join(tmpDir, "queue.sqlite");
        const slotDir = join(tmpDir, "slots");
        try {
          const baseSha = initRepo(tmpDir);

          // A: original open task landed via worker/reconcile-<taskA>-r1-e1 in a real git merge cycle
          const taskA = `orig-rec-${slug}`;
          const recTaskA = `reconcile-${taskA}-r1`;
          const recBranchA = `worker/${recTaskA}-e1`;
          const recShaA = createBranchCommit(
            tmpDir,
            recBranchA,
            `rec-${slug}.txt`,
            "reconciled\n"
          );

          // B: original claimed task landed via mq-auto-<taskB>-e2 in a real git merge cycle
          const taskB = `orig-auto-${slug}`;
          const branchB = `worker/${taskB}-e2`;
          const shaB = createBranchCommit(
            tmpDir,
            branchB,
            `auto-${slug}.txt`,
            "auto landed\n"
          );

          // C: original open task whose reconcile-* item is already merged (recoverStaleMergeQueueItems path)
          const taskC = `orig-stale-${slug}`;
          const recTaskC = `reconcile-${taskC}-r1`;

          // D: original open task reopened by human failTaskQa at epoch 1 with stale mq-auto-*-e1 merged row -> MUST stay open!
          const taskD = `orig-qafail-${slug}`;

          // E: original task stuck in merging whose reconcile-* item is already merged (reconcileStuckMergeStates path)
          const taskE = `orig-orphan-${slug}`;
          const recTaskE = `reconcile-${taskE}-r1`;

          const h = await openSharedQueueSession(tmpDir, storePath);
          try {
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_001,
              id: taskA,
              magnitude: "S",
              title: "Original task A",
            });
            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_002,
              id: recTaskA,
              magnitude: "M",
              provenance: {
                enqueuedBy: "merge-queue-conductor",
                goalId: "aligned-autonomy-100",
                originKind: "reconcile",
                originRef: `worker/${taskA}-e1`,
                rationale: `Reconcile ${taskA}`,
              },
              title: `Reconcile worker/${taskA}-e1`,
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: recBranchA,
              epoch: 1,
              headSha: recShaA,
              id: `mq-${recTaskA}-e1`,
              status: "queued",
            });

            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_003,
              id: taskB,
              magnitude: "S",
              title: "Original task B",
            });
            await claimWorkTask(h.session, {
              agentId: "worker-b",
              nowMs: 1_700_000_000_010,
              taskId: taskB,
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: branchB,
              epoch: 2,
              headSha: shaB,
              id: `mq-auto-${taskB}-e2`,
              status: "queued",
            });

            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_004,
              id: taskC,
              magnitude: "S",
              title: "Original task C",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/${recTaskC}-e1`,
              epoch: 1,
              headSha: baseSha,
              id: `mq-${recTaskC}-e1`,
              status: "merged",
            });

            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_005,
              id: taskD,
              magnitude: "S",
              title: "Original task D failed QA",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/mq-auto-${taskD}-e1`,
              epoch: 1,
              headSha: baseSha,
              id: `mq-auto-${taskD}-e1`,
              status: "merged",
            });
            await Effect.runPromise(
              h.session.commit([
                "fact",
                [
                  "work/qa_review",
                  ["quote", taskD],
                  1,
                  ["quote", "misaligned"],
                  ["quote", "wrong_intent"],
                  ["quote", "Reopened for QA fix"],
                  1_700_000_000_100,
                ],
              ])
            );

            await enqueueWorkTask(h.session, {
              createdAtMs: 1_700_000_000_006,
              id: taskE,
              magnitude: "S",
              title: "Original task E stuck merging",
            });
            const claimE = await claimWorkTask(h.session, {
              agentId: "worker-e",
              nowMs: 1_700_000_000_010,
              taskId: taskE,
            });
            await markWorkTaskMerging(h.session, {
              agentId: "worker-e",
              epoch: claimE.epoch,
              taskId: taskE,
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/${recTaskE}-e1`,
              epoch: 1,
              headSha: baseSha,
              id: `mq-${recTaskE}-e1`,
              status: "merged",
            });
          } finally {
            h.close();
          }

          // 1. Live speculative merge cycle lands recBranchA and branchB, and runs pre-cycle recovery + post-merge dedup
          const report = await runGitSpeculativeMergeCycle({
            autoPush: false,
            drainAll: true,
            dryRun: false,
            noDefaultValidate: true,
            refreshProbes: false,
            repoRoot: tmpDir,
            slotDir,
            storePath,
            targetBranch: "main",
            useDb: true,
          });
          expect(report.cycle.merged.map((m) => m.branch).sort()).toEqual(
            [branchB, recBranchA].sort()
          );
          expect(resolveGitSha(tmpDir, "main")).not.toBe(baseSha);

          // 2. Direct reconcileMergedBranchesInDb closes taskF for mq-auto-* branch
          const taskF = `orig-dedup-${slug}`;
          const branchF = `worker/mq-auto-${taskF}-e1`;
          const shaF = createBranchCommit(
            tmpDir,
            branchF,
            `dedup-${slug}.txt`,
            "dedup landed\n"
          );
          const hf = await openSharedQueueSession(tmpDir, storePath);
          try {
            await enqueueWorkTask(hf.session, {
              createdAtMs: 1_700_000_000_007,
              id: taskF,
              magnitude: "S",
              title: "Original task F",
            });
            await enqueueMergeItem(hf.session, {
              baseSha,
              branch: branchF,
              epoch: 1,
              headSha: shaF,
              id: `mq-auto-${taskF}-e1`,
              status: "merged",
            });
          } finally {
            hf.close();
          }
          git(tmpDir, ["merge", "--no-edit", branchF]);
          await reconcileMergedBranchesInDb(
            tmpDir,
            storePath,
            [branchF],
            "main"
          );

          // 3. Direct recoverStaleMergeQueueItems & reconcileStuckMergeStates confirm idempotence and QA failure preservation
          await recoverStaleMergeQueueItems(tmpDir, "main", storePath, true);
          const checkH = await openSharedQueueSession(tmpDir, storePath);
          try {
            await reconcileStuckMergeStates(checkH.session, {
              activeMergeRunner: false,
              branchExists: () => false,
              isAncestorOfTarget: () => false,
            });
            const claimable = await queryClaimableWork(checkH.session);
            const claimableIds = new Set(claimable.map((c) => c.taskId));
            expect(claimableIds.has(taskA)).toBe(false);
            expect(claimableIds.has(taskB)).toBe(false);
            expect(claimableIds.has(taskC)).toBe(false);
            expect(claimableIds.has(taskE)).toBe(false);
            expect(claimableIds.has(taskF)).toBe(false);
            expect(claimableIds.has(taskD)).toBe(true);
          } finally {
            checkH.close();
          }

          const statuses = await queryTaskStatusMap(tmpDir, storePath);
          expect(statuses.get(taskA)).toBe("done");
          expect(statuses.get(recTaskA)).toBe("done");
          expect(statuses.get(taskB)).toBe("done");
          expect(statuses.get(taskC)).toBe("done");
          expect(statuses.get(taskD)).toBe("open");
          expect(statuses.get(taskE)).toBe("done");
          expect(statuses.get(taskF)).toBe("done");
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
