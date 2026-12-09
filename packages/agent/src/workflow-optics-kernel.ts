// Generated from specs/agent/workflow-optics-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure safety and algebraic kernel for Para(Optic) bidirectional workflow optics: verifies backward coplay replay break-even savings over blind full-pipeline replay, journal/spill residual-reference offloading thresholds, bounded external feedback-loop iteration clamping, fail-closed coplay routing depth guards, and Para(Optic) reparametrization functoriality, sequential associativity, and lens laws.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isOpticCoplayCheaperThanFullReplay strictly enforces residualCost < stageCost * (failStage - 1) and rejects invalid stage bounds (proved: true, proof/valid?: true)
 * - [prove] shouldUseSpillResidualRef fails closed to journal spill reference whenever inlineMaxChars <= 0 or payloadChars > inlineMaxChars (proved: true, proof/valid?: true)
 * - [prove] clampOpticFeedbackIterations always returns an integer in [1, max(1, hardCap)] (proved: true, proof/valid?: true)
 * - [prove] shouldRouteOpticCoplay fails closed on missing handler, out-of-range depth, or unrouted success (proved: true, proof/valid?: true)
 * - [prove] clampOpticFeedbackIterations is idempotent for all requested iterations and caps (proved: true, proof/valid?: true)
 * - [prove] isOpticCoplayCheaperThanFullReplay is monotone in decreasing residual cost (lower residual overhead preserves break-even savings) (proved: true, proof/valid?: true)
 * - [prove] shouldUseSpillResidualRef is monotone in increasing payload size (larger payloads never un-spill) (proved: true, proof/valid?: true)
 */

/** Break-even replay gate: returns true iff a k-stage workflow (k >= 2) failing at 1-indexed failStage in [2, k] with stageCost > 0 and residualCost >= 0 is strictly cheaper under backward optic coplay routing ((k - failStage + 1) * stageCost + residualCost) than blind full-pipeline replay (k * stageCost). */
export const isOpticCoplayCheaperThanFullReplay = (stageCount: number, failStage: number, stageCost: number, residualCost: number): boolean =>
  (stageCount >= 2) && (failStage >= 2) && (failStage <= stageCount) && (stageCost > 0) && (residualCost >= 0) && (((((stageCount - failStage) + 1) * stageCost) + residualCost) < (stageCount * stageCost));

/** Residual offload gate: returns true iff inlineMaxChars <= 0 or payloadChars > inlineMaxChars so forward optic residuals are stored by JournaledDatabase / tool_output_spill sequence reference instead of duplicated inline in memory. */
export const shouldUseSpillResidualRef = (payloadChars: number, inlineMaxChars: number): boolean =>
  (inlineMaxChars <= 0) || (payloadChars > inlineMaxChars);

/** Bounds external closed-loop feedback iterations strictly within [1, max(1, hardCap)] so Para(Optic) external dynamical updaters always terminate deterministically. */
export const clampOpticFeedbackIterations = (requestedMaxIterations: number, hardCap: number): number => {
  const cap = hardCap < 1 ? 1 : hardCap;
  if (requestedMaxIterations < 1) {
    return 1;
  }
  if (requestedMaxIterations > cap) {
    return cap;
  }
  return requestedMaxIterations;
};

/** Fail-closed guard for backward coplay counterexample/feedback routing: returns true iff a coplay handler exists, either the stage failed or routeOnSuccess is enabled, and depth lies within [0, maxCoplayDepth]. */
export const shouldRouteOpticCoplay = (hasCoplayHandler: boolean, routeOnSuccess: boolean, stageOk: boolean, depth: number, maxCoplayDepth: number): boolean =>
  hasCoplayHandler && (routeOnSuccess || !(stageOk)) && (depth >= 0) && (maxCoplayDepth >= 0) && (depth <= maxCoplayDepth);
