import { describe, expect, it } from "@effect/vitest";
import {
  createKernel,
  isDataVal,
  type JsonExpr,
  valToJson,
} from "@lionlang/core";
import { suggestHoleFillCandidates } from "@lionlang/ui/hole-inspect";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { extractMoldableInspection } from "../moldable-inspector";
import { analyzeSource } from "../parse";
import { buildEvaluationBodyUi } from "../repl-ui";
import {
  canLowerSubexpression,
  classifyHoleTone,
  computeCompletionPct,
  defaultLiteralForType,
  type HoleExpectedType,
  type HoleKind,
  inferExpectedTypeForOperator,
  normalizeExpectedType,
  type PreviewParseStatus,
  shouldAllowPreviewRun,
} from "../typed-hole-kernel";
import {
  applyCustomHoleFill,
  buildTypedHolePreviewUi,
  evaluateWithTypedHolePreview,
  fillAllEmptyHoles,
  fillHoleAtPointer,
  handleHolePanelAction,
  isTypedHoleValue,
  lowerAstWithTypedHoles,
  TYPED_HOLE_DEMO_PRESETS,
  type TypedHolePreviewReport,
} from "../typed-hole-preview";
import {
  createEditorController,
  type EditorStateSnapshot,
  STARTER_SOURCE,
} from "../use-editor";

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

const expectedTypeArb = pick<HoleExpectedType>([
  "number",
  "string",
  "boolean",
  "array",
  "record",
  "unknown",
]);

const holeKindArb = pick<HoleKind>([
  "empty",
  "non_empty_error",
  "runtime_error",
  "propagated",
]);

const parseStatusArb = pick<PreviewParseStatus>([
  "valid",
  "invalid-lion",
  "invalid-json",
]);

const makeEditorSnapshot = (
  report: TypedHolePreviewReport
): EditorStateSnapshot => {
  const projection = analyzeSource(STARTER_SOURCE, 1);
  return {
    evaluation: {
      derivations: [],
      error: null,
      holeReport: report,
      rendered: JSON.stringify(report.partialResult, null, 2),
      result: report.partialResult,
      revision: 1,
      stale: false,
      status: "succeeded",
      target: null,
      transcript: [],
    },
    fileIdentity: {
      direct: false,
      lastModified: null,
      name: "holes-demo.lion.json",
    },
    graphProjection: projection,
    graphStale: false,
    holePreview: true,
    jev: { active: false, configured: false },
    live: false,
    projection,
    selectedId: "$",
    selectedNode: projection.nodes[0] ?? null,
    selectionHistory: ["$"],
    selectionIndex: 0,
    snapshot: {
      canRedo: false,
      canUndo: false,
      dirty: false,
      lastOrigin: "source",
      revision: 1,
      sourceText: STARTER_SOURCE,
    },
    workerError: null,
  };
};

