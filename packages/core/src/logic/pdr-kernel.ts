// Generated from specs/pdr-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified IC3/PDR Farkas-certificate guard, B-side partitioning predicate, and monotone Farkas weight accumulation kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isFarkasCert accepts non-empty Farkas certificates and rejects malformed or empty ones (proved: true, proof/valid?: true)
 * - [prove] isBSideSum accepts only non-empty sums over bPrefix-prefixed declared fields (proved: true, proof/valid?: true)
 * - [prove] farkasWeightStep preserves identity at zero weight or multiplier and is monotone for all non-negative integers (proved: true, proof/valid?: true)
 */

import type { Certificate } from "@/logic/certificate";
import { isPlainObject } from "@/logic/terms";

const __get = (o: unknown, k: string, fb: unknown): unknown =>
  Object.hasOwn(o as Record<string, unknown>, k)
    ? (o as Record<string, unknown>)[k]
    : fb;

/** Type guard verifying that an unknown value has the structure of a non-empty Farkas `Certificate`. */
export const isFarkasCert = (value: unknown): value is Certificate =>
  isPlainObject(value) &&
  Array.isArray(__get(value, "constraints", null)) &&
  Array.isArray(__get(value, "steps", null)) &&
  (__get(value, "steps", []) as unknown as readonly unknown[]).length > 0;

/** Whether a non-empty linear constraint sum mentions only next-state (`bPrefix`) variables in `fields`. */
export const isBSideSum = (
  sum: Readonly<Record<string, unknown>>,
  bPrefix: string,
  fields: readonly string[]
): boolean => {
  const keys = Object.keys(sum);
  const prefLen = bPrefix.length;
  return (
    keys.length > 0 &&
    keys.every(
      (k: unknown) =>
        (k as unknown as string).startsWith(bPrefix) &&
        (fields as unknown as readonly unknown[]).includes(
          (k as unknown as string).slice(prefLen)
        )
    )
  );
};

/** Accumulates a non-negative Farkas backpropagation weight `current + parentWeight * multiplier`. */
export const farkasWeightStep = (
  current: bigint,
  parentWeight: bigint,
  multiplier: bigint
): bigint => current + ((parentWeight * multiplier) as unknown as bigint);
