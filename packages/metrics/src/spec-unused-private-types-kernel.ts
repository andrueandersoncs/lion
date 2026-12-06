// Generated from specs/metrics/spec-unused-private-types-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure decision kernel governing Lion spec `private:` type alias and interface key parsing (including generics and extends clauses), exportNames local-binding extraction, unused private type/interface classification, and joint private-type liveness fixpoint monotonicity.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] extractPrivateDeclName parses plain, generic, defaulted-generic, and extends private keys and rejects non-private or empty keys (proved: true, proof/valid?: true)
 * - [prove] extractPrivateDeclHeaderSuffix preserves generic bounds, default type args, and extends clauses for dependency scanning (proved: true, proof/valid?: true)
 * - [prove] extractExportNameLocalBinding handles plain, type-prefixed, and aliased exportNames entries (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedPrivateTypeDecl never flags exported, exportNames-reexported, or live-reachable declarations (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnusedPrivateTypeDecl flags unreferenced private types including underscore-prefixed names and ignores bare private: prefix (proved: true, proof/valid?: true)
 * - [invariant] joint private type-alias and interface liveness fixpoint preserves per-kind and total partitions (proved: true, proof/valid?: true)
 */

/** Returns the smaller non-negative index among a and b, or -1 if both are negative. */
const minPositiveIndex = (a: number, b: number): number => {
  if (a < 0) {
    return b;
  }
  if (b < 0) {
    return a;
  }
  if (a < b) {
    return a;
  }
  return b;
};

/** Finds the earliest index in a stripped declaration header where generic parameters (`<`) or whitespace (` `, `\t`, `\n`) begin, or -1 if none. */
const firstDeclDelimiterIndex = (rest: string): number => {
  const ltIdx = (rest).indexOf("<");
  const spIdx = (rest).indexOf(" ");
  const tabIdx = (rest).indexOf("\t");
  const nlIdx = (rest).indexOf("\n");
  const firstPair = minPositiveIndex(ltIdx, spIdx);
  const secondPair = minPositiveIndex(tabIdx, nlIdx);
  return minPositiveIndex(firstPair, secondPair);
};

/** Returns true iff a spec `types` or `interfaces` map key declares a module-private symbol via the `private:` prefix. */
export const isPrivateTypeDeclKey = (rawKey: string): boolean =>
  (rawKey).startsWith("private:");

/** Strips the leading `private:` prefix and surrounding whitespace from a spec `types` or `interfaces` key, returning the empty string for non-private keys. */
export const stripPrivateDeclPrefix = (rawKey: string): string =>
  isPrivateTypeDeclKey(rawKey) ? ((rawKey).slice(8)).trim() : "";

/** Extracts the local TypeScript identifier declared by a `private:` type alias or interface key (stripping generic parameters such as `<T>` and `extends` clauses). Returns the empty string for non-private or bare `private:` keys. */
export const extractPrivateDeclName = (rawKey: string): string => {
  const rest = stripPrivateDeclPrefix(rawKey);
  const cut = firstDeclDelimiterIndex(rest);
  if (cut < 0) {
    return rest;
  }
  return (rest).slice(0, cut);
};

/** Returns the generic parameter list and/or `extends` clause following the declared identifier in a `private:` type or interface key, so referenced bounds and default type arguments are scanned as dependencies. */
export const extractPrivateDeclHeaderSuffix = (rawKey: string): string => {
  const rest = stripPrivateDeclPrefix(rawKey);
  const cut = firstDeclDelimiterIndex(rest);
  if (cut < 0) {
    return "";
  }
  return (rest).slice(cut);
};

/** Extracts the local bound identifier referenced by a spec `exportNames` entry (handling `Foo`, `type Foo`, `Foo as Bar`, and `type Foo as Bar`). */
export const extractExportNameLocalBinding = (rawEntry: string): string => {
  const trimmed = (rawEntry).trim();
  const noType = (trimmed).startsWith("type ") ? ((trimmed).slice(5)).trim() : trimmed;
  const asIdx = (noType).indexOf(" as ");
  if (asIdx >= 0) {
    return ((noType).slice(0, asIdx)).trim();
  }
  return noType;
};

/** Returns true iff a `types` or `interfaces` key is `private:` with a non-empty declared name, is not re-exported via `exportNames`, and is not reachable in any live type position (leading `_` never exempts dead types because types are erased at runtime). */
export const shouldFlagUnusedPrivateTypeDecl = (rawKey: string, isExportedViaNames: boolean, isReachableFromLiveRoots: boolean): boolean =>
  isPrivateTypeDeclKey(rawKey) && ((extractPrivateDeclName(rawKey)).length > 0) && !(isExportedViaNames) && !(isReachableFromLiveRoots);

/** Advances the monotonic private-type liveness fixpoint count by 1 when below total declarations, clamping at total. */
export const advancePrivateTypeFixpoint = (live: number, total: number): number =>
  live < total ? (live + 1) : live;
