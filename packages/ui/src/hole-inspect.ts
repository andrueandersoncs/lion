import {
  classifyHoleTone,
  defaultLiteralForType,
  type IncompleteEvalReport,
  type TypedHoleClosure,
} from "@lionlang/core/evaluation";
import type { UiChild, UiNode, UiProps } from "./types";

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

/** Computes contextual fill candidates for a typed hole: default literal, type-specific alternative, and live in-scope bindings. */
export const suggestHoleFillCandidates = (
  hole: TypedHoleClosure
): readonly HoleFillCandidate[] => {
  const seen = new Set<string>();
  const out: HoleFillCandidate[] = [];
  const push = (label: string, source: string) => {
    if (!seen.has(source)) {
      seen.add(source);
      out.push({ label, source });
    }
  };
  const defLit = defaultLiteralForType(hole.expectedType);
  push(`Fill ${defLit}`, defLit);
  if (hole.expectedType === "boolean" && defLit === "false") {
    push("Fill true", "true");
  } else if (hole.expectedType === "number" && defLit === "0") {
    push("Fill 10", "10");
  }
  let addedScope = 0;
  for (const [name, preview] of Object.entries(hole.scopeBindings)) {
    if (addedScope >= 2) {
      break;
    }
    if (
      name === hole.label ||
      preview.startsWith("?") ||
      preview.startsWith("<hole") ||
      preview.includes("__lion_hole__")
    ) {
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
  const clean: UiChild[] = [] as UiChild[];
  for (const child of children) {
    if (child !== null && child !== undefined) {
      clean.push(child);
    }
  }
  return { $ui: kind, children: clean, props } as UiNode;
};

const buildHoleCardUi = (
  hole: TypedHoleClosure,
  index: number,
  prefix: string,
  showActions: boolean,
  draftValue: string
): UiNode => {
  const tone = classifyHoleTone(hole.kind);
  const ptrLabel = hole.pointer.length > 0 ? hole.pointer : "/";
  const fillLit = defaultLiteralForType(hole.expectedType);
  const candidates = suggestHoleFillCandidates(hole);
  const scopeEntries = Object.entries(hole.scopeBindings);
  const scopeKv =
    scopeEntries.length > 0
      ? node("kv", {
          columns: 2,
          id: `${prefix}-scope-${index}`,
          items: scopeEntries.slice(0, 6).map((__p0) => {
            const label = __p0[0];
            const value = __p0[1];
            return { label, mono: true, value };
          }),
          title: "Live scope at hole",
        })
      : null;
  const canFill = hole.kind !== "propagated";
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
        ...(canFill
          ? candidates.map((cand, cIdx) =>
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
          : [])
      )
    : null;
  const customFillRow =
    showActions && canFill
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
  const schemaLabel =
    hole.expectedSchema && hole.expectedSchema !== hole.expectedType
      ? `${hole.expectedType} (${hole.expectedSchema})`
      : hole.expectedType;
  return node(
    "card",
    {
      id: `${prefix}-card-${index}`,
      title: `?${hole.label} : ${schemaLabel}`,
      tone,
    },
    node(
      "row",
      { gap: "sm", id: `${prefix}-badges-${index}` },
      node("badge", { id: `${prefix}-kind-${index}`, tone }, hole.kind),
      node("badge", { id: `${prefix}-ptr-${index}`, tone: "muted" }, ptrLabel),
      hole.dependsOn.length > 0
        ? node(
            "badge",
            { id: `${prefix}-deps-${index}`, tone: "warn" },
            `via ${hole.dependsOn.join(", ")}`
          )
        : null
    ),
    node(
      "text",
      { id: `${prefix}-reason-${index}`, tone: "muted" },
      hole.reason
    ),
    scopeKv,
    actionsRow,
    customFillRow
  );
};

export const buildTypedHoleInspectorUi = (
  report: Pick<
    IncompleteEvalReport,
    | "blockedRelations"
    | "completeCount"
    | "completionPct"
    | "holes"
    | "liveBindings"
    | "truncated"
  >,
  options: HoleInspectorUiOptions = {}
): UiNode => {
  const prefix = options.idPrefix ?? "typed-hole";
  const showActions = options.showFillActions ?? true;
  const modeLabel = options.modeLabel ?? "Core Typed Holes · Live";
  const fillDrafts = options.fillDrafts ?? {};
  const holeCount = report.holes.length;
  const emptyHoles = report.holes.filter((h) => h.kind === "empty");
  const cards = report.holes.map((h, i) =>
    buildHoleCardUi(h, i, prefix, showActions, fillDrafts[h.pointer] ?? "")
  );
  const bindingEntries = Object.entries(report.liveBindings);
  const bindingsNode =
    bindingEntries.length > 0
      ? node("kv", {
          columns: 2,
          id: `${prefix}-live-bindings`,
          items: bindingEntries.map((__p0) => {
            const label = __p0[0];
            const value = __p0[1];
            return { label, mono: true, value };
          }),
          title: "Live Evaluated Bindings",
        })
      : null;
  const blockedNode =
    report.blockedRelations.length > 0
      ? node(
          "alert",
          {
            id: `${prefix}-blocked-rels`,
            title: "Relations with isolated holes",
            tone: "warn",
          },
          `Proofs/queries over ${report.blockedRelations.join(", ")} fail closed as incomplete until holes are filled.`
        )
      : null;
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
      showActions && emptyHoles.length > 0
        ? node("button", {
            action: { type: "hole-fill-all" },
            id: `${prefix}-fill-all`,
            label:
              emptyHoles.length === 1
                ? "Fill hole with default"
                : `Fill all ${emptyHoles.length} empty holes`,
            variant: "secondary",
          })
        : null
    ),
    node(
      "grid",
      { columns: 3, gap: "sm", id: `${prefix}-kpis` },
      node("metric", {
        id: `${prefix}-kpi-complete`,
        label: "Complete Parts",
        tone: "ok",
        value: String(report.completeCount),
      }),
      node("metric", {
        id: `${prefix}-kpi-holes`,
        label: "Active Holes",
        tone: holeCount > 0 ? "warn" : "ok",
        value: String(holeCount),
      }),
      node("metric", {
        id: `${prefix}-kpi-pct`,
        label: "Completion",
        tone: "accent",
        value: `${report.completionPct}%`,
      })
    ),
    report.truncated
      ? node(
          "alert",
          {
            id: `${prefix}-truncated`,
            title: "Membrane cap reached",
            tone: "warn",
          },
          "Reached the finite hole-membrane budget; fix earlier holes to inspect additional incomplete sub-expressions."
        )
      : null,
    blockedNode,
    bindingsNode,
    holeCount > 0
      ? node(
          "section",
          {
            id: `${prefix}-closures-section`,
            title: `Isolated Hole Membranes (${holeCount})`,
          },
          ...cards
        )
      : node(
          "alert",
          { id: `${prefix}-clean`, title: "Program is complete", tone: "ok" },
          "No typed holes or isolated errors found — output matches strict @lionlang/core evaluation."
        )
  );
};
