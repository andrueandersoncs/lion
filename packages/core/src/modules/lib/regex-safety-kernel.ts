// Generated from specs/regex-safety-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified regex safety kernel checking nested-quantifier ReDoS risk and explicit input-length budgets.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isValidMaxLength holds iff maxLength >= 0 for all integers (proved: true, proof/valid?: true)
 * - [prove] checkMaxInputLength holds iff inputLength <= maxLength for all non-negative integers (proved: true, proof/valid?: true)
 * - [prove] hasNestedQuantifierDepth is true iff innerQuantifiers >= 1 when outerUnbounded is true, and always false when outerUnbounded is false (proved: true, proof/valid?: true)
 */

/** Whether a maxLength regex input budget is a non-negative integer. */
export const isValidMaxLength = (maxLength: number): boolean =>
  maxLength >= 0;

/** Whether an input text length fits within the configured maxLength regex budget. */
export const checkMaxInputLength = (inputLength: number, maxLength: number): boolean =>
  inputLength <= maxLength;

/** Whether a parenthesized regex group containing an unbounded quantifier is itself repeated by an outer unbounded quantifier (star height >= 2, catastrophic backtracking risk). */
export const hasNestedQuantifierDepth = (innerQuantifiers: number, outerUnbounded: boolean): boolean =>
  (innerQuantifiers > 0) && (outerUnbounded === true);
