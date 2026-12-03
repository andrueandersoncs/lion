// Generated from specs/metrics/harness-stats-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure TOST equivalence and paired-task margin decision kernel for @lionlang/metrics.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isTostEquivalent is monotone in margin and always false for negative margin or inverted CI (proved: true, proof/valid?: true)
 */

/** True iff non-negative margin encloses the entire 90% confidence interval [-margin, +margin]. */
export const isTostEquivalent = (ciLow: number, ciHigh: number, margin: number): boolean =>
  (margin >= 0) && (ciLow <= ciHigh) && (ciLow >= (0 - margin)) && (ciHigh <= margin);
