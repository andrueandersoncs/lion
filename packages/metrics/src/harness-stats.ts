/**
 * Paired task-level statistical evaluation for agent harness comparisons (permutation, hierarchical cluster bootstrap, exact/normal Wilcoxon, Holm-Bonferroni, TOST equivalence, DiD interaction, and stratified cross-benchmark comparison).
 */

import { isTostEquivalent } from "./harness-stats-kernel.ts";
import {
  computeNoiseResolvedKendallTau,
  estimatePooledLogResidualNoise,
  type NoiseResolvedKendallOptions,
  type NoiseResolvedKendallResult,
  type PooledNoiseEstimate,
  type YardstickObservation,
} from "./yardstick-fidelity.ts";

export interface TaskObservation {
  readonly baselineRounds: readonly number[];
  readonly taskId: string;
  readonly treatmentRounds: readonly number[];
}

export interface ConfidenceInterval {
  readonly high: number;
  readonly low: number;
}

export interface ResampleOptions {
  readonly replicates?: number;
  readonly seed?: number;
}

export interface PermutationResult {
  readonly delta: number;
  readonly pValue: number;
  readonly replicates: number;
  readonly taskCount: number;
}

export interface ClusterBootstrapResult {
  readonly ci90: ConfidenceInterval;
  readonly ci95: ConfidenceInterval;
  readonly delta: number;
  readonly ratio: number | null;
  readonly ratioCi95: ConfidenceInterval | null;
  readonly replicates: number;
}

export interface WilcoxonResult {
  readonly nonZeroCount: number;
  readonly pValue: number;
  readonly statistic: number;
}

export interface TostEquivalenceResult {
  readonly ci90: ConfidenceInterval;
  readonly delta: number;
  readonly equivalent: boolean;
  readonly margin: number;
}

export interface InteractionDiDResult {
  readonly ci95: ConfidenceInterval;
  readonly did: number;
  readonly frontierDelta: number;
  readonly lowerDelta: number;
  readonly matchedTasks: number;
  readonly pPerm: number;
  readonly pWilcoxon: number;
}

export interface StratifiedSetting {
  readonly name: string;
  readonly tasks: readonly TaskObservation[];
}

export interface StratifiedComparisonResult {
  readonly macroCi95: ConfidenceInterval;
  readonly macroDelta: number;
  readonly macroPValue: number;
  readonly microCi95: ConfidenceInterval;
  readonly microDelta: number;
  readonly microPValue: number;
  readonly settingCount: number;
  readonly totalTasks: number;
}

export interface PairedTaskSummary {
  readonly baselineMean: number;
  readonly delta: number;
  readonly diffs: readonly number[];
  readonly ratio: number | null;
  readonly treatmentMean: number;
}

export interface StratifiedSummary {
  readonly diffs: readonly number[];
  readonly tasks: readonly TaskObservation[];
}

const DEFAULT_SEED = 20_261_201;

const DEFAULT_PERMUTATION_REPS = 2000;

const DEFAULT_BOOTSTRAP_REPS = 2000;

const PRNG_MOD = 2_147_483_647;

const PRNG_MULT = 48_271;

const createPrng = (seed: number): (() => number) => {
  let state = Math.abs(Math.floor(seed)) % (PRNG_MOD - 1);
  if (state <= 0) {
    state = 1;
  }
  return () => {
    state = (state * PRNG_MULT) % PRNG_MOD;
    return (state - 1) / (PRNG_MOD - 1);
  };
};

export const meanOf = (values: readonly number[]): number => {
  if (values.length === 0) {
    return 0;
  }
  let sum = 0;
  for (const v of values) {
    sum += v;
  }
  return sum / values.length;
};

const percentile = (sorted: readonly number[], p: number): number => {
  if (sorted.length === 0) {
    return 0;
  }
  if (sorted.length === 1) {
    return sorted[0] ?? 0;
  }
  const clamped = Math.min(1, Math.max(0, p));
  const idx = clamped * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const loVal = sorted[lo] ?? 0;
  const hiVal = sorted[hi] ?? loVal;
  if (lo === hi) {
    return loVal;
  }
  return loVal + (hiVal - loVal) * (idx - lo);
};

