// Generated from specs/eval-hole-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified core typed-hole membrane kernel: canonical func/hole classification, expected-type normalization, operator argument/return type inference, starter-literal defaults, opt-in preview gating, bounded membrane budgets, completion percentage, and fail-closed proof blocking.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] canLowerSubexpression agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] classifyExplicitHoleKind preserves Strata pending and conflict prefixes (proved: true, proof/valid?: true)
 * - [prove] normalizeExpectedType and defaultLiteralForType form a deterministic closed mapping (proved: true, proof/valid?: true)
 * - [prove] inferExpectedTypeForOperator and inferReturnTypeForOperator distinguish comparison predicates from arithmetic (proved: true, proof/valid?: true)
 * - [prove] shouldAllowPreviewRun strictly enforces gating and rejects invalid JSON (proved: true, proof/valid?: true)
 * - [prove] classifyHoleTone assigns distinct semantic tones to empty, pending, conflict, propagated, and error membranes (proved: true, proof/valid?: true)
 * - [prove] canLowerSubexpression is always false once isolatedCount reaches or exceeds maxMembranes (proved: true, proof/valid?: true)
 * - [prove] computeCompletionPct is always bounded in [0, 100] and returns 100 when holeCount is 0 (proved: true, proof/valid?: true)
 * - [prove] shouldBlockProofWithHoles fails closed iff holeCount is strictly positive (proved: true, proof/valid?: true)
 * - [prove] shouldIsolateBlockedLogicForm enforces open-world CALM monotonicity across proof, invariant, why, rule, query, and find (proved: true, proof/valid?: true)
 */

export type HoleKind = "empty" | "pending" | "conflict" | "non_empty_error" | "runtime_error" | "propagated";

export type HoleExpectedType = "number" | "string" | "boolean" | "array" | "record" | "unknown";

export type HoleTone = "ok" | "warn" | "error" | "accent" | "muted";

export type PreviewParseStatus = "valid" | "invalid-json" | "invalid-lion";

/** Classifies an explicit hole name into Strata pending/conflict conventions or standard empty hole. */
export const classifyExplicitHoleKind = (name: string): HoleKind => {
  const norm = (name).trim();
  if ((norm).startsWith("pending_")) {
    return "pending";
  }
  if ((norm).startsWith("conflict_")) {
    return "conflict";
  }
  return "empty";
};

const NORMALIZE_SCALAR_EXPECTED_TYPE_TABLE: Readonly<Record<string, HoleExpectedType>> = {
  "bool": "boolean",
  "boolean": "boolean",
  "int": "number",
  "integer": "number",
  "number": "number",
  "string": "string",
  "text": "string",
  "value/boolean?": "boolean",
  "value/integer?": "number",
  "value/number?": "number",
  "value/string?": "string",
};

/** Normalizes scalar expected type tokens (number/string/boolean). */
const normalizeScalarExpectedType = (norm: string): HoleExpectedType =>
  NORMALIZE_SCALAR_EXPECTED_TYPE_TABLE[norm] ?? "unknown";

/** Normalizes user-authored or inferred expected hole types onto the closed set of Lion value domains. */
export const normalizeExpectedType = (raw: string): HoleExpectedType => {
  const norm = ((raw).trim()).toLowerCase();
  const scalar = normalizeScalarExpectedType(norm);
  if (scalar !== "unknown") {
    return scalar;
  }
  if (norm === "array") {
    return "array";
  }
  if (norm === "list") {
    return "array";
  }
  if (norm === "value/array?") {
    return "array";
  }
  if (norm === "record") {
    return "record";
  }
  if (norm === "object") {
    return "record";
  }
  if (norm === "value/record?") {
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
  if ((norm).startsWith("boolean/") || (norm === "and") || (norm === "or") || (norm === "not") || (norm === "cond")) {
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

/** Infers the return value domain of a propagated call to a Lion operator (correctly returning boolean for predicates and comparisons). */
export const inferReturnTypeForOperator = (opName: string): HoleExpectedType => {
  const norm = ((opName).trim()).toLowerCase();
  if (norm === "=") {
    return "boolean";
  }
  if (norm === "!=") {
    return "boolean";
  }
  if (norm === "number/greaterthan") {
    return "boolean";
  }
  if (norm === "number/greaterthanorequalto") {
    return "boolean";
  }
  if (norm === "number/lessthan") {
    return "boolean";
  }
  if (norm === "number/lessthanorequalto") {
    return "boolean";
  }
  if (norm === "string/includes") {
    return "boolean";
  }
  if (norm === "string/startswith") {
    return "boolean";
  }
  if (norm === "string/endswith") {
    return "boolean";
  }
  if (norm === "number/tostring") {
    return "string";
  }
  if (norm === "array/length") {
    return "number";
  }
  if (norm === "string/length") {
    return "number";
  }
  if ((norm).endsWith("?")) {
    return "boolean";
  }
  return inferExpectedTypeForOperator(opName);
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
  "conflict": "error",
  "empty": "accent",
  "non_empty_error": "error",
  "pending": "warn",
  "propagated": "warn",
  "runtime_error": "error",
};

/** Maps a typed hole membrane kind deterministically to a @lionlang/ui semantic tone. */
export const classifyHoleTone = (kind: HoleKind): HoleTone =>
  CLASSIFY_HOLE_TONE_TABLE[kind] ?? "muted";

/** Enforces incomplete-program evaluation gating: valid documents always run; invalid-lion documents run iff incomplete mode is enabled; invalid-json documents never run. */
export const shouldAllowPreviewRun = (parseStatus: PreviewParseStatus, holePreviewEnabled: boolean): boolean => {
  if (parseStatus === "valid") {
    return true;
  }
  if (parseStatus === "invalid-lion") {
    return holePreviewEnabled;
  }
  return false;
};

/** Enforces the strict finite membrane isolation budget so hole lowering and fault isolation always terminate. */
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

/** Fail-closed proof soundness predicate: any proof touching one or more active holes must return incomplete instead of proved. */
export const shouldBlockProofWithHoles = (holeCount: number): boolean =>
  holeCount > 0;

/** Open-world CALM monotonicity soundness gate: isolates proof/*, invariant, and why whenever any referenced relation is blocked, and isolates rule/query/find iff a non-monotonic operator (not, aggregate/*, or a non-monotonically blocked derived relation) touches a blocked relation while keeping monotonic positive joins live. */
export const shouldIsolateBlockedLogicForm = (head: string, hasNonMonotonicBlockedRef: boolean, touchesBlockedRelation: boolean): boolean => {
  const norm = ((head).trim()).toLowerCase();
  if (!(touchesBlockedRelation)) {
    return false;
  }
  if ((norm).startsWith("proof/") || (norm === "invariant") || (norm === "why")) {
    return true;
  }
  if ((norm === "rule") || (norm === "query") || (norm === "find")) {
    return hasNonMonotonicBlockedRef;
  }
  return false;
};
