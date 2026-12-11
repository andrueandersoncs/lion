// Generated from specs/reference-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified cross-database URI scheme/segment validation and bounded snapshot dependency selector ceiling kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isValidDbRefScheme accepts lion and rejects other schemes (proved: true, proof/valid?: true)
 * - [prove] hasRequiredRefSegments holds iff all three lengths are strictly positive (proved: true, proof/valid?: true)
 * - [prove] exceedsDependencyLimit enforces groupCount in [0, 16] and totalTerms in [0, 256] (proved: true, proof/valid?: true)
 */

/** Maximum selector groups per snapshot dependency registration. */
export const MAX_DEPENDENCY_GROUPS: number = 16;

/** Maximum total terms across all selector groups per registration. */
export const MAX_DEPENDENCY_TERMS: number = 256;

/** True iff URI scheme equals `lion`. */
export const isValidDbRefScheme = (scheme: string): boolean =>
  scheme === "lion";

/** True iff database ID, relation name, and entity key segments are all non-empty. */
export const hasRequiredRefSegments = (dbIdLen: number, relLen: number, keyLen: number): boolean =>
  (dbIdLen > 0) && (relLen > 0) && (keyLen > 0);

/** True iff dependency selector exceeds `MAX_DEPENDENCY_GROUPS` (16) or `MAX_DEPENDENCY_TERMS` (256) or has negative counts. */
export const exceedsDependencyLimit = (groupCount: number, totalTerms: number): boolean =>
  (groupCount < 0) || (totalTerms < 0) || (groupCount > MAX_DEPENDENCY_GROUPS) || (totalTerms > MAX_DEPENDENCY_TERMS);
