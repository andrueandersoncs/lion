import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import type { QueryStatsReport } from "@lionlang/core/logic/datomic";
import { safeStdlib, stdlib } from "@lionlang/core/modules";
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
import {
  sortedQuantile,
  summarizeDatabase,
  summarizeRows,
  summarizeTextFile,
} from "../summarize.ts";

const BIN = join(import.meta.dirname, "..", "bin.ts");

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("DuckBox TTY Table Renderer, lion summarize Profiler, and Visual Query-Stats Tree", () => {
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

  describe("One-Command lion summarize Column Profiler", () => {
    it.prop(
      "computes exact min <= q25 <= q50 <= q75 <= max, exact distinct <= nonNull, and exact null_percentage conservation",
      {
        nulls: intBetween(0, 5),
        values: Arbitrary.schema(
          Schema.Array(
            Schema.Int.check(Schema.isBetween({ minimum: -500, maximum: 500 }))
          ).check(Schema.isMinLength(1), Schema.isMaxLength(20))
        ),
      },
      ({ nulls, values }) => {
        const rows: (readonly unknown[])[] = [
          ...values.map((v, i) => [v, i % 2 === 0 ? "a" : "b"]),
          ...Array.from({ length: nulls }, () => [null, null]),
        ];
        const profiles = summarizeRows(["score", "tag"], rows);
        expect(profiles).toHaveLength(2);
        const [score, tag] = profiles;
        if (!(score && tag)) {
          throw new Error("Expected two column profiles");
        }
        const { q25, q50, q75 } = score;
        if (q25 === null || q50 === null || q75 === null) {
          throw new Error("Expected numeric quantiles");
        }

        expect(score.count).toBe(values.length + nulls);
        expect(score.null_count).toBe(nulls);
        expect(score.distinct).toBe(new Set(values).size);
        expect(Number(score.min)).toBeLessThanOrEqual(q25);
        expect(q25).toBeLessThanOrEqual(q50);
        expect(q50).toBeLessThanOrEqual(q75);
        expect(q75).toBeLessThanOrEqual(Number(score.max));
        expect(score.avg).not.toBeNull();
        expect(score.std).not.toBeNull();

        const expectedNullPct = `${((nulls * 100) / (values.length + nulls)).toFixed(2)}%`;
        expect(score.null_percentage).toBe(expectedNullPct);
        expect(tag.avg).toBeNull();
        expect(tag.q50).toBeNull();
      },
      { arbitrary: { runs: 40 } }
    );

    it.effect(
      "summarizes saved Lion databases (base facts & --derived) and CSV/JSON files via CLI",
      () =>
        Effect.gen(function* () {
          const store = new LogicDatabase();
          yield* run(
            [
              "begin",
              ["relation", "sale", ["id", "amount", "region"]],
              ["fact", ["sale", 1, 100, "us"]],
              ["fact", ["sale", 2, 200, "eu"]],
              ["fact", ["sale", 3, 300, "us"]],
              ["fact", ["sale", 4, 400, "apac"]],
              ["relation", "high_sale", ["id", "amount"]],
              [
                "rule",
                ["high_sale", "?id", "?amt"],
                ["sale", "?id", "?amt", "?_"],
                ["number/greaterThanOrEqualTo", "?amt", 200],
              ],
            ],
            stdlib,
            { database: store }
          );

          const baseProfiles = yield* summarizeDatabase(store, {
            relation: "sale",
          });
          expect(baseProfiles).toHaveLength(3);
          const amtProfile = baseProfiles.find(
            (p) => p.column_name === "amount"
          );
          expect(amtProfile).toBeDefined();
          if (!amtProfile) {
            return;
          }
          expect(amtProfile.min).toBe(100);
          expect(amtProfile.max).toBe(400);
          expect(amtProfile.avg).toBe(250);
          expect(amtProfile.q50).toBe(250);
          expect(amtProfile.distinct).toBe(4);
          expect(amtProfile.null_percentage).toBe("0.00%");

          const derivedProfiles = yield* summarizeDatabase(store, {
            derived: true,
            relation: "high_sale",
          });
          const derivedAmt = derivedProfiles.find(
            (p) => p.column_name === "amount"
          );
          expect(derivedAmt).toBeDefined();
          if (!derivedAmt) {
            return;
          }
          expect(derivedAmt.count).toBe(3);
          expect(derivedAmt.min).toBe(200);
          expect(derivedAmt.max).toBe(400);

          const csvProfiles = summarizeTextFile(
            "item,price\na,10\nb,20\nc,\n",
            ".csv",
            "prices.csv"
          );
          const priceProf = csvProfiles.find((p) => p.column_name === "price");
          expect(priceProf).toBeDefined();
          if (!priceProf) {
            return;
          }
          expect(priceProf.count).toBe(3);
          expect(priceProf.null_count).toBe(1);
          expect(priceProf.null_percentage).toBe("33.33%");
          expect(sortedQuantile([10, 20, 30, 40], 0.5)).toBe(25);
        })
    );

    it("executes `lion summarize` and `lion --format box|markdown|csv` end-to-end via CLI binary while keeping piped stdout JSON by default", () => {
      const folder = mkdtempSync(join(tmpdir(), "lion-duckbox-cli-"));
      const csvPath = join(folder, "metrics.csv");
      writeFileSync(
        csvPath,
        "service,latency_ms\napi,120\nworker,240\nweb,180\nauth,\n"
      );

      // Default piped `lion summarize` MUST emit pure JSON (dk-c-cli-tty-pipe-script-breakage)
      const sumJson = spawnSync("bun", [BIN, "summarize", csvPath], {
        encoding: "utf8",
      });
      expect(sumJson.status).toBe(0);
      const parsed = JSON.parse(sumJson.stdout) as readonly {
        readonly column_name: string;
        readonly null_percentage: string;
      }[];
      expect(parsed.map((c) => c.column_name)).toEqual([
        "service",
        "latency_ms",
      ]);
      expect(parsed[1]?.null_percentage).toBe("25.00%");

      // Explicit `--format box` emits DuckBox Unicode frame without ANSI on piped stdout
      const sumBox = spawnSync(
        "bun",
        [BIN, "summarize", csvPath, "--format", "box"],
        { encoding: "utf8" }
      );
      expect(sumBox.status).toBe(0);
      expect(sumBox.stdout).toContain("┌");
      expect(sumBox.stdout).toContain("latency_ms");
      expect(sumBox.stdout).not.toContain("\u001b[");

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

  describe("Executable Lion Formal Proofs & TLA+ Behavioral Model", () => {
    it.effect(
      "all 6 formal proofs (proof/prove, proof/smt, proof/bounds) verify with proof/valid? = true",
      () =>
        Effect.gen(function* () {
          const specPath = resolve(
            import.meta.dirname,
            "../../specs/duckbox-summarize-and-profiler-formal.lion.json"
          );
          const spec = JSON.parse(readFileSync(specPath, "utf8")) as unknown;
          const results = (yield* run(spec as never, safeStdlib)) as readonly {
            readonly holds: boolean;
            readonly name: string;
            readonly valid: boolean;
          }[];
          expect(results).toHaveLength(6);
          for (const item of results) {
            expect(item.holds, `${item.name} holds`).toBe(true);
            expect(item.valid, `${item.name} valid`).toBe(true);
          }
        })
    );

    it.effect(
      "all 5 TLA+ behavioral checks (invariant, 2 injected-bug BMC counterexamples, liveness + wf, refines) pass with proof/valid? = true",
      () =>
        Effect.gen(function* () {
          const specPath = resolve(
            import.meta.dirname,
            "../../specs/duckbox-summarize-and-profiler-tla.lion.json"
          );
          const spec = JSON.parse(readFileSync(specPath, "utf8")) as unknown;
          const results = (yield* run(spec as never, safeStdlib)) as readonly {
            readonly holds: boolean;
            readonly name: string;
            readonly valid: boolean;
          }[];
          expect(results).toHaveLength(5);
          for (const item of results) {
            expect(item.holds, `${item.name} holds`).toBe(true);
            expect(item.valid, `${item.name} valid`).toBe(true);
          }
        })
    );
  });
});
