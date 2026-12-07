// Generated from specs/search-index-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified lexical search scoring, Block-Max WAND pruning bounds, fuzzy edit-tier ordering, RRF contribution, and search parameter clamping kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] fuzzyEditTierScore strictly separates exact (0), 1-edit, and 2-edit tiers for all tfNorm in (0, 1) (proved: true, proof/valid?: true)
 * - [prove] clampSearchLimit, clampFuzziness, and clampRrfK enforce valid bounds and are idempotent for all integers (proved: true, proof/valid?: true)
 * - [prove] wandCanSkipBlock never drops any document with score >= threshold and wandEffectiveThreshold stays in [0, kthScore] (proved: true, proof/valid?: true)
 * - [invariant] Block-Max WAND cursor traversal preserves block accounting and non-negative threshold invariant (proved: true, proof/valid?: true)
 */

/** Clamps top-k search result limit to at least 1. */
export const clampSearchLimit = (limit: number): number =>
  Math.max(1, limit);

/** Clamps Levenshtein edit budget to `[0, 2]`. */
export const clampFuzziness = (edits: number): number =>
  Math.min(2, Math.max(0, edits));

/** Clamps RRF smoothing constant `k` to at least 1. */
export const clampRrfK = (k: number): number =>
  Math.max(1, k);

/** Kosha-style tiered fuzzy score `(2 - edits) + tfNorm`, guaranteeing exact hits outrank 1-edit hits and 1-edit hits outrank 2-edit hits for `tfNorm` in `(0, 1)`. */
export const fuzzyEditTierScore = (edits: number, tfNorm: number): number =>
  (2 - edits) + tfNorm;

/** Computes one retriever's Reciprocal Rank Fusion contribution `weight / (k + rank)`. */
export const rrfContribution = (rank: number, k: number, weight: number): number =>
  weight / (k + rank);

/** Computes the conservative non-negative Block-Max WAND pruning threshold `max(0, kthScore - margin)` so tie-breaking around `roundScore` is never dropped. */
export const wandEffectiveThreshold = (kthScore: number, margin: number): number =>
  Math.max(0, (kthScore - margin));

/** Returns true when a posting block's upper-bound score is strictly below the active top-k WAND threshold, guaranteeing no document in the block can enter the top-k results. */
export const wandCanSkipBlock = (blockUpperBound: number, threshold: number): boolean =>
  blockUpperBound < threshold;