const erfApprox = (x: number): number => {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.327_591_1 * ax);
  const poly =
    (((1.061_405_429 * t - 1.453_152_027) * t + 1.421_413_741) * t -
      0.284_496_736) *
      t +
    0.254_829_592;
  const y = 1 - poly * t * Math.exp(0 - ax * ax);
  return sign * y;
};

const standardNormalCdf = (z: number): number =>
  0.5 * (1 + erfApprox(z / Math.SQRT2));

/** Computes task-level paired means, paired differences d_i, grand mean Delta, and mean ratio R. */
export const summarizePairedTasks = (
  tasks: readonly TaskObservation[]
): PairedTaskSummary => {
  if (tasks.length === 0) {
    return {
      baselineMean: 0,
      delta: 0,
      diffs: [],
      ratio: null,
      treatmentMean: 0,
    };
  }
  const treatmentMeans: number[] = [];
  const baselineMeans: number[] = [];
  const diffs: number[] = [];
  for (const task of tasks) {
    const tMean = meanOf(task.treatmentRounds);
    const bMean = meanOf(task.baselineRounds);
    treatmentMeans.push(tMean);
    baselineMeans.push(bMean);
    diffs.push(tMean - bMean);
  }
  const treatmentMean = meanOf(treatmentMeans);
  const baselineMean = meanOf(baselineMeans);
  return {
    baselineMean,
    delta: meanOf(diffs),
    diffs,
    ratio: baselineMean === 0 ? null : treatmentMean / baselineMean,
    treatmentMean,
  };
};

/** Two-sided task-level paired sign-flip permutation test on d_i = y_F - y_B. */
export const pairedSignFlipPermutation = (
  tasks: readonly TaskObservation[],
  options: ResampleOptions = {}
): PermutationResult => {
  const replicates = Math.max(
    1,
    Math.floor(options.replicates ?? DEFAULT_PERMUTATION_REPS)
  );
  const summary = summarizePairedTasks(tasks);
  if (summary.diffs.length === 0) {
    return { delta: 0, pValue: 1, replicates, taskCount: 0 };
  }
  const absObs = Math.abs(summary.delta);
  const rand = createPrng(options.seed ?? DEFAULT_SEED);
  let hits = 0;
  const n = summary.diffs.length;
  for (let b = 0; b < replicates; b += 1) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      const d = summary.diffs[i] ?? 0;
      sum += rand() < 0.5 ? d : 0 - d;
    }
    if (Math.abs(sum / n) + 1e-12 >= absObs) {
      hits += 1;
    }
  }
  return {
    delta: summary.delta,
    pValue: (1 + hits) / (replicates + 1),
    replicates,
    taskCount: n,
  };
};

const resampleMean = (
  rounds: readonly number[],
  rand: () => number
): number => {
  const k = rounds.length;
  if (k === 0) {
    return 0;
  }
  if (k === 1) {
    return rounds[0] ?? 0;
  }
  let sum = 0;
  for (let i = 0; i < k; i += 1) {
    const pick = Math.floor(rand() * k);
    sum += rounds[pick] ?? 0;
  }
  return sum / k;
};

