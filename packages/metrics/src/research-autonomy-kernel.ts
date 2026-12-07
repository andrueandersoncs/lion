// Generated from specs/metrics/research-autonomy-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for Mission Control autonomous research scheduling, freshness-bounded harvest-to-execute transitions, disjoint inbox lifecycle states, zombie run liveness classification, orphan worktree pruning, and live per-run budget enforcement.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isResearchHarvestStale returns false iff harvestFreshnessMs > 0 and 0 <= harvestAgeMs < harvestFreshnessMs (proved: true, proof/valid?: true)
 * - [prove] selectScheduledResearchAction always advances from fresh harvest to execute when eligible leads and daily cap remain (proved: true, proof/valid?: true)
 * - [prove] selectScheduledResearchAction enforces zero overlap and daily/weekly budget caps universally (proved: true, proof/valid?: true)
 * - [prove] isInboxLeadPendingResearch and inboxStatusFromTerminalPhase keep pending leads strictly disjoint from running and terminal states (proved: true, proof/valid?: true)
 * - [prove] classifyResearchRunLiveness classifies dead PIDs and stale legacy reports as zombie while preserving terminal and alive runs (proved: true, proof/valid?: true)
 * - [prove] computeRemainingRunBudgetCents is always non-negative and strictly bounded by per-run, daily, and weekly remaining caps (proved: true, proof/valid?: true)
 * - [prove] shouldPruneOrphanResearchWorktree and shouldRunFollowupResearchPass fail closed on alive runs, young worktrees, and exhausted budgets (proved: true, proof/valid?: true)
 */

export const DEFAULT_HARVEST_FRESHNESS_MS: number = 21_600_000;

export const DEFAULT_RESEARCH_STALE_TIMEOUT_MS: number = 1_800_000;

export const DEFAULT_ORPHAN_RESEARCH_WT_MIN_AGE_MS: number = 600_000;

export const DEFAULT_RESEARCH_MAX_TURNS: number = 45;

export const DEFAULT_RESEARCH_REPAIR_MAX_TURNS: number = 20;

export const DEFAULT_RESEARCH_REVIEW_MAX_TURNS: number = 15;

/** Returns true iff the cached scout harvest is absent (harvestAgeMs < 0) or has aged past harvestFreshnessMs. */
export const isResearchHarvestStale = (harvestAgeMs: number, harvestFreshnessMs: number): boolean =>
  (harvestFreshnessMs <= 0) || (harvestAgeMs < 0) || (harvestAgeMs >= harvestFreshnessMs);

/** Returns true iff Mission Control should refresh external scout feeds before executing a frontier deep dive (empty inbox, uncovered niches, zero overlap, budget headroom, and stale/missing harvest cache). */
export const shouldRefreshResearchHarvest = (pendingInboxCount: number, uncoveredFrontierCount: number, runningResearchCount: number, spentTodayCents: number, dailyCapCents: number, spentWeekCents: number, weeklyCapCents: number, harvestAgeMs: number, harvestFreshnessMs: number): boolean =>
  (pendingInboxCount <= 0) && (uncoveredFrontierCount > 0) && (runningResearchCount <= 0) && (dailyCapCents > 0) && (weeklyCapCents > 0) && (spentTodayCents < dailyCapCents) && (spentWeekCents < weeklyCapCents) && isResearchHarvestStale(harvestAgeMs, harvestFreshnessMs);

/** Deterministically selects the next autonomous research action (none | scout | execute): prioritizes pending inbox leads, refreshes stale harvests at most once per freshness window, and advances fresh harvests directly into deep-dive execution under charter caps. */
export const selectScheduledResearchAction = (pendingInboxCount: number, uncoveredFrontierCount: number, runningResearchCount: number, spentTodayCents: number, dailyCapCents: number, spentWeekCents: number, weeklyCapCents: number, harvestAgeMs: number, harvestFreshnessMs: number, eligibleLeadCount: number, dailyDeepDivesToday: number, dailyDeepDiveCap: number): "execute" | "none" | "scout" => {
  if ((runningResearchCount > 0) || (dailyCapCents <= 0) || (weeklyCapCents <= 0) || (spentTodayCents >= dailyCapCents) || (spentWeekCents >= weeklyCapCents)) {
    return "none";
  }
  if (pendingInboxCount > 0) {
    return "execute";
  }
  if (shouldRefreshResearchHarvest(pendingInboxCount, uncoveredFrontierCount, runningResearchCount, spentTodayCents, dailyCapCents, spentWeekCents, weeklyCapCents, harvestAgeMs, harvestFreshnessMs)) {
    return "scout";
  }
  if ((eligibleLeadCount > 0) && (dailyDeepDiveCap > 0) && (dailyDeepDivesToday < dailyDeepDiveCap)) {
    return "execute";
  }
  return "none";
};

