// Generated from specs/range-index-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified ordered range-index comparison classification, canonical comparison-op normalization/flipping, interval boundary matching, and window clamping kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] invertMonotoneOp flips iff decreasing, rejects zero-factor and right-hand division, and linear preimage inversion is an exact equivalence (proved: true, proof/valid?: true)
 * - [prove] isRangeContradictoryCmp detects empty intervals and shouldUseKeyedRange never selects ranges larger than the equality bucket (proved: true, proof/valid?: true)
 * - [prove] matchesRangeCmp accepts exact boundary values iff the bound is inclusive (proved: true, proof/valid?: true)
 * - [prove] clampRangeStart and clampRangeEnd always keep start and end within [0, length] for non-negative length (proved: true, proof/valid?: true)
 * - [prove] flipComparisonOp is an involution on ordered comparisons, swaps lower/upper direction, preserves inclusivity, and normalizeComparisonOp covers all NUMERIC_ORDER_OPS (proved: true, proof/valid?: true)
 */

export type NormalizedCmpOp = "!=" | "<" | "<=" | "=" | ">" | ">=";

/** Canonical list of Lion numeric ordering comparison operators. */
export const NUMERIC_ORDER_OPS: readonly string[] = ["number/greaterThan","number/greaterThanOrEqualTo","number/lessThan","number/lessThanOrEqualTo"];

const FLIP_COMPARISON_OP_TABLE: Readonly<Record<string, string | undefined>> = {
  "number/greaterThan": "number/lessThan",
  "number/greaterThanOrEqualTo": "number/lessThanOrEqualTo",
  "number/lessThan": "number/greaterThan",
  "number/lessThanOrEqualTo": "number/greaterThanOrEqualTo",
  "string/greaterThan": "string/lessThan",
  "string/lessThan": "string/greaterThan",
};

/** Reverses an ordered Lion comparison operator when swapping operands (`a < b` <=> `b > a`), or undefined if not an ordered comparison. */
export const flipComparisonOp = (op: string): string | undefined =>
  FLIP_COMPARISON_OP_TABLE[op];

const NORMALIZE_COMPARISON_OP_TABLE: Readonly<Record<string, NormalizedCmpOp | undefined>> = {
  "!=": "!=",
  "<": "<",
  "<=": "<=",
  "=": "=",
  ">": ">",
  ">=": ">=",
  "number/equals?": "=",
  "number/greaterThan": ">",
  "number/greaterThanOrEqualTo": ">=",
  "number/lessThan": "<",
  "number/lessThanOrEqualTo": "<=",
};

/** Normalizes a Lion symbolic or namespaced numeric comparison operator to its canonical operator token, or undefined if not a comparison. */
export const normalizeComparisonOp = (op: string): NormalizedCmpOp | undefined =>
  NORMALIZE_COMPARISON_OP_TABLE[op];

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

/** Returns the comparison operator obtained after inverting one pure strictly monotone arithmetic wrapper (`number/add`, `number/subtract`, `number/multiply`, `number/divide`), flipping direction for order-reversing steps and returning undefined for non-monotone or zero-factor operations. */
export const invertMonotoneOp = (cmpOp: string, arithOp: string, argIsLeft: boolean, constSign: number): string | undefined => {
  if (arithOp === "number/add") {
    return cmpOp;
  }
  if (arithOp === "number/subtract") {
    if (argIsLeft) {
      return cmpOp;
    }
    return flipComparisonOp(cmpOp);
  }
  if (arithOp === "number/multiply") {
    if (constSign > 0) {
      return cmpOp;
    }
    if (constSign < 0) {
      return flipComparisonOp(cmpOp);
    }
    return undefined;
  }
  if (arithOp === "number/divide") {
    if (!(argIsLeft)) {
      return undefined;
    }
    if (constSign > 0) {
      return cmpOp;
    }
    if (constSign < 0) {
      return flipComparisonOp(cmpOp);
    }
    return undefined;
  }
  return undefined;
};

/** True when tightened lower/upper bounds with comparison sign `cmpLoHi = cmp(lower, upper)` admit no matching value (EmptyResultPullup). */
export const isRangeContradictoryCmp = (cmpLoHi: number, hasLower: boolean, lowerInclusive: boolean, hasUpper: boolean, upperInclusive: boolean): boolean =>
  hasLower && hasUpper && ((cmpLoHi > 0) || ((cmpLoHi === 0) && (!(lowerInclusive) || !(upperInclusive))));

/** True when a SortedColumnIndex range slice of `rangeCount` entries is strictly smaller than an equality hash bucket of `bucketCount` rows. */
export const shouldUseKeyedRange = (rangeCount: number, bucketCount: number): boolean =>
  (rangeCount >= 0) && (bucketCount > 0) && (rangeCount < bucketCount);