/** Two-level paired cluster bootstrap resampling N tasks with replacement and within-task rounds independently. */
export const hierarchicalClusterBootstrap = (
  tasks: readonly TaskObservation[],
  options: ResampleOptions = {}
): ClusterBootstrapResult => {
  const replicates = Math.max(
    10,
    Math.floor(options.replicates ?? DEFAULT_BOOTSTRAP_REPS)
  );
  const summary = summarizePairedTasks(tasks);
  if (tasks.length === 0) {
    return {
      ci90: { high: 0, low: 0 },
      ci95: { high: 0, low: 0 },
      delta: 0,
      ratio: null,
      ratioCi95: null,
      replicates,
    };
  }
  const rand = createPrng(options.seed ?? DEFAULT_SEED);
  const n = tasks.length;
  const deltas: number[] = [];
  const ratios: number[] = [];
  for (let b = 0; b < replicates; b += 1) {
    let tSum = 0;
    let bSum = 0;
    for (let i = 0; i < n; i += 1) {
      const task = tasks[Math.floor(rand() * n)];
      if (task === undefined) {
        continue;
      }
      tSum += resampleMean(task.treatmentRounds, rand);
      bSum += resampleMean(task.baselineRounds, rand);
    }
    const tMean = tSum / n;
    const bMean = bSum / n;
    deltas.push(tMean - bMean);
    if (bMean !== 0) {
      ratios.push(tMean / bMean);
    }
  }
  deltas.sort((a: number, b: number) => a - b);
  ratios.sort((a: number, b: number) => a - b);
  return {
    ci90: { high: percentile(deltas, 0.95), low: percentile(deltas, 0.05) },
    ci95: { high: percentile(deltas, 0.975), low: percentile(deltas, 0.025) },
    delta: summary.delta,
    ratio: summary.ratio,
    ratioCi95:
      ratios.length > 0
        ? { high: percentile(ratios, 0.975), low: percentile(ratios, 0.025) }
        : null,
    replicates,
  };
};

const assignAverageRanks = (
  ranked: readonly { readonly abs: number; readonly sign: number }[]
): {
  readonly ranks: readonly number[];
  readonly tieSizes: readonly number[];
} => {
  const n = ranked.length;
  const ranks = new Array<number>(n).fill(0);
  const tieSizes: number[] = [];
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (
      j < n &&
      Math.abs((ranked[j]?.abs ?? 0) - (ranked[i]?.abs ?? 0)) <= 1e-12
    ) {
      j += 1;
    }
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k += 1) {
      ranks[k] = avgRank;
    }
    if (j - i > 1) {
      tieSizes.push(j - i);
    }
    i = j;
  }
  return { ranks, tieSizes };
};

const countWilcoxonExtreme = (
  ranks: readonly number[],
  wMin: number,
  idx: number,
  sPos: number,
  sNeg: number
): number => {
  if (idx === ranks.length) {
    return Math.min(sPos, sNeg) <= wMin + 1e-12 ? 1 : 0;
  }
  const r = ranks[idx] ?? 0;
  return (
    countWilcoxonExtreme(ranks, wMin, idx + 1, sPos + r, sNeg) +
    countWilcoxonExtreme(ranks, wMin, idx + 1, sPos, sNeg + r)
  );
};

const exactWilcoxonPValue = (
  ranks: readonly number[],
  wMin: number
): number => {
  const n = ranks.length;
  const total = 2 ** n;
  const extreme = countWilcoxonExtreme(ranks, wMin, 0, 0, 0);
  return Math.min(1, extreme / total);
};

const normalApproxWilcoxonPValue = (
  n: number,
  wMin: number,
  tieSizes: readonly number[]
): number => {
  const meanW = (n * (n + 1)) / 4;
  let tieCorrection = 0;
  for (const t of tieSizes) {
    tieCorrection += t * t * t - t;
  }
  const variance = (n * (n + 1) * (2 * n + 1) - tieCorrection / 2) / 24;
  if (variance <= 0) {
    return 1;
  }
  const z = (Math.abs(wMin - meanW) - 0.5) / Math.sqrt(variance);
  return Math.min(1, Math.max(0, 2 * (1 - standardNormalCdf(Math.max(0, z)))));
};

