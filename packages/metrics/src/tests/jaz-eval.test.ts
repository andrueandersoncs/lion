/**
 * Property-based tests for JAZ Stage-2 in `@lionlang/metrics`:
 * 1. Kernel-verified `dominatesCostAdjusted` (irreflexive, asymmetric, transitive),
 *    `selectCostAdjustedParetoFrontier`, and `jazPromotionGateAllows`
 * 2. Multi-seed paired `evaluateAgentCandidates` wired to `harness-stats.ts`
 *    (permutation, cluster bootstrap, Wilcoxon, TOST, Holm-Bonferroni, Run-5 collapse rejection)
 * 3. `replayEvaluateAtif` checkpoint handoff and ATIF diffing
 * 4. Hardened `spec-grammar-rules` (bare global `.call`/`ts/call`, 3-arg `map/new`,
 *    malformed `switch`) and explicit `verifyAndExtractSpec` tier/theorem diagnostics
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { createBudgetPool } from "../../../agent/src/governance.ts";
import { parseAgyStreamJsonOutput } from "../../../agent/src/models.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
  type ModelAdapter,
} from "../../../agent/src/runtime.ts";
import { parseJazEvalArgs } from "../../jaz-eval.ts";
import {
  validateSpecExpressions,
  verifyAndExtractSpec,
} from "../extract-ts.ts";
import type { LionModuleSpec } from "../extract-ts-core.ts";
import {
  evaluateAgentCandidates,
  replayEvaluateAtif,
  selectCostAdjustedParetoFrontier,
} from "../jaz-eval.ts";
import {
  parseStructuredModelAction,
  runJazEvalCli,
  stageMetaOptimizeProposalToStore,
} from "../jaz-eval-cli.ts";
import {
  dominatesCostAdjusted,
  jazPromotionGateAllows,
} from "../jaz-eval-kernel.ts";
import { load } from "../lion.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import {
  curateOpsProposalOnSession,
  selectPromptGuardrailsForTask,
} from "../worker-memory-loop.ts";

const intRange = (min: number, max: number) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(min)).check(
      Schema.isLessThanOrEqualTo(max)
    )
  );
const safeWord = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,8}$/))
);
const globalNameArb = Arbitrary.schema(
  Schema.Literals(["JSON", "Object", "Array", "Math", "Buffer", "String"])
);

describe("@lionlang/metrics JAZ Stage-2 statistical eval & spec-grammar guards", () => {
  it.prop(
    "satisfies strict partial-order laws on dominatesCostAdjusted and fail-closed rejection invariants on jazPromotionGateAllows",
    {
      aCost: intRange(0, 5000),
      aPass: intRange(0, 1000),
      aSteps: intRange(1, 50),
      bCost: intRange(0, 5000),
      bPass: intRange(0, 1000),
      bSteps: intRange(1, 50),
      cCost: intRange(0, 5000),
      cPass: intRange(0, 1000),
      cSteps: intRange(1, 50),
      floor: intRange(0, 1000),
      maxAlphaBp: intRange(-1, 1000),
      maxCost: intRange(-1, 5000),
      pValBp: intRange(0, 10_000),
    },
    ({
      aCost,
      aPass,
      aSteps,
      bCost,
      bPass,
      bSteps,
      cCost,
      cPass,
      cSteps,
      floor,
      maxAlphaBp,
      maxCost,
      pValBp,
    }) => {
      // Irreflexive
      expect(
        dominatesCostAdjusted(aPass, aCost, aSteps, aPass, aCost, aSteps)
      ).toBe(false);

      // Asymmetric
      const ab = dominatesCostAdjusted(
        aPass,
        aCost,
        aSteps,
        bPass,
        bCost,
        bSteps
      );
      const ba = dominatesCostAdjusted(
        bPass,
        bCost,
        bSteps,
        aPass,
        aCost,
        aSteps
      );
      expect(ab && ba).toBe(false);

      // Transitive
      const bc = dominatesCostAdjusted(
        bPass,
        bCost,
        bSteps,
        cPass,
        cCost,
        cSteps
      );
      if (ab && bc) {
        expect(
          dominatesCostAdjusted(aPass, aCost, aSteps, cPass, cCost, cSteps)
        ).toBe(true);
      }

      // Promotion gate rejects any held-out regression, worst-seed floor breach, cost breach, or alpha breach.
      const worstSeed = Math.min(aPass, bPass);
      const allowed = jazPromotionGateAllows(
        aPass,
        bPass,
        worstSeed,
        floor,
        aCost,
        maxCost,
        pValBp,
        maxAlphaBp
      );
      if (aPass < bPass || worstSeed < floor) {
        expect(allowed).toBe(false);
      }
      if (maxCost >= 0 && aCost > maxCost) {
        expect(allowed).toBe(false);
      }
      if (maxAlphaBp >= 0 && pValBp > maxAlphaBp) {
        expect(allowed).toBe(false);
      }

      // Pareto frontier is non-empty and idempotent.
      const items = [
        {
          candidateId: "cand-a",
          costUsd: aCost / 1_000_000,
          heldOutPassRate: aPass / 1000,
          meanSteps: aSteps,
          passedRuns: 1,
          perSeedPassRates: [aPass / 1000],
          totalRuns: 1,
          trajectories: [],
          worstSeedPassRate: aPass / 1000,
        },
        {
          candidateId: "cand-b",
          costUsd: bCost / 1_000_000,
          heldOutPassRate: bPass / 1000,
          meanSteps: bSteps,
          passedRuns: 1,
          perSeedPassRates: [bPass / 1000],
          totalRuns: 1,
          trajectories: [],
          worstSeedPassRate: bPass / 1000,
        },
      ];
      const f1 = selectCostAdjustedParetoFrontier(items);
      const f2 = selectCostAdjustedParetoFrontier(f1);
      expect(f1.length).toBeGreaterThan(0);
      expect(f2.map((x) => x.candidateId)).toEqual(
        f1.map((x) => x.candidateId)
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "evaluates multi-seed paired agent candidates via harness-stats.ts, rejects Run-5-style collapse, and selects the cost-adjusted Pareto frontier",
    { seed: intRange(1, 500) },
    ({ seed }) =>
      Effect.promise(async () => {
        const pricing = { cachedInput: 0.1, input: 1.0, output: 2.0 };
        const pool = createBudgetPool({ maxCalls: 200, maxCostUsd: 10.0 });
        const tasks = [0, 1, 2].map((idx) => ({
          evaluate: (r: { readonly answer: string }) => ({
            passed: r.answer === `OK:${idx}:${seed}`,
          }),
          id: `task-${idx}`,
          task: `SOLVE:${idx}:${seed}`,
        }));

        const makeModel = (
          mode: "baseline" | "collapse" | "winner"
        ): ModelAdapter => {
          let callIdx = 0;
          return {
            generate: (req) =>
              Effect.sync(() => {
                callIdx += 1;
                const taskStr = req.messages[0]?.content ?? "";
                const parts = taskStr.split(":");
                const taskNum = Number(parts[1] ?? "0");
                if (mode === "baseline") {
                  // Passes tasks 0 & 1 (~66.7% every round).
                  return {
                    text:
                      taskNum < 2 ? `OK:${taskNum}:${seed}` : `FAIL:${taskNum}`,
                    usage: {
                      cachedTokens: 0,
                      completionTokens: 400,
                      promptTokens: 800,
                    },
                  };
                }
                if (mode === "collapse") {
                  // Collapses on round 2 (Run-5 outlier) and spends 5x tokens.
                  const isCollapseRound = callIdx > 3 && callIdx <= 6;
                  return {
                    text: isCollapseRound
                      ? "COLLAPSE"
                      : `OK:${taskNum}:${seed}`,
                    usage: {
                      cachedTokens: 0,
                      completionTokens: 2000,
                      promptTokens: 4000,
                    },
                  };
                }
                // Winner: 100% pass rate on every seed at lower token cost.
                return {
                  text: `OK:${taskNum}:${seed}`,
                  usage: {
                    cachedTokens: 0,
                    completionTokens: 200,
                    promptTokens: 500,
                  },
                };
              }),
            summarize: () => Effect.succeed("s"),
          };
        };

        const suite = await evaluateAgentCandidates({
          baseline: {
            id: "baseline",
            model: makeModel("baseline"),
            pricingPerMillionTokens: pricing,
          },
          budgetPool: pool,
          candidates: [
            {
              id: "run5-collapse",
              model: makeModel("collapse"),
              pricingPerMillionTokens: pricing,
            },
            {
              id: "generalize-winner",
              model: makeModel("winner"),
              pricingPerMillionTokens: pricing,
            },
          ],
          maxCostRatio: 2.0,
          minHeldOutFloor: 0.5,
          resample: { replicates: 200, seed },
          roundsPerTask: 2,
          tasks,
        });

        expect(suite.baseline.heldOutPassRate).toBeCloseTo(2 / 3, 5);

        const collapseVerdict = suite.verdicts.find(
          (v) => v.candidateId === "run5-collapse"
        );
        expect(collapseVerdict?.promotionAllowed).toBe(false);
        expect(collapseVerdict?.metrics.worstSeedPassRate).toBe(0);
        expect(collapseVerdict?.rejectionReasons.length).toBeGreaterThanOrEqual(
          2
        );

        const winnerVerdict = suite.verdicts.find(
          (v) => v.candidateId === "generalize-winner"
        );
        expect(winnerVerdict?.promotionAllowed).toBe(true);
        expect(winnerVerdict?.metrics.heldOutPassRate).toBe(1);
        expect(winnerVerdict?.permutation.delta).toBeCloseTo(1 / 3, 5);
        expect(winnerVerdict?.rejectionReasons).toEqual([]);

        // Only generalize-winner dominates baseline and run5-collapse on the Pareto frontier.
        expect(suite.paretoFrontier.map((m) => m.candidateId)).toEqual([
          "generalize-winner",
        ]);
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "replays a recorded ATIF prefix via replayEvaluateAtif and scores a checkpoint fix with exact ATIF diff",
    { key: safeWord, fixedToken: safeWord },
    ({ key, fixedToken }) =>
      Effect.promise(async () => {
        const fileName = `${key}.txt`;
        const wsInit = { [fileName]: `val:${key}` };
        const baselineHost = await Effect.runPromise(
          createAgentHost({
            model: {
              generate: (req) =>
                Effect.sync(() => {
                  const hasTool = req.messages.some((m) => m.role === "tool");
                  if (!hasTool) {
                    return {
                      text: "Step 1 read",
                      toolCalls: [
                        {
                          args: { path: fileName },
                          id: `c-${key}`,
                          tool: "read-file",
                        },
                      ],
                    };
                  }
                  return { text: "BROKEN_ANSWER" };
                }),
              summarize: () => Effect.succeed("s"),
            },
            workspace: createMemoryWorkspace(wsInit),
          })
        );
        await baselineHost.submitUserMessage(`Check ${fileName}`);
        const baselineAtif = baselineHost.exportAtif();

        const replayEval = await replayEvaluateAtif({
          baselineAtif,
          evaluate: ({ turn }) =>
            turn.assistantMessages.at(-1)?.content === `FIXED:${fixedToken}`,
          liveFallback: {
            generate: () => Effect.succeed({ text: `FIXED:${fixedToken}` }),
            summarize: () => Effect.succeed("s"),
          },
          stopAtStep: 1,
          workspace: createMemoryWorkspace(wsInit),
        });

        expect(replayEval.passed).toBe(true);
        expect(replayEval.replayStats.replayedSteps).toBe(1);
        expect(replayEval.replayStats.liveSteps).toBe(1);
        expect(replayEval.diff.identical).toBe(false);
        expect(replayEval.diff.sharedPrefixLength).toBe(3);
        expect(replayEval.diff.firstDivergenceStep).toBe(3);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "rejects bare global .call/ts/call targets, 3-arg map/new, malformed switch clauses, and surfaces explicit theorem/tier failure diagnostics",
    { globalName: globalNameArb },
    ({ globalName }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));

        const badSpec: LionModuleSpec = {
          description: "Test spec exercising Stage-2 grammar guards.",
          functions: [
            {
              body: [
                "begin",
                ["define", "m", ["map/new", "string", "number"]],
                ["define", "x", [".call", globalName, "toString"]],
                [
                  "switch",
                  "x",
                  [
                    ["quote", "a"],
                    ["return", 1],
                  ],
                ],
                ["return", "m"],
              ],
              export: true,
              name: "badFn",
              params: [],
              returns: "unknown",
            },
          ],
          module: "test-bad-grammar",
          target: "packages/metrics/src/__never_written__.ts",
          theorems: [],
          tier: "compiled-module",
        };
        const errors = validateSpecExpressions(badSpec);
        expect(
          errors.some((e) => e.includes(`bare global "${globalName}`))
        ).toBe(true);
        expect(
          errors.some((e) => e.includes('"map/new" takes at most 1'))
        ).toBe(true);
        expect(
          errors.some((e) =>
            e.includes('switch clause must start with "case" or "default"')
          )
        ).toBe(true);

        // Verified-kernel spec with 0 theorems must surface explicit diagnostics (not silent empty failure).
        const emptyKernelSpec: LionModuleSpec = {
          description: "Kernel missing theorems.",
          functions: [
            {
              body: ["number/add", "x", 1],
              export: true,
              name: "inc",
              params: [["x", "number"]],
              returns: "number",
            },
          ],
          module: "test-empty-kernel",
          target: "packages/metrics/src/__never_written_kernel__.ts",
          theorems: [],
          tier: "verified-kernel",
        };
        const extracted = yield* verifyAndExtractSpec(
          lion,
          emptyKernelSpec,
          "specs/metrics/__never__.lion.json"
        );
        expect(extracted.ok).toBe(false);
        expect(
          (extracted.diagnostics ?? []).some((d) =>
            d.includes("requires at least one verified theorem")
          )
        ).toBe(true);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "parses Claude headless JSON, structured tool-call actions, strict jaz-eval CLI flags, and runs dry-run far-recall + metaOptimize + ATIF replay end-to-end",
    {
      answerTok: safeWord,
      badFlag: safeWord,
      inTok: intRange(10, 500),
      outTok: intRange(5, 200),
      seed: intRange(1, 500),
    },
    ({ answerTok, badFlag, inTok, outTok, seed }) =>
      Effect.promise(async () => {
        const agyStreamStdout = [
          JSON.stringify({
            conversation_id: "conv-jaz-1",
            event: "init",
            init: { model: "gemini-4-neon-medium" },
          }),
          JSON.stringify({
            conversation_id: "conv-jaz-1",
            event: "result",
            result: {
              conversation_id: "conv-jaz-1",
              duration_seconds: 0.42,
              response: `\`\`\`json\n{"answer":"${answerTok}"}\n\`\`\``,
              status: "SUCCESS",
              usage: {
                cache_read_tokens: 50,
                input_tokens: inTok,
                output_tokens: outTok,
                thinking_tokens: 12,
              },
            },
          }),
        ].join("\n");
        const parsed = parseAgyStreamJsonOutput(agyStreamStdout);
        expect(parsed.durationMs).toBe(420);
        expect(parsed.status).toBe("SUCCESS");
        expect(parsed.usage).toEqual({
          cachedTokens: 50,
          completionTokens: outTok,
          promptTokens: inTok,
          reasoningTokens: 12,
        });

        const defaultOpts = parseJazEvalArgs([]);
        expect(defaultOpts.provider).toBe("agy");
        expect(defaultOpts.model).toBe("gemini-4-neon-medium");

        const ansAction = parseStructuredModelAction(parsed.result);
        expect(ansAction.text).toBe(answerTok);

        const toolAction = parseStructuredModelAction(
          JSON.stringify({
            toolCalls: [
              { args: { query: answerTok }, id: "t1", tool: "log-search" },
            ],
          })
        );
        expect(toolAction.toolCalls?.[0]?.tool).toBe("log-search");

        const badParsed = parseJazEvalArgs([`--unknown-${badFlag}`]);
        expect(badParsed.unknownFlags).toContain(`unknown-${badFlag}`);
        await expect(runJazEvalCli(badParsed)).rejects.toThrow(
          "Unknown flag(s) for jaz-eval"
        );

        const dryOpts = parseJazEvalArgs([
          "--dry-run",
          "--tasks",
          "2",
          "--rounds",
          "1",
          "--seed",
          String(seed),
          "--json",
        ]);
        expect(dryOpts.unknownFlags).toEqual([]);
        const report = await runJazEvalCli(dryOpts);
        expect(report.live).toBe(false);
        expect(report.farRecall?.baselinePassRate).toBe(0);
        expect(report.farRecall?.treatmentPassRate).toBe(1);
        expect(report.atifReplay?.passed).toBe(true);
        expect(report.atifReplay?.replayedSteps).toBe(1);
        expect(report.atifReplay?.liveSteps).toBe(1);
        expect(report.metaOptimize?.promoted).toBe(true);
        expect(report.metaOptimize?.persistedHelpers).toContain(
          "calc_billing_net"
        );
        expect(report.metaOptimize?.iterations[0]?.costUsd).toBe(0);
        expect(report.metaOptimize?.iterations[0]?.rejectionReason).toBe(
          "static helper pre-validation failed"
        );
        expect(report.traceMemory?.baselinePassRate).toBe(0);
        expect(report.traceMemory?.treatmentPassRate).toBe(1);
        expect(report.traceMemory?.compiledWorkflowHitRate).toBe(1);

        // Standalone --suite trace-memory CLI flag parsing and execution
        const tmOnlyOpts = parseJazEvalArgs([
          "--suite",
          "trace-memory",
          "--dry-run",
          "--tasks",
          "3",
          "--rounds",
          "1",
          "--seed",
          String(seed),
          "--json",
        ]);
        expect(tmOnlyOpts.suite).toBe("trace-memory");
        const tmReport = await runJazEvalCli(tmOnlyOpts);
        expect(tmReport.farRecall).toBeUndefined();
        expect(tmReport.metaOptimize).toBeUndefined();
        expect(tmReport.traceMemory?.baselinePassRate).toBe(0);
        expect(tmReport.traceMemory?.treatmentPassRate).toBe(1);
        expect(tmReport.traceMemory?.compiledWorkflowHitRate).toBe(1);

        // Stage-7: --stage-proposals --store <sqlite> commits pending human-curated curation_proposal rows into Mission Control's DB
        const tmpDir = mkdtempSync(join(tmpdir(), "lion-jaz-stage-"));
        const storePath = join(tmpDir, "project.sqlite");
        try {
          const stageOpts = parseJazEvalArgs([
            "--dry-run",
            "--suite",
            "meta-optimize",
            "--stage-proposals",
            "--store",
            storePath,
            "--rounds",
            "1",
            "--seed",
            String(seed),
            "--json",
          ]);
          expect(stageOpts.unknownFlags).toEqual([]);
          expect(stageOpts.stageProposals).toBe(true);
          expect(stageOpts.storePath).toBe(storePath);

          const stageReport = await runJazEvalCli(stageOpts);
          expect(stageReport.stagedProposals?.length).toBe(1);
          const staged0 = stageReport.stagedProposals?.[0];
          expect(staged0?.staged).toBe(true);
          expect(staged0?.suite).toBe("meta-optimize");
          expect(staged0?.proposalId).toBe("prop:proc:meta:dry-meta-winner");

          const snap = await collectOpsSnapshot({
            repoRoot: tmpDir,
            storePath,
          });
          expect(snap.traceMemory?.pendingProposalCount).toBe(1);

          // Unapproved candidate fails closed in stageMetaOptimizeProposalToStore
          const rejected = await stageMetaOptimizeProposalToStore(
            {
              baselinePassRate: 0.5,
              candidateId: "not-promoted",
              deltaPassRate: 0,
              guidance: "none",
              isHostAttested: true,
              promotionAllowed: false,
              sourceRunId: "jaz-test-unpromoted",
              suite: "meta-optimize",
              treatmentPassRate: 0.5,
            },
            storePath,
            tmpDir
          );
          expect(rejected.staged).toBe(false);

          // Operator approval promotes it cleanly into selectPromptGuardrailsForTask
          const handle = await openSharedQueueSession(tmpDir, storePath);
          try {
            await curateOpsProposalOnSession(
              handle.session,
              "jaz-op-tok",
              "approved",
              {
                note: "approved in jaz-eval stage-7 test",
                proposalId: staged0?.proposalId ?? "",
              }
            );
            const hits = await selectPromptGuardrailsForTask(
              handle.session.database,
              "meta-optimize calc_billing_net",
              4
            );
            expect(hits.some((h) => h.id === staged0?.memoryId)).toBe(true);
          } finally {
            handle.close();
          }
        } finally {
          rmSync(tmpDir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 2 } }
  );
});
