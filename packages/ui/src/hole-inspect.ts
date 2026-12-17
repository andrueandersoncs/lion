/**
 * Typed-hole inspection and interactive fill-candidate UI builder
 * (`@lionlang/ui/hole-inspect`) backed by `@lionlang/core`'s `extractHoles`,
 * `runIncomplete`, `defaultLiteralForSchema`, and `fillHoleAtPointer`.
 */

import {
  defaultLiteralForSchema,
  type IncompleteEvalReport,
  type IncompleteHoleClosure,
  isDataVal,
  type Schema,
  valToJson,
} from "@lionlang/core";
import type { UiChild, UiNode, UiProps } from "./types.ts";

export {
  defaultLiteralForSchema,
  extractHoles,
  fillHoleAtPointer,
  type IncompleteEvalReport,
  type IncompleteHoleClosure,
  runIncomplete,
} from "@lionlang/core";

export interface HoleInspectorUiOptions {
  readonly fillDrafts?: Readonly<Record<string, string>>;
  readonly idPrefix?: string;
  readonly modeLabel?: string;
  readonly showFillActions?: boolean;
}

export interface HoleFillCandidate {
  readonly label: string;
  readonly source: string;
}

export type HoleTone = "accent" | "error" | "ok" | "warn";

/** Pure UI tone classification for hole and outcome states. */
export const classifyHoleTone = (
  kind: "empty" | "error" | "ok" | "propagated" | "steering"
): HoleTone => {
  if (kind === "ok") {
    return "ok";
  }
  if (kind === "error") {
    return "error";
  }
  if (kind === "propagated") {
    return "accent";
  }
  return "warn";
};

/** Canonical Lion JSON default literal source string for a schema or primitive type name. */
export const defaultLiteralForType = (expected?: Schema | string): string => {
  if (expected !== undefined && typeof expected === "object") {
    const val = defaultLiteralForSchema(expected);
    if (val.tag === "str") {
      return JSON.stringify(["quote", val.value]);
    }
    return JSON.stringify(valToJson(val));
  }
  switch (expected) {
    case "bool":
    case "boolean":
      return "false";
    case "int":
    case "rat":
    case "number":
      return "0";
    case "str":
    case "string":
      return '["quote",""]';
    case "arr":
    case "array":
      return '["quote",[]]';
    case "obj":
    case "object":
      return "{}";
    default:
      return "null";
  }
};

/** Computes contextual fill candidates for a typed hole: default literal, alternatives, and in-scope bindings. */
export const suggestHoleFillCandidates = (
  hole: IncompleteHoleClosure,
  expectedSchema?: Schema
): readonly HoleFillCandidate[] => {
  const seen = new Set<string>();
  const out: HoleFillCandidate[] = [];
  const push = (label: string, source: string) => {
    if (!seen.has(source)) {
      seen.add(source);
      out.push({ label, source });
    }
  };
  const defLit = defaultLiteralForType(expectedSchema);
  push(`Fill ${defLit}`, defLit);
  if (expectedSchema?.tag === "bool" || expectedSchema === undefined) {
    push("Fill true", "true");
  }
  if (
    expectedSchema === undefined ||
    expectedSchema.tag === "int" ||
    expectedSchema.tag === "rat"
  ) {
    push("Fill 0", "0");
  }
  let addedScope = 0;
  for (const name of hole.scope) {
    if (addedScope >= 2) {
      break;
    }
    if (name === hole.label || name.startsWith("?")) {
      continue;
    }
    push(`Use ${name}`, JSON.stringify(name));
    addedScope += 1;
  }
  return out;
};

const node = (
  kind: UiNode["$ui"],
  props: UiProps,
  ...children: readonly (UiChild | null | undefined)[]
): UiNode => {
  const clean: UiChild[] = [];
  for (const child of children) {
    if (child !== null && child !== undefined) {
      clean.push(child);
    }
  }
  return { $ui: kind, children: clean, props };
};

