// Generated from specs/metrics/spec-unresolved-constant-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure predicates for detecting unresolved SCREAMING_SNAKE_CASE, camelCase, PascalCase, and same-block forward-referenced local identifiers in Lion module specs before they silently compile into JS string literals.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isAsciiDigitCode agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isAsciiUpperCode agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isScreamingConstCharCode agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] extractDottedBaseName agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnresolvedConstant never flags symbols in scope or known builtins (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnresolvedConstant always flags unresolved non-builtin screaming constants (proved: true, proof/valid?: true)
 * - [prove] isAsciiUpperCode and isAsciiDigitCode are strictly disjoint and imply isScreamingConstCharCode (proved: true, proof/valid?: true)
 * - [prove] isScreamingConstantName rejects short strings or strings lacking underscore (proved: true, proof/valid?: true)
 * - [prove] classifyUnresolvedIdentifier never flags symbols in scope or known builtins (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnresolvedIdentifier flags iff unbound non-builtin and at least one identifier class holds (proved: true, proof/valid?: true)
 * - [prove] classifyUnresolvedIdentifier gives forward_local strict priority over constant, camel, and pascal when unbound (proved: true, proof/valid?: true)
 * - [prove] shouldFlagUnresolvedIdentifier strictly generalizes shouldFlagUnresolvedConstant (proved: true, proof/valid?: true)
 */

/** Returns true iff code is an ASCII uppercase letter A-Z (65..90). */
export const isAsciiUpperCode = (code: number): boolean =>
  (code >= 65) && (code <= 90);

/** Returns true iff code is an ASCII digit 0-9 (48..57). */
export const isAsciiDigitCode = (code: number): boolean =>
  (code >= 48) && (code <= 57);

/** Returns true iff code is valid in a SCREAMING_SNAKE_CASE constant name (A-Z, 0-9, or '_'). */
export const isScreamingConstCharCode = (code: number): boolean =>
  isAsciiUpperCode(code) || isAsciiDigitCode(code) || (code === 95);

/** Returns true iff name has length >= 3, contains an underscore, and is a valid SCREAMING_SNAKE_CASE identifier starting with A-Z. */
export const isScreamingConstantName = (name: string): boolean =>
  !(((name).length < 3) || !((name).includes("_"))) && (("ABCDEFGHIJKLMNOPQRSTUVWXYZ").includes((name).slice(0, 1)) && (name === (name).toUpperCase()));

/** Extracts the leading root identifier before the first '.' in a dotted reference string, or returns raw unchanged. */
export const extractDottedBaseName = (raw: string): string => {
  const dotIdx = (raw).indexOf(".");
  if (dotIdx > 0) {
    return (raw).slice(0, dotIdx);
  }
  return raw;
};

/** Returns true iff an expression string matches SCREAMING_SNAKE_CASE constant conventions and is neither in lexical/module scope nor a known JS/POSIX builtin. */
export const shouldFlagUnresolvedConstant = (isScreaming: boolean, isInScope: boolean, isBuiltin: boolean): boolean =>
  isScreaming && !(isInScope) && !(isBuiltin);

/** Classifies an expression bare string into "forward_local", "constant", "camel_identifier", "pascal_identifier", or "none" while guaranteeing bound symbols and builtins always return "none". */
export const classifyUnresolvedIdentifier = (isScreaming: boolean, isCamel: boolean, isPascal: boolean, isForwardLocal: boolean, isInScope: boolean, isBuiltin: boolean): string => {
  if (isInScope || isBuiltin) {
    return "none";
  }
  if (isForwardLocal) {
    return "forward_local";
  }
  if (shouldFlagUnresolvedConstant(isScreaming, isInScope, isBuiltin)) {
    return "constant";
  }
  if (isCamel) {
    return "camel_identifier";
  }
  if (isPascal) {
    return "pascal_identifier";
  }
  return "none";
};

/** Returns true iff an expression bare string is classified as an unresolved constant, camelCase, PascalCase, or forward-referenced local identifier. */
export const shouldFlagUnresolvedIdentifier = (isScreaming: boolean, isCamel: boolean, isPascal: boolean, isForwardLocal: boolean, isInScope: boolean, isBuiltin: boolean): boolean =>
  classifyUnresolvedIdentifier(isScreaming, isCamel, isPascal, isForwardLocal, isInScope, isBuiltin) !== "none";
