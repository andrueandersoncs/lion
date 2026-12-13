// Generated from specs/arch/arch-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for CLI architecture-as-code workflows: Reflexion edge classification and snippet capping. Re-exports the single-source share contract from @lionlang/ui/artifact.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] classifyReflexionEdgeStatus detects every unmodeled static edge as divergent and every modeled static edge as convergent (proved: true, proof/valid?: true)
 * - [prove] effectiveSnippetCap is always at least 20 for every integer input (proved: true, proof/valid?: true)
 */

export { exceedsShareUrlBudget, isShareableFormatVersion, isValidShareWord, SHARE_LINK_FORMAT, SHARE_LINK_MAX_BYTES } from "@lionlang/ui/artifact";

export const SNIPPET_MAX_CHARS: number = 120;

/** Classifies a directed architecture edge under two-sided Reflexion: convergent (modeled & in code), divergent (in code only), absent (modeled only), or none. */
export const classifyReflexionEdgeStatus = (inModel: boolean, inCode: boolean): string => {
  if (inModel && inCode) {
    return "convergent";
  }
  if (!(inModel) && inCode) {
    return "divergent";
  }
  if (inModel && !(inCode)) {
    return "absent";
  }
  return "none";
};

/** Computes a safe positive snippet cap bounded to at least 20 characters and at most SNIPPET_MAX_CHARS when requested is non-positive. */
export const effectiveSnippetCap = (requested: number): number => {
  if (requested <= 0) {
    return SNIPPET_MAX_CHARS;
  }
  if (requested < 20) {
    return 20;
  }
  return requested;
};
