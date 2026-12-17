/**
 * Exact-JSON typed-hole source patching, canonical 5-in-1 typed-hole demo
 * presets, and interactive hole-panel action dispatch for `@lionlang/repl`.
 */

import { canonicalSortedJson, type JsonExpr } from "@lionlang/core";
import { parseJsonExact } from "@lionlang/ui/why-answers";
import { findNodeAtLocation, parseTree } from "jsonc-parser";
import { defaultLiteralForType } from "./typed-hole-kernel";
import type { TypedHolePreviewReport } from "./typed-hole-preview";

export interface TypedHoleDemoPreset {
  readonly description: string;
  readonly id: string;
  readonly label: string;
  readonly source: string;
}

export const TYPED_HOLE_DEMO_PRESETS: readonly TypedHoleDemoPreset[] = [
  {
    description:
      "Evaluates complete unit_price, qty, subtotal, and summary live around a canonical hole and its propagated total membrane",
    id: "holes-partial-eval",
    label: "Holes: Live Partial Eval",
    source: `${JSON.stringify(
      [
        "let",
        [
          ["unit_price", 48],
          ["qty", 4],
          ["subtotal", ["*", "unit_price", "qty"]],
          ["discount", ["hole", "discount"]],
          ["total", ["-", "subtotal", "discount"]],
        ],
        {
          discount: "discount",
          subtotal: "subtotal",
          summary: [
            "str/join",
            [
              "list",
              ["quote", "Live subtotal before discount: "],
              ["json/encode", "subtotal"],
            ],
            ["quote", ""],
          ],
          total: "total",
        },
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      "Isolates an incomplete Datalog fact containing a typed hole so complete facts still answer live queries and Moldable Metric Bars",
    id: "holes-incomplete-datalog",
    label: "Holes: Incomplete Datalog",
    source: `${JSON.stringify(
      [
        "begin",
        ["rel", "service_latency", ["quote", ["str", "int", "str"]]],
        ["fact", "service_latency", ["quote", "auth-api"], 18, ["quote", "ok"]],
        [
          "fact",
          "service_latency",
          ["quote", "search-index"],
          42,
          ["quote", "ok"],
        ],
        [
          "fact",
          "service_latency",
          ["quote", "billing-worker"],
          ["hole", "latency_ms"],
          ["quote", "pending"],
        ],
        ["query", ["service_latency", "?label", "?ms", "?status"]],
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      'Isolates an in-progress malformed ["let"] and a runtime division-by-zero inside membranes while revenue, margin, and healthy stay live',
    id: "holes-runtime-membrane",
    label: "Holes: Runtime Error Membrane",
    source: `${JSON.stringify(
      [
        "begin",
        ["let"],
        [
          "let",
          [
            ["revenue", 1250],
            ["cost", 750],
            ["margin", ["-", "revenue", "cost"]],
            ["broken_ratio", ["/", "revenue", 0]],
          ],
          {
            broken_ratio: "broken_ratio",
            healthy: [">", "margin", 0],
            margin: "margin",
            revenue: "revenue",
          },
        ],
      ],
      null,
      2
    )}\n`,
  },
  {
    description:
      "Progressive formalization: live Datalog query + fold total_spend evaluates around an unfilled spend_cap typed hole until filled",
    id: "holes-progressive-policy",
    label: "Holes: Progressive Policy",
    source: `${JSON.stringify(
      [
        "begin",
        ["rel", "dept_budget", ["quote", ["str", "int"]]],
        ["fact", "dept_budget", ["quote", "eng"], 42_000],
        ["fact", "dept_budget", ["quote", "ops"], 18_500],
        ["fact", "dept_budget", ["quote", "sec"], 61_000],
        [
          "let",
          [
            ["rows", ["query", ["dept_budget", "?d", "?s"]]],
            [
              "total_spend",
              [
                "fold",
                [
                  "fn",
                  ["acc", "row"],
                  ["+", "acc", ["get", "row", ["quote", "?s"]]],
                ],
                0,
                "rows",
              ],
            ],
            ["spend_cap", ["hole", "spend_cap"]],
            ["headroom", ["-", "spend_cap", "total_spend"]],
          ],
          {
            headroom: "headroom",
            spend_cap: "spend_cap",
            total_spend: "total_spend",
          },
        ],
      ],
      null,
      2
    )}\n`,
  },
];

const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/;

export const parsePointerSegments = (
  pointer: string
): readonly (number | string)[] | null => {
  if (pointer === "" || pointer === "/") {
    return [];
  }
  if (!pointer.startsWith("/")) {
    return null;
  }
  return pointer
    .slice(1)
    .split("/")
    .map((seg) => {
      const decoded = seg.replaceAll("~1", "/").replaceAll("~0", "~");
      return ARRAY_INDEX_RE.test(decoded) ? Number(decoded) : decoded;
    });
};

export const pointerExistsInAst = (ast: unknown, pointer: string): boolean => {
  if (pointer === "" || pointer === "/") {
    return true;
  }
  if (!pointer.startsWith("/")) {
    return false;
  }
  let cur: unknown = ast;
  for (const rawSeg of pointer.slice(1).split("/")) {
    const seg = rawSeg.replaceAll("~1", "/").replaceAll("~0", "~");
    if (Array.isArray(cur)) {
      if (!ARRAY_INDEX_RE.test(seg)) {
        return false;
      }
      const idx = Number(seg);
      if (idx >= cur.length) {
        return false;
      }
      cur = cur[idx];
    } else if (cur !== null && typeof cur === "object") {
      if (!Object.hasOwn(cur, seg)) {
        return false;
      }
      cur = (cur as Record<string, unknown>)[seg];
    } else {
      return false;
    }
  }
  return true;
};

/** Replaces the sub-expression at an RFC 6901 JSON pointer directly inside JSON source text, preserving exact numbers. */
export const fillHoleAtPointer = (
  sourceText: string,
  pointer: string,
  replacementText: string
): string | null => {
  const tree = parseTree(sourceText);
  if (!tree) {
    return null;
  }
  const trimmed = replacementText.trim();
  if (pointer === "" || pointer === "/") {
    return `${sourceText.slice(0, tree.offset)}${trimmed}${sourceText.slice(tree.offset + tree.length)}`;
  }
  const segs = parsePointerSegments(pointer);
  if (!segs) {
    return null;
  }
  const target = findNodeAtLocation(tree, [...segs]);
  if (!target) {
    return null;
  }
  return `${sourceText.slice(0, target.offset)}${trimmed}${sourceText.slice(target.offset + target.length)}`;
};

const parseExactAst = (
  text: string
): { readonly ast: JsonExpr; readonly ok: true } | { readonly ok: false } => {
  try {
    return { ast: parseJsonExact<JsonExpr>(text), ok: true };
  } catch {
    return { ok: false };
  }
};

/** Validates a custom Lion JSON fill expression preserving exact rationals, checks pointer existence, and patches the source. */
export const applyCustomHoleFill = (
  sourceText: string,
  pointer: string,
  expressionText: string
):
  | { readonly ok: true; readonly source: string }
  | { readonly error: string; readonly ok: false } => {
  const trimmed = expressionText.trim();
  if (trimmed === "") {
    return {
      error: "Enter a Lion JSON expression to fill the hole.",
      ok: false,
    };
  }
  try {
    parseJsonExact(trimmed);
  } catch (err) {
    return {
      error:
        err instanceof Error ? err.message : "Invalid Lion JSON expression.",
      ok: false,
    };
  }
  const parsedBefore = parseExactAst(sourceText);
  if (!(parsedBefore.ok && pointerExistsInAst(parsedBefore.ast, pointer))) {
    return {
      error: `Could not locate hole at pointer "${pointer || "/"}".`,
      ok: false,
    };
  }
  const updated = fillHoleAtPointer(sourceText, pointer, trimmed);
  const parsedAfter =
    updated === null ? { ok: false as const } : parseExactAst(updated);
  if (
    updated === null ||
    !parsedAfter.ok ||
    canonicalSortedJson(parsedAfter.ast) ===
      canonicalSortedJson(parsedBefore.ast)
  ) {
    return {
      error: `Could not locate hole at pointer "${pointer || "/"}".`,
      ok: false,
    };
  }
  return { ok: true, source: updated };
};

/** Fills every remaining `kind === "empty"` typed hole in `report` with its type-appropriate default literal. */
export const fillAllEmptyHoles = (
  sourceText: string,
  report: TypedHolePreviewReport | null | undefined
): { readonly filledCount: number; readonly source: string } => {
  if (!report) {
    return { filledCount: 0, source: sourceText };
  }
  let current = sourceText;
  let filledCount = 0;
  for (const hole of report.holes) {
    if (hole.kind !== "empty") {
      continue;
    }
    const parsedBefore = parseExactAst(current);
    if (
      !(parsedBefore.ok && pointerExistsInAst(parsedBefore.ast, hole.pointer))
    ) {
      continue;
    }
    const next = fillHoleAtPointer(
      current,
      hole.pointer,
      defaultLiteralForType(hole.expectedType)
    );
    const parsedAfter =
      next === null ? { ok: false as const } : parseExactAst(next);
    if (
      next !== null &&
      parsedAfter.ok &&
      canonicalSortedJson(parsedAfter.ast) !==
        canonicalSortedJson(parsedBefore.ast)
    ) {
      current = next;
      filledCount += 1;
    }
  }
  return { filledCount, source: current };
};

export interface HoleActionContext {
  readonly getDrafts: () => Readonly<Record<string, string>>;
  readonly getHoleReport: () => TypedHolePreviewReport | null | undefined;
  readonly getNodes: () => readonly {
    readonly id: string;
    readonly pointer: string;
  }[];
  readonly getSourceText: () => string;
  readonly replaceAndRerun: (source: string) => void;
  readonly selectNode: (id: string) => void;
  readonly setDrafts: (next: Record<string, string>) => void;
  readonly showToast: (
    msg: string,
    tone?: "error" | "muted" | "ok" | "warn"
  ) => void;
}

/** Handles all `hole-*` UI actions cleanly outside `editor.ts` with custom JSON validation and live re-evaluation. */
export const handleHolePanelAction = (
  ctx: HoleActionContext,
  action: {
    readonly pointer?: string;
    readonly source?: string;
    readonly type: string;
  },
  value?: unknown
): boolean => {
  const ptr = action.pointer ?? "";
  if (action.type === "hole-jump") {
    const target = ctx.getNodes().find((n) => n.pointer === ptr);
    if (target) {
      ctx.selectNode(target.id);
      ctx.showToast(`Selected hole at ${ptr || "/"}`, "ok");
    }
    return true;
  }
  if (action.type === "hole-fill-draft") {
    ctx.setDrafts({ ...ctx.getDrafts(), [ptr]: String(value ?? "") });
    return true;
  }
  if (action.type === "hole-fill" || action.type === "hole-fill-custom") {
    const expr =
      action.type === "hole-fill"
        ? (action.source ?? "null")
        : (ctx.getDrafts()[ptr] ?? "");
    const outcome = applyCustomHoleFill(ctx.getSourceText(), ptr, expr);
    if (!outcome.ok) {
      ctx.showToast(outcome.error, "error");
      return true;
    }
    const nextDrafts = { ...ctx.getDrafts() };
    delete nextDrafts[ptr];
    ctx.setDrafts(nextDrafts);
    ctx.replaceAndRerun(outcome.source);
    ctx.showToast(`Filled hole at ${ptr || "/"} with ${expr.trim()}`, "ok");
    return true;
  }
  if (action.type === "hole-fill-all") {
    const { filledCount, source } = fillAllEmptyHoles(
      ctx.getSourceText(),
      ctx.getHoleReport()
    );
    if (filledCount === 0) {
      ctx.showToast("No empty holes left to fill.", "muted");
      return true;
    }
    ctx.setDrafts({});
    ctx.replaceAndRerun(source);
    ctx.showToast(
      `Filled ${filledCount} empty hole${filledCount === 1 ? "" : "s"} with defaults`,
      "ok"
    );
    return true;
  }
  return false;
};
