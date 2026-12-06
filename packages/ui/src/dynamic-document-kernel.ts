// Generated from specs/ui/dynamic-document-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified gradual-enrichment dynamic document kernel for @lionlang/ui and @lionlang/repl: span overlap detection, ambiguity gating (mux-c-text-parsing-ambiguity), suggestion review state transitions, formula metrics, and bounded enrichment progress.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] spansOverlap is symmetric, irreflexive on empty spans, and exact on overlapping intervals (proved: true, proof/valid?: true)
 * - [prove] classifySuggestionAmbiguity flags any positive overlap, duplicate key, or warning count (proved: true, proof/valid?: true)
 * - [prove] canCommitSuggestion blocks unreviewed, rejected, and unedited ambiguous suggestions (proved: true, proof/valid?: true)
 * - [prove] nextSuggestionStatus prevents blind acceptance of ambiguous suggestions while allowing explicit edit resolution (proved: true, proof/valid?: true)
 * - [prove] classifySuggestionTone aligns ok tone strictly with committable suggestions and warn with unresolved ambiguity (proved: true, proof/valid?: true)
 * - [prove] computeFormulaMetric safely guards zero counts and zero denominators across all ops (proved: true, proof/valid?: true)
 * - [prove] enrichmentProgressPct is always clamped to [0, 100] and excludes rejected false positives from the active denominator (proved: true, proof/valid?: true)
 */

export type EnrichmentStatus = "suggested" | "accepted" | "edited" | "rejected";

export type EnrichmentTone = "ok" | "warn" | "error" | "accent" | "muted";

export type AnnotationPlacement = "inline_after" | "line_end" | "summary_banner";

export type FormulaOp = "sum" | "count" | "avg" | "min" | "max" | "ratio";

/** Returns true iff two half-open character spans [startA, endA) and [startB, endB) are both non-empty and overlap. */
export const spansOverlap = (startA: number, endA: number, startB: number, endB: number): boolean =>
  (startA < endA) && (startB < endB) && (startA < endB) && (startB < endA);

/** Flags an extracted freeform prose suggestion as ambiguous whenever it overlaps another match span, duplicates a relation key, or carries parser warnings. */
export const classifySuggestionAmbiguity = (overlapCount: number, duplicateKeyCount: number, parseWarnings: number): boolean =>
  (overlapCount > 0) || (duplicateKeyCount > 0) || (parseWarnings > 0);

/** Safety gate mitigating mux-c-text-parsing-ambiguity: only explicitly edited suggestions or non-ambiguous accepted suggestions may compile into exact deterministic Lion JSON facts. */
export const canCommitSuggestion = (status: EnrichmentStatus, isAmbiguous: boolean): boolean => {
  if (status === "edited") {
    return true;
  }
  if (status === "accepted") {
    return !(isAmbiguous);
  }
  return false;
};

/** Deterministic suggestion review transition: ambiguous suggested items cannot be blind-accepted and must be explicitly edited or rejected. */
export const nextSuggestionStatus = (current: EnrichmentStatus, action: string, isAmbiguous: boolean): EnrichmentStatus => {
  if (action === "edit") {
    return "edited";
  }
  if (action === "reject") {
    return "rejected";
  }
  if (action === "reset") {
    return "suggested";
  }
  if (action === "accept") {
    if (isAmbiguous && (current === "suggested")) {
      return "suggested";
    }
    return "accepted";
  }
  return current;
};

/** Maps suggestion enrichment status and ambiguity flag deterministically to @lionlang/ui semantic tones. */
export const classifySuggestionTone = (status: EnrichmentStatus, isAmbiguous: boolean): EnrichmentTone => {
  if (canCommitSuggestion(status, isAmbiguous)) {
    return "ok";
  }
  if (status === "rejected") {
    return "muted";
  }
  if (isAmbiguous) {
    return "warn";
  }
  return "accent";
};

/** Evaluates a total live formula aggregation (sum, count, avg, min, max, ratio) with zero-denominator protection. */
export const computeFormulaMetric = (op: FormulaOp, sum: number, count: number, minVal: number, maxVal: number, denominator: number): number => {
  if (op === "sum") {
    return sum;
  }
  if (op === "count") {
    return count;
  }
  if (op === "avg") {
    if (count > 0) {
      return sum / count;
    }
    return 0;
  }
  if (op === "min") {
    if (count > 0) {
      return minVal;
    }
    return 0;
  }
  if (op === "max") {
    if (count > 0) {
      return maxVal;
    }
    return 0;
  }
  if (op === "ratio") {
    if (denominator > 0) {
      return sum / denominator;
    }
    return 0;
  }
  return 0;
};

/** Computes bounded integer enrichment progress percentage in [0, 100] over non-rejected extracted suggestions (excluding explicitly rejected false positives from the active denominator). */
export const enrichmentProgressPct = (committedCount: number, totalCount: number, rejectedCount: number): number => {
  const safeRejected = rejectedCount > 0 ? rejectedCount : 0;
  const activeTotal = totalCount - safeRejected;
  if (totalCount <= 0) {
    return 0;
  }
  if (committedCount <= 0) {
    return 0;
  }
  if (activeTotal <= 0) {
    return 100;
  }
  if (committedCount >= activeTotal) {
    return 100;
  }
  return Math.floor(((committedCount * 100) / activeTotal));
};
