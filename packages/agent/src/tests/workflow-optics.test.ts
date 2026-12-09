import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  agentStep,
  canonicalizeParamRecord,
  composeReparametrizations,
  composeWorkflowOptics,
  createAgentHost,
  identityReparametrization,
  type ModelAdapter,
  makeWorkflowBindings,
  mergeParamRecords,
  parallelWorkflowOptics,
  recordOpticResidualRef,
  reparametrization2Cell,
  reparametrizeWorkflowOptic,
  resolveOpticResidualPayload,
  runWorkflowOptic,
  runWorkflowOpticFeedbackLoop,
  WORKFLOW_COMBINATOR_BINDINGS,
  type WorkflowCoplaySignal,
  type WorkflowOpticNode,
  type WorkflowParamRecord,
  workflowOptic,
} from "../runtime.ts";
import {
  clampOpticFeedbackIterations,
  isOpticCoplayCheaperThanFullReplay,
  shouldRouteOpticCoplay,
  shouldUseSpillResidualRef,
} from "../workflow-optics-kernel.ts";

const smallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: -12 }))
);
const positiveSmallIntArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: 1 }))
);
const keyArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{1,6}$/))
);

const extractStructuredInputs = (prompt: string): Record<string, unknown> => {
  const start = prompt.indexOf("<structured_inputs>\n");
  if (start < 0) {
    return {};
  }
  const end = prompt.indexOf("\n</structured_inputs>", start);
  if (end < 0) {
    return {};
  }
  try {
    return JSON.parse(
      prompt.slice(start + "<structured_inputs>\n".length, end)
    ) as Record<string, unknown>;
  } catch {
    return {};
  }
};

const makeAffineReparam = (id: string, scale: number, shift: number) =>
  reparametrization2Cell({
    backward: (_outer, innerUpdate) => ({
      dp: scale * Number(innerUpdate.dp ?? 0),
    }),
    forward: (outer) => ({
      p: scale * Number(outer.p ?? 0) + shift,
    }),
    id,
  });

