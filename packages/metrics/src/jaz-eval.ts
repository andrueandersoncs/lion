/**
 * Multi-seed paired statistical agent evaluation, cost-adjusted Pareto frontier selection, and ATIF checkpoint replay diffing wiring @lionlang/agent to harness-stats.ts and jaz-eval-kernel.ts.
 */

import { Effect } from "effect";
import {
  type AgentHook,
  type AtifTrajectoryExport,
  type BudgetPool,
  type BudgetPoolSnapshot,
  createBudgetPool,
  renderStructuredInput,
} from "../../agent/src/governance.ts";
import { computeBlockedToolsForFork } from "../../agent/src/meta-optimize.ts";
import {
  type AtifTrajectoryDiff,
  atifToRecordedTurns,
  createReplayModelAdapter,
  diffAtifTrajectories,
} from "../../agent/src/replay.ts";
import {
  type AgentModelPricing,
  type AgentTurnResult,
  createAgentHost,
  type MetaOptimizeTask,
  type ModelAdapter,
  type SubagentInvokeResult,
  type WorkspaceAdapter,
} from "../../agent/src/runtime.ts";
import {
  type ClusterBootstrapResult,
  evaluateTostEquivalence,
  hierarchicalClusterBootstrap,
  holmBonferroniAdjust,
  type PermutationResult,
  pairedSignFlipPermutation,
  type ResampleOptions,
  type TaskObservation,
  type TostEquivalenceResult,
  type WilcoxonResult,
  wilcoxonSignedRank,
} from "./harness-stats.ts";
import {
  dominatesCostAdjusted,
  jazPromotionGateAllows,
} from "./jaz-eval-kernel.ts";

export interface AgentEvalCandidateConfig {
  readonly allowedTools?: readonly string[];
  readonly blockedTools?: readonly string[];
  readonly helperDefinitions?: readonly unknown[];
  readonly hooks?: readonly AgentHook[];
  readonly id: string;
  readonly maxDepth?: number;
  readonly maxStepsPerTask?: number;
  readonly maxToolSteps?: number;
  readonly model: ModelAdapter;
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly returnSchema?: unknown;
  readonly systemPrompt?: string;
  readonly workspaceFactory?: () => WorkspaceAdapter;
}

export interface AgentCandidateMetrics {
  readonly cacheHitPct?: number;
  readonly candidateId: string;
  readonly costUsd: number;
  readonly heldOutPassRate: number;
  readonly meanSteps: number;
  readonly modelMs?: number;
  readonly parallelReadCalls?: number;
  readonly parallelReadWaves?: number;
  readonly passedRuns: number;
  readonly perSeedPassRates: readonly number[];
  readonly reconcileMs?: number;
  readonly toolMs?: number;
  readonly totalRuns: number;
  readonly trajectories: readonly AtifTrajectoryExport[];
  readonly worstSeedPassRate: number;
}

export interface AgentCandidateVerdict {
  readonly bootstrap: ClusterBootstrapResult;
  readonly candidateId: string;
  readonly holmAdjustedPValue: number;
  readonly metrics: AgentCandidateMetrics;
  readonly permutation: PermutationResult;
  readonly promotionAllowed: boolean;
  readonly rejectionReasons: readonly string[];
  readonly tost: TostEquivalenceResult;
  readonly wilcoxon: WilcoxonResult;
}

export interface AgentEvalSuiteRequest {
  readonly baseline: AgentEvalCandidateConfig;
  readonly budgetPool?: BudgetPool;
  readonly candidates: readonly AgentEvalCandidateConfig[];
  readonly maxAlpha?: number;
  readonly maxCostRatio?: number;
  readonly minHeldOutFloor?: number;
  readonly resample?: ResampleOptions;
  readonly roundsPerTask?: number;
  readonly setupJournal?: (
    task: MetaOptimizeTask,
    round: number
  ) => readonly unknown[];
  readonly tasks: readonly MetaOptimizeTask[];
  readonly tostMargin?: number;
}

export interface AgentEvalSuiteResult {
  readonly baseline: AgentCandidateMetrics;
  readonly budgetSnapshot: BudgetPoolSnapshot;
  readonly paretoFrontier: readonly AgentCandidateMetrics[];
  readonly verdicts: readonly AgentCandidateVerdict[];
}

export interface AtifReplayEvalRequest {
  readonly baselineAtif: AtifTrajectoryExport;
  readonly evaluate: (result: {
    readonly atif: AtifTrajectoryExport;
    readonly turn: AgentTurnResult;
  }) => boolean;
  readonly helperDefinitions?: readonly unknown[];
  readonly liveFallback: ModelAdapter;
  readonly maxSteps?: number;
  readonly stopAtStep: number;
  readonly systemPrompt?: string;
  readonly userMessage?: string;
  readonly workspace?: WorkspaceAdapter;
}

