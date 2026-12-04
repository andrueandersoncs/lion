// Generated from specs/metrics/research-triage-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified 3-tier discovery funnel kernel for Tier-0 zero-cost live_lion_has deduplication, Tier-1 scout triage classification with exploration wildcards, and Tier-2 fail-closed anti-slop discard gating.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] tier0FilterLead skips duplicate URLs and covered features unless novel mechanism is claimed (proved: true, proof/valid?: true)
 * - [prove] evaluateAntiSlopGate fails closed on any single verification failure and stages when all six pass (proved: true, proof/valid?: true)
 * - [prove] classifyTriageOutcome promotes uncovered wildcards and inbox items while rejecting low-signal leads (proved: true, proof/valid?: true)
 */

/** Zero-cost Tier-0 pre-filter skipping already-ingested URLs and features already covered by live_lion_has unless a novel mechanism or speedup is claimed. */
export const tier0FilterLead = (alreadySeenUrl: boolean, alreadyCoveredByLion: boolean, claimsNovelMechanism: boolean): "pass_to_tier1" | "skip_already_covered" | "skip_duplicate" => {
  if (alreadySeenUrl) {
    return "skip_duplicate";
  }
  if (alreadyCoveredByLion && !(claimsNovelMechanism)) {
    return "skip_already_covered";
  }
  return "pass_to_tier1";
};

/** Classifies a triaged lead into promotion, exploration wildcard, archive-only, or rejection while honoring human inbox priority and Bayesian out-of-model uncertainty. */
export const classifyTriageOutcome = (tier0Status: "pass_to_tier1" | "skip_already_covered" | "skip_duplicate", noveltyScore: number, leverageScore: number, isUncoveredNiche: boolean, outOfModelMass: number, isInbox: boolean): "duplicate_of" | "log_to_archive_only" | "promote_explore_wildcard" | "promote_inbox" | "promote_to_deep_dive" | "reject_off_topic" | "skip_covered" => {
  if (tier0Status === "skip_duplicate") {
    return "duplicate_of";
  }
  if (tier0Status === "skip_already_covered") {
    return "skip_covered";
  }
  if (isInbox) {
    return "promote_inbox";
  }
  if ((noveltyScore >= 0.65) && (leverageScore >= 0.65)) {
    return "promote_to_deep_dive";
  }
  if ((isUncoveredNiche || (outOfModelMass >= 0.35)) && (noveltyScore >= 0.5) && (leverageScore >= 0.4)) {
    return "promote_explore_wildcard";
  }
  if ((noveltyScore >= 0.4) || (leverageScore >= 0.4)) {
    return "log_to_archive_only";
  }
  return "reject_off_topic";
};

/** Fail-closed mechanical Tier-2 gate permitting branch staging iff verbatim quotes, unquoted numbers, report prose grounding, repo policy, caveat coverage, and primary source minimums all pass. */
export const evaluateAntiSlopGate = (quotesVerified: boolean, unquotedCount: number, reportProseOk: boolean, policyViolations: number, unexaminedAdoptions: number, primarySourceCount: number): "discard_branch" | "stage_branch" =>
  quotesVerified && (unquotedCount === 0) && reportProseOk && (policyViolations === 0) && (unexaminedAdoptions === 0) && (primarySourceCount >= 1) ? "stage_branch" : "discard_branch";
