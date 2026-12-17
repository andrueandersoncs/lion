import {
  createKernel,
  isDataVal,
  type JsonExpr,
  valToJson,
} from "@lionlang/core";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  buildMoldableResultUi,
  extractMoldableInspection,
  MOLDABLE_DEMO_PRESETS,
  MOLDABLE_VIEW_REGISTRY,
} from "../moldable-inspector";
import {
  classifyVerdictTone,
  computeViewMatchScore,
  matchesMoldableRule,
  selectPrimaryMoldableKind,
} from "../moldable-views-kernel";
import { analyzeSource } from "../parse";
import { buildEvaluationBodyUi } from "../repl-ui";
import { type EditorStateSnapshot, STARTER_SOURCE } from "../use-editor";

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

const makeEditorWithResult = (result: unknown): EditorStateSnapshot => {
  const projection = analyzeSource(STARTER_SOURCE, 1);
  return {
    evaluation: {
      derivations: [],
      error: null,
      rendered: JSON.stringify(result, null, 2),
      result,
      revision: 1,
      stale: false,
      status: "succeeded",
      target: null,
      transcript: [],
    },
    fileIdentity: {
      direct: false,
      lastModified: null,
      name: "moldable.lion.json",
    },
    graphProjection: projection,
    graphStale: false,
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

describe("moldable contextual inspector views", () => {
  it("verified inversion-of-control kernel obeys monotonicity, priority dominance, and tone mapping across sampled inputs", async () => {
    const samples = await Effect.runPromise(
      Arbitrary.sampleEffect(
        Arbitrary.all({
          aCount: intBetween(0, 5),
          b1: Arbitrary.schema(Schema.Boolean),
          b2: Arbitrary.schema(Schema.Boolean),
          b3: Arbitrary.schema(Schema.Boolean),
          b4: Arbitrary.schema(Schema.Boolean),
          b5: Arbitrary.schema(Schema.Boolean),
          b6: Arbitrary.schema(Schema.Boolean),
          b7: Arbitrary.schema(Schema.Boolean),
          p1: intBetween(0, 100),
          p2: intBetween(0, 100),
          rCount: intBetween(0, 5),
          rowCount: intBetween(0, 25),
          verdict: pick([
            "worth adopting",
            "Lion does this already",
            "worth adopting in part",
            "deferred",
            "rejected",
            "open",
            "other-custom",
          ] as const),
        }),
        { count: 60 }
      )
    );

    for (const s of samples) {
      const score = computeViewMatchScore(s.p1, s.rCount, s.aCount, s.rowCount);
      expect(score).toBeGreaterThanOrEqual(s.p1 * 100);
      if (s.p1 > s.p2 + 1) {
        const lower = computeViewMatchScore(s.p2, 5, 5, 25);
        expect(score).toBeGreaterThan(lower);
      }

      const kind = selectPrimaryMoldableKind(
        s.b1,
        s.b2,
        s.b3,
        s.b4,
        s.b5,
        s.b6,
        s.b7
      );
      if (s.b1) {
        expect(kind).toBe("custom_declared");
      } else if (s.b2) {
        expect(kind).toBe("caveat_audit");
      } else if (s.b3) {
        expect(kind).toBe("graph_edges");
      } else if (s.b4) {
        expect(kind).toBe("timeline");
      } else if (s.b5) {
        expect(kind).toBe("metric_bars");
      } else if (s.b6) {
        expect(kind).toBe("relational_table");
      } else if (s.b7) {
        expect(kind).toBe("key_value_card");
      } else {
        expect(kind).toBe("raw");
      }

      const tone = classifyVerdictTone(s.verdict);
      expect(["ok", "warn", "error", "accent", "muted"]).toContain(tone);
      expect(classifyVerdictTone(`  ${s.verdict.toUpperCase()}  `)).toBe(tone);

      expect(
        matchesMoldableRule(
          ["from", "to", "ms"],
          ["ms"],
          s.rowCount,
          ["from", "to"],
          [],
          1,
          false
        )
      ).toBe(s.rowCount >= 1);
    }
  });

  it("leaves plain scalars, primitive arrays, empty collections, and single-key records uninspected (null)", async () => {
    const scalars = await Effect.runPromise(
      Arbitrary.sampleEffect(
        Arbitrary.all({
          flag: Arbitrary.schema(Schema.Boolean),
          num: intBetween(-500, 500),
          text: pick(["hello", "42", "", "lion"]),
        }),
        { count: 25 }
      )
    );

    for (const { flag, num, text } of scalars) {
      expect(extractMoldableInspection(null)).toBeNull();
      expect(extractMoldableInspection(undefined)).toBeNull();
      expect(extractMoldableInspection(num)).toBeNull();
      expect(extractMoldableInspection(text)).toBeNull();
      expect(extractMoldableInspection(flag)).toBeNull();
      expect(extractMoldableInspection([])).toBeNull();
      expect(extractMoldableInspection([num, text, flag])).toBeNull();
      expect(extractMoldableInspection({})).toBeNull();
      expect(extractMoldableInspection({ only: num })).toBeNull();
    }
  });

  it("activates matching contextual views declaratively across sampled structured shapes and verifies every lowered @lionlang/ui tree", async () => {
    expect(MOLDABLE_VIEW_REGISTRY.length).toBeGreaterThanOrEqual(5);

    const cases = await Effect.runPromise(
      Arbitrary.sampleEffect(
        Arbitrary.all({
          kind: pick([
            "caveat_audit",
            "graph_edges",
            "timeline",
            "metric_bars",
            "relational_table",
            "key_value_card",
            "custom_diff",
            "custom_graph",
          ] as const),
          n: intBetween(1, 5),
        }),
        { count: 32 }
      )
    );

    for (const { kind, n } of cases) {
      let value: unknown;
      if (kind === "caveat_audit") {
        value = Array.from({ length: n }, (_, i) => ({
          candidate: `cand-${i + 1}`,
          caveat: `gate-${i + 1}`,
          core_loc: 0,
          verdict: i % 2 === 0 ? "worth adopting" : "deferred",
        }));
      } else if (kind === "graph_edges") {
        value = Array.from({ length: n }, (_, i) => ({
          from: `node-${i}`,
          label: `edge-${i}`,
          to: `node-${i + 1}`,
        }));
      } else if (kind === "timeline") {
        value = Array.from({ length: n }, (_, i) => ({
          date: `2026-12-0${i + 1}`,
          detail: `Milestone ${i + 1}`,
          status: "done",
          title: `Step ${i + 1}`,
        }));
      } else if (kind === "metric_bars") {
        value = Array.from({ length: n }, (_, i) => ({
          ms: (i + 1) * 7,
          status: i === 0 ? "ok" : "warn",
          workload: `bench-${i + 1}`,
        }));
      } else if (kind === "relational_table") {
        value = Array.from({ length: n }, (_, i) => ({
          alpha: `a-${i + 1}`,
          beta: `b-${i + 1}`,
        }));
      } else if (kind === "key_value_card") {
        value = { branch: "main", coreLoc: 0, rows: n };
      } else if (kind === "custom_diff") {
        value = {
          $moldable: { kind: "diff", title: "Live Spec Diff" },
          added: Array.from({ length: n }, (_, i) => `added-${i + 1}`),
          removed: ["legacy-rule"],
        };
      } else {
        value = {
          $moldable: { kind: "graph", title: "Declared Custom Graph" },
          rows: Array.from({ length: n }, (_, i) => ({
            from: `src-${i}`,
            label: "flows",
            to: `dst-${i + 1}`,
          })),
        };
      }

      const inspection = extractMoldableInspection(value);
      expect(inspection).not.toBeNull();
      if (!inspection) {
        continue;
      }

      if (kind === "custom_diff" || kind === "custom_graph") {
        expect(inspection.primaryKind).toBe("custom_declared");
      } else {
        expect(inspection.primaryKind).toBe(kind);
      }

      const raw = JSON.stringify(value, null, 2);
      const editor = makeEditorWithResult(value);
      for (const matched of inspection.matchedViews) {
        const directTree = buildMoldableResultUi(inspection, raw, matched.id);
        const directReport = await verifyUiTree(directTree, {
          viewId: `moldable-${kind}-${matched.id}`,
        });
        expect(directReport.violations).toEqual([]);
        expect(directReport.hardPassed).toBe(true);

        const bodyTree = buildEvaluationBodyUi(editor, 0, matched.id);
        const bodyReport = await verifyUiTree(bodyTree, {
          viewId: `eval-body-${kind}-${matched.id}`,
        });
        expect(bodyReport.violations).toEqual([]);
        expect(bodyReport.hardPassed).toBe(true);
      }
    }
  });

  it("evaluates all built-in MOLDABLE_DEMO_PRESETS via Lion core and activates their expected primary and secondary contextual lenses", async () => {
    const expectedPrimary: Readonly<Record<string, string>> = {
      "moldable-caveat-audit": "caveat_audit",
      "moldable-dependency-graph": "graph_edges",
      "moldable-metric-bars": "metric_bars",
      "moldable-timeline": "timeline",
    };

    for (const preset of MOLDABLE_DEMO_PRESETS) {
      const evaluated = evalCore(JSON.parse(preset.source) as JsonExpr);
      const inspection = extractMoldableInspection(evaluated);
      expect(inspection).not.toBeNull();
      expect(inspection?.primaryKind).toBe(expectedPrimary[preset.id]);
      expect((inspection?.matchedViews.length ?? 0) >= 2).toBe(true);

      const tree = buildMoldableResultUi(
        inspection as NonNullable<typeof inspection>,
        JSON.stringify(evaluated, null, 2)
      );
      const report = await verifyUiTree(tree, {
        viewId: `preset-${preset.id}`,
      });
      expect(report.violations).toEqual([]);
      expect(report.hardPassed).toBe(true);
    }
  });
});
