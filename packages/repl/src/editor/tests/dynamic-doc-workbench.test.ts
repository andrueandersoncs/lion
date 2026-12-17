import {
  createKernel,
  isDataVal,
  type JsonExpr,
  valToJson,
} from "@lionlang/core";
import { canCommitSuggestion } from "@lionlang/ui/dynamic-document-kernel";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  buildDynamicDocDialogUi,
  createDynamicDocWorkbenchState,
  DYNAMIC_DOC_DEMO_PRESETS,
  reduceDynamicDocAction,
} from "../dynamic-doc-workbench";
import { extractMoldableInspection } from "../moldable-inspector";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const pick = <A>(items: readonly A[]): Arbitrary.Arbitrary<A> =>
  Arbitrary.map(intBetween(0, items.length - 1), (index) => items[index] as A);

const evalCore = (expr: JsonExpr): unknown => {
  const outcome = createKernel().eval(expr);
  if (outcome.tag !== "ok" || !isDataVal(outcome.value)) {
    throw new Error(`Core eval failed: ${JSON.stringify(outcome)}`);
  }
  return valToJson(outcome.value);
};

describe("@lionlang/repl gradual enrichment dynamic document workbench", () => {
  it("enforces ambiguity gating on blind accept and accept-safe, and resolves ambiguity via explicit edit", () => {
    const initial = createDynamicDocWorkbenchState("sprint-budget");
    expect(initial.snapshot.suggestions.length).toBeGreaterThanOrEqual(6);
    expect(initial.snapshot.ambiguousCount).toBeGreaterThanOrEqual(2);
    expect(initial.snapshot.committedCount).toBe(0);

    const ambiguousItem = initial.snapshot.suggestions.find((s) => s.ambiguous);
    expect(ambiguousItem).toBeDefined();

    const afterBlindAccept = reduceDynamicDocAction(initial, {
      suggestionId: ambiguousItem?.id,
      type: "dynamic-doc-accept",
    });
    expect(afterBlindAccept.snapshot.committedCount).toBe(0);

    const afterAcceptSafe = reduceDynamicDocAction(initial, {
      type: "dynamic-doc-accept-safe",
    });
    expect(afterAcceptSafe.snapshot.committedCount).toBeGreaterThan(0);
    for (const c of afterAcceptSafe.snapshot.committedSuggestions) {
      expect(c.ambiguous).toBe(false);
    }

    const editing = reduceDynamicDocAction(afterAcceptSafe, {
      suggestionId: ambiguousItem?.id,
      type: "dynamic-doc-start-edit",
    });
    expect(editing.editingId).toBe(ambiguousItem?.id);

    const updated = reduceDynamicDocAction(editing, {
      field: "value",
      type: "dynamic-doc-edit-field",
      value: "16",
    });
    const saved = reduceDynamicDocAction(updated, {
      suggestionId: ambiguousItem?.id,
      type: "dynamic-doc-save-edit",
    });
    expect(saved.editingId).toBeUndefined();
    expect(saved.snapshot.committedCount).toBe(
      afterAcceptSafe.snapshot.committedCount + 1
    );
    const resolved = saved.snapshot.suggestions.find(
      (s) => s.id === ambiguousItem?.id
    );
    expect(resolved?.status).toBe("edited");
    expect(resolved?.fields.value).toBe(16);
  });

  it("deeply integrates enriched architecture notes with Lion core Datalog evaluation and Moldable Dependency Graph views", () => {
    const initial = createDynamicDocWorkbenchState("architecture-notes");
    const accepted = reduceDynamicDocAction(initial, {
      type: "dynamic-doc-accept-safe",
    });
    expect(accepted.snapshot.committedCount).toBeGreaterThanOrEqual(4);

    const parsed = JSON.parse(accepted.snapshot.lionSource) as JsonExpr;
    const evaluated = evalCore(parsed);
    expect(Array.isArray(evaluated)).toBe(true);
    expect((evaluated as readonly unknown[]).length).toBeGreaterThanOrEqual(4);

    const moldable = extractMoldableInspection(evaluated);
    expect(moldable).not.toBeNull();
    expect(moldable?.primaryKind).toBe("graph_edges");
    expect(moldable?.edges.length).toBeGreaterThanOrEqual(4);
  });

  it("preserves commit safety invariant and passes verifyUiTree across sampled action sequences and presets", async () => {
    const scenarios = await Effect.runPromise(
      Arbitrary.sampleEffect(
        Arbitrary.all({
          mode: pick(["preview-all", "committed-only"] as const),
          open: Arbitrary.schema(Schema.Boolean),
          presetId: pick(DYNAMIC_DOC_DEMO_PRESETS.map((p) => p.id)),
          stepAction: pick([
            "accept-safe",
            "reject-first",
            "edit-first",
            "toggle-metric",
          ] as const),
        }),
        { count: 24 }
      )
    );

    for (const sc of scenarios) {
      let state = createDynamicDocWorkbenchState(sc.presetId);
      state = reduceDynamicDocAction(state, {
        mode: sc.mode,
        type: "dynamic-doc-formula-mode",
      });

      const firstId = state.snapshot.suggestions[0]?.id;
      if (sc.stepAction === "accept-safe") {
        state = reduceDynamicDocAction(state, {
          type: "dynamic-doc-accept-safe",
        });
      } else if (sc.stepAction === "reject-first" && firstId) {
        state = reduceDynamicDocAction(state, {
          suggestionId: firstId,
          type: "dynamic-doc-reject",
        });
      } else if (sc.stepAction === "edit-first" && firstId) {
        state = reduceDynamicDocAction(state, {
          suggestionId: firstId,
          type: "dynamic-doc-start-edit",
        });
        state = reduceDynamicDocAction(state, {
          suggestionId: firstId,
          type: "dynamic-doc-save-edit",
        });
      } else if (sc.stepAction === "toggle-metric") {
        state = reduceDynamicDocAction(state, {
          searchId: "metric-kv",
          type: "dynamic-doc-toggle-search",
        });
      }

      for (const s of state.snapshot.committedSuggestions) {
        expect(canCommitSuggestion(s.status, s.ambiguous)).toBe(true);
      }

      const dialogTree = buildDynamicDocDialogUi(sc.open, state);
      const report = await verifyUiTree(dialogTree, {
        viewId: `repl-dyndoc-${sc.presetId}-${sc.stepAction}-${String(sc.open)}`,
      });
      expect(report.violations).toEqual([]);
      expect(report.hardPassed).toBe(true);
    }
  });
});
