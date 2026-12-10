// Generated from specs/contract-elision-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified kernel for AST-site-keyed static elision of proven runtime contract checks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] an unproven AST site is never elided even when elision is enabled (proved: true, proof/valid?: true)
 * - [prove] shouldElideSite elides iff both siteProven and elisionEnabled are true (proved: true, proof/valid?: true)
 */

/** Whether a runtime contract check at a specific AST site may be elided: true iff elision is enabled AND that exact AST site is proven (never by check name alone). */
export const shouldElideSite = (siteProven: boolean, elisionEnabled: boolean): boolean =>
  (siteProven === true) && (elisionEnabled === true);