export interface AtifReplayEvalResult {
  readonly baselineAtif: AtifTrajectoryExport;
  readonly candidateAtif: AtifTrajectoryExport;
  readonly diff: AtifTrajectoryDiff;
  readonly passed: boolean;
  readonly replayStats: {
    readonly driftedAtStep: number | null;
    readonly liveSteps: number;
    readonly replayedSteps: number;
  };
  readonly turn: AgentTurnResult;
}

interface CandidateRunOutcome {
  readonly metrics: AgentCandidateMetrics;
  readonly perTaskRounds: ReadonlyMap<string, readonly number[]>;
}

const toTenths = (rate: number): number => Math.round(rate * 1000);

const toMicros = (usd: number): number => Math.round(usd * 1_000_000);

const toBasisPoints = (pValue: number): number => Math.round(pValue * 10_000);

/** Selects the exact non-dominated cost-adjusted Pareto frontier over (heldOutPassRate, -costUsd, -meanSteps) using kernel-verified dominatesCostAdjusted. */
export const selectCostAdjustedParetoFrontier = (
  candidates: readonly AgentCandidateMetrics[]
): readonly AgentCandidateMetrics[] => {
  const frontier = [] as AgentCandidateMetrics[];
  for (const cand of candidates) {
    let dominated = false;
    const cp = toTenths(cand.heldOutPassRate);
    const cc = toMicros(cand.costUsd);
    const cs = Math.round(cand.meanSteps * 100);
    for (const other of candidates) {
      if (other.candidateId !== cand.candidateId) {
        const op = toTenths(other.heldOutPassRate);
        const oc = toMicros(other.costUsd);
        const os = Math.round(other.meanSteps * 100);
        if (dominatesCostAdjusted(op, oc, os, cp, cc, cs)) {
          dominated = true;
          break;
        }
      }
    }
    if (!dominated) {
      frontier.push(cand);
    }
  }
  frontier.sort((a: AgentCandidateMetrics, b: AgentCandidateMetrics) =>
    a.candidateId.localeCompare(b.candidateId)
  );
  return frontier;
};