/** Returns true iff an inbox entry is still awaiting deep research: accepts canonical 'pending' (or empty) and legacy unstarted 'queued' only when neither branchName nor runId is present, rejecting running and terminal states. */
export const isInboxLeadPendingResearch = (status: string, hasBranchName: boolean, hasRunId: boolean): boolean => {
  const norm = ((status).trim()).toLowerCase();
  if ((norm === "") || (norm === "pending")) {
    return true;
  }
  if (norm === "queued") {
    return !(hasBranchName) && !(hasRunId);
  }
  return false;
};

/** Maps a research run terminal landing phase into a disjoint research/inbox.json status, translating merge-queue 'queued' to 'queued_merge' so terminal inbox entries never collide with pending leads. */
export const inboxStatusFromTerminalPhase = (phase: string): "failed" | "landed" | "merged" | "queued_merge" | "staged" => {
  const norm = ((phase).trim()).toLowerCase();
  if (norm === "queued") {
    return "queued_merge";
  }
  if (norm === "queued_merge") {
    return "queued_merge";
  }
  if (norm === "merged") {
    return "merged";
  }
  if (norm === "landed") {
    return "landed";
  }
  if (norm === "staged") {
    return "staged";
  }
  return "failed";
};

/** Returns true iff a persisted research run phase is terminal and no longer requires an active owning process. */
export const isTerminalResearchPhase = (phase: string): boolean => {
  const norm = ((phase).trim()).toLowerCase();
  return (norm === "merged") || (norm === "landed") || (norm === "staged") || (norm === "queued") || (norm === "queued_merge") || (norm === "failed");
};

/** Classifies a persisted research run report into terminal, alive, or zombie: dead positive owner PIDs and stale legacy no-PID runs deterministically classify as zombie for watchdog recovery. */
export const classifyResearchRunLiveness = (isTerminalPhase: boolean, ownerPid: number, pidAlive: boolean, ageMs: number, staleTimeoutMs: number): "alive" | "terminal" | "zombie" => {
  if (isTerminalPhase) {
    return "terminal";
  }
  if ((ownerPid > 0) && pidAlive) {
    return "alive";
  }
  if ((ownerPid > 0) && !(pidAlive)) {
    return "zombie";
  }
  if ((staleTimeoutMs > 0) && (ageMs >= staleTimeoutMs)) {
    return "zombie";
  }
  return "alive";
};

/** Fail-closed guard for pruning orphaned .cache/research-worktrees/<runId> checkouts: requires valid managed slug, zero alive matching runs, and ageMs >= minAgeMs. */
export const shouldPruneOrphanResearchWorktree = (isManagedResearchSlug: boolean, hasAliveRun: boolean, ageMs: number, minAgeMs: number): boolean =>
  isManagedResearchSlug && !(hasAliveRun) && (minAgeMs >= 0) && (ageMs >= minAgeMs);

/** Computes remaining live budget in cents for an executing research run, strictly bounded by min(perRunMaxCents, dailyRemainingCents, weeklyRemainingCents) - spentSoFarCents and floored at 0. */
export const computeRemainingRunBudgetCents = (perRunMaxCents: number, dailyRemainingCents: number, weeklyRemainingCents: number, spentSoFarCents: number): number => {
  if ((perRunMaxCents <= 0) || (dailyRemainingCents <= 0) || (weeklyRemainingCents <= 0)) {
    return 0;
  }
  const m1 = perRunMaxCents < dailyRemainingCents ? perRunMaxCents : dailyRemainingCents;
  const cap = m1 < weeklyRemainingCents ? m1 : weeklyRemainingCents;
  const spent = spentSoFarCents < 0 ? 0 : spentSoFarCents;
  const rem = cap - spent;
  if (rem > 0) {
    return rem;
  }
  return 0;
};

/** Returns true iff remaining live per-run budget still covers the minimum floor needed to launch a self-repair or adversarial self-review pass. */
export const shouldRunFollowupResearchPass = (remainingBudgetCents: number, minPassCents: number): boolean =>
  (minPassCents > 0) && (remainingBudgetCents >= minPassCents);
