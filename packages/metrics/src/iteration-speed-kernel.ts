// Generated from specs/metrics/iteration-speed-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for Iteration Speed SLA scoring, rolling-window trend deltas, trend classification, phase bottleneck share, honest composite Iteration Speed Index, and automatic regression hill-climb triggering.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] scoreLatencyAgainstSlaPct is honest (-1) for unmeasured inputs and bounded in [0, 100] across all canonical SLAs (proved: true, proof/valid?: true)
 * - [prove] scoreLatencyAgainstSlaPct is monotone non-increasing in latency (faster is never scored worse) (proved: true, proof/valid?: true)
 * - [prove] computeIterationTrendDeltaPct is bounded in [-100, 500] and negative iff recent latency strictly improved (proved: true, proof/valid?: true)
 * - [prove] classifyIterationTrendCode partitions all (sampleCount, deltaPct) pairs cleanly into {-1, 0, 1, 2} (proved: true, proof/valid?: true)
 * - [prove] computeIterationSpeedIndexPct is honest (-1) when all loops are unmeasured and bounded in [0, 100] when all loops are measured (proved: true, proof/valid?: true)
 * - [prove] computeIterationSpeedIndexPct reaches 100 iff every measured loop meets SLA (>= 100) when all 4 loops are measured (proved: true, proof/valid?: true)
 * - [prove] computePhaseSharePct is always bounded in [0, 100] for canonical loop totals (proved: true, proof/valid?: true)
 * - [prove] shouldTriggerSpeedRegressionTask strictly suppresses duplicates and triggers on regression or >2x SLA breach (proved: true, proof/valid?: true)
 */

export type IterationTrendStatus = "baseline" | "improving" | "regressing" | "steady";

export type IterationLoopKind = "inner_loop" | "merge_queue" | "pre_commit" | "worker_task";

export const ITERATION_SLA_PRE_COMMIT_MS: number = 60_000;

export const ITERATION_SLA_MERGE_QUEUE_MS: number = 90_000;

export const ITERATION_SLA_WORKER_TASK_MS: number = 180_000;

export const ITERATION_SLA_INNER_LOOP_MS: number = 15_000;

export const ITERATION_TREND_MIN_SAMPLES: number = 4;

export const ITERATION_TREND_IMPROVING_PCT: number = -5;

export const ITERATION_TREND_REGRESSING_PCT: number = 10;

const SLA_MS_FOR_ITERATION_LOOP_TABLE: Readonly<Record<string, number>> = {
  "inner_loop": 15_000,
  "merge_queue": 90_000,
  "pre_commit": 60_000,
  "worker_task": 180_000,
};

/** Returns the target median latency SLA (ms) for a canonical Lion iteration loop kind. */
export const slaMsForIterationLoop = (loopKind: string): number =>
  SLA_MS_FOR_ITERATION_LOOP_TABLE[loopKind] ?? 60_000;

/** Scores a median latency (ms) against its SLA target into [0, 100] (100 when <= SLA, linear decay to 0 at 4x SLA), returning -1 honestly when unmeasured (< 0). */
export const scoreLatencyAgainstSlaPct = (medianMs: number, slaMs: number): number => {
  if (medianMs < 0) {
    return -1;
  }
  if (slaMs <= 0) {
    return 0;
  }
  if (medianMs <= slaMs) {
    return 100;
  }
  if (medianMs >= (slaMs * 4)) {
    return 0;
  }
  return Math.floor(((((slaMs * 4) - medianMs) * 100) / (slaMs * 3)));
};

/** Computes signed percent change from priorMedianMs to recentMedianMs clamped to [-100, 500] (negative = faster/improving, positive = slower/regressing, 0 when prior <= 0 or recent < 0). */
export const computeIterationTrendDeltaPct = (recentMedianMs: number, priorMedianMs: number): number => {
  if ((recentMedianMs < 0) || (priorMedianMs <= 0)) {
    return 0;
  }
  const raw = Math.floor((((recentMedianMs - priorMedianMs) * 100) / priorMedianMs));
  if (raw < -100) {
    return -100;
  }
  if (raw > 500) {
    return 500;
  }
  return raw;
};

/** Classifies rolling iteration velocity trend into integer code: 0=baseline (<4 samples), 1=improving (delta <= -5%), -1=regressing (delta >= +10%), 2=steady. */
export const classifyIterationTrendCode = (sampleCount: number, deltaPct: number): number => {
  if (sampleCount < 4) {
    return 0;
  }
  if (deltaPct <= -5) {
    return 1;
  }
  if (deltaPct >= 10) {
    return -1;
  }
  return 2;
};

/** Maps a verified trend integer code into its canonical Mission Control status label. */
export const trendLabelFromCode = (code: number): IterationTrendStatus => {
  if (code === 1) {
    return "improving";
  }
  if (code === -1) {
    return "regressing";
  }
  if (code === 2) {
    return "steady";
  }
  return "baseline";
};

/** Computes a phase's share of total loop duration bounded in [0, 100]. */
export const computePhaseSharePct = (phaseMs: number, totalMs: number): number => {
  if ((phaseMs <= 0) || (totalMs <= 0)) {
    return 0;
  }
  if (phaseMs >= totalMs) {
    return 100;
  }
  return Math.floor(((phaseMs * 100) / totalMs));
};

const clampScoreTerm = (score: number, weight: number): number => {
  if (score < 0) {
    return 0;
  }
  if (score > 100) {
    return 100 * weight;
  }
  return score * weight;
};

const activeScoreWeight = (score: number, weight: number): number =>
  score < 0 ? 0 : weight;

/** Computes Lion's honest composite Iteration Speed Index in [0, 100] over measured loops (weights: merge_queue 35%, pre_commit 30%, worker_task 20%, inner_loop 15%), returning -1 when zero loops have been measured. */
export const computeIterationSpeedIndexPct = (preCommitScore: number, mergeQueueScore: number, workerScore: number, innerLoopScore: number): number => {
  const totalWeight = activeScoreWeight(preCommitScore, 30) + activeScoreWeight(mergeQueueScore, 35) + activeScoreWeight(workerScore, 20) + activeScoreWeight(innerLoopScore, 15);
  if (totalWeight <= 0) {
    return -1;
  }
  return Math.floor(((clampScoreTerm(preCommitScore, 30) + clampScoreTerm(mergeQueueScore, 35) + clampScoreTerm(workerScore, 20) + clampScoreTerm(innerLoopScore, 15)) / totalWeight));
};

/** Triggers an automatic velocity optimization task iff no optimization task is already open, SLA is positive, and either the rolling trend is regressing (code -1) or median latency exceeds 2x SLA. */
export const shouldTriggerSpeedRegressionTask = (trendCode: number, p50Ms: number, slaMs: number, taskAlreadyOpen: boolean): boolean =>
  !(taskAlreadyOpen) && (slaMs > 0) && ((trendCode === -1) || (p50Ms > (slaMs * 2)));
