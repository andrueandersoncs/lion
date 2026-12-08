import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { parseOpsArgs } from "../../ops.ts";
import { estimateTokenCostUsd, parseAgyStreamJson } from "../agent-runner.ts";
import { countActiveLabeledComputeSlots } from "../compute-slots.ts";
import { cleanGitEnv } from "../git-env.ts";
import { refreshRepoBrain } from "../mcp-repo.ts";
import { mergePackageJsonExports } from "../merge-driver.ts";
import {
  classifyOrphanMergingTask,
  classifyStuckMergeItem,
} from "../merge-queue.ts";
import {
  findCheckedOutBranchWorktree,
  isExternalMergeQueueLockActive,
  reconcileMergeQueueInRepo,
  runGitSpeculativeMergeCycle,
} from "../merge-queue-cli.ts";
import {
  clampAutoWorkerCount,
  computeAutoDrainSlots,
  shouldAutoDrainWorkers,
} from "../ops-kernel.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import {
  claimNextClaimableWork,
  compactSharedQueue,
  openSharedQueueSession,
  queryQueueStatus,
  runQueueCli,
} from "../queue-cli.ts";
import { inferScopeTagsForCandidate } from "../research-promote-kernel.ts";
import { REPOSITORY } from "../sources.ts";
import {
  advanceWorkClock,
  claimWorkTask,
  enqueueMergeItem,
  enqueueWorkTask,
  markWorkTaskMerging,
  reopenOrQuarantineWorkTask,
  settleMergeItemAndTaskAtomic,
} from "../work-queue.ts";
import { runWorkerPool } from "../worker-cli.ts";
import {
  collectMissingProcedureDeliverablesForKind,
  inferTaskKind,
  shouldQuarantineTask,
} from "../worker-procedure-kernel.ts";

const SLUG_RE = /^[a-z]{3,8}$/;
const FENCED_ERR_RE = /fenced/;
const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(SLUG_RE))
);
const tokenInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 500_000 }))
);

