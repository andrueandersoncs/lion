import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { isProdProjectDbWriteBlocked } from "../merge-queue-lock-kernel.ts";
import { recoverStaleMergeQueueItems } from "../merge-queue-recovery.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import {
  assertSafeProjectDbWritePath,
  isTestRunnerEnvironment,
  resolveLiveRepoProjectDbPath,
} from "../project-db-collectors.ts";
import {
  compactSharedQueue,
  openSharedQueueSession,
  withSharedQueueRetry,
} from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  enqueueMergeItem,
  pruneOrphanMergeRejections,
  queryRows,
  recordMergeRejection,
} from "../work-queue.ts";
import { recordLiveFleetWaveSnapshot } from "../worker-fleet-live.ts";

const PROD_DB_GUARD_ERR_RE =
  /Refusing writable Project DB access to live repository/u;

const slugArb = Schema.String.check(
  Schema.isPattern(/^[a-z]{3,6}$/),
  Schema.isMinLength(3),
  Schema.isMaxLength(6)
);

const runGit = (cwd: string, args: readonly string[]): string => {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${(res.stderr ?? "").trim()}`
    );
  }
  return (res.stdout ?? "").trim();
};

const initTempGitRepo = (dir: string): string => {
  runGit(dir, ["init", "-b", "main"]);
  runGit(dir, ["config", "user.email", "test@lionlang.dev"]);
  runGit(dir, ["config", "user.name", "Lion Guard Test"]);
  writeFileSync(join(dir, "base.txt"), "base\n", "utf8");
  runGit(dir, ["add", "."]);
  runGit(dir, ["commit", "-m", "init"]);
  return runGit(dir, ["rev-parse", "HEAD"]);
};

describe("Fail-closed test-to-prod DB write guard & orphan merge_rejection pruning", () => {
  it.prop(
    "isProdProjectDbWriteBlocked and assertSafeProjectDbWritePath block writable test access to live lion-project.sqlite while allowing readOnly, isolated stores, non-test runs, and explicit override",
    {
      allowOverride: Schema.Boolean,
      inTestRunner: Schema.Boolean,
      readOnly: Schema.Boolean,
      slug: slugArb,
      targetMatchesProd: Schema.Boolean,
    },
    ({ allowOverride, inTestRunner, readOnly, slug, targetMatchesProd }) => {
      const blocked = isProdProjectDbWriteBlocked(
        inTestRunner,
        readOnly,
        allowOverride,
        targetMatchesProd
      );
      expect(blocked).toBe(
        inTestRunner && !readOnly && !allowOverride && targetMatchesProd
      );

      const prodPath = resolveLiveRepoProjectDbPath();
      const targetPath = targetMatchesProd
        ? prodPath
        : join(tmpdir(), `isolated-${slug}`, "lion-project.sqlite");
      const env: Record<string, string | undefined> = {
        LION_ALLOW_PROD_DB_IN_TESTS: allowOverride ? "1" : undefined,
        NODE_ENV: inTestRunner ? "test" : "production",
        VITEST: inTestRunner ? "true" : undefined,
      };
      expect(isTestRunnerEnvironment(env)).toBe(inTestRunner);

      if (blocked) {
        expect(() =>
          assertSafeProjectDbWritePath(targetPath, readOnly, REPOSITORY, env)
        ).toThrow(PROD_DB_GUARD_ERR_RE);
      } else {
        expect(() =>
          assertSafeProjectDbWritePath(targetPath, readOnly, REPOSITORY, env)
        ).not.toThrow();
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "writable shared-queue and fleet entrypoints fail closed against live REPOSITORY inside Vitest while readOnly inspection stays allowed",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        await expect(openSharedQueueSession(REPOSITORY)).rejects.toThrow(
          PROD_DB_GUARD_ERR_RE
        );
        await expect(
          withSharedQueueRetry(REPOSITORY, undefined, async () => "unreachable")
        ).rejects.toThrow(PROD_DB_GUARD_ERR_RE);
        await expect(compactSharedQueue(REPOSITORY)).rejects.toThrow(
          PROD_DB_GUARD_ERR_RE
        );
        expect(() =>
          recordLiveFleetWaveSnapshot(REPOSITORY, 1, 2, [
            {
              agentId: `worker-${slug}`,
              branch: `worker/test-${slug}-e1`,
              ok: true,
              taskId: `task-${slug}`,
              turns: 1,
            },
          ])
        ).toThrow(PROD_DB_GUARD_ERR_RE);

        // Read-only session inspection remains permitted inside Vitest
        const ro = await openSharedQueueSession(REPOSITORY, undefined, {
          readOnly: true,
        });
        try {
          expect(ro.storePath).toBeTruthy();
        } finally {
          ro.close();
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "pruneOrphanMergeRejections and recoverStaleMergeQueueItems retract orphan work/merge_rejection rows while preserving live rejected diagnostics",
    {
      liveSlug: slugArb,
      orphanSlug: slugArb,
    },
    ({ liveSlug, orphanSlug }) =>
      Effect.promise(async () => {
        const tmpDir = realpathSync(
          mkdtempSync(join(tmpdir(), "lion-orphan-rej-"))
        );
        const storePath = join(tmpDir, "lion-project.sqlite");
        try {
          const baseSha = initTempGitRepo(tmpDir);
          const liveBranch = `worker/live-${liveSlug}-e1`;
          const orphanBranch = `worker/orphan-${orphanSlug}-e2`;
          const mergedBranch = `worker/merged-${orphanSlug}-e1`;

          runGit(tmpDir, ["checkout", "-b", liveBranch]);
          writeFileSync(join(tmpDir, "live.txt"), `live ${liveSlug}\n`, "utf8");
          runGit(tmpDir, ["add", "."]);
          runGit(tmpDir, ["commit", "-m", "live rejected branch"]);
          const liveSha = runGit(tmpDir, ["rev-parse", "HEAD"]);
          runGit(tmpDir, ["checkout", "main"]);

          const h = await openSharedQueueSession(tmpDir, storePath);
          try {
            // Live rejected merge_item + diagnostic (MUST survive pruning)
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: liveBranch,
              epoch: 1,
              headSha: liveSha,
              id: `mq-live-${liveSlug}`,
              status: "rejected",
            });
            await recordMergeRejection(h.session, {
              branch: liveBranch,
              conflictedFiles: ["live.txt"],
              epoch: 1,
              itemId: `mq-live-${liveSlug}`,
              reason: "handwritten conflict",
            });

            // Already-merged item that somehow still has a stale rejection row (MUST be pruned)
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: mergedBranch,
              epoch: 1,
              headSha: baseSha,
              id: `mq-merged-${orphanSlug}`,
              status: "merged",
            });
            await recordMergeRejection(h.session, {
              branch: mergedBranch,
              conflictedFiles: ["old.txt"],
              epoch: 1,
              itemId: `mq-merged-${orphanSlug}`,
              reason: "stale merged rejection",
            });

            // Completely orphaned rejection row with NO work/merge_item at all (MUST be pruned)
            await recordMergeRejection(h.session, {
              branch: orphanBranch,
              conflictedFiles: ["gone.txt"],
              epoch: 2,
              itemId: `mq-orphan-${orphanSlug}`,
              reason: "orphaned rejection",
            });
          } finally {
            h.close();
          }

          // Run recoverStaleMergeQueueItems: must prune both orphan rejections while keeping liveBranch
          const rec1 = await recoverStaleMergeQueueItems(
            tmpDir,
            "main",
            storePath,
            true
          );
          expect(rec1.prunedRejections ?? []).toContain(orphanBranch);
          expect(rec1.prunedRejections ?? []).toContain(mergedBranch);
          expect(rec1.prunedRejections ?? []).not.toContain(liveBranch);

          const checkH = await openSharedQueueSession(tmpDir, storePath, {
            readOnly: true,
          });
          try {
            const remaining = await queryRows(checkH.session, [
              "query",
              [
                "work/merge_rejection",
                "?branch",
                "?_id",
                "?_ep",
                "?_r",
                "?_cf",
                "?_ts",
              ],
            ]);
            expect(remaining.map((r) => String(r.branch))).toEqual([
              liveBranch,
            ]);
          } finally {
            checkH.close();
          }

          // Second pass is an idempotent zero-prune no-op
          const rec2 = await recoverStaleMergeQueueItems(
            tmpDir,
            "main",
            storePath,
            true
          );
          expect(rec2.prunedRejections ?? []).toEqual([]);

          // Direct pruneOrphanMergeRejections is also idempotent when clean
          const hClean = await openSharedQueueSession(tmpDir, storePath);
          try {
            const prClean = await pruneOrphanMergeRejections(hClean.session);
            expect(prClean.pruned).toEqual([]);
          } finally {
            hClean.close();
          }
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect(
    "Mission Control formal proofs and TLA+ models certify prod_db_test_write_guard and orphan_merge_rejection_pruned",
    () =>
      Effect.sync(() => {
        const checks = runOpsFormalVerification(REPOSITORY, true);
        const expectedNames = [
          "prod_db_test_write_guard",
          "orphan_merge_rejection_pruned",
          "prod_db_test_isolation_safety",
          "prod_db_unguarded_test_leak_bug_caught",
          "orphan_rejection_cleanup_safety",
        ];
        for (const name of expectedNames) {
          const found = checks.find((c) => c.name === name);
          expect(found).toBeDefined();
          expect(found?.holds).toBe(true);
          expect(found?.valid).toBe(true);
        }
      })
  );
});
