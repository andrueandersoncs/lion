// Generated from specs/metrics/repo-search-ann-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified kernel for conjunctive cross-URL semantic deduplication thresholds, persistent vector-ann hybrid search limits, and bounded fuzzy preflight limits.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isCrossUrlSemanticDuplicate never fires when cosineMilli < minCosineMilli or bm25Milli < minBm25Milli (proved: true, proof/valid?: true)
 * - [prove] isCrossUrlSemanticDuplicate is monotone non-decreasing in both cosineMilli and bm25Milli (proved: true, proof/valid?: true)
 * - [prove] clampHybridSearchLimit stays in [1, 50] and clampPreflightFuzzyLimit stays in [1, 5] (proved: true, proof/valid?: true)
 */

/** Conjunctive non-averaging semantic duplicate decision: returns true iff BOTH cosine similarity (in milli-units) and BM25 lexical score (in milli-units) meet their respective minimum floors. */
export const isCrossUrlSemanticDuplicate = (cosineMilli: number, bm25Milli: number, minCosineMilli: number, minBm25Milli: number): boolean =>
  (cosineMilli >= minCosineMilli) && (bm25Milli >= minBm25Milli);

/** Clamps a positive search result cap into [1, maxCap]. */
const clampPositiveSearchCap = (limit: number, maxCap: number): number => {
  if (limit <= 1) {
    return 1;
  }
  if (limit >= maxCap) {
    return maxCap;
  }
  return limit;
};

/** Clamps repo hybrid BM25 + vector-ann search limit into [1, 50]. */
export const clampHybridSearchLimit = (limit: number): number =>
  clampPositiveSearchCap(limit, 50);

/** Clamps fuzzy work/preflight enrichment hit cap into [1, 5] so preflight output stays compact. */
export const clampPreflightFuzzyLimit = (limit: number): number =>
  clampPositiveSearchCap(limit, 5);
