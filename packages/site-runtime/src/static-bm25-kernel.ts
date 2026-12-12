// Generated from specs/site-runtime/static-bm25-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified kernel for static docs and changelog pre-compiled BM25 postings limits, bounded OSA fuzzy edit thresholds, and zero-core bundle savings.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampStaticBm25Limit agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] maxFuzzyEditsForTokenLength agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldAcceptFuzzyEdit agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] staticBm25BundleSavingsKb agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampStaticBm25Limit always stays within [1, 100] (proved: true, proof/valid?: true)
 * - [prove] shouldAcceptFuzzyEdit always rejects edits > 2 and requires tokenLen >= 4 for edits >= 1 (proved: true, proof/valid?: true)
 * - [prove] staticBm25BundleSavingsKb saves at least 715 KB when coreBundleKb >= 775 and postingsKb <= 60 (proved: true, proof/valid?: true)
 */

/** Clamps static docs/changelog BM25 result limit into [1, 100]. */
export const clampStaticBm25Limit = (limit: number): number => {
  if (limit <= 1) {
    return 1;
  }
  if (limit >= 100) {
    return 100;
  }
  return limit;
};

/** Returns maximum allowed OSA edit distance for a query token length: 0 for short tokens (< 4), 1 for length 4..6, and 2 for length >= 7. */
export const maxFuzzyEditsForTokenLength = (tokenLen: number): number => {
  if (tokenLen < 4) {
    return 0;
  }
  if (tokenLen < 7) {
    return 1;
  }
  return 2;
};

/** Returns true iff editDistance is non-negative and within maxFuzzyEditsForTokenLength(tokenLen). */
export const shouldAcceptFuzzyEdit = (edits: number, tokenLen: number): boolean =>
  (edits >= 0) && (edits <= maxFuzzyEditsForTokenLength(tokenLen));

/** Computes KB saved by emitting pre-compiled static BM25 postings instead of bundling @lionlang/core. */
export const staticBm25BundleSavingsKb = (coreBundleKb: number, postingsKb: number): number =>
  coreBundleKb <= postingsKb ? 0 : (coreBundleKb - postingsKb);
