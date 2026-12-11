// Generated from specs/planner-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified cost-based DP join planner cardinality estimation, 4x drift replanning trigger, DP cutoff, and predicate selectivity clamping kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] estimateProbeOutput is zero on empty inputs, bounded by min(outer, inner) on key joins, and penalizes Cartesian products (proved: true, proof/valid?: true)
 * - [prove] shouldReplanForDrift is symmetric, reflexive-false on non-negative counts, quiet below 16, and fires at 4x drift (proved: true, proof/valid?: true)
 * - [prove] shouldUseDpJoinOrder holds iff 2 <= atomCount <= min(maxDpAtoms, 12) (proved: true, proof/valid?: true)
 * - [prove] clampSampleSelectivityPct always maps integers into [1, 100] (proved: true, proof/valid?: true)
 */

/** Maximum contiguous atoms planned with exact bitmask dynamic programming before switching to greedy ordering. */
export const MAX_DP_JOIN_ATOMS: number = 12;

/** Minimum relation row count below which cardinality drift does not trigger replanning. */
const REPLAN_MIN_ROWS: number = 16;

/** Multiplicative row-count change factor (4x) that invalidates a cached join plan. */
const REPLAN_DRIFT_FACTOR: number = 4;

/** Prefix sample size used to estimate selectivity of opaque filter predicates. */
export const PREDICATE_SAMPLE_SIZE: number = 64;

/** Estimates output cardinality of probing `innerCard` rows from `outerCard` inputs given key coverage and `sharedVars`. */
export const estimateProbeOutput = (outerCard: number, innerCard: number, keyCovered: boolean, sharedVars: number): number => {
  if ((outerCard <= 0) || (innerCard <= 0)) {
    return 0;
  }
  if (keyCovered) {
    return Math.min(outerCard, innerCard);
  }
  if (sharedVars >= 2) {
    return Math.max(1, Math.min(outerCard, Math.floor(((innerCard + 3) / 4))));
  }
  if (sharedVars === 1) {
    return Math.max(1, Math.min(outerCard, innerCard));
  }
  return outerCard + (innerCard * 100);
};

/** True iff relation row count drifted by at least 4x and at least one side reached the minimum row floor (16). */
export const shouldReplanForDrift = (plannedRows: number, currentRows: number): boolean =>
  !((plannedRows < REPLAN_MIN_ROWS) && (currentRows < REPLAN_MIN_ROWS)) && ((currentRows >= (plannedRows * REPLAN_DRIFT_FACTOR)) || (plannedRows >= (currentRows * REPLAN_DRIFT_FACTOR)));

/** True iff exact bitmask DP join ordering applies (`2 <= atomCount <= min(maxDpAtoms, MAX_DP_JOIN_ATOMS)`). */
export const shouldUseDpJoinOrder = (atomCount: number, maxDpAtoms: number): boolean =>
  (atomCount >= 2) && (atomCount <= maxDpAtoms) && (atomCount <= MAX_DP_JOIN_ATOMS);

/** Converts a `matched` count out of 64 sampled rows into a clamped selectivity percentage in `[1, 100]`. */
export const clampSampleSelectivityPct = (matched: number): number => {
  if (matched <= 0) {
    return 1;
  }
  if (matched >= PREDICATE_SAMPLE_SIZE) {
    return 100;
  }
  return Math.max(1, Math.floor(((matched * 100) / PREDICATE_SAMPLE_SIZE)));
};
