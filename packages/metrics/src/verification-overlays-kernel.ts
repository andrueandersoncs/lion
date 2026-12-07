// Generated from specs/metrics/verification-overlays-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure decision kernel for declarative verification config overlay CI tier gating, mandatory skip-reason validation, stale-skip auto-pruning, per-pass plan soundness, and NoREC/TLP metamorphic oracle invariants.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] shouldRunOverlayInProfile isolates nightly overlays from pr CI while enabling all valid tiers in nightly and all profiles (proved: true, proof/valid?: true)
 * - [prove] shouldPruneSkipEntry only prunes direct, executed, passing skip entries and preserves inherited, unexecuted, and failing skips (proved: true, proof/valid?: true)
 * - [prove] isTlpPartitionConsistent rejects every non-zero overlap and every sum mismatch over all integers (proved: true, proof/valid?: true)
 * - [prove] isTrichotomyPartitionConsistent rejects every non-zero overlap and every 3-way sum mismatch over all integers (proved: true, proof/valid?: true)
 * - [prove] isNorecConsistent holds only when optimizedCount is non-negative and equals referenceCount (proved: true, proof/valid?: true)
 * - [prove] isPlanPassSound rejects any non-zero defect count in any of the four plan verification passes (proved: true, proof/valid?: true)
 */

export type CiProfile = "pr" | "nightly" | "all";

export type OverlayTier = "pr" | "nightly";

export type SkipDecision = "run" | "skip-direct" | "skip-inherited";

export const PR_OVERLAY_TIER: OverlayTier = "pr";

export const NIGHTLY_OVERLAY_TIER: OverlayTier = "nightly";

/** Returns true iff tier is one of the recognized overlay CI tiers (pr or nightly). */
export const isValidOverlayTier = (tier: string): boolean =>
  (tier === "pr") || (tier === "nightly");

/** Gates overlay execution by CI profile: pr runs only pr-tier overlays, while nightly and all run both pr and nightly overlays (honoring caveat dk-c-overlay-ci-time-and-skip-rot). */
export const shouldRunOverlayInProfile = (overlayTier: string, ciProfile: string): boolean => {
  if (!(isValidOverlayTier(overlayTier))) {
    return false;
  }
  if ((ciProfile === "nightly") || (ciProfile === "all")) {
    return true;
  }
  if (ciProfile === "pr") {
    return overlayTier === "pr";
  }
  return false;
};

/** Returns true iff a skip entry carries a non-empty trimmed justification reason. */
export const hasValidSkipReason = (reason: string): boolean =>
  ((reason).trim()).length > 0;

/** Classifies a case's skip status as skip-direct, skip-inherited, or run. */
export const classifySkipStatus = (directSkipped: boolean, inheritedSkipped: boolean): SkipDecision => {
  if (directSkipped) {
    return "skip-direct";
  }
  if (inheritedSkipped) {
    return "skip-inherited";
  }
  return "run";
};

/** Returns true iff a skip entry should be auto-pruned: it must be declared directly on the overlay (not inherited), the test case must have been executed, and the test case must have passed. */
export const shouldPruneSkipEntry = (isInherited: boolean, caseExecuted: boolean, casePassed: boolean): boolean =>
  !(isInherited) && caseExecuted && casePassed;

/** Checks SQLancer TLP 2-way partition conservation: zero overlap between P and not-P partitions, non-negative cardinalities, and trueCount + falseCount === totalCount. */
export const isTlpPartitionConsistent = (totalCount: number, trueCount: number, falseCount: number, overlapCount: number): boolean =>
  (overlapCount === 0) && (totalCount >= 0) && (trueCount >= 0) && (falseCount >= 0) && ((trueCount + falseCount) === totalCount);

/** Checks exact numeric 3-way TLP trichotomy conservation (<, =, >): zero pairwise overlap, non-negative cardinalities, and ltCount + eqCount + gtCount === totalCount. */
export const isTrichotomyPartitionConsistent = (totalCount: number, ltCount: number, eqCount: number, gtCount: number, overlapCount: number): boolean =>
  (overlapCount === 0) && (totalCount >= 0) && (ltCount >= 0) && (eqCount >= 0) && (gtCount >= 0) && ((ltCount + (eqCount + gtCount)) === totalCount);

/** Checks SQLancer NoREC equivalence: optimized query row count is non-negative and exactly equals the unoptimized reference evaluation count. */
export const isNorecConsistent = (optimizedCount: number, referenceCount: number): boolean =>
  (optimizedCount >= 0) && (optimizedCount === referenceCount);

/** Checks per-pass structural plan and wire round-trip verification soundness: zero unbound head variables, zero broken strata, zero broken magic guards, and zero round-trip mismatches. */
export const isPlanPassSound = (unboundHeadVars: number, brokenStrata: number, brokenMagicGuards: number, roundTripMismatches: number): boolean =>
  (unboundHeadVars === 0) && (brokenStrata === 0) && (brokenMagicGuards === 0) && (roundTripMismatches === 0);
