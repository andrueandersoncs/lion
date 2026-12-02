// Generated from specs/contract-elision-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified kernel for AST-site-keyed static elision of proven runtime contract checks.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] an unproven AST site is never elided even when elision is enabled (proved: true, proof/valid?: true)
 * - [prove] remainingRuntimeChecks is non-negative whenever elidedSites <= totalSites (proved: true, proof/valid?: true)
 */

/** Whether a runtime contract check at a specific AST site may be elided: true iff elision is enabled AND that exact AST site is proven (never by check name alone). */
export const shouldElideSite = (siteProven: boolean, elisionEnabled: boolean): boolean =>
  (siteProven === true) && (elisionEnabled === true);

/** Number of runtime checks remaining after eliding proven site checks from total sites. */
export const remainingRuntimeChecks = (totalSites: number, elidedSites: number): number =>
  totalSites - elidedSites;
