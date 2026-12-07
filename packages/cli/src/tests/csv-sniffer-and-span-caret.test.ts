import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { safeStdlib, stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { parseCsvTable, sniffCsvDialect } from "../csv-sniffer.ts";
import {
  classifySnifferConfidence,
  matchAndReplaceOption,
  shouldStoreReject,
  widenCsvType,
} from "../csv-sniffer-kernel.ts";
import { ingestCsvText, ingestInMemory } from "../ingest.ts";
import {
  codePointRenderWidth,
  formatAnalysisFindingsWithCarets,
  formatJsonParseErrorWithCaret,
  formatSpanCaretDiagnostic,
  graphemeRenderWidth,
  locateJsonPointerSpan,
} from "../span-caret.ts";

const BIN = join(import.meta.dirname, "..", "bin.ts");

const scalarTypeArb = Arbitrary.schema(
  Schema.Literals(["null", "boolean", "integer", "number", "string"] as const)
);
const delimiterArb = Arbitrary.schema(Schema.Literals([",", "\t", ";", "|"]));
const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 8 }))
);
const tokenArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_]{1,8}$/))
);
const widePrefixArb = Arbitrary.schema(
  Schema.Literals(["日本語", "한국어", "café\u0301", "🚀✨", "ascii"])
);

