// Generated from specs/history/plan-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified plan completion soundness predicate and assertion gate decision kernel for @lionlang/history.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] empty plans with zero satisfied assertions are never complete (proved: true, proof/valid?: true)
 * - [prove] any pending, unprobed, quote, schema, or at-risk error makes a plan incomplete (proved: true, proof/valid?: true)
 * - [prove] positive satisfied count with all error counts zero is always complete (proved: true, proof/valid?: true)
 * - [prove] planStatusLabel maps true to COMPLETE and false to INCOMPLETE (proved: true, proof/valid?: true)
 */

/** Returns true iff a plan report has at least one satisfied assertion and zero pending, unprobed, quote, schema, or at-risk regression errors. */
export const isPlanReportComplete = (satisfiedCount: number, pendingCount: number, unprobedCount: number, quoteErrorCount: number, schemaErrorCount: number, atRiskErrorCount: number): boolean =>
  (satisfiedCount > 0) && (pendingCount === 0) && (unprobedCount === 0) && (quoteErrorCount === 0) && (schemaErrorCount === 0) && (atRiskErrorCount === 0);

/** Maps plan completion boolean to canonical status label ('COMPLETE' | 'INCOMPLETE'). */
export const planStatusLabel = (complete: boolean): "COMPLETE" | "INCOMPLETE" =>
  complete ? "COMPLETE" : "INCOMPLETE";
