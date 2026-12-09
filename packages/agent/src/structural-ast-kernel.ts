// Generated from specs/agent/structural-ast-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure-Lion safety kernel governing @lionlang/agent structural Lion AST tools: edit-tool routing (.lion.json vs TS/Markdown per caveat df-c-structural-edit-overhead-and-merge-compat), fail-closed checked-edit commit gating, progressive disclosure level clamping, disjoint readonly/mutating tool classification, and pending-hole lifecycle transitions.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampViewDisclosureLevel always returns an integer in [0, 2] (proved: true, proof/valid?: true)
 * - [prove] decideCheckedEditCommit fails closed on any hard error or missing removal target (proved: true, proof/valid?: true)
 * - [prove] decideLionEditTool routes Lion JSON to lion-edit and keeps TS and Markdown on edit-file (proved: true, proof/valid?: true)
 * - [prove] decideStructuralToolClass partitions all 8 structural AST tools cleanly into readonly and mutating (proved: true, proof/valid?: true)
 * - [prove] decidePendingEditAction rejects done whenever pending holes remain or no pending edit exists (proved: true, proof/valid?: true)
 */

export type CheckedEditDecision = "commit" | "reject";

export type EditToolRoute = "lion-edit" | "edit-file";

export type PendingEditDecision = "done" | "abort" | "reject";

export type StructuralToolClass = "readonly" | "mutating" | "unknown";

export type ViewDisclosureLevel = 0 | 1 | 2;

/** Clamps progressive AST disclosure level into 0 (outline map), 1 (interfaces), or 2 (source). */
export const clampViewDisclosureLevel = (level: number): ViewDisclosureLevel => {
  if (level <= 0) {
    return 0;
  }
  if (level === 1) {
    return 1;
  }
  return 2;
};

/** Fail-closed checked-edit commit gate: rejects whenever static analysis reports any hard error (hardErrorCount > 0) or a requested removal target is missing. */
export const decideCheckedEditCommit = (hardErrorCount: number, removeMissing: boolean): CheckedEditDecision => {
  if (removeMissing) {
    return "reject";
  }
  if (hardErrorCount > 0) {
    return "reject";
  }
  return "commit";
};

/** Honors caveat df-c-structural-edit-overhead-and-merge-compat: routes .lion.json files and parsed Lion JSON AST files to structural lion-edit while keeping TypeScript, Markdown, and non-Lion text files on text edit-file. */
export const decideLionEditTool = (filePath: string, isLionJsonAst: boolean): EditToolRoute => {
  if ((filePath).endsWith(".lion.json")) {
    return "lion-edit";
  }
  if ((filePath).endsWith(".json") && isLionJsonAst) {
    return "lion-edit";
  }
  return "edit-file";
};

/** Classifies @lionlang/agent structural Lion AST tools into disjoint readonly (parallel-safe), mutating (approval/write-gated), or unknown classes. */
export const decideStructuralToolClass = (toolName: string): StructuralToolClass => {
  if ((toolName === "lion-view") || (toolName === "lion-refs") || (toolName === "lion-find") || (toolName === "lion-holes") || (toolName === "lion-doc")) {
    return "readonly";
  }
  if ((toolName === "lion-edit") || (toolName === "lion-rename") || (toolName === "lion-move")) {
    return "mutating";
  }
  return "unknown";
};

/** Governs pending arity-change refactoring finalization: abort restores backup whenever pending state exists, done succeeds iff zero pending holes remain, and all other cases fail closed. */
export const decidePendingEditAction = (action: string, hasPending: boolean, remainingPendingHoles: number): PendingEditDecision => {
  if (!(hasPending)) {
    return "reject";
  }
  if (action === "abort") {
    return "abort";
  }
  if ((action === "done") && (remainingPendingHoles <= 0)) {
    return "done";
  }
  return "reject";
};
