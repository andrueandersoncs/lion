import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { appendCoordIterationTimingsBatch } from "@lionlang/cli/runtime";
import { Effect, Schema } from "effect";
import { cleanGitEnv } from "../git-env.ts";
import { readIterationSpeedSummary } from "../iteration-speed-telemetry.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import {
  AUTONOMOUS_CHORE_BUTTON_ACTIONS,
  classifyOpsButtonActionType,
  DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS,
  HUMAN_INTENT_BUTTON_ACTIONS,
  READONLY_NAV_BUTTON_ACTIONS,
  reconcileOpsZeroClickAutonomyTick,
  resolveEffectiveAutoDrainFailures,
  shouldAutoCaptureQaVideo,
  shouldAutoDispatchInboxResearch,
  shouldAutoHillClimbGoal,
  shouldAutoResetAutoDrainBreaker,
} from "../ops-zero-click-autonomy.ts";
import {
  ALLOWED_UI_BUTTON_ACTIONS,
  collectZeroClickAutonomyAtoms,
  FORBIDDEN_CHORE_BUTTON_ACTIONS,
} from "../policy/zero-click-autonomy.ts";
import {
  enqueueVelocityBottleneckTasksOnSession,
  shouldAutoRequeueVelocityBottleneck,
} from "../post-landing-closure.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { queryTaskProvenance } from "../work-provenance.ts";
import {
  enqueueMergeItem,
  ensureDefaultAutonomyGoals,
  queryRows,
} from "../work-queue.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../../../..");

const intBetween = (min: number, max: number) =>
  Schema.Number.check(
    Schema.isInt(),
    Schema.isGreaterThanOrEqualTo(min),
    Schema.isLessThanOrEqualTo(max)
  );

const slugArb = Schema.String.check(
  Schema.isMinLength(2),
  Schema.isMaxLength(12),
  Schema.isPattern(/^[a-z0-9]+$/)
);

