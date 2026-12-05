// Generated from specs/metrics/yardstick-fidelity.lion.json by `bun run extract`. Do not edit by hand.
/**
 * DuoDiscover Stage 1A continuous yardstick fidelity verification: pooled log-residual relative noise estimation (sigmaHat 95% UCB), noise-resolved Kendall-tau with deterministic permutation testing, continuous post-true-eval drift invalidation, and Student-t lower-confidence-bound candidate selection.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { chiSquaredLower05, DEFAULT_FIDELITY_ALPHA, DEFAULT_MIN_RESOLVED_STATES, DEFAULT_TAU_MIN, effectiveNoiseFloor, evaluateYardstickTransition, isNoiseResolvedPair, MIN_RELATIVE_NOISE_FLOOR, studentTCritical95, type YardstickFidelityState, type YardstickTransitionDecision } from "./yardstick-fidelity-kernel.ts";

export interface PooledNoiseEstimate {
  readonly df: number;
  readonly groupCount: number;
  readonly measured: boolean;
  readonly sampleStdLog: number;
  readonly sigmaHat: number;
}

export interface YardstickObservation {
  readonly candidateId: string;
  readonly contentHash?: string | undefined;
  readonly trueScore: number;
  readonly yardstickScore: number;
}

export interface NoiseResolvedKendallOptions {
  readonly alpha?: number | undefined;
  readonly minStates?: number | undefined;
  readonly permutations?: number | undefined;
  readonly seed?: number | undefined;
  readonly tauMin?: number | undefined;
}

export interface NoiseResolvedKendallResult {
  readonly concordant: number;
  readonly discordant: number;
  readonly pValue: number;
  readonly resolvedPairs: number;
  readonly resolvedStates: number;
  readonly sigmaHat: number;
  readonly tau: number;
  readonly tiesExcluded: number;
  readonly validated: boolean;
}

export interface YardstickFidelityRecord {
  readonly forceKindSwitch: boolean;
  readonly history: readonly YardstickObservation[];
  readonly lastKendall: NoiseResolvedKendallResult | undefined;
  readonly lastReason: string;
  readonly status: YardstickFidelityState;
  readonly yardstickId: string;
}

export interface StudentTLcbSummary {
  readonly df: number;
  readonly higherIsBetter: boolean;
  readonly lowerConfidenceBound: number;
  readonly mean: number;
  readonly median: number;
  readonly n: number;
  readonly sampleStd: number;
  readonly standardError: number;
  readonly tCritical: number;
  readonly upperConfidenceBound: number;
}

export interface StudentTCandidateInput {
  readonly id: string;
  readonly samples: readonly number[];
}

export interface StudentTSelectionResult {
  readonly candidates: readonly { readonly id: string; readonly stats: StudentTLcbSummary }[];
  readonly winnerId: string | undefined;
  readonly winnerMedian: number | undefined;
  readonly winnerScoreBound: number | undefined;
}

const DEFAULT_KENDALL_PERMUTATIONS = 500;

const DEFAULT_KENDALL_SEED = 20_261_205;

const PRNG_MOD = 2_147_483_647;

const PRNG_MULT = 48_271;

const createSeededPrng = (seed: number): () => number => {
  let state: number = Math.abs(Math.trunc(seed)) % PRNG_MOD;
  if (state === 0) {
    state = 1;
  }
  return () => {
  state = (state * PRNG_MULT) % PRNG_MOD;
  return state / PRNG_MOD;
};
};

const medianOf = (values: readonly number[]): number => {
  if (values.length === 0) {
    return 0;
  }
  const sorted = ([...(values)]).sort(((a: number, b: number) => a - b));
  const mid = Math.floor((sorted.length / 2));
  if ((sorted.length % 2) === 1) {
    return sorted[mid] ?? 0;
  }
  return ((sorted[(mid - 1)] ?? 0) + (sorted[mid] ?? 0)) / 2;
};

/** Pools log-residuals across repeated evaluations of identical content-hashed source snapshots and computes the 95% upper confidence bound on relative noise sigmaHat (with a hard 1% floor). */
export const estimatePooledLogResidualNoise = (repeatedSnapshotGroups: readonly (readonly number[])[]): PooledNoiseEstimate => {
  let ssLog: number = 0;
  let df: number = 0;
  let groupCount: number = 0;
  for (const group of repeatedSnapshotGroups) {
    {
      const pos = group.filter(((v: number) => Number.isFinite(v) && (v > 0)));
      if (pos.length < 2) {
        continue;
      }
      groupCount += 1;
      const logs = pos.map(((v: number) => Math.log(v)));
      const meanLog = logs.reduce(((a: number, b: number) => a + b), 0) / logs.length;
      for (const lv of logs) {
        {
          const r = lv - meanLog;
          ssLog += (r * r);
        }
      }
      df += (logs.length - 1);
    }
  }
  if (df <= 0) {
    return { "df": 0, "groupCount": 0, "measured": false, "sampleStdLog": 0, "sigmaHat": MIN_RELATIVE_NOISE_FLOOR };
  }
  const sampleStdLog = Math.sqrt((ssLog / df));
  const chiLow = chiSquaredLower05(df);
  const ucbLog = Math.sqrt((ssLog / chiLow));
  const sigmaHat = effectiveNoiseFloor(ucbLog);
  return { df, groupCount, "measured": true, sampleStdLog, sigmaHat };
};

