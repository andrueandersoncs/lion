import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import {
  clearAgentObservations,
  queryStaleObservations,
  recordFileObservation,
} from "../mcp-repo.ts";
import {
  frictionEventDedupKey,
  isActiveAgentFrictionEvent,
  isDigitString,
  isFailureAttemptFrictionCategory,
  parseFrictionEventEpochStr,
  parseFrictionEventTaskId,
  stripFrictionEventPrefix,
} from "../ops-autonomy-kernel.ts";
import {
  collectOpsSnapshot,
  countActiveAgentFriction,
  type OpsTaskItem,
} from "../ops-snapshot.ts";
import { openSharedQueueSession, withSharedQueueRetry } from "../queue-cli.ts";
import {
  completeMergedWorkTask,
  enqueueWorkTask,
  queryRows,
  recordWorkFriction,
  reopenWorkTaskForContinuousRetry,
} from "../work-queue.ts";
import { runWorkerPool } from "../worker-cli.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const segArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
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

const makeTaskItem = (id: string, status: string): OpsTaskItem => ({
  blockedBy: [],
  createdAt: 1000,
  hasExpiredLease: false,
  id,
  isBlocked: false,
  isClaimable: status === "open",
  leaseAgent: undefined,
  leaseEpoch: undefined,
  magnitude: "M",
  status,
  title: id,
});