const git = (cwd: string, args: readonly string[]) =>
  execFileSync("git", [...args], {
    cwd,
    encoding: "utf8",
    env: cleanGitEnv(),
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

describe("Zero-Click Autonomous Mission Control: zero chore buttons & 100% autonomous Conductor loops", () => {
  it.prop(
    "kernel predicates enforce zero-click post-done velocity re-triggering, lagging goal hill-climbing, QA auto-capture, breaker auto-recovery, and immediate inbox research dispatch",
    {
      active: Schema.Boolean,
      alreadyTried: Schema.Boolean,
      awaitingQa: Schema.Boolean,
      cur: intBetween(-5, 110),
      elapsedMs: intBetween(0, 600_000),
      fastFails: intBetween(0, 6),
      fresh: Schema.Boolean,
      goalActive: Schema.Boolean,
      hasGoalTask: Schema.Boolean,
      hasVideo: Schema.Boolean,
      inboxCount: intBetween(0, 5),
      p50: intBetween(0, 300_000),
      runningRes: intBetween(0, 2),
      score: intBetween(-5, 105),
      share: intBetween(0, 100),
      spent: intBetween(0, 2000),
      tgt: intBetween(0, 100),
    },
    ({
      active,
      alreadyTried,
      awaitingQa,
      cur,
      elapsedMs,
      fastFails,
      fresh,
      goalActive,
      hasGoalTask,
      hasVideo,
      inboxCount,
      p50,
      runningRes,
      score,
      share,
      spent,
      tgt,
    }) => {
      expect(
        shouldAutoRequeueVelocityBottleneck(score, share, p50, active, fresh)
      ).toBe(
        !active &&
          fresh &&
          score >= 0 &&
          score < 85 &&
          share >= 25 &&
          p50 >= 10_000
      );

      expect(
        shouldAutoHillClimbGoal(goalActive, 1, cur, tgt, hasGoalTask)
      ).toBe(goalActive && !hasGoalTask && cur >= 0 && cur < tgt);
      expect(
        shouldAutoHillClimbGoal(goalActive, -1, cur, tgt, hasGoalTask)
      ).toBe(goalActive && !hasGoalTask && cur >= 0 && cur > tgt);

      expect(shouldAutoCaptureQaVideo(awaitingQa, hasVideo, alreadyTried)).toBe(
        awaitingQa && !hasVideo && !alreadyTried
      );

      const shouldReset = shouldAutoResetAutoDrainBreaker(
        fastFails,
        3,
        elapsedMs,
        DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS
      );
      expect(shouldReset).toBe(
        fastFails >= 3 && elapsedMs >= DEFAULT_AUTO_DRAIN_RECOVERY_COOLDOWN_MS
      );
      expect(
        resolveEffectiveAutoDrainFailures(
          fastFails,
          3,
          1_000_000,
          1_000_000 + elapsedMs
        )
      ).toBe(shouldReset ? 0 : fastFails);

      expect(
        shouldAutoDispatchInboxResearch(
          inboxCount,
          runningRes,
          spent,
          1200,
          spent,
          5000
        )
      ).toBe(inboxCount > 0 && runningRes <= 0 && spent < 1200 && spent < 5000);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "reconcileOpsZeroClickAutonomyTick automatically re-triggers velocity after completion, hill-climbs lagging goals, queues live orphans, and prunes dead branches & closed merge items with zero clicks",
    { slug: slugArb },
    ({ slug }) =>
      Effect.promise(async () => {
        const tmp = mkdtempSync(join(tmpdir(), `lion-zc-${slug}-`));
        const repo = join(tmp, "repo");
        const storePath = join(tmp, "lion-project.sqlite");
        try {
          git(tmp, ["init", "-b", "main", repo]);
          git(repo, ["config", "user.email", "test@lion.dev"]);
          git(repo, ["config", "user.name", "Lion Test"]);
          writeFileSync(join(repo, "README.md"), "# zero-click\n", "utf8");
          git(repo, ["add", "README.md"]);
          git(repo, ["commit", "-m", "init"]);

          // Create one dead 0-ahead orphan worker branch and one live +1-ahead orphan worker branch
          const deadBranch = `worker/dead-${slug}-e1`;
          const liveBranch = `worker/live-${slug}-e1`;
          git(repo, ["branch", deadBranch, "main"]);
          git(repo, ["checkout", "-b", liveBranch, "main"]);
          writeFileSync(join(repo, `feat-${slug}.txt`), "live work\n", "utf8");
          git(repo, ["add", "."]);
          git(repo, ["commit", "-m", "feat: live orphan"]);
          git(repo, ["checkout", "main"]);

          const t0 = Date.now() - 60_000;
          appendCoordIterationTimingsBatch(storePath, [
            {
              branch: "main",
              detail: "pre-commit",
              durationMs: 310_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "total",
              recordedAtMs: t0,
              source: "pre-commit",
            },
            {
              branch: "main",
              detail: "pre-commit",
              durationMs: 260_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "affected_tests",
              recordedAtMs: t0 + 100,
              source: "pre-commit",
            },
          ]);

          const h = await openSharedQueueSession(repo, storePath);
          try {
            await ensureDefaultAutonomyGoals(h.session);
            // Seed a closed_gone rejected merge item for a deleted branch
            await enqueueMergeItem(h.session, {
              baseSha: "1111111",
              branch: `worker/deleted-${slug}-e1`,
              epoch: 1,
              headSha: "2222222",
              id: `mq-gone-${slug}`,
              status: "rejected",
            });

            // First velocity enqueue creates speed-pre-commit-affected-tests
            const firstSummary = readIterationSpeedSummary(storePath, 500);
            const firstIds = await enqueueVelocityBottleneckTasksOnSession(
              h.session,
              firstSummary
            );
            expect(firstIds).toEqual(["speed-pre-commit-affected-tests"]);

            // Complete that speed task -> done (at t0 + 5000)
            const rows = await queryRows(h.session, [
              "query",
              [
                "work/task",
                ["quote", "speed-pre-commit-affected-tests"],
                "?title",
                "?mag",
                "?status",
                "?at",
              ],
            ]);
            const r = rows[0];
            if (!r) {
              throw new Error("Expected speed task row");
            }
            await Effect.runPromise(
              h.session.commit([
                "begin",
                [
                  "retract",
                  [
                    "work/task",
                    ["quote", "speed-pre-commit-affected-tests"],
                    ["quote", String(r.title)],
                    ["quote", String(r.mag)],
                    ["quote", String(r.status)],
                    Number(r.at),
                  ],
                ],
                [
                  "fact",
                  [
                    "work/task",
                    ["quote", "speed-pre-commit-affected-tests"],
                    ["quote", String(r.title)],
                    ["quote", String(r.mag)],
                    ["quote", "done"],
                    t0 + 5000,
                  ],
                ],
              ])
            );

            // Stale sample (before done) must NOT re-trigger
            const staleIds = await enqueueVelocityBottleneckTasksOnSession(
              h.session,
              firstSummary
            );
            expect(staleIds).toEqual([]);
          } finally {
            h.close();
          }

          // Now record a FRESH slow sample AFTER the completed fix -> Conductor MUST auto-requeue -r2 with 0 clicks!
          appendCoordIterationTimingsBatch(storePath, [
            {
              branch: "main",
              detail: "pre-commit",
              durationMs: 300_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "total",
              recordedAtMs: t0 + 20_000,
              source: "pre-commit",
            },
            {
              branch: "main",
              detail: "pre-commit",
              durationMs: 250_000,
              loopKind: "pre_commit",
              ok: true,
              phase: "affected_tests",
              recordedAtMs: t0 + 20_100,
              source: "pre-commit",
            },
          ]);

          const snap = await collectOpsSnapshot({ repoRoot: repo, storePath });
          if (!snap.autonomyData) {
            throw new Error("Expected snap.autonomyData to be populated");
          }
          // Inject a lagging active goal measurement into snap.autonomyData to exercise auto-hill-climbing
          const laggingSnap = {
            ...snap,
            autonomyData: {
              ...snap.autonomyData,
              goals: [
                {
                  currentValue: 60,
                  direction: "up" as const,
                  feedbackCount: 0,
                  goalId: "aligned-autonomy-100",
                  kind: "metric" as const,
                  metricName: "aligned_autonomy_index_pct",
                  status: "active" as const,
                  targetValue: 100,
                  title: "Achieve 100% Perfectly-Aligned Autonomy",
                  updatedMs: Date.now(),
                },
              ],
            },
          };

          const tick = await reconcileOpsZeroClickAutonomyTick(
            repo,
            storePath,
            laggingSnap,
            Date.now(),
            true
          );
          expect(tick.enqueuedVelocityTasks).toEqual([
            "speed-pre-commit-affected-tests-r2",
          ]);
          expect(tick.enqueuedGoalTasks).toEqual(["hill-aligned-autonomy-100"]);
          expect(tick.prunedBranches).toContain(deadBranch);
          expect(tick.enqueuedOrphanBranches).toContain(liveBranch);
          expect(tick.prunedMergeItems).toBe(1);

          // Verify provenance was written for both auto-enqueued tasks
          const verifyH = await openSharedQueueSession(repo, storePath, {
            readOnly: true,
          });
          try {
            const provs = await queryTaskProvenance(verifyH.session);
            expect(
              provs.some(
                (p) =>
                  p.taskId === "speed-pre-commit-affected-tests-r2" &&
                  p.originKind === "metric_hill_climb" &&
                  p.goalId === "iteration-speed-fast"
              )
            ).toBe(true);
            expect(
              provs.some(
                (p) =>
                  p.taskId === "hill-aligned-autonomy-100" &&
                  p.originKind === "goal_optimization" &&
                  p.goalId === "aligned-autonomy-100"
              )
            ).toBe(true);
          } finally {
            verifyH.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );

  it("bijectively verifies 0 chore buttons in app.lion.json, policy/runtime parity, and all 9 formal + TLA+ proofs live in Mission Control", () => {
    // Parity between policy leaf constants and runtime kernel lists
    expect([...FORBIDDEN_CHORE_BUTTON_ACTIONS].sort()).toEqual(
      [...AUTONOMOUS_CHORE_BUTTON_ACTIONS].sort()
    );
    expect([...ALLOWED_UI_BUTTON_ACTIONS].sort()).toEqual(
      [...HUMAN_INTENT_BUTTON_ACTIONS, ...READONLY_NAV_BUTTON_ACTIONS].sort()
    );

    // Exhaustive AST check over every ui/button in packages/metrics/ops/app.lion.json
    const app = JSON.parse(
      readFileSync(
        join(REPO_ROOT, "packages/metrics/ops/app.lion.json"),
        "utf8"
      )
    );
    const seenActions: string[] = [];
    const walk = (n: unknown) => {
      if (Array.isArray(n)) {
        if (n[0] === "ui/button" && n[1] && typeof n[1] === "object") {
          const t = (
            (n[1] as Record<string, unknown>).action as
              | Record<string, unknown>
              | undefined
          )?.type;
          const act =
            Array.isArray(t) && t[0] === "quote" ? String(t[1]) : "unknown";
          seenActions.push(act);
        }
        for (const c of n) {
          walk(c);
        }
      } else if (n && typeof n === "object") {
        for (const v of Object.values(n)) {
          walk(v);
        }
      }
    };
    walk(app);
    expect(seenActions.length).toBeGreaterThan(0);
    for (const act of seenActions) {
      const cls = classifyOpsButtonActionType(act);
      expect(
        cls === "human_intent" || cls === "readonly_nav",
        `forbidden or unknown ui/button action in app.lion.json: ${act} (${cls})`
      ).toBe(true);
    }

    // All 9 formal/SMT/comprehensiveness + TLA+ proofs pass live in Mission Control
    const allProofs = runOpsFormalVerification(REPO_ROOT);
    const expected = [
      "zero_click:velocity_post_done_retrigger",
      "zero_click:goal_auto_hill_climb",
      "zero_click:breaker_auto_recovery",
      "zero_click:goal_tick_cap_smt",
      "zero_click:exhaustive_button_classification",
      "tla:zero_click_autonomy_invariant",
      "tla:zero_click_post_done_click_trap_counterexample",
      "tla:zero_click_autonomy_liveness",
      "tla:zero_click_autonomy_refines",
    ];
    for (const name of expected) {
      const row = allProofs.find((r) => r.name === name);
      expect(row, `missing Mission Control proof: ${name}`).toBeDefined();
      expect(row?.holds, `proof holds=false: ${name}`).toBe(true);
      expect(row?.valid, `proof valid=false: ${name}`).toBe(true);
    }

    // Zero policy violations
    expect(collectZeroClickAutonomyAtoms(REPO_ROOT)).toEqual([]);
  });
});
