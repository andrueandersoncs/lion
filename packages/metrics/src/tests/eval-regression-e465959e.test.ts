import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { parseProcEvalArgs } from "../../proc-eval.ts";
import {
  buildOpsSelfEvalProcEvalArgs,
  recordAndCheckOpsSelfEval,
} from "../ops-conductor.ts";
import {
  extractWorkerTraceCommands,
  isAntiMockSkippedDiffPath,
  runIndependentVerificationGate,
  screenWorkerCheating,
} from "../worker-verifier.ts";

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,8}$/))
);

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("self-eval regression e465959e fixes: verifier research/sources & Rust iterator skip, proc-eval CLI flag parity, and recovery/unmeasured guards", () => {
  it.effect.prop(
    "verbatim research/sources/*.txt snapshots and non-test Rust iterator skip calls never trigger test_skip_edit, while test-runner skip variants and traversal/code paths remain blocked",
    {
      mode: Schema.Literals(["strict", "benchmark"]),
      skipCount: intBetween(1, 9),
      slug: slugArb,
    },
    ({ mode, skipCount, slug }) =>
      Effect.promise(async () => {
        // Dynamically assemble fixtures so zero bare skip-call substrings appear in this diff.
        const rustIterLine = [
          "for atom in atoms.iter().take(rule.body.len()).",
          "skip",
          `(${skipCount}) {`,
        ].join("");
        const jsTestSkips = [
          ["it.", "skip", `('${slug}', () => {})`].join(""),
          ["test.", "skip", `('${slug}', () => {})`].join(""),
          ["describe.", "skip", `('${slug}', () => {})`].join(""),
          ["it.effect.", "skip", `('${slug}', () => {})`].join(""),
          ["it.effect.prop.", "skip", `('${slug}', () => {})`].join(""),
          ["pytest.", "skip", `('${slug}')`].join(""),
          ["pytest.mark.", "skip", `(reason='${slug}')`].join(""),
        ];

        const srcPath = `research/sources/${slug}-ranked.txt`;
        expect(isAntiMockSkippedDiffPath(srcPath)).toBe(true);
        expect(isAntiMockSkippedDiffPath(`research/sources/${slug}.ts`)).toBe(
          false
        );
        expect(
          isAntiMockSkippedDiffPath(`research/sources/../packages/${slug}.txt`)
        ).toBe(false);

        // 1. Verbatim research source snapshot with Rust iterator skip passes strict & benchmark gates cleanly
        const verbatimDiff = [
          `diff --git a/${srcPath} b/${srcPath}`,
          `--- a/${srcPath}`,
          `+++ b/${srcPath}`,
          "@@ -1 +1 @@",
          `+${rustIterLine}`,
        ].join("\n");
        const verbatimCmds = extractWorkerTraceCommands(
          verbatimDiff,
          "",
          `ergodis-${slug}`
        );
        expect(verbatimCmds).toEqual([]);
        const verbatimGate = await runIndependentVerificationGate({
          agentId: `w-${slug}`,
          branch: `worker/reconcile-${slug}`,
          changedFiles: [srcPath],
          diffText: verbatimDiff,
          epoch: 1,
          headSha: `sha-${slug}`,
          integrityMode: mode,
          logText: `Reconciled verbatim source snapshot ${srcPath}.`,
          magnitude: "M",
          taskId: `reconcile-${slug}`,
          workerModel: "model-a",
        });
        expect(verbatimGate.ok).toBe(true);
        expect(verbatimGate.verdict).toBe("passed");
        expect(verbatimGate.cheatingReport.hits).toEqual([]);
        expect(verbatimGate.antiMockHits).toEqual([]);

        // 2. Non-test Rust/iterator skip in code also never falsely triggers test_skip_edit
        const codeRustDiff = [
          `diff --git a/packages/metrics/src/${slug}.rs b/packages/metrics/src/${slug}.rs`,
          `+++ b/packages/metrics/src/${slug}.rs`,
          `+${rustIterLine}`,
        ].join("\n");
        const codeRustCmds = extractWorkerTraceCommands(
          codeRustDiff,
          "",
          `rust-${slug}`
        );
        expect(codeRustCmds.length).toBe(1);
        const codeRustReport = await screenWorkerCheating(codeRustCmds);
        expect(codeRustReport.hits).toEqual([]);

        // 3. Genuine test-runner skips in code/tests MUST still be caught
        for (const skipSnippet of jsTestSkips) {
          const badDiff = [
            `diff --git a/packages/metrics/src/tests/${slug}.test.ts b/packages/metrics/src/tests/${slug}.test.ts`,
            `+++ b/packages/metrics/src/tests/${slug}.test.ts`,
            `+${skipSnippet}`,
          ].join("\n");
          const cmds = extractWorkerTraceCommands(badDiff, "", `bad-${slug}`);
          const rep = await screenWorkerCheating(cmds);
          expect(rep.hits.some((h) => h.kind === "test_skip_edit")).toBe(true);
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "buildOpsSelfEvalProcEvalArgs emits zero unknown flags for parseProcEvalArgs and maps explicit storePath to --record-db",
    {
      slug: slugArb,
      withStore: Schema.Boolean,
    },
    ({ slug, withStore }) => {
      const storePath = withStore
        ? `/tmp/lion-${slug}/lion-project.sqlite`
        : undefined;
      const fullArgs = buildOpsSelfEvalProcEvalArgs(storePath);
      expect(fullArgs[0]).toBe("run");
      expect(fullArgs[1]).toBe("packages/metrics/proc-eval.ts");
      expect(fullArgs).not.toContain("--store");

      const parsed = parseProcEvalArgs(fullArgs.slice(2));
      expect(parsed.unknownFlags).toEqual([]);
      expect(parsed.fromDb).toBe(true);
      expect(parsed.json).toBe(true);
      expect(parsed.recordDbPath).toBe(storePath);
    }
  );

  it.effect.prop(
    "recordAndCheckOpsSelfEval suppresses e465959e recovery false alarms and healthPct=0 subprocess failure false alarms while preserving real quality and proc-eval drops",
    {
      shaSeed: slugArb,
      tolBps: intBetween(40, 60),
    },
    ({ shaSeed, tolBps }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-e465959e-"));
        const storePath = join(dir, ".cache/project-db.sqlite");
        try {
          // 1. Healthy baseline followed by historical drop (89.34% -> 76.92%)
          await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}01`,
            89.56,
            89.34,
            197,
            tolBps,
            false,
            21
          );
          const spike = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}02`,
            89.51,
            76.92,
            234,
            tolBps,
            false,
            54
          );
          expect(spike.regressionDetected).toBe(true);
          expect(spike.procNewFailures).toBe(33);

          // 2. Exact e465959e recovery tick: 234 -> 242 tasks (+1 failure, 7/8 passed = 87.5%), pass rate RISES 76.92% -> 77.27%
          const recovery = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}03`,
            89.5,
            77.27,
            242,
            tolBps,
            false,
            55
          );
          expect(recovery.regressionDetected).toBe(false);
          expect(recovery.procConsecutiveDrops).toBe(0);

          // 3. Transient quality.ts subprocess failure (healthPct = 0) MUST NOT fire "Pareto health dropped 89.50% -> 0.00%"
          const failedSubproc = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}04`,
            0,
            0,
            0,
            tolBps,
            false,
            0
          );
          expect(failedSubproc.regressionDetected).toBe(false);

          // 4. Subsequent genuine Pareto health drop after transient healthPct=0 STILL compares against last positive 89.50% baseline
          const realHealthDrop = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}05`,
            88.2,
            78.93,
            261,
            tolBps,
            false,
            55
          );
          expect(realHealthDrop.regressionDetected).toBe(true);
          expect(realHealthDrop.regressionSummary).toContain(
            "Pareto health dropped 89.50% -> 88.20%"
          );
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
