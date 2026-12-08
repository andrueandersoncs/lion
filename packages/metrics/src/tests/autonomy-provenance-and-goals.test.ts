import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import {
  appendCoordAgentEvent,
  readCoordAgentEvents,
} from "../../../cli/src/agent-coord-sqlite.ts";
import { runContributors } from "../../../cli/src/hook-runner.ts";
import {
  approveTaskQa,
  collectOpsAlignmentSnapshot,
  failTaskQa,
} from "../ops-alignment.ts";
import {
  canSpawnPostLandingTask,
  clampOpsPage,
  clampOpsPageSize,
  computeAlignedAutonomyIndexPct,
  computeFirstPassQaPct,
  computeOpsPageEnd,
  computeOpsPageStart,
  computeOpsTotalPages,
  isCompleteTaskProvenance,
  shouldBackfillTaskProvenance,
  shouldTriggerQaFixTask,
} from "../ops-autonomy-kernel.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { reconcileOpsZeroClickAutonomyTick } from "../ops-zero-click-autonomy.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { backfillMissingTaskProvenanceOnSession } from "../work-provenance.ts";
import {
  claimWorkTask,
  DEFAULT_AUTONOMY_GOALS,
  enqueueWorkTask,
  ensureDefaultAutonomyGoals,
  markWorkTaskMerging,
  queryTaskProvenance,
  queryWorkFeatureWiring,
  queryWorkGoalFeedback,
  queryWorkGoals,
  queryWorkMetricSamples,
  queryWorkQaArtifacts,
  recordWorkFeatureWiring,
  recordWorkGoalFeedback,
  recordWorkMetricSample,
  recordWorkQaArtifact,
  settleMergeItemAndTaskAtomic,
  upsertWorkGoal,
  type WorkTaskOriginKind,
} from "../work-queue.ts";
import {
  bootstrapSqliteQueueFromFacts,
  querySqliteTaskProvenance,
} from "../work-queue-sqlite.ts";
import { formatActiveGoalsPromptBlock } from "../worker-cli-helpers.ts";

const intBetween = (min: number, max: number) =>
  Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(min),
    Schema.isLessThanOrEqualTo(max)
  );

const slugArb = Schema.String.check(
  Schema.isMinLength(2),
  Schema.isMaxLength(14),
  Schema.isPattern(/^[a-z0-9]+$/)
);

const originKindArb = Schema.Literals([
  "human",
  "research",
  "followup",
  "cleanup",
  "wire_up",
  "qa_capture",
  "qa_fix",
  "reconcile",
  "goal_optimization",
  "metric_hill_climb",
  "self_eval",
  "policy_ceiling",
  "alignment_eval",
]);