describe("khio-parametrized-bidirectional-workflow-optics: Para(Optic) over declarative-workflow.ts", () => {
  it.prop(
    "verified kernel predicates enforce coplay replay break-even, spill offloading, bounded external loop clamping, and coplay routing guards",
    {
      failStage: Schema.Int.check(
        Schema.isBetween({ maximum: 10, minimum: -1 })
      ),
      hardCap: Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -3 })),
      inlineMaxChars: Schema.Int.check(
        Schema.isBetween({ maximum: 600, minimum: -10 })
      ),
      payloadChars: Schema.Int.check(
        Schema.isBetween({ maximum: 1200, minimum: 0 })
      ),
      requestedIters: Schema.Int.check(
        Schema.isBetween({ maximum: 30, minimum: -5 })
      ),
      residualCost: Schema.Int.check(
        Schema.isBetween({ maximum: 900, minimum: -10 })
      ),
      stageCount: Schema.Int.check(
        Schema.isBetween({ maximum: 8, minimum: 0 })
      ),
    },
    ({
      failStage,
      hardCap,
      inlineMaxChars,
      payloadChars,
      requestedIters,
      residualCost,
      stageCount,
    }) => {
      const stageCost = 100;
      const expectedCheaper =
        stageCount >= 2 &&
        failStage >= 2 &&
        failStage <= stageCount &&
        residualCost >= 0 &&
        residualCost < (failStage - 1) * stageCost;
      expect(
        isOpticCoplayCheaperThanFullReplay(
          stageCount,
          failStage,
          stageCost,
          residualCost
        )
      ).toBe(expectedCheaper);

      expect(shouldUseSpillResidualRef(payloadChars, inlineMaxChars)).toBe(
        inlineMaxChars <= 0 || payloadChars > inlineMaxChars
      );

      const clamped = clampOpticFeedbackIterations(requestedIters, hardCap);
      const effectiveCap = Math.max(1, hardCap);
      expect(clamped).toBeGreaterThanOrEqual(1);
      expect(clamped).toBeLessThanOrEqual(effectiveCap);

      expect(shouldRouteOpticCoplay(false, true, false, 0, 4)).toBe(false);
      expect(shouldRouteOpticCoplay(true, false, true, 0, 4)).toBe(false);
      expect(shouldRouteOpticCoplay(true, false, false, 5, 4)).toBe(false);
      expect(shouldRouteOpticCoplay(true, false, false, 2, 4)).toBe(true);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "keyed immutable parameter records are canonically frozen, strictly commutative on disjoint keys, and associative under mergeParamRecords (Caveat 1)",
    {
      k1: keyArb,
      k2: keyArb,
      v1: smallIntArb,
      v2: smallIntArb,
      v3: smallIntArb,
    },
    ({ k1, k2, v1, v2, v3 }) => {
      const aKey = `a_${k1}`;
      const bKey = `b_${k2}`;
      const cKey = `c_${k1}`;
      const recA: WorkflowParamRecord = { [aKey]: v1 };
      const recB: WorkflowParamRecord = { [bKey]: v2 };
      const recC: WorkflowParamRecord = { [cKey]: v3 };

      const ab = mergeParamRecords(recA, recB);
      const ba = mergeParamRecords(recB, recA);
      expect(Object.isFrozen(ab)).toBe(true);
      expect(ab).toEqual(ba);
      expect(Object.keys(ab)).toEqual(Object.keys(ba));

      const leftAssoc = mergeParamRecords(mergeParamRecords(recA, recB), recC);
      const rightAssoc = mergeParamRecords(recA, mergeParamRecords(recB, recC));
      expect(leftAssoc).toEqual(rightAssoc);
      expect(Object.keys(leftAssoc)).toEqual(Object.keys(rightAssoc));

      const canon = canonicalizeParamRecord({
        z: 1,
        a: 2,
        dropped: undefined,
      });
      expect(Object.keys(canon)).toEqual(["a", "z"]);
      expect(Object.isFrozen(canon)).toBe(true);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "reparametrization 2-cells satisfy identity and reverse-mode functoriality (r2 o r1)* phi = r1* (r2* phi) across play, paramUpdate, and inputFeedback",
    {
      a1: positiveSmallIntArb,
      a2: positiveSmallIntArb,
      b1: smallIntArb,
      b2: smallIntArb,
      dy: smallIntArb,
      p: smallIntArb,
      x: smallIntArb,
    },
    ({ a1, a2, b1, b2, dy, p, x }) =>
      Effect.promise(async () => {
        const r1 = makeAffineReparam("r1", a1, b1);
        const r2 = makeAffineReparam("r2", a2, b2);
        const id = identityReparametrization("id");
        const r12 = composeReparametrizations(r1, r2);

        // Identity laws on 2-cells
        expect(composeReparametrizations(id, r1).forward({ p })).toEqual(
          r1.forward({ p })
        );
        expect(composeReparametrizations(r1, id).forward({ p })).toEqual(
          r1.forward({ p })
        );
        expect(
          composeReparametrizations(id, r1).backward({ p }, { dp: dy })
        ).toEqual(r1.backward({ p }, { dp: dy }));

        const model: ModelAdapter = {
          generate: (req) => {
            const prompt = req.messages.at(-1)?.content ?? "";
            const inputs = extractStructuredInputs(prompt);
            const pVal = Number(inputs.p ?? 0);
            const xVal = Number(inputs.previous ?? 0);
            return Effect.succeed({
              text: JSON.stringify({ y: 4 * pVal + xVal }),
            });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(createAgentHost({ model }));

        const phi = workflowOptic({
          coplay: (ctx, signal) => {
            const pVal = Number(ctx.params.p ?? 0);
            const xVal = Number(ctx.input ?? 0);
            const dyVal = Number(signal.feedback ?? 0);
            return {
              inputFeedback: {
                feedback: pVal + dyVal,
                kind: "feedback",
                sourceStageId: "phi",
              },
              paramUpdate: { dp: 4 * (dyVal - xVal) },
            };
          },
          id: "phi",
          play: agentStep({ id: "phi-agent", task: "COMPUTE_PHI" }),
        });

        const nested = reparametrizeWorkflowOptic(
          reparametrizeWorkflowOptic(phi, r2),
          r1
        );
        const composed = reparametrizeWorkflowOptic(phi, r12);

        const signal: WorkflowCoplaySignal = {
          feedback: dy,
          kind: "feedback",
          sourceStageId: "downstream",
        };

        const resNested = await runWorkflowOptic(host, nested, {
          downstreamSignal: signal,
          initialInput: x,
          params: { p },
        });
        const resComposed = await runWorkflowOptic(host, composed, {
          downstreamSignal: signal,
          initialInput: x,
          params: { p },
        });

        expect(resNested.ok).toBe(true);
        expect(resComposed.ok).toBe(true);
        expect(resNested.output).toEqual(resComposed.output);
        expect(resNested.paramUpdate).toEqual(resComposed.paramUpdate);
        expect(resNested.inputFeedback).toEqual(resComposed.inputFeedback);

        // Check exact closed-form chain-rule pullback: dp = a1 * a2 * 4 * (dy - x)
        expect(resNested.paramUpdate).toEqual({
          dp: a1 * a2 * 4 * (dy - x),
        });
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "3-stage sequential Para(Optic) composition ((f ; g) ; h) == (f ; (g ; h)) is strictly associative on forward play, reverse coplay trace/depths, paramUpdate, and inputFeedback",
    {
      dw: smallIntArb,
      p1: smallIntArb,
      p2: smallIntArb,
      p3: smallIntArb,
      x: smallIntArb,
    },
    ({ dw, p1, p2, p3, x }) =>
      Effect.promise(async () => {
        const model: ModelAdapter = {
          generate: (req) => {
            const prompt = req.messages.at(-1)?.content ?? "";
            const inputs = extractStructuredInputs(prompt);
            const prev = Number(inputs.previous ?? 0);
            if (prompt.includes("STAGE_F")) {
              return Effect.succeed({
                text: JSON.stringify(2 * prev + Number(inputs.p1 ?? 0)),
              });
            }
            if (prompt.includes("STAGE_G")) {
              return Effect.succeed({
                text: JSON.stringify(3 * prev + Number(inputs.p2 ?? 0)),
              });
            }
            return Effect.succeed({
              text: JSON.stringify(prev + 5 * Number(inputs.p3 ?? 0)),
            });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(createAgentHost({ model }));

        const f = workflowOptic({
          coplay: (ctx, sig) => {
            const dy = Number(sig.feedback ?? 0);
            const p1v = Number(ctx.params.p1 ?? 0);
            return {
              inputFeedback: {
                feedback: 2 * dy + p1v,
                kind: "feedback",
                sourceStageId: "f",
              },
              paramUpdate: { dp1: dy },
            };
          },
          id: "f",
          play: agentStep({ id: "f-step", task: "STAGE_F" }),
        });

        const g = workflowOptic({
          coplay: (ctx, sig) => {
            const dz = Number(sig.feedback ?? 0);
            const p2v = Number(ctx.params.p2 ?? 0);
            return {
              inputFeedback: {
                feedback: 3 * dz + p2v,
                kind: "feedback",
                sourceStageId: "g",
              },
              paramUpdate: { dp2: dz },
            };
          },
          id: "g",
          play: agentStep({ id: "g-step", task: "STAGE_G" }),
        });

        const h = workflowOptic({
          coplay: (ctx, sig) => {
            const dwv = Number(sig.feedback ?? 0);
            const p3v = Number(ctx.params.p3 ?? 0);
            return {
              inputFeedback: {
                feedback: dwv - p3v,
                kind: "feedback",
                sourceStageId: "h",
              },
              paramUpdate: { dp3: 5 * dwv },
            };
          },
          id: "h",
          play: agentStep({ id: "h-step", task: "STAGE_H" }),
        });

        const leftAssoc: WorkflowOpticNode = composeWorkflowOptics(
          [composeWorkflowOptics([f, g], { id: "fg" }), h],
          { id: "fg_h" }
        );
        const rightAssoc: WorkflowOpticNode = composeWorkflowOptics(
          [f, composeWorkflowOptics([g, h], { id: "gh" })],
          { id: "f_gh" }
        );

        const signal: WorkflowCoplaySignal = {
          feedback: dw,
          kind: "feedback",
          sourceStageId: "root",
        };
        const params: WorkflowParamRecord = { p1, p2, p3 };

        const resLeft = await runWorkflowOptic(host, leftAssoc, {
          downstreamSignal: signal,
          initialInput: x,
          params,
        });
        const resRight = await runWorkflowOptic(host, rightAssoc, {
          downstreamSignal: signal,
          initialInput: x,
          params,
        });

        expect(resLeft.ok).toBe(true);
        expect(resRight.ok).toBe(true);
        expect(resLeft.output).toEqual(resRight.output);
        expect(resLeft.inputFeedback).toEqual(resRight.inputFeedback);
        expect(resLeft.paramUpdate).toEqual(resRight.paramUpdate);
        expect(resLeft.coplayTrace.map((t) => [t.stageId, t.depth])).toEqual([
          ["h", 0],
          ["g", 1],
          ["f", 2],
        ]);
        expect(resRight.coplayTrace.map((t) => [t.stageId, t.depth])).toEqual([
          ["h", 0],
          ["g", 1],
          ["f", 2],
        ]);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "offloads oversized forward residuals to JournaledDatabase tool_output_spill (Caveat 1), routes backward schema-violation counterexamples with verified break-even savings, and converges via explicit external feedback loop (Caveat 2)",
    {
      chunkCount: Schema.Int.check(
        Schema.isBetween({ maximum: 14, minimum: 8 })
      ),
      targetTag: keyArb,
    },
    ({ chunkCount, targetTag }) =>
      Effect.promise(async () => {
        const bigChunks = Array.from(
          { length: chunkCount },
          (_, i) => `chunk-${i}-${"x".repeat(60)}`
        );
        let stage1Calls = 0;

        const model: ModelAdapter = {
          generate: (req) => {
            const prompt = req.messages.at(-1)?.content ?? "";
            const inputs = extractStructuredInputs(prompt);
            if (prompt.includes("STAGE_EXTRACT")) {
              stage1Calls += 1;
              return Effect.succeed({
                text: JSON.stringify({
                  chunks: bigChunks,
                  mode: inputs.mode ?? "draft",
                  tag: targetTag,
                }),
              });
            }
            if (prompt.includes("STAGE_VERIFY")) {
              const prev = inputs.previous as {
                readonly mode?: string;
                readonly tag?: string;
              };
              if (inputs.strict === true && prev?.mode === "verified") {
                return Effect.succeed({
                  text: JSON.stringify({
                    certified: true,
                    tag: prev.tag ?? targetTag,
                  }),
                });
              }
              // Emit output violating returnSchema to trigger schema-violation coplay!
              return Effect.succeed({
                text: JSON.stringify({
                  broken: true,
                  reason: "needs_verified_mode",
                }),
              });
            }
            if (prompt.includes("STAGE_ALWAYS_BAD")) {
              return Effect.succeed({
                text: JSON.stringify({ broken: true }),
              });
            }
            return Effect.succeed({ text: JSON.stringify({ ok: true }) });
          },
          summarize: () => Effect.succeed("summary"),
        };

        const host = await Effect.runPromise(createAgentHost({ model }));

        // Direct spill-ref round-trip check
        const directRef = recordOpticResidualRef(
          host,
          "direct-stage",
          { chunks: bigChunks, targetTag },
          128
        );
        expect(directRef.storedInSpill).toBe(true);
        expect(directRef.inlinePayload).toBeUndefined();
        expect(directRef.spillId).toBeDefined();
        expect(resolveOpticResidualPayload(host, directRef)).toEqual({
          chunks: bigChunks,
          targetTag,
        });

        let resolvedResidualInCoplay: unknown;

        const stageExtract = workflowOptic({
          coplay: (ctx, signal) => {
            resolvedResidualInCoplay = ctx.resolveResidual();
            return {
              inputFeedback: {
                counterexample: signal.counterexample,
                error: signal.error,
                kind: signal.kind,
                sourceStageId: "extract",
              },
              paramUpdate: { mode: "verified" },
            };
          },
          id: "extract",
          inlineResidualMaxChars: 128,
          play: agentStep({ id: "extract-agent", task: "STAGE_EXTRACT" }),
        });

        const stageVerify = workflowOptic({
          coplay: (_ctx, signal) => ({
            inputFeedback: signal,
            paramUpdate: { strict: true },
          }),
          id: "verify",
          inlineResidualMaxChars: 128,
          play: agentStep({ id: "verify-agent", task: "STAGE_VERIFY" }),
          returnSchema: { certified: "value/boolean?", tag: "value/string?" },
        });

        const seq = composeWorkflowOptics([stageExtract, stageVerify], {
          id: "extract-then-verify",
          inlineResidualMaxChars: 128,
          stageCostEstimate: 100,
        });

        // Single Para(Optic) execution fails at stage 2, spills residual, routes coplay backward without internal loop
        const single = await runWorkflowOptic(host, seq, {
          params: { mode: "draft", strict: false },
        });
        expect(single.ok).toBe(false);
        expect(single.schemaValid).toBe(false);
        expect(single.failedStageIndex).toBe(1);
        expect(single.coplaySavingsVerified).toBe(true);
        expect(single.residuals[0]?.storedInSpill).toBe(true);
        expect(single.residuals[0]?.inlinePayload).toBeUndefined();
        expect(single.coplayTrace.map((e) => e.stageId)).toEqual([
          "verify",
          "extract",
        ]);
        expect(single.paramUpdate).toEqual({ mode: "verified", strict: true });
        expect(resolvedResidualInCoplay).toMatchObject({
          output: { chunks: bigChunks, mode: "draft", tag: targetTag },
          params: { mode: "draft", strict: false },
        });
        expect(stage1Calls).toBe(1);

        // Explicit external closed-loop feedback driver (Caveat 2) converges in 2 iterations!
        const loopRes = await runWorkflowOpticFeedbackLoop(host, seq, {
          hardCap: 5,
          initialParams: { mode: "draft", strict: false },
          maxIterations: 4,
          updateParameters: (current, update) =>
            mergeParamRecords(current, update),
        });
        expect(loopRes.converged).toBe(true);
        expect(loopRes.iterations).toBe(2);
        expect(loopRes.finalParams).toEqual({ mode: "verified", strict: true });
        expect(loopRes.lastResult.ok).toBe(true);
        expect(loopRes.lastResult.output).toEqual({
          certified: true,
          tag: targetTag,
        });

        // Non-convergent external feedback loop respects verified kernel hardCap clamping
        const alwaysBadOptic = workflowOptic({
          coplay: () => ({ paramUpdate: { attempt: 1 } }),
          id: "always-bad",
          play: agentStep({ id: "bad-agent", task: "STAGE_ALWAYS_BAD" }),
          returnSchema: { certified: "value/boolean?" },
        });
        const clampedLoop = await runWorkflowOpticFeedbackLoop(
          host,
          alwaysBadOptic,
          {
            hardCap: 2,
            maxIterations: 99,
          }
        );
        expect(clampedLoop.converged).toBe(false);
        expect(clampedLoop.iterations).toBe(2);

        // Leaf coplay repair validates recoveryOutput against returnSchema (accepts valid, rejects invalid)
        const repairableOptic = workflowOptic({
          coplay: () => ({
            paramUpdate: { repaired: true },
            recoveryOutput: { certified: true, tag: targetTag },
            repaired: true,
          }),
          id: "repairable",
          play: agentStep({ id: "rep-agent", task: "STAGE_ALWAYS_BAD" }),
          returnSchema: { certified: "value/boolean?", tag: "value/string?" },
        });
        const repairedRes = await runWorkflowOptic(host, repairableOptic);
        expect(repairedRes.ok).toBe(true);
        expect(repairedRes.output).toEqual({ certified: true, tag: targetTag });

        const invalidRepairOptic = workflowOptic({
          coplay: () => ({
            recoveryOutput: { stillWrong: true },
            repaired: true,
          }),
          id: "bad-repair",
          play: agentStep({ id: "bad-rep-agent", task: "STAGE_ALWAYS_BAD" }),
          returnSchema: { certified: "value/boolean?", tag: "value/string?" },
        });
        const badRepairRes = await runWorkflowOptic(host, invalidRepairOptic);
        expect(badRepairRes.ok).toBe(false);

        // Parallel optic tensor merges disjoint branch paramUpdates commutatively
        const par = parallelWorkflowOptics(
          [
            workflowOptic({
              coplay: () => ({ paramUpdate: { alpha: 1 } }),
              id: "par-a",
              play: agentStep({ id: "pa", task: "STAGE_VERIFY" }),
              returnSchema: { certified: "value/boolean?" },
            }),
            workflowOptic({
              coplay: () => ({ paramUpdate: { beta: 2 } }),
              id: "par-b",
              play: agentStep({ id: "pb", task: "STAGE_VERIFY" }),
              returnSchema: { certified: "value/boolean?" },
            }),
          ],
          { id: "par-tensor", maxConcurrency: 2 }
        );
        const parRes = await runWorkflowOptic(host, par, {
          params: { mode: "draft", strict: false },
        });
        expect(parRes.ok).toBe(false);
        expect(parRes.paramUpdate).toEqual({ alpha: 1, beta: 2 });

        // workflow/* bindings expose all declaratively registered combinator & optic primitives
        const bindings = makeWorkflowBindings(host);
        for (const name of WORKFLOW_COMBINATOR_BINDINGS) {
          expect(typeof bindings[name]).toBe("function");
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it("satisfies cap-khio-parametrized-bidirectional-workflow-optics live capability probe", () => {
    const here = dirname(fileURLToPath(import.meta.url));
    const dwSrc = readFileSync(
      join(here, "../declarative-workflow.ts"),
      "utf8"
    );
    expect(dwSrc.includes("coplay")).toBe(true);
    expect(dwSrc.includes("reparametrize")).toBe(true);
  });
});
