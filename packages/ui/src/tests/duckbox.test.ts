import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import {
  buildDuckBoxTableUiNode,
  buildMonotonicProgressUiNode,
  buildQueryStatsTreeUiNode,
  buildSummarizeUiNode,
  createMonotonicProgressTracker,
  formatLargeNumberHuman,
  normalizeToDuckBoxTable,
  renderDuckBoxTable,
  renderMonotonicProgressBar,
} from "../duckbox.ts";
import {
  advanceMonotonicProgress,
  classifyLargeNumberScale,
  classifyTimingHeat,
  computeElisionPlan,
  resolveColorEnabled,
  resolveOutputFormat,
  shouldFoldProfilerNode,
  shouldRenderLargeNumberFooter,
} from "../duckbox-kernel.ts";
import { renderUiToHtml } from "../ssr.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("@lionlang/ui DuckBox Kernel, Table Renderer, Monotonic Progress, and UI Builders", () => {
  describe("Verified DuckBox Kernel Properties", () => {
    it.prop(
      "resolveOutputFormat unconditionally enforces json on non-TTY pipes unless explicit format is supplied, and resolveColorEnabled forbids ANSI on pipes or NO_COLOR",
      {
        colorOptIn: Arbitrary.schema(Schema.Boolean),
        isTty: Arbitrary.schema(Schema.Boolean),
        noColor: Arbitrary.schema(Schema.Boolean),
        ttyOptIn: Arbitrary.schema(Schema.Boolean),
      },
      ({ colorOptIn, isTty, noColor, ttyOptIn }) => {
        if (isTty) {
          expect(resolveOutputFormat("", true, ttyOptIn)).toBe(
            ttyOptIn ? "box" : "json"
          );
          expect(resolveColorEnabled(true, noColor, colorOptIn)).toBe(
            !noColor && colorOptIn
          );
        } else {
          expect(resolveOutputFormat("", false, ttyOptIn)).toBe("json");
          expect(resolveColorEnabled(false, noColor, colorOptIn)).toBe(false);
        }
        expect(resolveOutputFormat("box", isTty, ttyOptIn)).toBe("box");
        expect(resolveOutputFormat("markdown", isTty, ttyOptIn)).toBe(
          "markdown"
        );
        expect(resolveOutputFormat("csv", isTty, ttyOptIn)).toBe("csv");
        expect(resolveOutputFormat("json", isTty, ttyOptIn)).toBe("json");
      },
      { arbitrary: { runs: 40 } }
    );

    it.prop(
      "computeElisionPlan conserves head + tail + hidden === total and bounds visible items by maxVisible",
      {
        maxVisible: intBetween(1, 30),
        total: intBetween(0, 120),
      },
      ({ maxVisible, total }) => {
        const plan = computeElisionPlan(total, maxVisible);
        expect(plan.head + plan.tail + plan.hidden).toBe(total);
        expect(plan.head + plan.tail).toBeLessThanOrEqual(maxVisible);
        expect(plan.hidden).toBeGreaterThanOrEqual(0);
        expect(plan.elided).toBe(total > maxVisible);
        if (plan.elided) {
          expect(plan.head + plan.tail).toBe(maxVisible);
          expect(plan.head).toBeGreaterThanOrEqual(plan.tail);
        }
      },
      { arbitrary: { runs: 60 } }
    );

    it.prop(
      "advanceMonotonicProgress stays strictly in [0, 100] and never regresses across arbitrary sequences",
      {
        steps: Arbitrary.schema(
          Schema.Array(
            Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 150 }))
          ).check(Schema.isMinLength(2), Schema.isMaxLength(15))
        ),
      },
      ({ steps }) => {
        let pct = 0;
        for (const raw of steps) {
          const next = advanceMonotonicProgress(pct, raw);
          expect(next).toBeGreaterThanOrEqual(pct);
          expect(next).toBeGreaterThanOrEqual(0);
          expect(next).toBeLessThanOrEqual(100);
          pct = next;
        }
      },
      { arbitrary: { runs: 50 } }
    );

    it.prop(
      "classifyTimingHeat is monotonic with sharePct and shouldFoldProfilerNode never folds root or hot clauses within maxDepth",
      {
        a: intBetween(0, 100),
        b: intBetween(0, 100),
      },
      ({ a, b }) => {
        const rank = { low: 0, moderate: 1, high: 2, critical: 3 } as const;
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        expect(rank[classifyTimingHeat(lo)]).toBeLessThanOrEqual(
          rank[classifyTimingHeat(hi)]
        );
        expect(shouldFoldProfilerNode(0, 5, lo, 5)).toBe(false);
        expect(shouldFoldProfilerNode(2, 5, 50, 5)).toBe(false);
        expect(shouldFoldProfilerNode(2, 5, 25, 5)).toBe(false);
        expect(shouldFoldProfilerNode(6, 5, 90, 5)).toBe(true);
      },
      { arbitrary: { runs: 40 } }
    );
  });

  describe("DuckBox Table Rendering, Large-Number Footers, and UI Node SSR", () => {
    it.prop(
      "renders box, markdown, csv, and json consistently with middle-elision conservation and zero ANSI when color=false",
      {
        maxRows: intBetween(2, 8),
        rowCount: intBetween(1, 25),
      },
      ({ maxRows, rowCount }) => {
        const records = Array.from({ length: rowCount }, (_, i) => ({
          id: i + 1,
          label: `row-${i + 1}`,
          total: (i + 1) * 1000,
        }));
        const table = normalizeToDuckBoxTable(records);
        expect(table).toBeDefined();
        if (!table) {
          return;
        }

        const boxRes = renderDuckBoxTable(table, {
          color: false,
          format: "box",
          maxRows,
        });
        expect(boxRes.shownRows + boxRes.hiddenRows).toBe(rowCount);
        expect(boxRes.rendered).not.toContain("\u001b[");
        expect(boxRes.rendered).toContain("┌");
        expect(boxRes.rendered).toContain("integer");
        if (rowCount > maxRows) {
          expect(boxRes.rendered).toContain("·");
          expect(boxRes.rendered).toContain(
            `${rowCount} rows (${maxRows} shown)`
          );
        }

        const mdRes = renderDuckBoxTable(table, {
          format: "markdown",
          maxRows,
        });
        expect(mdRes.rendered).toContain("| id | label | total |");
        if (rowCount > maxRows) {
          expect(mdRes.rendered).toContain("| ... |");
        }

        const csvRes = renderDuckBoxTable(table, { format: "csv" });
        expect(csvRes.rendered.split("\n")).toHaveLength(rowCount + 1);

        const jsonRes = renderDuckBoxTable(table, { format: "json" });
        const parsed = JSON.parse(jsonRes.rendered) as unknown[];
        expect(parsed).toHaveLength(rowCount);
      },
      { arbitrary: { runs: 30 } }
    );

    it.prop(
      "LargeNumberRendering::FOOTER renders human-readable large-number footer strictly on single-row large results",
      {
        magnitude: intBetween(1000, 9_500_000),
      },
      ({ magnitude }) => {
        expect(classifyLargeNumberScale(magnitude)).not.toBe("none");
        const human = formatLargeNumberHuman(magnitude);
        expect(human.length).toBeGreaterThan(0);
        expect(shouldRenderLargeNumberFooter("footer", 1, true)).toBe(true);
        expect(shouldRenderLargeNumberFooter("footer", 2, true)).toBe(false);

        const single = normalizeToDuckBoxTable([{ revenue: magnitude }]);
        expect(single).toBeDefined();
        if (!single) {
          return;
        }
        const rendered = renderDuckBoxTable(single, {
          color: false,
          format: "box",
          largeNumberMode: "footer",
        });
        expect(rendered.hasLargeNumberFooter).toBe(true);
        expect(rendered.rendered).toContain(`(${human})`);
      },
      { arbitrary: { runs: 25 } }
    );

    it("builds declarative @lionlang/ui nodes for DuckBox, Summarize, Profiler Tree, and Monotonic Progress that SSR cleanly", () => {
      const table = normalizeToDuckBoxTable([
        { id: 1, score: 10 },
        { id: 2, score: 20 },
      ]);
      expect(table).toBeDefined();
      if (!table) {
        return;
      }
      const tableUi = buildDuckBoxTableUiNode(table, { maxRows: 10 });
      const sumUi = buildSummarizeUiNode([
        {
          avg: 15,
          column_name: "score",
          column_type: "integer",
          count: 2,
          distinct: 2,
          max: 20,
          min: 10,
          null_count: 0,
          null_percentage: "0.00%",
          q25: 12.5,
          q50: 15,
          q75: 17.5,
          std: 5,
        },
      ]);
      const profUi = buildQueryStatsTreeUiNode({
        clauseCount: 2,
        foldedCount: 1,
        nodes: [
          {
            bindsIn: [],
            bindsOut: ["?a"],
            clause: "(edge ?a ?b)",
            depth: 1,
            expansion: 10,
            folded: false,
            heat: "critical",
            id: "clause-0",
            ms: 9.5,
            operatorKind: "scan",
            rowsIn: 1,
            rowsOut: 10,
            sharePct: 95,
          },
          {
            bindsIn: ["?a"],
            bindsOut: ["?a"],
            clause: "(tiny ?a)",
            depth: 2,
            expansion: 1,
            folded: true,
            heat: "low",
            id: "clause-1",
            ms: 0.5,
            operatorKind: "join",
            rowsIn: 10,
            rowsOut: 10,
            sharePct: 5,
          },
        ],
        resultCount: 10,
        totalMs: 10,
        warnings: [],
      });

      const tracker = createMonotonicProgressTracker(4, "loading");
      const s1 = tracker.advance(3);
      const s2 = tracker.advance(1); // regression attempt must stay monotonic
      expect(s2.pct).toBe(s1.pct);
      const s3 = tracker.finish("done");
      expect(s3.pct).toBe(100);
      expect(s3.done).toBe(true);
      expect(renderMonotonicProgressBar(s3, { ascii: true })).toContain("100%");

      const progUi = buildMonotonicProgressUiNode(s3);

      expect(renderUiToHtml(tableUi)).toContain("lion-ui-table");
      expect(renderUiToHtml(sumUi)).toContain("lion-summarize-table");
      expect(renderUiToHtml(profUi)).toContain("lion-profiler-tree");
      expect(renderUiToHtml(progUi)).toContain("lion-ui-progress");
    });
  });
});
