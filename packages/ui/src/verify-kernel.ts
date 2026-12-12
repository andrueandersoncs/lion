// Generated from specs/ui/verify-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure decision kernel for @lionlang/ui/verify: fail-closed hard-pass gating, interaction-flow bundle soundness, rubric threshold monotonicity, and multi-column grid row width bounds.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] computeHardPass agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] gridRowRequiredWidth agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isFlowBundleAllProved agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isRubricScorePassing agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] computeHardPass is fail-closed whenever any violation exists or layout or flow fails (proved: true, proof/valid?: true)
 * - [prove] isFlowBundleAllProved rejects any failed invariant, failed BMC, or failed liveness obligation (proved: true, proof/valid?: true)
 * - [prove] isRubricScorePassing is monotonic in score for any fixed threshold (proved: true, proof/valid?: true)
 * - [prove] gridRowRequiredWidth equals cellRequiredPx for a single-column grid regardless of gap (proved: true, proof/valid?: true)
 * - [prove] gridRowRequiredWidth is strictly positive whenever cols >= 1, cellRequiredPx > 0, and gap >= 0 (proved: true, proof/valid?: true)
 */

/** Fail-closed formal verification verdict: returns true iff zero hard violations exist and both layout and interaction flow proofs passed. */
export const computeHardPass = (violationCount: number, layoutOk: boolean, flowOk: boolean): boolean =>
  (violationCount === 0) && layoutOk && flowOk;

/** Fail-closed interaction flow bundle verdict: every present invariant, BMC check, and all liveness obligations must succeed. */
export const isFlowBundleAllProved = (hasInvariant: boolean, invariantProved: boolean, hasBmc: boolean, bmcProved: boolean, failedLivenessCount: number): boolean =>
  (!(hasInvariant) || invariantProved) && (!(hasBmc) || bmcProved) && (failedLivenessCount === 0);

/** Returns true iff an empirical rubric score meets or exceeds its declared passing threshold. */
export const isRubricScorePassing = (score: number, threshold: number): boolean =>
  score >= threshold;

/** Exact minimum horizontal width needed for cols equal grid columns of width cellRequiredPx separated by gapPx. */
export const gridRowRequiredWidth = (cols: number, cellRequiredPx: number, gapPx: number): number =>
  (cols * cellRequiredPx) + ((cols - 1) * gapPx);
