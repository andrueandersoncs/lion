// Generated from specs/metrics/research-autonomy-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified kernel for Mission Control's 24/7 autonomous research pipeline (subscription-uncapped): freshness-gated scout harvest vs deep-dive scheduling, disjoint inbox status lifecycle (pending vs running vs queued_merge), PID/staleness zombie run watchdog classification, and orphan research worktree cleanup.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isResearchHarvestStale is always false for non-negative ages strictly below freshnessWindowMs (proved: true, proof/valid?: true)
 * - [prove] shouldRefreshResearchHarvest never triggers when inbox is pending, frontier is full, research is active, or harvest is fresh (proved: true, proof/valid?: true)
 * - [prove] selectScheduledResearchAction enforces zero overlap universally without USD spend caps (proved: true, proof/valid?: true)
 * - [prove] selectScheduledResearchAction deterministically advances fresh harvests with eligible leads to execute (zero harvest deadlock) (proved: true, proof/valid?: true)
 * - [prove] isInboxLeadPendingResearch and inboxStatusFromTerminalPhase partition active/retrying inbox leads cleanly from terminal merge-queued leads with zero failed status (proved: true, proof/valid?: true)
 * - [prove] classifyResearchRunLiveness and shouldPruneOrphanResearchWorktree distinguish live, terminal, dead-PID, and stale runs while failing closed on unmanaged, young, or active worktrees (proved: true, proof/valid?: true)
 * - [prove] canDispatchManagedResearchLoop universally blocks non-allow charter allowances, tripped fast-crash streaks, and unexpired crash-backoff windows (proved: true, proof/valid?: true)
 * - [prove] formatProcessDiagnosticOutput preserves stdout when stderr is empty, combines both when present, falls back only when both are blank, and respects maxChars (proved: true, proof/valid?: true)
 */

/** Default freshness window for .cache/research-scout/latest-harvest.json (6 hours) so stale harvests refresh automatically while fresh harvests advance directly into deep-dive execution. */
export const DEFAULT_HARVEST_FRESHNESS_MS: number = 21_600_000;

/** Default staleness timeout for non-terminal research runs without a live owner PID or heartbeat update (30 minutes). */
export const DEFAULT_RESEARCH_STALE_TIMEOUT_MS: number = 1_800_000;

/** Minimum age before pruning an orphaned .cache/research-worktrees/<id> directory that has no live research run report (10 minutes). */
export const DEFAULT_ORPHAN_RESEARCH_WT_MIN_AGE_MS: number = 600_000;

/** Default per-pass maxTurns for an initial autonomous deep-dive research agent pass (total turns across continuous WIP-resuming waves are unbounded). */
export const DEFAULT_RESEARCH_MAX_TURNS: number = 80;

/** Default per-pass maxTurns for each targeted 12-gate self-repair pass in the continuous repair loop. */
export const DEFAULT_RESEARCH_REPAIR_MAX_TURNS: number = 40;

/** Default per-pass maxTurns for each adversarial self-review or revision pass in the continuous review loop. */
export const DEFAULT_RESEARCH_REVIEW_MAX_TURNS: number = 25;

/** Returns true iff no scout harvest exists (harvestAgeMs < 0) or the latest harvest is at least freshnessWindowMs old. */
export const isResearchHarvestStale = (harvestAgeMs: number, freshnessWindowMs: number): boolean =>
  (harvestAgeMs < 0) || (harvestAgeMs >= freshnessWindowMs);

/** Returns true iff Mission Control should refresh external scout leads before executing a deep dive: inbox is empty, uncovered MAP-Elites niches remain, no research/scout process is active, and the harvest cache is missing or stale (zero USD spend caps). */
export const shouldRefreshResearchHarvest = (pendingInboxCount: number, uncoveredFrontierCount: number, runningResearchCount: number, harvestAgeMs: number, harvestFreshnessMs: number): boolean =>
  (pendingInboxCount <= 0) && (uncoveredFrontierCount > 0) && (runningResearchCount <= 0) && isResearchHarvestStale(harvestAgeMs, harvestFreshnessMs);

