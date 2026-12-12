// Generated from specs/aggregate-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified aggregate capability flags, median index symmetry, and deterministic tie-breaking selection orders for argMin, argMax, and shortest.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] lttbBucketOffset agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isLatticeAggregateKind agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isFanoutSensitiveAggregateKind agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isCountAggregateKind agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] prefersByKey agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] prefersShortest agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] lttbOutputLength agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] Median lower/upper indices are in bounds, symmetric around (len - 1), and coincide on odd lengths for all k >= 0 (proved: true, proof/valid?: true)
 * - [prove] prefersByKey is irreflexive and strictly asymmetric for both ascending and descending modes for all integer orders (proved: true, proof/valid?: true)
 * - [prove] prefersShortest is irreflexive and strictly asymmetric for all integer lengths and value orders (proved: true, proof/valid?: true)
 * - [prove] Lattice aggregates are disjoint from fanout-sensitive and count aggregates and every built-in kind is known (proved: true, proof/valid?: true)
 * - [prove] clampBinIndex always returns an index in [0, bins - 1] and is identity on in-range indices for all bins >= 1 (proved: true, proof/valid?: true)
 * - [prove] lttbOutputLength is bounded by both n and threshold and is non-negative for all n >= 0 and threshold >= 1 (proved: true, proof/valid?: true)
 */

/** Canonical ordered list of all built-in Lion aggregate kinds. */
export const BUILTIN_AGGREGATE_KINDS: readonly string[] = ["count","countUnique","sum","mean","median","quantile","variance","varianceSample","covar","covarSample","histogram","binnedHistogram","lttb","argMin","argMax","min","max","shortest","union","collect","unique"];

const IS_LATTICE_AGGREGATE_KIND_TABLE: Readonly<Record<string, boolean>> = {
  "max": true,
  "min": true,
  "shortest": true,
  "union": true,
};

/** Whether a built-in aggregate kind forms an associative, commutative, idempotent join-semilattice. */
export const isLatticeAggregateKind = (kind: string): boolean =>
  IS_LATTICE_AGGREGATE_KIND_TABLE[kind] ?? false;

const IS_FANOUT_SENSITIVE_AGGREGATE_KIND_TABLE: Readonly<Record<string, boolean>> = {
  "binnedHistogram": true,
  "collect": true,
  "count": true,
  "covar": true,
  "covarSample": true,
  "histogram": true,
  "lttb": true,
  "mean": true,
  "median": true,
  "quantile": true,
  "sum": true,
  "variance": true,
  "varianceSample": true,
};

/** Whether a built-in aggregate kind is inflated by duplicate rows from a non-unique join. */
export const isFanoutSensitiveAggregateKind = (kind: string): boolean =>
  IS_FANOUT_SENSITIVE_AGGREGATE_KIND_TABLE[kind] ?? false;

/** Whether a built-in aggregate kind is a cardinality counter (`count` or `countUnique`). */
export const isCountAggregateKind = (kind: string): boolean =>
  (kind === "count") || (kind === "countUnique");

/** Whether `kind` is one of Lion's built-in aggregate kinds. */
export const isKnownAggregateKind = (kind: string): boolean =>
  (BUILTIN_AGGREGATE_KINDS).includes(kind);

/** Lower middle index of a sorted non-empty array of length `len` (`floor((len - 1) / 2)`). */
export const medianLowerIndex = (len: number): number =>
  Math.floor(((len - 1) / 2));

/** Upper middle index of a sorted non-empty array of length `len` (`floor(len / 2)`). */
export const medianUpperIndex = (len: number): number =>
  Math.floor((len / 2));

/** Deterministic tie-breaking comparator for `argMin` (`descending = false`) and `argMax` (`descending = true`). */
export const prefersByKey = (descending: boolean, keyOrder: number, valueOrder: number): boolean =>
  (descending ? (keyOrder > 0) : (keyOrder < 0)) || ((keyOrder === 0) && (valueOrder < 0));

/** Deterministic tie-breaking comparator for `aggregate/shortest`: shorter length wins, ties go to smaller value. */
export const prefersShortest = (lenA: number, lenB: number, valueOrder: number): boolean =>
  (lenA < lenB) || ((lenA === lenB) && (valueOrder < 0));

/** Clamps a histogram bin index `idx` into `[0, bins - 1]` for `bins >= 1`. */
export const clampBinIndex = (idx: number, bins: number): number => {
  if (idx < 0) {
    return 0;
  }
  if (idx >= bins) {
    return bins - 1;
  }
  return idx;
};

/** Exact output length of LTTB downsampling (`min(n, threshold)` for `n >= 0`, `threshold >= 1`). */
export const lttbOutputLength = (n: number, threshold: number): number =>
  n <= threshold ? n : threshold;

/** 1-based interior bucket start index `floor(bucket * (n - 2) / (threshold - 2)) + 1` for LTTB. */
export const lttbBucketOffset = (bucket: number, n: number, threshold: number): number =>
  Math.floor(((bucket * (n - 2)) / (threshold - 2))) + 1;

/** Canonical list of built-in `aggregate/*` operator names derived from `BUILTIN_AGGREGATE_KINDS`. */
export const BUILTIN_AGGREGATE_OPS: readonly string[] = (BUILTIN_AGGREGATE_KINDS).map(((k) => `${"aggregate/"}${k}`));

/** Built-in join-semilattice aggregate kinds (monotone through recursion), derived from `BUILTIN_AGGREGATE_KINDS`. */
export const LATTICE_AGGREGATE_KINDS: readonly string[] = (BUILTIN_AGGREGATE_KINDS).filter(isLatticeAggregateKind);

/** Fanout-sensitive `aggregate/*` operator names (inflated by non-unique joins), derived from `BUILTIN_AGGREGATE_KINDS`. */
export const FANOUT_AGGREGATE_OPS: readonly string[] = ((BUILTIN_AGGREGATE_KINDS).filter(isFanoutSensitiveAggregateKind)).map(((k) => `${"aggregate/"}${k}`));

/** Counting `aggregate/*` operator names (`aggregate/count`, `aggregate/countUnique`), derived from `BUILTIN_AGGREGATE_KINDS`. */
export const COUNT_AGGREGATE_OPS: readonly string[] = ((BUILTIN_AGGREGATE_KINDS).filter(isCountAggregateKind)).map(((k) => `${"aggregate/"}${k}`));
