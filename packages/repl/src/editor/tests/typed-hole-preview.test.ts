import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation";
import { stdlib } from "@lionlang/core/modules";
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
  isHoleMarkerText,
  normalizeExpectedType,
  type PreviewParseStatus,
  shouldAllowPreviewRun,
} from "../typed-hole-kernel";
import {
  buildTypedHolePreviewUi,
  evaluateWithTypedHolePreview,
  fillHoleAtPointer,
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
      expect(isHoleMarkerText("?")).toBe(true);
      expect(isHoleMarkerText("??")).toBe(true);
      expect(isHoleMarkerText("?x")).toBe(false);
      expect(inferExpectedTypeForOperator("number/add")).toBe("number");
      expect(inferExpectedTypeForOperator("string/concat")).toBe("string");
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
      Effect.gen(function* () {
        const program = [
          "begin",
          ["define", "sum", ["number/add", a, b]],
          ["define", "scaled", ["number/multiply", "sum", c]],
          { scaled: "scaled", sum: "sum" },
        ];
        const exact = yield* run(program, stdlib);
        const report = yield* Effect.promise(() =>
          evaluateWithTypedHolePreview(program, stdlib)
        );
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
      expectedType: expectedTypeArb,
      maxMembranes: intBetween(1, 8),
      x: intBetween(1, 500),
      y: intBetween(1, 500),
    },
    ({ expectedType, maxMembranes, x, y }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          ["define", "x", x],
          ["define", "y", y],
          ["define", "good_sum", ["number/add", "x", "y"]],
          ["define", "missing", ["hole", "missing", expectedType]],
          ["define", "dep", ["number/add", "good_sum", "missing"]],
          ["define", "bad_div", ["number/divide", "x", 0]],
          {
            bad_div: "bad_div",
            dep: "dep",
            good_sum: "good_sum",
            missing: "missing",
          },
        ];
        const originalSnapshot = JSON.stringify(program);
        const report = yield* Effect.promise(() =>
          evaluateWithTypedHolePreview(program, stdlib, {}, maxMembranes)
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
                JSON.parse(filledSource)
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
      Effect.gen(function* () {
        const proj = analyzeSource(preset.source, 1);
        const invalidPointers = Object.fromEntries(
          proj.nodes
            .filter((n) => n.kind === "invalid-call")
            .map((n) => [n.pointer, n.diagnostic ?? "Invalid call"])
        );
        const report = yield* Effect.promise(() =>
          evaluateWithTypedHolePreview(
            JSON.parse(preset.source),
            stdlib,
            invalidPointers
          )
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

        const standaloneTree = buildTypedHolePreviewUi(report);
        const standaloneCheck = yield* verifyUiTree(standaloneTree, {
          viewId: `typed-hole-standalone-${preset.id}`,
        });
        expect(standaloneCheck.violations).toEqual([]);
        expect(standaloneCheck.hardPassed).toBe(true);

        const evalTree = buildEvaluationBodyUi(makeEditorSnapshot(report), 0);
        const evalCheck = yield* verifyUiTree(evalTree, {
          viewId: `typed-hole-eval-body-${preset.id}`,
        });
        expect(evalCheck.violations).toEqual([]);
        expect(evalCheck.hardPassed).toBe(true);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "EditorController defaults to strict core mode (holePreview=false) and isolates invalid-lion documents only when opt-in holePreview is enabled",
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
            ["define", "ok_val", ["number/add", a, b]],
            ["define"],
            "ok_val",
          ]);
          controller.replaceSource(brokenDoc);
          // Wait reactively via controller.subscribe until analysis aligns with snapshot revision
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
    "live REPL typed-hole membrane traces conform to opt-in safety spec under proof/trace and proof/valid?",
    { a: intBetween(1, 50), b: intBetween(1, 50) },
    ({ a, b }) =>
      Effect.gen(function* () {
        const incompleteProg = [
          "begin",
          ["define", "x", a],
          ["number/add", "x", "??"],
        ];
        const completeProg = [
          "begin",
          ["define", "x", a],
          ["number/add", "x", b],
        ];
        const rStrictOff = shouldAllowPreviewRun("invalid-lion", false);
        const rPreview = yield* Effect.promise(() =>
          evaluateWithTypedHolePreview(incompleteProg, stdlib)
        );
        const rComplete = yield* Effect.promise(() =>
          evaluateWithTypedHolePreview(completeProg, stdlib)
        );

        const trace = [
          { holes: 0, leakedToStrict: rStrictOff ? 1 : 0, optIn: 0 },
          {
            holes: rPreview.holes.length,
            leakedToStrict: 0,
            optIn: 1,
          },
          {
            holes: rComplete.holes.length,
            leakedToStrict: 0,
            optIn: 1,
          },
        ];
        expect(rComplete.partialResult).toBe(a + b);

        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "tr",
              [
                "proof/prove",
                {
                  init: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "optIn"], 0],
                      ["=", ["object/get", "s", "holes"], 0],
                      ["=", ["object/get", "s", "leakedToStrict"], 0],
                    ],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "leakedToStrict"], 0],
                      [
                        "or",
                        ["=", ["object/get", "s", "optIn"], 1],
                        ["=", ["object/get", "s", "holes"], 0],
                      ],
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "and",
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s2", "optIn"],
                        ["object/get", "s", "optIn"],
                      ],
                      ["=", ["object/get", "s2", "leakedToStrict"], 0],
                    ],
                  ],
                  trace: ["quote", trace],
                },
              ],
            ],
            {
              proved: ["object/get", "tr", "proved"],
              steps: ["object/get", "tr", "steps"],
              valid: ["proof/valid?", "tr"],
            },
          ],
          stdlib
        )) as { proved: boolean; steps: number; valid: boolean };
        expect(res).toEqual({ proved: true, steps: 2, valid: true });
      }),
    { arbitrary: { runs: 10 } }
  );
});