const runCandidateAcrossTasks = async (
  config: AgentEvalCandidateConfig,
  tasks: readonly MetaOptimizeTask[],
  roundsPerTask: number,
  budgetPool: BudgetPool,
  setupJournal:
    | ((task: MetaOptimizeTask, round: number) => readonly unknown[])
    | undefined
): Promise<CandidateRunOutcome> => {
  const perTaskRounds = new Map<string, number[]>();
  for (const task of tasks) {
    perTaskRounds.set(task.id, [] as number[]);
  }
  const perSeedPassRates = [] as number[];
  const trajectories = [] as AtifTrajectoryExport[];
  let totalPassed = 0;
  let totalSteps = 0;
  let totalModelMs = 0;
  let totalToolMs = 0;
  let totalReconcileMs = 0;
  let totalParallelReadWaves = 0;
  let totalParallelReadCalls = 0;
  const snapBefore = budgetPool.getSnapshot();
  const costBefore = budgetPool.getSnapshot().usedCostUsd;
  for (let round = 0; round < roundsPerTask; round += 1) {
    let roundPassed = 0;
    for (const task of tasks) {
      const host = await Effect.runPromise(
        createAgentHost({
          budgetPool,
          ...(config.hooks === undefined ? {} : { hooks: config.hooks }),
          ...(config.maxDepth === undefined
            ? {}
            : { maxDepth: config.maxDepth }),
          ...(config.maxToolSteps === undefined
            ? {}
            : { maxToolSteps: config.maxToolSteps }),
          model: config.model,
          ...(config.pricingPerMillionTokens === undefined
            ? {}
            : { pricingPerMillionTokens: config.pricingPerMillionTokens }),
          ...(config.returnSchema === undefined
            ? {}
            : { returnSchema: config.returnSchema }),
          ...(config.systemPrompt === undefined
            ? {}
            : { systemPrompt: config.systemPrompt }),
          ...(config.workspaceFactory === undefined
            ? {}
            : { workspace: config.workspaceFactory() }),
        })
      );
      const blockedTools = computeBlockedToolsForFork(
        config.allowedTools,
        config.blockedTools
      );
      for (const toolName of blockedTools) {
        host.commitMemory([
          "fact",
          ["policy_blocked_tool", ["quote", toolName]],
        ]);
      }
      if (setupJournal !== undefined) {
        for (const seedForm of setupJournal(task, round)) {
          host.commitMemory(seedForm);
        }
      }
      for (const defForm of config.helperDefinitions ?? []) {
        host.commitMemory(defForm);
      }
      const promptText =
        task.inputs === undefined
          ? task.task
          : `${task.task}\n\n<structured_inputs>\n${renderStructuredInput(task.inputs, {})}\n</structured_inputs>`;
      const turn = await host.submitUserMessage(promptText, {
        ...(config.maxStepsPerTask === undefined
          ? {}
          : { maxSteps: config.maxStepsPerTask }),
      });
      const answer = turn.assistantMessages.at(-1)?.content ?? "";
      const subResult = {
        answer,
        depth: 0,
        ok: true,
        runId: `${config.id}:r${round}:${task.id}`,
        status: turn.status,
        usage: host.getUsageSummary(),
      } as SubagentInvokeResult;
      const grade = task.evaluate(subResult);
      const score = grade.passed ? 1 : 0;
      const taskArr = perTaskRounds.get(task.id);
      if (taskArr !== undefined) {
        taskArr.push(score);
      }
      totalPassed += score;
      roundPassed += score;
      totalSteps += turn.steps;
      totalModelMs += turn.latency?.modelMs ?? 0;
      totalToolMs += turn.latency?.toolMs ?? 0;
      totalReconcileMs += turn.latency?.reconcileMs ?? 0;
      totalParallelReadWaves += turn.latency?.parallelReadWaves ?? 0;
      totalParallelReadCalls += turn.latency?.parallelReadCalls ?? 0;
      trajectories.push(host.exportAtif());
    }
    perSeedPassRates.push(roundPassed / Math.max(1, tasks.length));
  }
  const snapAfter = budgetPool.getSnapshot();
  const deltaCached = Math.max(
    0,
    snapAfter.cachedTokens - snapBefore.cachedTokens
  );
  const deltaPrompt = Math.max(
    0,
    snapAfter.promptTokens - snapBefore.promptTokens
  );
  const cacheHitPct =
    Math.round((deltaCached / Math.max(1, deltaPrompt + deltaCached)) * 1000) /
    10;
  const costAfter = budgetPool.getSnapshot().usedCostUsd;
  const costUsd = Math.max(0, costAfter - costBefore);
  const totalRuns = tasks.length * roundsPerTask;
  let worstSeed = 1;
  for (const r of perSeedPassRates) {
    if (r < worstSeed) {
      worstSeed = r;
    }
  }
  if (perSeedPassRates.length === 0) {
    worstSeed = 0;
  }
  return {
    metrics: {
      candidateId: config.id,
      costUsd,
      heldOutPassRate: totalPassed / Math.max(1, totalRuns),
      meanSteps: totalSteps / Math.max(1, totalRuns),
      passedRuns: totalPassed,
      perSeedPassRates,
      totalRuns,
      trajectories,
      worstSeedPassRate: worstSeed,
      cacheHitPct,
      modelMs: totalModelMs,
      toolMs: totalToolMs,
      reconcileMs: totalReconcileMs,
      parallelReadWaves: totalParallelReadWaves,
      parallelReadCalls: totalParallelReadCalls,
    },
    perTaskRounds,
  };
};

