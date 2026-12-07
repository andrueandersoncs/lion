import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { LionRuntimeSession } from "@lionlang/cli/runtime";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { withSharedQueueRetry } from "../queue-cli.ts";
import { REPOSITORY } from "../sources.ts";
import {
  claimWorkTask,
  classifyClaimedTaskStall,
  DEFAULT_STALL_THRESHOLD_MS,
  DEFAULT_WORKER_PROGRESS_POST_INTERVAL_MS,
  enqueueWorkTask,
  isProgressSignalFresh,
  MAX_WORKER_PROGRESS_POSTS_PER_EPOCH,
  postBoardMessage,
  queryStalledTasks,
  recordWorkerHeartbeat,
  resolveWorkerHeartbeatTimestampMs,
  shouldEmitWorkerProgressPost,
} from "../work-queue.ts";
import { runWorkerPool } from "../worker-cli.ts";
import {
  computeRemainingFleetActiveCount,
  loadLiveFleetBriefingSection,
  pruneCompletedTasksFromFleetWorkers,
  pruneLiveFleetSnapshot,
  pruneLiveFleetStateOnExit,
  readLiveFleetSnapshot,
  recordLiveFleetWaveSnapshot,
  resolveLiveFleetStatePath,
  shouldRetainFleetWorkerOnExit,
} from "../worker-fleet-live.ts";

const WORK_QUEUE_ONTOLOGY = JSON.parse(
  readFileSync(join(REPOSITORY, "policy/work-queue.json"), "utf8")
) as unknown;

const PROJECT_DB_ONTOLOGY = JSON.parse(
  readFileSync(join(REPOSITORY, "policy/project-db.json"), "utf8")
) as unknown;

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const segArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,8}$/))
);

const gitIn = (cwd: string, args: readonly string[]): void => {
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
};

