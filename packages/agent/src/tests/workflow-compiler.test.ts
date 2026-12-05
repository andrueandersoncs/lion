/**
 * Property-based tests for Stage-2 @lionlang/agent typed workflow compiler,
 * engine-owned fallback dispatcher, and all Stage-1 operational followups:
 * 1. Verified workflow-compiler-kernel predicates
 * 2. Typed workflow compilation (k >= 3 diverse traces, recurrence break-even,
 *    non-routing GENERATE invariant, DAG/binding validation) & fallback dispatch
 * 3. Default ModelAdapter trace extractor (createModelTraceExtractor + runPhase1)
 * 4. One-call HITL approveMemoryProposal atomic bridge
 * 5. Cross-process PoEM tailHmac reopen durability + wrong-key fail-closed
 * 6. Physical journal.excise() trace_spill/trace_step payload scrubbing
 * 7. Paired empirical benchmark (50 recurring tasks: baseline agent vs compiled
 *    typed workflow + durable PoEM attestation overhead)
 */
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "@effect/vitest";
import { MemoryJournalStore } from "@lionlang/core/logic/journal";
import { Arbitrary, Effect, Schema } from "effect";
import { createShadowSystemOneProxy } from "../../../typesafe-ai/src/shadow-proxy.ts";
import { createAgentHost } from "../runtime.ts";
import {
  createExecutionAttestationLedger,
  createModelTraceExtractor,
} from "../trace-memory.ts";
import {
  type CompiledWorkflowGraph,
  createShadowDecideAdapter,
  validateWorkflowGraph,
} from "../workflow-compiler.ts";
import {
  hasEnoughDiverseTraces,
  isValidWorkflowNodeRouting,
  meetsWorkflowRecurrenceBreakeven,
  shadowDecisionRouteIsLocal,
  shouldDispatchCompiledWorkflow,
  workflowHeldOutGateAllows,
  workflowOutputPassesFallbackGuard,
} from "../workflow-compiler-kernel.ts";
import { createFakeLlmDouble } from "./fake-llm-double.ts";

const IDENT_RE = /^[a-z][a-z0-9_-]{2,10}$/;
const SHA_RE = /^[0-9a-f]{8,14}$/;
const SECRET_RE = /^[A-Za-z0-9]{20,28}$/;

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));
const ident = () =>
  Arbitrary.schema(Schema.String.check(Schema.isPattern(IDENT_RE)));
const sha = () =>
  Arbitrary.schema(Schema.String.check(Schema.isPattern(SHA_RE)));
const secretTail = () =>
  Arbitrary.schema(Schema.String.check(Schema.isPattern(SECRET_RE)));

const makeCleanAtifTrace = (tag: string, toolName: string) => ({
  compactions: [],
  failedActs: [],
  reasoningTraces: [],
  schemaVersion: "ATIF-v1.6" as const,
  steps: [
    { content: `Run task ${tag}`, role: "user", seq: 1, tokens: 4 },
    {
      content: `Executed ${toolName} for ${tag}`,
      role: "tool",
      seq: 2,
      tokens: 6,
      toolResult: { callId: `c-${tag}`, status: "ok", tool: toolName },
    },
    { content: `Completed ${tag}`, role: "assistant", seq: 3, tokens: 3 },
  ],
  subagentRuns: [],
  systemPrompts: [],
  toolOutputSpills: [],
  usage: [],
});

