// Generated from specs/metrics/worker-verifier-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified independent verification gate, bounded critique-round cap (<= 2), epoch-bound gate admissibility, and declarative integrity mode cheating/anti-mock blocking predicates.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] requiresIndependentVerifier skips XS/S (isFeatureMag=false) under standard mode (rank=0) and always requires verification for M/L/P-N (proved: true, proof/valid?: true)
 * - [prove] clampVerifierRounds always lies within [0, 2] (proved: true, proof/valid?: true)
 * - [prove] canRunVerifierCritiqueRound never permits a 3rd critique round (completedRounds >= 2) (proved: true, proof/valid?: true)
 * - [prove] isVerificationGateAdmissible rejects stale epochs, self-verification, cheating flags > 0, and missing evidence hashes (proved: true, proof/valid?: true)
 * - [prove] integrityModeBlocksCheating always blocks positive screenCheating hits across every integrity rank (proved: true, proof/valid?: true)
 */

/** Returns true iff independent verification is required: M/L/P-N feature magnitude tasks always require it; XS/S tasks skip it under standard mode (rank 0) and require it under strict (1) or benchmark (2). */
export const requiresIndependentVerifier = (isFeatureMag: boolean, integrityRank: number): boolean =>
  isFeatureMag || (integrityRank >= 1);

/** Clamps requested verifier critique rounds into the formally bounded interval [0, 2]. */
export const clampVerifierRounds = (requested: number): number => {
  if (requested <= 0) {
    return 0;
  }
  if (requested > 2) {
    return 2;
  }
  return requested;
};

/** Returns true iff completedRounds is non-negative, strictly below maxRounds, and strictly below the hard upper bound of 2 critique rounds. */
export const canRunVerifierCritiqueRound = (completedRounds: number, maxRounds: number): boolean =>
  (maxRounds > 0) && (completedRounds >= 0) && (completedRounds < maxRounds) && (completedRounds < 2);

/** Epoch-bound verification gate admissibility: requires passed verdict, distinct verifier identity, exact epoch equality, zero cheating flags, and a non-empty evidence hash. */
export const isVerificationGateAdmissible = (gateEpoch: number, taskEpoch: number, verifierDistinct: boolean, passed: boolean, cheatingFlags: number, hasEvidenceHash: boolean): boolean =>
  passed && verifierDistinct && (gateEpoch === taskEpoch) && (cheatingFlags === 0) && hasEvidenceHash;

/** Declarative integrity mode blocker: any screenCheating hit blocks in all modes; anti-mock shortcuts additionally block under strict (rank 1) and benchmark (rank 2) modes. */
export const integrityModeBlocksCheating = (integrityRank: number, cheatingHits: number, antiMockHits: number): boolean =>
  (cheatingHits > 0) || ((integrityRank >= 1) && (antiMockHits > 0));
