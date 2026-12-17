/**
 * Pure typed-hole preview gating, completion metrics, operator type inference,
 * and UI tone classification for @lionlang/repl.
 */

import type { Schema } from "@lionlang/core";
import {
  classifyHoleTone as classifyUiHoleTone,
  defaultLiteralForType as defaultUiLiteralForType,
  type HoleTone,
} from "@lionlang/ui/hole-inspect";

export type { HoleTone } from "@lionlang/ui/hole-inspect";

export type PreviewParseStatus = "invalid-json" | "invalid-lion" | "valid";

export type HoleKind =
  | "empty"
  | "non_empty_error"
  | "propagated"
  | "runtime_error";

export type HoleExpectedType =
  | "array"
  | "boolean"
  | "number"
  | "record"
  | "string"
  | "unknown";

export const shouldAllowPreviewRun = (
  status: PreviewParseStatus,
  optIn: boolean
): boolean => {
  if (status === "valid") {
    return true;
  }
  if (status === "invalid-lion") {
    return optIn;
  }
  return false;
};

export const canLowerSubexpression = (
  usedMembranes: number,
  maxMembranes: number
): boolean =>
  maxMembranes > 0 && usedMembranes >= 0 && usedMembranes < maxMembranes;

export const computeCompletionPct = (
  completeCount: number,
  holeCount: number
): number => {
  if (holeCount <= 0) {
    return 100;
  }
  const safeComplete = Math.max(0, completeCount);
  const total = safeComplete + holeCount;
  if (total <= 0) {
    return 100;
  }
  return Math.max(0, Math.min(100, Math.round((safeComplete / total) * 100)));
};

export const shouldBlockProofWithHoles = (holeCount: number): boolean =>
  holeCount > 0;

export const normalizeExpectedType = (raw: unknown): HoleExpectedType => {
  switch (raw) {
    case "int":
    case "rat":
    case "number":
      return "number";
    case "str":
    case "string":
      return "string";
    case "bool":
    case "boolean":
      return "boolean";
    case "arr":
    case "array":
      return "array";
    case "obj":
    case "object":
    case "record":
      return "record";
    default:
      return "unknown";
  }
};

export const defaultLiteralForType = (expected?: Schema | string): string => {
  if (expected === "record") {
    return "{}";
  }
  return defaultUiLiteralForType(expected);
};

export const classifyHoleTone = (
  kind: HoleKind | "error" | "ok" | "steering"
): HoleTone => {
  if (kind === "non_empty_error" || kind === "runtime_error") {
    return classifyUiHoleTone("error");
  }
  return classifyUiHoleTone(kind);
};

const NUMERIC_OPS = new Set(["+", "-", "*", "/", "<", "<=", ">", ">="]);
const BOOLEAN_OPS = new Set(["and", "or", "not"]);
const ARRAY_OPS = new Set([
  "list",
  "len",
  "nth",
  "concat",
  "map",
  "filter",
  "fold",
]);
const RECORD_OPS = new Set(["get", "set", "del", "merge", "keys", "vals"]);

export const inferExpectedTypeForOperator = (op: string): HoleExpectedType => {
  if (NUMERIC_OPS.has(op)) {
    return "number";
  }
  if (BOOLEAN_OPS.has(op)) {
    return "boolean";
  }
  if (op.startsWith("str/")) {
    return "string";
  }
  if (ARRAY_OPS.has(op)) {
    return "array";
  }
  if (RECORD_OPS.has(op)) {
    return "record";
  }
  return "unknown";
};
