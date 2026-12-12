// Generated from specs/metrics/paired-bench-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure decision kernel for paired alternating median benchmark regression confirmation (30-100 runs), AB/BA alternation schedule, cross-version BWC fixture compatibility, declarative API lifecycle transition rules, and cooperative maxMs budget validation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isBwcFixtureCompatible agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isConfirmedRegression agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isValidMaxMsBudget agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldTriggerConfirmation agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] computeConfirmationRunCount agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] classifyPairedVerdict agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isApiLifecycleState agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampConfirmationRuns always stays within [30, 100] over all integers (proved: true, proof/valid?: true)
 * - [prove] isConfirmedRegression rejects any confirmation run count below 30 (proved: true, proof/valid?: true)
 * - [prove] shouldTriggerConfirmation never fires when initialRatio is below thresholdRatio (proved: true, proof/valid?: true)
 * - [prove] alternatingSideForSlot alternates strictly AB on even pairs and BA on odd pairs (proved: true, proof/valid?: true)
 * - [prove] isApiLifecycleTransitionValid allows monotone promotion and deprecation while forbidding resurrection or demotion (proved: true, proof/valid?: true)
 * - [prove] isBwcFixtureCompatible rejects future minor versions and decode or semantic mismatches (proved: true, proof/valid?: true)
 * - [prove] isValidMaxMsBudget rejects non-positive wall-clock budgets (proved: true, proof/valid?: true)
 */

export type PairedSide = "baseline" | "candidate";

export type PairedVerdict = "pass" | "improvement" | "false-alarm" | "confirmed-regression";

export type ApiLifecycleState = "unstable" | "stable" | "deprecated" | "removed";

export const DEFAULT_INITIAL_PAIR_RUNS: number = 5;

export const SAMPLE_BATCH_SIZE: number = 5;

export const MIN_CONFIRMATION_RUNS: number = 30;

export const MAX_CONFIRMATION_RUNS: number = 100;

export const CONFIRMATION_TARGET_MS: number = 3000;

export const DEFAULT_REGRESSION_THRESHOLD_RATIO: number = 1.1;

/** Clamps an estimated confirmation run count into DuckDB's [30, 100] confirmation band. */
export const clampConfirmationRuns = (estimatedRuns: number): number => {
  if (estimatedRuns < 30) {
    return 30;
  }
  if (estimatedRuns > 100) {
    return 100;
  }
  return estimatedRuns;
};

/** Computes DuckDB-style paired confirmation run count in [30, 100] as a multiple of SAMPLE_BATCH_SIZE (5) targeting targetMs wall time on the faster side. */
export const computeConfirmationRunCount = (baselineMedianMs: number, candidateMedianMs: number, targetMs: number): number =>
  (baselineMedianMs <= 0) || (candidateMedianMs <= 0) || (targetMs <= 0) ? 100 : clampConfirmationRuns((Math.ceil((targetMs / ((baselineMedianMs < candidateMedianMs ? baselineMedianMs : candidateMedianMs) * 5))) * 5));

/** Returns true iff the initial paired median ratio (candidate / baseline) meets or exceeds thresholdRatio, gating 30-100 confirmation runs strictly to suspected regressions (honoring caveat dk-c-bench-ci-duration-and-bwc-fixture-churn). */
export const shouldTriggerConfirmation = (initialRatio: number, thresholdRatio: number): boolean =>
  (thresholdRatio > 1) && (initialRatio >= thresholdRatio);

/** Returns the side to execute for a given pair index and sub-slot (0 or 1), strictly alternating AB on even pairs and BA on odd pairs to cancel systematic thermal or GC drift. */
export const alternatingSideForSlot = (pairIndex: number, subIndex: number): PairedSide => {
  if ((pairIndex % 2) === 0) {
    if (subIndex === 0) {
      return "baseline";
    }
    return "candidate";
  }
  if (subIndex === 0) {
    return "candidate";
  }
  return "baseline";
};

/** Returns true iff a suspected regression remained at or above thresholdRatio across at least MIN_CONFIRMATION_RUNS (30) paired alternating runs. */
export const isConfirmedRegression = (confirmedRatio: number, thresholdRatio: number, confirmedRuns: number): boolean =>
  (confirmedRuns >= 30) && (thresholdRatio > 1) && (confirmedRatio >= thresholdRatio);

/** Classifies a paired benchmark comparison into confirmed-regression, false-alarm, improvement, or pass. */
export const classifyPairedVerdict = (initialRatio: number, confirmedRatio: number, thresholdRatio: number, confirmationRuns: number, hasConfirmed: boolean): PairedVerdict => {
  if (hasConfirmed && isConfirmedRegression(confirmedRatio, thresholdRatio, confirmationRuns)) {
    return "confirmed-regression";
  }
  if (hasConfirmed) {
    return "false-alarm";
  }
  if ((initialRatio > 0) && ((initialRatio * thresholdRatio) <= 1)) {
    return "improvement";
  }
  return "pass";
};

/** Returns true iff a cooperative maxMs wall-clock timeout budget is strictly positive. */
export const isValidMaxMsBudget = (maxMs: number): boolean =>
  maxMs > 0;

/** Returns true iff state is one of the four declarative API lifecycle states (unstable, stable, deprecated, removed). */
export const isApiLifecycleState = (state: string): boolean =>
  (state === "unstable") || (state === "stable") || (state === "deprecated") || (state === "removed");

/** Enforces monotone public API lifecycle evolution: unstable -> stable|removed, stable -> deprecated, deprecated -> removed, and idempotent stays; forbids resurrecting removed APIs or demoting stable APIs back to unstable. */
export const isApiLifecycleTransitionValid = (fromState: string, toState: string): boolean => {
  if (!((isApiLifecycleState(fromState) && isApiLifecycleState(toState)))) {
    return false;
  }
  if (fromState === toState) {
    return true;
  }
  if (fromState === "unstable") {
    return (toState === "stable") || (toState === "removed");
  }
  if (fromState === "stable") {
    return toState === "deprecated";
  }
  if (fromState === "deprecated") {
    return toState === "removed";
  }
  return false;
};

/** Checks whether a frozen minor-release BWC fixture is backward-compatible with the current minor release. */
export const isBwcFixtureCompatible = (fixtureMinor: number, currentMinor: number, decodeOk: boolean, semanticMatch: boolean): boolean =>
  (fixtureMinor >= 0) && (fixtureMinor <= currentMinor) && decodeOk && semanticMatch;
