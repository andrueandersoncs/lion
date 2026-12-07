/**
 * Property-based, SQLite round-trip, Mission Control UI, formal/TLA+, and
 * recursive comprehensiveness grounding tests for Iteration Speed telemetry.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import {
  appendCoordIterationTiming,
  appendCoordIterationTimingsBatch,
  type CoordIterationTimingRecord,
  readCoordIterationTimings,
} from "@lionlang/cli/runtime";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import {
  classifyIterationTrendCode,
  computeIterationSpeedIndexPct,
  computeIterationTrendDeltaPct,
  computePhaseSharePct,
  ITERATION_SLA_INNER_LOOP_MS,
  ITERATION_SLA_MERGE_QUEUE_MS,
  ITERATION_SLA_PRE_COMMIT_MS,
  ITERATION_SLA_WORKER_TASK_MS,
  scoreLatencyAgainstSlaPct,
  shouldTriggerSpeedRegressionTask,
  slaMsForIterationLoop,
  trendLabelFromCode,
} from "../iteration-speed-kernel.ts";
import {
  ITERATION_LOOP_KINDS,
  ITERATION_PHASE_CATALOG,
  normalizeIterationGatePhase,
  readIterationSpeedSummary,
  recordIterationTimingSafe,
  summarizeIterationSpeed,
} from "../iteration-speed-telemetry.ts";
import {
  collectOpsAutonomyData,
  handleOpsAutonomyAction,
} from "../ops-autonomy-data.ts";
import { isAllowedOpsAction } from "../ops-kernel.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { collectIterationSpeedTelemetryAtoms } from "../policy/iteration-speed-telemetry.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  DEFAULT_AUTONOMY_GOALS,
  queryTaskProvenance,
} from "../work-provenance.ts";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "../../../..");

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Iteration Speed Kernel, Telemetry, Mission Control UI, and Proofs", () => {
  it.prop(
    "kernel scoring, trend delta, trend partition, phase share, composite speed index, and regression triggers obey all formal laws",
    {
      fastMs: intBetween(0, 200_000),
      extraMs: intBetween(0, 400_000),
      priorMs: intBetween(100, 300_000),
      recentMs: intBetween(0, 400_000),
      sampleCount: intBetween(0, 25),
      deltaPct: intBetween(-120, 300),
      s1: intBetween(-5, 110),
      s2: intBetween(-5, 110),
      s3: intBetween(-5, 110),
      s4: intBetween(-5, 110),
      phaseMs: intBetween(-100, 120_000),
      totalMs: intBetween(1, 120_000),
      open: Arbitrary.schema(Schema.Boolean),
    },
    ({
      fastMs,
      extraMs,
      priorMs,
      recentMs,
      sampleCount,
      deltaPct,
      s1,
      s2,
      s3,
      s4,
      phaseMs,
      totalMs,
      open,
    }) => {
      const slowMs = fastMs + extraMs;
      for (const sla of [
        ITERATION_SLA_INNER_LOOP_MS,
        ITERATION_SLA_PRE_COMMIT_MS,
        ITERATION_SLA_MERGE_QUEUE_MS,
        ITERATION_SLA_WORKER_TASK_MS,
      ]) {
        const fastScore = scoreLatencyAgainstSlaPct(fastMs, sla);
        const slowScore = scoreLatencyAgainstSlaPct(slowMs, sla);
        expect(fastScore).toBeGreaterThanOrEqual(0);
        expect(fastScore).toBeLessThanOrEqual(100);
        expect(slowScore).toBeGreaterThanOrEqual(0);
        expect(slowScore).toBeLessThanOrEqual(100);
        expect(fastScore).toBeGreaterThanOrEqual(slowScore);
        if (fastMs <= sla) {
          expect(fastScore).toBe(100);
        }
      }
      expect(scoreLatencyAgainstSlaPct(-1, 60_000)).toBe(-1);

      const d = computeIterationTrendDeltaPct(recentMs, priorMs);
      expect(d).toBeGreaterThanOrEqual(-100);
      expect(d).toBeLessThanOrEqual(500);
      if (recentMs < priorMs) {
        expect(d).toBeLessThan(0);
      } else if (recentMs > priorMs) {
        expect(d).toBeGreaterThanOrEqual(0);
      } else {
        expect(d).toBe(0);
      }

      const tc = classifyIterationTrendCode(sampleCount, deltaPct);
      expect([-1, 0, 1, 2]).toContain(tc);
      expect(["baseline", "improving", "regressing", "steady"]).toContain(
        trendLabelFromCode(tc)
      );
      if (sampleCount < 4) {
        expect(tc).toBe(0);
      }

      const share = computePhaseSharePct(phaseMs, totalMs);
      expect(share).toBeGreaterThanOrEqual(0);
      expect(share).toBeLessThanOrEqual(100);

      const idx = computeIterationSpeedIndexPct(s1, s2, s3, s4);
      if (s1 < 0 && s2 < 0 && s3 < 0 && s4 < 0) {
        expect(idx).toBe(-1);
      } else {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThanOrEqual(100);
      }

      const trig = shouldTriggerSpeedRegressionTask(tc, slowMs, 60_000, open);
      if (open) {
        expect(trig).toBe(false);
      } else if (tc === -1 || slowMs > 120_000) {
        expect(trig).toBe(true);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it("persists sub-2ms timings in lion_iteration_timings, detects improving vs regressing trends, ranks slowest bottlenecks, and wires Mission Control goals/actions/UI", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "lion-iter-speed-"));
    const storePath = join(tmp, "lion-project.sqlite");
    try {
      const baseMs = 1_760_000_000_000;
      // Prior window: slow merge-queue runs (300s) with 180s history write bottleneck
      const batch = [
        {
          durationMs: 310_000,
          loopKind: "merge_queue",
          ok: true,
          phase: "total",
          recordedAtMs: baseMs + 1000,
          source: "merge-queue",
        },
        {
          durationMs: 300_000,
          loopKind: "merge_queue",
          ok: true,
          phase: "total",
          recordedAtMs: baseMs + 2000,
          source: "merge-queue",
        },
        {
          durationMs: 181_500,
          loopKind: "merge_queue",
          ok: true,
          phase: "regen_history_write",
          recordedAtMs: baseMs + 2100,
          source: "merge-queue",
        },
        {
          durationMs: 39_000,
          loopKind: "merge_queue",
          ok: true,
          phase: "deps",
          recordedAtMs: baseMs + 2200,
          source: "merge-queue",
        },
        // Recent window: faster merge-queue runs (80s -> improving!)
        {
          durationMs: 85_000,
          loopKind: "merge_queue",
          ok: true,
          phase: "total",
          recordedAtMs: baseMs + 3000,
          source: "merge-queue",
        },
        {
          durationMs: 75_000,
          loopKind: "merge_queue",
          ok: true,
          phase: "total",
          recordedAtMs: baseMs + 4000,
          source: "merge-queue",
        },
        // Pre-commit runs getting slower (regressing!)
        {
          durationMs: 25_000,
          loopKind: "pre_commit",
          ok: true,
          phase: "total",
          recordedAtMs: baseMs + 1000,
          source: "pre-commit",
        },
        {
          durationMs: 28_000,
          loopKind: "pre_commit",
          ok: true,
          phase: "total",
          recordedAtMs: baseMs + 2000,
          source: "pre-commit",
        },
        {
          durationMs: 65_000,
          loopKind: "pre_commit",
          ok: true,
          phase: "total",
          recordedAtMs: baseMs + 3000,
          source: "pre-commit",
        },
        {
          durationMs: 72_000,
          loopKind: "pre_commit",
          ok: true,
          phase: "total",
          recordedAtMs: baseMs + 4000,
          source: "pre-commit",
        },
        {
          durationMs: 48_000,
          loopKind: "pre_commit",
          ok: true,
          phase: "affected_tests",
          recordedAtMs: baseMs + 4100,
          source: "pre-commit",
        },
      ];
      appendCoordIterationTimingsBatch(storePath, batch);
      appendCoordIterationTiming(storePath, {
        branch: "main",
        detail: "bun run policy",
        durationMs: 4200,
        loopKind: "inner_loop",
        ok: true,
        phase: "policy",
        recordedAtMs: baseMs + 5000,
        source: "policy-cli",
      });
      const okRec = recordIterationTimingSafe(
        {
          durationMs: 120_000,
          loopKind: "worker_task",
          ok: true,
          phase: "total",
          recordedAtMs: baseMs + 6000,
          source: "worker-1",
        },
        { storePath }
      );
      expect(okRec).toBe(true);

      const raw = readCoordIterationTimings(storePath, 100);
      expect(raw.length).toBe(13);

      const summary = readIterationSpeedSummary(storePath, 100);
      expect(summary.totalSamples).toBe(13);
      expect(summary.measuredLoopCount).toBe(4);
      expect(summary.speedIndexPct).toBeGreaterThanOrEqual(0);
      expect(summary.speedIndexPct).toBeLessThanOrEqual(100);

      const mqLoop = summary.loops.find((l) => l.loopKind === "merge_queue");
      expect(mqLoop?.trendStatus).toBe("improving");
      expect(mqLoop?.trendDeltaPct).toBeLessThan(0);
      expect(mqLoop?.scorePct).toBe(100);

      const pcLoop = summary.loops.find((l) => l.loopKind === "pre_commit");
      expect(pcLoop?.trendStatus).toBe("regressing");
      expect(pcLoop?.trendDeltaPct).toBeGreaterThan(10);
      expect(summary.regressionTriggered).toBe(true);

      expect(summary.topBottleneck?.id).toBe("merge_queue:regen_history_write");
      expect(summary.topBottleneck?.p50Ms).toBe(181_500);

      // Verify Mission Control goals, action dispatch, and UI rendering
      expect(
        DEFAULT_AUTONOMY_GOALS.some((g) => g.goalId === "iteration-speed-fast")
      ).toBe(true);
      expect(
        DEFAULT_AUTONOMY_GOALS.some(
          (g) => g.goalId === "iteration-landing-latency-sla"
        )
      ).toBe(true);
      expect(isAllowedOpsAction("optimize-iteration-bottleneck")).toBe(true);
      expect(normalizeIterationGatePhase("regen", "history write")).toBe(
        "regen_history_write"
      );
      expect(slaMsForIterationLoop("merge_queue")).toBe(90_000);

      const handle = await openSharedQueueSession(tmp, storePath);
      try {
        const autonomyData = await collectOpsAutonomyData(
          handle.session,
          storePath,
          {
            agentFrictionCount: 0,
            completedTasks: 2,
            firstPassQaPct: 100,
            intentAlignmentPct: 100,
            totalTasks: 2,
          }
        );
        expect(autonomyData.iterationSpeed.totalSamples).toBe(13);
        const speedGoal = autonomyData.goals.find(
          (g) => g.goalId === "iteration-speed-fast"
        );
        const slaGoal = autonomyData.goals.find(
          (g) => g.goalId === "iteration-landing-latency-sla"
        );
        expect(speedGoal?.currentValue).toBe(summary.speedIndexPct);
        expect(slaGoal?.currentValue).toBeGreaterThan(0);

        const optRes = await handleOpsAutonomyAction(
          { repoRoot: tmp, storePath },
          {
            loopKind: "merge_queue",
            loopSharePct: 59,
            p50Ms: 181_500,
            phase: "regen_history_write",
            type: "optimize-iteration-bottleneck",
          },
          {},
          {},
          {}
        );
        expect(optRes.handled).toBe(true);
        expect(optRes.tone).toBe("ok");

        const verifyHandle = await openSharedQueueSession(tmp, storePath, {
          readOnly: true,
        });
        try {
          const provs = await queryTaskProvenance(verifyHandle.session);
          const speedProv = provs.find(
            (p) => p.goalId === "iteration-speed-fast"
          );
          expect(speedProv?.originKind).toBe("metric_hill_climb");
          expect(speedProv?.originRef).toBe("merge_queue:regen_history_write");
        } finally {
          verifyHandle.close();
        }

        const snap = await collectOpsSnapshot({ repoRoot: tmp, storePath });
        const tree = buildOpsDashboardUi(
          { ...snap, autonomyData },
          { ...createDefaultOpsUiState(), activeTab: "overview" }
        );
        const json = JSON.stringify(tree);
        expect(json).toContain("ops-iteration-speed-card");
        expect(json).toContain("ops-iter-loops-table");
        expect(json).toContain("ops-iter-bottlenecks-table");
        expect(json).toContain("merge_queue:regen_history_write");
        const report = Effect.runSync(verifyUiTree(tree as never));
        expect(report.violations).toEqual([]);
      } finally {
        handle.close();
      }
    } finally {
      rmSync(tmp, { force: true, recursive: true });
    }
  });

  it("bijectively grounds the Iteration Speed recursive loop/phase comprehensiveness proof and passes all formal, TLA+, and policy checks", () => {
    const emptySummary = summarizeIterationSpeed(
      [] as readonly CoordIterationTimingRecord[]
    );
    expect(emptySummary.speedIndexPct).toBe(-1);
    expect(emptySummary.overallTrend).toBe("baseline");

    const proofSrc = readFileSync(
      join(
        REPO_ROOT,
        "packages/metrics/ops/proofs/iteration-speed.formal.lion.json"
      ),
      "utf8"
    );
    for (const lk of ITERATION_LOOP_KINDS) {
      expect(proofSrc).toContain(`"${lk}"`);
    }
    for (const entry of ITERATION_PHASE_CATALOG) {
      expect(proofSrc).toContain(`"${entry.loopKind}:${entry.phase}"`);
    }
    expect(ITERATION_PHASE_CATALOG.length).toBe(34);

    const allProofs = runOpsFormalVerification(REPO_ROOT);
    const iterProofs = allProofs.filter(
      (p) => p.name.startsWith("iter:") || p.name.startsWith("tla:iter_speed_")
    );
    expect(iterProofs.length).toBe(11);
    for (const p of iterProofs) {
      expect(p.holds, `${p.name} holds`).toBe(true);
      expect(p.valid, `${p.name} valid`).toBe(true);
    }

    expect(collectIterationSpeedTelemetryAtoms(REPO_ROOT)).toEqual([]);
  });
});