describe("ops-autonomy-kernel & WAL provenance/goals/QA-media/agent-events", () => {
  it.prop(
    "pagination bounds, Aligned Autonomy Index honesty/bounds/monotonicity/100-equivalence, and loop-free post-landing gates hold universally",
    {
      a: intBetween(-5, 110),
      alreadyExists: Schema.Boolean,
      b: intBetween(-5, 110),
      c: intBetween(-5, 110),
      d: intBetween(-5, 110),
      derived: Schema.Boolean,
      page: intBetween(-5, 50),
      pageSize: intBetween(-5, 200),
      passed: Schema.Boolean,
      total: intBetween(-2, 500),
    },
    ({ a, alreadyExists, b, c, d, derived, page, pageSize, passed, total }) => {
      const sz = clampOpsPageSize(pageSize);
      expect(sz).toBeGreaterThanOrEqual(5);
      expect(sz).toBeLessThanOrEqual(100);

      const tp = computeOpsTotalPages(total, pageSize);
      expect(tp).toBeGreaterThanOrEqual(1);
      const clampedPage = clampOpsPage(page, tp);
      expect(clampedPage).toBeGreaterThanOrEqual(1);
      expect(clampedPage).toBeLessThanOrEqual(tp);

      const start = computeOpsPageStart(page, pageSize, total);
      const end = computeOpsPageEnd(page, pageSize, total);
      const safeTotal = Math.max(0, total);
      expect(start).toBeGreaterThanOrEqual(0);
      expect(end).toBeGreaterThanOrEqual(start);
      expect(end).toBeLessThanOrEqual(safeTotal);
      expect(end - start).toBeLessThanOrEqual(sz);

      const idx = computeAlignedAutonomyIndexPct(a, b, c, d);
      if (a < 0 || b < 0 || c < 0 || d < 0) {
        expect(idx).toBe(-1);
      } else {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThanOrEqual(100);
        expect(idx === 100).toBe(a >= 100 && b >= 100 && c >= 100 && d >= 100);
        // Monotonicity: raising any dimension never decreases the score
        expect(
          computeAlignedAutonomyIndexPct(a + 1, b, c, d)
        ).toBeGreaterThanOrEqual(idx);
        expect(
          computeAlignedAutonomyIndexPct(a, b + 1, c, d)
        ).toBeGreaterThanOrEqual(idx);
      }

      expect(canSpawnPostLandingTask(derived, alreadyExists)).toBe(
        !(derived || alreadyExists)
      );
      expect(shouldTriggerQaFixTask(passed, alreadyExists)).toBe(
        !(passed || alreadyExists)
      );
      expect(isCompleteTaskProvenance(true, true, true, true)).toBe(true);
      expect(isCompleteTaskProvenance(true, false, true, true)).toBe(false);

      const fpQa = computeFirstPassQaPct(a, b);
      if (b <= 0) {
        expect(fpQa).toBe(-1);
      } else {
        expect(fpQa).toBeGreaterThanOrEqual(0);
        expect(fpQa).toBeLessThanOrEqual(100);
        expect(fpQa === 100).toBe(a >= b);
      }
      expect(shouldBackfillTaskProvenance(alreadyExists, derived)).toBe(
        !alreadyExists && derived
      );
    },
    { arbitrary: { runs: 80 } }
  );

  it.effect.prop(
    "enqueueWorkTask persists work/task_provenance, goals/feedback/QA-artifacts/feature-wiring survive WAL reopen, and hook-runner logs live agent events",
    {
      originKind: originKindArb,
      slug: slugArb,
      targetVal: intBetween(50, 100),
    },
    ({ originKind, slug, targetVal }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-prov-${slug}-`));
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          const handle = await openSharedQueueSession(tmp, storePath);
          try {
            const taskId = `task-${slug}`;
            await enqueueWorkTask(handle.session, {
              createdAtMs: 1_700_000_000_000,
              id: taskId,
              magnitude: "M",
              provenance: {
                enqueuedBy: "test-conductor",
                goalId: "aligned-autonomy-100",
                originKind: originKind as WorkTaskOriginKind,
                originRef: `ref-${slug}`,
                rationale: `Hill-climb autonomy via ${slug}`,
              },
              title: `Implement ${slug}`,
            });

            // Invalid provenance fails closed
            await expect(
              enqueueWorkTask(handle.session, {
                id: `bad-${slug}`,
                magnitude: "S",
                provenance: {
                  enqueuedBy: "",
                  originKind: "human",
                  originRef: "x",
                  rationale: "y",
                },
                title: "Bad provenance",
              })
            ).rejects.toThrow("Invalid work/task_provenance");

            await ensureDefaultAutonomyGoals(handle.session);
            await upsertWorkGoal(handle.session, {
              direction: "up",
              goalId: `goal-${slug}`,
              kind: "custom",
              metricName: `metric_${slug}`,
              targetValue: targetVal,
              title: `Custom goal ${slug}`,
            });
            await recordWorkMetricSample(handle.session, {
              metricName: `metric_${slug}`,
              sampleId: `samp-${slug}`,
              source: "test",
              unit: "%",
              value: Math.max(0, targetVal - 5),
            });
            await recordWorkGoalFeedback(handle.session, {
              action: "adjust_target",
              goalId: `goal-${slug}`,
              note: `Raise bar for ${slug}`,
              targetOverride: 100,
            });
            await recordWorkQaArtifact(handle.session, {
              artifactId: `qa-${slug}`,
              commitSha: "abc1234",
              epoch: 1,
              kind: "video",
              passed: true,
              relFile: `qa-${slug}.webm`,
              summary: "Playwright QA passed",
              taskId,
            });
            await recordWorkFeatureWiring(handle.session, {
              agentsMdWired: true,
              area: "metrics",
              dogfoodStatus: "active",
              featureId: `feat-${slug}`,
              opsWired: true,
            });
          } finally {
            handle.close();
          }

          // Reopen read-only and verify lossless WAL persistence
          const ro = await openSharedQueueSession(tmp, storePath, {
            readOnly: true,
          });
          try {
            const provs = await queryTaskProvenance(ro.session);
            const match = provs.find((p) => p.taskId === `task-${slug}`);
            expect(match?.originKind).toBe(originKind);
            expect(match?.originRef).toBe(`ref-${slug}`);
            expect(match?.goalId).toBe("aligned-autonomy-100");

            const goals = await queryWorkGoals(ro.session);
            expect(goals.length).toBeGreaterThanOrEqual(
              DEFAULT_AUTONOMY_GOALS.length + 1
            );
            const custom = goals.find((g) => g.goalId === `goal-${slug}`);
            expect(custom?.targetValue).toBe(100);

            const samples = await queryWorkMetricSamples(ro.session);
            expect(samples.some((s) => s.sampleId === `samp-${slug}`)).toBe(
              true
            );

            const fbs = await queryWorkGoalFeedback(ro.session);
            expect(fbs.some((f) => f.goalId === `goal-${slug}`)).toBe(true);

            const promptBlock = formatActiveGoalsPromptBlock(goals, fbs);
            expect(promptBlock).toContain(`goal-${slug}`);
            expect(promptBlock).toContain(`Raise bar for ${slug}`);

            const arts = await queryWorkQaArtifacts(ro.session);
            expect(
              arts.some((a) => a.artifactId === `qa-${slug}` && a.passed)
            ).toBe(true);

            const wiring = await queryWorkFeatureWiring(ro.session);
            expect(
              wiring.some(
                (w) =>
                  w.featureId === `feat-${slug}` &&
                  w.opsWired &&
                  w.agentsMdWired
              )
            ).toBe(true);
          } finally {
            ro.close();
          }

          // Verify live lion_agent_events via appendCoordAgentEvent + hook-runner
          appendCoordAgentEvent(storePath, {
            agentId: `worker:${slug}`,
            branch: "main",
            detail: `Running ${slug}`,
            eventKind: "worker_start",
            host: "worker",
            pathOrTool: "worker-cli",
            taskId: `task-${slug}`,
          });
          const prevEnv = process.env.LION_BOARD_DB;
          process.env.LION_BOARD_DB = storePath;
          try {
            await runContributors({
              cwd: tmp,
              event: "PostToolUse",
              host: "antigravity",
              payload: { tool_name: "edit_file" },
              persistSession: false,
              sessionId: `sess-${slug}`,
            });
          } finally {
            if (prevEnv === undefined) {
              process.env.LION_BOARD_DB = undefined;
            } else {
              process.env.LION_BOARD_DB = prevEnv;
            }
          }
          const events = readCoordAgentEvents(storePath, 50);
          expect(
            events.some(
              (e) =>
                e.eventKind === "worker_start" && e.taskId === `task-${slug}`
            )
          ).toBe(true);
          expect(
            events.some(
              (e) =>
                e.eventKind === "PostToolUse" &&
                e.agentId.includes(`sess-${slug}`)
            )
          ).toBe(true);
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "aligned-autonomy-100 fixes: per-task first-pass QA ignores lease retry epochs, autonomyRatePct uses landed alignment rate, enqueue mirrors SQLite provenance, and zero-click tick backfills legacy unattributed tasks to 100% closure",
    {
      openBacklog: intBetween(1, 3),
      retryEpoch: intBetween(2, 4),
      slug: slugArb,
    },
    ({ openBacklog, retryEpoch, slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-aa100-${slug}-`));
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          const handle = await openSharedQueueSession(tmp, storePath);
          const legacyFollowupId = `followup-legacy-${slug}`;
          const legacyResId = `res-legacy-${slug}`;
          const uiRetryPassId = `ui-retry-${slug}`;
          const uiFailThenPassId = `ui-failpass-${slug}`;
          const autoDoneId = `auto-done-${slug}`;
          try {
            // 1. Seed legacy pre-provenance tasks directly in work/task (no work/task_provenance)
            await Effect.runPromise(
              handle.session.commit([
                "fact",
                [
                  "work/task",
                  ["quote", legacyFollowupId],
                  ["quote", `Legacy followup ${slug}`],
                  ["quote", "S"],
                  ["quote", "done"],
                  1_700_000_000_000,
                ],
                [
                  "work/task",
                  ["quote", legacyResId],
                  ["quote", `Legacy research ${slug}`],
                  ["quote", "M"],
                  ["quote", "done"],
                  1_700_000_000_100,
                ],
              ])
            );
            bootstrapSqliteQueueFromFacts(
              storePath,
              handle.session.database.facts
            );

            // Legacy bootstrap rows have empty rationale and MUST NOT be counted as complete SQLite provenance
            expect(querySqliteTaskProvenance(storePath)).toEqual([]);

            // 2. Enqueue new task via enqueueWorkTask -> must mirror full provenance into lion_work_tasks
            await enqueueWorkTask(handle.session, {
              createdAtMs: 1_700_000_001_000,
              id: autoDoneId,
              magnitude: "S",
              provenance: {
                enqueuedBy: "property-test",
                goalId: "aligned-autonomy-100",
                originKind: "human",
                originRef: `ref-${slug}`,
                rationale: `Verify SQLite provenance mirror for ${slug}`,
              },
              title: `Auto done task ${slug}`,
            });
            const sqProvsAfterEnq = querySqliteTaskProvenance(storePath);
            const mirrored = sqProvsAfterEnq.find(
              (p) => p.taskId === autoDoneId
            );
            expect(mirrored?.enqueuedBy).toBe("property-test");
            expect(mirrored?.originKind).toBe("human");
            expect(mirrored?.rationale).toContain(slug);

            // Land autoDoneId automatically (no manual QA)
            const cAuto = await claimWorkTask(handle.session, {
              agentId: "worker-1",
              nowMs: 1_700_000_001_100,
              taskId: autoDoneId,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(handle.session, {
              agentId: "worker-1",
              epoch: cAuto.epoch,
              taskId: autoDoneId,
            });
            await settleMergeItemAndTaskAtomic(handle.session, {
              baseSha: "111111",
              branch: `worker/${autoDoneId}-e${cAuto.epoch}`,
              epoch: cAuto.epoch,
              headSha: "222222",
              id: `mq-${autoDoneId}-e${cAuto.epoch}`,
              outcome: "merged",
              qaSurface: "internal",
              qaTouchedSummary: "Internal",
              requiresManualQa: false,
            });

            // 3. Add open backlog tasks (must NOT drag down landed autonomyRatePct)
            for (let i = 0; i < openBacklog; i += 1) {
              await enqueueWorkTask(handle.session, {
                createdAtMs: 1_700_000_002_000 + i * 100,
                id: `open-backlog-${slug}-${i}`,
                magnitude: "S",
                provenance: {
                  enqueuedBy: "property-test",
                  goalId: "aligned-autonomy-100",
                  originKind: "human",
                  originRef: `open-${i}`,
                  rationale: `Backlog task ${i}`,
                },
                title: `Open backlog ${slug} ${i}`,
              });
            }

            // 4. UI task that retried worker lease to retryEpoch >= 2 BEFORE QA, then passes on FIRST QA review
            await enqueueWorkTask(handle.session, {
              createdAtMs: 1_700_000_003_000,
              id: uiRetryPassId,
              magnitude: "S",
              provenance: {
                enqueuedBy: "property-test",
                goalId: "first-pass-qa-100",
                originKind: "human",
                originRef: uiRetryPassId,
                rationale: `Lease retry before QA ${slug}`,
              },
              title: `UI retry pass ${slug}`,
            });
            let claimEpoch = 0;
            for (let r = 0; r < retryEpoch; r += 1) {
              const c = await claimWorkTask(handle.session, {
                agentId: `worker-r${r}`,
                nowMs: 1_700_000_003_100 + r * 100_000,
                taskId: uiRetryPassId,
                ttlMs: 1000,
              });
              claimEpoch = c.epoch;
            }
            expect(claimEpoch).toBeGreaterThanOrEqual(2);
            await markWorkTaskMerging(handle.session, {
              agentId: `worker-r${retryEpoch - 1}`,
              epoch: claimEpoch,
              taskId: uiRetryPassId,
            });
            await settleMergeItemAndTaskAtomic(handle.session, {
              baseSha: "333333",
              branch: `worker/${uiRetryPassId}-e${claimEpoch}`,
              epoch: claimEpoch,
              headSha: "444444",
              id: `mq-${uiRetryPassId}-e${claimEpoch}`,
              outcome: "merged",
              qaSurface: "ui",
              qaTouchedSummary: "packages/metrics/ops/app.lion.json",
              requiresManualQa: true,
            });
            await approveTaskQa(
              handle.session,
              uiRetryPassId,
              `Approved on first QA pass despite worker lease epoch ${claimEpoch}`
            );

            // Check alignment with ONLY uiRetryPassId reviewed -> firstPassQaPct MUST be 100!
            const alignSingle = await collectOpsAlignmentSnapshot(
              handle.session,
              [
                { id: legacyFollowupId, status: "done", title: "Legacy" },
                { id: legacyResId, status: "done", title: "Legacy res" },
                { id: autoDoneId, status: "done", title: "Auto" },
                { id: uiRetryPassId, status: "done", title: "UI retry" },
              ],
              [],
              []
            );
            expect(alignSingle.firstPassQaPct).toBe(100);

            // 5. Second UI task that FAILS QA on first review, then passes on second review -> 1 of 2 = 50%
            await enqueueWorkTask(handle.session, {
              createdAtMs: 1_700_000_004_000,
              id: uiFailThenPassId,
              magnitude: "S",
              provenance: {
                enqueuedBy: "property-test",
                goalId: "first-pass-qa-100",
                originKind: "human",
                originRef: uiFailThenPassId,
                rationale: `Fail then pass QA ${slug}`,
              },
              title: `UI fail then pass ${slug}`,
            });
            const cf1 = await claimWorkTask(handle.session, {
              agentId: "worker-f1",
              nowMs: 1_700_000_004_100,
              taskId: uiFailThenPassId,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(handle.session, {
              agentId: "worker-f1",
              epoch: cf1.epoch,
              taskId: uiFailThenPassId,
            });
            await settleMergeItemAndTaskAtomic(handle.session, {
              baseSha: "555555",
              branch: `worker/${uiFailThenPassId}-e${cf1.epoch}`,
              epoch: cf1.epoch,
              headSha: "666666",
              id: `mq-${uiFailThenPassId}-e${cf1.epoch}`,
              outcome: "merged",
              qaSurface: "ui",
              qaTouchedSummary: "packages/metrics/ops/app.lion.json",
              requiresManualQa: true,
            });
            await failTaskQa(
              handle.session,
              uiFailThenPassId,
              "defect_regression",
              "First QA pass failed"
            );
            const cf2 = await claimWorkTask(handle.session, {
              agentId: "worker-f2",
              nowMs: 1_700_000_005_000,
              taskId: uiFailThenPassId,
              ttlMs: 60_000,
            });
            await markWorkTaskMerging(handle.session, {
              agentId: "worker-f2",
              epoch: cf2.epoch,
              taskId: uiFailThenPassId,
            });
            await settleMergeItemAndTaskAtomic(handle.session, {
              baseSha: "777777",
              branch: `worker/${uiFailThenPassId}-e${cf2.epoch}`,
              epoch: cf2.epoch,
              headSha: "888888",
              id: `mq-${uiFailThenPassId}-e${cf2.epoch}`,
              outcome: "merged",
              qaSurface: "ui",
              qaTouchedSummary: "packages/metrics/ops/app.lion.json",
              requiresManualQa: true,
            });
            await approveTaskQa(
              handle.session,
              uiFailThenPassId,
              "Second QA pass aligned"
            );
          } finally {
            handle.close();
          }

          // 6. Snapshot BEFORE zero-click backfill:
          // - firstPassQaPct = 50 (uiRetryPassId passed first try despite epoch>=2; uiFailThenPassId failed first try)
          // - autonomyRatePct = alignment.autonomyRatePct (3 autoDone / 5 landed = 60, NOT 5 done / (5 + openBacklog))
          // - zeroPromptClosurePct < 100 (2 legacy tasks lack provenance)
          const snapBefore = await collectOpsSnapshot({
            includeRoadmap: false,
            repoRoot: tmp,
            storePath,
          });
          expect(snapBefore.alignment?.firstPassQaPct).toBe(50);
          expect(snapBefore.autonomyData?.dimensions.firstPassQaPct).toBe(50);
          expect(snapBefore.autonomyData?.dimensions.autonomyRatePct).toBe(
            snapBefore.alignment?.autonomyRatePct
          );
          expect(
            snapBefore.autonomyData?.dimensions.zeroPromptClosurePct ?? 100
          ).toBeLessThan(100);

          // 7. Zero-click conductor tick backfills missing legacy provenance idempotently
          const tick1 = await reconcileOpsZeroClickAutonomyTick(
            tmp,
            storePath,
            snapBefore,
            Date.now(),
            true
          );
          expect(tick1.backfilledProvenanceTasks).toContain(legacyFollowupId);
          expect(tick1.backfilledProvenanceTasks).toContain(legacyResId);

          // Verify SQLite and Datalog both hold inferred provenance for legacy tasks
          const sqProvsAfterBf = querySqliteTaskProvenance(storePath);
          expect(
            sqProvsAfterBf.find((p) => p.taskId === legacyFollowupId)
              ?.originKind
          ).toBe("followup");
          expect(
            sqProvsAfterBf.find((p) => p.taskId === legacyResId)?.originKind
          ).toBe("research");

          // Snapshot AFTER backfill: zeroPromptClosurePct === 100 and alignedAutonomyIndexPct improved!
          const snapAfter = await collectOpsSnapshot({
            includeRoadmap: false,
            repoRoot: tmp,
            storePath,
          });
          expect(snapAfter.autonomyData?.dimensions.zeroPromptClosurePct).toBe(
            100
          );
          expect(
            snapAfter.autonomyData?.alignedAutonomyIndexPct ?? 0
          ).toBeGreaterThan(
            snapBefore.autonomyData?.alignedAutonomyIndexPct ?? 0
          );

          // Repeat backfill is strictly idempotent (0 new rows)
          const h2 = await openSharedQueueSession(tmp, storePath);
          try {
            const repeatBf = await backfillMissingTaskProvenanceOnSession(
              h2.session,
              snapAfter.tasks,
              storePath
            );
            expect(repeatBf).toEqual([]);
          } finally {
            h2.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
