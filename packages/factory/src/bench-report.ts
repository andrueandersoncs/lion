import type { AcpSettings } from "./acp-client.ts";
import type { LoadedBenchmarkSuite } from "./bench-runner.ts";
import { appendLongitudinalMetricRecord } from "./factory-metrics.ts";
import type { StageScoreRecord } from "./factory-types.ts";
import type { StageRunResult } from "./harness.ts";
import { computePassPowK, isAcpSuccessStopReason } from "./runtime-kernel.ts";
import type { WorkerTiming } from "./worker-clock.ts";

export const workerFinished = (run: StageRunResult) =>
  run.ok &&
  run.exitCode === 0 &&
  !run.faultKind &&
  (run.stopReason === undefined || isAcpSuccessStopReason(run.stopReason));

/** A scored rejection is evidence only if the worker finished on the requested route. */
export const measuredOutcome = (
  run: StageRunResult,
  expected: AcpSettings,
  world: { readonly ok: boolean; readonly failedAssertions?: number }
) =>
  workerFinished(run) &&
  run.modelId === expected.modelId &&
  run.provider === expected.provider &&
  run.reasoningLevel === expected.reasoningLevel &&
  (world.ok ||
    (typeof world.failedAssertions === "number" &&
      Number.isSafeInteger(world.failedAssertions) &&
      world.failedAssertions > 0));

export const benchmarkFailure = (
  ok: boolean,
  world: { readonly ok: boolean; readonly output?: string },
  scores: readonly StageScoreRecord[],
  run: StageRunResult
) => {
  if (ok) {
    return {};
  }
  const detail =
    !workerFinished(run) && run.stopReason
      ? run.stopReason
      : world.ok
        ? (scores.find((s) => !s.passed)?.rationale ?? run.output)
        : (world.output ?? "Behavioral check rejected");
  return { counterexample: detail.slice(-2000) };
};

export interface BenchmarkRunOutcome extends AcpSettings {
  readonly acceptanceDigest: string | null;
  readonly baseSha: string;
  readonly candidateSha: string;
  readonly configName: string;
  readonly counterexample?: string;
  readonly durationMs: number;
  readonly evaluatorSha: string | null;
  readonly ok: boolean;
  readonly outputPreview: string;
  readonly promptBytes: number;
  readonly rolloutIndex: number;
  readonly scores: readonly StageScoreRecord[];
  readonly stage: string;
  readonly stopReason?: string;
  readonly taskSlug: string;
  readonly timing?: WorkerTiming;
  readonly tokens: number | null;
  readonly verifiedByWorld: boolean;
}

export interface BenchmarkConfigSummary {
  readonly avgDurationMs: number;
  readonly avgScore: number;
  readonly avgTokens: number | null;
  readonly configName: string;
  readonly millisecondsPerVerifiedTask: number | null;
  readonly missingUsage: number;
  readonly passAt1: number;
  readonly passAtK: number;
  readonly passedRollouts: number;
  readonly passedTasks: number;
  readonly passPowK: number;
  readonly passRate: number;
  readonly recoveredTasks: number;
  readonly rollouts: number;
  readonly tokensPerVerifiedTask: number | null;
  readonly totalRollouts: number;
  readonly totalTasks: number;
}

export interface FactoryBenchReport {
  readonly finishedAt: string;
  readonly results: readonly BenchmarkRunOutcome[];
  readonly startedAt: string;
  readonly suiteName: string;
  readonly suiteSlug: string;
  readonly summaryByConfig: readonly BenchmarkConfigSummary[];
}

