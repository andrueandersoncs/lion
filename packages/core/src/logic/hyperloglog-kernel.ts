// Generated from specs/hyperloglog-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified Otmar Ertl HyperLogLog join-semilattice register merge laws, precision bounds, and exact-vs-approximate symbolic proof separation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] hllMaxRegister is commutative, associative, and idempotent (CALM join-semilattice) over all register values in [0, 64] (proved: true, proof/valid?: true)
 * - [prove] hllMaxRegister has bottom identity 0, top absorbing element 64, and is monotone in both arguments over [0, 64] (proved: true, proof/valid?: true)
 * - [prove] Valid precision p in [4, 16] bounds hllMaxRank(p) strictly within [49, 61] (proved: true, proof/valid?: true)
 * - [prove] isApproximateSketchOp strictly separates approximate HLL sketch ops from exact analytical aggregates (proved: true, proof/valid?: true)
 */

/** True iff HyperLogLog precision `p` is an integer in `[4, 16]` (16 to 65,536 registers). */
export const hllPrecisionValid = (p: number): boolean =>
  (p >= 4) && (p <= 16);

/** Pointwise HyperLogLog register join `max(a, b)` forming a CALM join-semilattice over `[0, 64]`. */
export const hllMaxRegister = (a: number, b: number): number =>
  a >= b ? a : b;

/** Maximum possible leading-zero rank `64 - p + 1` for a 64-bit hash with `p` bucket index bits. */
export const hllMaxRank = (p: number): number =>
  (64 - p) + 1;

/** True iff `name` is an opt-in approximate HyperLogLog sketch operation that must be strictly excluded from exact symbolic proofs. */
export const isApproximateSketchOp = (name: string): boolean =>
  (name === "sketch/hll-empty") || (name === "sketch/hll-add") || (name === "sketch/hll-from") || (name === "sketch/hll-merge") || (name === "sketch/hll-estimate") || (name === "sketch/approx-count-distinct") || (name === "aggregate/approxCountDistinct");
