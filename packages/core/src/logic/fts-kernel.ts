// Generated from specs/fts-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified exact full-text relevance scoring, snippet window clamping, and bounded describe pagination kernel (zero floating-point logarithms).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] ftsIdfNumerator is strictly decreasing as document frequency df grows within [1, docCount] (proved: true, proof/valid?: true)
 * - [prove] snippetWindowStart always returns an offset in [0, matchIndex] for non-negative inputs (proved: true, proof/valid?: true)
 * - [prove] clampDescribeCount never exceeds total or a non-negative limit and is always non-negative (proved: true, proof/valid?: true)
 */

/** Exact monotonic IDF numerator `2 * docCount - df + 1` when `1 <= df <= docCount`, or `0` otherwise. */
export const ftsIdfNumerator = (df: number, docCount: number): number =>
  (df <= 0) || (docCount < df) ? 0 : (((2 * docCount) - df) + 1);

/** Exact integer-scaled BM25-style TF-IDF term contribution (milli-units, zero floating-point `Math.log`) for term frequency `tf`, document frequency `df`, and corpus size `docCount`. */
export const ftsTermScore = (tf: number, df: number, docCount: number): number =>
  (tf <= 0) || (df <= 0) || (docCount < df) ? 0 : Math.floor(((1000 * (ftsIdfNumerator(df, docCount) * (2 * tf))) / (df * (tf + 1))));

/** Computes a non-negative snippet start offset clamped at `0` for `matchIndex` and context `radius`. */
export const snippetWindowStart = (matchIndex: number, radius: number): number => {
  if (matchIndex <= 0) {
    return 0;
  }
  if (radius <= 0) {
    return matchIndex;
  }
  if (matchIndex <= radius) {
    return 0;
  }
  return matchIndex - radius;
};

/** Computes the exact number of rows `db/describe` samples from `total` starting at `cursor` with optional `limit` (`-1` means unbounded). */
export const clampDescribeCount = (total: number, cursor: number, limit: number): number => {
  if (total <= 0) {
    return 0;
  }
  if (cursor >= total) {
    return 0;
  }
  if (cursor < 0) {
    if (limit < 0) {
      return total;
    }
    if (limit < total) {
      return limit;
    }
    return total;
  }
  if (limit < 0) {
    return total - cursor;
  }
  if (limit < (total - cursor)) {
    return limit;
  }
  return total - cursor;
};
