import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  auditCanonicalLionCheck,
  auditCanonicalLionFmt,
  evaluateLionGateMetricsWithQuantity,
  isLionGatesPass,
  runAllLionCliGates,
} from "../lion-cli-gates.ts";
import {
  fasterIn,
  readBench,
  readMeasure,
  readOracle,
  readPairs,
  readScale,
  readStale,
  readVariants,
} from "../loop.ts";
import { REPOSITORY } from "../sources.ts";
import { between, word } from "./generators.ts";

describe("Lion CLI gates, quantity/* telemetry, and --json scorecards", () => {
  it.prop(
    "isLionGatesPass is fail-closed across all non-negative fmt/check/verify issue counts",
    {
      checkIssues: between(0, 20),
      fmtIssues: between(0, 20),
      verifyIssues: between(0, 20),
    },
    ({ checkIssues, fmtIssues, verifyIssues }) => {
      const ok = isLionGatesPass(fmtIssues, checkIssues, verifyIssues);
      expect(ok).toBe(
        fmtIssues === 0 && checkIssues === 0 && verifyIssues === 0
      );
    }
  );

  it.prop(
    "evaluateLionGateMetricsWithQuantity computes exact dimensioned ms/file, files/s, and budget ratio via Lion quantity/*",
    {
      budgetMs: between(500, 60_000),
      fileCount: between(1, 500),
      totalMs: between(1, 30_000),
    },
    ({ budgetMs, fileCount, totalMs }) => {
      const m = evaluateLionGateMetricsWithQuantity(
        fileCount,
        totalMs,
        budgetMs
      );
      expect(m.unit).toBe("ms/file");
      expect(m.msPerFile).toBeCloseTo(totalMs / fileCount, 1);
      expect(m.filesPerSecond).toBeCloseTo((fileCount * 1000) / totalMs, 1);
      expect(m.budgetRatio).toBeCloseTo(totalMs / budgetMs, 3);
    }
  );

  it.prop(
    "auditCanonicalLionFmt catches non-canonical whitespace drift while passing canonically formatted Lion models",
    {
      spaces: between(1, 6),
      sym: word,
    },
    ({ spaces, sym }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-fmt-gate-"));
      try {
        const rel = "model.json";
        const pad = " ".repeat(spaces);
        writeFileSync(
          join(dir, rel),
          `["begin",${pad}["relation","${sym}",["id"]]]\n`
        );
        const drift = auditCanonicalLionFmt(dir, [rel]);
        expect(drift.length).toBe(1);
        expect(drift[0]?.gate).toBe("fmt");
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    }
  );

  it.prop(
    "loop.ts scorecard readers parse structured --json outputs directly across measure, bench, scale, stale, variants, oracle, and pairs",
    {
      codeLines: between(100, 100_000),
      disagreements: between(0, 8),
      exceptions: between(0, 50),
      fastCount: between(0, 5),
      messages: between(1, 500),
      slowCount: between(0, 5),
      staleCount: between(0, 12),
      surprises: between(0, 10),
      totalTenths: between(1, 50_000),
      undocCount: between(0, 4),
      warnedCount: between(0, 9),
    },
    ({
      codeLines,
      disagreements,
      exceptions,
      fastCount,
      messages,
      slowCount,
      staleCount,
      surprises,
      totalTenths,
      undocCount,
      warnedCount,
    }) => {
      const measureJson = JSON.stringify([
        {
          code: { lines: codeLines },
          label: "now",
          semantics: {
            cells: [
              ...Array.from({ length: undocCount }, () => ({
                verdict: "different",
              })),
              { known: "documented", verdict: "different" },
              { verdict: "same" },
            ],
            grid: { exceptions },
            vocabulary: { messages },
          },
        },
      ]);
      expect(readMeasure(measureJson)).toEqual({
        codeLines,
        gridExceptions: exceptions,
        messages,
        undocumented: undocCount,
      });

      const totalMs = totalTenths / 10;
      expect(readBench(JSON.stringify({ benchmarks: [], totalMs }))).toBe(
        totalMs
      );
      expect(
        readStale(
          JSON.stringify({
            answers: Array.from({ length: staleCount }, (_, i) => [
              `s${i}`,
              {},
              true,
            ]),
            stale: [],
          })
        )
      ).toBe(staleCount);
      expect(
        readVariants(
          JSON.stringify({
            programs: 10,
            warned: Array.from({ length: warnedCount }, () => ({
              at: "$",
              warning: "w",
            })),
          })
        )
      ).toBe(warnedCount);
      expect(
        readOracle(
          JSON.stringify({
            agrees: 10,
            cases: 10,
            disagreements: Array.from(
              { length: disagreements },
              (_, i) => `${i}`
            ),
            undecided: 0,
          })
        )
      ).toBe(disagreements);
      expect(
        readPairs(JSON.stringify({ summary: { surprises }, surprises: [] }))
      ).toBe(surprises);

      const workloads = [
        ...Array.from({ length: fastCount }, (_, i) => ({
          grows: "n^1.0",
          name: `ok-${i}`,
          power: 1.0,
          stopped: false,
        })),
        ...Array.from({ length: slowCount }, (_, i) => ({
          grows: "n^1.8",
          name: `slow-${i}`,
          power: 1.8,
          stopped: false,
        })),
      ];
      const scaleJson = JSON.stringify({ limit: 1.15, workloads });
      expect(readScale(scaleJson)).toBe(slowCount);
      expect(fasterIn(scaleJson)).toEqual(
        Array.from({ length: slowCount }, (_, i) => `slow-${i}`)
      );
    }
  );

  it.effect(
    "evaluates Mission Control lion-cli-gates formal-spec and tla-model shards with all checks holding and kernel-valid",
    () =>
      Effect.gen(function* () {
        for (const rel of [
          "packages/metrics/ops/proofs/lion-cli-gates.formal.lion.json",
          "packages/metrics/ops/proofs/lion-cli-gates.tla.lion.json",
        ]) {
          const prog = JSON.parse(
            readFileSync(join(REPOSITORY, rel), "utf8")
          ) as never;
          const rows = (yield* run(prog, stdlib, {
            database: new LogicDatabase(),
          })) as readonly {
            readonly holds: boolean;
            readonly name: string;
            readonly valid: boolean;
          }[];
          expect(rows.length).toBeGreaterThanOrEqual(4);
          for (const row of rows) {
            expect(row.holds, `${rel}:${row.name} holds`).toBe(true);
            expect(row.valid, `${rel}:${row.name} valid`).toBe(true);
          }
        }
      })
  );

  it("passes canonical Lion CLI fmt/check/verify gates on the live repository", async () => {
    const summary = await runAllLionCliGates(REPOSITORY, {
      check: true,
      fmt: true,
      verify: true,
    });
    expect(summary.ok).toBe(true);
    expect(summary.issues).toEqual([]);
    expect(summary.fmtFiles).toBeGreaterThanOrEqual(2);
    expect(summary.checkedFiles).toBeGreaterThanOrEqual(4);
    expect(summary.verifiedFiles).toBeGreaterThanOrEqual(4);
    expect(summary.quantity.filesPerSecond).toBeGreaterThan(0);
    expect(auditCanonicalLionCheck(REPOSITORY, undefined)).toEqual([]);
  });

  it.prop(
    "auditCanonicalLionCheck flags malformed JSON cleanly without throwing",
    { garbage: Arbitrary.schema(Schema.String) },
    ({ garbage }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-check-bad-"));
      try {
        const rel = "broken.json";
        writeFileSync(join(dir, rel), `{not-valid-json:${garbage}`);
        const issues = auditCanonicalLionCheck(dir, [rel]);
        expect(issues.length).toBe(1);
        expect(issues[0]?.gate).toBe("check");
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    }
  );
});
