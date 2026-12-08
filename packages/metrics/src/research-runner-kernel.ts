// Generated from specs/metrics/research-runner-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified safety and scheduling kernel for branch-isolated nonstop research execution enforcing research/auto/* branch isolation, 12-gate verified auto-landing governance, daily caps, and budget/yield pause gates with self-recovering half-open cooldown.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyEmptyResearchTick exits 0 cleanly on allowed empty frontier while keeping charter allowance denials fail-closed (proved: true, proof/valid?: true)
 * - [prove] assertBranchIsolatedSafety enforces research/auto/* isolation and canAutoLandResearchBranch requires 12/12 gates (proved: true, proof/valid?: true)
 * - [prove] formatAutoBranchName yields a safety-verified branch for valid date+slug and rejects invalid inputs (proved: true, proof/valid?: true)
 * - [prove] clampDailyDeepDiveCap caps daily deep dives to [0, 3] and halts on budget denial (proved: true, proof/valid?: true)
 * - [prove] evaluateRunnerCycleAllowance treats non-positive spend caps as uncapped while enforcing explicit positive caps and yield circuit breaker (proved: true, proof/valid?: true)
 * - [prove] isResearchBranchCoveredByTarget never marks follow-up runs with report at merge-base or unlanded files as covered (proved: true, proof/valid?: true)
 * - [prove] shouldPruneMergedResearchBranch fails closed on unsafe branches, active worktrees, and unmerged research runs (proved: true, proof/valid?: true)
 * - [prove] selectResearchLandingPhase never reports merged, queued, or failed for incomplete runs and distinguishes retrying, merged, queued, and opt-out staged (proved: true, proof/valid?: true)
 * - [prove] resolveEffectiveResearchAllowance fails closed before cooldown/unknown-ts/clock-skew and self-recovers half-open once elapsed >= cooldownMs (proved: true, proof/valid?: true)
 * - [prove] resolveEffectiveResearchAllowance and computeYieldBreakerRemainingMs satisfy universal half-open cooldown soundness (proved: true, proof/valid?: true)
 */

/** Default half-open self-recovery cooldown (60 minutes) after the trailing research yield circuit breaker trips. */
export const DEFAULT_YIELD_BREAKER_COOLDOWN_MS: number = 3_600_000;

/** Fail-closed branch-isolation invariant: returns true iff targetBranch is strictly under research/auto/ without traversal or protected branch names (never executing directly on main/master regardless of allowAutoMergeToMain). */
export const assertBranchIsolatedSafety = (targetBranch: string, allowAutoMergeToMain: boolean): boolean =>
  ((allowAutoMergeToMain === true) || (allowAutoMergeToMain === false)) && (targetBranch !== "main") && (targetBranch !== "master") && (targetBranch).startsWith("research/auto/") && !((targetBranch).includes("..")) && !((targetBranch).includes(" ")) && ((targetBranch).length > 14);

/** Fail-closed 12-gate research auto-landing guard: permits automatic enqueue/landing onto main iff charter allowAutoMergeToMain is true, all 12 quality gates passed, and targetBranch satisfies strict research/auto/* isolation. */
export const canAutoLandResearchBranch = (allowAutoMergeToMain: boolean, passedAllGates: boolean, targetBranch: string): boolean =>
  (allowAutoMergeToMain === true) && (passedAllGates === true) && assertBranchIsolatedSafety(targetBranch, allowAutoMergeToMain);

/** Fail-closed coverage guard: a research/auto/<date>-<slug> branch is already covered on targetBranch iff branch isolation holds, report.md exists on targetBranch, report.md did NOT already exist at merge-base (preventing silent drops of follow-up runs on the same slug), and every newly added research/ file on the branch exists on targetBranch. */
export const isResearchBranchCoveredByTarget = (isSafeResearchBranch: boolean, reportOnTarget: boolean, reportAtMergeBase: boolean, allAddedResearchFilesOnTarget: boolean): boolean =>
  (isSafeResearchBranch === true) && (reportOnTarget === true) && (reportAtMergeBase === false) && (allAddedResearchFilesOnTarget === true);

/** Fail-closed research branch cleanup guard: deletes a local research/auto/* branch iff strict branch isolation holds, no active worktree checks it out, and it is verified merged into targetBranch (ancestor) or strictly covered on targetBranch. */
export const shouldPruneMergedResearchBranch = (isSafeResearchBranch: boolean, hasActiveWorktree: boolean, isMergedIntoTarget: boolean, isCoveredOnTarget: boolean): boolean =>
  (isSafeResearchBranch === true) && (hasActiveWorktree === false) && ((isMergedIntoTarget === true) || (isCoveredOnTarget === true));

