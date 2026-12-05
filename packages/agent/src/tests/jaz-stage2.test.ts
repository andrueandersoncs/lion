/**
 * Property-based tests for JAZ Stage-2 in `@lionlang/agent`:
 * 1. Lossless journal & ATIF-v1.6 <-> RecordedModelTurn replay round-trip + diffAtifTrajectories
 * 2. Declarative per-subagent `policy_blocked_tool` least-privilege restriction, bounded parallel
 *    `invokeSubagentsParallel` with fail-fast uncatchable `steers` cancellation, and unified JAZ
 *    observability in `exportDiagnosticBundle()`
 * 3. Hardened `metaOptimize` static `validateCandidateHelpers` pre-check (0 LLM calls on invalid
 *    helpers), multi-round per-seed non-regression & `maxCostRatio` gating, `listPersistedHelpers`,
 *    and certified `meta_optimization_run` provenance
 */
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import agentProgram from "../agent.json" with { type: "json" };
import { DEFAULT_TOOL_CATALOG } from "../context-helpers.ts";
import { BudgetPoolExhaustedError, createBudgetPool } from "../governance.ts";
import {
  atifToRecordedTurns,
  createReplayModelAdapter,
  diffAtifTrajectories,
  extractRecordedTurnsFromJournal,
  ReplayDriftError,
} from "../models.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
  type ModelAdapter,
} from "../runtime.ts";

const safeWord = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{2,8}$/))
);
const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isGreaterThanOrEqualTo(2)).check(
    Schema.isLessThanOrEqualTo(30)
  )
);

