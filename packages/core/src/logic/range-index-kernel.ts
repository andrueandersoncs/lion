// Generated from specs/range-index-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified ordered range-index comparison classification, interval boundary matching, and window clamping kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] matchesRangeCmp accepts exact boundary values iff the bound is inclusive (proved: true, proof/valid?: true)
 * - [prove] clampRangeStart and clampRangeEnd always keep start and end within [0, length] for non-negative length (proved: true, proof/valid?: true)
 */

/** Whether a Lion comparison operator constrains a lower bound (`>`, `>=`). */
export const isLowerBoundOp = (op: string): boolean =>
  (op === "number/greaterThan") || (op === "number/greaterThanOrEqualTo") || (op === "string/greaterThan");

/** Whether a Lion comparison operator constrains an upper bound (`<`, `<=`). */
export const isUpperBoundOp = (op: string): boolean =>
  (op === "number/lessThan") || (op === "number/lessThanOrEqualTo") || (op === "string/lessThan");

/** Whether a Lion comparison operator includes its boundary value (`>=`, `<=`). */
export const isInclusiveRangeOp = (op: string): boolean =>
  (op === "number/greaterThanOrEqualTo") || (op === "number/lessThanOrEqualTo");

/** Whether a value with comparison signs `cmpLower = cmp(v, lower)` and `cmpUpper = cmp(v, upper)` falls inside the active interval bounds. */
export const matchesRangeCmp = (cmpLower: number, hasLower: boolean, lowerInclusive: boolean, cmpUpper: number, hasUpper: boolean, upperInclusive: boolean): boolean =>
  (!(hasLower) || (cmpLower > 0) || (lowerInclusive && (cmpLower === 0))) && (!(hasUpper) || (cmpUpper < 0) || (upperInclusive && (cmpUpper === 0)));

/** Clamps a binary-search range start index into `[0, length]`. */
export const clampRangeStart = (index: number, length: number): number => {
  if (index < 0) {
    return 0;
  }
  if (index > length) {
    return length;
  }
  return index;
};

/** Clamps a binary-search range end index into `[start, length]`. */
export const clampRangeEnd = (start: number, end: number, length: number): number => {
  if (end < start) {
    return start;
  }
  if (end > length) {
    return length;
  }
  return end;
};