/** Two-sided Wilcoxon signed-rank test on task-level paired differences d_i. */
export const wilcoxonSignedRank = (
  tasks: readonly TaskObservation[]
): WilcoxonResult => {
  const summary = summarizePairedTasks(tasks);
  const nonZero = summary.diffs.filter((d: number) => Math.abs(d) > 1e-12);
  const n = nonZero.length;
  if (n === 0) {
    return { nonZeroCount: 0, pValue: 1, statistic: 0 };
  }
  const ranked = nonZero
    .map((d: number) => ({ abs: Math.abs(d), sign: d > 0 ? 1 : -1 }))
    .sort(
      (
        a: { readonly abs: number; readonly sign: number },
        b: { readonly abs: number; readonly sign: number }
      ) => a.abs - b.abs
    );
  const rankInfo = assignAverageRanks(ranked);
  let wPos = 0;
  let wNeg = 0;
  for (let k = 0; k < n; k += 1) {
    const r = rankInfo.ranks[k] ?? 0;
    if ((ranked[k]?.sign ?? 1) > 0) {
      wPos += r;
    } else {
      wNeg += r;
    }
  }
  const wMin = Math.min(wPos, wNeg);
  const pValue =
    n <= 14
      ? exactWilcoxonPValue(rankInfo.ranks, wMin)
      : normalApproxWilcoxonPValue(n, wMin, rankInfo.tieSizes);
  return { nonZeroCount: n, pValue, statistic: wMin };
};

/** Holm-Bonferroni step-down FWER adjustment preserving original index order. */
export const holmBonferroniAdjust = (
  pValues: readonly number[]
): readonly number[] => {
  const m = pValues.length;
  if (m === 0) {
    return [];
  }
  const order = pValues
    .map((p: number, index: number) => ({
      index,
      p: Math.min(1, Math.max(0, p)),
    }))
    .sort(
      (
        a: { readonly index: number; readonly p: number },
        b: { readonly index: number; readonly p: number }
      ) => a.p - b.p
    );
  const adjusted = new Array<number>(m).fill(1);
  let runningMax = 0;
  for (let rank = 0; rank < m; rank += 1) {
    const item = order[rank];
    if (item === undefined) {
      continue;
    }
    const candidate = Math.min(1, item.p * (m - rank));
    runningMax = Math.max(runningMax, candidate);
    adjusted[item.index] = runningMax;
  }
  return adjusted;
};

/** TOST equivalence check at alpha = 0.05 certifying equivalence within +-margin when the 90% hierarchical cluster bootstrap CI lies inside [-margin, +margin]. */
export const evaluateTostEquivalence = (
  tasks: readonly TaskObservation[],
  margin: number,
  options: ResampleOptions = {}
): TostEquivalenceResult => {
  const safeMargin = Math.abs(margin);
  const boot = hierarchicalClusterBootstrap(tasks, options);
  return {
    ci90: boot.ci90,
    delta: boot.delta,
    equivalent: isTostEquivalent(boot.ci90.low, boot.ci90.high, safeMargin),
    margin: safeMargin,
  };
};