describe("@lionlang/agent JAZ Stage-2 properties", () => {
  it.effect.prop(
    "round-trips journal and ATIF-v1.6 trajectories into RecordedModelTurn[] for prefix replay, checkpoint handoff, and ATIF diffing",
    { fileKey: safeWord, value: safeWord, fixedReply: safeWord },
    ({ fileKey, value, fixedReply }) =>
      Effect.promise(async () => {
        const fileName = `${fileKey}.txt`;
        const workspace = createMemoryWorkspace({
          [fileName]: `content:${value}`,
        });
        let liveCalls = 0;
        const scriptedModel: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              liveCalls += 1;
              const toolMsg = req.messages.find((m) => m.role === "tool");
              if (toolMsg === undefined) {
                return {
                  model: "stage2-mock",
                  text: "Reading workspace file.",
                  toolCalls: [
                    {
                      args: { path: fileName },
                      id: `call-${fileKey}`,
                      tool: "read-file",
                    },
                  ],
                  usage: {
                    cachedTokens: 20,
                    completionTokens: 15,
                    promptTokens: 80,
                  },
                };
              }
              return {
                model: "stage2-mock",
                text: `ORIGINAL:${toolMsg.content}`,
                usage: {
                  cachedTokens: 60,
                  completionTokens: 12,
                  promptTokens: 110,
                },
              };
            }),
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({ model: scriptedModel, workspace })
        );
        const origTurn = await host.submitUserMessage(`Inspect ${fileName}`);
        expect(origTurn.status).toBe("idle");
        expect(liveCalls).toBe(2);

        // Both journal-extracted and ATIF-converted turns replay losslessly with 0 live calls.
        const journalTurns = host.exportReplayTurns();
        const directJournalTurns = extractRecordedTurnsFromJournal(
          host.journal
        );
        expect(journalTurns.length).toBe(2);
        expect(directJournalTurns.length).toBe(2);

        const baselineAtif = host.exportAtif();
        const atifTurns = atifToRecordedTurns(baselineAtif);
        expect(atifTurns.length).toBe(2);

        for (const turns of [journalTurns, atifTurns]) {
          const replayAdapter = createReplayModelAdapter({ turns });
          const replayHost = await Effect.runPromise(
            createAgentHost({
              model: replayAdapter,
              workspace: createMemoryWorkspace({
                [fileName]: `content:${value}`,
              }),
            })
          );
          const replayed = await replayHost.submitUserMessage(
            `Inspect ${fileName}`
          );
          expect(replayed.assistantMessages.at(-1)?.content).toBe(
            `ORIGINAL:content:${value}`
          );
          expect(replayAdapter.getStats()).toEqual({
            driftedAtStep: null,
            liveSteps: 0,
            replayedSteps: 2,
          });
          const replayedAtif = replayHost.exportAtif();
          const selfDiff = diffAtifTrajectories(baselineAtif, replayedAtif);
          expect(selfDiff.identical).toBe(true);
          expect(selfDiff.firstDivergenceStep).toBeNull();
          expect(selfDiff.sharedPrefixLength).toBe(baselineAtif.steps.length);
        }

        // strictHashes: true rejects wildcard journal/ATIF hashes fail-closed.
        const strictReplay = createReplayModelAdapter({
          strictHashes: true,
          turns: atifTurns,
        });
        const strictHost = await Effect.runPromise(
          createAgentHost({
            model: strictReplay,
            workspace: createMemoryWorkspace({
              [fileName]: `content:${value}`,
            }),
          })
        );
        await expect(
          strictHost.submitUserMessage(`Inspect ${fileName}`)
        ).rejects.toBeInstanceOf(ReplayDriftError);

        // Checkpoint handoff at step 1 diverges cleanly on step 2 and is detected by diffAtifTrajectories.
        const handoffAdapter = createReplayModelAdapter({
          liveFallback: {
            generate: () =>
              Effect.succeed({
                model: "stage2-fixed",
                text: `FIXED:${fixedReply}`,
                usage: {
                  cachedTokens: 60,
                  completionTokens: 10,
                  promptTokens: 100,
                },
              }),
            summarize: () => Effect.succeed("sum"),
          },
          stopAtStep: 1,
          turns: atifTurns,
        });
        const handoffHost = await Effect.runPromise(
          createAgentHost({
            model: handoffAdapter,
            workspace: createMemoryWorkspace({
              [fileName]: `content:${value}`,
            }),
          })
        );
        const handoffTurn = await handoffHost.submitUserMessage(
          `Inspect ${fileName}`
        );
        expect(handoffTurn.assistantMessages.at(-1)?.content).toBe(
          `FIXED:${fixedReply}`
        );
        expect(handoffAdapter.getStats().replayedSteps).toBe(1);
        expect(handoffAdapter.getStats().liveSteps).toBe(1);

        const diff = diffAtifTrajectories(
          baselineAtif,
          handoffHost.exportAtif()
        );
        expect(diff.identical).toBe(false);
        expect(diff.sharedPrefixLength).toBe(3); // user, assistant(tool-call), tool-result
        expect(diff.firstDivergenceStep).toBe(3);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "enforces declarative per-subagent policy_blocked_tool least privilege, bounded parallel fan-out with fail-fast steers propagation, and JAZ metadata in exportDiagnosticBundle",
    { secretVal: safeWord, targetName: safeWord },
    ({ secretVal, targetName }) =>
      Effect.promise(async () => {
        const filePath = `${targetName}.txt`;
        const initialContent = `original:${secretVal}`;
        const workspace = createMemoryWorkspace({
          [filePath]: initialContent,
        });
        const pool = createBudgetPool({ maxCalls: 20 });

        let activeParallel = 0;
        let maxObservedParallel = 0;

        const policyModel: ModelAdapter = {
          generate: (req) =>
            Effect.promise(async () => {
              const firstUser = req.messages[0]?.content ?? "";
              if (firstUser.startsWith("PARALLEL:")) {
                activeParallel += 1;
                maxObservedParallel = Math.max(
                  maxObservedParallel,
                  activeParallel
                );
                const idx = Number(firstUser.split(":")[1] ?? "0");
                // Deliberately invert completion delays so out-of-order completion tests index preservation.
                await new Promise((r) => setTimeout(r, (4 - (idx % 4)) * 4));
                activeParallel -= 1;
                return { text: `DONE:${idx}` };
              }
              const toolMsgs = req.messages.filter((m) => m.role === "tool");
              if (toolMsgs.length === 0) {
                return {
                  text: "Attempting blocked edit and allowed read.",
                  toolCalls: [
                    {
                      args: {
                        "new-string": "MUTATED",
                        "old-string": initialContent,
                        path: filePath,
                      },
                      id: `edit-${targetName}`,
                      tool: "edit-file",
                    },
                    {
                      args: { path: filePath },
                      id: `read-${targetName}`,
                      tool: "read-file",
                    },
                  ],
                };
              }
              const sawBlocked = toolMsgs.some((m) =>
                m.content.includes("Blocked tool policy: edit-file")
              );
              const sawRead = toolMsgs.some((m) =>
                m.content.includes(initialContent)
              );
              return { text: `blocked=${sawBlocked},read=${sawRead}` };
            }),
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            budgetPool: pool,
            maxDepth: 3,
            model: policyModel,
            systemPrompt: `PROMPT:${targetName}`,
            workspace,
          })
        );

        // 1. Read-only subagent via allowedTools: ["read-file"] blocks edit-file declaratively.
        const roResult = await host.invokeSubagent({
          allowedTools: ["read-file"],
          task: `Read ${filePath}`,
        });
        expect(roResult.answer).toBe("blocked=true,read=true");
        const fileAfter = await Effect.runPromise(workspace.readFile(filePath));
        expect(fileAfter).toBe(initialContent);

        // 2. Bounded parallel fan-out preserves exact input order and respects maxConcurrency <= 2.
        const parallelReqs = [0, 1, 2, 3].map((i) => ({
          task: `PARALLEL:${i}`,
        }));
        const parallelResults = await host.invokeSubagentsParallel(
          parallelReqs,
          { maxConcurrency: 2 }
        );
        expect(parallelResults.map((r) => r.answer)).toEqual([
          "DONE:0",
          "DONE:1",
          "DONE:2",
          "DONE:3",
        ]);
        expect(maxObservedParallel).toBeLessThanOrEqual(2);

        // 3. exportDiagnosticBundle includes JAZ subagentRuns, budgetSnapshot, systemPromptEpoch, toolSchemaCount.
        const bundle = host.exportDiagnosticBundle({
          env: { ANTHROPIC_API_KEY: `sk-secret-${secretVal}` },
        });
        const summary = JSON.parse(bundle.files["summary.json"] ?? "{}") as {
          readonly metadata?: {
            readonly budgetSnapshot?: { readonly usedCalls: number };
            readonly persistedHelperCount?: number;
            readonly subagentRuns?: readonly unknown[];
            readonly systemPromptEpoch?: number;
            readonly toolSchemaCount?: number;
          };
        };
        const meta = summary.metadata ?? {};
        expect(meta.subagentRuns?.length).toBe(5);
        expect(meta.budgetSnapshot?.usedCalls).toBeGreaterThanOrEqual(6);
        expect(meta.systemPromptEpoch).toBe(0);
        expect(meta.toolSchemaCount).toBe(DEFAULT_TOOL_CATALOG.length);
        expect(meta.persistedHelperCount).toBe(0);

        // 4. Tight BudgetPool fails fast with uncatchable BudgetPoolExhaustedError across parallel siblings.
        const tightPool = createBudgetPool({ maxCalls: 1 });
        let launched = 0;
        const countingModel: ModelAdapter = {
          generate: () =>
            Effect.sync(() => {
              launched += 1;
              return { text: `call-${launched}` };
            }),
          summarize: () => Effect.succeed("s"),
        };
        const tightHost = await Effect.runPromise(
          createAgentHost({
            budgetPool: tightPool,
            maxDepth: 3,
            model: countingModel,
          })
        );
        await expect(
          tightHost.invokeSubagentsParallel(
            [0, 1, 2, 3, 4].map((i) => ({ task: `T:${i}` })),
            { maxConcurrency: 1 }
          )
        ).rejects.toBeInstanceOf(BudgetPoolExhaustedError);
        expect(launched).toBe(1);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "statically pre-validates metaOptimize helpers with zero wasted LLM calls, enforces multi-round per-seed & cost-ratio gates, lists persisted helpers, and records meta_optimization_run",
    { bonus: smallInt, helperSuffix: safeWord, seedVal: smallInt },
    ({ bonus, helperSuffix, seedVal }) =>
      Effect.promise(async () => {
        const helperName = `stage2_helper_${helperSuffix}`;
        const validHelper = [
          "define",
          helperName,
          ["lambda", ["x"], ["number/add", "x", bonus]],
          { persist: true },
        ];
        const invalidHelper = [
          "define",
          `bad_${helperSuffix}`,
          ["lambda", ["x"], ["nonexistent/op_xyz", "x", 1]],
          { persist: true },
        ];

        const pricing = { cachedInput: 0.1, input: 1.0, output: 2.0 };
        const pool = createBudgetPool({ maxCalls: 100, maxCostUsd: 5.0 });
        let totalLlmCalls = 0;
        let roundCallCounter = 0;

        const solverModel: ModelAdapter = {
          generate: (req) =>
            Effect.sync(() => {
              totalLlmCalls += 1;
              const prompt = req.systemPrompt ?? "";
              const userText = req.messages[0]?.content ?? "";
              const isHeldOut = userText.startsWith("HELDOUT:");
              const toolMsg = req.messages.find((m) => m.role === "tool");

              if (prompt.includes("COSTLY_PROMPT")) {
                return {
                  text: String(seedVal + bonus),
                  usage: {
                    cachedTokens: 0,
                    completionTokens: 20_000,
                    promptTokens: 50_000,
                  },
                };
              }
              if (prompt.includes("FLAKY_SEED_PROMPT")) {
                roundCallCounter += 1;
                // Passes round 0 held-out, fails round 1 held-out -> per-seed regression!
                const ok = !isHeldOut || roundCallCounter % 2 === 1;
                return {
                  text: ok ? String(seedVal + bonus) : "WRONG",
                  usage: {
                    cachedTokens: 0,
                    completionTokens: 100,
                    promptTokens: 200,
                  },
                };
              }
              if (prompt.includes("GENERALIZE_PROMPT")) {
                if (toolMsg === undefined) {
                  return {
                    text: "Calling persisted helper.",
                    toolCalls: [
                      {
                        args: {
                          programJson: JSON.stringify([helperName, seedVal]),
                        },
                        id: `eval-${totalLlmCalls}`,
                        tool: "lion-eval",
                      },
                    ],
                    usage: {
                      cachedTokens: 0,
                      completionTokens: 100,
                      promptTokens: 200,
                    },
                  };
                }
                const parsed = JSON.parse(toolMsg.content) as {
                  readonly value?: unknown;
                };
                return {
                  text: String(parsed.value ?? ""),
                  usage: {
                    cachedTokens: 0,
                    completionTokens: 50,
                    promptTokens: 200,
                  },
                };
              }
              // Baseline: passes held-out only (1/1 per round), fails train (0/1).
              return {
                text: isHeldOut ? String(seedVal + bonus) : "BASELINE_MISS",
                usage: {
                  cachedTokens: 0,
                  completionTokens: 100,
                  promptTokens: 200,
                },
              };
            }),
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(
          createAgentHost({
            budgetPool: pool,
            model: solverModel,
            pricingPerMillionTokens: pricing,
            systemPrompt: "BASELINE_PROMPT",
          })
        );

        let callsBeforeInvalid = 0;
        const result = await host.metaOptimize({
          budgetPool: pool,
          heldOutTasks: [
            {
              evaluate: (r) => ({
                passed: r.answer === String(seedVal + bonus),
              }),
              id: "heldout-1",
              task: `HELDOUT:${seedVal}`,
            },
          ],
          maxCostRatio: 5.0,
          maxIterations: 4,
          promote: true,
          proposeCandidate: ({ iteration }) => {
            if (iteration === 1) {
              callsBeforeInvalid = totalLlmCalls;
              return {
                helperDefinitions: [invalidHelper],
                id: "invalid-helper-cand",
                prompt: "SHOULD_NEVER_CALL_LLM",
              };
            }
            if (iteration === 2) {
              return {
                id: "costly-cand",
                prompt: "COSTLY_PROMPT",
              };
            }
            if (iteration === 3) {
              return {
                id: "flaky-seed-cand",
                prompt: "FLAKY_SEED_PROMPT",
              };
            }
            return {
              helperDefinitions: [validHelper],
              id: "clean-generalize-winner",
              prompt: "GENERALIZE_PROMPT",
            };
          },
          requireNonRegressionPerSeed: true,
          roundsPerTask: 2,
          solverModel,
          trainTasks: [
            {
              evaluate: (r) => ({
                passed: r.answer === String(seedVal + bonus),
              }),
              id: "train-1",
              task: `TRAIN:${seedVal}`,
            },
          ],
        });

        // Iter 1 rejected statically before spending a single LLM call.
        expect(result.iterations[0]?.candidateId).toBe("invalid-helper-cand");
        expect(result.iterations[0]?.rejectedRegression).toBe(true);
        expect(result.iterations[0]?.rejectionReason).toBe(
          "static helper pre-validation failed"
        );
        expect(result.iterations[0]?.costUsd).toBe(0);
        expect(callsBeforeInvalid).toBe(4); // 2 train rounds + 2 held-out rounds for baseline

        // Iter 2 rejected on maxCostRatio.
        expect(result.iterations[1]?.candidateId).toBe("costly-cand");
        expect(result.iterations[1]?.rejectedRegression).toBe(true);
        expect(result.iterations[1]?.rejectionReason).toBe(
          "candidate evaluation cost ratio exceeded maxCostRatio"
        );

        // Iter 3 rejected on held-out regression / per-seed check.
        expect(result.iterations[2]?.candidateId).toBe("flaky-seed-cand");
        expect(result.iterations[2]?.rejectedRegression).toBe(true);

        // Iter 4 promoted cleanly, persisted helper visible, meta_optimization_run recorded.
        expect(result.winningId).toBe("clean-generalize-winner");
        expect(result.promoted).toBe(true);

        const helpers = host.listPersistedHelpers();
        expect(helpers.map((h) => h.name)).toContain(helperName);

        const metaRuns = host.queryMemory([
          "query",
          [
            "meta_optimization_run",
            "?run_id",
            "?winning_id",
            "?base",
            "?win",
            "?cost",
          ],
        ]);
        expect(metaRuns.ok).toBe(true);
        const rows = metaRuns.value as readonly {
          readonly winning_id: string;
        }[];
        expect(
          rows.some((r) => r.winning_id === "clean-generalize-winner")
        ).toBe(true);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "executes /helpers, /subagents, and /replay slash commands in agent.json TUI against a real AgentHost",
    { helperSuffix: safeWord, taskWord: safeWord },
    ({ helperSuffix, taskWord }) =>
      Effect.promise(async () => {
        const helperName = `tui_helper_${helperSuffix}`;
        const host = await Effect.runPromise(
          createAgentHost({
            model: {
              generate: (req) =>
                Effect.sync(() => ({
                  text: `ANS:${taskWord}:${req.messages.length}`,
                })),
              summarize: () => Effect.succeed("s"),
            },
          })
        );
        host.commitMemory([
          "define",
          helperName,
          ["lambda", ["x"], ["number/add", "x", 1]],
          { persist: true },
        ]);
        await host.invokeSubagent({ task: `child-${taskWord}` });
        await host.submitUserMessage(`hello-${taskWord}`);

        const boxes: { readonly content: string; readonly title: string }[] =
          [];
        let onEnter: ((msg: string) => void) | undefined;
        class ScrollBoxRenderable {
          add(node: { readonly content: string; readonly title: string }) {
            boxes.push(node);
          }
        }
        class InputRenderable {
          clear() {
            // no-op
          }
          on(event: string, handler: (msg: string) => void) {
            if (event === "ENTER") {
              onEnter = handler;
            }
          }
        }
        const OpenTUI = {
          Box: (
            props: { readonly title?: string },
            child?: { readonly content?: string }
          ) => ({
            content: child?.content ?? "",
            title: props.title ?? "",
          }),
          InputRenderable,
          InputRenderableEvents: { ENTER: "ENTER" },
          ScrollBoxRenderable,
          Text: (props: { readonly content?: string }) => ({
            content: props.content ?? "",
          }),
        };

        Effect.runSync(
          run(agentProgram, {
            ...stdlib,
            LionHost: host,
            OpenTUI,
            renderer: {},
          })
        );

        onEnter?.("/helpers");
        expect(
          boxes.some(
            (b) =>
              b.title === "Persisted Helpers" && b.content.includes(helperName)
          )
        ).toBe(true);

        onEnter?.("/subagents");
        expect(
          boxes.some(
            (b) =>
              b.title === "Subagent Runs" &&
              b.content.includes(`ANS:${taskWord}`)
          )
        ).toBe(true);

        onEnter?.("/replay");
        expect(
          boxes.some(
            (b) =>
              b.title === "Replay Snapshot (ATIF-v1.6)" &&
              b.content.includes("Schema: ATIF-v1.6") &&
              b.content.includes("Replay turns: 1")
          )
        ).toBe(true);
      }),
    { arbitrary: { runs: 6 } }
  );
});