describe("structural agent friction elimination (zero-agent-friction)", () => {
  it.prop(
    "active friction kernel accurately parses task IDs (including nested -e segments), excludes done/human/retired-quarantine rows, and collapses duplicate failure attempt pairs",
    {
      epoch: intBetween(1, 25),
      partA: segArb,
      partB: segArb,
      status: Schema.Literals([
        "open",
        "claimed",
        "merging",
        "awaiting_qa",
        "quarantined",
        "done",
        "",
      ]),
    },
    ({ epoch, partA, partB, status }) => {
      const taskId = `${partA}-e${partB}`;
      const reopenId = `fr-reopen-${taskId}-e${epoch}`;
      const failId = `fr-${taskId}-e${epoch}`;
      const bounceId = `fr-bounce-${taskId}-e${epoch}`;
      const staleId = `stale-${taskId}-e${epoch}`;
      const quarantineId = `fr-quarantine-${taskId}-e${epoch}`;

      expect(stripFrictionEventPrefix(reopenId)).toBe(`${taskId}-e${epoch}`);
      expect(stripFrictionEventPrefix("custom-event")).toBe("");
      expect(isDigitString(String(epoch))).toBe(true);
      expect(isDigitString("")).toBe(false);
      expect(isDigitString(`${epoch}a`)).toBe(false);

      for (const id of [reopenId, failId, bounceId, staleId, quarantineId]) {
        expect(parseFrictionEventTaskId(id)).toBe(taskId);
        expect(parseFrictionEventEpochStr(id)).toBe(String(epoch));
      }
      expect(parseFrictionEventTaskId(`fr-${partA}-1`)).toBe("");

      // Duplicate reopen + worker-failure/procedure-missing collapse to the same key
      expect(isFailureAttemptFrictionCategory("task-retrying")).toBe(true);
      expect(isFailureAttemptFrictionCategory("worker-failure")).toBe(true);
      expect(isFailureAttemptFrictionCategory("worker-bounce")).toBe(false);
      expect(frictionEventDedupKey(reopenId, "task-retrying")).toBe(
        frictionEventDedupKey(failId, "worker-failure")
      );
      expect(frictionEventDedupKey(reopenId, "task-reopened")).toBe(
        frictionEventDedupKey(failId, "procedure-missing")
      );
      expect(frictionEventDedupKey(failId, "worker-failure")).not.toBe(
        frictionEventDedupKey(`fr-${taskId}-e${epoch + 1}`, "worker-failure")
      );
      expect(frictionEventDedupKey(bounceId, "worker-bounce")).toBe(bounceId);
      expect(frictionEventDedupKey(staleId, "stale-observation")).toBe(staleId);

      // Active predicate honesty
      expect(
        isActiveAgentFrictionEvent("human", "worker-failure", status)
      ).toBe(false);
      expect(
        isActiveAgentFrictionEvent("agent", "worker-failure", "done")
      ).toBe(false);
      expect(
        isActiveAgentFrictionEvent("agent", "task-quarantined", status)
      ).toBe(status === "quarantined");
      expect(
        isActiveAgentFrictionEvent("agent", "worker-failure", status)
      ).toBe(status !== "done");

      // countActiveAgentFriction deduplicates pairs and drops done/retired rows
      const rows = [
        { category: "task-retrying", id: reopenId, source: "agent" },
        { category: "worker-failure", id: failId, source: "agent" },
        { category: "worker-bounce", id: bounceId, source: "agent" },
        { category: "task-quarantined", id: quarantineId, source: "agent" },
        {
          category: "worker-failure",
          id: `fr-human-${partA}-e1`,
          source: "human",
        },
      ];
      const count = countActiveAgentFriction(rows, [
        makeTaskItem(taskId, status),
      ]);
      if (status === "done") {
        expect(count).toBe(0);
      } else if (status === "quarantined") {
        // 1 collapsed failure + 1 bounce + 1 active quarantine
        expect(count).toBe(3);
      } else {
        // 1 collapsed failure + 1 bounce (retired quarantine excluded)
        expect(count).toBe(2);
      }
    }
  );

  it.effect.prop(
    "clearAgentObservations eliminates zombie stale-observation leaks across sequential worker waves on the same slot",
    {
      seed: segArb,
    },
    ({ seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-zero-fric-obs-"));
        const repoRoot = join(tmp, "repo");
        const storePath = join(tmp, "shared.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repoRoot]);
          git(repoRoot, ["config", "user.email", "worker@lion.dev"]);
          git(repoRoot, ["config", "user.name", "Lion Worker"]);
          writeFileSync(join(repoRoot, "watched.txt"), "v1\n", "utf8");
          writeFileSync(join(repoRoot, "wave2.txt"), "w1\n", "utf8");
          git(repoRoot, ["add", "watched.txt", "wave2.txt"]);
          git(repoRoot, ["commit", "-m", "init"]);

          const setup = await openSharedQueueSession(repoRoot, storePath);
          try {
            // Seed a pre-existing zombie observation from an earlier task for the same worker slot
            await Effect.runPromise(
              recordFileObservation(
                setup.session,
                `slot-${seed}-1`,
                "wave2.txt",
                repoRoot,
                1
              )
            );
            await enqueueWorkTask(setup.session, {
              createdAtMs: 1000,
              id: `wave1-${seed}`,
              magnitude: "S",
              title: "Wave 1 [scope:write:watched.txt]",
            });
            await enqueueWorkTask(setup.session, {
              createdAtMs: 2000,
              id: `wave2-${seed}`,
              magnitude: "XS",
              title: "Wave 2 [scope:write:wave2.txt]",
            });
          } finally {
            setup.close();
          }
          // Mutate wave2.txt BEFORE wave 1 even claims so the seeded zombie observation is stale
          writeFileSync(join(repoRoot, "wave2.txt"), "w2\n", "utf8");

          const report = await runWorkerPool({
            clockNowMs: 3000,
            concurrency: 1,
            drainMergeQueue: false,
            executeTask: ({ taskId, worktreeDir }) => {
              if (taskId === `wave1-${seed}`) {
                // Legitimate mid-flight change to wave1's own observed file
                writeFileSync(join(repoRoot, "watched.txt"), "v2\n", "utf8");
              }
              writeFileSync(join(worktreeDir, `${taskId}.out`), "ok\n", "utf8");
              return Promise.resolve({ ok: true, turns: 2 });
            },
            maxTasks: 2,
            repoRoot,
            storePath,
            targetBranch: "main",
            ttlMs: 30_000,
            workerPrefix: `slot-${seed}`,
          });

          const w1 = report.outcomes.find((o) => o.taskId === `wave1-${seed}`);
          const w2 = report.outcomes.find((o) => o.taskId === `wave2-${seed}`);
          // Wave 1 caught its own mid-flight staleness, NOT the prior zombie wave2.txt observation
          expect(w1?.stalePaths).toEqual(["watched.txt"]);
          // Wave 2 had ZERO phantom stale-observation leak from wave 1's watched.txt
          expect(w2?.stalePaths).toEqual([]);

          const verify = await openSharedQueueSession(repoRoot, storePath);
          try {
            const remainingStale = await Effect.runPromise(
              queryStaleObservations(verify.session, repoRoot)
            );
            expect(
              remainingStale.filter((s) => s.agentId === `slot-${seed}-1`)
            ).toEqual([]);
            const retractedAgain = await Effect.runPromise(
              clearAgentObservations(verify.session, `slot-${seed}-1`)
            );
            expect(retractedAgain).toBe(0);
          } finally {
            verify.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "worker failures record a single canonical friction event (no reopen+failure double-count) and collectOpsSnapshot agent_friction_count drops to 0 once tasks complete",
    {
      seed: segArb,
    },
    ({ seed }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), "lion-zero-fric-fail-"));
        const repoRoot = join(tmp, "repo");
        const storePath = join(tmp, "shared.sqlite");
        const taskId = `fail-${seed}`;
        try {
          git(tmp, ["init", "-b", "main", repoRoot]);
          git(repoRoot, ["config", "user.email", "worker@lion.dev"]);
          git(repoRoot, ["config", "user.name", "Lion Worker"]);
          writeFileSync(join(repoRoot, "README.md"), "init\n", "utf8");
          git(repoRoot, ["add", "README.md"]);
          git(repoRoot, ["commit", "-m", "init"]);

          const setup = await openSharedQueueSession(repoRoot, storePath);
          try {
            await enqueueWorkTask(setup.session, {
              createdAtMs: 1000,
              id: taskId,
              magnitude: "M",
              title: "Failing task",
            });
          } finally {
            setup.close();
          }

          await runWorkerPool({
            clockNowMs: 2000,
            concurrency: 1,
            drainMergeQueue: false,
            executeTask: () =>
              Promise.resolve({
                error: "tests-failed:boom",
                ok: false,
                turns: 4,
              }),
            once: true,
            repoRoot,
            storePath,
            targetBranch: "main",
            ttlMs: 30_000,
            workerPrefix: `wf-${seed}`,
          });

          // Verify exactly 1 friction event was emitted (not 2: no duplicate fr-reopen + fr-)
          const check = await openSharedQueueSession(repoRoot, storePath);
          try {
            const rows = await queryRows(check.session, [
              "query",
              [
                "work/friction_event",
                "?id",
                "?agent",
                "?source",
                "?category",
                "?summary",
                "?turn",
              ],
            ]);
            const taskRows = rows.filter((r) =>
              String(r.id ?? "").includes(taskId)
            );
            expect(taskRows).toHaveLength(1);
            expect(taskRows[0]?.id).toBe(`fr-${taskId}-e1`);
            expect(taskRows[0]?.category).toBe("worker-failure");

            // Direct reopenWorkTaskForContinuousRetry still records friction by default
            await reopenWorkTaskForContinuousRetry(check.session, {
              agentId: "merge-queue",
              epoch: 1,
              reason: "merge-conflict",
              taskId,
            });
            // Also record a retired task-quarantined row on the same open task
            await recordWorkFriction(check.session, {
              agentId: "worker-1",
              category: "task-quarantined",
              id: `fr-quarantine-${taskId}-e1`,
              source: "agent",
              summary: "legacy-quarantine",
              turn: 1,
            });
          } finally {
            check.close();
          }

          // While task is open, snapshot deduplicates fr- + fr-reopen- to 1 and excludes retired quarantine
          const snapOpen = await collectOpsSnapshot({
            includeRoadmap: false,
            processes: [],
            repoRoot,
            storePath,
          });
          const goalOpen = snapOpen.autonomyData?.goals.find(
            (g) => g.goalId === "zero-agent-friction"
          );
          expect(goalOpen?.currentValue).toBe(1);
          // Full audit trail remains preserved
          expect(snapOpen.frictionEvents.length).toBe(3);

          // Once the task completes (done), live agent_friction_count converges to 0 while audit history stays intact
          await withSharedQueueRetry(
            repoRoot,
            storePath,
            async ({ session }) => {
              await completeMergedWorkTask(session, taskId);
            }
          );
          const snapDone = await collectOpsSnapshot({
            includeRoadmap: false,
            processes: [],
            repoRoot,
            storePath,
          });
          const goalDone = snapDone.autonomyData?.goals.find(
            (g) => g.goalId === "zero-agent-friction"
          );
          expect(goalDone?.currentValue).toBe(0);
          expect(snapDone.frictionEvents.length).toBe(3);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