describe("Stall watchdog false-positive prevention and DuoDiscover Live Fleet exit cleanup", () => {
  it.prop(
    "pure stall watchdog, progress throttle, and fleet exit retention axioms + Lion proof/prove certificates hold universally",
    {
      activeCount: intBetween(0, 20),
      elapsedBeforeClaim: intBetween(1_000_000, 5_000_000),
      freshDelta: intBetween(0, 899_999),
      postsEmitted: intBetween(0, 24),
      prunedCount: intBetween(0, 25),
      staleDelta: intBetween(900_000, 3_000_000),
    },
    ({
      activeCount,
      elapsedBeforeClaim,
      freshDelta,
      postsEmitted,
      prunedCount,
      staleDelta,
    }) => {
      const createdAtMs = 1000;
      const claimMs = createdAtMs + elapsedBeforeClaim;
      const nowFresh = claimMs + freshDelta;
      const nowStale = claimMs + staleDelta;

      // Fresh active heartbeat suppresses false-positive no_progress_since_claim even for old queued tasks
      expect(
        isProgressSignalFresh(nowFresh, claimMs, DEFAULT_STALL_THRESHOLD_MS)
      ).toBe(true);
      expect(
        classifyClaimedTaskStall(
          nowFresh,
          createdAtMs,
          0,
          claimMs,
          true,
          false,
          DEFAULT_STALL_THRESHOLD_MS
        )
      ).toBe("");

      // Expired lease always takes precedence over heartbeat
      expect(
        classifyClaimedTaskStall(
          nowFresh,
          createdAtMs,
          0,
          claimMs,
          true,
          true,
          DEFAULT_STALL_THRESHOLD_MS
        )
      ).toBe("lease_expired");

      // Stopped or aged-out heartbeat exposes real stalls cleanly
      expect(
        classifyClaimedTaskStall(
          nowStale,
          createdAtMs,
          0,
          claimMs,
          true,
          false,
          DEFAULT_STALL_THRESHOLD_MS
        )
      ).toBe("no_progress_since_claim");
      expect(
        classifyClaimedTaskStall(
          nowFresh,
          createdAtMs,
          0,
          claimMs,
          false,
          false,
          DEFAULT_STALL_THRESHOLD_MS
        )
      ).toBe("no_progress_since_claim");

      // Heartbeat timestamp resolution tracks advancing agent steps and falls back to hbNow outside agent phase
      expect(resolveWorkerHeartbeatTimestampMs(nowFresh, claimMs, true)).toBe(
        claimMs
      );
      expect(resolveWorkerHeartbeatTimestampMs(nowFresh, claimMs, false)).toBe(
        nowFresh
      );
      expect(resolveWorkerHeartbeatTimestampMs(nowFresh, 0, true)).toBe(
        nowFresh
      );

      // Bounded progress board-post throttle enforces cap < 64 and requires advancing step
      expect(MAX_WORKER_PROGRESS_POSTS_PER_EPOCH).toBeLessThan(64);
      const canFirstPost = shouldEmitWorkerProgressPost(
        nowFresh,
        claimMs,
        0,
        postsEmitted,
        DEFAULT_WORKER_PROGRESS_POST_INTERVAL_MS,
        MAX_WORKER_PROGRESS_POSTS_PER_EPOCH
      );
      expect(canFirstPost).toBe(
        postsEmitted < MAX_WORKER_PROGRESS_POSTS_PER_EPOCH
      );
      // Never posts when step did not advance past lastPostMs
      expect(
        shouldEmitWorkerProgressPost(
          nowStale,
          claimMs,
          claimMs,
          0,
          DEFAULT_WORKER_PROGRESS_POST_INTERVAL_MS,
          MAX_WORKER_PROGRESS_POSTS_PER_EPOCH
        )
      ).toBe(false);

      // Fleet exit retention + conservation
      expect(shouldRetainFleetWorkerOnExit(false, false)).toBe(true);
      expect(shouldRetainFleetWorkerOnExit(true, false)).toBe(false);
      expect(shouldRetainFleetWorkerOnExit(false, true)).toBe(false);
      expect(shouldRetainFleetWorkerOnExit(true, true)).toBe(false);

      const rem = computeRemainingFleetActiveCount(activeCount, prunedCount);
      expect(rem).toBeGreaterThanOrEqual(0);
      expect(rem).toBeLessThanOrEqual(activeCount);
      if (prunedCount >= activeCount) {
        expect(rem).toBe(0);
      } else {
        expect(rem + prunedCount).toBe(activeCount);
      }

      // Live Lion proof/prove + proof/valid? kernel certificate for combined stall freshness & fleet exit conservation
      const certProg = [
        "begin",
        [
          "define",
          "cert",
          [
            "proof/prove",
            [
              "not",
              [
                "exists",
                ["?now", "?hb", "?thresh", "?act", "?pruned"],
                [
                  "and",
                  ["schema/fits?", "?now", "value/integer?"],
                  ["schema/fits?", "?hb", "value/integer?"],
                  ["schema/fits?", "?thresh", "value/integer?"],
                  ["schema/fits?", "?act", "value/integer?"],
                  ["schema/fits?", "?pruned", "value/integer?"],
                  ["number/greaterThan", "?thresh", 0],
                  ["number/greaterThan", "?hb", 0],
                  [
                    "number/lessThan",
                    ["number/subtract", "?now", "?hb"],
                    "?thresh",
                  ],
                  ["number/greaterThanOrEqualTo", "?act", 0],
                  ["number/greaterThanOrEqualTo", "?pruned", "?act"],
                  [
                    "or",
                    [
                      "number/greaterThanOrEqualTo",
                      ["number/subtract", "?now", "?hb"],
                      "?thresh",
                    ],
                    [
                      "not",
                      [
                        "=",
                        [
                          "cond",
                          [
                            ["number/greaterThanOrEqualTo", "?pruned", "?act"],
                            0,
                          ],
                          ["else", ["number/subtract", "?act", "?pruned"]],
                        ],
                        0,
                      ],
                    ],
                  ],
                ],
              ],
            ],
          ],
        ],
        [
          "boolean/and",
          ["=", ["object/get", "cert", ["quote", "proved"]], true],
          ["=", ["proof/valid?", "cert"], true],
        ],
      ];
      expect(Effect.runSync(run(certProg, stdlib))).toBe(true);
    },
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "policy/work-queue.json work/stalled_task suppresses false-positive no_progress_since_claim while active worker heartbeats advance and flags real stalls when frozen or stopped",
    {
      agentId: segArb,
      phase: Arbitrary.schema(Schema.Literals(["running", "validating"])),
      queueWaitMs: intBetween(1_000_000, 3_600_000),
      stepAdvanceMs: intBetween(10_000, 600_000),
    },
    ({ agentId, phase, queueWaitMs, stepAdvanceMs }) =>
      Effect.promise(async () => {
        const session = await Effect.runPromise(LionRuntimeSession.create({}));
        await Effect.runPromise(
          session.commit(["begin", PROJECT_DB_ONTOLOGY, WORK_QUEUE_ONTOLOGY])
        );

        const createdAtMs = 1000;
        const claimMs = createdAtMs + queueWaitMs;
        await enqueueWorkTask(session, {
          createdAtMs,
          id: "t-live-hb",
          magnitude: "M",
          title: "Long-queued task with live advancing worker",
        });
        const receipt = await claimWorkTask(session, {
          agentId,
          nowMs: claimMs,
          taskId: "t-live-hb",
          ttlMs: 3_600_000,
        });

        // 1. Live active worker heartbeat recorded on claim immediately prevents false-positive no_progress_since_claim
        await recordWorkerHeartbeat(session, {
          agentId,
          branch: "worker/t-live-hb-e1",
          epoch: receipt.epoch,
          phase,
          pid: process.pid,
          taskId: "t-live-hb",
          updatedAtMs: claimMs,
        });
        const rightAfterClaim = await queryStalledTasks(
          session,
          claimMs + 5000
        );
        expect(rightAfterClaim.some((s) => s.taskId === "t-live-hb")).toBe(
          false
        );

        // 2. Advancing NDJSON/heartbeat step keeps the task non-stalled across long runs (> 900_000ms since claim)
        const step2Ms = claimMs + stepAdvanceMs;
        await recordWorkerHeartbeat(session, {
          agentId,
          branch: "worker/t-live-hb-e1",
          epoch: receipt.epoch,
          phase,
          pid: process.pid,
          taskId: "t-live-hb",
          updatedAtMs: step2Ms,
        });
        const afterStepAdvance = await queryStalledTasks(
          session,
          step2Ms + 300_000
        );
        expect(afterStepAdvance.some((s) => s.taskId === "t-live-hb")).toBe(
          false
        );

        // 3. Even with an older board post, a fresh advancing heartbeat suppresses false-positive no_recent_progress
        await postBoardMessage(session, {
          author: agentId,
          body: "initial progress",
          createdMs: claimMs,
          kind: "status",
          postId: `p-init-${agentId}`,
          taskId: "t-live-hb",
        });
        const freshAfterOldPost = await queryStalledTasks(
          session,
          claimMs + 950_000
        );
        // Only fresh if step2Ms is within 900_000ms of claimMs + 950_000
        const expectedFresh = claimMs + 950_000 - step2Ms < 900_000;
        expect(freshAfterOldPost.some((s) => s.taskId === "t-live-hb")).toBe(
          !expectedFresh
        );

        // 4. When heartbeat stops advancing past threshold (900_000ms), watchdog flags real stall
        const frozenStalled = await queryStalledTasks(
          session,
          step2Ms + 905_000
        );
        expect(
          frozenStalled.some(
            (s) => s.taskId === "t-live-hb" && s.reason === "no_recent_progress"
          )
        ).toBe(true);

        // 5. Stopped heartbeat phase never suppresses a stall alert
        await recordWorkerHeartbeat(session, {
          agentId,
          branch: "worker/t-live-hb-e1",
          epoch: receipt.epoch,
          phase: "stopped",
          pid: process.pid,
          taskId: "t-live-hb",
          updatedAtMs: step2Ms + 904_000,
        });
        const stoppedStalled = await queryStalledTasks(
          session,
          step2Ms + 905_000
        );
        expect(stoppedStalled.some((s) => s.taskId === "t-live-hb")).toBe(true);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "DuoDiscover Live Fleet prunes completed/exited workers on worker exit, clears stale briefings, and keeps Mission Control fleetState clean",
    {
      slots: intBetween(2, 6),
      slug: segArb,
      wave: intBetween(1, 5),
    },
    ({ slots, slug, wave }) =>
      Effect.promise(async () => {
        const root = mkdtempSync(join(tmpdir(), "lion-fleet-prune-"));
        try {
          gitIn(root, ["init", "-b", "main"]);
          gitIn(root, ["config", "user.email", "test@lion.local"]);
          gitIn(root, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(root, "README.md"), "# test\n", "utf8");
          gitIn(root, ["add", "-A"]);
          gitIn(root, ["commit", "-m", "init"]);

          const taskDone = `task-done-${slug}`;
          const taskLive = `task-live-${slug}`;

          // Record an active wave with two workers
          const snap = recordLiveFleetWaveSnapshot(root, wave, slots, [
            {
              agentId: "worker-1",
              branch: `worker/${taskDone}-e1`,
              costUsd: 0.25,
              ok: true,
              taskId: taskDone,
              turns: 4,
            },
            {
              agentId: "worker-2",
              branch: `worker/${taskLive}-e1`,
              costUsd: 0.2,
              ok: true,
              taskId: taskLive,
              turns: 3,
            },
          ]);
          expect(snap.activeCount).toBe(2);

          // Pure worker pruning checks partition conservation
          const part = pruneCompletedTasksFromFleetWorkers(
            snap.workers,
            [taskDone],
            []
          );
          expect(part.activeWorkers.map((w) => w.targetPath)).toEqual([
            taskLive,
          ]);
          expect(part.prunedTaskIds).toEqual([taskDone]);
          expect(part.prunedWorkerIds).toEqual(["worker-1"]);

          // Read-only readLiveFleetSnapshot with completedTaskIds prunes in memory without mutating disk
          const readOnlyPruned = readLiveFleetSnapshot(root, undefined, [
            taskDone,
          ]);
          expect(readOnlyPruned?.activeCount).toBe(1);
          expect(readOnlyPruned?.completedTaskIds).toEqual([taskDone]);
          expect(readLiveFleetSnapshot(root)?.activeCount).toBe(2);

          // Partial exit prunes worker-1 + taskDone while retaining active worker-2
          const afterPartial = pruneLiveFleetStateOnExit(
            root,
            [taskDone],
            ["worker-1"]
          );
          expect(afterPartial?.activeCount).toBe(1);
          expect(afterPartial?.exited).toBe(false);
          expect(afterPartial?.completedTaskIds).toEqual([taskDone]);
          expect(afterPartial?.completedCount).toBe(1);
          expect(
            afterPartial?.plan.slotAllocations.every(
              (a) => a.targetPath !== taskDone
            )
          ).toBe(true);

          if (afterPartial === undefined) {
            throw new Error("Expected partial live fleet snapshot");
          }
          // Pure pruneLiveFleetSnapshot with remaining worker exited empties active fleet cleanly
          const afterAll = pruneLiveFleetSnapshot(
            afterPartial,
            [taskLive],
            ["worker-2"]
          );
          expect(afterAll.activeCount).toBe(0);
          expect(afterAll.exited).toBe(true);
          expect(afterAll.workers).toEqual([]);
          expect(afterAll.plan.activeWorkerIds).toEqual([]);
          expect(afterAll.plan.slotAllocations).toEqual([]);
          expect(afterAll.completedTaskIds).toEqual(
            [taskDone, taskLive].sort()
          );

          // End-to-end runWorkerPool exit prunes completed task & exited worker slots out of persisted fleet-state.json
          const storePath = join(root, ".git", "lion-project.sqlite");
          const poolTaskId = `pool-exit-${slug}`;
          await withSharedQueueRetry(root, storePath, async (h) => {
            await enqueueWorkTask(h.session, {
              createdAtMs: Date.now() - 1000,
              id: poolTaskId,
              magnitude: "S",
              title: `Pool exit cleanup ${slug}`,
            });
          });
          const poolRes = await runWorkerPool({
            concurrency: 1,
            drainMergeQueue: false,
            executeTask: ({ worktreeDir }) => {
              writeFileSync(
                join(worktreeDir, `${slug}.txt`),
                `done-${slug}\n`,
                "utf8"
              );
              return Promise.resolve({ ok: true, turns: 1 });
            },
            once: true,
            repoRoot: root,
            storePath,
            targetBranch: "main",
          });
          expect(poolRes.completed).toBe(1);

          const persistedAfterPool = readLiveFleetSnapshot(root, storePath);
          expect(persistedAfterPool).toBeDefined();
          expect(persistedAfterPool?.activeCount).toBe(0);
          expect(persistedAfterPool?.exited).toBe(true);
          expect(persistedAfterPool?.workers).toEqual([]);
          expect(persistedAfterPool?.completedTaskIds).toContain(poolTaskId);
          expect(
            loadLiveFleetBriefingSection(root, "worker-1", storePath)
          ).toBe("");
          expect(
            JSON.parse(
              readFileSync(resolveLiveFleetStatePath(root, storePath), "utf8")
            ).activeCount
          ).toBe(0);

          // Mission Control snapshot reflects clean zero-active fleet state
          const opsSnap = await collectOpsSnapshot({
            repoRoot: root,
            storePath,
          });
          expect(opsSnap.fleetState?.activeCount).toBe(0);
          expect(opsSnap.fleetState?.exited).toBe(true);
        } finally {
          rmSync(root, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
