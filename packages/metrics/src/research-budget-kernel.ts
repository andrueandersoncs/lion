// Generated from specs/metrics/research-budget-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified budget-cap and yield circuit-breaker kernel enforcing hard per-run, daily, and weekly cent ceilings for nonstop autonomous research.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] checkBudgetAllowance blocks any spend exceeding run, daily, or weekly caps (proved: true, proof/valid?: true)
 * - [prove] shouldCircuitBreakYield holds off below warmup runs and trips accurately on low yield (proved: true, proof/valid?: true)
 */

/** Returns the clamped non-negative remaining budget in cents. */
export const remainingBudgetCents = (spentCents: number, capCents: number): number =>
  spentCents >= capCents ? 0 : (capCents - spentCents);

/** Fail-closed check ensuring nextCostCents fits within per-run, daily, and weekly cent ceilings. */
export const checkBudgetAllowance = (spentRunCents: number, runCapCents: number, spentDayCents: number, dayCapCents: number, spentWeekCents: number, weekCapCents: number, nextCostCents: number): "allow" | "invalid_cost" | "pause_day_cap" | "pause_run_cap" | "pause_week_cap" => {
  if (nextCostCents < 0) {
    return "invalid_cost";
  }
  if ((spentRunCents + nextCostCents) > runCapCents) {
    return "pause_run_cap";
  }
  if ((spentDayCents + nextCostCents) > dayCapCents) {
    return "pause_day_cap";
  }
  if ((spentWeekCents + nextCostCents) > weekCapCents) {
    return "pause_week_cap";
  }
  return "allow";
};

/** Trips auto-pause when at least minRunsBeforeCheck runs completed and exact integer cross-multiplied yield falls below minPromotedPerTenRuns / 10. */
export const shouldCircuitBreakYield = (runsCompleted: number, minRunsBeforeCheck: number, promotedCount: number, minPromotedPerTenRuns: number): boolean =>
  (runsCompleted >= minRunsBeforeCheck) && (runsCompleted > 0) && ((promotedCount * 10) < (runsCompleted * minPromotedPerTenRuns));
