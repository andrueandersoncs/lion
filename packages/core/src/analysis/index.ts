/**
 * Static analysis, diagnostics flattening, lint rules, typed-hole extraction, and RFC 6902 autofix.
 */

export type {
  SemanticBinding,
  SemanticKind,
  SemanticNode,
  StringMeaning,
  StructuralPath,
} from "./analyze.ts";
export { analyze, flattenAnalysis, pathToPointer } from "./analyze.ts";
export { applyJsonPatches, suggestFixes } from "./autofix.ts";
export { extractHoles, lint } from "./lint.ts";
