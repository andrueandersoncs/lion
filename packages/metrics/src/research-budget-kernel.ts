// Generated from specs/metrics/research-budget-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified remaining-budget arithmetic kernel clamping non-negative remaining cent headroom against daily and weekly ceilings for nonstop autonomous research.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] remainingBudgetCents is always non-negative and equals exact cap minus spent when under cap (proved: true, proof/valid?: true)
 */

/** Returns the clamped non-negative remaining budget in cents. */
export const remainingBudgetCents = (spentCents: number, capCents: number): number =>
  spentCents >= capCents ? 0 : (capCents - spentCents);