const buildHoleCardUi = (
  hole: IncompleteHoleClosure,
  index: number,
  prefix: string,
  showActions: boolean,
  draftValue: string
): UiNode => {
  const tone = classifyHoleTone("empty");
  const ptrLabel = hole.pointer.length > 0 ? hole.pointer : "/";
  const fillLit = defaultLiteralForType();
  const candidates = suggestHoleFillCandidates(hole);
  const scopeKv =
    hole.scope.length > 0
      ? node("kv", {
          columns: 2,
          id: `${prefix}-scope-${index}`,
          items: hole.scope.slice(0, 6).map((name) => ({
            label: name,
            mono: true,
            value: "in scope",
          })),
          title: "Live scope at hole",
        })
      : null;
  const actionsRow = showActions
    ? node(
        "row",
        { gap: "sm", id: `${prefix}-actions-${index}` },
        node("button", {
          action: { pointer: hole.pointer, type: "hole-jump" },
          id: `${prefix}-jump-${index}`,
          label: "Select node",
          variant: "ghost",
        }),
        ...candidates.map((cand, cIdx) =>
          node("button", {
            action: {
              pointer: hole.pointer,
              source: cand.source,
              type: "hole-fill",
            },
            id: `${prefix}-fill-${index}-${cIdx}`,
            label: cand.label,
            variant: cIdx === 0 ? "secondary" : "ghost",
          })
        )
      )
    : null;
  const customFillRow = showActions
    ? node(
        "row",
        { gap: "sm", id: `${prefix}-custom-${index}` },
        node("input", {
          id: `${prefix}-custom-input-${index}`,
          label: "Custom expression (Lion JSON)",
          onChange: { pointer: hole.pointer, type: "hole-fill-draft" },
          placeholder: fillLit,
          value: draftValue,
        }),
        node("button", {
          action: { pointer: hole.pointer, type: "hole-fill-custom" },
          disabled: draftValue.trim() === "",
          id: `${prefix}-custom-apply-${index}`,
          label: "Apply fill",
          variant: "secondary",
        })
      )
    : null;
  return node(
    "card",
    {
      id: `${prefix}-card-${index}`,
      title: `?${hole.label}`,
      tone,
    },
    node(
      "row",
      { gap: "sm", id: `${prefix}-badges-${index}` },
      node("badge", { id: `${prefix}-kind-${index}`, tone }, "hole"),
      node("badge", { id: `${prefix}-ptr-${index}`, tone: "muted" }, ptrLabel)
    ),
    scopeKv,
    actionsRow,
    customFillRow
  );
};

const formatOutcomeSummary = (report: IncompleteEvalReport): string => {
  switch (report.outcome.tag) {
    case "ok":
      return isDataVal(report.outcome.value)
        ? JSON.stringify(valToJson(report.outcome.value))
        : `<${report.outcome.value.tag}>`;
    case "err":
      return `Error: ${report.outcome.error}`;
    case "wait":
      return `Waiting: ${report.outcome.reason}`;
    case "blocked":
      return `Blocked capability: ${report.outcome.capability}`;
    case "outOfFuel":
      return "Out of fuel";
    default: {
      const _exhaustive: never = report.outcome;
      return _exhaustive;
    }
  }
};

export const buildTypedHoleInspectorUi = (
  report: IncompleteEvalReport,
  options: HoleInspectorUiOptions = {}
): UiNode => {
  const prefix = options.idPrefix ?? "typed-hole";
  const showActions = options.showFillActions ?? true;
  const modeLabel = options.modeLabel ?? "Core Typed Holes · Live";
  const fillDrafts = options.fillDrafts ?? {};
  const holeCount = report.holes.length;
  const cards = report.holes.map((h, i) =>
    buildHoleCardUi(h, i, prefix, showActions, fillDrafts[h.pointer] ?? "")
  );
  const outcomeTone =
    report.outcome.tag === "ok"
      ? holeCount > 0
        ? "warn"
        : "ok"
      : classifyHoleTone(report.outcome.tag === "err" ? "error" : "steering");

  return node(
    "stack",
    { gap: "sm", id: `${prefix}-root` },
    node(
      "row",
      { gap: "sm", id: `${prefix}-header` },
      node(
        "badge",
        { id: `${prefix}-mode-badge`, tone: holeCount > 0 ? "warn" : "ok" },
        modeLabel
      ),
      node(
        "badge",
        { id: `${prefix}-core-badge`, tone: "accent" },
        "@lionlang/core"
      ),
      showActions && holeCount > 0
        ? node("button", {
            action: { type: "hole-fill-all" },
            id: `${prefix}-fill-all`,
            label:
              holeCount === 1
                ? "Fill hole with default"
                : `Fill all ${holeCount} holes`,
            variant: "secondary",
          })
        : null
    ),
    node(
      "grid",
      { columns: 3, gap: "sm", id: `${prefix}-kpis` },
      node("metric", {
        id: `${prefix}-kpi-status`,
        label: "Outcome",
        tone: outcomeTone,
        value: report.outcome.tag,
      }),
      node("metric", {
        id: `${prefix}-kpi-holes`,
        label: "Active Holes",
        tone: holeCount > 0 ? "warn" : "ok",
        value: String(holeCount),
      }),
      node("metric", {
        id: `${prefix}-kpi-complete`,
        label: "Complete",
        tone: report.complete ? "ok" : "warn",
        value: report.complete ? "Yes" : "No",
      })
    ),
    node(
      "text",
      { id: `${prefix}-outcome-preview`, tone: "muted" },
      formatOutcomeSummary(report)
    ),
    holeCount > 0
      ? node(
          "section",
          {
            id: `${prefix}-closures-section`,
            title: `Typed Holes (${holeCount})`,
          },
          ...cards
        )
      : node(
          "alert",
          { id: `${prefix}-clean`, title: "Program is complete", tone: "ok" },
          "No typed holes found — output matches strict @lionlang/core evaluation."
        )
  );
};
