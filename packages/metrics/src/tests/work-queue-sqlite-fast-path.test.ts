import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { parseOpsArgs } from "../../ops.ts";
import { parseWorkerArgs } from "../../worker.ts";
import { cleanGitEnv } from "../git-env.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { buildSelectiveBatchRegenCmd } from "../regen.ts";
import {
  claimWorkTask,
  enqueueWorkTask,
  recordWorkerHeartbeat,
} from "../work-queue.ts";
import {
  bootstrapSqliteQueueFromFacts,
  canMutateSqliteLeaseEpoch,
  claimNextSqliteWorkTask,
  completeSqliteWorkTask,
  enqueueSqliteMergeItem,
  hasSqliteOperationalQueueBootstrapped,
  isSqliteTaskClaimableStatus,
  markSqliteWorkTaskMerging,
  nextSqliteClaimEpoch,
  querySqliteQueueSnapshot,
  recordSqliteWorkHeartbeat,
  releaseSqliteWorkLease,
  renewSqliteWorkLease,
  reopenSqliteWorkTaskForRetry,
  settleSqliteMergeItem,
  shouldRunIsolatedSlotProcesses,
  upsertSqliteWorkTask,
} from "../work-queue-sqlite.ts";
import { DEFAULT_WORKER_VALIDATE_CMD, runWorkerPool } from "../worker-cli.ts";
import {
  buildWorkerPrompt,
  DEFAULT_FAST_WORKER_VALIDATE_CMD,
} from "../worker-cli-helpers.ts";

const slugArb = Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/));
const intArb = Schema.Int.check(Schema.isBetween({ maximum: 16, minimum: -2 }));

const git = (cwd: string, args: readonly string[]): string =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
  }).trim();