describe("typed-hole-live-incomplete-eval (@lionlang/repl)", () => {
  it.prop(
    "kernel enforces opt-in gating, finite membrane budget, bounded completion pct, and valid default literals",
    {
      complete: intBetween(-5, 60),
      expectedType: expectedTypeArb,
      holes: intBetween(-5, 60),
      kind: holeKindArb,
      maxMembranes: intBetween(0, 40),
      optIn: Schema.Boolean,
      status: parseStatusArb,
      used: intBetween(-3, 45),
    },
    ({
      complete,
      expectedType,
      holes,
      kind,
      maxMembranes,
      optIn,
      status,
      used,
    }) => {
      const allowed = shouldAllowPreviewRun(status, optIn);
      if (status === "valid") {
        expect(allowed).toBe(true);
      } else if (status === "invalid-lion") {
        expect(allowed).toBe(optIn);
      } else {
        expect(allowed).toBe(false);
      }

      const canLower = canLowerSubexpression(used, maxMembranes);
      expect(canLower).toBe(
        maxMembranes > 0 && used >= 0 && used < maxMembranes
      );

      const pct = computeCompletionPct(complete, holes);
      expect(pct).toBeGreaterThanOrEqual(0);
      expect(pct).toBeLessThanOrEqual(100);
      if (holes <= 0) {
        expect(pct).toBe(100);
      }

      const lit = defaultLiteralForType(expectedType);
      expect(() => JSON.parse(lit)).not.toThrow();
      expect(normalizeExpectedType(expectedType)).toBe(expectedType);

      const tone = classifyHoleTone(kind);
      expect(["ok", "warn", "error", "accent", "muted"]).toContain(tone);
      expect(inferExpectedTypeForOperator("+")).toBe("number");
      expect(inferExpectedTypeForOperator("str/join")).toBe("string");
      expect(inferExpectedTypeForOperator("and")).toBe("boolean");
    }
  );

  it.effect.prop(
    "complete programs produce identical results in opt-in hole preview and exact @lionlang/core evaluation",
    {
      a: intBetween(-200, 200),
      b: intBetween(-200, 200),
      c: intBetween(1, 50),
    },
    ({ a, b, c }) =>
      Effect.promise(async () => {
        const program: JsonExpr = [
          "let",
          [
            ["sum", ["+", a, b]],
            ["scaled", ["*", "sum", c]],
          ],
          { scaled: "scaled", sum: "sum" },
        ];
        const exact = evalCore(program);
        const report = await evaluateWithTypedHolePreview(program);
        expect(report.holes).toEqual([]);
        expect(report.completionPct).toBe(100);
        expect(report.truncated).toBe(false);
        expect(report.partialResult).toEqual(exact);
      }),
    { arbitrary: { runs: 32 } }
  );

  it.effect.prop(
    "incomplete programs with explicit holes, propagated dependents, and runtime errors evaluate sibling bindings live",
    {
      maxMembranes: intBetween(1, 8),
      x: intBetween(1, 500),
      y: intBetween(1, 500),
    },
    ({ maxMembranes, x, y }) =>
      Effect.promise(async () => {
        const program: JsonExpr = [
          "let",
          [
            ["x", x],
            ["y", y],
            ["good_sum", ["+", "x", "y"]],
            ["missing", ["hole", "missing"]],
            ["dep", ["+", "good_sum", "missing"]],
            ["bad_div", ["/", "x", 0]],
          ],
          {
            bad_div: "bad_div",
            dep: "dep",
            good_sum: "good_sum",
            missing: "missing",
          },
        ];
        const originalSnapshot = JSON.stringify(program);
        const report = await evaluateWithTypedHolePreview(
          program,
          undefined,
          {},
          maxMembranes
        );

        // Canonical AST is never mutated
        expect(JSON.stringify(program)).toBe(originalSnapshot);
        // Membrane budget is strictly honored
        expect(report.holes.length).toBeLessThanOrEqual(maxMembranes);
        expect(report.completionPct).toBeGreaterThanOrEqual(0);
        expect(report.completionPct).toBeLessThanOrEqual(100);

        if (maxMembranes >= 3) {
          const rec = report.partialResult as Record<string, unknown>;
          expect(rec.good_sum).toBe(x + y);
          expect(isTypedHoleValue(rec.missing)).toBe(true);
          expect(isTypedHoleValue(rec.dep)).toBe(true);
          expect(isTypedHoleValue(rec.bad_div)).toBe(true);
          expect(report.liveBindings.good_sum).toBe(String(x + y));

          // Filling the explicit hole with its default literal strictly reduces empty holes
          const emptyHole = report.holes.find((h) => h.kind === "empty");
          expect(emptyHole).toBeDefined();
          if (emptyHole) {
            const filledSource = fillHoleAtPointer(
              originalSnapshot,
              emptyHole.pointer,
              defaultLiteralForType(emptyHole.expectedType)
            );
            expect(filledSource).not.toBeNull();
            if (filledSource) {
              const afterLower = lowerAstWithTypedHoles(
                JSON.parse(filledSource) as JsonExpr
              );
              expect(
                afterLower.holes.filter((h) => h.kind === "empty").length
              ).toBe(0);
            }
          }
        }
      }),
    { arbitrary: { runs: 24 } }
  );

  it.effect.prop(
    "all typed-hole demo presets evaluate live feedback and pass formal verifyUiTree standalone and inside REPL evaluation body",
    {
      preset: pick(TYPED_HOLE_DEMO_PRESETS),
    },
    ({ preset }) =>
      Effect.promise(async () => {
        const proj = analyzeSource(preset.source, 1);
        const invalidPointers = Object.fromEntries(
          proj.nodes
            .filter((n) => !n.quoted && n.diagnostic !== undefined)
            .map((n) => [n.pointer, n.diagnostic ?? "Invalid expression"])
        );
        const report = await evaluateWithTypedHolePreview(
          JSON.parse(preset.source) as JsonExpr,
          undefined,
          invalidPointers
        );
        expect(report.holes.length).toBeGreaterThan(0);
        expect(report.completeCount).toBeGreaterThan(0);

        if (preset.id === "holes-incomplete-datalog") {
          expect(Array.isArray(report.partialResult)).toBe(true);
          expect((report.partialResult as readonly unknown[]).length).toBe(2);
          const moldable = extractMoldableInspection(report.partialResult);
          expect(moldable).not.toBeNull();
          expect(moldable?.primaryKind).toBe("metric_bars");
        }
        if (preset.id === "holes-progressive-policy") {
          expect(report.holes.every((h) => h.kind !== "runtime_error")).toBe(
            true
          );
          expect(report.liveBindings.total_spend).toBe("121500");
          const capHole = report.holes.find((h) => h.label === "spend_cap");
          expect(capHole).toBeDefined();
          if (capHole) {
            const cands = suggestHoleFillCandidates(capHole);
            expect(cands.some((c) => c.label.includes("headroom"))).toBe(false);
            const filled = applyCustomHoleFill(
              preset.source,
              capHole.pointer,
              "150000"
            );
            expect(filled.ok).toBe(true);
            if (filled.ok) {
              const afterFill = await evaluateWithTypedHolePreview(
                JSON.parse(filled.source) as JsonExpr
              );
              expect(afterFill.holes).toEqual([]);
              expect(afterFill.completionPct).toBe(100);
              expect(afterFill.partialResult).toEqual({
                headroom: 28_500,
                spend_cap: 150_000,
                total_spend: 121_500,
              });
            }
          }
        }

        const standaloneTree = buildTypedHolePreviewUi(report, {
          [report.holes[0]?.pointer ?? ""]: "42",
        });
        const standaloneCheck = await verifyUiTree(standaloneTree, {
          viewId: `typed-hole-standalone-${preset.id}`,
        });
        expect(standaloneCheck.violations).toEqual([]);
        expect(standaloneCheck.hardPassed).toBe(true);

        const evalTree = buildEvaluationBodyUi(
          makeEditorSnapshot(report),
          0,
          undefined,
          { [report.holes[0]?.pointer ?? ""]: "42" }
        );
        const evalCheck = await verifyUiTree(evalTree, {
          viewId: `typed-hole-eval-body-${preset.id}`,
        });
        expect(evalCheck.violations).toEqual([]);
        expect(evalCheck.hardPassed).toBe(true);

        // Progressive formalization candidates, custom fill validation, and fill-all workflow
        const firstEmpty = report.holes.find((h) => h.kind === "empty");
        if (firstEmpty) {
          const cands = suggestHoleFillCandidates(firstEmpty);
          expect(cands.length).toBeGreaterThanOrEqual(1);
          const boolCands = suggestHoleFillCandidates(firstEmpty, {
            tag: "bool",
          });
          expect(boolCands.map((c) => c.source)).toContain("false");
          expect(boolCands.map((c) => c.source)).toContain("true");
          expect(
            applyCustomHoleFill(preset.source, firstEmpty.pointer, "").ok
          ).toBe(false);
          expect(
            applyCustomHoleFill(preset.source, firstEmpty.pointer, "{bad").ok
          ).toBe(false);
          expect(applyCustomHoleFill(preset.source, "/999/999", "1").ok).toBe(
            false
          );
          const minifiedSource = JSON.stringify(JSON.parse(preset.source));
          expect(applyCustomHoleFill(minifiedSource, "/999/999", "1").ok).toBe(
            false
          );
          expect(
            fillAllEmptyHoles(minifiedSource, {
              ...report,
              holes: [{ ...firstEmpty, pointer: "/999/999" }],
            }).filledCount
          ).toBe(0);
          // Missing object-key pointers must be rejected BEFORE patching
          expect(applyCustomHoleFill('{"a": 1}', "/nonexistent", "42").ok).toBe(
            false
          );
          expect(
            fillAllEmptyHoles('{"a": 1}', {
              ...report,
              holes: [{ ...firstEmpty, pointer: "/staleKey" }],
            }).filledCount
          ).toBe(0);
          // Exact >15-digit integer and high-precision decimal fills must NOT be falsely rejected by IEEE-754 rounding
          expect(
            applyCustomHoleFill(
              '["/", 1, ["-", 9007199254740992, 9007199254740992]]',
              "",
              '["/", 1, ["-", 9007199254740993, 9007199254740992]]'
            ).ok
          ).toBe(true);
          expect(
            applyCustomHoleFill(
              '["/", 1, ["-", 1.0, 1]]',
              "",
              '["/", 1, ["-", 1.00000000000000001, 1]]'
            ).ok
          ).toBe(true);
          const badRoot = applyCustomHoleFill("{bad", "", "1");
          expect(badRoot.ok).toBe(false);
          if (!badRoot.ok) {
            expect(badRoot.error).toContain('"/"');
          }
          const customOk = applyCustomHoleFill(
            preset.source,
            firstEmpty.pointer,
            "50000"
          );
          expect(customOk.ok).toBe(true);

          const filledAll = fillAllEmptyHoles(preset.source, report);
          expect(filledAll.filledCount).toBeGreaterThanOrEqual(1);

          let drafts: Record<string, string> = {};
          let replaced: string | null = null;
          let selected: string | null = null;
          const ctx = {
            getDrafts: () => drafts,
            getHoleReport: () => report,
            getNodes: () =>
              proj.nodes.map((n) => ({ id: n.id, pointer: n.pointer })),
            getSourceText: () => preset.source,
            replaceAndRerun: (s: string) => {
              replaced = s;
            },
            selectNode: (id: string) => {
              selected = id;
            },
            setDrafts: (next: Record<string, string>) => {
              drafts = next;
            },
            showToast: () => undefined,
          };
          expect(
            handleHolePanelAction(ctx, {
              pointer: firstEmpty.pointer,
              type: "hole-jump",
            })
          ).toBe(true);
          expect(selected).not.toBeNull();
          expect(
            handleHolePanelAction(
              ctx,
              { pointer: firstEmpty.pointer, type: "hole-fill-draft" },
              "50000"
            )
          ).toBe(true);
          expect(drafts[firstEmpty.pointer]).toBe("50000");
          expect(
            handleHolePanelAction(ctx, {
              pointer: firstEmpty.pointer,
              type: "hole-fill-custom",
            })
          ).toBe(true);
          expect(replaced).not.toBeNull();
          expect(drafts[firstEmpty.pointer]).toBeUndefined();
          expect(handleHolePanelAction(ctx, { type: "hole-fill-all" })).toBe(
            true
          );
        }
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "EditorController previews holes by default and rejects invalid programs with strict evaluation",
    {
      a: intBetween(-100, 100),
      b: intBetween(-100, 100),
    },
    ({ a, b }) =>
      Effect.promise(async () => {
        const controller = createEditorController();
        try {
          expect(controller.holePreview).toBe(true);
          const brokenDoc = JSON.stringify([
            "begin",
            ["let"],
            ["let", [["ok_val", ["+", a, b]]], "ok_val"],
          ]);
          controller.replaceSource(brokenDoc);
          await new Promise<void>((resolvePromise) => {
            if (
              controller.projection.revision === controller.snapshot.revision
            ) {
              resolvePromise();
              return;
            }
            const unsub = controller.subscribe(() => {
              if (
                controller.projection.revision === controller.snapshot.revision
              ) {
                unsub();
                resolvePromise();
              }
            });
          });

          // Default live hole preview succeeds and evaluates ok_val live!
          await controller.runEvaluation("explicit");
          expect(controller.evaluation.status).toBe("succeeded");
          expect(controller.evaluation.result).toBe(a + b);
          expect(controller.evaluation.plan).toBeUndefined();
          controller.setLive(true);
          expect(controller.evaluation.status).toBe("succeeded");
          expect(controller.evaluation.holeReport?.holes.length).toBe(1);
          expect(controller.evaluation.holeReport?.holes[0]?.kind).toBe(
            "non_empty_error"
          );

          // Toggling strict mode off rejects invalid-lion
          controller.setHolePreview(false);
          expect(controller.holePreview).toBe(false);
          await expect(controller.runEvaluation("explicit")).rejects.toThrow();
        } finally {
          controller.dispose();
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "live REPL typed-hole membrane transitions satisfy opt-in safety spec under check-system and verify",
    { a: intBetween(1, 50), b: intBetween(1, 50) },
    ({ a, b }) =>
      Effect.promise(async () => {
        const incompleteProg: JsonExpr = [
          "let",
          [["x", a]],
          ["+", "x", ["hole", "rhs"]],
        ];
        const completeProg: JsonExpr = ["let", [["x", a]], ["+", "x", b]];
        const rStrictOff = shouldAllowPreviewRun("invalid-lion", false);
        const rPreview = await evaluateWithTypedHolePreview(incompleteProg);
        const rComplete = await evaluateWithTypedHolePreview(completeProg);

        expect(rStrictOff).toBe(false);
        expect(rPreview.holes.length).toBe(1);
        expect(rComplete.partialResult).toBe(a + b);
        expect(rComplete.holes.length).toBe(0);

        const s0 = `strict:holes=0:leaked=${rStrictOff ? 1 : 0}`;
        const s1 = `optin:holes=${rPreview.holes.length}:leaked=0`;
        const s2 = `optin:holes=${rComplete.holes.length}:leaked=0`;
        const checked = evalCore([
          "let",
          [
            [
              "res",
              [
                "check-system",
                {
                  kind: ["quote", "safety"],
                  prop: ["quote", [s0, s1, s2]],
                  sys: [
                    "quote",
                    {
                      init: [s0],
                      states: [s0, s1, s2],
                      step: {
                        [s0]: [s1],
                        [s1]: [s2],
                        [s2]: [s2],
                      },
                    },
                  ],
                },
              ],
            ],
            ["ver", ["verify", ["get", "res", ["quote", "certId"]]]],
          ],
          {
            status: ["get", "res", ["quote", "status"]],
            valid: ["get", "ver", ["quote", "ok"]],
          },
        ]) as { status: string; valid: boolean };
        expect(checked).toEqual({ status: "safe", valid: true });
      }),
    { arbitrary: { runs: 10 } }
  );
});
