import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect, Schema } from "effect";
import { parseProjectPrimeArgs } from "../../project-prime.ts";
import {
  BENCHMARKS,
  profileBenchmark,
  profileEvaluation,
} from "../benchmarks.ts";
import {
  formatAutofixSummary,
  isLionProgramArray,
  remediateLionJsonFiles,
  remediateLionProgram,
} from "../lion-autofix.ts";
import { runOpsFormalVerification } from "../ops-ui.ts";
import {
  clampSlowQueryThresholdMs,
  computeAutofixIssueDelta,
  decideAutofixApplyAction,
  isSlowQueryReport,
  shouldCollectEvaluationProfile,
  shouldCollectQueryStats,
} from "../profiler-autofix-kernel.ts";
import {
  extractQueryStatsFromResult,
  formatQueryStatsDiagnostics,
  injectStatsOptionIntoQueryForm,
  runQueryWithOptionalStats,
  summarizeQueryStatsReport,
} from "../query-stats-diagnostics.ts";
import {
  collectResearchRoadmapQueryStats,
  parseRunnerArgs,
} from "../research-runner.ts";
import { REPOSITORY } from "../sources.ts";
import { between, word } from "./generators.ts";

const flag = Schema.Boolean;

describe("Profiler, query stats diagnostics, and verified RFC 6902 suggestFixes dogfooding", () => {
  it.prop(
    "profiler-autofix-kernel enforces zero hot-path opt-in gating and bounded slow-query thresholds",
    {
      flagOn: flag,
      rawThreshold: between(-500, 200_000),
      totalMs: between(0, 100_000),
      warnings: between(0, 10),
    },
    ({ flagOn, rawThreshold, totalMs, warnings }) => {
      expect(shouldCollectEvaluationProfile(flagOn)).toBe(flagOn);
      expect(shouldCollectQueryStats(flagOn)).toBe(flagOn);
      const clamped = clampSlowQueryThresholdMs(rawThreshold);
      expect(clamped).toBeGreaterThanOrEqual(1);
      expect(clamped).toBeLessThanOrEqual(60_000);
      if (rawThreshold <= 0) {
        expect(clamped).toBe(25);
      }
      const isSlow = isSlowQueryReport(totalMs, warnings, rawThreshold);
      expect(isSlow).toBe(warnings > 0 || totalMs >= clamped);
    }
  );

  it.prop(
    "decideAutofixApplyAction is fail-closed across dry-run, empty patches, failed lion check, and regressive deltas",
    {
      dryRun: flag,
      patchCount: between(-2, 20),
      postCheckOk: flag,
      postIssues: between(0, 20),
      preCheckOk: flag,
      preIssues: between(0, 20),
    },
    ({
      dryRun,
      patchCount,
      postCheckOk,
      postIssues,
      preCheckOk,
      preIssues,
    }) => {
      const delta = computeAutofixIssueDelta(preIssues, postIssues);
      expect(delta).toBe(postIssues - preIssues);
      const action = decideAutofixApplyAction(
        patchCount,
        dryRun,
        preCheckOk,
        postCheckOk,
        delta
      );
      if (patchCount <= 0) {
        expect(action).toBe("noop");
      } else if (dryRun) {
        expect(action).toBe("dry_run");
      } else if (!(preCheckOk && postCheckOk) || delta > 0) {
        expect(action).toBe("reject");
      } else {
        expect(action).toBe("apply");
      }
    }
  );

  it.effect.prop(
    "profileEvaluation captures execution steps, relation plan, and recursive strata on recursive Datalog programs",
    {
      chainLen: between(3, 12),
    },
    ({ chainLen }) =>
      Effect.gen(function* () {
        const edges = Array.from({ length: chainLen }, (_, i) => [
          "e",
          i,
          i + 1,
        ]);
        const program = [
          "begin",
          ["relation", "e", ["a", "b"]],
          ["relation", "p", ["a", "b"]],
          ["fact", ...edges],
          ["rule", ["p", "?x", "?y"], ["e", "?x", "?y"]],
          ["rule", ["p", "?x", "?z"], ["p", "?x", "?y"], ["e", "?y", "?z"]],
          ["query", ["p", 0, "?to"]],
        ];
        const summary = yield* profileEvaluation(program, {
          name: `chain-${chainLen}`,
        });
        expect(summary.name).toBe(`chain-${chainLen}`);
        expect(summary.steps).toBeGreaterThan(0);
        expect(summary.totalBaseFacts).toBe(chainLen);
        expect(summary.ruleCount).toBe(2);
        expect(summary.recursiveStrata).toBeGreaterThanOrEqual(1);
        expect(summary.relationCount).toBe(2);
      })
  );

  it.effect(
    "profileBenchmark profiles a standard Lion benchmark workload cleanly",
    () =>
      Effect.gen(function* () {
        const first = BENCHMARKS[0];
        expect(first).toBeDefined();
        if (first !== undefined) {
          const prof = yield* profileBenchmark(first, undefined);
          expect(prof).toBeDefined();
          expect(prof?.steps).toBeGreaterThan(0);
        }
      })
  );

  it.effect.prop(
    "runQueryWithOptionalStats collects zero diagnostic when stats=false and flags Cartesian warnings when stats=true",
    {
      count: between(2, 6),
      statsEnabled: flag,
    },
    ({ count, statsEnabled }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const factsA = Array.from({ length: count }, (_, i) => ["pa", i]);
        const factsB = Array.from({ length: count }, (_, i) => ["pb", i]);
        yield* run(
          [
            "begin",
            ["relation", "pa", ["x"]],
            ["relation", "pb", ["y"]],
            ["fact", ...factsA, ...factsB],
          ] as never,
          stdlib,
          { database: db }
        );
        const goal = ["and", ["pa", "?x"], ["pb", "?y"]];
        const res = yield* runQueryWithOptionalStats(db, goal, {
          label: "test:cartesian",
          slowThresholdMs: 5000,
          stats: statsEnabled,
        });
        expect(res.rows.length).toBe(count * count);
        if (statsEnabled) {
          expect(res.diagnostic).toBeDefined();
          expect(res.diagnostic?.resultCount).toBe(count * count);
          expect(res.diagnostic?.warningCount).toBeGreaterThanOrEqual(1);
          expect(res.diagnostic?.slow).toBe(true);
          const rendered = formatQueryStatsDiagnostics(
            res.diagnostic ? [res.diagnostic] : [],
            true
          );
          expect(rendered).toContain("[SLOW]");
          expect(rendered).toContain("test:cartesian");
        } else {
          expect(res.diagnostic).toBeUndefined();
        }
      })
  );

  it.prop(
    "injectStatsOptionIntoQueryForm attaches { stats: true } to query forms and leaves non-query forms unchanged",
    {
      relName: word,
    },
    ({ relName }) => {
      const bareQuery = ["query", [relName, "?x"]];
      const injected = injectStatsOptionIntoQueryForm(bareQuery) as unknown[];
      expect(injected[0]).toBe("query");
      expect(injected[2]).toEqual({ stats: true });
      const withOpts = ["query", [relName, "?x"], { limit: 5 }];
      const merged = injectStatsOptionIntoQueryForm(withOpts) as unknown[];
      expect(merged[2]).toEqual({ limit: 5, stats: true });
      const nonQuery = ["find", "?x", [relName, "?x"]];
      expect(injectStatsOptionIntoQueryForm(nonQuery)).toEqual(nonQuery);
    }
  );

  it.prop(
    "extractQueryStatsFromResult and summarizeQueryStatsReport parse and classify query stats envelopes",
    {
      rowsCount: between(0, 50),
      totalMs: between(0, 100),
    },
    ({ rowsCount, totalMs }) => {
      const envelope = {
        rows: Array.from({ length: rowsCount }, (_, i) => ({ x: i })),
        stats: {
          clauses: [],
          resultCount: rowsCount,
          topExpansions: [],
          totalMs,
          warnings: [],
        },
      };
      const report = extractQueryStatsFromResult(envelope);
      expect(report).toBeDefined();
      if (report !== undefined) {
        const diag = summarizeQueryStatsReport("prop:stats", report, 25);
        expect(diag.resultCount).toBe(rowsCount);
        expect(diag.slow).toBe(totalMs >= 25);
      }
      expect(extractQueryStatsFromResult([1, 2, 3])).toBeUndefined();
    }
  );

  it.prop(
    "remediateLionProgram fixes typo calls with RFC 6902 suggestFixes while respecting dryRun and lowering lion check issues",
    {
      a: between(1, 50),
      b: between(1, 50),
      dryRun: flag,
    },
    ({ a, b, dryRun }) => {
      const broken = ["number/ad", a, b];
      expect(isLionProgramArray(broken)).toBe(true);
      expect(isLionProgramArray({ module: "not-a-program" })).toBe(false);
      const res = remediateLionProgram(broken, { dryRun });
      expect(res.patches.length).toBeGreaterThanOrEqual(1);
      expect(res.postCheckOk).toBe(true);
      expect(res.postIssueCount).toBeLessThan(res.preIssueCount);
      expect(res.action).toBe(dryRun ? "dry_run" : "apply");
      expect(res.patched).toEqual(["number/add", a, b]);
    }
  );

  it.prop(
    "remediateLionJsonFiles skips non-Lion JSON manifests, preserves files in dry-run, and writes verified patches when enabled",
    {
      a: between(1, 30),
      b: between(1, 30),
      dryRun: flag,
    },
    ({ a, b, dryRun }) => {
      const dir = mkdtempSync(join(tmpdir(), "lion-autofix-test-"));
      try {
        writeFileSync(
          join(dir, "manifest.json"),
          JSON.stringify({ name: "manifest" }),
          "utf8"
        );
        const orig = JSON.stringify(["number/ad", a, b]);
        writeFileSync(join(dir, "prog.json"), orig, "utf8");
        const summary = remediateLionJsonFiles(
          dir,
          ["manifest.json", "prog.json"],
          { dryRun, write: !dryRun }
        );
        expect(summary.ok).toBe(true);
        expect(summary.scannedCount).toBe(2);
        expect(summary.totalPatches).toBeGreaterThanOrEqual(1);
        const manifestItem = summary.files.find(
          (f) => f.file === "manifest.json"
        );
        const progItem = summary.files.find((f) => f.file === "prog.json");
        expect(manifestItem?.action).toBe("skipped");
        expect(progItem?.action).toBe(dryRun ? "dry_run" : "apply");
        const diskText = readFileSync(join(dir, "prog.json"), "utf8");
        if (dryRun) {
          expect(diskText).toBe(orig);
        } else {
          expect(JSON.parse(diskText)).toEqual(["number/add", a, b]);
        }
        expect(formatAutofixSummary(summary)).toContain(
          "Lion RFC 6902 suggestFixes"
        );
      } finally {
        rmSync(dir, { force: true, recursive: true });
      }
    }
  );

  it.prop(
    "project:prime and research-runner CLI parsers wire --stats and --slow-ms cleanly with opt-in default false",
    {
      slowMs: between(5, 500),
      statsOn: flag,
    },
    ({ slowMs, statsOn }) => {
      const primeArgs = statsOn
        ? ["--fast", "--stats", "--slow-ms", String(slowMs)]
        : ["--fast"];
      const parsedPrime = parseProjectPrimeArgs(primeArgs);
      expect(parsedPrime.unknownFlags).toEqual([]);
      expect(parsedPrime.stats).toBe(statsOn);
      expect(parsedPrime.slowThresholdMs).toBe(statsOn ? slowMs : undefined);

      const runnerArgs = statsOn
        ? ["roadmap", "--stats", "--slow-ms", String(slowMs)]
        : ["roadmap"];
      const parsedRunner = parseRunnerArgs(runnerArgs);
      expect(parsedRunner.stats).toBe(statsOn);
      expect(parsedRunner.slowThresholdMs).toBe(statsOn ? slowMs : undefined);

      const roadmapDiag = collectResearchRoadmapQueryStats(
        [
          {
            candidateId: "df-profiler-query-stats-and-autofix-dogfooding",
            magnitude: "M",
            runId: "dogfooding",
            stage: 1,
          },
        ],
        slowMs
      );
      expect(roadmapDiag).toBeDefined();
      expect(roadmapDiag?.resultCount).toBe(1);
    }
  );

  it("Mission Control auto-discovers and verifies profiler-autofix formal and TLA+ proof shards", () => {
    const checks = runOpsFormalVerification(REPOSITORY, false);
    const mine = checks.filter(
      (c) =>
        c.name.startsWith("profiler-autofix:") ||
        c.name.startsWith("tla:autofix_") ||
        c.name.startsWith("tla:buggy_unchecked_autofix")
    );
    expect(mine.length).toBe(8);
    for (const check of mine) {
      expect(check.holds).toBe(true);
      expect(check.valid).toBe(true);
    }
  });
});
