// Generated from specs/metrics/research-runner-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified safety and scheduling kernel for branch-isolated nonstop research execution enforcing research/auto/* branch isolation, HITL no-auto-merge governance, daily review-queue caps, and budget/yield pause gates.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] assertBranchIsolatedSafety blocks main, master, auto-merge-true, traversal, and unprefixed branches (proved: true, proof/valid?: true)
 * - [prove] formatAutoBranchName yields a safety-verified branch for valid date+slug and rejects invalid inputs (proved: true, proof/valid?: true)
 * - [prove] clampDailyDeepDiveCap caps daily deep dives to [0, 3] and halts on budget denial (proved: true, proof/valid?: true)
 * - [prove] evaluateRunnerCycleAllowance enforces per-run, daily, weekly, and yield circuit-breaker pause gates (proved: true, proof/valid?: true)
 */

/** Fail-closed branch-isolation invariant: returns true iff auto-merge to main is disabled and targetBranch is strictly under research/auto/ without traversal or protected branch names. */
export const assertBranchIsolatedSafety = (targetBranch: string, allowAutoMergeToMain: boolean): boolean =>
  (allowAutoMergeToMain === false) && (targetBranch !== "main") && (targetBranch !== "master") && (targetBranch).startsWith("research/auto/") && !((targetBranch).includes("..")) && !((targetBranch).includes(" ")) && ((targetBranch).length > 14);

/** Formats a strictly isolated research/auto/<YYYYMMDD>-<slug> branch name, returning empty string when dateCompact or slug is empty or unsafe. */
export const formatAutoBranchName = (dateCompact: string, slug: string): string => {
  const cleanDate = (dateCompact).trim();
  const cleanSlug = ((slug).trim()).toLowerCase();
  if (((cleanDate).length !== 8) || ((cleanSlug).length === 0) || (cleanSlug).includes("..") || (cleanSlug).includes(" ") || (cleanSlug).includes("/") || (cleanSlug === "main") || (cleanSlug === "master")) {
    return "";
  }
  return `${"research/auto/"}${cleanDate}${"-"}${cleanSlug}`;
};

/** Enforces the human review-queue bottleneck gate (1-3 deep dives/day, or 0 when budget is exhausted or requested/charter cap is non-positive). */
export const clampDailyDeepDiveCap = (requested: number, charterCap: number, budgetAllowed: boolean): number => {
  if (!(budgetAllowed) || (requested <= 0) || (charterCap <= 0)) {
    return 0;
  }
  const r = Math.floor(requested);
  const c = Math.floor(charterCap);
  const m1 = r < c ? r : c;
  if (m1 > 3) {
    return 3;
  }
  return m1;
};

/** Deterministically checks per-run, daily, weekly budget caps and consecutive low-yield circuit-breaker conditions before scheduling deep dives. */
export const evaluateRunnerCycleAllowance = (runCostCents: number, perRunMaxCents: number, spentTodayCents: number, dailyMaxCents: number, spentWeekCents: number, weeklyMaxCents: number, recentPromotions: readonly number[], circuitWindow: number, minPromotions: number): string => {
  const recentLen = (recentPromotions).length;
  const tailSlice = (circuitWindow > 0) && (recentLen >= circuitWindow) ? (recentPromotions).slice((recentLen - circuitWindow), recentLen) : [];
  const recentSum = (tailSlice).reduce(((acc, v) => acc + v), 0);
  if (runCostCents > perRunMaxCents) {
    return "pause_per_run_cap";
  }
  if ((spentTodayCents + runCostCents) > dailyMaxCents) {
    return "pause_daily_cap";
  }
  if ((spentWeekCents + runCostCents) > weeklyMaxCents) {
    return "pause_weekly_cap";
  }
  if ((circuitWindow > 0) && (recentLen >= circuitWindow) && (recentSum < minPromotions)) {
    return "pause_yield_circuit_breaker";
  }
  return "allow";
};
