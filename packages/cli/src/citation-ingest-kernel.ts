// Generated from specs/cli/citation-ingest-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified non-averaging DecisionFloors gate, multi-witness fact liveness, invalidation refresh policy, and chunk-overlap clamping for @lionlang/cli prose citation ingest.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] passesDecisionFloors never averages: failing grounded rejects even when all other axes are 100 (proved: true, proof/valid?: true)
 * - [prove] passesDecisionFloors rejects any single axis falling below its floor (proved: true, proof/valid?: true)
 * - [prove] factStands is always false when retracted is true regardless of witnessCount (proved: true, proof/valid?: true)
 * - [prove] needsFactRefresh bypasses cooldown on invalidated citations and stays false when manual (proved: true, proof/valid?: true)
 * - [prove] clampOverlapChars is strictly less than chunkSize for any chunkSize >= 1 and non-negative (proved: true, proof/valid?: true)
 */

/** Conjunctive non-averaging quality gate: returns true iff every single axis meets or exceeds its floor. */
export const passesDecisionFloors = (grounded: number, attribution: number, selfContained: number, atomic: number, useful: number, distinct: number, minGrounded: number, minAttribution: number, minSelfContained: number, minAtomic: number, minUseful: number, minDistinct: number): boolean =>
  (grounded >= minGrounded) && (attribution >= minAttribution) && (selfContained >= minSelfContained) && (atomic >= minAtomic) && (useful >= minUseful) && (distinct >= minDistinct);

/** Multi-witness liveness rule: a fact stands iff it has not been explicitly retracted and at least one live document witnesses it. */
export const factStands = (witnessCount: number, retracted: boolean): boolean =>
  !(retracted) && (witnessCount > 0);

/** Invalidation refresh rule: manual articles never auto-refresh; non-manual articles refresh immediately on any invalidated citation (bypassing cooldown) or once cooldown elapses with new evidence. */
export const needsFactRefresh = (hasInvalidatedCitation: boolean, hasNewEvidence: boolean, cooldownElapsedMs: number, cooldownMs: number, isManual: boolean): boolean =>
  !(isManual) && (hasInvalidatedCitation || (hasNewEvidence && (cooldownElapsedMs >= cooldownMs)));

/** Clamps overlap characters into [0, max(0, chunkSize - 1)] so chunking always makes strict forward progress. */
export const clampOverlapChars = (requestedOverlap: number, chunkSize: number): number => {
  if (chunkSize <= 1) {
    return 0;
  }
  if (requestedOverlap <= 0) {
    return 0;
  }
  if (requestedOverlap >= chunkSize) {
    return chunkSize - 1;
  }
  return requestedOverlap;
};