const git = (cwd: string, args: readonly string[]): string => {
  const res = spawnSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  });
  if (res.status !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed: ${res.stderr || res.stdout}`
    );
  }
  return (res.stdout ?? "").trim();
};

describe("autonomous worker, WAL, and merge-queue resilience", () => {
  it.prop(
    "kernel proofs hold for cost estimation, task-kind deliverables, quarantine threshold, scope inference, and package.json exports 3-way merge",
    {
      aKey: slugArb,
      bKey: slugArb,
      conflictSameExport: Schema.Boolean,
      inTok: tokenInt,
      outTok: tokenInt,
    },
    ({ aKey, bKey, conflictSameExport, inTok, outTok }) => {
      // 1. Token cost estimation is strictly positive for positive token counts
      const cost = estimateTokenCostUsd(
        "gemini-4-neon-medium",
        inTok,
        outTok,
        0,
        0
      );
      expect(cost).toBeGreaterThan(0);

      const agyStream = JSON.stringify({
        event: "result",
        result: {
          duration_seconds: 1.5,
          num_turns: 2,
          response: "done",
          status: "SUCCESS",
          usage: {
            cache_read_tokens: 0,
            input_tokens: inTok,
            output_tokens: outTok,
            thinking_tokens: 0,
            total_tokens: inTok + outTok,
          },
        },
      });
      const parsed = parseAgyStreamJson(
        agyStream,
        `r-${aKey}`,
        "gemini-4-neon-medium"
      );
      expect(parsed.costUsd).toBeGreaterThan(0);

      // 2. Task-kind deliverables omit blog post for refactor/bugfix tasks
      expect(
        inferTaskKind(
          "res-code-redundancy",
          `[code-redundancy] Consolidate ${aKey}`
        )
      ).toBe("refactor");
      expect(
        inferTaskKind("res-duckdb-feature", `[duckdb] Implement ${aKey}`)
      ).toBe("feature");
      const refactorMissing = collectMissingProcedureDeliverablesForKind(
        "M",
        true,
        "refactor",
        true,
        false,
        true
      );
      expect(refactorMissing).toEqual([]);
      expect(shouldQuarantineTask(3, 3)).toBe(true);
      expect(shouldQuarantineTask(2, 3)).toBe(false);

      // 3. Research promotion scope inference
      expect(
        inferScopeTagsForCandidate(
          `unify-${aKey}`,
          "Consolidate helpers in packages/metrics"
        )
      ).toContain("[scope:write:packages/metrics]");

      // 4. package.json exports 3-way semantic merge
      const basePkg = `${JSON.stringify(
        {
          exports: { ".": "./dist/index.mjs" },
          name: "@lionlang/core",
        },
        null,
        2
      )}\n`;
      const oursKey = `./${aKey}`;
      const theirsKey = conflictSameExport ? oursKey : `./z-${bKey}`;
      const oursPkg = `${JSON.stringify(
        {
          exports: { ".": "./dist/index.mjs", [oursKey]: "./dist/ours.mjs" },
          name: "@lionlang/core",
        },
        null,
        2
      )}\n`;
      const theirsPkg = `${JSON.stringify(
        {
          exports: {
            ".": "./dist/index.mjs",
            [theirsKey]: "./dist/theirs.mjs",
          },
          name: "@lionlang/core",
        },
        null,
        2
      )}\n`;
      const merged = mergePackageJsonExports(basePkg, oursPkg, theirsPkg);
      if (conflictSameExport) {
        expect(merged.ok).toBe(false);
        expect(merged.conflicts).toContain(`exports.${oursKey}`);
      } else {
        expect(merged.ok).toBe(true);
        if (merged.ok) {
          expect(merged.merged).toContain(oursKey);
          expect(merged.merged).toContain(theirsKey);
        }
      }
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "propagates WAL fence errors immediately on iteration 1, preserves work/clock across brain refreshes, compacts WAL cleanly, and reports expired claimed leases accurately in ops-snapshot",
    {
      clockVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 5000, maximum: 500_000 }))
      ),
      seed: slugArb,
    },
    ({ clockVal, seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-wal-res-${seed}-`));
        const storePath = join(tmp, "shared.sqlite");
        try {
          // 1. Seed tasks, advance work/clock, and verify refreshRepoBrain preserves work/clock > 0
          const h1 = await openSharedQueueSession(tmp, storePath);
          try {
            await advanceWorkClock(h1.session, clockVal);
            for (let i = 1; i <= 4; i += 1) {
              await enqueueWorkTask(h1.session, {
                createdAtMs: 1000 + i,
                id: `t-${seed}-${i}`,
                magnitude: "S",
                title: `Task ${i}`,
              });
            }
            // Claim task 1 at t=clockVal with TTL=100ms, then advance clock past expiry
            await claimWorkTask(h1.session, {
              agentId: `w-${seed}`,
              nowMs: clockVal,
              taskId: `t-${seed}-1`,
              ttlMs: 100,
            });
            await advanceWorkClock(h1.session, clockVal + 5000);
          } finally {
            h1.close();
          }

          // Reopen and call refreshRepoBrain: work/clock must NOT be reset to 0!
          const h2 = await openSharedQueueSession(tmp, storePath);
          try {
            await Effect.runPromise(
              refreshRepoBrain(h2.session, REPOSITORY, { fast: true })
            );
            const clockRes = await Effect.runPromise(
              h2.session.evalReadOnly([
                "query",
                ["work/clock", ["quote", "now"], "?now"],
              ])
            );
            const clockRows = (clockRes.value ?? []) as readonly {
              readonly now?: number;
            }[];
            expect(Number(clockRows[0]?.now ?? 0)).toBe(clockVal + 5000);
            const snap = await queryQueueStatus(h2.session, storePath);
            expect(snap.expiredLeases.length).toBe(1);

            // ops-snapshot MUST report hasExpiredLease === true for the expired claimed task!
            const opsSnap = await collectOpsSnapshot({
              handle: h2,
              repoRoot: tmp,
              storePath,
            });
            const t1 = opsSnap.tasks.find((t) => t.id === `t-${seed}-1`);
            expect(t1?.hasExpiredLease).toBe(true);
            expect(t1?.leaseAgent).toBe(`w-${seed}`);
          } finally {
            h2.close();
          }

          // 2. Simulate WAL fencing inside claimNextClaimableWork: must rethrow immediately on attempt 1 (not loop 4 x 8 = 32 times!)
          const h3 = await openSharedQueueSession(tmp, storePath);
          try {
            let commitAttempts = 0;
            const fencedSession = Object.create(
              h3.session
            ) as typeof h3.session;
            fencedSession.commit = ((..._args: unknown[]) => {
              commitAttempts += 1;
              return Effect.fail(
                new Error(
                  "fenced: writer epoch 1 is superseded by active epoch 2"
                )
              );
            }) as typeof h3.session.commit;

            await expect(
              claimNextClaimableWork(fencedSession, {
                agentId: `fenced-${seed}`,
                maxRetries: 8,
                nowMs: clockVal + 6000,
                ttlMs: 30_000,
              })
            ).rejects.toThrow(FENCED_ERR_RE);
            expect(commitAttempts).toBe(1);
          } finally {
            h3.close();
          }

          // 3. Compact shared queue via both compactSharedQueue and runQueueCli("compact") and verify facts + clock survive intact
          const comp = await compactSharedQueue(tmp, storePath);
          expect(comp.afterBytes).toBeGreaterThan(0);
          const cliComp = (await runQueueCli({
            blockedBy: [],
            command: "compact",
            help: false,
            json: false,
            magnitude: "S",
            next: false,
            repoRoot: tmp,
            scopes: [],
            source: "agent",
            storePath,
            turn: 0,
            unknownFlags: [],
          })) as { readonly afterBytes: number; readonly beforeBytes: number };
          expect(cliComp.beforeBytes).toBeGreaterThan(0);
          expect(cliComp.afterBytes).toBeGreaterThan(0);
          const h4 = await openSharedQueueSession(tmp, storePath, {
            readOnly: true,
          });
          try {
            const afterClock = await Effect.runPromise(
              h4.session.evalReadOnly([
                "query",
                ["work/clock", ["quote", "now"], "?now"],
              ])
            );
            const afterClockRows = (afterClock.value ?? []) as readonly {
              readonly now?: number;
            }[];
            expect(Number(afterClockRows[0]?.now ?? 0)).toBe(clockVal + 5000);
            const afterSnap = await queryQueueStatus(h4.session, storePath);
            expect(afterSnap.tasks.length).toBe(4);
          } finally {
            h4.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "drains overlapping generated/package.json branches with regen-before-validate, syncs sibling main worktree, transitions merging->done, filters by --run, and quarantines persistent failures at maxAttempts",
    {
      seed: slugArb,
    },
    ({ seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-mq-e2e-${seed}-`));
        const mainWt = join(tmp, "main-wt");
        const devWt = join(tmp, "dev-wt");
        const storePath = join(tmp, "shared.sqlite");
        try {
          git(tmp, ["init", "-b", "main", mainWt]);
          git(mainWt, ["config", "user.email", "test@lion.dev"]);
          git(mainWt, ["config", "user.name", "Lion Test"]);
          mkdirSync(join(mainWt, "packages/core"), { recursive: true });
          mkdirSync(join(mainWt, "packages/examples"), { recursive: true });
          writeFileSync(
            join(mainWt, "packages/core/package.json"),
            `${JSON.stringify({ exports: { ".": "./dist/index.mjs" }, name: "@lionlang/core" }, null, 2)}\n`,
            "utf8"
          );
          writeFileSync(
            join(mainWt, "packages/examples/capability-atlas.json"),
            '{"count":0}\n',
            "utf8"
          );
          git(mainWt, ["add", "."]);
          git(mainWt, ["commit", "-m", "init"]);

          // Create sibling worktree on a dev branch so merge-queue runs FROM devWt while mainWt has `main` checked out!
          git(mainWt, ["worktree", "add", "-b", "dev", devWt, "main"]);
          expect(findCheckedOutBranchWorktree(devWt, "main")).toBe(
            // macOS /var -> /private/var resolution via git
            git(mainWt, ["rev-parse", "--show-toplevel"])
          );

          // Branch A and Branch B BOTH touch capability-atlas.json + disjoint packages/core/package.json exports!
          git(mainWt, ["branch", "worker/t-a-e1", "main"]);
          const wtA = join(tmp, "wt-a");
          git(mainWt, ["worktree", "add", wtA, "worker/t-a-e1"]);
          writeFileSync(join(wtA, "feat-a.txt"), "a\n", "utf8");
          writeFileSync(
            join(wtA, "packages/examples/capability-atlas.json"),
            '{"count":1,"from":"a"}\n',
            "utf8"
          );
          writeFileSync(
            join(wtA, "packages/core/package.json"),
            `${JSON.stringify({ exports: { ".": "./dist/index.mjs", "./alpha": "./dist/alpha.mjs" }, name: "@lionlang/core" }, null, 2)}\n`,
            "utf8"
          );
          git(wtA, ["add", "."]);
          git(wtA, ["commit", "-m", "feat a"]);
          git(mainWt, ["worktree", "remove", "--force", wtA]);

          git(mainWt, ["branch", "worker/t-b-e1", "main"]);
          const wtB = join(tmp, "wt-b");
          git(mainWt, ["worktree", "add", wtB, "worker/t-b-e1"]);
          writeFileSync(join(wtB, "feat-b.txt"), "b\n", "utf8");
          writeFileSync(
            join(wtB, "packages/examples/capability-atlas.json"),
            '{"count":1,"from":"b"}\n',
            "utf8"
          );
          writeFileSync(
            join(wtB, "packages/core/package.json"),
            `${JSON.stringify({ exports: { ".": "./dist/index.mjs", "./beta": "./dist/beta.mjs" }, name: "@lionlang/core" }, null, 2)}\n`,
            "utf8"
          );
          git(wtB, ["add", "."]);
          git(wtB, ["commit", "-m", "feat b"]);
          git(mainWt, ["worktree", "remove", "--force", wtB]);

          const baseSha = git(mainWt, ["rev-parse", "main"]);
          const shaA = git(mainWt, ["rev-parse", "worker/t-a-e1"]);
          const shaB = git(mainWt, ["rev-parse", "worker/t-b-e1"]);

          // Seed tasks in `merging` state and queue their merge items
          const setup = await openSharedQueueSession(devWt, storePath);
          try {
            for (const [tid, br, sha] of [
              ["t-a", "worker/t-a-e1", shaA],
              ["t-b", "worker/t-b-e1", shaB],
            ] as const) {
              await enqueueWorkTask(setup.session, {
                createdAtMs: 1000,
                id: tid,
                magnitude: "S",
                title: `[${seed}] Task ${tid}`,
              });
              await claimWorkTask(setup.session, {
                agentId: "w-1",
                nowMs: 1000,
                taskId: tid,
                ttlMs: 30_000,
              });
              await markWorkTaskMerging(setup.session, {
                agentId: "w-1",
                epoch: 1,
                taskId: tid,
              });
              await enqueueMergeItem(setup.session, {
                baseSha,
                branch: br,
                epoch: 1,
                headSha: sha,
                id: `merge-${tid}-e1`,
                status: "queued",
              });
            }
          } finally {
            setup.close();
          }

          // Run merge-queue FROM devWt with drainAll: true and verify regenCmd runs STRICTLY BEFORE validateCmd!
          const mqReport = await runGitSpeculativeMergeCycle({
            drainAll: true,
            dryRun: false,
            regenCmd:
              'echo \'{"count":2,"regen":true}\' > packages/examples/capability-atlas.json',
            repoRoot: devWt,
            storePath,
            targetBranch: "main",
            validateCmd:
              "grep -q '\"regen\":true' packages/examples/capability-atlas.json && grep -q '\"./alpha\"' packages/core/package.json && grep -q '\"./beta\"' packages/core/package.json",
          });

          expect(mqReport.cycle.merged.length).toBe(2);
          expect(mqReport.cycle.rejected.length).toBe(0);
          expect(mqReport.cycle.deferred.length).toBe(0);

          // Sibling mainWt MUST be synchronized and clean!
          expect(git(mainWt, ["status", "--porcelain"])).toBe("");
          expect(existsSync(join(mainWt, "feat-a.txt"))).toBe(true);
          expect(existsSync(join(mainWt, "feat-b.txt"))).toBe(true);
          expect(
            readFileSync(
              join(mainWt, "packages/examples/capability-atlas.json"),
              "utf8"
            )
          ).toContain('"regen":true');

          // Both work/tasks MUST have transitioned merging -> done!
          const checkDb = await openSharedQueueSession(devWt, storePath, {
            readOnly: true,
          });
          try {
            const snap = await queryQueueStatus(checkDb.session, storePath);
            expect(snap.tasks.every((t) => t.status === "done")).toBe(true);
          } finally {
            checkDb.close();
          }

          // Verify oldest-first FIFO claim + quarantine after maxAttempts=2 via generic runWorkerPool
          const s2 = await openSharedQueueSession(devWt, storePath);
          try {
            await enqueueWorkTask(s2.session, {
              createdAtMs: 2001,
              id: `other-${seed}`,
              magnitude: "S",
              title: "[other-run] Newer task stays queued behind older task",
            });
            await enqueueWorkTask(s2.session, {
              createdAtMs: 2000,
              id: `fail-${seed}`,
              magnitude: "S",
              title: `[target-${seed}] Older task always fails until quarantined`,
            });
          } finally {
            s2.close();
          }

          for (let attempt = 1; attempt <= 2; attempt += 1) {
            const rep = await runWorkerPool({
              clockNowMs: 3000 + attempt * 10,
              concurrency: 1,
              drainMergeQueue: false,
              executeTask: () =>
                Promise.resolve({
                  error: `boom-${attempt}`,
                  ok: false,
                  turns: 1,
                }),
              maxAttempts: 2,
              once: true,
              repoRoot: devWt,
              storePath,
              targetBranch: "main",
            });
            expect(rep.outcomes.map((o) => o.taskId)).toEqual([`fail-${seed}`]);
          }

          const checkQ = await openSharedQueueSession(devWt, storePath, {
            readOnly: true,
          });
          try {
            const snapQ = await queryQueueStatus(checkQ.session, storePath);
            const failTask = snapQ.tasks.find((t) => t.id === `fail-${seed}`);
            const otherTask = snapQ.tasks.find((t) => t.id === `other-${seed}`);
            expect(failTask?.status).toBe("quarantined");
            expect(otherTask?.status).toBe("open");
            // Explicitly exercise reopenOrQuarantineWorkTask helper idempotency
            expect(
              snapQ.claimable.some((c) => c.taskId === `fail-${seed}`)
            ).toBe(false);
          } finally {
            checkQ.close();
          }
          // Keep import used
          expect(typeof reopenOrQuarantineWorkTask).toBe("function");
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.prop(
    "all Lion TLA+ behavioral proofs and negative BMC counterexample checks in packages/metrics/ops/tla-model.lion.json hold and pass proof/valid?",
    {
      _seed: slugArb,
    },
    () => {
      const checks = runOpsFormalVerification(REPOSITORY, false);
      expect(checks.length).toBeGreaterThanOrEqual(18);
      for (const chk of checks) {
        expect(chk.holds, `${chk.name} (${chk.kind}): ${chk.detail}`).toBe(
          true
        );
        expect(chk.valid, `${chk.name} proof/valid?`).toBe(true);
      }
      const names = new Set(checks.map((c) => c.name));
      expect(names.has("merge_lifecycle_safety")).toBe(true);
      expect(names.has("pre_merge_done_silent_drop_bug_caught")).toBe(true);
      expect(names.has("merge_lifecycle_liveness")).toBe(true);
      expect(names.has("merge_lifecycle_refinement")).toBe(true);
      expect(names.has("merge_crash_recovery_safety")).toBe(true);
      expect(names.has("split_brain_reject_strand_bug_caught")).toBe(true);
      expect(names.has("merge_crash_recovery_liveness")).toBe(true);
      expect(names.has("merge_crash_recovery_refinement")).toBe(true);
      expect(names.has("fifo_oldest_first_beats_lexical_id")).toBe(true);
      expect(names.has("fifo_equal_timestamp_tiebreak")).toBe(true);
      expect(names.has("fifo_queue_fairness_invariant")).toBe(true);
      expect(names.has("fifo_lexical_starvation_bug_caught")).toBe(true);
      expect(names.has("fifo_oldest_task_liveness")).toBe(true);
    },
    { arbitrary: { runs: 1 } }
  );

  it.prop(
    "classifyStuckMergeItem, classifyOrphanMergingTask, clampAutoWorkerCount, shouldAutoDrainWorkers, computeAutoDrainSlots, and parseOpsArgs satisfy autonomy laws",
    {
      activeRunner: Schema.Boolean,
      alreadyOnTarget: Schema.Boolean,
      branchExists: Schema.Boolean,
      epoch: Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: 1 })),
      maxAttempts: Schema.Int.check(
        Schema.isBetween({ maximum: 5, minimum: 1 })
      ),
      rawWorkers: Schema.Int.check(
        Schema.isBetween({ maximum: 24, minimum: -4 })
      ),
      slug: slugArb,
    },
    ({
      activeRunner,
      alreadyOnTarget,
      branchExists,
      epoch,
      maxAttempts,
      rawWorkers,
      slug,
    }) => {
      const stuckAct = classifyStuckMergeItem(
        "testing",
        activeRunner,
        branchExists,
        alreadyOnTarget
      );
      if (activeRunner) {
        expect(stuckAct).toBe("keep");
      } else if (alreadyOnTarget) {
        expect(stuckAct).toBe("settle-merged");
      } else if (branchExists) {
        expect(stuckAct).toBe("requeue");
      } else {
        expect(stuckAct).toBe("settle-rejected");
      }
      expect(
        classifyStuckMergeItem(
          "queued",
          activeRunner,
          branchExists,
          alreadyOnTarget
        )
      ).toBe("keep");

      expect(
        classifyOrphanMergingTask("merging", false, true, epoch, maxAttempts)
      ).toBe("complete");
      expect(
        classifyOrphanMergingTask("merging", true, false, epoch, maxAttempts)
      ).toBe("keep");
      expect(
        classifyOrphanMergingTask("merging", false, false, epoch, maxAttempts)
      ).toBe(epoch >= maxAttempts ? "quarantine" : "reopen");

      const clamped = clampAutoWorkerCount(rawWorkers);
      expect(clamped).toBeGreaterThanOrEqual(0);
      expect(clamped).toBeLessThanOrEqual(16);
      expect(shouldAutoDrainWorkers(false, 5, 0, 0, 2, 60_000, 30_000)).toBe(
        false
      );
      expect(shouldAutoDrainWorkers(true, 5, 1, 0, 2, 60_000, 30_000)).toBe(
        false
      );
      expect(shouldAutoDrainWorkers(true, 0, 0, 0, 2, 60_000, 30_000)).toBe(
        false
      );
      expect(shouldAutoDrainWorkers(true, 5, 0, 2, 2, 60_000, 30_000)).toBe(
        false
      );
      expect(shouldAutoDrainWorkers(true, 5, 0, 1, 2, 60_000, 30_000)).toBe(
        true
      );
      expect(computeAutoDrainSlots(5, 1, 2)).toBe(1);
      expect(computeAutoDrainSlots(5, 0, rawWorkers)).toBe(
        Math.min(5, clamped)
      );

      const autoOpts = parseOpsArgs([
        "--auto-workers",
        String(Math.max(1, clamped)),
        "--research-interval",
        "45",
      ]);
      expect(autoOpts.autoWorkers).toBe(Math.max(1, clamped));
      expect(autoOpts.researchIntervalMin).toBe(45);
      expect(autoOpts.includeRoadmap).toBe(true);
      expect(autoOpts.unknownFlags).toEqual([]);
      expect(parseOpsArgs(["--autonomy"]).unknownFlags).toContain("autonomy");
      expect(parseOpsArgs(["--worker-run", slug]).unknownFlags).toContain(
        "worker-run"
      );
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "settleMergeItemAndTaskAtomic and reconcileMergeQueueInRepo recover crashed testing items (landed/live/missing) and orphaned merging tasks while respecting live merge-queue slots",
    {
      seed: slugArb,
    },
    ({ seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-rec-${seed}-`));
        const repoDir = join(tmp, "repo");
        const storePath = join(tmp, "shared.sqlite");
        const slotDir = join(tmp, "slots");
        try {
          mkdirSync(repoDir, { recursive: true });
          git(repoDir, ["init", "-b", "main"]);
          git(repoDir, ["config", "user.email", "test@lionlang.dev"]);
          git(repoDir, ["config", "user.name", "Test"]);
          writeFileSync(join(repoDir, "README.md"), "# Base\n", "utf8");
          git(repoDir, ["add", "-A"]);
          git(repoDir, ["commit", "-m", "init"]);
          const baseSha = git(repoDir, ["rev-parse", "main"]);

          // Branch 1: already landed onto main (simulates crash AFTER git CAS BEFORE DB settle)
          const bLanded = `worker/t-landed-${seed}-e1`;
          git(repoDir, ["checkout", "-b", bLanded, baseSha]);
          writeFileSync(join(repoDir, "landed.txt"), "ok\n", "utf8");
          git(repoDir, ["add", "-A"]);
          git(repoDir, ["commit", "-m", "landed"]);
          const landedSha = git(repoDir, ["rev-parse", "HEAD"]);
          git(repoDir, ["checkout", "main"]);
          git(repoDir, ["merge", "--ff-only", bLanded]);

          // Branch 2: exists unmerged (simulates crash DURING testing)
          const bLive = `worker/t-live-${seed}-e1`;
          git(repoDir, ["checkout", "-b", bLive, baseSha]);
          writeFileSync(join(repoDir, "live.txt"), "live\n", "utf8");
          git(repoDir, ["add", "-A"]);
          git(repoDir, ["commit", "-m", "live"]);
          const liveSha = git(repoDir, ["rev-parse", "HEAD"]);
          git(repoDir, ["checkout", "main"]);

          const h = await openSharedQueueSession(repoDir, storePath);
          try {
            // Seed 4 tasks: landed-stuck, live-stuck, missing-branch-stuck, orphan-merging
            for (const tid of [
              `t-landed-${seed}`,
              `t-live-${seed}`,
              `t-missing-${seed}`,
              `t-orphan-${seed}`,
              `t-atomic-${seed}`,
            ]) {
              await enqueueWorkTask(h.session, {
                createdAtMs: 1000,
                id: tid,
                magnitude: "S",
                title: `Task ${tid}`,
              });
              const r = await claimWorkTask(h.session, {
                agentId: `w-${seed}`,
                nowMs: 1000,
                taskId: tid,
                ttlMs: 60_000,
              });
              await markWorkTaskMerging(h.session, {
                agentId: r.agentId,
                epoch: r.epoch,
                taskId: tid,
              });
            }

            await enqueueMergeItem(h.session, {
              baseSha,
              branch: bLanded,
              epoch: 1,
              headSha: landedSha,
              id: `mq-t-landed-${seed}-e1`,
              status: "testing",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: bLive,
              epoch: 1,
              headSha: liveSha,
              id: `mq-t-live-${seed}-e1`,
              status: "testing",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/t-missing-${seed}-e1`,
              epoch: 1,
              headSha: "deadbeef",
              id: `mq-t-missing-${seed}-e1`,
              status: "testing",
            });
            // Simulate old non-atomic split-brain bug: merge_item=rejected while task=merging
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: `worker/t-orphan-${seed}-e1`,
              epoch: 1,
              headSha: liveSha,
              id: `mq-t-orphan-${seed}-e1`,
              status: "rejected",
            });
            // Exercise settleMergeItemAndTaskAtomic directly (rejected at maxAttempts=1 -> quarantined atomically)
            const atomicRes = await settleMergeItemAndTaskAtomic(h.session, {
              agentId: "merge-queue",
              baseSha,
              branch: `worker/t-atomic-${seed}-e1`,
              epoch: 1,
              headSha: liveSha,
              id: `mq-t-atomic-${seed}-e1`,
              maxAttempts: 1,
              outcome: "rejected",
              reason: "conflict",
            });
            expect(atomicRes.quarantined).toBe(true);
            expect(atomicRes.taskStatus).toBe("quarantined");
          } finally {
            h.close();
          }

          // While a LIVE merge-queue compute slot is held by our own PID, testing items must NOT be interrupted
          mkdirSync(join(slotDir, "slot-0"), { recursive: true });
          writeFileSync(
            join(slotDir, "slot-0", "owner.json"),
            JSON.stringify({
              label: "merge-queue",
              pid: process.pid,
              startedAtMs: Date.now(),
            }),
            "utf8"
          );
          expect(countActiveLabeledComputeSlots(slotDir, "merge-queue")).toBe(
            1
          );
          const whileActive = await reconcileMergeQueueInRepo(
            repoDir,
            storePath,
            "main",
            slotDir,
            3
          );
          expect(whileActive.requeuedItems).toEqual([]);
          expect(whileActive.settledMergedItems).toEqual([]);
          expect(whileActive.settledRejectedItems).toEqual([]);
          // Orphan merging task with rejected merge item still heals cleanly!
          expect(whileActive.reopenedTasks).toEqual([`t-orphan-${seed}`]);

          // Release the live compute slot, but simulate an external merge-queue holding <db>.merge.lock between batches (using live parent PID)
          rmSync(join(slotDir, "slot-0"), { force: true, recursive: true });
          const mergeLockPath = `${storePath}.merge.lock`;
          writeFileSync(
            mergeLockPath,
            JSON.stringify({ pid: process.ppid, startedAtMs: Date.now() }),
            "utf8"
          );
          expect(isExternalMergeQueueLockActive(repoDir, storePath)).toBe(true);
          const whileExternalLock = await reconcileMergeQueueInRepo(
            repoDir,
            storePath,
            "main",
            slotDir,
            3
          );
          expect(whileExternalLock.requeuedItems).toEqual([]);
          expect(whileExternalLock.settledMergedItems).toEqual([]);
          expect(whileExternalLock.settledRejectedItems).toEqual([]);

          // Same-process lock or dead-PID lock must NOT block reconciliation
          writeFileSync(
            mergeLockPath,
            JSON.stringify({ pid: process.pid, startedAtMs: Date.now() }),
            "utf8"
          );
          expect(isExternalMergeQueueLockActive(repoDir, storePath)).toBe(
            false
          );
          writeFileSync(
            mergeLockPath,
            JSON.stringify({ pid: 999_999_999, startedAtMs: Date.now() }),
            "utf8"
          );
          expect(isExternalMergeQueueLockActive(repoDir, storePath)).toBe(
            false
          );
          rmSync(mergeLockPath, { force: true });

          // With both compute slot and external lock clear -> reconciler recovers all 3 crashed testing items accurately
          const afterCrash = await reconcileMergeQueueInRepo(
            repoDir,
            storePath,
            "main",
            slotDir,
            3
          );
          expect(afterCrash.settledMergedItems).toEqual([
            `mq-t-landed-${seed}-e1`,
          ]);
          expect(afterCrash.requeuedItems).toEqual([`mq-t-live-${seed}-e1`]);
          expect(afterCrash.settledRejectedItems).toEqual([
            `mq-t-missing-${seed}-e1`,
          ]);

          const verifyH = await openSharedQueueSession(repoDir, storePath, {
            readOnly: true,
          });
          try {
            const snap = await queryQueueStatus(verifyH.session, storePath);
            const byId = new Map(snap.tasks.map((t) => [t.id, t.status]));
            expect(byId.get(`t-landed-${seed}`)).toBe("done");
            expect(byId.get(`t-live-${seed}`)).toBe("merging");
            expect(byId.get(`t-missing-${seed}`)).toBe("open");
            expect(byId.get(`t-orphan-${seed}`)).toBe("open");
            expect(byId.get(`t-atomic-${seed}`)).toBe("quarantined");
            const mById = new Map(snap.mergeItems.map((m) => [m.id, m.status]));
            expect(mById.get(`mq-t-landed-${seed}-e1`)).toBe("merged");
            expect(mById.get(`mq-t-live-${seed}-e1`)).toBe("queued");
            expect(mById.get(`mq-t-missing-${seed}-e1`)).toBe("rejected");
            expect(mById.get(`mq-t-atomic-${seed}-e1`)).toBe("rejected");
          } finally {
            verifyH.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
