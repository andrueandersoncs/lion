// Generated from specs/repl/moldable-views-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified inversion-of-control contextual inspector predicate matching, priority ranking, and verdict tone classification kernel for @lionlang/repl.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] matchesMoldableRule requires row count, required keys, optional any-of keys, and numeric columns when demanded (proved: true, proof/valid?: true)
 * - [prove] computeViewMatchScore is always non-negative for non-negative inputs and respects priority dominance (proved: true, proof/valid?: true)
 * - [prove] selectPrimaryMoldableKind enforces strict specificity ordering down to raw fallback (proved: true, proof/valid?: true)
 * - [prove] classifyVerdictTone maps research and operational verdicts consistently (proved: true, proof/valid?: true)
 */

export type MoldableViewKind = "custom_declared" | "caveat_audit" | "graph_edges" | "timeline" | "metric_bars" | "relational_table" | "key_value_card";

export type MoldableTone = "ok" | "warn" | "error" | "accent" | "muted";

/** Evaluates a declarative contextual-view schema rule: checks minimum row count, required relation keys, optional any-of trigger keys, and numeric-column requirement. */
export const matchesMoldableRule = (presentKeys: readonly string[], numericKeys: readonly string[], rowCount: number, requiredKeys: readonly string[], anyKeys: readonly string[], minRows: number, requireNumeric: boolean): boolean => {
  const missingRequired = ((requiredKeys).filter(((rk) => !((presentKeys).includes(rk))))).length;
  const matchedAny = ((anyKeys).filter(((ak) => (presentKeys).includes(ak)))).length;
  const anyOk = ((anyKeys).length === 0) || (matchedAny > 0);
  const numOk = !(requireNumeric) || ((numericKeys).length > 0);
  return (rowCount >= minRows) && (missingRequired === 0) && anyOk && numOk;
};

/** Computes deterministic inversion-of-control match score combining declarative rule priority, schema specificity, and bounded row bonus. */
export const computeViewMatchScore = (priority: number, requiredCount: number, matchedAnyCount: number, rowCount: number): number => {
  const rowBonus = rowCount > 10 ? 10 : (rowCount < 0 ? 0 : rowCount);
  return (priority * 100) + ((requiredCount * 10) + ((matchedAnyCount * 5) + rowBonus));
};

/** Selects the highest-specificity matching contextual inspector view kind, or raw when no contextual predicate holds. */
export const selectPrimaryMoldableKind = (hasCustom: boolean, hasCaveatAudit: boolean, hasGraphEdges: boolean, hasTimeline: boolean, hasMetricBars: boolean, hasRelationalTable: boolean, hasKeyValue: boolean): MoldableViewKind | "raw" => {
  if (hasCustom) {
    return "custom_declared";
  }
  if (hasCaveatAudit) {
    return "caveat_audit";
  }
  if (hasGraphEdges) {
    return "graph_edges";
  }
  if (hasTimeline) {
    return "timeline";
  }
  if (hasMetricBars) {
    return "metric_bars";
  }
  if (hasRelationalTable) {
    return "relational_table";
  }
  if (hasKeyValue) {
    return "key_value_card";
  }
  return "raw";
};

/** Maps Lion research, decision, proof, and work-queue verdict strings deterministically to @lionlang/ui semantic tones. */
export const classifyVerdictTone = (verdictText: string): MoldableTone => {
  const norm = ((verdictText).trim()).toLowerCase();
  if ((norm === "worth adopting") || (norm === "lion does this already") || (norm === "proved") || (norm === "supported") || (norm === "pass") || (norm === "ok") || (norm === "done") || (norm === "built")) {
    return "ok";
  }
  if ((norm === "worth adopting in part") || (norm === "deferred") || (norm === "warn") || (norm === "partial") || (norm === "pending") || (norm === "needs_gate")) {
    return "warn";
  }
  if ((norm === "rejected") || (norm === "failed") || (norm === "error") || (norm === "violated") || (norm === "contradiction") || (norm === "blocked")) {
    return "error";
  }
  if ((norm === "open") || (norm === "active") || (norm === "in_progress") || (norm === "enqueued") || (norm === "claimed")) {
    return "accent";
  }
  return "muted";
};
