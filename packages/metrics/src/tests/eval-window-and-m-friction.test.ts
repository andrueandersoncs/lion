import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import type { AtifTrajectoryExport } from "@lionlang/agent/governance";
import { Arbitrary, Effect, Schema } from "effect";
import {
  extractAtifBounceTelemetry,
  parseAgyStreamJson,
} from "../agent-runner.ts";
import { evaluate, load, newDatabase } from "../lion.ts";
import { DEFAULT_MERGE_VALIDATE_CMD } from "../merge-queue-cli.ts";
import { recordAndCheckOpsSelfEval } from "../ops-conductor.ts";
import {
  computeRollingBaselineBps,
  detectEvalRegression,
  detectProcEvalRegression,
} from "../ops-kernel.ts";
import { CORE, REPOSITORY } from "../sources.ts";
import { buildWorkerPrompt } from "../worker-cli-helpers.ts";
import { classifyCommandFailureMode } from "../worker-procedure-kernel.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const slugArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,10}$/))
);

const FULL_QUALITY_BAR_CMD = `bun run fix && bun run extract --changed && ${DEFAULT_MERGE_VALIDATE_CMD} && bun run build`;

const STAGE_OUTPUT_CASES = [
  {
    expected: "command-retry",
    output: "Failed: @lionlang/core#typecheck\nerror TS2345: Type mismatch",
  },
  {
    expected: "command-retry",
    output:
      'Test Files  1 failed (1)\nerror: script "affected" exited with code 1',
  },
  {
    expected: "command-retry",
    output:
      'The model does not hold.\nerror: script "history" exited with code 1',
  },
  {
    expected: "command-retry",
    output: 'Failed: @lionlang/metrics#build\nerror: script "build" exited',
  },
  {
    expected: "policy-bounce",
    output:
      'Lion repo policy FAILED (1 violation)\nerror: script "policy" exited with code 1',
  },
  {
    expected: "extract-bounce",
    output:
      '[FAILED] specs/metrics/ops-kernel.lion.json\nerror: script "extract" exited with code 1',
  },
  {
    expected: "lint-bounce",
    output:
      'Formatter would have printed the following content\nerror: script "check" exited with code 1',
  },
] as const;

