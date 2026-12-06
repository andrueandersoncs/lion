// Generated from specs/repl/typed-hole-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified typed-hole membrane kernel for @lionlang/repl: explicit hole marker detection, expected-type normalization and operator inference, safe starter-literal fill defaults, opt-in preview run gating (mux-c-hole-semantics-core-complexity), bounded membrane budget, and completion percentage.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isHoleMarkerText matches only explicit question-mark hole markers (proved: true, proof/valid?: true)
 * - [prove] normalizeExpectedType and defaultLiteralForType form a deterministic closed mapping (proved: true, proof/valid?: true)
 * - [prove] inferExpectedTypeForOperator maps core operator namespaces accurately (proved: true, proof/valid?: true)
 * - [prove] shouldAllowPreviewRun strictly enforces opt-in gating and rejects invalid JSON (proved: true, proof/valid?: true)
 * - [prove] classifyHoleTone assigns distinct semantic tones to empty, propagated, and error membranes (proved: true, proof/valid?: true)
 * - [prove] canLowerSubexpression is always false once isolatedCount reaches or exceeds maxMembranes (proved: true, proof/valid?: true)
 * - [prove] computeCompletionPct is always bounded in [0, 100] and returns 100 when holeCount is 0 (proved: true, proof/valid?: true)
 */

export type HoleKind = "empty" | "non_empty_error" | "runtime_error" | "propagated";

export type HoleExpectedType = "number" | "string" | "boolean" | "array" | "record" | "unknown";

export type HoleTone = "ok" | "warn" | "error" | "accent" | "muted";

export type PreviewParseStatus = "valid" | "invalid-json" | "invalid-lion";

/** Returns true iff a string literal is an explicit Hazel-style empty hole marker (? or ??). */
export const isHoleMarkerText = (text: string): boolean => {
  const trimmed = (text).trim();
  return (trimmed === "?") || (trimmed === "??");
};

/** Normalizes user-authored or inferred expected hole types onto the closed set of Lion value domains. */
export const normalizeExpectedType = (raw: string): HoleExpectedType => {
  const norm = ((raw).trim()).toLowerCase();
  if ((norm === "number") || (norm === "int") || (norm === "integer")) {
    return "number";
  }
  if ((norm === "string") || (norm === "text")) {
    return "string";
  }
  if ((norm === "boolean") || (norm === "bool")) {
    return "boolean";
  }
  if ((norm === "array") || (norm === "list")) {
    return "array";
  }
  if ((norm === "record") || (norm === "object")) {
    return "record";
  }
  return "unknown";
};

/** Infers the expected Lion value domain for a hole appearing as an argument to a known Lion operator or special form. */
export const inferExpectedTypeForOperator = (opName: string): HoleExpectedType => {
  const norm = ((opName).trim()).toLowerCase();
  if ((norm).startsWith("number/")) {
    return "number";
  }
  if ((norm).startsWith("string/")) {
    return "string";
  }
  if ((norm).startsWith("boolean/") || (norm === "and") || (norm === "or") || (norm === "not") || (norm === "if")) {
    return "boolean";
  }
  if ((norm).startsWith("array/")) {
    return "array";
  }
  if ((norm).startsWith("object/")) {
    return "record";
  }
  return "unknown";
};

const DEFAULT_LITERAL_FOR_TYPE_TABLE: Readonly<Record<string, string>> = {
  "array": "[]",
  "boolean": "false",
  "number": "0",
  "record": "{}",
  "string": "\"\"",
};

/** Returns a deterministic, valid Lion JSON starter literal for quick-filling a typed hole of the given expected type. */
export const defaultLiteralForType = (expectedType: HoleExpectedType): string =>
  DEFAULT_LITERAL_FOR_TYPE_TABLE[expectedType] ?? "null";

const CLASSIFY_HOLE_TONE_TABLE: Readonly<Record<string, HoleTone>> = {
  "empty": "accent",
  "non_empty_error": "error",
  "propagated": "warn",
  "runtime_error": "error",
};

/** Maps a typed hole membrane kind deterministically to a @lionlang/ui semantic tone. */
export const classifyHoleTone = (kind: HoleKind): HoleTone =>
  CLASSIFY_HOLE_TONE_TABLE[kind] ?? "muted";

/** Enforces the opt-in REPL hole-membrane gate (mux-c-hole-semantics-core-complexity): valid documents always run; invalid-lion documents run ONLY when opt-in holePreviewEnabled is true; invalid-json documents never run. */
export const shouldAllowPreviewRun = (parseStatus: PreviewParseStatus, holePreviewEnabled: boolean): boolean => {
  if (parseStatus === "valid") {
    return true;
  }
  if (parseStatus === "invalid-lion") {
    return holePreviewEnabled;
  }
  return false;
};

/** Enforces the strict finite membrane isolation budget so opt-in hole lowering and fault isolation always terminate. */
export const canLowerSubexpression = (isolatedCount: number, maxMembranes: number): boolean =>
  (maxMembranes > 0) && (isolatedCount >= 0) && (isolatedCount < maxMembranes);

/** Computes bounded integer program completion percentage in [0, 100] from complete evaluated parts and isolated hole count. */
export const computeCompletionPct = (completeCount: number, holeCount: number): number => {
  const safeComplete = completeCount > 0 ? completeCount : 0;
  const safeHoles = holeCount > 0 ? holeCount : 0;
  const total = safeComplete + safeHoles;
  if (total <= 0) {
    return 100;
  }
  if (safeHoles === 0) {
    return 100;
  }
  if (safeComplete === 0) {
    return 0;
  }
  return Math.floor(((safeComplete * 100) / total));
};
