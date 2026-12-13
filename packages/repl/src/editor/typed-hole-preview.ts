import {
  DEFAULT_MAX_MEMBRANES,
  defaultLiteralForType,
  fillHoleAtPointer,
  type IncompleteEvalOptions,
  type IncompleteEvalReport,
  readJson,
  runIncomplete,
  stringifyWire,
} from "@lionlang/core/evaluation";
import { buildTypedHoleInspectorUi } from "@lionlang/ui/hole-inspect";
import type { UiNode } from "@lionlang/ui/types";
import { Effect } from "effect";

export {
  DEFAULT_MAX_MEMBRANES,
  fillHoleAtPointer,
  type HoleLoweringResult,
  isTypedHoleValue,
  lowerAstWithTypedHoles,
  type TypedHoleClosure,
} from "@lionlang/core/evaluation";

export interface TypedHolePreviewReport
  extends Omit<IncompleteEvalReport, "mode"> {
  readonly mode: "incomplete-core" | "opt-in-preview";
}

export interface TypedHoleDemoPreset {
  readonly description: string;
  readonly id: string;
  readonly label: string;
  readonly source: string;
}

export const TYPED_HOLE_DEMO_PRESETS: readonly TypedHoleDemoPreset[] = [
  {
    description:
      "Evaluates complete unit_price, qty, subtotal, and summary live around a core func/hole typed hole and its propagated total membrane",
    id: "holes-partial-eval",
    label: "Holes: Live Partial Eval",
    source: `${JSON.stringify(["begin", ["define", "unit_price", 48], ["define", "qty", 4], ["define", "subtotal", ["number/multiply", "unit_price", "qty"]], ["define", "discount", ["func/hole", "discount", "number"]], ["define", "total", ["number/subtract", "subtotal", "discount"]], { discount: "discount", subtotal: "subtotal", summary: ["string/concat", "Live subtotal before discount: ", ["number/toString", "subtotal"]], total: "total" }], null, 2)}\n`,
  },
  {
    description:
      "Isolates an incomplete Datalog fact containing a typed hole so complete facts still answer live find queries and Moldable Metric Bars",
    id: "holes-incomplete-datalog",
    label: "Holes: Incomplete Datalog",
    source: `${JSON.stringify(["begin", ["relation", "service_latency", ["label", "ms", "status"]], ["fact", ["service_latency", "auth-api", 18, "ok"]], ["fact", ["service_latency", "search-index", 42, "ok"]], ["fact", ["service_latency", "billing-worker", ["func/hole", "latency_ms", "number"], "pending"]], ["find", { label: "?s", ms: "?m", status: "?st" }, ["service_latency", "?s", "?m", "?st"]]], null, 2)}\n`,
  },
  {
    description:
      'Isolates an in-progress malformed ["define"] and a runtime division-by-zero inside membranes while revenue, margin, and healthy stay live',
    id: "holes-runtime-membrane",
    label: "Holes: Runtime Error Membrane",
    source: `${JSON.stringify(["begin", ["define", "revenue", 1250], ["define", "cost", 750], ["define", "margin", ["number/subtract", "revenue", "cost"]], ["define", "broken_ratio", ["number/divide", "revenue", 0]], ["define"], { broken_ratio: "broken_ratio", healthy: ["number/greaterThan", "margin", 0], margin: "margin", revenue: "revenue" }], null, 2)}\n`,
  },
  {
    description:
      "Progressive formalization: live Datalog aggregate total_spend evaluates around an unfilled spend_cap typed hole until filled",
    id: "holes-progressive-policy",
    label: "Holes: Progressive Policy",
    source: `${JSON.stringify(["begin", ["relation", "dept_budget", ["dept", "spend"]], ["relation", "budget_total", ["sum"]], ["rule", ["budget_total", ["aggregate/sum", "?s"]], ["dept_budget", "?d", "?s"]], ["fact", ["dept_budget", "eng", 42_000], ["dept_budget", "ops", 18_500], ["dept_budget", "sec", 61_000]], ["define", "total_spend", ["object/get", ["array/at", ["query", ["budget_total", "?tot"]], 0], "tot"]], ["define", "spend_cap", ["func/hole", "spend_cap", "number"]], ["define", "headroom", ["number/subtract", "spend_cap", "total_spend"]], { headroom: "headroom", spend_cap: "spend_cap", total_spend: "total_spend" }], null, 2)}\n`,
  },
];

const ARRAY_INDEX_RE = /^(?:0|[1-9]\d*)$/;

const parseExactAst = (
  text: string
): { readonly ast: unknown; readonly ok: true } | { readonly ok: false } => {
  try {
    return { ast: Effect.runSync(readJson(text)), ok: true };
  } catch {
    return { ok: false };
  }
};

const pointerExistsInAst = (ast: unknown, pointer: string): boolean => {
  if (pointer === "") {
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

/** Validates a custom Lion JSON fill expression via `readJson` (preserving exact rationals), checks pointer existence before patching, and patches the hole at `pointer`. */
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
    Effect.runSync(readJson(trimmed));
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
    stringifyWire(parsedAfter.ast) === stringifyWire(parsedBefore.ast)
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
      stringifyWire(parsedAfter.ast) !== stringifyWire(parsedBefore.ast)
    ) {
      current = next;
      filledCount += 1;
    }
  }
  return { filledCount, source: current };
};

export const evaluateWithTypedHolePreview = async (
  ast: unknown,
  env: Record<string, unknown>,
  invalidPointers: Readonly<Record<string, string>> = {},
  maxMembranes = DEFAULT_MAX_MEMBRANES,
  capture: Pick<IncompleteEvalOptions, "database" | "onTopEnvironment"> = {}
): Promise<TypedHolePreviewReport> =>
  Effect.runPromise(
    runIncomplete(ast, env, {
      invalidPointers,
      maxMembranes,
      ...capture,
    })
  );

export const buildTypedHolePreviewUi = (
  report: TypedHolePreviewReport,
  fillDrafts?: Readonly<Record<string, string>>
): UiNode =>
  buildTypedHoleInspectorUi(report, {
    ...(fillDrafts === undefined ? {} : { fillDrafts }),
    idPrefix: "typed-hole",
    modeLabel: "Core Typed Holes · Live",
    showFillActions: true,
  });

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
