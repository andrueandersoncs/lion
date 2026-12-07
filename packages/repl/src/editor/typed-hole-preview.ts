// Generated from specs/repl/typed-hole-preview.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/repl/src/editor/typed-hole-preview.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { DEFAULT_MAX_MEMBRANES, type IncompleteEvalReport, runIncomplete } from "@lionlang/core/evaluation/incomplete";
import { buildTypedHoleInspectorUi } from "@lionlang/ui/hole-inspect";
import type { UiNode } from "@lionlang/ui/types";
import { Effect } from "effect";

export { DEFAULT_MAX_MEMBRANES, fillHoleAtPointer, type HoleLoweringResult, isTypedHoleValue, lowerAstWithTypedHoles, type TypedHoleClosure } from "@lionlang/core/evaluation/incomplete";

export interface TypedHolePreviewReport extends Omit<IncompleteEvalReport, "mode"> {
  readonly mode: "incomplete-core" | "opt-in-preview";
}

export interface TypedHoleDemoPreset {
  readonly description: string;
  readonly id: string;
  readonly label: string;
  readonly source: string;
}

export const TYPED_HOLE_DEMO_PRESETS: readonly TypedHoleDemoPreset[] = [{ "description": "Evaluates complete unit_price, qty, subtotal, and summary live around a core func/hole typed hole and its propagated total membrane", "id": "holes-partial-eval", "label": "Holes: Live Partial Eval", "source": `${JSON.stringify(["begin", ["define", "unit_price", 48], ["define", "qty", 4], ["define", "subtotal", ["number/multiply", "unit_price", "qty"]], ["define", "discount", ["func/hole", "discount", "number"]], ["define", "total", ["number/subtract", "subtotal", "discount"]], { "discount": "discount", "subtotal": "subtotal", "summary": ["string/concat", "Live subtotal before discount: ", ["number/toString", "subtotal"]], "total": "total" }], null, 2)}\n` }, { "description": "Isolates an incomplete Datalog fact containing a typed hole so complete facts still answer live find queries and Moldable Metric Bars", "id": "holes-incomplete-datalog", "label": "Holes: Incomplete Datalog", "source": `${JSON.stringify(["begin", ["relation", "service_latency", ["label", "ms", "status"]], ["fact", ["service_latency", "auth-api", 18, "ok"]], ["fact", ["service_latency", "search-index", 42, "ok"]], ["fact", ["service_latency", "billing-worker", ["func/hole", "latency_ms", "number"], "pending"]], ["find", { "label": "?s", "ms": "?m", "status": "?st" }, ["service_latency", "?s", "?m", "?st"]]], null, 2)}\n` }, { "description": "Isolates an in-progress malformed [\"define\"] and a runtime division-by-zero inside membranes while revenue, margin, and healthy stay live", "id": "holes-runtime-membrane", "label": "Holes: Runtime Error Membrane", "source": `${JSON.stringify(["begin", ["define", "revenue", 1250], ["define", "cost", 750], ["define", "margin", ["number/subtract", "revenue", "cost"]], ["define", "broken_ratio", ["number/divide", "revenue", 0]], ["define"], { "broken_ratio": "broken_ratio", "healthy": ["number/greaterThan", "margin", 0], "margin": "margin", "revenue": "revenue" }], null, 2)}\n` }];

export const evaluateWithTypedHolePreview = async (ast: unknown, env: Record<string, unknown>, invalidPointers: Readonly<Record<string, string>> = {  }, maxMembranes = DEFAULT_MAX_MEMBRANES): Promise<TypedHolePreviewReport> =>
  Effect.runPromise(runIncomplete(ast, env, { invalidPointers, maxMembranes }));

export const buildTypedHolePreviewUi = (report: TypedHolePreviewReport): UiNode =>
  buildTypedHoleInspectorUi(report, { "idPrefix": "typed-hole", "modeLabel": "Core Typed Holes · Live", "showFillActions": true });
