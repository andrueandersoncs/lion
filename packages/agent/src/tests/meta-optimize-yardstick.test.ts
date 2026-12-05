import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { createBudgetPool } from "../governance.ts";
import { createAgentHost, type ModelAdapter } from "../runtime.ts";

const intRange = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("DuoDiscover Stage 2B: multi-fidelity per-category yardstick screening inside metaOptimize", () => {
  it.effect.prop(
    "prunes weak candidates on a validated per-category yardstick before full train/held-out LLM calls while preserving CoW held-out promotion gating and bypassing untested or short-budget runs",
    {
      offset: intRange(1, 30),
      xVal: intRange(1, 50),
    },
    ({ offset, xVal }) =>
      Effect.promise(async () => {
        const expected = String(xVal + offset);
        let fullEvalCallsForWeak = 0;
        let fullEvalCallsForStrong = 0;

        const solverModel: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              const prompt = req.systemPrompt ?? "";
              const user = req.messages[0]?.content ?? "";
              const isYardstick = user.startsWith("YARDSTICK:");
              const isHeldOut = user.startsWith("HELDOUT:");
              const isTrain = user.startsWith("TRAIN:");

              if (prompt.includes("WEAK_CAND")) {
                if (isTrain || isHeldOut) {
                  fullEvalCallsForWeak += 1;
                }
                return {
                  text: "WRONG_WEAK",
                  usage: {
                    cachedTokens: 0,
                    completionTokens: 50,
                    promptTokens: 100,
                  },
                };
              }

              if (prompt.includes("OVERFIT_YARDSTICK_CAND")) {
                // Passes yardstick, fails held-out -> CoW held-out gate MUST still reject it!
                return {
                  text: isYardstick || isTrain ? expected : "WRONG_HELDOUT",
                  usage: {
                    cachedTokens: 0,
                    completionTokens: 50,
                    promptTokens: 100,
                  },
                };
              }

              if (prompt.includes("STRONG_CAND")) {
                if (isTrain || isHeldOut) {
                  fullEvalCallsForStrong += 1;
                }
                return {
                  text: expected,
                  usage: {
                    cachedTokens: 0,
                    completionTokens: 50,
                    promptTokens: 100,
                  },
                };
              }

              // Baseline passes held-out only (1/1), fails train (0/1).
              return {
                text: isHeldOut ? expected : "BASELINE_FAIL",
                usage: {
                  cachedTokens: 0,
                  completionTokens: 50,
                  promptTokens: 100,
                },
              };
            }),
          summarize: () => Effect.succeed("summary"),
        };

        const pricing = { cachedInput: 0.1, input: 1.0, output: 2.0 };
        const pool = createBudgetPool({ maxCalls: 200, maxCostUsd: 5.0 });
        const host = await Effect.runPromise(
          createAgentHost({
            budgetPool: pool,
            model: solverModel,
            pricingPerMillionTokens: pricing,
            systemPrompt: "BASELINE",
          })
        );

        const result = await host.metaOptimize({
          budgetPool: pool,
          heldOutTasks: [
            {
              evaluate: (r) => ({ passed: r.answer === expected }),
              id: "h1",
              task: `HELDOUT:${xVal}`,
            },
          ],
          maxIterations: 3,
          promote: true,
          proposeCandidate: ({ iteration }) => {
            if (iteration === 1) {
              return { id: "weak-1", prompt: "WEAK_CAND" };
            }
            if (iteration === 2) {
              return { id: "overfit-2", prompt: "OVERFIT_YARDSTICK_CAND" };
            }
            if (iteration === 3) {
              return { id: "strong-3", prompt: "STRONG_CAND" };
            }
            return null;
          },
          roundsPerTask: 2,
          trainTasks: [
            {
              evaluate: (r) => ({ passed: r.answer === expected }),
              id: "t1",
              task: `TRAIN:${xVal}`,
            },
            {
              evaluate: (r) => ({ passed: r.answer === expected }),
              id: "t2",
              task: `TRAIN:${xVal}`,
            },
          ],
          yardstick: {
            budgetTrueEvalEquivalents: 20,
            fidelityStatus: "validated",
            minPassRate: 1.0,
            targetCategory: "arithmetic",
            tasks: [
              {
                evaluate: (r) => ({ passed: r.answer === expected }),
                id: "y1",
                task: `YARDSTICK:${xVal}`,
              },
            ],
          },
        });

        // Weak candidate was pruned on the cheap yardstick: ZERO full train/held-out LLM calls!
        expect(fullEvalCallsForWeak).toBe(0);
        expect(result.iterations[0]?.yardstickPruned).toBe(true);
        expect(result.iterations[0]?.rejectedRegression).toBe(true);

        // Overfit candidate passed yardstick, but CoW held-out gate rejected regression!
        expect(result.iterations[1]?.yardstickPruned).toBeUndefined();
        expect(result.iterations[1]?.rejectedRegression).toBe(true);

        // Strong candidate passed yardstick AND full train + held-out -> promoted!
        expect(fullEvalCallsForStrong).toBeGreaterThan(0);
        expect(result.winningId).toBe("strong-3");
        expect(result.promoted).toBe(true);

        // Untested yardstick MUST bypass screening and run full evaluation (fail-closed).
        let callsWhenUntested = 0;
        const pool2 = createBudgetPool({ maxCalls: 100, maxCostUsd: 5.0 });
        const host2 = await Effect.runPromise(
          createAgentHost({
            budgetPool: pool2,
            model: {
              generate: (req) =>
                Effect.sync(() => {
                  const user = req.messages[0]?.content ?? "";
                  if (
                    (req.systemPrompt ?? "").includes("WEAK_CAND") &&
                    (user.startsWith("TRAIN:") || user.startsWith("HELDOUT:"))
                  ) {
                    callsWhenUntested += 1;
                  }
                  return {
                    text: "WRONG",
                    usage: {
                      cachedTokens: 0,
                      completionTokens: 20,
                      promptTokens: 50,
                    },
                  };
                }),
              summarize: () => Effect.succeed("summary"),
            },
            pricingPerMillionTokens: pricing,
            systemPrompt: "BASELINE",
          })
        );
        const bypassed = await host2.metaOptimize({
          budgetPool: pool2,
          heldOutTasks: [
            {
              evaluate: (r) => ({ passed: r.answer === expected }),
              id: "h1",
              task: `HELDOUT:${xVal}`,
            },
          ],
          maxIterations: 1,
          proposeCandidate: () => ({
            id: "weak-untested",
            prompt: "WEAK_CAND",
          }),
          trainTasks: [
            {
              evaluate: (r) => ({ passed: r.answer === expected }),
              id: "t1",
              task: `TRAIN:${xVal}`,
            },
          ],
          yardstick: {
            budgetTrueEvalEquivalents: 20,
            fidelityStatus: "untested",
            minPassRate: 1.0,
            targetCategory: "arithmetic",
            tasks: [
              {
                evaluate: (r) => ({ passed: r.answer === expected }),
                id: "y1",
                task: `YARDSTICK:${xVal}`,
              },
            ],
          },
        });
        expect(bypassed.iterations[0]?.yardstickPruned).toBeUndefined();
        expect(callsWhenUntested).toBeGreaterThan(0);
      }),
    { arbitrary: { runs: 6 } }
  );
});