const countKendallResolvedPairs = (trueScores: readonly number[], yardstickScores: readonly number[], sigmaHat: number): { readonly concordant: number; readonly discordant: number; readonly resolvedIndices: ReadonlySet<number>; readonly tiesExcluded: number } => {
  let concordant: number = 0;
  let discordant: number = 0;
  let tiesExcluded: number = 0;
  const resolvedIndices = new Set<number>();
  const n = Math.min(trueScores.length, yardstickScores.length);
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      {
        const fi = trueScores[i] ?? 0;
        const fj = trueScores[j] ?? 0;
        if (!(isNoiseResolvedPair(fi, fj, sigmaHat))) {
          continue;
        }
        const gi = yardstickScores[i] ?? 0;
        const gj = yardstickScores[j] ?? 0;
        if (gi === gj) {
          {
            tiesExcluded += 1;
            continue;
          }
        }
        resolvedIndices.add(i);
        resolvedIndices.add(j);
        const prod = (fi - fj) * (gi - gj);
        if (prod > 0) {
          concordant += 1;
        } else {
          discordant += 1;
        }
      }
    }
  }
  return { concordant, discordant, resolvedIndices, tiesExcluded };
};

/** Computes DuoDiscover's noise-resolved Kendall rank correlation tau = (n_c - n_d) / (n_c + n_d) over pairs exceeding 2*sigmaHat*mean (excluding yardstick ties), with a deterministic seeded one-sided permutation test. */
export const computeNoiseResolvedKendallTau = (observations: readonly YardstickObservation[], sigmaHat: number, options: NoiseResolvedKendallOptions = {}): NoiseResolvedKendallResult => {
  const effSigma = effectiveNoiseFloor(sigmaHat);
  const tauMin = options.tauMin ?? DEFAULT_TAU_MIN;
  const alpha = options.alpha ?? DEFAULT_FIDELITY_ALPHA;
  const minStates = options.minStates ?? DEFAULT_MIN_RESOLVED_STATES;
  const reps = Math.max(20, Math.floor((options.permutations ?? DEFAULT_KENDALL_PERMUTATIONS)));
  const seed = options.seed ?? DEFAULT_KENDALL_SEED;
  const fScores = observations.map(((o: YardstickObservation) => o.trueScore));
  const gScores = observations.map(((o: YardstickObservation) => o.yardstickScore));
  const base = countKendallResolvedPairs(fScores, gScores, effSigma);
  const resolvedPairs = base.concordant + base.discordant;
  const resolvedStates = base.resolvedIndices.size;
  if (resolvedPairs === 0) {
    return { "concordant": 0, "discordant": 0, "pValue": 1, "resolvedPairs": 0, resolvedStates, "sigmaHat": effSigma, "tau": 0, "tiesExcluded": base.tiesExcluded, "validated": false };
  }
  const tau = (base.concordant - base.discordant) / resolvedPairs;
  const rand = createSeededPrng(seed);
  const permG = [...(gScores)];
  let extremeCount: number = 0;
  for (let r = 0; r < reps; r += 1) {
    {
      let k: number = permG.length - 1;
      while (k > 0) {
        {
          const swapIdx = Math.floor((rand() * (k + 1)));
          const tmp = permG[k] ?? 0;
          permG[k] = permG[swapIdx] ?? 0;
          permG[swapIdx] = tmp;
          k -= 1;
        }
      }
      const pr = countKendallResolvedPairs(fScores, permG, effSigma);
      const pTot = pr.concordant + pr.discordant;
      const pTau = pTot === 0 ? 0 : ((pr.concordant - pr.discordant) / pTot);
      if (tau >= 0 ? ((pTau + 1e-12) >= tau) : ((pTau - 1e-12) <= tau)) {
        extremeCount += 1;
      }
    }
  }
  const pValue = (1 + extremeCount) / (reps + 1);
  const validated = (resolvedStates >= minStates) && (tau >= tauMin) && (pValue <= alpha);
  return { "concordant": base.concordant, "discordant": base.discordant, pValue, resolvedPairs, resolvedStates, "sigmaHat": effSigma, tau, "tiesExcluded": base.tiesExcluded, validated };
};

