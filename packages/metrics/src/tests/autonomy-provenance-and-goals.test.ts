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
import { collectOpsAutonomyData } from "../ops-autonomy-data.ts";
import {
  canSpawnPostLandingTask,
  clampOpsPage,
  clampOpsPageSize,
  computeAlignedAutonomyIndexPct,
  computeOpsPageEnd,
  computeOpsPageStart,
  computeOpsTotalPages,
  computeZeroPromptClosurePct,
  isCompleteTaskProvenance,
  shouldBackfillTaskProvenance,
  shouldTriggerQaFixTask,
} from "../ops-autonomy-kernel.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { reconcileOpsZeroClickAutonomyTick } from "../ops-zero-click-autonomy.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  backfillMissingTaskProvenance,
  DEFAULT_AUTONOMY_GOALS,
  enqueueWorkTask,
  ensureDefaultAutonomyGoals,
  inferDefaultTaskProvenance,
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
  upsertWorkGoal,
  type WorkTaskOriginKind,
} from "../work-queue.ts";
import { bootstrapSqliteQueueFromFacts } from "../work-queue-sqlite.ts";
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

      // Honest Zero-Prompt Closure percentage & backfill predicate invariants
      const closurePct = computeZeroPromptClosurePct(total, a);
      expect(closurePct).toBeGreaterThanOrEqual(0);
      expect(closurePct).toBeLessThanOrEqual(100);
      expect(closurePct === 100).toBe(total <= 0 || a >= total);
      expect(computeZeroPromptClosurePct(total, a + 1)).toBeGreaterThanOrEqual(
        closurePct
      );
      expect(shouldBackfillTaskProvenance(total, a)).toBe(
        total > 0 && a < total
      );
      expect(shouldBackfillTaskProvenance(total, a)).toBe(closurePct < 100);
    },
    { arbitrary: { runs: 80 } }
  );

  it.prop(
    "inferDefaultTaskProvenance accurately classifies every autonomous task prefix and handles empty titles safely",
    { slug: slugArb },
    ({ slug }) => {
      const cases: readonly [string, WorkTaskOriginKind, string][] = [
        [`followup-${slug}`, "followup", "zero-prompt-closure-100"],
        [`cleanup-${slug}`, "cleanup", "zero-prompt-closure-100"],
        [`wire-${slug}`, "wire_up", "zero-prompt-closure-100"],
        [`qa-capture-${slug}`, "qa_capture", "zero-prompt-closure-100"],
        [`qa-fix-${slug}`, "qa_fix", "first-pass-qa-100"],
        [`reconcile-${slug}`, "reconcile", "aligned-autonomy-100"],
        [`res-${slug}`, "research", "aligned-autonomy-100"],
        [`research-${slug}`, "research", "aligned-autonomy-100"],
        [
          `fix-alignment-regression-${slug}`,
          "alignment_eval",
          "intent-alignment-100",
        ],
        [`fix-ceiling-${slug}`, "policy_ceiling", "zero-agent-friction"],
        [`fix-eval-regression-${slug}`, "self_eval", "aligned-autonomy-100"],
        [`fix-async-verify-${slug}`, "async_verify", "main-async-verify-100"],
        [`speed-${slug}`, "metric_hill_climb", "iteration-speed-fast"],
        [`consolidate-${slug}`, "metric_hill_climb", "power-density-100"],
        [`hill-${slug}`, "goal_optimization", "aligned-autonomy-100"],
        [`goal-${slug}`, "metric_hill_climb", "aligned-autonomy-100"],
        [`custom-${slug}`, "human", "aligned-autonomy-100"],
      ];
      for (const [taskId, expectedKind, expectedGoal] of cases) {
        const prov = inferDefaultTaskProvenance(taskId, "   ");
        expect(prov.originKind).toBe(expectedKind);
        expect(prov.goalId).toBe(expectedGoal);
        expect(prov.rationale).toBe(taskId);
        expect(prov.enqueuedBy.length).toBeGreaterThan(0);
      }
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "reconcileOpsZeroClickAutonomyTick automatically backfills legacy unattributed work/task rows to 100% zero_prompt_closure_pct, mirrors provenance to SQLite, and is strictly idempotent",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-zpc-${slug}-`));
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          const handle = await openSharedQueueSession(tmp, storePath);
          try {
            await ensureDefaultAutonomyGoals(handle.session);
            // Seed 5 legacy work/task facts directly (simulating pre-provenance history)
            const t0 = 1_700_000_000_000;
            await Effect.runPromise(
              handle.session.commit([
                "fact",
                [
                  "work/task",
                  ["quote", `followup-${slug}`],
                  ["quote", `Legacy followup ${slug}`],
                  ["quote", "S"],
                  ["quote", "done"],
                  t0,
                ],
                [
                  "work/task",
                  ["quote", `res-${slug}`],
                  ["quote", `Legacy research ${slug}`],
                  ["quote", "M"],
                  ["quote", "done"],
                  t0 + 1,
                ],
                [
                  "work/task",
                  ["quote", `fix-alignment-regression-${slug}`],
                  ["quote", `Legacy alignment ${slug}`],
                  ["quote", "M"],
                  ["quote", "open"],
                  t0 + 2,
                ],
                [
                  "work/task",
                  ["quote", `fix-ceiling-${slug}`],
                  ["quote", `Legacy ceiling ${slug}`],
                  ["quote", "M"],
                  ["quote", "open"],
                  t0 + 3,
                ],
                [
                  "work/task",
                  ["quote", `speed-${slug}`],
                  ["quote", `Legacy speed ${slug}`],
                  ["quote", "M"],
                  ["quote", "done"],
                  t0 + 4,
                ],
              ])
            );
            // Bootstrap SQLite mirror before backfill (legacy rows start as human/bootstrap)
            bootstrapSqliteQueueFromFacts(
              storePath,
              handle.session.database.facts
            );
            // Enqueue 1 new task via enqueueWorkTask (must persist provenance in both WAL + SQLite)
            await enqueueWorkTask(handle.session, {
              createdAtMs: t0 + 5,
              id: `wire-${slug}`,
              magnitude: "S",
              provenance: {
                enqueuedBy: "post-landing-conductor",
                goalId: "zero-prompt-closure-100",
                originKind: "wire_up",
                originRef: `parent-${slug}`,
                rationale: `Wire ${slug} into Mission Control`,
              },
              title: `Wire ${slug}`,
            });

            // Before backfill: 1/6 tasks attributed -> honestly floor(100/6) = 16% (no derived double-counting!)
            const before = await collectOpsAutonomyData(
              handle.session,
              storePath,
              {
                agentFrictionCount: 0,
                completedTasks: 3,
                firstPassQaPct: 100,
                intentAlignmentPct: 100,
                totalTasks: 6,
              },
              tmp
            );
            expect(before.dimensions.zeroPromptClosurePct).toBe(16);
          } finally {
            handle.close();
          }

          // Zero-click conductor tick automatically backfills all 5 legacy tasks and suppresses redundant hill-climb
          const snap = await collectOpsSnapshot({ repoRoot: tmp, storePath });
          const tick = await reconcileOpsZeroClickAutonomyTick(
            tmp,
            storePath,
            snap,
            Date.now(),
            true
          );
          expect(tick.backfilledProvenanceTasks?.length).toBe(5);
          expect(
            tick.enqueuedGoalTasks.some((id) =>
              id.startsWith("hill-zero-prompt-closure")
            )
          ).toBe(false);

          // After backfill: 6/6 tasks attributed -> 100% zero_prompt_closure_pct + idempotent re-run
          const afterH = await openSharedQueueSession(tmp, storePath);
          try {
            const after = await collectOpsAutonomyData(
              afterH.session,
              storePath,
              {
                agentFrictionCount: 0,
                completedTasks: 6,
                firstPassQaPct: 100,
                intentAlignmentPct: 100,
                totalTasks: 6,
              },
              tmp
            );
            expect(after.dimensions.zeroPromptClosurePct).toBe(100);
            expect(after.alignedAutonomyIndexPct).toBe(100);
            expect(after.dimensions.derivedClosureTasks).toBe(2);

            const revBefore = afterH.session.revision;
            const second = await backfillMissingTaskProvenance(afterH.session);
            expect(second.backfilledCount).toBe(0);
            expect(second.backfilledTaskIds).toEqual([]);
            expect(afterH.session.revision).toBe(revBefore);
          } finally {
            afterH.close();
          }

          // Verify operational SQLite lion_work_tasks mirrored exact provenance for both backfilled & enqueued tasks
          const { DatabaseSync } = await import("node:sqlite");
          const db = new DatabaseSync(storePath, { readOnly: true });
          try {
            const rows = db
              .prepare(
                "SELECT task_id, origin_kind, goal_id, enqueued_by FROM lion_work_tasks"
              )
              .all() as unknown as readonly {
              readonly enqueued_by: string;
              readonly goal_id: string;
              readonly origin_kind: string;
              readonly task_id: string;
            }[];
            const byId = new Map(rows.map((r) => [r.task_id, r]));
            expect(byId.get(`wire-${slug}`)?.origin_kind).toBe("wire_up");
            expect(byId.get(`wire-${slug}`)?.enqueued_by).toBe(
              "post-landing-conductor"
            );
            expect(byId.get(`followup-${slug}`)?.origin_kind).toBe("followup");
            expect(byId.get(`followup-${slug}`)?.goal_id).toBe(
              "zero-prompt-closure-100"
            );
            expect(
              byId.get(`fix-alignment-regression-${slug}`)?.origin_kind
            ).toBe("alignment_eval");
            expect(byId.get(`fix-ceiling-${slug}`)?.origin_kind).toBe(
              "policy_ceiling"
            );
            expect(byId.get(`speed-${slug}`)?.origin_kind).toBe(
              "metric_hill_climb"
            );
          } finally {
            db.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 3 } }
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
});
