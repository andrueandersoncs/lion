// Generated from specs/exact-math.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified exact arbitrary-precision integer & rational arithmetic kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] compare agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] floorDiv agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isZero agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] lcm agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] ratioNormalized agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isWhole agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] subtract agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] multiply agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] floor agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] negate is an involution for all integers n and denominators d >= 1 (proved: true, proof/valid?: true)
 * - [prove] ZERO is both left and right additive identity on all integers (proved: true, proof/valid?: true)
 * - [prove] add is commutative on all integers (proved: true, proof/valid?: true)
 * - [prove] subtract self-cancellation: isZero(subtract(a, a)) for all integers (proved: true, proof/valid?: true)
 * - [prove] ONE is multiplicative identity and ZERO annihilates for all integers (proved: true, proof/valid?: true)
 * - [prove] compare is reflexive, antisymmetric, and transitive on all integers (proved: true, proof/valid?: true)
 * - [prove] floor and ceiling equal identity on all integers (d = 1) (proved: true, proof/valid?: true)
 * - [prove] gcd(a, 0) = |a| and lcm(a, 0) = 0 for all integers a (proved: true, proof/valid?: true)
 */

export interface Rational {
  readonly d: bigint;
  readonly n: bigint;
}

/** Additive identity 0/1. */
export const ZERO: Rational = { "d": 1n, "n": 0n };

/** Multiplicative identity 1/1. */
export const ONE: Rational = { "d": 1n, "n": 1n };

/** Non-negative greatest common divisor of two integers via Euclidean loop. */
export const gcd = (__init_a: bigint, __init_b: bigint): bigint => {
  let a = __init_a;
  let b = __init_b;
  while (true) {
    if (b === 0n) {
      return a < 0n ? -a : a;
    }
    [a, b] = [b, a % b];
  }
};

/** Normalizes n / d (d != 0) to lowest terms with strictly positive denominator. */
export const ratioNormalized = (n: bigint, d: bigint): Rational => {
  const g = gcd(n, d);
  const div = g === 0n ? 1n : g;
  const sign = d < 0n ? -1n : 1n;
  return { "d": ((sign * d) / div), "n": ((sign * n) / div) };
};

/** Exact additive inverse of a rational. */
export const negate = (a: Rational): Rational =>
  ({ "d": (a).d, "n": (0n - (a).n) });

/** Exact sum of two rationals in lowest terms. */
export const add = (a: Rational, b: Rational): Rational =>
  ((a).d === 1n) && ((b).d === 1n) ? { "d": 1n, "n": ((a).n + (b).n) } : ratioNormalized((((a).n * (b).d) + ((b).n * (a).d)), ((a).d * (b).d));

/** Exact difference of two rationals. */
export const subtract = (a: Rational, b: Rational): Rational =>
  add(a, negate(b));

/** Exact product of two rationals in lowest terms. */
export const multiply = (a: Rational, b: Rational): Rational =>
  ((a).d === 1n) && ((b).d === 1n) ? { "d": 1n, "n": ((a).n * (b).n) } : ratioNormalized(((a).n * (b).n), ((a).d * (b).d));

/** Total order comparison (-1, 0, or 1) on exact rationals. */
export const compare = (a: Rational, b: Rational): number => {
  const difference = ((a).n * (b).d) - ((b).n * (a).d);
  if (difference === 0n) {
    return 0;
  }
  if (difference < 0n) {
    return -1;
  }
  return 1;
};

/** Whether a rational equals zero. */
export const isZero = (a: Rational): boolean =>
  (a).n === 0n;

/** Whether a normalized rational is an integer. */
export const isWhole = (a: Rational): boolean =>
  (a).d === 1n;

/** Exact floor division of integers (towards -infinity) for any nonzero b. */
export const floorDiv = (a: bigint, b: bigint): bigint => {
  const r = a % b;
  const q = (a - r) / b;
  if ((r !== 0n) && ((a < 0n) !== (b < 0n))) {
    return q - 1n;
  }
  return q;
};

/** The greatest integer at most `a`. */
export const floor = (a: Rational): bigint =>
  floorDiv((a).n, (a).d);

/** The least integer at least `a`. */
export const ceiling = (a: Rational): bigint =>
  0n - floor(negate(a));

/** Non-negative least common multiple of two integers (0 if either is 0). */
export const lcm = (a: bigint, b: bigint): bigint =>
  (a === 0n) || (b === 0n) ? 0n : (((a < 0n ? -a : a) / gcd(a, b)) * (b < 0n ? -b : b));