/** Re-runs the noise-resolved Kendall-tau fidelity test after every true evaluation at zero extra true-eval cost, transitioning validated yardsticks to invalidated immediately on rank drift (and setting forceKindSwitch on significantly negative tau). */
export const invalidateYardstickOnDrift = (record: YardstickFidelityRecord, newObservation: YardstickObservation, noiseEstimate: PooledNoiseEstimate, options: NoiseResolvedKendallOptions = {}): YardstickFidelityRecord => {
  const filtered = record.history.filter(((o: YardstickObservation) => o.candidateId !== newObservation.candidateId));
  const nextHistory = filtered.concat([newObservation]);
  const kendall = computeNoiseResolvedKendallTau(nextHistory, noiseEstimate.sigmaHat, options);
  const tauMin = options.tauMin ?? DEFAULT_TAU_MIN;
  const alpha = options.alpha ?? DEFAULT_FIDELITY_ALPHA;
  const minStates = options.minStates ?? DEFAULT_MIN_RESOLVED_STATES;
  const decision = evaluateYardstickTransition(record.status, noiseEstimate.measured, kendall.resolvedStates, minStates, kendall.tau, kendall.pValue, tauMin, alpha);
  return { "forceKindSwitch": decision.forceKindSwitch, "history": nextHistory, "lastKendall": kendall, "lastReason": decision.reason, "status": decision.nextStatus, "yardstickId": record.yardstickId };
};

/** Computes median, mean, sample standard deviation, and conservative one-sided 95% Student-t lower/upper confidence bounds so candidate selection penalizes noisy variance rather than rewarding lucky Math.min outliers. */
export const computeStudentTLcb = (samples: readonly number[], higherIsBetter: boolean = true): StudentTLcbSummary => {
  const finite = samples.filter(((v: number) => Number.isFinite(v)));
  const n = finite.length;
  if (n === 0) {
    return { "df": 0, higherIsBetter, "lowerConfidenceBound": 0, "mean": 0, "median": 0, "n": 0, "sampleStd": 0, "standardError": 0, "tCritical": 0, "upperConfidenceBound": 0 };
  }
  const mean = finite.reduce(((a: number, b: number) => a + b), 0) / n;
  const median = medianOf(finite);
  if (n === 1) {
    return { "df": 0, higherIsBetter, "lowerConfidenceBound": mean, mean, median, "n": 1, "sampleStd": 0, "standardError": 0, "tCritical": 0, "upperConfidenceBound": mean };
  }
  const df = n - 1;
  let ss: number = 0;
  for (const v of finite) {
    {
      const d = v - mean;
      ss += (d * d);
    }
  }
  const sampleStd = Math.sqrt((ss / df));
  const se = sampleStd / Math.sqrt(n);
  const tCrit = studentTCritical95(df);
  const margin = tCrit * se;
  const lcb = mean - margin;
  const ucb = mean + margin;
  return { df, higherIsBetter, "lowerConfidenceBound": lcb, mean, median, n, sampleStd, "standardError": se, "tCritical": tCrit, "upperConfidenceBound": ucb };
};

/** Selects the winning candidate by conservative 95% Student-t bound (highest lowerConfidenceBound when higherIsBetter=true; lowest upperConfidenceBound when minimizing latency) and reports the winner's median score. */
export const selectBestByStudentTLcb = (candidates: readonly StudentTCandidateInput[], higherIsBetter: boolean = true): StudentTSelectionResult => {
  const evaluated = candidates.map(((c: StudentTCandidateInput) => ({ "id": c.id, "stats": computeStudentTLcb(c.samples, higherIsBetter) })));
  const nonEmpty = evaluated.filter(((e: { readonly id: string; readonly stats: StudentTLcbSummary }) => e.stats.n > 0));
  if (nonEmpty.length === 0) {
    return { "candidates": evaluated, "winnerId": undefined, "winnerMedian": undefined, "winnerScoreBound": undefined };
  }
  let best: { readonly id: string; readonly stats: StudentTLcbSummary } | undefined = nonEmpty[0];
  for (const cand of nonEmpty.slice(1)) {
    if (best !== undefined) {
      {
        const cBound = higherIsBetter ? cand.stats.lowerConfidenceBound : cand.stats.upperConfidenceBound;
        const bBound = higherIsBetter ? best.stats.lowerConfidenceBound : best.stats.upperConfidenceBound;
        if (higherIsBetter ? (cBound > bBound) : (cBound < bBound)) {
          best = cand;
        }
      }
    }
  }
  if (best === undefined) {
    return { "candidates": evaluated, "winnerId": undefined, "winnerMedian": undefined, "winnerScoreBound": undefined };
  }
  const wBound = higherIsBetter ? best.stats.lowerConfidenceBound : best.stats.upperConfidenceBound;
  return { "candidates": evaluated, "winnerId": best.id, "winnerMedian": best.stats.median, "winnerScoreBound": wBound };
};
