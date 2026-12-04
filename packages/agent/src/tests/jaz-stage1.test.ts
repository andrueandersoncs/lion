import { describe, expect, it } from "@effect/vitest";
import { isCatchable } from "@lionlang/core/errors/evaluation";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  BlackboardWriteConflictError,
  BudgetPoolExhaustedError,
  composeHookEffects,
  createBudgetPool,
  HookAbortError,
  type HookEffect,
  InvalidEffectError,
  LLMResponseConflictError,
  ModelPricingUnavailableError,
  RecursionLimitError,
  ReturnValidationError,
  ReturnValueConflictError,
  renderStructuredInput,
} from "../governance.ts";
import {
  createRecordingModelAdapter,
  createReplayModelAdapter,
  DEFAULT_AGENT_SYSTEM_PROMPT,
  ReplayDriftError,
  toModelPrompt,
} from "../models.ts";
import {
  createAgentHook,
  createAgentHost,
  createMemoryWorkspace,
  type ModelAdapter,
  makeAgentBindings,
} from "../runtime.ts";

const safeWord = Arbitrary.schema(
  Schema.String.check(
    Schema.isMinLength(5),
    Schema.isMaxLength(16),
    Schema.isPattern(/^[A-Za-z0-9_-]+$/)
  )
);

const smallInt = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("@lionlang/agent JAZ Stage-1 properties", () => {
  it.effect.prop(
    "enforces shared tree-wide BudgetPool caps, fail-closed unknown pricing, uncatchable steers aborts, and tail-only budget/context warnings",
    {
      maxCalls: smallInt(2, 3),
      promptTokens: smallInt(500, 2000),
      token: safeWord,
    },
    ({ maxCalls, promptTokens, token }) =>
      Effect.promise(async () => {
        // 1. Fail-closed unknown pricing when maxCostUsd is active.
        const costPool = createBudgetPool({ maxCostUsd: 0.05 });
        const unpricedHost = await Effect.runPromise(
          createAgentHost({
            budgetPool: costPool,
            model: {
              generate: () => Effect.succeed({ text: "should-not-run" }),
              summarize: () => Effect.succeed("sum"),
            },
            workspace: createMemoryWorkspace(),
          })
        );
        let pricingErr: unknown;
        try {
          await unpricedHost.submitUserMessage(`check ${token}`);
        } catch (err) {
          pricingErr = err;
        }
        expect(pricingErr).toBeInstanceOf(ModelPricingUnavailableError);
        expect(isCatchable(pricingErr)).toBe(false);

        // 2. Shared BudgetPool across parent + subagent with tail-only warnings (never byte-0 instructions).
        const sharedPool = createBudgetPool({
          maxCalls,
          maxCostUsd: 1,
          warnCallsRemaining: 1,
          warningText: "Wrap up soon.",
        });
        const capturedPrompts: {
          readonly instructions?: string;
          readonly tailText: string;
        }[] = [];

        const model: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              const built = toModelPrompt(req, {
                provider: "subq",
                systemPrompt: DEFAULT_AGENT_SYSTEM_PROMPT,
              });
              capturedPrompts.push({
                ...(built.instructions === undefined
                  ? {}
                  : { instructions: built.instructions }),
                tailText: built.messages
                  .map((m) =>
                    typeof m.content === "string"
                      ? m.content
                      : JSON.stringify(m.content)
                  )
                  .join("\n"),
              });
              return {
                model: "test-priced",
                text: `ok:${token}:${req.turnSeq}`,
                usage: {
                  cachedTokens: 0,
                  completionTokens: 100,
                  promptTokens,
                  reasoningTokens: 0,
                },
              };
            }),
          summarize: () => Effect.succeed("sum"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            autoCompactMode: "overflow_only",
            budgetPool: sharedPool,
            contextWindow: 10,
            contextWindowWarnFraction: 0.2,
            model,
            pricingPerMillionTokens: {
              cachedInput: 0.01,
              input: 0.1,
              output: 0.5,
            },
            workspace: createMemoryWorkspace(),
          })
        );

        // Consume calls across parent + forked child until reaching maxCalls.
        await host.submitUserMessage(`parent turn ${token}`);
        const { host: child } = await host.forkSubagent("child-budget");
        for (let i = 1; i < maxCalls; i += 1) {
          await child.submitUserMessage(`child turn ${i} ${token}`);
        }
        expect(sharedPool.getSnapshot().usedCalls).toBe(maxCalls);

        // Tail warnings appeared strictly in tail messages, NEVER in byte-0 instructions.
        expect(capturedPrompts.length).toBe(maxCalls);
        for (const p of capturedPrompts) {
          expect(p.instructions?.includes("[budget-warning]")).toBe(false);
          expect(p.instructions?.includes("[context-warning]")).toBe(false);
        }
        const lastPrompt = capturedPrompts.at(-1);
        expect(lastPrompt?.tailText).toContain("[budget-warning]");
        expect(lastPrompt?.tailText).toContain("[context-warning]");

        // Next call anywhere in the tree MUST fail with uncatchable BudgetPoolExhaustedError.
        let exhaustedErr: unknown;
        try {
          await host.submitUserMessage("over budget");
        } catch (err) {
          exhaustedErr = err;
        }
        expect(exhaustedErr).toBeInstanceOf(BudgetPoolExhaustedError);
        expect(isCatchable(exhaustedErr)).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "enforces active declarative max_tool_steps per user turn and fail-closed RecursionLimit maxDepth across subagents",
    {
      maxDepth: smallInt(1, 2),
      maxToolSteps: smallInt(1, 3),
      word: safeWord,
    },
    ({ maxDepth, maxToolSteps, word }) =>
      Effect.promise(async () => {
        let executedReads = 0;
        const baseWs = createMemoryWorkspace({ "note.txt": word });
        const trackedWs = {
          ...baseWs,
          readFile: (path: string) =>
            Effect.suspend(() => {
              executedReads += 1;
              return baseWs.readFile(path);
            }),
        };

        let inferCount = 0;
        const loopingModel: ModelAdapter = {
          generate: () => {
            inferCount += 1;
            if (inferCount <= maxToolSteps + 2) {
              return Effect.succeed({
                toolCalls: [
                  {
                    args: { path: "note.txt" },
                    id: `loop_${inferCount}`,
                    tool: "read-file",
                  },
                ],
              });
            }
            return Effect.succeed({ text: "finished" });
          },
          summarize: () => Effect.succeed("sum"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            maxDepth,
            maxToolSteps,
            model: loopingModel,
            workspace: trackedWs,
          })
        );

        // Turn 1: model keeps requesting read-file; declarative max_tool_steps stops it at exact cap.
        const turn1 = await host.submitUserMessage(`read ${word}`);
        expect(executedReads).toBe(maxToolSteps);
        expect(
          turn1.unsafeTools.some((u) => u.reason.includes("max_tool_steps"))
        ).toBe(true);

        // Turn 2: fresh user turn resets turn_tool_step_count cleanly (prior blocked tool does not wake up).
        const turn2Model: ModelAdapter = {
          generate: () => Effect.succeed({ text: `clean:${word}` }),
          summarize: () => Effect.succeed("sum"),
        };
        const { host: depthRoot } = await host.forkSubagent({
          maxDepth,
          model: turn2Model,
          name: "depth-root",
        });
        // Depth starts at 1 on forked child from depth 0; descend until depth === maxDepth.
        let cursor = depthRoot;
        for (let d = 1; d < maxDepth; d += 1) {
          const res = await cursor.invokeSubagent({
            model: turn2Model,
            task: `nested level ${d}`,
          });
          expect(res.ok).toBe(true);
          expect(res.depth).toBe(d + 1);
          const nextFork = await cursor.forkSubagent({
            maxDepth,
            model: turn2Model,
            name: `lvl-${d + 1}`,
          });
          cursor = nextFork.host;
        }

        // One level past maxDepth MUST throw uncatchable RecursionLimitError.
        let depthErr: unknown;
        try {
          await cursor.invokeSubagent({
            model: turn2Model,
            task: "too deep",
          });
        } catch (err) {
          depthErr = err;
        }
        expect(depthErr).toBeInstanceOf(RecursionLimitError);
        expect(isCatchable(depthErr)).toBe(false);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "composes HookEffects order-independently with abort>raise>return>continue precedence, conflict detection, and live hook spans",
    {
      msgA: safeWord,
      msgB: safeWord,
      reason: safeWord,
    },
    ({ msgA, msgB, reason }) =>
      Effect.promise(async () => {
        const effects: readonly HookEffect[] = [
          { content: `tail:${msgA}`, kind: "add-tail-message" },
          { content: `tail:${msgB}`, kind: "add-tail-message" },
          { key: "k1", kind: "blackboard-write", value: msgA },
          { key: "k2", kind: "blackboard-write", value: msgB },
          {
            kind: "supply-llm-response",
            response: { text: `supplied:${msgA}` },
          },
        ];
        const forward = composeHookEffects("LLMQueryEnter", effects);
        const reversed = composeHookEffects(
          "LLMQueryEnter",
          [...effects].reverse()
        );
        expect(forward).toEqual(reversed);
        expect(forward.precedenceRank).toBe(2);

        // Precedence: abort (4) > raise (3) > supply/return (2) > continue (1), invariant to order.
        const withRaiseAndAbort: readonly HookEffect[] = [
          { kind: "supply-llm-response", response: { text: "x" } },
          { error: new Error("boom"), kind: "raise" },
          { fatal: true, kind: "abort", reason },
        ];
        const c1 = composeHookEffects("LLMQueryEnter", withRaiseAndAbort);
        const c2 = composeHookEffects(
          "LLMQueryEnter",
          [...withRaiseAndAbort].reverse()
        );
        expect(c1).toEqual(c2);
        expect(c1.precedenceRank).toBe(4);
        expect(c1.abort).toEqual({ fatal: true, reason });

        // Out-of-stage effect -> InvalidEffectError.
        expect(() =>
          composeHookEffects("LLMQueryExit", [
            { kind: "supply-llm-response", response: { text: "bad" } },
          ])
        ).toThrow(InvalidEffectError);

        // Divergent supplies -> ReturnValueConflictError.
        expect(() =>
          composeHookEffects("LLMQueryEnter", [
            { kind: "supply-llm-response", response: { text: "one" } },
            { kind: "supply-llm-response", response: { text: "two" } },
          ])
        ).toThrow(ReturnValueConflictError);

        // Divergent LLM field edits -> LLMResponseConflictError.
        expect(() =>
          composeHookEffects("LLMQueryComplete", [
            { kind: "modify-llm-response", patch: { text: "a" } },
            { kind: "modify-llm-response", patch: { text: "b" } },
          ])
        ).toThrow(LLMResponseConflictError);

        // Divergent blackboard writes -> BlackboardWriteConflictError.
        expect(() =>
          composeHookEffects("LLMQueryEnter", [
            { key: "shared", kind: "blackboard-write", value: 1 },
            { key: "shared", kind: "blackboard-write", value: 2 },
          ])
        ).toThrow(BlackboardWriteConflictError);

        // Live AgentHook span integration: tail injection + response patch + fatal abort.
        let sawTail = false;
        const patchedHost = await Effect.runPromise(
          createAgentHost({
            hooks: [
              createAgentHook("tail-injector", (ctx) =>
                ctx.stage === "LLMQueryEnter"
                  ? { content: `hook:${msgA}`, kind: "add-tail-message" }
                  : undefined
              ),
              createAgentHook("response-patcher", (ctx) =>
                ctx.stage === "LLMQueryComplete"
                  ? {
                      kind: "modify-llm-response",
                      patch: { text: `patched:${msgB}` },
                    }
                  : undefined
              ),
            ],
            model: {
              generate: (req) =>
                Effect.sync(() => {
                  sawTail = (req.tailWarnings ?? []).includes(`hook:${msgA}`);
                  return { text: "original" };
                }),
              summarize: () => Effect.succeed("sum"),
            },
            workspace: createMemoryWorkspace(),
          })
        );
        const turn = await patchedHost.submitUserMessage("hello hooks");
        expect(sawTail).toBe(true);
        expect(turn.assistantMessages[0]?.content).toBe(`patched:${msgB}`);

        const abortHost = await Effect.runPromise(
          createAgentHost({
            hooks: [
              createAgentHook("hard-stopper", (ctx) =>
                ctx.stage === "LLMQueryEnter"
                  ? { fatal: true, kind: "abort", reason }
                  : undefined
              ),
            ],
            model: {
              generate: () => Effect.succeed({ text: "unreachable" }),
              summarize: () => Effect.succeed("sum"),
            },
            workspace: createMemoryWorkspace(),
          })
        );
        let abortErr: unknown;
        try {
          await abortHost.submitUserMessage("trigger abort");
        } catch (err) {
          abortErr = err;
        }
        expect(abortErr).toBeInstanceOf(HookAbortError);
        expect(isCatchable(abortErr)).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "enforces Lion returnSchema validation with bounded retries, ReturnValidationError on exhaustion, and rejectFinishOnUnobservedOutput",
    {
      answer: safeWord,
      score: smallInt(1, 100),
    },
    ({ answer, score }) =>
      Effect.promise(async () => {
        const schema = {
          answer: "value/string?",
          score: "value/integer?",
        };

        // 1. Model fails attempt 1, sees [return-schema-error] feedback, succeeds on attempt 2.
        let calls = 0;
        let sawSchemaFeedback = false;
        const recoveringHost = await Effect.runPromise(
          createAgentHost({
            maxReturnValidationRetries: 2,
            model: {
              generate: (req) =>
                Effect.sync(() => {
                  calls += 1;
                  if (calls === 1) {
                    return { text: "not valid json" };
                  }
                  sawSchemaFeedback = req.messages.some((m) =>
                    m.content.includes("[return-schema-error]")
                  );
                  return { text: JSON.stringify({ answer, score }) };
                }),
              summarize: () => Effect.succeed("sum"),
            },
            returnSchema: schema,
            workspace: createMemoryWorkspace(),
          })
        );
        const recovered = await recoveringHost.submitUserMessage("return json");
        expect(calls).toBe(2);
        expect(sawSchemaFeedback).toBe(true);
        expect(
          JSON.parse(recovered.assistantMessages.at(-1)?.content ?? "{}")
        ).toEqual({
          answer,
          score,
        });

        // 2. Exhausting retries throws ReturnValidationError.
        const alwaysBadHost = await Effect.runPromise(
          createAgentHost({
            maxReturnValidationRetries: 1,
            model: {
              generate: () => Effect.succeed({ text: '{"wrong":true}' }),
              summarize: () => Effect.succeed("sum"),
            },
            returnSchema: schema,
            workspace: createMemoryWorkspace(),
          })
        );
        let validationErr: unknown;
        try {
          await alwaysBadHost.submitUserMessage("fail schema");
        } catch (err) {
          validationErr = err;
        }
        expect(validationErr).toBeInstanceOf(ReturnValidationError);

        // 3. rejectFinishOnUnobservedOutput strips premature completion text alongside pending tool calls.
        let obsCalls = 0;
        const obsHost = await Effect.runPromise(
          createAgentHost({
            model: {
              generate: (req) =>
                Effect.sync(() => {
                  obsCalls += 1;
                  if (obsCalls === 1) {
                    return {
                      text: "PREMATURE_FINISH_BEFORE_OBSERVING",
                      toolCalls: [
                        {
                          args: { path: "f.txt" },
                          id: "obs1",
                          tool: "read-file",
                        },
                      ],
                    };
                  }
                  const toolMsg = req.messages.find((m) => m.role === "tool");
                  return { text: `observed:${toolMsg?.content ?? ""}` };
                }),
              summarize: () => Effect.succeed("sum"),
            },
            rejectFinishOnUnobservedOutput: true,
            workspace: createMemoryWorkspace({ "f.txt": answer }),
          })
        );
        const obsTurn = await obsHost.submitUserMessage("read f.txt");
        expect(obsCalls).toBe(2);
        expect(
          obsTurn.assistantMessages.some((m) =>
            m.content.includes("PREMATURE_FINISH_BEFORE_OBSERVING")
          )
        ).toBe(false);
        expect(obsTurn.assistantMessages.at(-1)?.content).toBe(
          `observed:${answer}`
        );
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "reifies system_prompt, tool_schema, and turn_history for lion-eval and redacts secrets in bounded renderStructuredInput",
    {
      customPrompt: safeWord,
      secretVal: safeWord,
      visibleVal: safeWord,
    },
    ({ customPrompt, secretVal, visibleVal }) =>
      Effect.promise(async () => {
        const rendered = renderStructuredInput(
          {
            API_KEY: secretVal,
            auth_token: secretVal,
            db_password: secretVal,
            deep: { a: { b: { c: { d: visibleVal } } } },
            payload: visibleVal,
          },
          { maxChars: 400, maxDepth: 3 }
        );
        expect(rendered.length).toBeLessThanOrEqual(400);
        expect(rendered).toContain(visibleVal);
        expect(rendered).not.toContain(secretVal);
        expect(rendered).toContain("[REDACTED]");

        const promptText = `System instructions: ${customPrompt}`;
        let step = 0;
        const host = await Effect.runPromise(
          createAgentHost({
            model: {
              generate: () => {
                step += 1;
                if (step === 1) {
                  return Effect.succeed({
                    toolCalls: [
                      {
                        args: {
                          programJson: JSON.stringify([
                            "find",
                            "?c",
                            ["system_prompt", 0, "?c"],
                          ]),
                        },
                        id: "sp_1",
                        tool: "lion-eval",
                      },
                    ],
                  });
                }
                return Effect.succeed({ text: "inspected" });
              },
              summarize: () => Effect.succeed("sum"),
            },
            systemPrompt: promptText,
            workspace: createMemoryWorkspace(),
          })
        );

        await host.submitUserMessage("inspect yourself");

        const spRows = host.queryMemory([
          "query",
          ["system_prompt", "?epoch", "?content"],
        ]);
        expect(spRows.ok).toBe(true);
        expect(spRows.value).toEqual([{ content: promptText, epoch: 0 }]);

        const schemaRows = host.queryMemory([
          "find",
          "?name",
          ["tool_schema", "?name", "?_", "?_"],
        ]);
        expect(schemaRows.ok).toBe(true);
        const toolNames = schemaRows.value as readonly string[];
        expect(toolNames).toContain("subagent-invoke");
        expect(toolNames).toContain("lion-eval");

        const historyRows = host.queryMemory([
          "query",
          [
            "turn_history",
            "?seq",
            "?role",
            "?content",
            "?tokens",
            "?tool_count",
          ],
          { order: "seq" },
        ]);
        expect(historyRows.ok).toBe(true);
        const turns = historyRows.value as readonly {
          readonly role: string;
          readonly tool_count: number;
        }[];
        expect(turns[0]?.role).toBe("user");
        expect(turns[0]?.tool_count).toBe(1);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "supports model-callable subagent-invoke and outer-package agent/invoke over isolated CoW forks with persisted helpers, trajectory capture, and safeStdlib isolation",
    {
      factor: smallInt(2, 9),
      value: smallInt(3, 25),
    },
    ({ factor, value }) =>
      Effect.promise(async () => {
        const helperDef = [
          "define",
          "scale-val",
          ["lambda", ["x"], ["number/multiply", "x", factor]],
          { persist: true },
        ];

        // Child model evaluates the persisted helper via lion-eval and returns the exact value.
        let calls = 0;
        const model: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              calls += 1;
              const toolMsg = req.messages
                .filter((m) => m.role === "tool")
                .at(-1);
              if (toolMsg !== undefined) {
                if (toolMsg.toolName === "lion-eval") {
                  const parsed = JSON.parse(toolMsg.content) as {
                    readonly value?: number;
                  };
                  return { text: String(parsed.value ?? 0) };
                }
                return { text: `parent-got:${toolMsg.content}` };
              }
              const lastUser = req.messages
                .filter((m) => m.role === "user")
                .at(-1)?.content;
              if (lastUser?.startsWith("delegate:")) {
                return {
                  toolCalls: [
                    {
                      args: {
                        helperDefinitionsJson: JSON.stringify([helperDef]),
                        includeTrajectory: true,
                        inputsJson: JSON.stringify({
                          API_SECRET: "hidden-secret-value",
                          inputVal: value,
                        }),
                        instructions: "Child prompt verbatim",
                        maxSteps: 6,
                        returnSchemaJson: null,
                        task: `compute:${value}`,
                      },
                      id: "sub_call_1",
                      tool: "subagent-invoke",
                    },
                  ],
                };
              }
              if (lastUser?.startsWith("compute:")) {
                // Verify secret was redacted before child prompt saw it.
                expect(lastUser).not.toContain("hidden-secret-value");
                if (lastUser.includes("<structured_inputs>")) {
                  expect(lastUser).toContain("[REDACTED]");
                }
                return {
                  toolCalls: [
                    {
                      args: {
                        programJson: JSON.stringify(["scale-val", value]),
                      },
                      id: `child_eval_${calls}`,
                      tool: "lion-eval",
                    },
                  ],
                };
              }
              return { text: "fallback" };
            }),
          summarize: () => Effect.succeed("sum"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            maxDepth: 3,
            model,
            workspace: createMemoryWorkspace(),
          })
        );

        // Refinement contract remains formally certified with invoke_subagent, return_schema_retry, budget_abort.
        expect(host.verifyContract()).toEqual({ refines: true, valid: true });

        // 1. Model-callable subagent-invoke tool executes isolated CoW child + records subagent_run.
        const turn = await host.submitUserMessage(`delegate:${value}`);
        expect(turn.phase).toBe("idle");
        expect(turn.assistantMessages.at(-1)?.content).toContain(
          String(factor * value)
        );

        const subRuns = host.queryMemory([
          "query",
          [
            "subagent_run",
            "?id",
            "?parent_seq",
            "?depth",
            "?status",
            "?model",
            "?summary",
            "?traj",
          ],
        ]);
        expect(subRuns.ok).toBe(true);
        const runRows = subRuns.value as readonly {
          readonly depth: number;
          readonly summary: string;
        }[];
        expect(runRows.length).toBe(1);
        expect(runRows[0]?.depth).toBe(1);
        expect(runRows[0]?.summary).toBe(String(factor * value));

        // Parent journal remained isolated from child's persisted define.
        const isolated = host.queryMemory(["scale-val", value]);
        expect(isolated.ok).toBe(false);

        // 2. safeStdlib / queryMemory MUST NOT expose agent/invoke (zero @lionlang/core leakage).
        const coreLeak = host.queryMemory([
          "agent/invoke",
          { task: "should-fail" },
        ]);
        expect(coreLeak.ok).toBe(false);

        // 3. Outer-package makeAgentBindings exposes Effect-native agent/invoke to host-run Lion programs.
        const outerResult = (await Effect.runPromise(
          run(
            [
              "agent/invoke",
              {
                helperDefinitions: ["quote", [helperDef]],
                includeTrajectory: true,
                inputs: { API_SECRET: "hidden-secret-value", value },
                task: `compute:${value}`,
              },
            ],
            { ...stdlib, ...makeAgentBindings(host) }
          )
        )) as {
          readonly answer: string;
          readonly ok: boolean;
          readonly trajectory?: { readonly messages: readonly unknown[] };
        };
        expect(outerResult.ok).toBe(true);
        expect(outerResult.answer).toBe(String(factor * value));
        expect(outerResult.trajectory?.messages.length ?? 0).toBeGreaterThan(0);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "gates metaOptimize self-improvement with BudgetPool and held-out regression rejection while promoting generalizing Lion helpers",
    {
      bonus: smallInt(2, 12),
      seedInput: smallInt(5, 30),
    },
    ({ bonus, seedInput }) =>
      Effect.promise(async () => {
        const pool = createBudgetPool({ maxCalls: 40 });
        // Solver behavior depends on whether the child fork has `system_prompt` containing
        // "GENERALIZE" or "OVERFIT" and optionally uses persisted Lion helper `score-helper`.
        const solverModel: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              const userText =
                req.messages.filter((m) => m.role === "user").at(-1)?.content ??
                "";
              const isTrain = userText.includes("TRAIN");
              const toolMsg = req.messages
                .filter((m) => m.role === "tool")
                .at(-1);
              if (toolMsg === undefined) {
                return {
                  toolCalls: [
                    {
                      args: {
                        programJson: JSON.stringify([
                          "query",
                          ["system_prompt", "?e", "?c"],
                          { limit: 1, order: "-e" },
                        ]),
                      },
                      id: `sp_${req.turnSeq}`,
                      tool: "lion-eval",
                    },
                  ],
                };
              }
              const latestPrompt = toolMsg.content;
              if (latestPrompt.includes("OVERFIT")) {
                // Passes TRAIN, collapses on HELDOUT (JAZ AppWorld Run-5 scenario!).
                return { text: isTrain ? String(seedInput + bonus) : "WRONG" };
              }
              if (latestPrompt.includes("GENERALIZE")) {
                return { text: String(seedInput + bonus) };
              }
              // Baseline: fails TRAIN, passes HELDOUT.
              return {
                text: isTrain ? "BASELINE_FAIL" : String(seedInput + bonus),
              };
            }),
          summarize: () => Effect.succeed("sum"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            budgetPool: pool,
            model: solverModel,
            systemPrompt: "BASELINE_PROMPT",
            workspace: createMemoryWorkspace(),
          })
        );

        const goodHelper = [
          "define",
          "promoted-bonus",
          ["lambda", ["x"], ["number/add", "x", bonus]],
          { persist: true },
        ];

        const result = await host.metaOptimize({
          budgetPool: pool,
          heldOutTasks: [
            {
              evaluate: (r) => ({
                passed: r.answer === String(seedInput + bonus),
              }),
              id: "heldout-1",
              task: `HELDOUT:${seedInput}`,
            },
          ],
          maxIterations: 2,
          promote: true,
          proposeCandidate: ({ iteration }) =>
            iteration === 1
              ? {
                  id: "overfit-run5",
                  prompt: "OVERFIT_PROMPT",
                }
              : {
                  helperDefinitions: [goodHelper],
                  id: "generalize-winner",
                  prompt: "GENERALIZE_PROMPT",
                },
          solverModel,
          trainTasks: [
            {
              evaluate: (r) => {
                const passed = r.answer === String(seedInput + bonus);
                return {
                  ...(passed ? {} : { feedback: "Mismatch on train" }),
                  passed,
                };
              },
              id: "train-1",
              task: `TRAIN:${seedInput}`,
            },
          ],
        });

        expect(result.baselineTrainPassed).toBe(0);
        expect(result.baselineHeldOutPassed).toBe(1);
        const overfit = result.iterations.find(
          (itScore) => itScore.candidateId === "overfit-run5"
        );
        const winner = result.iterations.find(
          (itScore) => itScore.candidateId === "generalize-winner"
        );
        expect(overfit?.rejectedRegression).toBe(true);
        expect(winner?.rejectedRegression).toBe(false);
        expect(result.winningId).toBe("generalize-winner");
        expect(result.promoted).toBe(true);
        expect(result.budgetSnapshot.usedCalls).toBeGreaterThan(0);

        // Promoted helper and prompt epoch are now live on the main journal!
        const evalPromoted = host.queryMemory(["promoted-bonus", seedInput]);
        expect(evalPromoted.ok).toBe(true);
        expect(evalPromoted.value).toBe(seedInput + bonus);

        // Also verify metaModel-driven proposal (using Lion schema/open returnSchema validation).
        const metaHost = await Effect.runPromise(
          createAgentHost({
            model: solverModel,
            systemPrompt: "BASELINE_PROMPT",
            workspace: createMemoryWorkspace(),
          })
        );
        const metaPool = createBudgetPool({ maxCalls: 20 });
        const metaDriven = await metaHost.metaOptimize({
          budgetPool: metaPool,
          heldOutTasks: [
            {
              evaluate: (r) => ({
                passed: r.answer === String(seedInput + bonus),
              }),
              id: "heldout-meta",
              task: `HELDOUT:${seedInput}`,
            },
          ],
          maxIterations: 1,
          metaModel: {
            generate: () =>
              Effect.succeed({
                text: JSON.stringify({
                  helperDefinitions: [goodHelper],
                  id: "meta-model-winner",
                  prompt: "GENERALIZE_PROMPT",
                }),
              }),
            summarize: () => Effect.succeed("sum"),
          },
          promote: true,
          solverModel,
          trainTasks: [
            {
              evaluate: (r) => ({
                passed: r.answer === String(seedInput + bonus),
              }),
              id: "train-meta",
              task: `TRAIN:${seedInput}`,
            },
          ],
        });
        expect(metaDriven.winningId).toBe("meta-model-winner");
        expect(metaDriven.promoted).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "replays recorded LLM prefixes deterministically with SHA-256 drift detection, checkpoint live handoff, and lossless ATIF-v1.6 export",
    {
      contentA: safeWord,
      contentB: safeWord,
    },
    ({ contentA, contentB }) =>
      Effect.promise(async () => {
        let liveCalls = 0;
        const baseModel: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              liveCalls += 1;
              const toolMsg = req.messages.find((m) => m.role === "tool");
              if (toolMsg === undefined) {
                return {
                  model: "live-model",
                  toolCalls: [
                    { args: { path: "data.txt" }, id: "r1", tool: "read-file" },
                  ],
                  usage: {
                    cachedTokens: 10,
                    completionTokens: 20,
                    promptTokens: 50,
                    reasoningTokens: 0,
                  },
                };
              }
              return {
                model: "live-model",
                text: `final:${toolMsg.content}`,
                usage: {
                  cachedTokens: 20,
                  completionTokens: 15,
                  promptTokens: 80,
                  reasoningTokens: 0,
                },
              };
            }),
          summarize: () => Effect.succeed("sum"),
        };

        // 1. Record a 2-step live run.
        const recorder = createRecordingModelAdapter(baseModel);
        const liveHost = await Effect.runPromise(
          createAgentHost({
            model: recorder,
            workspace: createMemoryWorkspace({ "data.txt": contentA }),
          })
        );
        const liveTurn = await liveHost.submitUserMessage("read data.txt");
        expect(liveTurn.assistantMessages.at(-1)?.content).toBe(
          `final:${contentA}`
        );
        expect(recorder.getRecordedTurns().length).toBe(2);

        // 2. Export lossless ATIF-v1.6 trajectory.
        const atif = liveHost.exportAtif();
        expect(atif.schemaVersion).toBe("ATIF-v1.6");
        expect(atif.steps.map((s) => s.role)).toEqual([
          "user",
          "assistant",
          "tool",
          "assistant",
        ]);
        expect(atif.steps[1]?.toolCalls?.length).toBe(1);
        expect(atif.usage.length).toBe(2);
        expect(atif.systemPrompts.length).toBeGreaterThanOrEqual(1);

        // 3. Prefix-resumable replay: replay step 0 verbatim, hand off to liveFallback at step 1!
        let fallbackCalls = 0;
        const replayHandoff = createReplayModelAdapter({
          liveFallback: {
            generate: (req) =>
              Effect.sync(() => {
                fallbackCalls += 1;
                const toolMsg = req.messages.find((m) => m.role === "tool");
                return { text: `live-resumed:${toolMsg?.content ?? ""}` };
              }),
            summarize: () => Effect.succeed("sum"),
          },
          stopAtStep: 1,
          turns: recorder.getRecordedTurns(),
        });
        const resumedHost = await Effect.runPromise(
          createAgentHost({
            model: replayHandoff,
            workspace: createMemoryWorkspace({ "data.txt": contentA }),
          })
        );
        const resumedTurn =
          await resumedHost.submitUserMessage("read data.txt");
        expect(resumedTurn.assistantMessages.at(-1)?.content).toBe(
          `live-resumed:${contentA}`
        );
        expect(replayHandoff.getStats()).toEqual({
          driftedAtStep: null,
          liveSteps: 1,
          replayedSteps: 1,
        });
        expect(fallbackCalls).toBe(1);

        // 4. Environment drift (file changed to different content) -> ReplayDriftError on default mode.
        const driftedContent = `${contentB}_drifted`;
        const strictReplay = createReplayModelAdapter({
          onDrift: "error",
          turns: recorder.getRecordedTurns(),
        });
        const strictHost = await Effect.runPromise(
          createAgentHost({
            model: strictReplay,
            workspace: createMemoryWorkspace({ "data.txt": driftedContent }),
          })
        );
        let driftErr: unknown;
        try {
          await strictHost.submitUserMessage("read data.txt");
        } catch (err) {
          driftErr = err;
        }
        expect(driftErr).toBeInstanceOf(ReplayDriftError);
        expect(isCatchable(driftErr)).toBe(false);

        // 5. Same drift with onDrift: "switch-to-live" recovers seamlessly!
        const tolerantReplay = createReplayModelAdapter({
          liveFallback: {
            generate: (req) =>
              Effect.sync(() => {
                const toolMsg = req.messages.find((m) => m.role === "tool");
                return { text: `recovered:${toolMsg?.content ?? ""}` };
              }),
            summarize: () => Effect.succeed("sum"),
          },
          onDrift: "switch-to-live",
          turns: recorder.getRecordedTurns(),
        });
        const tolerantHost = await Effect.runPromise(
          createAgentHost({
            model: tolerantReplay,
            workspace: createMemoryWorkspace({ "data.txt": driftedContent }),
          })
        );
        const tolerantTurn =
          await tolerantHost.submitUserMessage("read data.txt");
        expect(tolerantTurn.assistantMessages.at(-1)?.content).toBe(
          `recovered:${driftedContent}`
        );
        expect(tolerantReplay.getStats().driftedAtStep).toBe(1);
        expect(tolerantReplay.getStats().liveSteps).toBe(1);
        expect(liveCalls).toBe(2);
      }),
    { arbitrary: { runs: 12 } }
  );
});
