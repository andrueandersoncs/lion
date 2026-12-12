import type {
  BenchmarkConfigSummary,
  BenchmarkRunOutcome,
  FactoryBenchReport,
  LoadedBenchmarkSuite,
} from "./bench-runner.ts";
import { appendLongitudinalMetricRecord } from "./factory-metrics.ts";
import { computePassPowK } from "./runtime-kernel.ts";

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
      })
    ),
  });
  return report;
};
