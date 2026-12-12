// Generated from specs/certificate-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified Farkas, Chvatal-Gomory tightening, and integer dichotomy soundness kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] tightenConstant agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] splitLowBound agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] splitHighBound agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isFalseConstant soundness: 0 > 0 is false, 0 >= 0 and 0 = 0 are satisfiable, and negative constants falsify >= and > (proved: true, proof/valid?: true)
 * - [prove] Farkas multiplier soundness: negative multipliers are rejected for >= and > and accepted for = (proved: true, proof/valid?: true)
 * - [prove] combineRelation is commutative, associative, with = as identity and > absorbing (proved: true, proof/valid?: true)
 * - [prove] Chvatal-Gomory soundness for g = 2: 2*x + c >= 0 implies x + tightenConstant('>=', c, 2) >= 0 for all integers x, c (proved: true, proof/valid?: true)
 * - [prove] Chvatal-Gomory strict-inequality soundness for g = 3: 3*x + c > 0 implies x + tightenConstant('>', c, 3) >= 0 for all integers x, c (proved: true, proof/valid?: true)
 * - [prove] Integer dichotomy completeness and disjointness: every integer x satisfies exactly one of low (-x + splitLowBound(b) >= 0) or high (x + splitHighBound(b) >= 0) (proved: true, proof/valid?: true)
 */

import { floorDiv } from "@/numbers/exact-math";

export type CertRelation = ">=" | ">" | "=";

/** Whether a variable-free constraint `0 + constant <relation> 0` is false. */
export const isFalseConstant = (relation: CertRelation, constant: bigint): boolean => {
  if (relation === ">=") {
    return constant < 0n;
  }
  if (relation === ">") {
    return constant <= 0n;
  }
  return constant !== 0n;
};

/** Farkas soundness rule: inequalities only admit non-negative multipliers; equations admit any integer. */
export const isValidMultiplier = (relation: CertRelation, multiplier: bigint): boolean =>
  (relation === "=") || (multiplier >= 0n);

/** Combines two constraint relations in a non-negative linear combination. */
export const combineRelation = (a: CertRelation, b: CertRelation): CertRelation => {
  if ((a === ">") || (b === ">")) {
    return ">";
  }
  if ((a === ">=") || (b === ">=")) {
    return ">=";
  }
  return "=";
};

/** Chvatal-Gomory constant tightening for integer variables with positive coefficient GCD g >= 1. */
export const tightenConstant = (relation: CertRelation, constant: bigint, g: bigint): bigint => {
  const adjusted = relation === ">" ? (constant - 1n) : constant;
  if (g <= 1n) {
    return adjusted;
  }
  return floorDiv(adjusted, g);
};

/** Constant term for the low dichotomy branch `-expr + bound >= 0` (i.e., expr <= bound). */
export const splitLowBound = (bound: bigint): bigint =>
  bound;

/** Constant term for the high dichotomy branch `expr + -(bound + 1) >= 0` (i.e., expr >= bound + 1). */
export const splitHighBound = (bound: bigint): bigint =>
  0n - (bound + 1n);
