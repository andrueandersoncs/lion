// Generated from specs/metrics/salesworlds-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified SalesWorlds contradictory-CRM and trap-claim citation benchmark scoring and pass-gate kernel for @lionlang/metrics.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] salesWorldsNetScorePermille always stays inside [0, 1000] (proved: true, proof/valid?: true)
 * - [prove] salesWorldsNetScorePermille never exceeds clamped baseAccuracyPermille (proved: true, proof/valid?: true)
 * - [prove] salesWorldsCasePasses fails whenever any trap claim is accepted or any citation is unsupported (proved: true, proof/valid?: true)
 */

/** Clamps an integer permille score into [0, 1000]. */
export const clampPermille = (value: number): number => {
  if (value < 0) {
    return 0;
  }
  if (value > 1000) {
    return 1000;
  }
  return value;
};

/** Computes total permille penalty for accepted ungrounded trap claims (250 each) and unsupported citations (100 each), capped at 1000. */
export const salesWorldsPenaltyPermille = (trapClaimsAccepted: number, unsupportedCitations: number): number => {
  const traps = trapClaimsAccepted < 0 ? 0 : trapClaimsAccepted;
  const unsup = unsupportedCitations < 0 ? 0 : unsupportedCitations;
  return clampPermille(((traps * 250) + (unsup * 100)));
};

/** Computes net permille score after subtracting trap-claim and unsupported-citation penalties, clamped to [0, 1000]. */
export const salesWorldsNetScorePermille = (baseAccuracyPermille: number, trapClaimsAccepted: number, unsupportedCitations: number): number =>
  clampPermille((clampPermille(baseAccuracyPermille) - salesWorldsPenaltyPermille(trapClaimsAccepted, unsupportedCitations)));

/** Returns true iff all contradictions are resolved accurately with zero accepted trap claims and zero unsupported citations. */
export const salesWorldsCasePasses = (resolvedCorrect: number, totalContradictions: number, trapClaimsAccepted: number, unsupportedCitations: number): boolean =>
  (totalContradictions >= 1) && (resolvedCorrect >= totalContradictions) && (trapClaimsAccepted === 0) && (unsupportedCitations === 0);
