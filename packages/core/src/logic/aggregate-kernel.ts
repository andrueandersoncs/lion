// Generated from specs/aggregate-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified aggregate median index symmetry and deterministic tie-breaking selection orders for argMin, argMax, and shortest.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] Median lower/upper indices are in bounds, symmetric around (len - 1), and coincide on odd lengths for all k >= 0 (proved: true, proof/valid?: true)
 * - [prove] prefersByKey is irreflexive and strictly asymmetric for both ascending and descending modes for all integer orders (proved: true, proof/valid?: true)
 * - [prove] prefersShortest is irreflexive and strictly asymmetric for all integer lengths and value orders (proved: true, proof/valid?: true)
 */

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