/** Score ablation arms as distinct configurations so pass@k never combines treatments. */
export const reportBenchmark = (
  suite: LoadedBenchmarkSuite,
  results: BenchmarkRunOutcome[],
  startedAt: string,
  repoRoot: string,
  rollouts: number,
  ablate?: string
): FactoryBenchReport => {
  const groups =
    ablate === undefined
      ? suite.configurations
      : suite.configurations.flatMap((c) =>
          ["control", "method"].map((arm) => ({ name: `${c.name}-${arm}` }))
        );
  const summaryByConfig: BenchmarkConfigSummary[] = groups
    .map((cfg) => {
      const cfgRuns = results.filter((r) => r.configName === cfg.name);
      const passedTasks = cfgRuns.filter((r) => r.ok).length;
      const allScores = cfgRuns.flatMap((r) => r.scores.map((s) => s.score));
      const avgScore =
        allScores.length > 0
          ? allScores.reduce((a, b) => a + b, 0) / allScores.length
          : 0;
      const avgDurationMs =
        cfgRuns.length > 0
          ? Math.round(
              cfgRuns.reduce((a, b) => a + b.durationMs, 0) / cfgRuns.length
            )
          : 0;
      const missingUsage = cfgRuns.filter((r) => r.tokens === null).length;
      const totalTokens = cfgRuns.reduce((a, r) => a + (r.tokens ?? 0), 0);
      const avgTokens = missingUsage
        ? null
        : Math.round(totalTokens / cfgRuns.length);
      const uniqueTaskCount = suite.tasks.length;
      let passAt1Count = 0;
      let passAtKCount = 0;
      let passPowKCount = 0;
      for (const t of suite.tasks) {
        const taskRuns = cfgRuns.filter((r) => r.taskSlug === t.slug);
        if (taskRuns.some((r) => r.rolloutIndex === 0 && r.ok)) {
          passAt1Count += 1;
        }
        const taskPasses = taskRuns.filter((r) => r.ok).length;
        if (taskPasses > 0) {
          passAtKCount += 1;
        }
        if (computePassPowK(taskPasses, rollouts)) {
          passPowKCount += 1;
        }
      }
      return {
        avgDurationMs,
        avgScore,
        avgTokens,
        missingUsage,
        recoveredTasks: passAtKCount - passAt1Count,
        tokensPerVerifiedTask:
          missingUsage || !passAtKCount ? null : totalTokens / passAtKCount,
        millisecondsPerVerifiedTask: passAtKCount
          ? cfgRuns.reduce((a, r) => a + r.durationMs, 0) / passAtKCount
          : null,
        configName: cfg.name,
        passAt1: uniqueTaskCount > 0 ? passAt1Count / uniqueTaskCount : 0,
        passAtK: uniqueTaskCount > 0 ? passAtKCount / uniqueTaskCount : 0,
        passedRollouts: passedTasks,
        passedTasks: passAtKCount,
        passPowK: uniqueTaskCount > 0 ? passPowKCount / uniqueTaskCount : 0,
        passRate: cfgRuns.length > 0 ? passedTasks / cfgRuns.length : 0,
        rollouts,
        totalRollouts: cfgRuns.length,
        totalTasks: uniqueTaskCount,
      };
    })
    .sort(
      (a, b) =>
        b.passPowK - a.passPowK ||
        b.passRate - a.passRate ||
        b.avgScore - a.avgScore ||
        (a.avgTokens ?? Number.POSITIVE_INFINITY) -
          (b.avgTokens ?? Number.POSITIVE_INFINITY) ||
        a.avgDurationMs - b.avgDurationMs
    );

  const report: FactoryBenchReport = {
    finishedAt: new Date().toISOString(),
    results,
    startedAt,
    suiteName: suite.name,
    suiteSlug: suite.slug,
    summaryByConfig,
  };
  appendLongitudinalMetricRecord(repoRoot, {
    kind: "bench",
    rollouts,
    suiteSlug: suite.slug,
    summaryByConfig,
    samples: results.map(
      ({
        baseSha,
        candidateSha,
        evaluatorSha,
        acceptanceDigest,
        promptBytes,
        configName,
        durationMs,
        ok,
        rolloutIndex,
        taskSlug,
        tokens,
        verifiedByWorld,
        provider,
        modelId,
        reasoningLevel,
        stopReason,
        timing,
      }) => ({
        baseSha,
        candidateSha,
        evaluatorSha,
        acceptanceDigest,
        promptBytes,
        configName,
        durationMs,
        ok,
        rolloutIndex,
        taskSlug,
        tokens,
        verifiedByWorld,
        provider,
        modelId,
        reasoningLevel,
        stopReason,
        timing,
      })
    ),
  });
  return report;
};