/** Evaluates baseline vs candidate agent configs across multi-round paired held-out tasks with harness-stats.ts permutation/bootstrap/Wilcoxon/TOST/Holm-Bonferroni statistics and kernel-verified promotion gating. */
export const evaluateAgentCandidates = async (
  request: AgentEvalSuiteRequest
): Promise<AgentEvalSuiteResult> => {
  const budgetPool = request.budgetPool ?? createBudgetPool({});
  const roundsPerTask = Math.max(1, Math.floor(request.roundsPerTask ?? 3));
  const resample = request.resample ?? {};
  const tostMargin = request.tostMargin ?? 0.05;
  const baselineRun = await runCandidateAcrossTasks(
    request.baseline,
    request.tasks,
    roundsPerTask,
    budgetPool,
    request.setupJournal
  );
  const candidateRuns = [] as CandidateRunOutcome[];
  for (const cand of request.candidates) {
    candidateRuns.push(
      await runCandidateAcrossTasks(
        cand,
        request.tasks,
        roundsPerTask,
        budgetPool,
        request.setupJournal
      )
    );
  }
  const rawPerms = [] as PermutationResult[];
  const rawBoots = [] as ClusterBootstrapResult[];
  const rawWilcoxons = [] as WilcoxonResult[];
  const rawTosts = [] as TostEquivalenceResult[];
  for (const run of candidateRuns) {
    const observations = [] as TaskObservation[];
    for (const task of request.tasks) {
      observations.push({
        baselineRounds: baselineRun.perTaskRounds.get(task.id) ?? [],
        taskId: task.id,
        treatmentRounds: run.perTaskRounds.get(task.id) ?? [],
      });
    }
    rawPerms.push(pairedSignFlipPermutation(observations, resample));
    rawBoots.push(hierarchicalClusterBootstrap(observations, resample));
    rawWilcoxons.push(wilcoxonSignedRank(observations));
    rawTosts.push(evaluateTostEquivalence(observations, tostMargin, resample));
  }
  const adjustedP = holmBonferroniAdjust(rawPerms.map((p) => p.pValue));
  const verdicts = [] as AgentCandidateVerdict[];
  const baseMetrics = baselineRun.metrics;
  const baseTenths = toTenths(baseMetrics.heldOutPassRate);
  const floorTenths = toTenths(
    request.minHeldOutFloor ?? baseMetrics.worstSeedPassRate
  );
  const maxCostMicros =
    request.maxCostRatio !== undefined && baseMetrics.costUsd > 0
      ? toMicros(baseMetrics.costUsd * request.maxCostRatio)
      : -1;
  const maxAlphaBp =
    request.maxAlpha === undefined ? -1 : toBasisPoints(request.maxAlpha);
  for (let i = 0; i < candidateRuns.length; i += 1) {
    const run = candidateRuns[i];
    const perm = rawPerms[i];
    const boot = rawBoots[i];
    const wilcoxon = rawWilcoxons[i];
    const tost = rawTosts[i];
    const adjP = adjustedP[i] ?? 1;
    if (
      run !== undefined &&
      perm !== undefined &&
      boot !== undefined &&
      wilcoxon !== undefined &&
      tost !== undefined
    ) {
      const m = run.metrics;
      const candTenths = toTenths(m.heldOutPassRate);
      const worstTenths = toTenths(m.worstSeedPassRate);
      const candCostMicros = toMicros(m.costUsd);
      const pBp = toBasisPoints(adjP);
      const allowed = jazPromotionGateAllows(
        candTenths,
        baseTenths,
        worstTenths,
        floorTenths,
        candCostMicros,
        maxCostMicros,
        pBp,
        maxAlphaBp
      );
      const reasons = [] as string[];
      if (candTenths < baseTenths) {
        reasons.push("held-out pass rate regressed below baseline");
      }
      if (worstTenths < floorTenths) {
        reasons.push("worst-seed pass rate collapsed below floor");
      }
      if (maxCostMicros >= 0 && candCostMicros > maxCostMicros) {
        reasons.push("candidate cost exceeded maxCostRatio cap");
      }
      if (maxAlphaBp >= 0 && pBp > maxAlphaBp) {
        reasons.push("Holm-Bonferroni adjusted p-value exceeded maxAlpha");
      }
      verdicts.push({
        bootstrap: boot,
        candidateId: m.candidateId,
        holmAdjustedPValue: adjP,
        metrics: m,
        permutation: perm,
        promotionAllowed: allowed,
        rejectionReasons: reasons,
        tost,
        wilcoxon,
      });
    }
  }
  const allMetrics = [baseMetrics, ...candidateRuns.map((r) => r.metrics)];
  return {
    baseline: baseMetrics,
    budgetSnapshot: budgetPool.getSnapshot(),
    paretoFrontier: selectCostAdjustedParetoFrontier(allMetrics),
    verdicts,
  };
};

/** Replays an ATIF-v1.6 trajectory prefix deterministically up to stopAtStep, hands off to a candidate liveFallback model, diffs baseline vs candidate ATIF trajectories, and grades the result. */
export const replayEvaluateAtif = async (
  request: AtifReplayEvalRequest
): Promise<AtifReplayEvalResult> => {
  const turns = atifToRecordedTurns(request.baselineAtif);
  const replayAdapter = createReplayModelAdapter({
    liveFallback: request.liveFallback,
    stopAtStep: request.stopAtStep,
    turns,
  });
  const host = await Effect.runPromise(
    createAgentHost({
      model: replayAdapter,
      ...(request.systemPrompt === undefined
        ? {}
        : { systemPrompt: request.systemPrompt }),
      ...(request.workspace === undefined
        ? {}
        : { workspace: request.workspace }),
    })
  );
  for (const defForm of request.helperDefinitions ?? []) {
    host.commitMemory(defForm);
  }
  const firstUserStep = request.baselineAtif.steps.find(
    (s) => s.role === "user"
  );
  const userPrompt =
    request.userMessage ?? firstUserStep?.content ?? "Continue.";
  const turn = await host.submitUserMessage(userPrompt, {
    ...(request.maxSteps === undefined ? {} : { maxSteps: request.maxSteps }),
  });
  const candidateAtif = host.exportAtif();
  const diff = diffAtifTrajectories(request.baselineAtif, candidateAtif);
  const passed = request.evaluate({ atif: candidateAtif, turn });
  return {
    baselineAtif: request.baselineAtif,
    candidateAtif,
    diff,
    passed,
    replayStats: replayAdapter.getStats(),
    turn,
  };
};