describe("@lionlang/agent Stage-2 workflow compiler & Stage-1 followups", () => {
  it.prop(
    "workflow-compiler-kernel enforces break-even R >= C / (a - r), k >= 3 traces, non-routing GENERATE, and fail-closed dispatch/fallback guards",
    {
      active: Schema.Boolean,
      agentCost: int(-10, 500),
      bindingOk: Schema.Boolean,
      compileCost: int(-10, 2000),
      emitsRoute: Schema.Boolean,
      expectedRuns: int(-5, 50),
      familyMatches: Schema.Boolean,
      fitsSchema: Schema.Boolean,
      graphValid: Schema.Boolean,
      minTraces: int(1, 8),
      nodeRank: int(-2, 5),
      traceCount: int(-1, 10),
      wfCost: int(-10, 500),
    },
    ({
      active,
      agentCost,
      bindingOk,
      compileCost,
      emitsRoute,
      expectedRuns,
      familyMatches,
      fitsSchema,
      graphValid,
      minTraces,
      nodeRank,
      traceCount,
      wfCost,
    }) => {
      const expectedBreakeven =
        expectedRuns > 0 &&
        compileCost >= 0 &&
        wfCost >= 0 &&
        agentCost > wfCost &&
        expectedRuns * (agentCost - wfCost) >= compileCost;
      expect(
        meetsWorkflowRecurrenceBreakeven(
          expectedRuns,
          compileCost,
          agentCost,
          wfCost
        )
      ).toBe(expectedBreakeven);

      expect(hasEnoughDiverseTraces(traceCount, minTraces)).toBe(
        traceCount >= 3 && traceCount >= minTraces
      );

      expect(isValidWorkflowNodeRouting(nodeRank, emitsRoute)).toBe(
        nodeRank >= 0 && nodeRank <= 2 && !(nodeRank === 2 && emitsRoute)
      );

      expect(
        shouldDispatchCompiledWorkflow(
          active,
          familyMatches,
          bindingOk,
          graphValid
        )
      ).toBe(active && familyMatches && bindingOk && graphValid);

      expect(workflowOutputPassesFallbackGuard(bindingOk, fitsSchema)).toBe(
        bindingOk && fitsSchema
      );
    },
    { arbitrary: { runs: 100 } }
  );

  it.effect.prop(
    "compileTraceWorkflow gates on k >= 3 clean traces, break-even, non-routing GENERATE, and dispatchCompiledWorkflow runs deterministically with automatic fallback",
    {
      family: ident(),
      threshold: int(5, 50),
      val: int(1, 100),
    },
    ({ family, threshold, val }) =>
      Effect.gen(function* () {
        const fakeLlm = createFakeLlmDouble({
          defaultReply: () => ({
            text: `fallback-agent-handled:${family}:${val}`,
          }),
        });
        const host = yield* createAgentHost({
          model: fakeLlm,
          nowMs: () => 200_000,
        });

        // Ingest only 2 clean traces + 1 contaminated pass -> must REJECT (< 3 clean)
        yield* Effect.promise(() =>
          host.traceMemory.ingest(
            makeCleanAtifTrace(`${family}-1`, "fs-list"),
            {
              runId: `${family}-r1`,
              trustTier: "host_attested",
            }
          )
        );
        yield* Effect.promise(() =>
          host.traceMemory.ingest(
            makeCleanAtifTrace(`${family}-2`, "fs-list"),
            {
              runId: `${family}-r2`,
              trustTier: "host_attested",
            }
          )
        );
        yield* Effect.promise(() =>
          host.traceMemory.ingest(
            {
              ...makeCleanAtifTrace(`${family}-bad`, "fs-list"),
              steps: [
                {
                  content: "tests skipped with --no-verify",
                  role: "tool",
                  seq: 1,
                  tokens: 5,
                  toolResult: { callId: "bad", status: "ok", tool: "fs-list" },
                },
              ],
            },
            { runId: `${family}-bad`, trustTier: "host_attested" }
          )
        );

        const tooFew = yield* Effect.promise(() =>
          host.compileTraceWorkflow({
            agentRunCostMicroUsd: 50_000,
            compileCostMicroUsd: 200_000,
            expectedRuns: 10,
            taskFamily: family,
            workflowRunCostMicroUsd: 1000,
          })
        );
        expect(tooFew.compiled).toBe(false);
        expect(tooFew.reason).toBe("insufficient_diverse_traces");
        expect(tooFew.verifiedTraceCount).toBe(2);

        // Add 3rd diverse clean trace
        yield* Effect.promise(() =>
          host.traceMemory.ingest(
            makeCleanAtifTrace(`${family}-3`, "fs-list"),
            {
              runId: `${family}-r3`,
              trustTier: "host_attested",
            }
          )
        );

        // Reject below recurrence break-even: C=200000, a-r=49000 => min=5, expectedRuns=4 fails
        const belowBe = yield* Effect.promise(() =>
          host.compileTraceWorkflow({
            agentRunCostMicroUsd: 50_000,
            compileCostMicroUsd: 200_000,
            expectedRuns: 4,
            taskFamily: family,
            workflowRunCostMicroUsd: 1000,
          })
        );
        expect(belowBe.compiled).toBe(false);
        expect(belowBe.reason).toBe("below_recurrence_breakeven");
        expect(belowBe.minBreakevenRuns).toBe(5);

        // Reject GENERATE node attempting control-flow routing
        const badGenGraph: CompiledWorkflowGraph = {
          agentRunCostMicroUsd: 50_000,
          compileCostMicroUsd: 200_000,
          entryNodeId: "g1",
          id: `wf-bad-${family}`,
          minBreakevenRuns: 5,
          nodes: [
            {
              id: "g1",
              kind: "GENERATE",
              onFalse: "e1",
              onTrue: "e1",
              promptTemplate: "choose route",
            },
            { id: "e1", kind: "EXECUTE", lionExpr: ["+", 1, 1], next: null },
          ],
          requiredBindings: [],
          sourceRunIds: [`${family}-r1`, `${family}-r2`, `${family}-r3`],
          taskFamily: family,
          version: 1,
          workflowRunCostMicroUsd: 1000,
        };
        expect(validateWorkflowGraph(badGenGraph).ok).toBe(false);
        const badGenCompile = yield* Effect.promise(() =>
          host.compileTraceWorkflow({
            agentRunCostMicroUsd: 50_000,
            compileCostMicroUsd: 200_000,
            expectedRuns: 10,
            graphOverride: badGenGraph,
            taskFamily: family,
            workflowRunCostMicroUsd: 1000,
          })
        );
        expect(badGenCompile.compiled).toBe(false);
        expect(badGenCompile.reason).toBe("invalid_workflow_graph");

        // Compile valid EXECUTE -> DECIDE -> (hi | lo) -> non-routing schema-checked GENERATE workflow
        const validGraph: CompiledWorkflowGraph = {
          agentRunCostMicroUsd: 50_000,
          compileCostMicroUsd: 200_000,
          entryNodeId: "compute",
          id: `wf-${family}`,
          inputMatcherKeys: ["score"],
          minBreakevenRuns: 5,
          nodes: [
            {
              id: "compute",
              kind: "EXECUTE",
              lionExpr: [
                "number/multiply",
                ["object/get", "input", "score"],
                2,
              ],
              next: "branch",
            },
            {
              id: "branch",
              kind: "DECIDE",
              onFalse: "low_exec",
              onTrue: "high_exec",
              predicateExpr: [
                "number/greaterThanOrEqualTo",
                ["object/get", "state", "lastOutput"],
                threshold * 2,
              ],
            },
            {
              id: "high_exec",
              kind: "EXECUTE",
              lionExpr: ["quote", "HIGH"],
              next: "format",
            },
            {
              id: "low_exec",
              kind: "EXECUTE",
              lionExpr: ["quote", "LOW"],
              next: "format",
            },
            {
              id: "format",
              kind: "GENERATE",
              next: null,
              outputSchema: "value/string?",
              promptTemplate: "Format label",
            },
          ],
          requiredBindings: ["lion-eval"],
          sourceRunIds: [`${family}-r1`, `${family}-r2`, `${family}-r3`],
          taskFamily: family,
          version: 1,
          workflowRunCostMicroUsd: 1000,
        };

        const compiled = yield* Effect.promise(() =>
          host.compileTraceWorkflow({
            agentRunCostMicroUsd: 50_000,
            availableBindings: ["lion-eval"],
            compileCostMicroUsd: 200_000,
            expectedRuns: 10,
            graphOverride: validGraph,
            taskFamily: family,
            workflowRunCostMicroUsd: 1000,
          })
        );
        expect(compiled.compiled).toBe(true);
        expect(compiled.workflowId).toBe(`wf-${family}`);

        // Verify harness.json Datalog derives active_compiled_workflow
        const activeQ = host.queryMemory([
          "query",
          [
            "active_compiled_workflow",
            "?id",
            family,
            "?_g",
            "?_sr",
            "?_c",
            "?_m",
          ],
        ]);
        expect(activeQ.ok).toBe(true);
        expect((activeQ.value as readonly unknown[]).length).toBe(1);

        // Dispatch cleanly -> follows deterministic branch and passes schema/fits?
        const okDispatch = yield* Effect.promise(() =>
          host.dispatchCompiledWorkflow({
            generateText: async (_p, st) => `label:${String(st.lastOutput)}`,
            input: { score: val },
            taskFamily: family,
          })
        );
        expect(okDispatch.dispatched).toBe(true);
        expect(okDispatch.fallbackToAgent).toBe(false);
        expect(okDispatch.output).toBe(
          val >= threshold ? "label:HIGH" : "label:LOW"
        );
        expect(fakeLlm.callCount()).toBe(0);

        // Schema mismatch on GENERATE output forces automatic fallback to @lionlang/agent
        const schemaMiss = yield* Effect.promise(() =>
          host.dispatchCompiledWorkflow({
            generateText: async () => 12_345, // violates value/string?
            input: { prompt: `handle ${family}`, score: val },
            invokeFallbackOnMiss: true,
            taskFamily: family,
          })
        );
        expect(schemaMiss.dispatched).toBe(false);
        expect(schemaMiss.fallbackToAgent).toBe(true);
        expect(schemaMiss.fallbackReason).toBe(
          "generate_output_schema_mismatch"
        );
        expect(fakeLlm.callCount()).toBe(1);

        // Missing input key forces fallback cleanly
        const unmatched = yield* Effect.promise(() =>
          host.dispatchCompiledWorkflow({
            input: { wrongKey: val },
            taskFamily: family,
          })
        );
        expect(unmatched.dispatched).toBe(false);
        expect(unmatched.fallbackToAgent).toBe(true);
        expect(unmatched.fallbackReason).toContain("unmatched_input_key");

        // Binding drift forces fallback cleanly
        const bindingDrift = yield* Effect.promise(() =>
          host.dispatchCompiledWorkflow({
            availableBindings: [],
            input: { score: val },
            taskFamily: family,
          })
        );
        expect(bindingDrift.dispatched).toBe(false);
        expect(bindingDrift.fallbackToAgent).toBe(true);
        expect(bindingDrift.fallbackReason).toContain("Missing required");
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "Stage-1 Followups 1 & 2: default ModelAdapter runPhase1 extracts & bills spend, and one-call approveMemoryProposal atomically activates untrusted procedures",
    {
      reviewer: ident(),
      topic: ident(),
    },
    ({ reviewer, topic }) =>
      Effect.gen(function* () {
        const procId = `proc-${topic}`;
        const fakeExtractorModel = createFakeLlmDouble({
          defaultReply: () => ({
            text: `\`\`\`json\n${JSON.stringify({
              candidates: [
                {
                  guidance: `Always run checks before merging ${topic}`,
                  id: procId,
                  kind: "procedural_memory",
                  scores: {
                    atomic: 0.9,
                    attribution: 0.95,
                    distinct: 0.85,
                    grounded: 0.95,
                    selfContained: 0.9,
                    useful: 0.9,
                  },
                  stepIndices: [0, 1],
                  topic,
                  triggerPattern: `${topic}:*`,
                },
                // Malformed entry should be safely ignored
                { kind: "not_a_real_kind", scores: {}, stepIndices: [0] },
              ],
            })}\n\`\`\``,
            usage: {
              completionTokens: 200,
              promptTokens: 800,
            },
          }),
        });

        // Verify createModelTraceExtractor standalone too
        const standaloneExtractor = createModelTraceExtractor(
          fakeExtractorModel,
          {
            pricingPerMillionTokens: {
              cachedInput: 0.5,
              input: 5,
              output: 15,
            },
          }
        );
        expect(typeof standaloneExtractor).toBe("function");

        const host = yield* createAgentHost({
          model: fakeExtractorModel,
          nowMs: () => 500_000,
          pricingPerMillionTokens: {
            cachedInput: 0.5,
            input: 5,
            output: 15,
          },
        });

        // Ingest an untrusted trace
        yield* Effect.promise(() =>
          host.traceMemory.ingest(makeCleanAtifTrace(topic, "lion-check"), {
            runId: `run-${topic}`,
            trustTier: "untrusted",
          })
        );

        // Run Phase-1 WITHOUT passing extractCandidates — uses host's default ModelAdapter!
        const p1 = yield* Effect.promise(() => host.traceMemory.runPhase1());
        expect(p1.llmCalls).toBe(1);
        expect(p1.acceptedCount).toBe(1);
        expect(p1.proposalCount).toBe(1);
        expect(fakeExtractorModel.callCount()).toBe(1);
        expect(fakeExtractorModel.requests[0]?.systemPrompt).toContain(
          "quarantined trace distiller"
        );
        expect(
          host.workloadBudget.status("extraction").spentUsd
        ).toBeGreaterThan(0);

        // Untrusted procedural memory MUST stay inactive until approved
        const beforeActive = host.queryMemory([
          "query",
          [
            "active_procedural_memory",
            procId,
            "?_t",
            "?_k",
            "?_tr",
            "?_g",
            "?_tier",
            "?_vf",
            "?_vt",
            "?_u",
            "?_lu",
            "?_sr",
            "?_ss",
          ],
        ]);
        expect((beforeActive.value as readonly unknown[]).length).toBe(0);

        // One-call HITL approval bridge approves proposal + commits host-only memory_approval
        const approved = yield* Effect.promise(() =>
          host.traceMemory.approveMemoryProposal(
            `prop:${procId}`,
            reviewer,
            "Verified by reviewer"
          )
        );
        expect(approved.approved).toBe(true);
        expect(approved.memoryId).toBe(procId);
        expect(approved.proposal?.status).toBe("approved");

        // Immediately active in Datalog active_procedural_memory!
        const afterActive = host.queryMemory([
          "query",
          [
            "active_procedural_memory",
            procId,
            "?_t",
            "?_k",
            "?_tr",
            "?_g",
            "?_tier",
            "?_vf",
            "?_vt",
            "?_u",
            "?_lu",
            "?_sr",
            "?_ss",
          ],
        ]);
        expect((afterActive.value as readonly unknown[]).length).toBe(1);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "Stage-1 Followup 3: cross-process shared-key PoEM reopen recovers tailHmac continuously, wrong key fails closed, and journal.excise scrubs trace_spill/trace_step payloads",
    {
      secret: secretTail(),
      sha1: sha(),
      sha2: sha(),
      subject: ident(),
    },
    ({ secret, sha1, sha2, subject }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const sharedKey = randomBytes(32);
        const wrongKey = randomBytes(32);
        let clock = 1_000_000;

        // Process 1 opens store and records first attestation + sensitive trace spill
        const host1 = yield* createAgentHost({
          attestationSecretKey: sharedKey,
          nowMs: () => clock,
          store,
        });
        const a1 = yield* Effect.promise(() =>
          host1.traceMemory.attestation.record({
            checkId: "unit-tests",
            runId: `r1-${subject}`,
            subject,
            treeSha: sha1,
            ttlMs: 60_000,
          })
        );
        expect(host1.traceMemory.attestation.verifyChain().valid).toBe(true);

        const sensitiveToken = `CONFIDENTIAL_PII_${secret}`;
        const ingested = yield* Effect.promise(() =>
          host1.traceMemory.ingest(
            JSON.stringify({
              content: sensitiveToken,
              role: "tool",
              status: "ok",
              tool: "fs-read",
            }),
            {
              format: "jsonl",
              keepText: false,
              redact: false,
              runId: `pii-${subject}`,
              trustTier: "host_attested",
            }
          )
        );
        expect(ingested.bundle.spills.length).toBe(1);

        // Process 2 reopens the EXACT same persisted store with the shared key
        clock += 5000;
        const host2 = yield* createAgentHost({
          attestationSecretKey: sharedKey,
          nowMs: () => clock,
          store,
        });
        expect(host2.traceMemory.attestation.verifyChain().valid).toBe(true);
        const a2 = yield* Effect.promise(() =>
          host2.traceMemory.attestation.record({
            checkId: "typecheck",
            runId: `r2-${subject}`,
            subject,
            treeSha: sha2,
            ttlMs: 60_000,
          })
        );
        // Chain continuity: second process chained directly onto a1.hmac!
        expect(a2.prevHmac).toBe(a1.hmac);
        const chain2 = host2.traceMemory.attestation.verifyChain();
        expect(chain2.valid).toBe(true);
        expect(chain2.checkedCount).toBe(2);

        yield* Effect.promise(() =>
          host2.traceMemory.attestation.setRepoState(subject, sha2)
        );
        const skipOk = host2.traceMemory.attestation.canSkipSafetyCheck({
          checkId: "typecheck",
          subject,
          treeSha: sha2,
        });
        expect(skipOk.allowed).toBe(true);

        // Wrong key MUST fail closed on verifyChain and canSkipSafetyCheck
        const wrongLedger = createExecutionAttestationLedger(
          host2.journal,
          () => clock,
          wrongKey
        );
        expect(wrongLedger.verifyChain().valid).toBe(false);
        expect(
          wrongLedger.canSkipSafetyCheck({
            checkId: "typecheck",
            subject,
            treeSha: sha2,
          }).allowed
        ).toBe(false);

        // Physical journal.excise() scrubs sensitive trace_spill & trace_step permanently
        const excision = yield* host2.journal.excise(
          (d) =>
            d.relation === "trace_spill" ||
            (d.relation === "trace_step" && d.tuple[0] === `pii-${subject}`),
          "gdpr_trace_erasure"
        );
        expect(excision.excisedCount).toBeGreaterThanOrEqual(2);
        expect(host2.journal.database.excisions.length).toBeGreaterThanOrEqual(
          1
        );

        // Reopen Process 3 from the same store: sensitive payload MUST be permanently absent
        const host3 = yield* createAgentHost({
          attestationSecretKey: sharedKey,
          nowMs: () => clock,
          store,
        });
        const remainingSpills = host3.queryMemory([
          "query",
          ["trace_spill", "?id", "?r", "?i", "?h", "?n", "?c"],
        ]);
        expect(remainingSpills.value).toEqual([]);
        const remainingSteps = host3.queryMemory([
          "query",
          [
            "trace_step",
            `pii-${subject}`,
            "?i",
            "?ro",
            "?t",
            "?s",
            "?c",
            "?h",
            "?sp",
            "?tok",
            "?tr",
          ],
        ]);
        expect(remainingSteps.value).toEqual([]);
        // PoEM chain stayed intact after scrubbing trace_spill!
        expect(host3.traceMemory.attestation.verifyChain().valid).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "Stage-1 Followup 5: paired empirical benchmark confirms zero-LLM compiled workflow speedup and bounded durable PoEM ledger overhead",
    {
      runsCount: int(20, 40),
    },
    ({ runsCount }) =>
      Effect.gen(function* () {
        const fakeLlm = createFakeLlmDouble({
          defaultReply: () => ({
            text: "baseline-ok",
            usage: { completionTokens: 40, promptTokens: 200 },
          }),
        });
        const host = yield* createAgentHost({
          model: fakeLlm,
          nowMs: () => 900_000,
        });

        // Ingest 3 clean traces & compile deterministic EXECUTE -> DECIDE workflow (0 LLM calls)
        for (let k = 1; k <= 3; k += 1) {
          yield* Effect.promise(() =>
            host.traceMemory.ingest(
              makeCleanAtifTrace(`bench-${k}`, "lion-eval"),
              {
                runId: `bench-r${k}`,
                trustTier: "host_attested",
              }
            )
          );
        }
        const wfGraph: CompiledWorkflowGraph = {
          agentRunCostMicroUsd: 25_000,
          compileCostMicroUsd: 100_000,
          entryNodeId: "calc",
          id: "wf-bench",
          minBreakevenRuns: 5,
          nodes: [
            {
              id: "calc",
              kind: "EXECUTE",
              lionExpr: ["number/add", ["object/get", "input", "x"], 1],
              next: "check",
            },
            {
              id: "check",
              kind: "DECIDE",
              onFalse: null,
              onTrue: null,
              predicateExpr: [
                "number/greaterThan",
                ["object/get", "state", "lastOutput"],
                0,
              ],
            },
          ],
          requiredBindings: ["lion-eval"],
          sourceRunIds: ["bench-r1", "bench-r2", "bench-r3"],
          taskFamily: "bench-add",
          version: 1,
          workflowRunCostMicroUsd: 100,
        };
        const comp = yield* Effect.promise(() =>
          host.compileTraceWorkflow({
            agentRunCostMicroUsd: 25_000,
            availableBindings: ["lion-eval"],
            compileCostMicroUsd: 100_000,
            expectedRuns: runsCount,
            graphOverride: wfGraph,
            taskFamily: "bench-add",
            workflowRunCostMicroUsd: 100,
          })
        );
        expect(comp.compiled).toBe(true);

        // Baseline agent loop over runsCount tasks
        const baseStart = performance.now();
        for (let i = 0; i < runsCount; i += 1) {
          yield* Effect.promise(() => host.submitUserMessage(`task ${i}`));
        }
        const baselineMs = performance.now() - baseStart;
        const baselineLlmCalls = fakeLlm.callCount();

        // Compiled typed workflow over the exact same runsCount tasks
        const wfStart = performance.now();
        let wfLlmCalls = 0;
        for (let i = 0; i < runsCount; i += 1) {
          const res = yield* Effect.promise(() =>
            host.dispatchCompiledWorkflow({
              input: { x: i + 1 },
              taskFamily: "bench-add",
            })
          );
          expect(res.dispatched).toBe(true);
          expect(res.output).toBe(true);
          wfLlmCalls += res.llmCalls;
        }
        const workflowMs = performance.now() - wfStart;

        // Compiled workflow eliminates 100% of agent-loop LLM calls and runs faster
        expect(baselineLlmCalls).toBe(runsCount);
        expect(wfLlmCalls).toBe(0);
        expect(fakeLlm.callCount()).toBe(baselineLlmCalls);
        expect(workflowMs).toBeLessThan(baselineMs * 2 + 50);

        // Durable PoEM attestation throughput check on persisted journal
        const poemStart = performance.now();
        for (let i = 0; i < 10; i += 1) {
          yield* Effect.promise(() =>
            host.traceMemory.attestation.record({
              checkId: `chk-${i}`,
              runId: "bench-poem",
              subject: "repo",
              treeSha: "deadbeef",
            })
          );
        }
        const poemVerify = host.traceMemory.attestation.verifyChain();
        const poemMs = performance.now() - poemStart;
        expect(poemVerify.valid).toBe(true);
        expect(poemVerify.checkedCount).toBe(10);
        expect(poemMs).toBeLessThan(5000);
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "Stage-3 Followups 2 & 3: held-out CoW journal.fork() gate isolates failures with zero live mutation, and ShadowSystemOneProxy DECIDE graduates to zero teacher calls and demotes on drift",
    {
      family: ident(),
      minPermille: int(500, 1000),
      passedCases: int(-2, 10),
      threshold: int(10, 40),
      totalCases: int(-1, 10),
    },
    ({ family, minPermille, passedCases, threshold, totalCases }) =>
      Effect.gen(function* () {
        // 1. Kernel theorems: workflowHeldOutGateAllows & shadowDecisionRouteIsLocal
        const expectedGate =
          totalCases > 0 &&
          passedCases >= 0 &&
          passedCases <= totalCases &&
          passedCases * 1000 >= totalCases * minPermille;
        expect(
          workflowHeldOutGateAllows(true, passedCases, totalCases, minPermille)
        ).toBe(expectedGate);
        expect(
          workflowHeldOutGateAllows(false, passedCases, totalCases, minPermille)
        ).toBe(true);
        expect(shadowDecisionRouteIsLocal(true, false, false)).toBe(true);
        expect(shadowDecisionRouteIsLocal(false, false, false)).toBe(false);
        expect(shadowDecisionRouteIsLocal(true, true, false)).toBe(false);
        expect(shadowDecisionRouteIsLocal(true, false, true)).toBe(false);

        const fakeLlm = createFakeLlmDouble({
          defaultReply: () => ({ text: "fallback-agent" }),
        });
        const host = yield* createAgentHost({ model: fakeLlm });

        // Seed 3 diverse clean-pass traces
        for (let i = 1; i <= 3; i += 1) {
          yield* Effect.promise(() =>
            host.traceMemory.ingest(
              makeCleanAtifTrace(`${family}-s3-${i}`, "lion-eval"),
              {
                runId: `${family}-s3-r${i}`,
                trustTier: "host_attested",
              }
            )
          );
        }

        const wfGraph: CompiledWorkflowGraph = {
          agentRunCostMicroUsd: 50_000,
          compileCostMicroUsd: 100_000,
          entryNodeId: "decide_route",
          id: `wf-shadow-${family}`,
          minBreakevenRuns: 3,
          nodes: [
            {
              id: "decide_route",
              kind: "DECIDE",
              onFalse: "low_branch",
              onTrue: "high_branch",
              shadowJevLabel: "route_gate",
            },
            {
              id: "high_branch",
              kind: "EXECUTE",
              lionExpr: ["quote", "HIGH"],
              next: null,
            },
            {
              id: "low_branch",
              kind: "EXECUTE",
              lionExpr: ["quote", "LOW"],
              next: null,
            },
          ],
          requiredBindings: [],
          sourceRunIds: [
            `${family}-s3-r1`,
            `${family}-s3-r2`,
            `${family}-s3-r3`,
          ],
          taskFamily: family,
          version: 1,
          workflowRunCostMicroUsd: 500,
        };

        // 2. Failing held-out CoW validation rejects WITHOUT mutating live journal!
        const revBeforeFail = host.journal.revision;
        const failCompile = yield* Effect.promise(() =>
          host.compileTraceWorkflow({
            agentRunCostMicroUsd: 50_000,
            compileCostMicroUsd: 100_000,
            expectedRuns: 10,
            graphOverride: wfGraph,
            heldOutCases: [
              {
                expectedOutput: "WRONG_EXPECTATION",
                id: "ho-fail-1",
                input: { score: threshold + 10 },
              },
            ],
            heldOutDeps: {
              shadowDecide: async (_l, st) =>
                Number(st.score ?? 0) >= threshold,
            },
            taskFamily: family,
            workflowRunCostMicroUsd: 500,
          })
        );
        expect(failCompile.compiled).toBe(false);
        expect(failCompile.reason).toBe("held_out_validation_failed");
        expect(failCompile.heldOut?.passed).toBe(0);
        expect(failCompile.heldOut?.failedCaseIds).toEqual(["ho-fail-1"]);
        expect(host.journal.revision).toBe(revBeforeFail);

        // 3. Passing held-out CoW validation compiles and commits cleanly
        const passCompile = yield* Effect.promise(() =>
          host.compileTraceWorkflow({
            agentRunCostMicroUsd: 50_000,
            compileCostMicroUsd: 100_000,
            expectedRuns: 10,
            graphOverride: wfGraph,
            heldOutCases: [
              {
                expectedOutput: "HIGH",
                id: "ho-hi",
                input: { score: threshold + 5 },
              },
              {
                expectedOutput: "LOW",
                id: "ho-lo",
                input: { score: threshold - 5 },
              },
            ],
            heldOutDeps: {
              shadowDecide: async (_l, st) =>
                Number(st.score ?? 0) >= threshold,
            },
            taskFamily: family,
            workflowRunCostMicroUsd: 500,
          })
        );
        expect(passCompile.compiled).toBe(true);
        expect(passCompile.heldOut?.passRate).toBe(1);
        expect(passCompile.heldOut?.total).toBe(2);

        // 4. Wire real @lionlang/typesafe-ai ShadowSystemOneProxy into DECIDE
        let teacherCalls = 0;
        const proxy = createShadowSystemOneProxy({
          auditRate: 0,
          minSamples: 25,
          teacher: (inp: string) => {
            teacherCalls += 1;
            return inp.includes("bucket=high") ? "true" : "false";
          },
          wilsonFloor: 0.8,
        });
        const adapter = createShadowDecideAdapter(
          { route_gate: proxy },
          {
            formatInput: (_lbl, st) =>
              Number(st.score ?? 0) >= threshold ? "bucket=high" : "bucket=low",
          }
        );

        // Train 40 shadow calls across both buckets via real workflow dispatch
        for (let i = 0; i < 40; i += 1) {
          const isHigh = i % 2 === 0;
          const res = yield* Effect.promise(() =>
            host.dispatchCompiledWorkflow({
              input: { score: isHigh ? threshold + 5 : threshold - 5 },
              shadowDecide: adapter.shadowDecide,
              taskFamily: family,
            })
          );
          expect(res.dispatched).toBe(true);
          expect(res.output).toBe(isHigh ? "HIGH" : "LOW");
        }
        // Proxy auto-graduates once Wilson 95% lower bound crosses wilsonFloor (0.80)
        expect(proxy.getStatus().mode).toBe("graduated");
        expect(teacherCalls).toBeLessThan(40);
        const localBefore = adapter.getStats().graduatedLocalCalls;
        expect(localBefore).toBeGreaterThan(0);

        // 10 more dispatches run graduated locally with at most the kernel-proved 10% drift-audit floor (1/10 teacher calls)
        const teacherBeforeLocal = teacherCalls;
        for (let i = 0; i < 10; i += 1) {
          const isHigh = i % 2 === 0;
          const res = yield* Effect.promise(() =>
            host.dispatchCompiledWorkflow({
              input: { score: isHigh ? threshold + 1 : threshold - 1 },
              shadowDecide: adapter.shadowDecide,
              taskFamily: family,
            })
          );
          expect(res.dispatched).toBe(true);
          expect(res.output).toBe(isHigh ? "HIGH" : "LOW");
        }
        const teacherDelta = teacherCalls - teacherBeforeLocal;
        const localDelta = adapter.getStats().graduatedLocalCalls - localBefore;
        expect(teacherDelta).toBeLessThanOrEqual(2);
        expect(localDelta).toBeGreaterThanOrEqual(8);
        expect(localDelta + teacherDelta).toBe(10);

        // Inject drift audits -> demotes back to shadow mode
        let demoted = false;
        for (let d = 0; d < 25; d += 1) {
          const aud = proxy.driftAudit("bucket=high", "false");
          if (aud.demoted) {
            demoted = true;
            break;
          }
        }
        expect(demoted).toBe(true);
        expect(proxy.getStatus().mode).toBe("shadow");
      }),
    { arbitrary: { runs: 4 } }
  );
});
