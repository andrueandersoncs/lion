// Generated from specs/euf-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified canonical term-ID formatting, equality key encoding, and congruence certificate structural predicates.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] eqKey agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] appTermId produces canonical fn(args) strings for 0, 1, and 2 arguments (proved: true, proof/valid?: true)
 * - [prove] eqKey is reflexive-deterministic and preserves order distinction between (a, b) and (b, a) (proved: true, proof/valid?: true)
 * - [prove] isStringPair accepts valid 2-string tuples and rejects wrong arity or non-string entries (proved: true, proof/valid?: true)
 */

/** Canonical string identifier for an uninterpreted function application `fn(a1, a2, ...)`. */
export const appTermId = (fn: string, args: readonly string[]): string =>
  `${fn}${"("}${(args).join(",")}${")"}`;

/** Canonical pair key for an equality `a = b` in congruence proof replay. */
export const eqKey = (a: string, b: string): string =>
  `${a}${"\u0000"}${b}`;

/** Whether a value is a 2-element tuple of strings. */
export const isStringPair = (v: unknown): v is readonly [string, string] =>
  Array.isArray(v) && ((v).length === 2) && (typeof ((v).at(0)) === "string") && (typeof ((v).at(1)) === "string");
