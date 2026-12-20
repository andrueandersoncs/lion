import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { createKernel } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  formatCliOutput,
  parseCliFormat,
  parseLargeNumberMode,
} from "../duckbox.ts";
import {
  createMonotonicProgressTracker,
  type QueryStatsReport,
  renderMonotonicProgressBar,
  renderQueryStatsTree,
} from "../profiler-tree.ts";
import { profileQueryExpression } from "../query-profile.ts";

const BIN = join(import.meta.dirname, "..", "bin.ts");

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("DuckBox TTY Table Renderer and Visual Query-Stats Tree", () => {
  describe("Caveat Gate (dk-c-cli-tty-pipe-script-breakage) & Multi-Format DuckBox Output", () => {
    it.prop(
      "preserves unconditional raw JSON when stdout is non-TTY/piped even with ttyOptIn=true, and renders box/markdown/csv strictly on explicit --format",
      {
        count: intBetween(1, 18),
        maxRows: intBetween(2, 6),
        ttyOptIn: Arbitrary.schema(Schema.Boolean),
      },
      ({ count, maxRows, ttyOptIn }) => {
        const rows = Array.from({ length: count }, (_, i) => ({
          amount: (i + 1) * 1500,
          id: i + 1,
          name: `item_${i + 1}`,
        }));

        const pipedOut = formatCliOutput(rows, {
          isTty: false,
          maxRows,
          ttyOptIn,
        });
        const parsedPiped = JSON.parse(pipedOut) as unknown[];
        expect(parsedPiped).toHaveLength(count);
        expect(pipedOut).not.toContain("┌");
        expect(pipedOut).not.toContain("\u001b[");

        const boxOut = formatCliOutput(rows, {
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

        const mdOut = formatCliOutput(rows, {
          explicitFormat: "markdown",
          isTty: false,
          maxRows,
        });
        expect(mdOut).toContain("| amount | id | name |");

        const csvOut = formatCliOutput(rows, {
          explicitFormat: "csv",
          isTty: false,
        });
        expect(csvOut.split("\n")).toHaveLength(count + 1);
      },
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
              clause: '["edge","?x","?y"]',
              expansion: 100,
              ms: hotMs,
              rowsIn: 1,
              rowsOut: 100,
            },
            ...Array.from({ length: coldCount }, (_, i) => ({
              bindsIn: ["?x"],
              bindsOut: ["?x", `?v${i}`],
              clause: `["meta_${i}","?x","?v${i}"]`,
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

    it("renders live query profile output with `--profile-tree` and monotonic `--progress` via CLI binary", () => {
      const prog = JSON.stringify([
        "begin",
        ["rel", "edge", ["quote", ["str", "str"]]],
        ["fact", "edge", ["quote", "a"], ["quote", "b"]],
        ["fact", "edge", ["quote", "b"], ["quote", "c"]],
        ["fact", "edge", ["quote", "c"], ["quote", "d"]],
        ["query", ["edge", "?x", "?y"], ["edge", "?y", "?z"]],
      ]);

      const raw = spawnSync("bun", [BIN, "-e", prog], { encoding: "utf8" });
      expect(raw.status).toBe(0);
      expect(JSON.parse(raw.stdout) as unknown[]).toHaveLength(2);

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

    it.prop(
      "profileQueryExpression blocks negated goals congruent to undecided hiKeys atoms",
      { n: intBetween(1, 20) },
      ({ n }) => {
        const k = createKernel();
        expect(
          k.eval([
            "begin",
            ["fact", "seed", n],
            ["rule", "u", ["u", 1], ["not", ["u", 1]]],
            ["rule", "mk1", ["exists", ["?s1"], ["r1", "?s1"]], ["seed", n]],
            ["rule", "e1", ["=", "?s1", n], ["u", 1], ["r1", "?s1"]],
            [
              "rule",
              "mkPf",
              ["pf", "?c"],
              ["u", 1],
              ["r1", "?s1"],
              ["when", ["=", ["typeof", "?s1"], ["quote", "unknown"]]],
              ["bind", "?c", ["list", "?s1", ["quote", { $unknown: 77 }]]],
            ],
          ]).tag
        ).toBe("ok");
        const report = profileQueryExpression(
          k.state.db,
          [
            "query",
            ["seed", n],
            ["not", ["pf", ["quote", [n, { $unknown: 77 }]]]],
          ],
          k.env,
          k.state
        );
        expect(report).toBeDefined();
        expect(report?.stats.resultCount).toBe(0);
        const control = profileQueryExpression(
          k.state.db,
          [
            "query",
            ["seed", n],
            ["not", ["pf", ["quote", [n + 1, { $unknown: 77 }]]]],
          ],
          k.env,
          k.state
        );
        expect(control?.stats.resultCount).toBe(1);
        // Minor Risk 1 parity: `?_` wildcards stay distinct and inconsistent DB returns 0 rows!
        const kw = createKernel();
        expect(kw.eval(["fact", "pair", n, n + 1]).tag).toBe("ok");
        const wildRep = profileQueryExpression(
          kw.state.db,
          ["query", ["pair", "?_", "?_"]],
          kw.env,
          kw.state
        );
        expect(wildRep?.stats.resultCount).toBe(1);
        const kBad = createKernel();
        expect(
          kBad.eval([
            "begin",
            ["fact", "p", n],
            ["rule", "boom", ["=", n, n + 1], ["p", n]],
          ]).tag
        ).toBe("ok");
        const badRep = profileQueryExpression(
          kBad.state.db,
          ["query", ["p", "?x"]],
          kBad.env,
          kBad.state
        );
        expect(badRep?.stats.resultCount).toBe(0);
        // Round-26 Blocker 4: ?__w0 collision avoidance, ?_ rejection in not, and EGD wildcard dedup!
        const kCol = createKernel();
        expect(
          kCol.eval(["begin", ["fact", "p", n, n + 1], ["fact", "p", n, n]]).tag
        ).toBe("ok");
        const colRep = profileQueryExpression(
          kCol.state.db,
          ["query", ["p", "?__w0", "?_"]],
          kCol.env,
          kCol.state
        );
        expect(colRep?.rows).toEqual([{ "?__w0": n }, { "?__w0": n }]);
        expect(colRep?.stats.clauses[0]?.bindsOut).toEqual(["?__w0"]);
        expect(
          profileQueryExpression(
            kCol.state.db,
            ["query", ["p", n, n], ["not", ["p", n, "?_"]]],
            kCol.env,
            kCol.state
          )
        ).toBeUndefined();
        const kDedup = createKernel();
        expect(
          kDedup.eval([
            "begin",
            ["fact", "a", n],
            ["fact", "tag", n + 100],
            ["rule", "mk", ["exists", ["?s"], ["u", "?s"]], ["a", n]],
            ["rule", "eq", ["=", "?s", n], ["u", "?s"]],
          ]).tag
        ).toBe("ok");
        const dedupRep = profileQueryExpression(
          kDedup.state.db,
          ["query", ["tag", "?x"], ["u", "?_"]],
          kDedup.env,
          kDedup.state
        );
        expect(dedupRep?.rows).toEqual([{ "?x": n + 100 }]);
        expect(dedupRep?.stats.resultCount).toBe(1);
        // Round-27 Minor Risk 2: unschedulable unbound `not` goal returns undefined rather than silent 0 rows!
        expect(
          profileQueryExpression(
            kDedup.state.db,
            ["query", ["not", ["tag", "?unbound"]]],
            kDedup.env,
            kDedup.state
          )
        ).toBeUndefined();
      },
      { arbitrary: { runs: 10 } }
    );
  });
});
