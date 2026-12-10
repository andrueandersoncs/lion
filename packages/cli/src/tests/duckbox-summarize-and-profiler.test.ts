import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import type { QueryStatsReport } from "@lionlang/core/logic/datomic";
import { Arbitrary, Effect, Schema } from "effect";
import {
  formatCliOutput,
  parseCliFormat,
  parseLargeNumberMode,
} from "../duckbox.ts";
import {
  createMonotonicProgressTracker,
  isQueryStatsEnvelope,
  renderMonotonicProgressBar,
  renderQueryStatsTree,
} from "../profiler-tree.ts";

const BIN = join(import.meta.dirname, "..", "bin.ts");

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("DuckBox TTY Table Renderer and Visual Query-Stats Tree", () => {
  describe("Caveat Gate (dk-c-cli-tty-pipe-script-breakage) & Multi-Format DuckBox Output", () => {
    it.effect.prop(
      "preserves unconditional raw JSON when stdout is non-TTY/piped even with ttyOptIn=true, and renders box/markdown/csv strictly on explicit --format",
      {
        count: intBetween(1, 18),
        maxRows: intBetween(2, 6),
        ttyOptIn: Arbitrary.schema(Schema.Boolean),
      },
      ({ count, maxRows, ttyOptIn }) =>
        Effect.gen(function* () {
          const rows = Array.from({ length: count }, (_, i) => ({
            amount: (i + 1) * 1500,
            id: i + 1,
            name: `item_${i + 1}`,
          }));

          const pipedOut = yield* formatCliOutput(rows, {
            isTty: false,
            maxRows,
            ttyOptIn,
          });
          const parsedPiped = JSON.parse(pipedOut) as unknown[];
          expect(parsedPiped).toHaveLength(count);
          expect(pipedOut).not.toContain("┌");
          expect(pipedOut).not.toContain("\u001b[");

          const boxOut = yield* formatCliOutput(rows, {
            explicitFormat: "box",
            isTty: false,
            maxRows,
          });
          expect(boxOut).toContain("┌");
          expect(boxOut).toContain("integer");
          expect(boxOut).not.toContain("\u001b[");
          if (count > maxRows) {
            expect(boxOut).toContain("·");
            expect(boxOut).toContain(`${count} rows (${maxRows} shown)`);
          }

          const mdOut = yield* formatCliOutput(rows, {
            explicitFormat: "markdown",
            isTty: false,
            maxRows,
          });
          expect(mdOut).toContain("| amount | id | name |");

          const csvOut = yield* formatCliOutput(rows, {
            explicitFormat: "csv",
            isTty: false,
          });
          expect(csvOut.split("\n")).toHaveLength(count + 1);
        }),
      { arbitrary: { runs: 25 } }
    );

    it("rejects unknown --format and --large-numbers values cleanly", () => {
      expect(parseCliFormat("box")).toBe("box");
      expect(parseCliFormat("duckbox")).toBe("box");
      expect(parseCliFormat("markdown")).toBe("markdown");
      expect(parseCliFormat("csv")).toBe("csv");
      expect(parseCliFormat("json")).toBe("json");
      expect(() => parseCliFormat("xml")).toThrow("Unsupported --format");
      expect(parseLargeNumberMode("footer")).toBe("footer");
      expect(() => parseLargeNumberMode("huge")).toThrow(
        "Unsupported --large-numbers"
      );
    });
  });

  describe("DuckBox CLI --format output and non-TTY pipe safety", () => {
    it("executes `lion --format box|markdown|csv` end-to-end via CLI binary while keeping piped stdout JSON by default", () => {
      // Single-row large-number footer via `lion -e ... --format box`
      const bigNum = spawnSync(
        "bun",
        [
          BIN,
          "-e",
          JSON.stringify({ total_bytes: 2_500_000 }),
          "--format",
          "box",
        ],
        { encoding: "utf8" }
      );
      expect(bigNum.status).toBe(0);
      expect(bigNum.stdout).toContain("(2.50 million)");

      // Piped `lion -e ... --tty-box` MUST STILL emit pure JSON (non-TTY pipe safety gate)
      const pipedWithTtyOptIn = spawnSync(
        "bun",
        [
          BIN,
          "-e",
          JSON.stringify(["quote", [{ a: 1 }, { a: 2 }]]),
          "--tty-box",
        ],
        { encoding: "utf8" }
      );
      expect(pipedWithTtyOptIn.status).toBe(0);
      expect(JSON.parse(pipedWithTtyOptIn.stdout)).toEqual([
        { a: 1 },
        { a: 2 },
      ]);
    });
  });

  describe("Framed Unicode Query-Stats Tree Profiler & Monotonic Progress Bar", () => {
    it.prop(
      "renders framed Unicode query-stats trees with accurate heat counts, folding, and zero ANSI on non-TTY pipes",
      {
        coldCount: intBetween(1, 5),
        hotMs: intBetween(50, 200),
      },
      ({ coldCount, hotMs }) => {
        const report: QueryStatsReport = {
          clauses: [
            {
              bindsIn: [],
              bindsOut: ["?x", "?y"],
              clause: "(edge ?x ?y)",
              expansion: 100,
              ms: hotMs,
              rowsIn: 1,
              rowsOut: 100,
            },
            ...Array.from({ length: coldCount }, (_, i) => ({
              bindsIn: ["?x"],
              bindsOut: ["?x", `?v${i}`],
              clause: `(meta_${i} ?x ?v${i})`,
              expansion: 1,
              ms: 0.1,
              rowsIn: 100,
              rowsOut: 100,
            })),
          ],
          resultCount: 100,
          topExpansions: [],
          totalMs: hotMs + coldCount * 0.1,
          warnings: [],
        };

        const foldedTree = renderQueryStatsTree(report, {
          isTty: false,
          minSharePct: 5,
        });
        expect(foldedTree.folded).toBe(true);
        expect(foldedTree.hiddenCount).toBe(coldCount);
        expect(foldedTree.heatCounts.critical).toBe(1);
        expect(foldedTree.rendered).toContain("┌");
        expect(foldedTree.rendered).toContain("QUERY PLAN PROFILE");
        expect(foldedTree.rendered).toContain("FOLDED");
        expect(foldedTree.rendered).not.toContain("\u001b[");

        const expandedTree = renderQueryStatsTree(report, {
          isTty: false,
          noFold: true,
        });
        expect(expandedTree.folded).toBe(false);
        expect(expandedTree.hiddenCount).toBe(0);
        expect(expandedTree.rendered).not.toContain("FOLDED");
      },
      { arbitrary: { runs: 25 } }
    );

    it("renders live `query(..., { stats: true })` output with `--profile-tree` and monotonic `--progress` via CLI binary", () => {
      const prog = JSON.stringify([
        "begin",
        ["relation", "edge", ["from", "to"]],
        ["fact", ["edge", "a", "b"], ["edge", "b", "c"], ["edge", "c", "d"]],
        [
          "query",
          ["and", ["edge", "?x", "?y"], ["edge", "?y", "?z"]],
          { stats: true },
        ],
      ]);

      const raw = spawnSync("bun", [BIN, "-e", prog], { encoding: "utf8" });
      expect(raw.status).toBe(0);
      const env = JSON.parse(raw.stdout) as unknown;
      expect(isQueryStatsEnvelope(env)).toBe(true);

      const profiled = spawnSync(
        "bun",
        [BIN, "-e", prog, "--profile-tree", "--no-fold", "--progress"],
        { encoding: "utf8" }
      );
      expect(profiled.status).toBe(0);
      expect(profiled.stdout).toContain("QUERY PLAN PROFILE");
      expect(profiled.stdout).toContain("┌");
      expect(profiled.stdout).toContain("Result Rows: 2");
      expect(profiled.stderr).toContain("100%");

      const tracker = createMonotonicProgressTracker(5, "query");
      const a = tracker.advance(4);
      const b = tracker.advance(2);
      expect(b.pct).toBe(a.pct);
      expect(renderMonotonicProgressBar(b)).toContain("80%");
    });
  });
});