/** Deterministically selects the next autonomous research action (execute | scout | none) without USD spend caps: enforces zero overlap, prioritizes pending human inbox leads, refreshes stale scout harvests once per freshness window, respects dailyDeepDiveCap for scheduled frontier runs, and advances directly into deep-dive execution once a fresh harvest or local lead exists. */
export const selectScheduledResearchAction = (pendingInboxCount: number, uncoveredFrontierCount: number, runningResearchCount: number, harvestAgeMs: number, harvestFreshnessMs: number, eligibleLeadCount: number, dailyDeepDivesToday: number, dailyDeepDiveCap: number): "execute" | "none" | "scout" => {
  if (runningResearchCount > 0) {
    return "none";
  }
  if (pendingInboxCount > 0) {
    return "execute";
  }
  if (shouldRefreshResearchHarvest(pendingInboxCount, uncoveredFrontierCount, runningResearchCount, harvestAgeMs, harvestFreshnessMs)) {
    return "scout";
  }
  if ((dailyDeepDiveCap > 0) && (dailyDeepDivesToday >= dailyDeepDiveCap)) {
    return "none";
  }
  if (eligibleLeadCount > 0) {
    return "execute";
  }
  return "none";
};

/** Returns true iff an inbox lead is eligible to be researched or resumed (new 'pending', live 'retrying' carrying a WIP branch, or legacy unstarted 'queued' without branchName/runId), strictly disjoint from 'running', 'queued_merge', 'merged', 'landed', and 'staged'. */
export const isInboxLeadPendingResearch = (status: string, hasBranchName: boolean, hasRunId: boolean): boolean => {
  const norm = ((status).trim()).toLowerCase();
  return (norm === "") || (norm === "pending") || (norm === "retrying") || ((norm === "queued") && !(hasBranchName) && !(hasRunId));
};

/** Maps a research run completion or WIP-checkpoint phase into a non-failing research/inbox.json status, translating merge-queue 'queued' to 'queued_merge' and non-landed waves to 'retrying' (never 'failed'). */
export const inboxStatusFromTerminalPhase = (phase: string): "landed" | "merged" | "queued_merge" | "retrying" | "staged" => {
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
  return "retrying";
};

/** Returns true iff a persisted research run phase is terminally landed/handed-off (merged, landed, staged, queued, or queued_merge). Retrying checkpoints are non-terminal. */
export const isTerminalResearchPhase = (phase: string): boolean => {
  const norm = ((phase).trim()).toLowerCase();
  return (norm === "merged") || (norm === "landed") || (norm === "staged") || (norm === "queued") || (norm === "queued_merge");
};

/** Returns true iff a persisted research run report is parked or terminal (either terminally landed/queued or parked in retrying awaiting its next round-robin turn) and no longer owns a live PID. */
export const isInactiveResearchPhase = (phase: string): boolean => {
  const norm = ((phase).trim()).toLowerCase();
  return isTerminalResearchPhase(norm) || (norm === "retrying");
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

/** Single canonical predicate returning true iff effective charter/circuit-breaker allowance permits autonomous research execution. */
export const isResearchAllowanceAllowed = (allowance: string): boolean =>
  (allowance).trim() === "allow";

/** Unified scheduler-executor dispatch guard for Mission Control's autonomous research loop: enforces allowance parity (never spawning when charter/yield breaker denies execution), trips on fast-crash threshold, and enforces exponential retry backoff between crashes. */
export const canDispatchManagedResearchLoop = (allowance: string, fastFailures: number, maxFastFailures: number, elapsedSinceLastCrashMs: number, retryCooldownMs: number): boolean =>
  isResearchAllowanceAllowed(allowance) && !(((maxFastFailures > 0) && (fastFailures >= maxFastFailures))) && ((fastFailures <= 0) || (retryCooldownMs <= 0) || (elapsedSinceLastCrashMs >= retryCooldownMs));

/** Formats subprocess diagnostic output without swallowing stdout when stderr is an empty string: combines non-empty stderr and stdout, falls back to fallback only when both are blank, and bounds output to maxChars when positive. */
export const formatProcessDiagnosticOutput = (stderr: string, stdout: string, fallback: string, maxChars: number): string => {
  const err = (stderr).trim();
  const out = (stdout).trim();
  const combined = ((err).length > 0) && ((out).length > 0) ? (err === out ? err : `${err}${"\n"}${out}`) : ((err).length > 0 ? err : ((out).length > 0 ? out : fallback));
  if ((maxChars > 0) && ((combined).length > maxChars)) {
    return (combined).slice(0, maxChars);
  }
  return combined;
};
