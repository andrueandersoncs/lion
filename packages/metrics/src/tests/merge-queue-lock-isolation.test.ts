import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { spawnAsync } from "../affected-modes.ts";
import {
  cleanGitEnv,
  evaluateWorktreeGitHealth,
  healAccidentalBareWorktreeConfig,
} from "../git-env.ts";
import { runSpeculativeMergeCycle } from "../merge-queue.ts";
import { runGitSpeculativeMergeCycle } from "../merge-queue-cli.ts";
import {
  classifyMergeCommitFailure,
  classifyStrandedTestingItem,
  computeSharedQueueBackoffMs,
  computeWriteLockWaitMs,
  decideMergeLockAction,
  decideWriteLockAction,
  MERGE_QUEUE_LOCK_STALE_MS,
  SHARED_QUEUE_RETRY_DEFAULT_ATTEMPTS,
  SHARED_QUEUE_WRITE_LOCK_MAX_WAIT_MS,
  SHARED_QUEUE_WRITE_LOCK_STALE_MS,
  shouldAutoHealBareWorktree,
  shouldUseEnvProjectDb,
} from "../merge-queue-lock-kernel.ts";
import { resolveSharedProjectDbPath } from "../project-db-collectors.ts";
import { openSharedQueueSession, withSharedQueueRetry } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  claimWorkTask,
  enqueueMergeItem,
  enqueueWorkTask,
  markWorkTaskMerging,
  queryRows,
} from "../work-queue.ts";
import { runWorkerPool } from "../worker-cli.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,7}$/))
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
  return res.stdout.trim();
};

