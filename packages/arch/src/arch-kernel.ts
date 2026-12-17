/**
 * Pure verified kernel for living architecture workflows:
 * two-sided Reflexion edge classification and snippet capping.
 */

export const SNIPPET_MAX_CHARS = 120;

export type ReflexionStatus = "convergent" | "divergent" | "absent" | "none";

/**
 * Classifies a directed architecture edge under two-sided Reflexion:
 * convergent (modeled & in code), divergent (in code only),
 * absent (modeled only), or none.
 */
export const classifyReflexionEdgeStatus = (
  inModel: boolean,
  inCode: boolean
): ReflexionStatus => {
  if (inModel && inCode) {
    return "convergent";
  }
  if (!inModel && inCode) {
    return "divergent";
  }
  if (inModel && !inCode) {
    return "absent";
  }
  return "none";
};

/**
 * Computes a safe positive snippet cap bounded to at least 20 characters
 * and defaulting to SNIPPET_MAX_CHARS when requested is non-positive.
 */
export const effectiveSnippetCap = (requested: number): number => {
  if (requested <= 0) {
    return SNIPPET_MAX_CHARS;
  }
  if (requested < 20) {
    return 20;
  }
  return requested;
};