/** Deterministically classifies the post-wave lifecycle phase of an autonomous research run: unfinished runs always checkpoint to retrying (never failed), verified merged runs yield merged, queued runs awaiting merge-queue drain yield queued, and explicit opt-out runs yield staged. */
export const selectResearchLandingPhase = (ok: boolean, merged: boolean, mergeQueued: boolean): "merged" | "queued" | "retrying" | "staged" => {
  if (!(ok)) {
    return "retrying";
  }
  if (merged) {
    return "merged";
  }
  if (mergeQueued) {
    return "queued";
  }
  return "staged";
};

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

/** Deterministically checks optional positive USD spend caps (<= 0 means uncapped/subscription mode) and consecutive low-yield circuit-breaker conditions before scheduling deep dives. */
export const evaluateRunnerCycleAllowance = (runCostCents: number, perRunMaxCents: number, spentTodayCents: number, dailyMaxCents: number, spentWeekCents: number, weeklyMaxCents: number, recentPromotions: readonly number[], circuitWindow: number, minPromotions: number): string => {
  const recentLen = (recentPromotions).length;
  const tailSlice = (circuitWindow > 0) && (recentLen >= circuitWindow) ? (recentPromotions).slice((recentLen - circuitWindow), recentLen) : [];
  const recentSum = (tailSlice).reduce(((acc, v) => acc + v), 0);
  if ((perRunMaxCents > 0) && (runCostCents > perRunMaxCents)) {
    return "pause_per_run_cap";
  }
  if ((dailyMaxCents > 0) && ((spentTodayCents + runCostCents) > dailyMaxCents)) {
    return "pause_daily_cap";
  }
  if ((weeklyMaxCents > 0) && ((spentWeekCents + runCostCents) > weeklyMaxCents)) {
    return "pause_weekly_cap";
  }
  if ((circuitWindow > 0) && (recentLen >= circuitWindow) && (recentSum < minPromotions)) {
    return "pause_yield_circuit_breaker";
  }
  return "allow";
};

/** Classifies a scheduled research-runner execute tick with respect to charter allowance and planned run count: executes when plannedCount > 0, exits 0 cleanly (idle_exit_ok) when plannedCount <= 0 and allowance === "allow", and fails closed (charter_blocked) when allowance !== "allow". */
export const classifyEmptyResearchTick = (allowance: string, plannedCount: number): "execute" | "idle_exit_ok" | "charter_blocked" => {
  if (plannedCount > 0) {
    return "execute";
  }
  if (allowance === "allow") {
    return "idle_exit_ok";
  }
  return "charter_blocked";
};

/** Resolves charter circuitBreakerCooldownMin into cooldown milliseconds: negative (< 0, representing omitted) defaults to DEFAULT_YIELD_BREAKER_COOLDOWN_MS (60m), 0 disables automatic half-open cooldown, and positive minutes convert to floor(cooldownMin) * 60000. */
export const computeCharterYieldCooldownMs = (cooldownMin: number): number => {
  if (cooldownMin < 0) {
    return DEFAULT_YIELD_BREAKER_COOLDOWN_MS;
  }
  if (cooldownMin === 0) {
    return 0;
  }
  return Math.floor(cooldownMin) * 60_000;
};

/** Applies self-recovering half-open cooldown to pause_yield_circuit_breaker while preserving all other allowances unchanged: fails closed on unknown timestamps (lastEntryAtMs <= 0), clock skew (nowMs < lastEntryAtMs), disabled cooldown (cooldownMs <= 0), or unexpired cooldown, and transitions half-open to allow once elapsed >= cooldownMs. */
export const resolveEffectiveResearchAllowance = (rawAllowance: string, lastEntryAtMs: number, nowMs: number, cooldownMs: number): string => {
  if (rawAllowance !== "pause_yield_circuit_breaker") {
    return rawAllowance;
  }
  if ((lastEntryAtMs > 0) && (cooldownMs > 0) && (nowMs >= lastEntryAtMs) && ((nowMs - lastEntryAtMs) >= cooldownMs)) {
    return "allow";
  }
  return "pause_yield_circuit_breaker";
};

/** Computes remaining cooldown milliseconds for an active pause_yield_circuit_breaker (0 when not blocked, cooldown disabled, or cooldown elapsed; bounded in [0, cooldownMs] while cooling down). */
export const computeYieldBreakerRemainingMs = (rawAllowance: string, lastEntryAtMs: number, nowMs: number, cooldownMs: number): number => {
  if (rawAllowance !== "pause_yield_circuit_breaker") {
    return 0;
  }
  if (cooldownMs <= 0) {
    return 0;
  }
  if ((lastEntryAtMs <= 0) || (nowMs < lastEntryAtMs)) {
    return cooldownMs;
  }
  const rem = cooldownMs - (nowMs - lastEntryAtMs);
  if (rem > 0) {
    return rem;
  }
  return 0;
};