describe("merge-queue lock, stranded-testing recovery, bare-heal, and cross-repo Project DB isolation", () => {
  it.prop(
    "verified kernel enforces advisory-lock mutual exclusion, crash recovery, stranded-testing partition, bare-repo safety, and bounded backoff",
    {
      ageMs: intBetween(0, 3_600_000),
      attempt: intBetween(-5, 40),
      branchExists: Arbitrary.schema(Schema.Boolean),
      commitsAhead: intBetween(-3, 20),
      coreBare: Arbitrary.schema(Schema.Boolean),
      hasWorkingCheckout: Arbitrary.schema(Schema.Boolean),
      jitterMs: intBetween(-20, 120),
      lockExists: Arbitrary.schema(Schema.Boolean),
      ownerAlive: Arbitrary.schema(Schema.Boolean),
      slug: slugArb,
      staleThresholdMs: intBetween(1, 2_000_000),
    },
    ({
      ageMs,
      attempt,
      branchExists,
      commitsAhead,
      coreBare,
      hasWorkingCheckout,
      jitterMs,
      lockExists,
      ownerAlive,
      slug,
      staleThresholdMs,
    }) => {
      const lockAction = decideMergeLockAction(
        lockExists,
        ownerAlive,
        ageMs,
        staleThresholdMs
      );
      if (!lockExists) {
        expect(lockAction).toBe("acquire");
      } else if (!ownerAlive || ageMs >= staleThresholdMs) {
        expect(lockAction).toBe("reclaim_stale");
      } else {
        expect(lockAction).toBe("skip_busy");
      }

      const strand = classifyStrandedTestingItem(branchExists, commitsAhead);
      if (!branchExists) {
        expect(strand).toBe("mark_rejected");
      } else if (commitsAhead <= 0) {
        expect(strand).toBe("mark_merged");
      } else {
        expect(strand).toBe("requeue");
      }

      const heal = shouldAutoHealBareWorktree(coreBare, hasWorkingCheckout);
      if (hasWorkingCheckout) {
        expect(heal).toBe(coreBare);
      } else {
        expect(heal).toBe(false);
      }
      expect(
        evaluateWorktreeGitHealth({
          coreBare: coreBare ? "true" : "false",
          hasWorkingCheckout,
          repoRoot: `/tmp/${slug}`,
        }).ok
      ).toBe(!heal);

      const backoff = computeSharedQueueBackoffMs(attempt, jitterMs);
      expect(backoff).toBeGreaterThanOrEqual(35);
      expect(backoff).toBeLessThanOrEqual(650);
      expect(SHARED_QUEUE_RETRY_DEFAULT_ATTEMPTS).toBe(12);
      expect(MERGE_QUEUE_LOCK_STALE_MS).toBe(1_800_000);
      expect(SHARED_QUEUE_WRITE_LOCK_STALE_MS).toBe(60_000);
      expect(SHARED_QUEUE_WRITE_LOCK_MAX_WAIT_MS).toBe(30_000);

      const writeWait = computeWriteLockWaitMs(attempt, jitterMs);
      expect(writeWait).toBeGreaterThanOrEqual(25);
      expect(writeWait).toBeLessThanOrEqual(250);
      let expectedWriteAction = "acquire";
      if (lockExists) {
        expectedWriteAction =
          !ownerAlive || ageMs >= staleThresholdMs ? "reclaim_stale" : "wait";
      }
      expect(
        decideWriteLockAction(
          lockExists,
          ownerAlive,
          ageMs,
          staleThresholdMs,
          0,
          30_000
        )
      ).toBe(expectedWriteAction);
      expect(decideWriteLockAction(true, true, 0, 60_000, 30_000, 30_000)).toBe(
        "timeout_proceed"
      );
      expect(classifyMergeCommitFailure(commitsAhead)).toBe(
        commitsAhead <= 1 ? "reject_single" : "bisect_batch"
      );

      // Cross-repo LION_PROJECT_DB isolation
      expect(
        shouldUseEnvProjectDb(
          `/tmp/isolated-${slug}/.git`,
          "/repo/lion/.git",
          "/repo/lion/.git/lion-project.sqlite",
          `/tmp/isolated-${slug}`
        )
      ).toBe(false);
      expect(
        shouldUseEnvProjectDb(
          "/repo/lion/.git",
          "/repo/lion/.git",
          "/repo/lion/.git/lion-project.sqlite",
          `/repo/worktrees/${slug}`
        )
      ).toBe(true);
      expect(
        shouldUseEnvProjectDb(
          `/tmp/eval-${slug}/.git`,
          "/repo/lion/.git",
          `/tmp/eval-${slug}/.lion-eval-db.sqlite`,
          `/tmp/eval-${slug}`
        )
      ).toBe(true);
    },
    { arbitrary: { runs: 50 } }
  );

  it.effect.prop(
    "standalone Lion formal & TLA+ model (merge-queue-lock-tla.lion.json) passes all 8 checks with holds=true and valid=true",
    {
      _seed: intBetween(1, 3),
    },
    () =>
      Effect.promise(() => {
        const res = spawnSync(
          "bun",
          [
            join(REPOSITORY, "packages/cli/dist/bin.mjs"),
            join(REPOSITORY, "packages/metrics/merge-queue-lock-tla.lion.json"),
          ],
          {
            cwd: REPOSITORY,
            encoding: "utf8",
            env: cleanGitEnv(),
          }
        );
        expect(res.status).toBe(0);
        const rows = JSON.parse(res.stdout) as readonly {
          readonly holds: boolean;
          readonly kind: string;
          readonly name: string;
          readonly valid: boolean;
        }[];
        expect(rows.length).toBe(8);
        for (const row of rows) {
          expect(row.holds).toBe(true);
          expect(row.valid).toBe(true);
        }
        return Promise.resolve();
      }),
    { arbitrary: { runs: 1 } }
  );

  it.effect.prop(
    "live merge-queue serializes behind atomic PID lock, reclaims dead-PID locks, and auto-recovers stranded [testing] rows across all 3 outcomes",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-mq-lock-"));
        try {
          git(tmpDir, ["init", "-b", "main"]);
          git(tmpDir, ["config", "user.email", "test@lion.dev"]);
          git(tmpDir, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(tmpDir, "base.txt"), `root-${slug}\n`, "utf8");
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "chore: initial"]);
          const baseSha = git(tmpDir, ["rev-parse", "main"]);

          // Branch 1: unmerged (+1 commit ahead) -> must be requeued AND merged
          const aheadBranch = `worker/res-ahead-${slug}-e1`;
          git(tmpDir, ["checkout", "-b", aheadBranch]);
          writeFileSync(
            join(tmpDir, `ahead-${slug}.txt`),
            `feature-${slug}\n`,
            "utf8"
          );
          git(tmpDir, ["add", "-A"]);
          git(tmpDir, ["commit", "-m", "feat: unmerged branch"]);
          const aheadSha = git(tmpDir, ["rev-parse", "HEAD"]);

          // Branch 2: already merged (0 commits ahead of main) -> must be marked merged & task completed
          git(tmpDir, ["checkout", "main"]);
          const landedBranch = `worker/res-landed-${slug}-e1`;
          git(tmpDir, ["checkout", "-b", landedBranch]);
          git(tmpDir, ["checkout", "main"]);

          // Branch 3: missing ghost branch -> must be marked rejected
          const ghostBranch = `worker/res-ghost-${slug}-e1`;

          const storePath = join(tmpDir, "project.sqlite");
          const lockPath = `${storePath}.merge.lock`;
          const landedTaskId = `res-landed-${slug}`;

          const h = await openSharedQueueSession(tmpDir, storePath);
          try {
            await enqueueWorkTask(h.session, {
              blockedBy: [],
              createdAtMs: 1_700_000_000_000,
              id: landedTaskId,
              magnitude: "M",
              title: `Already landed ${slug}`,
            });
            await claimWorkTask(h.session, {
              agentId: "worker-1",
              nowMs: 1_700_000_000_000,
              taskId: landedTaskId,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(h.session, {
              agentId: "worker-1",
              epoch: 1,
              taskId: landedTaskId,
            });

            await enqueueMergeItem(h.session, {
              baseSha,
              branch: aheadBranch,
              epoch: 1,
              headSha: aheadSha,
              id: `mq-ahead-${slug}`,
              status: "testing",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: landedBranch,
              epoch: 1,
              headSha: baseSha,
              id: `mq-${landedTaskId}-e1`,
              status: "testing",
            });
            await enqueueMergeItem(h.session, {
              baseSha,
              branch: ghostBranch,
              epoch: 1,
              headSha: baseSha,
              id: `mq-ghost-${slug}`,
              status: "testing",
            });
          } finally {
            h.close();
          }

          // 1. Live fresh lock held by current PID -> must skip cleanly without touching DB or removing lock
          writeFileSync(
            lockPath,
            JSON.stringify({ pid: process.pid, startedAtMs: Date.now() }),
            "utf8"
          );
          const busyRep = await runGitSpeculativeMergeCycle({
            refreshProbes: false,
            repoRoot: tmpDir,
            storePath,
            validateCmd: "true",
          });
          expect(busyRep.skippedBusy).toBe(true);
          expect(busyRep.cycle.merged).toEqual([]);
          expect(existsSync(lockPath)).toBe(true);

          // 2. Dead PID lock -> must reclaim stale lock, recover all 3 stranded [testing] rows, and release lock
          writeFileSync(
            lockPath,
            JSON.stringify({ pid: 999_999_999, startedAtMs: Date.now() }),
            "utf8"
          );
          const recRep = await runGitSpeculativeMergeCycle({
            drainAll: true,
            refreshProbes: false,
            repoRoot: tmpDir,
            storePath,
            validateCmd: "true",
          });
          expect(recRep.skippedBusy).toBe(false);
          expect(existsSync(lockPath)).toBe(false);
          expect(recRep.recoveredTesting).toContain(
            `mq-ghost-${slug}:rejected`
          );
          expect(recRep.recoveredTesting).toContain(
            `mq-${landedTaskId}-e1:merged`
          );
          expect(recRep.recoveredTesting).toContain(
            `mq-ahead-${slug}:requeued`
          );
          expect(recRep.cycle.merged.map((m) => m.branch)).toContain(
            aheadBranch
          );
          expect(git(tmpDir, ["show", `main:ahead-${slug}.txt`])).toContain(
            `feature-${slug}`
          );

          // Confirm zero stranded [testing] rows remain in SQLite and landed task is done
          const checkH = await openSharedQueueSession(tmpDir, storePath, {
            readOnly: true,
          });
          try {
            const testingLeft = await queryRows(checkH.session, [
              "query",
              [
                "work/merge_item",
                "?id",
                "?_b",
                "?_bs",
                "?_hs",
                "?_e",
                ["quote", "testing"],
              ],
            ]);
            expect(testingLeft).toEqual([]);
            const taskRows = await queryRows(checkH.session, [
              "query",
              [
                "work/task",
                ["quote", landedTaskId],
                "?_t",
                "?_m",
                "?status",
                "?_ts",
              ],
            ]);
            expect(taskRows[0]?.status).toBe("done");
          } finally {
            checkH.close();
          }
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "resolveSharedProjectDbPath isolates temp git repos from inherited LION_PROJECT_DB, healAccidentalBareWorktreeConfig respects genuine bare repos, and affected spawnAsync strips GIT_DIR",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), "lion-db-iso-"));
        const tempRepo = join(tmpRoot, `repo-${slug}`);
        const tempWt = join(tmpRoot, `wt-${slug}`);
        const bareRepo = join(tmpRoot, `bare-${slug}.git`);
        const savedDb = process.env.LION_PROJECT_DB;
        const savedGitDir = process.env.GIT_DIR;
        try {
          git(tmpRoot, ["init", "-b", "main", tempRepo]);
          git(tempRepo, ["config", "user.email", "test@lion.dev"]);
          git(tempRepo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(tempRepo, "f.txt"), "ok\n", "utf8");
          git(tempRepo, ["add", "-A"]);
          git(tempRepo, ["commit", "-m", "init"]);
          git(tempRepo, ["worktree", "add", "-b", `wt-${slug}`, tempWt]);
          git(tmpRoot, ["init", "--bare", bareRepo]);

          // 1. Inherited LION_PROJECT_DB pointing outside tempRepo MUST NOT hijack tempRepo or its worktree
          const liveFakeDb = join(REPOSITORY, ".git", "lion-project.sqlite");
          process.env.LION_PROJECT_DB = liveFakeDb;
          const tempDb = resolveSharedProjectDbPath(tempRepo);
          const tempWtDb = resolveSharedProjectDbPath(tempWt);
          const hostDb = resolveSharedProjectDbPath(REPOSITORY);
          expect(tempDb).not.toBe(liveFakeDb);
          expect(realpathSync(join(tempDb, ".."))).toBe(
            realpathSync(join(tempWtDb, ".."))
          );
          expect(hostDb).toBe(liveFakeDb);

          // Repo-local LION_PROJECT_DB override (e.g. proc-eval) IS honored
          const localEvalDb = join(tempRepo, ".lion-eval-db.sqlite");
          process.env.LION_PROJECT_DB = localEvalDb;
          expect(resolveSharedProjectDbPath(tempRepo)).toBe(localEvalDb);

          // 2. Accidental core.bare=true on working checkout auto-heals; genuine bare repo is untouched
          git(tempRepo, ["config", "core.bare", "true"]);
          expect(healAccidentalBareWorktreeConfig(tempRepo)).toBe(true);
          expect(git(tempRepo, ["config", "--get", "core.bare"])).toBe("false");
          expect(healAccidentalBareWorktreeConfig(tempRepo)).toBe(false);

          expect(healAccidentalBareWorktreeConfig(bareRepo)).toBe(false);
          expect(git(bareRepo, ["config", "--get", "core.bare"])).toBe("true");

          // 3. affected-modes spawnAsync strips leaked pre-commit GIT_DIR
          process.env.GIT_DIR = join(REPOSITORY, ".git");
          const spawnRes = await spawnAsync(
            "sh",
            ["-c", 'test -z "$GIT_DIR" && printf UNSET || printf SET'],
            tempRepo,
            true
          );
          expect(spawnRes.status).toBe(0);
          expect(spawnRes.output).toBe("UNSET");
        } finally {
          if (savedDb === undefined) {
            Reflect.deleteProperty(process.env, "LION_PROJECT_DB");
          } else {
            process.env.LION_PROJECT_DB = savedDb;
          }
          if (savedGitDir === undefined) {
            Reflect.deleteProperty(process.env, "GIT_DIR");
          } else {
            process.env.GIT_DIR = savedGitDir;
          }
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "withSharedQueueRetry serializes via .write.lock (reclaiming dead PIDs and waiting for live holders), runSpeculativeMergeCycle converts CAS-race commit throws into rejection/bisection without stranding [testing], and runWorkerPool isolates sibling slots via Promise.allSettled",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmpRoot = mkdtempSync(join(tmpdir(), "lion-wlock-iso-"));
        const storePath = join(tmpRoot, "project.sqlite");
        const writeLockPath = `${storePath}.write.lock`;
        try {
          // 1. Dead PID .write.lock is immediately reclaimed and cleaned up after write
          writeFileSync(
            writeLockPath,
            JSON.stringify({ pid: 999_999_999, startedAtMs: Date.now() }),
            "utf8"
          );
          const reclaimedVal = await withSharedQueueRetry(
            tmpRoot,
            storePath,
            async (h) => {
              expect(existsSync(writeLockPath)).toBe(true);
              await enqueueWorkTask(h.session, {
                blockedBy: [],
                createdAtMs: 1_700_000_000_000,
                id: `wlock-dead-${slug}`,
                magnitude: "S",
                title: `Dead-PID reclaim ${slug}`,
              });
              return "reclaimed-ok";
            }
          );
          expect(reclaimedVal).toBe("reclaimed-ok");
          expect(existsSync(writeLockPath)).toBe(false);

          // 2. Live PID .write.lock causes writer to wait cleanly until released
          writeFileSync(
            writeLockPath,
            JSON.stringify({ pid: process.pid, startedAtMs: Date.now() }),
            "utf8"
          );
          let releasedByOther = false;
          const releaseAfterTicks = async (): Promise<void> => {
            for (let tick = 0; tick < 8; tick += 1) {
              await new Promise<void>((r) => setImmediate(r));
            }
            releasedByOther = true;
            try {
              unlinkSync(writeLockPath);
            } catch {
              // ignore
            }
          };
          const releaser = releaseAfterTicks();
          const waitedVal = await withSharedQueueRetry(
            tmpRoot,
            storePath,
            () => {
              expect(releasedByOther).toBe(true);
              return Promise.resolve("waited-ok");
            }
          );
          await releaser;
          expect(waitedVal).toBe("waited-ok");
          expect(existsSync(writeLockPath)).toBe(false);

          // 3. Non-throwing onBatchMerged CAS-race failure: rejects single item & bisects multi-item batch without stranding [testing]
          const statuses: string[] = [];
          const rejectedEvents: string[] = [];
          const candA = {
            baseSha: "a0",
            branch: `worker/innocent-${slug}-e1`,
            epoch: 1,
            headSha: "a1",
            id: `mq-innocent-${slug}`,
            touchedPaths: [`a-${slug}.ts`],
          };
          const candB = {
            baseSha: "b0",
            branch: `worker/cas-race-${slug}-e1`,
            epoch: 1,
            headSha: "b1",
            id: `mq-cas-race-${slug}`,
            touchedPaths: [`b-${slug}.ts`],
          };
          const casCycle = await runSpeculativeMergeCycle(
            [candA, candB],
            () => Promise.resolve({ ok: true }),
            {
              currentWindow: 2,
              maxWindow: 2,
              onBatchMerged: (batch) => {
                if (batch.some((it) => it.id === candB.id)) {
                  return Promise.reject(
                    new Error(
                      `CAS-race re-validation failed for main: conflict on ${candB.branch}`
                    )
                  );
                }
                return Promise.resolve();
              },
              onItemRejected: (item, reason) => {
                rejectedEvents.push(`${item.id}:${reason}`);
                return Promise.resolve();
              },
              recordStatusOverride: (item, st) => {
                statuses.push(`${item.id}:${st}`);
                return Promise.resolve();
              },
            }
          );
          expect(casCycle.merged.map((m) => m.id)).toEqual([candA.id]);
          expect(casCycle.rejected.map((r) => r.item.id)).toEqual([candB.id]);
          expect(casCycle.rejected[0]?.reason).toContain("CAS-race");
          expect(casCycle.bisectionSteps).toBe(1);
          expect(rejectedEvents.length).toBe(1);
          expect(statuses.at(-1)).toBe(`${candB.id}:rejected`);

          // 4. runWorkerPool Promise.allSettled slot isolation: slot throwing never kills healthy sibling slot
          const repoDir = join(tmpRoot, `pool-repo-${slug}`);
          const poolStore = join(tmpRoot, `pool-${slug}.sqlite`);
          git(tmpRoot, ["init", "-b", "main", repoDir]);
          git(repoDir, ["config", "user.email", "test@lion.dev"]);
          git(repoDir, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repoDir, "init.txt"), "root\n", "utf8");
          git(repoDir, ["add", "-A"]);
          git(repoDir, ["commit", "-m", "chore: init"]);

          await withSharedQueueRetry(repoDir, poolStore, async (h) => {
            await enqueueWorkTask(h.session, {
              blockedBy: [],
              createdAtMs: 1_700_000_000_000,
              id: `slot-boom-${slug}`,
              magnitude: "S",
              title: `Failing slot task ${slug}`,
            });
            await enqueueWorkTask(h.session, {
              blockedBy: [],
              createdAtMs: 1_700_000_000_001,
              id: `slot-ok-${slug}`,
              magnitude: "S",
              title: `Healthy sibling task ${slug}`,
            });
          });

          let boomTriggered = false;
          const poolRep = await runWorkerPool({
            concurrency: 2,
            drainMergeQueue: false,
            executeTask: async (ctx) => {
              if (ctx.taskId === `slot-boom-${slug}`) {
                boomTriggered = true;
                throw new Error(`boom-${slug}`);
              }
              for (let tick = 0; tick < 50 && !boomTriggered; tick += 1) {
                await new Promise<void>((r) => setImmediate(r));
              }
              writeFileSync(
                join(ctx.worktreeDir, `ok-${slug}.txt`),
                `ok-${slug}\n`,
                "utf8"
              );
              return { ok: true, turns: 1 };
            },
            json: true,
            noDefaultValidate: true,
            once: true,
            repoRoot: repoDir,
            storePath: poolStore,
          });
          const okOutcome = poolRep.outcomes.find(
            (o) => o.taskId === `slot-ok-${slug}`
          );
          expect(okOutcome?.ok).toBe(true);
        } finally {
          rmSync(tmpRoot, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