/** Paired capability x harness Difference-in-Differences interaction test on shared tasks. */
export const pairedInteractionDiD = (options: {
  readonly frontierTasks: readonly TaskObservation[];
  readonly lowerTasks: readonly TaskObservation[];
  readonly replicates?: number;
  readonly seed?: number;
}): InteractionDiDResult => {
  const lowerById = new Map<string, TaskObservation>();
  for (const t of options.lowerTasks) {
    lowerById.set(t.taskId, t);
  }
  const matched: {
    readonly frontier: TaskObservation;
    readonly lower: TaskObservation;
  }[] = [];
  for (const frontier of options.frontierTasks) {
    const lower = lowerById.get(frontier.taskId);
    if (lower !== undefined) {
      matched.push({ frontier, lower });
    }
  }
  const replicates = Math.max(
    10,
    Math.floor(options.replicates ?? DEFAULT_BOOTSTRAP_REPS)
  );
  if (matched.length === 0) {
    return {
      ci95: { high: 0, low: 0 },
      did: 0,
      frontierDelta: 0,
      lowerDelta: 0,
      matchedTasks: 0,
      pPerm: 1,
      pWilcoxon: 1,
    };
  }
  const syntheticDidTasks: TaskObservation[] = matched.map(
    (pair: {
      readonly frontier: TaskObservation;
      readonly lower: TaskObservation;
    }) => ({
      baselineRounds: [
        meanOf(pair.lower.treatmentRounds) - meanOf(pair.lower.baselineRounds),
      ],
      taskId: pair.frontier.taskId,
      treatmentRounds: [
        meanOf(pair.frontier.treatmentRounds) -
          meanOf(pair.frontier.baselineRounds),
      ],
    })
  );
  const frontierSummary = summarizePairedTasks(
    matched.map(
      (m: {
        readonly frontier: TaskObservation;
        readonly lower: TaskObservation;
      }) => m.frontier
    )
  );
  const lowerSummary = summarizePairedTasks(
    matched.map(
      (m: {
        readonly frontier: TaskObservation;
        readonly lower: TaskObservation;
      }) => m.lower
    )
  );
  const did = frontierSummary.delta - lowerSummary.delta;
  const permOpts: ResampleOptions =
    options.seed === undefined
      ? { replicates }
      : { replicates, seed: options.seed };
  const perm = pairedSignFlipPermutation(syntheticDidTasks, permOpts);
  const wilc = wilcoxonSignedRank(syntheticDidTasks);
  const rand = createPrng((options.seed ?? DEFAULT_SEED) + 17);
  const n = matched.length;
  const bootDids: number[] = [];
  for (let b = 0; b < replicates; b += 1) {
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      const pair = matched[Math.floor(rand() * n)];
      if (pair === undefined) {
        continue;
      }
      const fDiff =
        resampleMean(pair.frontier.treatmentRounds, rand) -
        resampleMean(pair.frontier.baselineRounds, rand);
      const lDiff =
        resampleMean(pair.lower.treatmentRounds, rand) -
        resampleMean(pair.lower.baselineRounds, rand);
      sum += fDiff - lDiff;
    }
    bootDids.push(sum / n);
  }
  bootDids.sort((a: number, b: number) => a - b);
  return {
    ci95: {
      high: percentile(bootDids, 0.975),
      low: percentile(bootDids, 0.025),
    },
    did,
    frontierDelta: frontierSummary.delta,
    lowerDelta: lowerSummary.delta,
    matchedTasks: n,
    pPerm: perm.pValue,
    pWilcoxon: wilc.pValue,
  };
};

const runStratifiedPermutations = (
  summaries: readonly StratifiedSummary[],
  totalTasks: number,
  absMacro: number,
  absMicro: number,
  replicates: number,
  seed: number
): { readonly macroPValue: number; readonly microPValue: number } => {
  const permRand = createPrng(seed);
  let macroHits = 0;
  let microHits = 0;
  for (let b = 0; b < replicates; b += 1) {
    let macroSum = 0;
    let microSum = 0;
    for (const s of summaries) {
      let sSum = 0;
      for (const d of s.diffs) {
        sSum += permRand() < 0.5 ? d : 0 - d;
      }
      macroSum += sSum / s.diffs.length;
      microSum += sSum;
    }
    if (Math.abs(macroSum / summaries.length) + 1e-12 >= absMacro) {
      macroHits += 1;
    }
    if (Math.abs(microSum / totalTasks) + 1e-12 >= absMicro) {
      microHits += 1;
    }
  }
  return {
    macroPValue: (1 + macroHits) / (replicates + 1),
    microPValue: (1 + microHits) / (replicates + 1),
  };
};