describe("Option A: <1ms SQLite operational queue, code-and-tests fast path, selective regen, and isolated OS worker processes", () => {
  it.prop(
    "SQLite operational queue kernel laws, fast-path CLI defaults, and selective regen hold universally",
    {
      concurrency: intArb,
      epoch: intArb,
      isChild: Schema.Boolean,
      leaseExpired: Schema.Boolean,
      slug: slugArb,
    },
    ({ concurrency, epoch, isChild, leaseExpired, slug }) => {
      // Claimability predicate
      expect(isSqliteTaskClaimableStatus("open", leaseExpired)).toBe(true);
      expect(isSqliteTaskClaimableStatus("claimed", leaseExpired)).toBe(
        leaseExpired
      );
      expect(isSqliteTaskClaimableStatus("merging", true)).toBe(false);
      expect(isSqliteTaskClaimableStatus("done", true)).toBe(false);
      expect(isSqliteTaskClaimableStatus("quarantined", true)).toBe(false);

      // Monotonic fencing epoch
      const nextEp = nextSqliteClaimEpoch(epoch);
      expect(nextEp).toBeGreaterThanOrEqual(1);
      if (epoch >= 0) {
        expect(nextEp).toBeGreaterThan(epoch);
      }

      // Lease mutation fencing
      expect(
        canMutateSqliteLeaseEpoch(nextEp, nextEp, `w-${slug}`, `w-${slug}`)
      ).toBe(true);
      expect(
        canMutateSqliteLeaseEpoch(nextEp, nextEp + 1, `w-${slug}`, `w-${slug}`)
      ).toBe(false);
      expect(
        canMutateSqliteLeaseEpoch(nextEp, nextEp, `w-${slug}`, `other-${slug}`)
      ).toBe(false);

      // Process isolation predicate
      expect(
        shouldRunIsolatedSlotProcesses(concurrency, isChild, false, false)
      ).toBe(concurrency > 1 && !isChild);
      expect(
        shouldRunIsolatedSlotProcesses(concurrency, false, true, false)
      ).toBe(false);
      expect(
        shouldRunIsolatedSlotProcesses(concurrency, false, false, true)
      ).toBe(false);

      // Fast-path CLI & prompt defaults
      const defWorker = parseWorkerArgs([]);
      expect(defWorker.strictProcedure).toBe(false);
      expect(defWorker.slotChild).toBe(false);
      expect(defWorker.unknownFlags).toEqual([]);
      expect(parseWorkerArgs(["--strict-procedure"]).strictProcedure).toBe(
        true
      );
      expect(parseWorkerArgs(["--slot-child"]).slotChild).toBe(true);
      expect(DEFAULT_WORKER_VALIDATE_CMD).toBe(
        DEFAULT_FAST_WORKER_VALIDATE_CMD
      );

      const fastPrompt = buildWorkerPrompt(
        `task-${slug}`,
        `Implement ${slug}`,
        "worker-1",
        1,
        `worker/task-${slug}-e1`,
        "M"
      );
      expect(fastPrompt).toContain("Fast code-and-tests workflow:");
      expect(fastPrompt).toContain("Do NOT spend turns creating blog posts");
      expect(fastPrompt).not.toContain("Full Lion Procedure");

      const strictPrompt = buildWorkerPrompt(
        `task-${slug}`,
        `Implement ${slug}`,
        "worker-1",
        1,
        `worker/task-${slug}-e1`,
        "M",
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        true
      );
      expect(strictPrompt).toContain("Strict Procedure deliverables");

      // Selective batch regen skips 3-minute history write & docs when untouched
      expect(
        buildSelectiveBatchRegenCmd(false, [
          `packages/metrics/src/tests/${slug}.test.ts`,
        ])
      ).toBe("");
      const specOnly = buildSelectiveBatchRegenCmd(false, [
        `specs/metrics/${slug}.lion.json`,
      ]);
      expect(specOnly).toContain("bun run extract --changed");
      expect(specOnly).not.toContain("bun run history write");
      expect(specOnly).not.toContain("bun run docs");

      const withHistory = buildSelectiveBatchRegenCmd(false, [
        `history/notes/${slug}.json`,
      ]);
      expect(withHistory).toBe("bun run history write");

      // Ops CLI parses cleanly
      expect(parseOpsArgs(["--port", "3040"]).unknownFlags).toEqual([]);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "SQLite operational queue executes atomic FIFO claim, scope lock exclusion, fenced renewal, merge handoff, and settlement without touching lion_objects",
    {
      slug: slugArb,
    },
    ({ slug }) =>
      Effect.sync(() => {
        const dir = mkdtempSync(join(tmpdir(), "lion-sq-ops-"));
        const storePath = join(dir, "lion-project.sqlite");
        try {
          expect(hasSqliteOperationalQueueBootstrapped(storePath)).toBe(false);
          const t0 = 1_700_000_000_000;
          upsertSqliteWorkTask(storePath, {
            createdAtMs: t0 + 10,
            id: `t-newer-${slug}`,
            magnitude: "S",
            title: `Newer task [scope:write:packages/metrics/src/${slug}.ts]`,
          });
          upsertSqliteWorkTask(storePath, {
            createdAtMs: t0 + 1,
            id: `t-older-${slug}`,
            magnitude: "M",
            title: `Older task [scope:write:packages/metrics/src/${slug}.ts]`,
          });
          upsertSqliteWorkTask(storePath, {
            blockedBy: [`t-older-${slug}`],
            createdAtMs: t0,
            id: `t-blocked-${slug}`,
            magnitude: "S",
            title: "Blocked on older task",
          });
          expect(hasSqliteOperationalQueueBootstrapped(storePath)).toBe(true);

          // Claim 1: oldest unblocked wins (t-older)
          const c1 = claimNextSqliteWorkTask(storePath, {
            agentId: "worker-1",
            nowMs: t0 + 100,
            pid: process.pid,
            ttlMs: 30_000,
          });
          expect(c1?.taskId).toBe(`t-older-${slug}`);
          expect(c1?.epoch).toBe(1);

          // Claim 2: t-newer conflicts on scope lock & t-blocked is blocked -> undefined
          const c2 = claimNextSqliteWorkTask(storePath, {
            agentId: "worker-2",
            nowMs: t0 + 200,
            pid: process.pid,
            ttlMs: 30_000,
          });
          expect(c2).toBeUndefined();

          // Wrong epoch or wrong agent cannot renew
          expect(
            renewSqliteWorkLease(storePath, {
              agentId: "worker-2",
              epoch: 1,
              nowMs: t0 + 300,
              taskId: `t-older-${slug}`,
              ttlMs: 30_000,
            })
          ).toBe(false);
          expect(
            renewSqliteWorkLease(storePath, {
              agentId: "worker-1",
              epoch: 1,
              nowMs: t0 + 300,
              phase: "validating",
              taskId: `t-older-${slug}`,
              ttlMs: 30_000,
            })
          ).toBe(true);
          recordSqliteWorkHeartbeat(storePath, {
            agentId: "worker-1",
            branch: `worker/t-older-${slug}-e1`,
            epoch: 1,
            phase: "validating",
            pid: process.pid,
            taskId: `t-older-${slug}`,
            updatedAtMs: t0 + 350,
          });

          // Mark merging atomically enqueues merge item and clears active lease
          markSqliteWorkTaskMerging(storePath, {
            agentId: "worker-1",
            baseSha: "aaa111",
            branch: `worker/t-older-${slug}-e1`,
            epoch: 1,
            headSha: "bbb222",
            nowMs: t0 + 400,
            taskId: `t-older-${slug}`,
          });
          const midSnap = querySqliteQueueSnapshot(storePath, t0 + 450);
          expect(
            midSnap.mergeItems.some(
              (m) =>
                m.branch === `worker/t-older-${slug}-e1` &&
                m.status === "queued"
            )
          ).toBe(true);

          // Settle merge item as merged -> marks t-older done and unblocks t-blocked!
          settleSqliteMergeItem(storePath, {
            baseSha: "aaa111",
            branch: `worker/t-older-${slug}-e1`,
            epoch: 1,
            headSha: "bbb222",
            id: `mq-t-older-${slug}-e1`,
            nowMs: t0 + 500,
            outcome: "merged",
            taskId: `t-older-${slug}`,
          });
          const c3 = claimNextSqliteWorkTask(storePath, {
            agentId: "worker-2",
            nowMs: t0 + 600,
            pid: process.pid,
            ttlMs: 30_000,
          });
          expect(c3?.taskId).toBe(`t-blocked-${slug}`);
          expect(
            releaseSqliteWorkLease(
              storePath,
              `t-blocked-${slug}`,
              "worker-2",
              1,
              t0 + 650
            )
          ).toBe(true);
          reopenSqliteWorkTaskForRetry(
            storePath,
            `t-blocked-${slug}`,
            t0 + 700
          );
          const reopenedSnap = querySqliteQueueSnapshot(storePath, t0 + 710);
          expect(
            reopenedSnap.tasks.find((t) => t.id === `t-blocked-${slug}`)?.status
          ).toBe("open");
          completeSqliteWorkTask(storePath, `t-newer-${slug}`, t0 + 750);
          enqueueSqliteMergeItem(storePath, {
            baseSha: "aaa",
            branch: `worker/extra-${slug}-e1`,
            epoch: 1,
            headSha: "ccc",
            id: `mq-extra-${slug}-e1`,
            status: "queued",
          });

          // Bootstrap from legacy facts map preserves existing rows via INSERT OR IGNORE
          const facts = new Map<string, Map<string, readonly unknown[]>>([
            [
              "work/task",
              new Map([
                [
                  "k1",
                  [`t-legacy-${slug}`, "Legacy journal task", "S", "open", t0],
                ],
              ]),
            ],
          ]);
          const imp = bootstrapSqliteQueueFromFacts(storePath, facts, t0 + 800);
          expect(imp.importedTasks).toBe(1);
          const finalSnap = querySqliteQueueSnapshot(storePath, t0 + 850);
          expect(finalSnap.tasks.some((t) => t.id === `t-legacy-${slug}`)).toBe(
            true
          );
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 5 } }
  );

  it.effect(
    "multi-slot real worker pool spawns isolated OS child processes per slot and lands both branches cleanly",
    () =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-isolated-slots-"));
        const repoDir = join(dir, "repo");
        const storePath = join(dir, "lion-project.sqlite");
        try {
          execFileSync("mkdir", ["-p", repoDir]);
          git(repoDir, ["init", "-b", "main"]);
          git(repoDir, ["config", "user.email", "qa@lionlang.dev"]);
          git(repoDir, ["config", "user.name", "Lion QA"]);
          writeFileSync(join(repoDir, "README.md"), "# test\n", "utf8");
          git(repoDir, ["add", "-A"]);
          git(repoDir, ["commit", "-m", "chore: init"]);

          const now = Date.now();
          upsertSqliteWorkTask(storePath, {
            createdAtMs: now - 20,
            id: "iso-task-a",
            magnitude: "S",
            title: "Write file a",
          });
          upsertSqliteWorkTask(storePath, {
            createdAtMs: now - 10,
            id: "iso-task-b",
            magnitude: "S",
            title: "Write file b",
          });

          const report = await runWorkerPool({
            autoPush: false,
            concurrency: 2,
            customCmd:
              'echo "pid=$$ task=$LION_TASK_ID" > "out-$LION_TASK_ID.txt"',
            drainMergeQueue: false,
            noDefaultValidate: true,
            once: true,
            repoRoot: repoDir,
            runner: "cmd",
            storePath,
            targetBranch: "main",
            workerPrefix: "iso",
          });
          expect(report.completed).toBe(2);
          expect(report.failed).toBe(0);
          expect(report.outcomes.map((o) => o.taskId).sort()).toEqual([
            "iso-task-a",
            "iso-task-b",
          ]);
          const snap = querySqliteQueueSnapshot(storePath, Date.now());
          expect(
            snap.mergeItems.filter((m) => m.status === "queued").length
          ).toBe(2);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      })
  );

  it.effect.prop(
    "collectOpsSnapshot reports live SQLite workers even when legacy lion_objects has an expired lease and dead heartbeat at the same epoch",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), `lion-ops-ghost-${slug}-`));
        const repoDir = join(dir, "repo");
        const storePath = join(dir, "project.sqlite");
        try {
          git(dir, ["init", "-b", "main", repoDir]);
          git(repoDir, ["config", "user.email", "test@lionlang.dev"]);
          git(repoDir, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repoDir, "README.md"), "init\n", "utf8");
          git(repoDir, ["add", "README.md"]);
          git(repoDir, ["commit", "-m", "init"]);

          const taskId = `ghost-${slug}`;
          const now = Date.now();
          const h = await openSharedQueueSession(repoDir, storePath);
          try {
            await enqueueWorkTask(h.session, {
              createdAtMs: now - 600_000,
              id: taskId,
              magnitude: "S",
              title: `Ghost test ${slug}`,
            });
            // Legacy lion_objects has an expired lease at epoch 1 and a dead-PID heartbeat at epoch 2
            await claimWorkTask(h.session, {
              agentId: "old-dead-worker",
              nowMs: now - 500_000,
              taskId,
              ttlMs: 1000,
            });
            await recordWorkerHeartbeat(h.session, {
              agentId: "old-dead-worker",
              branch: `worker/${taskId}-e2`,
              epoch: 2,
              phase: "running",
              pid: 999_999,
              taskId,
              updatedAtMs: now - 400_000,
            });
          } finally {
            h.close();
          }

          // SQLite operational queue claims the task with our live process.pid
          const claimed = claimNextSqliteWorkTask(storePath, {
            agentId: "worker-1",
            nowMs: now,
            pid: process.pid,
            taskId,
            ttlMs: 300_000,
          });
          expect(claimed?.taskId).toBe(taskId);
          expect(claimed?.epoch).toBeGreaterThanOrEqual(2);

          const snap = await collectOpsSnapshot({
            repoRoot: repoDir,
            storePath,
          });
          const live = snap.liveWorkers.find((w) => w.taskId === taskId);
          expect(live).toBeDefined();
          expect(live?.pid).toBe(process.pid);
          expect(live?.alive).toBe(true);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
