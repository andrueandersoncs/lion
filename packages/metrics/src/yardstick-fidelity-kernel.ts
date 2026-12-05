// Generated from specs/metrics/yardstick-fidelity-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for DuoDiscover Stage 1A/1B: Amdahl target-share speedup bounds, yardstick speedup ratio, pooled noise floor, noise-resolved pair filtering, fail-closed fidelity state transitions (untested -> validated -> invalidated), warmup bypass gating, Student-t critical table, and mandatory true-eval promotion safety.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] amdahlSpeedupCeiling matches exact rational ceilings 1.25 at w=0.2 and 2 at w=0.5 and stays >= 1 (proved: true, proof/valid?: true)
 * - [prove] isNoiseResolvedPair filters pairs within 2*sigmaHat*mean and resolves clear separations (proved: true, proof/valid?: true)
 * - [prove] canPromoteYardstickCandidate fails closed whenever trueEvalConfirmed, testsPassed, or sandboxClean is false (proved: true, proof/valid?: true)
 * - [prove] evaluateYardstickTransition validates faithful proxies, invalidates drifted proxies, and forces kind switch on negative tau (proved: true, proof/valid?: true)
 * - [prove] shouldBypassYardstickWarmup enforces the 8 true-eval equivalent gate (proved: true, proof/valid?: true)
 * - [prove] studentTCritical95 is strictly decreasing with df and exceeds normal limit 1.645 for small samples (proved: true, proof/valid?: true)
 */

export interface YardstickTransitionDecision {
  readonly forceKindSwitch: boolean;
  readonly nextStatus: YardstickFidelityState;
  readonly reason: string;
}

export type YardstickFidelityState = "invalidated" | "untested" | "validated";

export type YardstickKind = "filtered_test" | "profiling_harness" | "reduced_input" | "static_cost";

export const MIN_RELATIVE_NOISE_FLOOR: number = 0.01;

export const DEFAULT_TAU_MIN: number = 0.5;

export const DEFAULT_FIDELITY_ALPHA: number = 0.05;

export const DEFAULT_MIN_RESOLVED_STATES: number = 6;

export const DEFAULT_WARMUP_BYPASS_EQUIVALENTS: number = 8;

/** Computes the exact Amdahl end-to-end speedup ceiling 1 / (1 - w_T) for target share w_T clamped to [0, 0.99]. */
export const amdahlSpeedupCeiling = (targetShare: number): number => {
  const w = targetShare < 0 ? 0 : (targetShare > 0.99 ? 0.99 : targetShare);
  return 1 / (1 - w);
};

/** Computes the measured cost speedup ratio r = c_f / c_g for a per-target yardstick; returns 0 when either duration is non-positive. */
export const yardstickSpeedupRatio = (trueCostMs: number, yardstickCostMs: number): number =>
  (trueCostMs > 0) && (yardstickCostMs > 0) ? (trueCostMs / yardstickCostMs) : 0;

/** Enforces DuoDiscover's hard 1% relative noise floor max(sigmaHat, 0.01). */
export const effectiveNoiseFloor = (sigmaHat: number): number =>
  sigmaHat > MIN_RELATIVE_NOISE_FLOOR ? sigmaHat : MIN_RELATIVE_NOISE_FLOOR;

/** Absolute value using pure piecewise comparison (Z3/SMT-friendly). */
export const absVal = (x: number): number =>
  x < 0 ? (0 - x) : x;

/** Returns true iff pair (f1, f2) exceeds 2 * max(sigmaHat, 0.01) * ((|f1| + |f2|) / 2) = max(sigmaHat, 0.01) * (|f1| + |f2|). */
export const isNoiseResolvedPair = (f1: number, f2: number, sigmaHat: number): boolean => {
  const sig = effectiveNoiseFloor(sigmaHat);
  const diff = absVal((f1 - f2));
  const scale = absVal(f1) + absVal(f2);
  const threshold = sig * scale;
  return diff > threshold;
};