const runStratifiedBootstrap = (
  summaries: readonly StratifiedSummary[],
  totalTasks: number,
  replicates: number,
  seed: number
): {
  readonly macroCi95: ConfidenceInterval;
  readonly microCi95: ConfidenceInterval;
} => {
  const bootRand = createPrng(seed);
  const macroBoots: number[] = [];
  const microBoots: number[] = [];
  for (let b = 0; b < replicates; b += 1) {
    let macroSum = 0;
    let microSum = 0;
    for (const s of summaries) {
      const n = s.tasks.length;
      let sSum = 0;
      for (let i = 0; i < n; i += 1) {
        const task = s.tasks[Math.floor(bootRand() * n)];
        if (task === undefined) {
          continue;
        }
        sSum +=
          resampleMean(task.treatmentRounds, bootRand) -
          resampleMean(task.baselineRounds, bootRand);
      }
      macroSum += sSum / n;
      microSum += sSum;
    }
    macroBoots.push(macroSum / summaries.length);
    microBoots.push(microSum / totalTasks);
  }
  macroBoots.sort((a: number, b: number) => a - b);
  microBoots.sort((a: number, b: number) => a - b);
  return {
    macroCi95: {
      high: percentile(macroBoots, 0.975),
      low: percentile(macroBoots, 0.025),
    },
    microCi95: {
      high: percentile(microBoots, 0.975),
      low: percentile(microBoots, 0.025),
    },
  };
};

/** Stratified cross-benchmark aggregation computing macro and micro deltas, 95% cluster bootstrap CIs, and stratified sign-flip permutation p-values. */
export const stratifiedCompare = (
  settings: readonly StratifiedSetting[],
  options: ResampleOptions = {}
): StratifiedComparisonResult => {
  const nonEmpty = settings.filter(
    (s: StratifiedSetting) => s.tasks.length > 0
  );
  const replicates = Math.max(
    10,
    Math.floor(options.replicates ?? DEFAULT_BOOTSTRAP_REPS)
  );
  if (nonEmpty.length === 0) {
    return {
      macroCi95: { high: 0, low: 0 },
      macroDelta: 0,
      macroPValue: 1,
      microCi95: { high: 0, low: 0 },
      microDelta: 0,
      microPValue: 1,
      settingCount: 0,
      totalTasks: 0,
    };
  }
  const summaries: StratifiedSummary[] = nonEmpty.map(
    (s: StratifiedSetting) => ({
      diffs: summarizePairedTasks(s.tasks).diffs,
      tasks: s.tasks,
    })
  );
  const totalTasks = summaries.reduce(
    (acc: number, s: StratifiedSummary) => acc + s.tasks.length,
    0
  );
  const macroDelta = meanOf(
    summaries.map((s: StratifiedSummary) => meanOf(s.diffs))
  );
  const microDelta =
    summaries.reduce(
      (acc: number, s: StratifiedSummary) =>
        acc + s.diffs.reduce((a: number, b: number) => a + b, 0),
      0
    ) / totalTasks;
  const seed = options.seed ?? DEFAULT_SEED;
  const perms = runStratifiedPermutations(
    summaries,
    totalTasks,
    Math.abs(macroDelta),
    Math.abs(microDelta),
    replicates,
    seed
  );
  const boots = runStratifiedBootstrap(
    summaries,
    totalTasks,
    replicates,
    seed + 31
  );
  return {
    macroCi95: boots.macroCi95,
    macroDelta,
    macroPValue: perms.macroPValue,
    microCi95: boots.microCi95,
    microDelta,
    microPValue: perms.microPValue,
    settingCount: summaries.length,
    totalTasks,
  };
};

/** Combines pooled log-residual noise estimation (sigmaHat 95% UCB) with DuoDiscover noise-resolved Kendall-tau fidelity verification. */
export const evaluateYardstickFidelity = (
  observations: readonly YardstickObservation[],
  repeatedSnapshotGroups: readonly (readonly number[])[],
  options: NoiseResolvedKendallOptions = {}
): {
  readonly kendall: NoiseResolvedKendallResult;
  readonly noise: PooledNoiseEstimate;
  readonly sigmaHat: number;
} => {
  const noise = estimatePooledLogResidualNoise(repeatedSnapshotGroups);
  const sigmaHat = noise.sigmaHat;
  const kendall = computeNoiseResolvedKendallTau(
    observations,
    sigmaHat,
    options
  );
  return { kendall, noise, sigmaHat };
};