describe("rolling-window proc-eval regression detector and M-task bounce elimination", () => {
  it.prop(
    "computeRollingBaselineBps and detectProcEvalRegression suppress isolated/stagnant false alarms while preserving multi-failure, rolling-window, and quality sensitivity",
    [
      intBetween(-50, 10_000),
      intBetween(0, 10_000),
      intBetween(-10, 500),
      intBetween(0, 6),
      intBetween(0, 4),
      intBetween(0, 5),
      intBetween(0, 4),
      intBetween(-2, 5),
    ],
    ([
      baselineBps,
      currBps,
      tolBps,
      newFailures,
      minFailures,
      consecDrops,
      minConsecDrops,
      winCount,
    ]) => {
      const avg = computeRollingBaselineBps(baselineBps, winCount);
      if (baselineBps <= 0 || winCount <= 0) {
        expect(avg).toBe(0);
      } else {
        expect(avg).toBe(
          Math.floor((baselineBps + Math.floor(winCount / 2)) / winCount)
        );
      }

      const qualityReg = detectEvalRegression(baselineBps, currBps, tolBps);
      const expectedDrop =
        baselineBps > 0 && tolBps >= 0 && currBps + tolBps < baselineBps;
      expect(qualityReg).toBe(expectedDrop);

      const procReg = detectProcEvalRegression(
        baselineBps,
        currBps,
        tolBps,
        newFailures,
        minFailures,
        consecDrops,
        minConsecDrops
      );
      const expectedProc =
        expectedDrop &&
        minFailures > 0 &&
        minConsecDrops > 0 &&
        newFailures > 0 &&
        (newFailures >= minFailures || consecDrops >= minConsecDrops);
      expect(procReg).toBe(expectedProc);

      // Single isolated failure under multi-failure & rolling-window gates never fires
      if (
        minFailures >= 2 &&
        minConsecDrops >= 2 &&
        newFailures <= 1 &&
        consecDrops < minConsecDrops
      ) {
        expect(procReg).toBe(false);
      }
    }
  );

  it.effect.prop(
    "recordAndCheckOpsSelfEval eliminates production 1-failure false alarms (148->151->153), catches sustained/multi-failure drops, and preserves single-run quality sensitivity",
    {
      shaSeed: slugArb,
      tolBps: intBetween(40, 60),
    },
    ({ shaSeed, tolBps }) =>
      Effect.promise(async () => {
        const dir = mkdtempSync(join(tmpdir(), "lion-eval-win-"));
        const storePath = join(dir, ".cache/project-db.sqlite");
        try {
          // Replay exact production healthy baseline: 135 -> 142 -> 148 (8 failures)
          await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}01`,
            89.53,
            94.07,
            135,
            tolBps,
            false,
            8
          );
          await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}02`,
            89.53,
            94.37,
            142,
            tolBps,
            false,
            8
          );
          await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}03`,
            89.53,
            94.59,
            148,
            tolBps,
            false,
            8
          );

          // Production false-alarm #1: 148 -> 151 (+1 failure, 94.59% -> 94.04%)
          const singleFail1 = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}04`,
            89.53,
            94.04,
            151,
            tolBps,
            false,
            9
          );
          expect(singleFail1.regressionDetected).toBe(false);
          expect(singleFail1.procNewFailures).toBe(1);

          // Production false-alarm #2: 151 -> 153 (+1 failure, 94.04% -> 93.46%)
          const singleFail2 = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}05`,
            89.54,
            93.46,
            153,
            tolBps,
            false,
            10
          );
          expect(singleFail2.regressionDetected).toBe(false);
          expect(singleFail2.procConsecutiveDrops).toBe(1);

          // Stagnant check (no new failures): never re-fires
          const stagnant = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}06`,
            89.55,
            93.46,
            153,
            tolBps,
            false,
            10
          );
          expect(stagnant.regressionDetected).toBe(false);
          expect(stagnant.procNewFailures).toBe(0);

          // Genuine sustained 2nd consecutive rolling drop with another new failure -> fires!
          const sustained = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}07`,
            89.55,
            92.86,
            154,
            tolBps,
            false,
            11
          );
          expect(sustained.regressionDetected).toBe(true);
          expect(sustained.procConsecutiveDrops).toBe(2);
          expect(sustained.regressionSummary).toContain("streak=2");

          // DB reset (task count drops) resets baseline cleanly without false alarm
          const afterReset = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}08`,
            89.55,
            90.0,
            20,
            tolBps,
            false,
            2
          );
          expect(afterReset.regressionDetected).toBe(false);

          // Multi-failure burst (+2 failures in one cycle) fires immediately
          const burst = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}09`,
            89.55,
            81.82,
            22,
            tolBps,
            false,
            4
          );
          expect(burst.regressionDetected).toBe(true);
          expect(burst.procNewFailures).toBe(2);

          // Single-run Pareto quality drop still fires immediately even with 0 new proc failures!
          const qualityDrop = await recordAndCheckOpsSelfEval(
            dir,
            storePath,
            `${shaSeed}10`,
            88.5,
            81.82,
            22,
            tolBps,
            false,
            4
          );
          expect(qualityDrop.regressionDetected).toBe(true);
          expect(qualityDrop.regressionSummary).toContain(
            "Pareto health dropped"
          );
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 4 } }
  );

  it.prop(
    "classifyCommandFailureMode, parseAgyStreamJson, and extractAtifBounceTelemetry attribute compound && failures by actual failing stage without inflating lintBounces",
    [intBetween(0, STAGE_OUTPUT_CASES.length - 1), slugArb],
    ([caseIdx, slug]) => {
      const c = STAGE_OUTPUT_CASES[caseIdx];
      if (c === undefined) {
        return;
      }
      expect(classifyCommandFailureMode(FULL_QUALITY_BAR_CMD, c.output)).toBe(
        c.expected
      );

      // Verify AGY stream-json parser uses output-aware attribution
      const ndjson = JSON.stringify({
        event: "step_update",
        step_update: {
          state: "DONE",
          step_index: 7,
          step_type: "tool",
          tool_info: {
            name: "run_command",
            output: `${c.output}\nCommand exited with code 1`,
            parameters: { CommandLine: FULL_QUALITY_BAR_CMD },
          },
          tool_name: "run_command",
        },
      });
      const parsed = parseAgyStreamJson(ndjson, `rollout-${slug}`);
      expect(parsed.lintBounces).toBe(c.expected === "lint-bounce" ? 1 : 0);
      expect(parsed.policyBounces).toBe(c.expected === "policy-bounce" ? 1 : 0);
      expect(parsed.extractBounces).toBe(
        c.expected === "extract-bounce" ? 1 : 0
      );
      expect(parsed.retries).toBe(c.expected === "command-retry" ? 1 : 0);

      // Verify @lionlang/agent ATIF telemetry extractor matches identically
      const atif: AtifTrajectoryExport = {
        compactions: [],
        failedActs: [],
        reasoningTraces: [],
        schemaVersion: "ATIF-v1.6",
        steps: [
          {
            content: "",
            role: "assistant",
            seq: 1,
            tokens: 0,
            toolCalls: [
              {
                args: { command: FULL_QUALITY_BAR_CMD },
                id: "call-1",
                tool: "shell-exec",
              },
            ],
          },
          {
            content: `${c.output}\n[exit 1, 0.2s]`,
            role: "tool",
            seq: 2,
            tokens: 0,
            toolResult: {
              callId: "call-1",
              status: "ok",
              tool: "shell-exec",
            },
          },
        ],
        subagentRuns: [],
        systemPrompts: [],
        toolOutputSpills: [],
        usage: [],
      };
      const tele = extractAtifBounceTelemetry(atif, `atif-${slug}`);
      expect(tele.lintBounces).toBe(c.expected === "lint-bounce" ? 1 : 0);
      expect(tele.policyBounces).toBe(c.expected === "policy-bounce" ? 1 : 0);
      expect(tele.extractBounces).toBe(c.expected === "extract-bounce" ? 1 : 0);
      expect(tele.retries).toBe(c.expected === "command-retry" ? 1 : 0);
    }
  );

  it.prop(
    "buildWorkerPrompt places bun run fix before DEFAULT_MERGE_VALIDATE_CMD and injects Spec DSL guardrails for M/L/P-N tasks",
    [slugArb, intBetween(1, 5), Schema.Literals(["S", "M", "L", "P-N"])],
    ([slug, epoch, mag]) => {
      const fastPrompt = buildWorkerPrompt(
        `task-${slug}`,
        `Implement ${slug}`,
        "worker-1",
        epoch,
        `worker/task-${slug}-e${epoch}`,
        mag
      );
      expect(fastPrompt).toContain(
        "bun run extract --check && bun run typecheck"
      );
      const prompt = buildWorkerPrompt(
        `task-${slug}`,
        `Implement ${slug}`,
        "worker-1",
        epoch,
        `worker/task-${slug}-e${epoch}`,
        mag,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        true
      );
      expect(prompt).toContain(DEFAULT_MERGE_VALIDATE_CMD);
      expect(prompt).toContain(
        `bun run fix && bun run extract --changed && ${DEFAULT_MERGE_VALIDATE_CMD}`
      );
      const fixIdx = prompt.indexOf("bun run fix");
      const checkIdx = prompt.indexOf("bun run check");
      expect(fixIdx).toBeGreaterThan(-1);
      expect(checkIdx).toBeGreaterThan(fixIdx);
      if (mag === "M" || mag === "L" || mag === "P-N") {
        expect(prompt).toContain("Spec DSL & lint guardrails");
        expect(prompt).toContain("cyclomatic complexity <= 14");
      }
    }
  );

  it.effect.prop(
    "TLA+ rolling-window self-eval protocol satisfies proof/invariant, catches single-failure false-alarm bug via proof/bmc, proves alarm liveness under wf, and passes proof/refines",
    {
      minDrops: intBetween(2, 3),
    },
    ({ minDrops }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const program = [
          "begin",
          [
            "define",
            "evalInv",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", ["quote", "streak"]], 0],
                    ["=", ["object/get", "s", ["quote", "alarm"]], 0],
                    ["=", ["object/get", "s", ["quote", "falseAlarm"]], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "streak"]],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", ["quote", "streak"]],
                      minDrops,
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", ["quote", "alarm"]],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", ["quote", "alarm"]],
                      1,
                    ],
                    ["=", ["object/get", "s", ["quote", "falseAlarm"]], 0],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    // Isolated single failure below minDrops: increments streak, no alarm
                    [
                      "and",
                      [
                        "number/lessThan",
                        ["object/get", "s", ["quote", "streak"]],
                        minDrops - 1,
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "streak"]],
                        [
                          "number/add",
                          ["object/get", "s", ["quote", "streak"]],
                          1,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "alarm"]],
                        ["object/get", "s", ["quote", "alarm"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "falseAlarm"]],
                        ["object/get", "s", ["quote", "falseAlarm"]],
                      ],
                    ],
                    // Sustained rolling-window drop reaches minDrops: raises valid alarm
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s", ["quote", "streak"]],
                        minDrops - 1,
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "streak"]],
                        minDrops,
                      ],
                      ["=", ["object/get", "s2", ["quote", "alarm"]], 1],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "falseAlarm"]],
                        ["object/get", "s", ["quote", "falseAlarm"]],
                      ],
                    ],
                    // Multi-failure burst or Pareto quality drop: raises valid alarm immediately
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", ["quote", "streak"]],
                        ["object/get", "s", ["quote", "streak"]],
                      ],
                      ["=", ["object/get", "s2", ["quote", "alarm"]], 1],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "falseAlarm"]],
                        ["object/get", "s", ["quote", "falseAlarm"]],
                      ],
                    ],
                    // Healthy recovery resets streak
                    [
                      "and",
                      ["=", ["object/get", "s2", ["quote", "streak"]], 0],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "alarm"]],
                        ["object/get", "s", ["quote", "alarm"]],
                      ],
                      [
                        "=",
                        ["object/get", "s2", ["quote", "falseAlarm"]],
                        ["object/get", "s", ["quote", "falseAlarm"]],
                      ],
                    ],
                  ],
                ],
                vars: {
                  alarm: "value/integer?",
                  falseAlarm: "value/integer?",
                  streak: "value/integer?",
                },
              },
            ],
          ],
          // Injected-bug BMC: naive detector fires alarm on isolated 1st failure (falseAlarm=1)
          [
            "define",
            "evalBugBmc",
            [
              "proof/bmc",
              {
                bound: 3,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", ["quote", "streak"]], 0],
                    ["=", ["object/get", "s", ["quote", "falseAlarm"]], 0],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["=", ["object/get", "s", ["quote", "streak"]], 0],
                    ["=", ["object/get", "s2", ["quote", "streak"]], 1],
                    ["=", ["object/get", "s2", ["quote", "falseAlarm"]], 1],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  ["=", ["object/get", "s", ["quote", "falseAlarm"]], 0],
                ],
                vars: {
                  falseAlarm: "value/integer?",
                  streak: "value/integer?",
                },
              },
            ],
          ],
          // Concrete transition function [streak, alarm] for liveness + refinement
          [
            "define",
            "concreteStep",
            [
              "lambda",
              ["s", "act"],
              [
                "begin",
                ["define", "st", ["array/at", "s", 0]],
                ["define", "al", ["array/at", "s", 1]],
                [
                  "cond",
                  [["=", "act", ["quote", "stutter"]], "s"],
                  [
                    [
                      "and",
                      ["=", "act", ["quote", "degradedTick"]],
                      ["=", "al", 0],
                      ["number/lessThan", "st", minDrops - 1],
                    ],
                    ["array/make", ["number/add", "st", 1], 0],
                  ],
                  [
                    [
                      "and",
                      ["=", "act", ["quote", "degradedTick"]],
                      ["=", "al", 0],
                      ["=", "st", minDrops - 1],
                    ],
                    ["array/make", minDrops, 1],
                  ],
                  [
                    [
                      "and",
                      ["=", "act", ["quote", "qualityOrBurstDrop"]],
                      ["=", "al", 0],
                    ],
                    ["array/make", "st", 1],
                  ],
                  ["else", null],
                ],
              ],
            ],
          ],
          [
            "define",
            "evalLive",
            [
              "proof/liveness",
              {
                actions: [
                  "array/make",
                  ["quote", "stutter"],
                  ["quote", "degradedTick"],
                  ["quote", "qualityOrBurstDrop"],
                ],
                init: ["array/make", ["array/make", 0, 0]],
                p: ["lambda", ["s"], ["=", ["array/at", "s", 1], 0]],
                q: ["lambda", ["s"], ["=", ["array/at", "s", 1], 1]],
                step: "concreteStep",
                wf: ["array/make", ["quote", "degradedTick"]],
              },
            ],
          ],
          [
            "define",
            "absStep",
            [
              "lambda",
              ["a", "act"],
              [
                "cond",
                [["=", "act", ["quote", "stutter"]], "a"],
                [
                  ["and", ["=", "act", ["quote", "raiseAlarm"]], ["=", "a", 0]],
                  1,
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "evalRef",
            [
              "proof/refines",
              {
                abstract: {
                  actions: [
                    "array/make",
                    ["quote", "stutter"],
                    ["quote", "raiseAlarm"],
                  ],
                  init: ["array/make", 0],
                  step: "absStep",
                },
                concrete: {
                  actions: [
                    "array/make",
                    ["quote", "stutter"],
                    ["quote", "degradedTick"],
                    ["quote", "qualityOrBurstDrop"],
                  ],
                  init: ["array/make", ["array/make", 0, 0]],
                  step: "concreteStep",
                },
                map: ["lambda", ["s"], ["array/at", "s", 1]],
              },
            ],
          ],
          {
            bmcBugProved: ["object/get", "evalBugBmc", ["quote", "proved"]],
            invProved: ["object/get", "evalInv", ["quote", "proved"]],
            invValid: [
              "proof/valid?",
              ["object/get", "evalInv", ["quote", "proof"]],
            ],
            liveProved: ["object/get", "evalLive", ["quote", "proved"]],
            liveValid: ["proof/valid?", "evalLive"],
            refProved: ["object/get", "evalRef", ["quote", "proved"]],
            refValid: ["proof/valid?", "evalRef"],
          },
        ];
        const outcome = yield* evaluate(lion, program, {
          database: newDatabase(lion),
        });
        expect(outcome).toMatchObject({ ok: true });
        const out = (outcome.ok ? outcome.value : {}) as Record<
          string,
          unknown
        >;
        expect(out.invProved).toBe(true);
        expect(out.invValid).toBe(true);
        expect(out.bmcBugProved).toBe(false);
        expect(out.liveProved).toBe(true);
        expect(out.liveValid).toBe(true);
        expect(out.refProved).toBe(true);
        expect(out.refValid).toBe(true);
      }),
    { arbitrary: { runs: 2 } }
  );
});