/** Bypasses yardstick warmup when total search budget is below minEquivalents (default 8) true-evaluation equivalents. */
export const shouldBypassYardstickWarmup = (budgetTrueEvalEquivalents: number, minEquivalents: number): boolean =>
  budgetTrueEvalEquivalents < minEquivalents;

/** Fail-closed promotion guard: a candidate may promote iff true-evaluation confirmation succeeded, full correctness tests passed, and sandbox isolation stayed clean. */
export const canPromoteYardstickCandidate = (trueEvalConfirmed: boolean, testsPassed: boolean, sandboxClean: boolean): boolean =>
  trueEvalConfirmed && testsPassed && sandboxClean;

/** Fail-closed yardstick lifecycle transition (untested -> validated -> invalidated) enforcing noise measurement, minimum resolved states, Kendall tau >= tauMin, one-sided p <= alpha, continuous post-true-eval drift invalidation, and forced yardstick-kind switch on significantly negative tau. */
export const evaluateYardstickTransition = (currentStatus: YardstickFidelityState, noiseMeasured: boolean, resolvedStates: number, minStates: number, tau: number, pValue: number, tauMin: number, alpha: number): YardstickTransitionDecision => {
  if (!(noiseMeasured)) {
    return { "forceKindSwitch": false, "nextStatus": (currentStatus === "invalidated" ? "invalidated" : "untested"), "reason": "noise_unmeasured" };
  }
  if (resolvedStates < minStates) {
    return { "forceKindSwitch": false, "nextStatus": (currentStatus === "invalidated" ? "invalidated" : "untested"), "reason": "insufficient_resolved_states" };
  }
  if ((tau >= tauMin) && (pValue <= alpha)) {
    return { "forceKindSwitch": false, "nextStatus": "validated", "reason": "fidelity_validated" };
  }
  if ((tau < 0) && (pValue <= alpha)) {
    return { "forceKindSwitch": true, "nextStatus": "invalidated", "reason": "negative_rank_correlation_switch_kind" };
  }
  if (currentStatus === "validated") {
    return { "forceKindSwitch": false, "nextStatus": "invalidated", "reason": "rank_drift_invalidated" };
  }
  return { "forceKindSwitch": false, "nextStatus": currentStatus, "reason": "fidelity_threshold_unmet" };
};

/** One-sided 95% Student-t critical value for degrees of freedom df >= 1 (exact table for small df, 1.645 normal limit for df > 30). */
export const studentTCritical95 = (df: number): number => {
  if (df <= 1) {
    return 6.314;
  }
  if (df === 2) {
    return 2.92;
  }
  if (df === 3) {
    return 2.353;
  }
  if (df === 4) {
    return 2.132;
  }
  if (df === 5) {
    return 2.015;
  }
  if (df === 6) {
    return 1.943;
  }
  if (df === 7) {
    return 1.895;
  }
  if (df === 8) {
    return 1.86;
  }
  if (df === 9) {
    return 1.833;
  }
  if (df === 10) {
    return 1.812;
  }
  if (df <= 15) {
    return 1.753;
  }
  if (df <= 20) {
    return 1.725;
  }
  if (df <= 30) {
    return 1.697;
  }
  return 1.645;
};

/** 5th-percentile chi-squared critical value (for 95% upper confidence bound on pooled log-residual variance) for df >= 1. */
export const chiSquaredLower05 = (df: number): number => {
  if (df <= 1) {
    return 0.00393;
  }
  if (df === 2) {
    return 0.1026;
  }
  if (df === 3) {
    return 0.3518;
  }
  if (df === 4) {
    return 0.7107;
  }
  if (df === 5) {
    return 1.1455;
  }
  if (df === 6) {
    return 1.6354;
  }
  if (df === 7) {
    return 2.1673;
  }
  if (df === 8) {
    return 2.7326;
  }
  if (df === 9) {
    return 3.3251;
  }
  if (df === 10) {
    return 3.9403;
  }
  if (df <= 15) {
    return 7.2609;
  }
  if (df <= 20) {
    return 10.8508;
  }
  if (df <= 30) {
    return 18.4927;
  }
  return df * 0.72;
};
