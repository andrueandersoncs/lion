// Generated from specs/magic-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified magic-sets adornment encoding and mangled-relation name bijection kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] adornedName agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] magicName agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] originalName is an exact left-inverse of adornedName and magicName and preserves plain names (proved: true, proof/valid?: true)
 * - [prove] factsOf is an exact left-inverse of factsName and rejects non-fact names (proved: true, proof/valid?: true)
 * - [prove] adornmentKey encodes bound/free flags as b/f preserving length (proved: true, proof/valid?: true)
 */

/** Prefix for magic-sets rewritten relation names (cannot appear in Lion identifiers). */
export const REWRITTEN_PREFIX: string = "\u0000";

/** Tag distinguishing magic guard relations from adorned rule copies. */
export const MAGIC_TAG: string = "magic^";

/** Prefix for base-fact shadow relations read by rewritten rules. */
export const FACTS_PREFIX: string = "\u0000facts^";

/** Encodes a boolean bound/free adornment vector into a compact `b`/`f` key string. */
export const adornmentKey = (adornment: readonly boolean[]): string =>
  ((adornment).map(((bound) => bound ? "b" : "f"))).join("");

/** Builds the mangled relation name for an adorned copy of `relation`. */
export const adornedName = (relation: string, adornment: readonly boolean[]): string =>
  `${REWRITTEN_PREFIX}${relation}${"^"}${adornmentKey(adornment)}`;

/** Builds the mangled relation name for the magic guard relation of `relation`. */
export const magicName = (relation: string, adornment: readonly boolean[]): string =>
  `${REWRITTEN_PREFIX}${MAGIC_TAG}${relation}${"^"}${adornmentKey(adornment)}`;

/** The name a rewritten rule reads a relation's base facts under. */
export const factsName = (relation: string): string =>
  `${FACTS_PREFIX}${relation}`;

/** The relation whose facts a name from `factsName` reads, or undefined. */
export const factsOf = (name: string): string | undefined =>
  (name).startsWith(FACTS_PREFIX) ? (name).slice((FACTS_PREFIX).length) : undefined;

/** Recovers the original user relation name from a plain, adorned, or magic relation name. */
export const originalName = (name: string): string => {
  if (!((name).startsWith(REWRITTEN_PREFIX))) {
    return name;
  }
  const inner = (name).slice((REWRITTEN_PREFIX).length);
  const relation = (inner).startsWith(MAGIC_TAG) ? (inner).slice((MAGIC_TAG).length) : inner;
  const parts = (relation).split("^");
  if ((parts).length > 1) {
    return ((parts).slice(0, ((parts).length - 1))).join("^");
  }
  return (relation).slice(0, ((relation).length - 1));
};
