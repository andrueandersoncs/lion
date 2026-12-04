// Generated from specs/metrics/jaz-eval-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified cost-adjusted Pareto dominance and Run-5-resistant statistical promotion gate kernel for @lionlang/metrics agent harness evaluation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] dominatesCostAdjusted is strictly irreflexive for every vector (proved: true, proof/valid?: true)
 * - [prove] dominatesCostAdjusted is strictly asymmetric (proved: true, proof/valid?: true)
 * - [prove] dominatesCostAdjusted is strictly transitive (proved: true, proof/valid?: true)
 * - [prove] jazPromotionGateAllows always rejects held-out regression or worst-seed collapse below floor (proved: true, proof/valid?: true)
 * - [prove] jazPromotionGateAllows always enforces active cost cap and p-value ceiling (proved: true, proof/valid?: true)
 */

/** Strict Pareto dominance maximizing held-out pass tenths while minimizing cost micros and mean steps. */
export const dominatesCostAdjusted = (aPassTenths: number, aCostMicros: number, aSteps: number, bPassTenths: number, bCostMicros: number, bSteps: number): boolean =>
  (aPassTenths >= bPassTenths) && (aCostMicros <= bCostMicros) && (aSteps <= bSteps) && ((aPassTenths > bPassTenths) || (aCostMicros < bCostMicros) || (aSteps < bSteps));

/** Fail-closed statistical promotion gate enforcing held-out non-regression, worst-seed floor, optional cost cap (maxAllowedCostMicros >= 0), and optional p-value ceiling in basis points (maxAlphaBp >= 0). */
export const jazPromotionGateAllows = (candHeldOutTenths: number, baseHeldOutTenths: number, worstSeedTenths: number, minFloorTenths: number, candCostMicros: number, maxAllowedCostMicros: number, pValueBp: number, maxAlphaBp: number): boolean =>
  (candHeldOutTenths >= baseHeldOutTenths) && (worstSeedTenths >= minFloorTenths) && ((maxAllowedCostMicros < 0) || (candCostMicros <= maxAllowedCostMicros)) && ((maxAlphaBp < 0) || (pValueBp <= maxAlphaBp));