describe("DuckDB CSV/TSV Sniffer, Queryable ingest_reject, and Unicode Span-Caret Diagnostics", () => {
  describe("Verified CSV Sniffer Kernel Algebraic Properties", () => {
    it.prop(
      "widenCsvType forms a commutative, associative, idempotent join-semilattice with null identity and string top",
      { a: scalarTypeArb, b: scalarTypeArb, c: scalarTypeArb },
      ({ a, b, c }) => {
        expect(widenCsvType(a, b)).toBe(widenCsvType(b, a));
        expect(widenCsvType(widenCsvType(a, b), c)).toBe(
          widenCsvType(a, widenCsvType(b, c))
        );
        expect(widenCsvType(a, a)).toBe(a);
        expect(widenCsvType("null", a)).toBe(a);
        expect(widenCsvType(a, "null")).toBe(a);
        expect(widenCsvType("string", a)).toBe("string");
        expect(widenCsvType(a, "string")).toBe("string");
      },
      { arbitrary: { runs: 40 } }
    );

    it.prop(
      "matchAndReplaceOption never silently overwrites disagreeing user dialect choices and shouldStoreReject rejects ignoreErrors=false conflict",
      {
        sniffed: delimiterArb,
        user: delimiterArb,
        userSet: Arbitrary.schema(Schema.Boolean),
      },
      ({ sniffed, user, userSet }) => {
        const res = matchAndReplaceOption(userSet, user, sniffed);
        if (!userSet) {
          expect(res).toBe("adopted");
        } else if (user === sniffed) {
          expect(res).toBe("matched");
        } else {
          expect(res).toBe("mismatch");
        }
        expect(shouldStoreReject(true, true, false)).toBe("conflict");
        expect(shouldStoreReject(true, true, true)).toBe("ok");
        expect(shouldStoreReject(false, true, false)).toBe("disabled");
      },
      { arbitrary: { runs: 30 } }
    );
  });

  describe("Multi-Phase CSV/TSV Sniffer & Non-Aborting ingest_reject Relation", () => {
    it.effect.prop(
      "auto-sniffs delimiter, headers, and schema across CSV/TSV dialects while conserving every row across accepted rows and queryable ingest_reject facts",
      {
        badRows: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))
        ),
        delim: delimiterArb,
        goodRows: smallIntArb,
        relName: tokenArb,
      },
      ({ badRows, delim, goodRows, relName }) =>
        Effect.gen(function* () {
          const lines: string[] = [
            ["id", "score", "active", "note"].join(delim),
          ];
          for (let i = 0; i < goodRows; i += 1) {
            const quotedNote =
              i === 0 ? `"hello${delim}world"` : `note_${String(i)}`;
            lines.push(
              [
                String(i + 1),
                String((i + 1) * 10),
                i % 2 === 0 ? "true" : "false",
                quotedNote,
              ].join(delim)
            );
          }
          // Malformed column-count rows that must route to ingest_reject without aborting
          for (let j = 0; j < badRows; j += 1) {
            lines.push(
              ["999", "not_enough_cols"].join(delim) +
                (j % 2 === 1 ? `${delim}a${delim}b${delim}extra` : "")
            );
          }
          const rawCsv = `${lines.join("\n")}\n`;
          const ext = delim === "\t" ? "tsv" : "csv";
          const safeRel = `tbl_${relName}`;
          const report = yield* ingestCsvText(rawCsv, {
            csv: {
              columnTypes: {
                active: "boolean",
                id: "integer",
                note: "string",
                score: "integer",
              },
            },
            relation: safeRel,
            sourcePath: `data.${ext}`,
          });

          // Sniffer detects exact delimiter, header, and high confidence
          const sniff = report.sniffedDialects?.[`data.${ext}`];
          expect(sniff).toBeDefined();
          expect(sniff?.delimiter).toBe(delim);
          expect(sniff?.hasHeader).toBe(true);
          expect(sniff?.confidence).toBe("high");

          // Row conservation: accepted + rejected === total data rows (0 silent drops!)
          expect(report.rows).toHaveLength(goodRows);
          expect(report.rejectCount).toBe(badRows);
          expect(report.rejects).toHaveLength(badRows);
          expect(report.rows.length + report.rejectCount).toBe(
            goodRows + badRows
          );
          expect(report.ok).toBe(false);

          // Every reject carries line number, kind, raw line, and caret context
          for (const rej of report.rejects) {
            expect(rej.kind).toBe("column_count_mismatch");
            expect(rej.line).toBeGreaterThan(goodRows + 1);
            expect(rej.caretContext).toContain("^");
          }

          // Emitted Lion program runs cleanly and makes both relation and ingest_reject queryable via Datalog!
          const db = new LogicDatabase();
          yield* run(report.lionProgram, stdlib, { database: db });
          const storedRows = (yield* run(
            ["find", "?id", [safeRel, "?id", "?_", "?_", "?_"]],
            stdlib,
            { database: db }
          )) as readonly number[];
          const storedRejects = (yield* run(
            [
              "find",
              ["array/make", "?src", "?line", "?kind"],
              ["ingest_reject", "?src", "?line", "?_", "?kind", "?_", "?_"],
            ],
            stdlib,
            { database: db }
          )) as readonly (readonly [string, number, string])[];
          expect(storedRows).toHaveLength(goodRows);
          expect(storedRejects).toHaveLength(badRows);
          expect(storedRejects[0]?.[0]).toBe(`data.${ext}`);
          expect(storedRejects[0]?.[2]).toBe("column_count_mismatch");
        }),
      { arbitrary: { runs: 16 } }
    );

    it.effect.prop(
      "enforces DuckDB MatchAndReplace mismatches, ambiguity confidence warnings, type coercion rejects, and store_rejects/ignore_errors conflict checks",
      {
        badValue: Arbitrary.schema(
          Schema.Literals(["abc", "oops", "NaN_val", "12x"])
        ),
        goodCount: smallIntArb,
      },
      ({ badValue, goodCount }) =>
        Effect.gen(function* () {
          // 1. store_rejects=true with explicit ignoreErrors=false throws DuckDB-parity conflict error
          expect(() =>
            sniffCsvDialect("a,b\n1,2\n", {
              ignoreErrors: false,
              storeRejects: true,
            })
          ).toThrow("STORE_REJECTS");

          // 2. MatchAndReplace: user passes delimiter=";" on a comma CSV -> mismatch explicitly recorded!
          const commaRows = ["id,amount"];
          for (let i = 0; i < goodCount; i += 1) {
            commaRows.push(`${String(i + 1)},${String((i + 1) * 5)}`);
          }
          const commaCsv = `${commaRows.join("\n")}\n`;
          const mismatchSniff = sniffCsvDialect(commaCsv, { delimiter: ";" });
          expect(mismatchSniff.mismatches.length).toBeGreaterThanOrEqual(1);
          expect(mismatchSniff.mismatches[0]?.option).toBe("Delimiter");
          expect(mismatchSniff.mismatches[0]?.userValue).toBe(";");
          expect(mismatchSniff.mismatches[0]?.sniffedValue).toBe(",");
          expect(mismatchSniff.warnings.length).toBeGreaterThanOrEqual(1);

          // 3. Ambiguous dialect (both `,` and `;` yield identical 2-column structure) emits confidence warning
          const ambigCsv = "a,b;c\n1,2;3\n4,5;6\n7,8;9\n";
          const ambigSniff = sniffCsvDialect(ambigCsv);
          expect(ambigSniff.confidence).toBe("ambiguous");
          expect(ambigSniff.warnings.some((w) => w.includes("Ambiguous"))).toBe(
            true
          );
          expect(classifySnifferConfidence(500, 500, 4)).toBe("ambiguous");

          // 4. Explicit columnTypes routes type coercion errors AND unclosed quotes to ingest_reject
          const dirtyCsv = [
            "id,amount",
            ...Array.from(
              { length: goodCount },
              (_, i) => `${String(i + 1)},${String((i + 1) * 10)}`
            ),
            `99,${badValue}`,
            '100,"unclosed quote',
          ].join("\n");
          const parsed = parseCsvTable(dirtyCsv, "sales.csv", {
            columnTypes: { amount: "integer", id: "integer" },
            quote: '"',
          });
          expect(parsed.records).toHaveLength(goodCount);
          expect(parsed.rejects).toHaveLength(2);
          expect(parsed.rejects.map((r) => r.kind)).toEqual([
            "type_coercion_error",
            "unclosed_quote",
          ]);

          // 5. Manifest-based multi-source ingestInMemory combining CSV + JSONL
          const report = yield* ingestInMemory(
            {
              columns: ["id", "amount"],
              key: ["id"],
              relation: "sale",
              requiredColumns: ["id", "amount"],
              sources: [
                {
                  csv: { columnTypes: { amount: "integer", id: "integer" } },
                  format: "csv",
                  path: "sales.csv",
                },
              ],
            },
            { "sales.csv": dirtyCsv }
          );
          expect(report.rows).toHaveLength(goodCount);
          expect(report.rejectCount).toBe(2);
        }),
      { arbitrary: { runs: 15 } }
    );
  });

  describe("Unicode Grapheme-Width Source-Span Caret Diagnostics & CLI Integration", () => {
    it.prop(
      "aligns carets strictly to Unicode grapheme visual display widths (CJK=2, emoji=2, combining=0) and clips long lines cleanly",
      {
        prefix: widePrefixArb,
        suffixLen: Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
        ),
      },
      ({ prefix, suffixLen }) => {
        const expectedPrefixW = graphemeRenderWidth(prefix);
        expect(codePointRenderWidth(0x03_01)).toBe(0);
        expect(codePointRenderWidth(0x4e_2d)).toBe(2);
        expect(codePointRenderWidth(0x1_f6_80)).toBe(2);
        expect(codePointRenderWidth(0x41)).toBe(1);

        const target = "X".repeat(suffixLen);
        const line = `${prefix}${target}`;
        const diag = formatSpanCaretDiagnostic(
          line,
          prefix.length,
          suffixLen,
          "bad token",
          { label: "test.json" }
        );
        expect(diag.line).toBe(1);
        expect(diag.displayColumn).toBe(expectedPrefixW + 1);
        const renderedLines = diag.rendered.split("\n");
        expect(renderedLines).toHaveLength(3);
        const caretRow = renderedLines[2] ?? "";
        const pipeIdx = caretRow.indexOf("| ");
        const afterPipe = caretRow.slice(pipeIdx + 2);
        const spacesBeforeCaret = afterPipe.indexOf("^");
        expect(spacesBeforeCaret).toBe(expectedPrefixW);
        expect(afterPipe.slice(spacesBeforeCaret)).toBe(
          `^${"~".repeat(suffixLen - 1)}`
        );

        // Long line clipping keeps snippet bounded and preserves `...` + `^`
        const longPrefix = "a".repeat(80);
        const longLine = `${longPrefix}BAD_TOKEN${"z".repeat(80)}`;
        const clipped = formatSpanCaretDiagnostic(
          longLine,
          longPrefix.length,
          9,
          "clipped error",
          { maxRenderWidth: 40 }
        );
        expect(clipped.rendered).toContain("...");
        expect(clipped.rendered).toContain("^~~~~~~~~");
      },
      { arbitrary: { runs: 25 } }
    );

    it.prop(
      "resolves RFC 6901 JSON Pointers to exact source spans and renders CLI parse, check, and ingest diagnostics end-to-end",
      {
        val: smallIntArb,
      },
      ({ val }) => {
        const jsonSrc = `{\n  "日本語": "ok",\n  "bad": ["unknown_fn", ${String(val)}]\n}`;
        const span = locateJsonPointerSpan(jsonSrc, "/bad/0");
        expect(span).toBeDefined();
        expect(span?.line).toBe(3);
        expect(
          jsonSrc.slice(
            span?.offset ?? 0,
            (span?.offset ?? 0) + (span?.length ?? 0)
          )
        ).toBe('"unknown_fn"');

        const formattedCheck = formatAnalysisFindingsWithCarets(
          jsonSrc,
          [{ at: "/bad/0", error: "unknown function" }],
          "prog.json"
        );
        expect(formattedCheck).toContain("Line 3");
        expect(formattedCheck).toContain("^~~~~~~~~~~~");

        // Malformed JSON with wide Unicode prefix gets caret-annotated error
        const brokenJson = '["日本語", 123, @]';
        const parseErr = formatJsonParseErrorWithCaret(
          brokenJson,
          "JSON Parse error: Unexpected token",
          "broken.json"
        );
        expect(parseErr).toContain("broken.json: Line 1, Col ");
        expect(parseErr).toContain("^");

        // Live CLI subprocess tests:
        // (a) lion -e with malformed JSON shows caret on stderr
        const badEval = spawnSync("bun", [BIN, "-e", brokenJson], {
          encoding: "utf8",
        });
        expect(badEval.status).not.toBe(0);
        expect(badEval.stderr).toContain("Line 1");
        expect(badEval.stderr).toContain("^");

        // (b) lion check -e keeps JSON stdout exact AND prints caret diagnostic on stderr
        const badCheck = spawnSync(
          "bun",
          [
            BIN,
            "check",
            "-e",
            `["begin", ["relation", "r", ["a", "b"]], ["query", ["r", ${String(val)}]]]`,
          ],
          { encoding: "utf8" }
        );
        expect(badCheck.status).not.toBe(0);
        const stdoutFindings = JSON.parse(badCheck.stdout) as {
          readonly at: string;
          readonly error?: string;
        }[];
        expect(stdoutFindings[0]?.at).toBe("/2/1");
        expect(badCheck.stderr).toContain("(/2/1)");
        expect(badCheck.stderr).toContain("^");

        // (c) lion ingest standalone CSV file with a malformed row writes relation + ingest_reject to --database
        const dir = mkdtempSync(join(tmpdir(), "lion-csv-cli-"));
        const csvFile = join(dir, "metrics.csv");
        const dbFile = join(dir, "metrics.lion.json");
        writeFileSync(
          csvFile,
          `id,value\n1,${String(val)}\n2,${String(val + 1)}\n3,too,many,cols\n`,
          "utf8"
        );
        const ingested = spawnSync(
          "bun",
          [
            BIN,
            "ingest",
            csvFile,
            "--relation",
            "metric",
            "--database",
            dbFile,
          ],
          { encoding: "utf8" }
        );
        expect(ingested.status).toBe(0);
        const summary = JSON.parse(ingested.stdout) as {
          readonly rejectCount: number;
          readonly rowsIngested: number;
          readonly sniffedDialects: Record<
            string,
            { readonly delimiter: string }
          >;
        };
        expect(summary.rowsIngested).toBe(2);
        expect(summary.rejectCount).toBe(1);
        expect(summary.sniffedDialects[csvFile]?.delimiter).toBe(",");

        const savedText = readFileSync(dbFile, "utf8");
        expect(savedText).toContain("ingest_reject");
        expect(savedText).toContain("column_count_mismatch");
      },
      { arbitrary: { runs: 6 } }
    );
  });

  describe("Formal Proof & TLA+ Behavioral Verification", () => {
    it.effect(
      "verifies all formal proofs (proof/prove, proof/smt, proof/bounds) in csv-sniffer-and-span-caret-formal.lion.json",
      () =>
        Effect.gen(function* () {
          const specPath = resolve(
            import.meta.dirname,
            "../../specs/csv-sniffer-and-span-caret-formal.lion.json"
          );
          const program = JSON.parse(readFileSync(specPath, "utf8")) as unknown;
          const results = (yield* run(program, safeStdlib)) as readonly {
            readonly holds: boolean;
            readonly kind: string;
            readonly name: string;
            readonly valid: boolean;
          }[];
          expect(results.length).toBeGreaterThanOrEqual(5);
          for (const r of results) {
            expect(r.holds, `formal obligation ${r.name} holds`).toBe(true);
            expect(r.valid, `formal obligation ${r.name} proof/valid?`).toBe(
              true
            );
          }
        })
    );

    it.effect(
      "verifies TLA+ behavioral model (proof/invariant, negative injected-bug proof/bmc, proof/liveness + wf, proof/refines) in csv-sniffer-and-span-caret-tla.lion.json",
      () =>
        Effect.gen(function* () {
          const specPath = resolve(
            import.meta.dirname,
            "../../specs/csv-sniffer-and-span-caret-tla.lion.json"
          );
          const program = JSON.parse(readFileSync(specPath, "utf8")) as unknown;
          const results = (yield* run(program, safeStdlib)) as readonly {
            readonly holds: boolean;
            readonly kind: string;
            readonly name: string;
            readonly valid: boolean;
          }[];
          expect(results.length).toBeGreaterThanOrEqual(5);
          for (const r of results) {
            expect(r.holds, `TLA+ obligation ${r.name} holds`).toBe(true);
            expect(r.valid, `TLA+ obligation ${r.name} proof/valid?`).toBe(
              true
            );
          }
        })
    );
  });
});
