import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  agentStep,
  composeWorkflowOptics,
  createAgentHost,
  type ModelAdapter,
  makeWorkflowBindings,
  reparametrization2Cell,
  reparametrizeWorkflowOptic,
  runWorkflowOptic,
  runWorkflowOpticFeedbackLoop,
  WORKFLOW_COMBINATOR_BINDINGS,
  workflowOptic,
} from "@lionlang/agent/runtime";
import {
  clampOpticFeedbackIterations,
  isOpticCoplayCheaperThanFullReplay,
  shouldRouteOpticCoplay,
  shouldUseSpillResidualRef,
} from "@lionlang/agent/workflow-optics-kernel";
import { verifyUiTree } from "@lionlang/ui/verify";
import { Arbitrary, Effect, Schema } from "effect";
import { handleOpsBoardAction, OPS_BOARD_QUERY_PRESETS } from "../ops-board.ts";
import { collectOpsSnapshot } from "../ops-snapshot.ts";
import {
  buildOpsDashboardUi,
  createDefaultOpsUiState,
  runOpsFormalVerification,
} from "../ops-ui.ts";
import { openSharedQueueSession } from "../queue-cli.ts";
import {
  queryWorkFeatureWiring,
  recordWorkFeatureWiring,
} from "../work-provenance.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");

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

describe("Workflow optics Mission Control & AGENTS.md wiring + dogfooding", () => {
  it("verifies all 11 modular Mission Control formal/SMT and TLA+ proofs for workflow-optics", () => {
    const checks = runOpsFormalVerification(REPO_ROOT);
    for (const reqName of [
      "workflow_optics:coplay_replay_break_even",
      "workflow_optics:spill_residual_ref_fail_closed",
      "workflow_optics:feedback_loop_clamp_bounds_and_idempotence",
      "workflow_optics:coplay_routing_fail_closed",
      "workflow_optics:coplay_replay_savings_smt",
      "workflow_optics:define_then_enumerate_surface",
      "tla:workflow_optics_bounded_feedback_and_spill_safety",
      "tla:buggy_unbounded_feedback_loop_caught",
      "tla:buggy_inline_oversized_residual_caught",
      "tla:workflow_optics_feedback_loop_liveness",
      "tla:workflow_optics_refines_play_coplay_contract",
    ]) {
      const match = checks.find((c) => c.name === reqName);
      expect(match, `Missing Mission Control proof ${reqName}`).toBeDefined();
      expect(
        match?.holds,
        `Mission Control proof ${reqName} failed: ${match?.detail ?? ""}`
      ).toBe(true);
      expect(match?.valid, `Proof ${reqName} proof/valid? false`).toBe(true);
    }
  });

  it.prop(
    "kernel gates preserve break-even replay savings, fail-closed spill offloading, clamped loop bounds, and coplay depth guards",
    {
      depth: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: -2 }))
      ),
      failStage: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: 0 }))
      ),
      hardCap: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 16, minimum: -2 }))
      ),
      hasHandler: Schema.Boolean,
      inlineMaxChars: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 1024, minimum: -16 }))
      ),
      maxDepth: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: -2 }))
      ),
      payloadChars: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 2048, minimum: 0 }))
      ),
      requested: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 24, minimum: -4 }))
      ),
      residualCost: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 700, minimum: -10 }))
      ),
      routeOnSuccess: Schema.Boolean,
      stageCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: 0 }))
      ),
      stageOk: Schema.Boolean,
    },
    ({
      depth,
      failStage,
      hardCap,
      hasHandler,
      inlineMaxChars,
      maxDepth,
      payloadChars,
      requested,
      residualCost,
      routeOnSuccess,
      stageCount,
      stageOk,
    }) => {
      const expectedCheaper =
        stageCount >= 2 &&
        failStage >= 2 &&
        failStage <= stageCount &&
        residualCost >= 0 &&
        residualCost < (failStage - 1) * 100;
      expect(
        isOpticCoplayCheaperThanFullReplay(
          stageCount,
          failStage,
          100,
          residualCost
        )
      ).toBe(expectedCheaper);

      expect(shouldUseSpillResidualRef(payloadChars, inlineMaxChars)).toBe(
        inlineMaxChars <= 0 || payloadChars > inlineMaxChars
      );

      const clamped = clampOpticFeedbackIterations(requested, hardCap);
      const effectiveCap = Math.max(1, hardCap);
      expect(clamped).toBeGreaterThanOrEqual(1);
      expect(clamped).toBeLessThanOrEqual(effectiveCap);
      expect(clampOpticFeedbackIterations(clamped, hardCap)).toBe(clamped);

      expect(
        shouldRouteOpticCoplay(
          hasHandler,
          routeOnSuccess,
          stageOk,
          depth,
          maxDepth
        )
      ).toBe(
        hasHandler &&
          (routeOnSuccess || !stageOk) &&
          depth >= 0 &&
          maxDepth >= 0 &&
          depth <= maxDepth
      );
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect(
    "dogfoods Para(Optic) workflow optics, Mission Control Board workflow-optics-smt preset, work/feature_wiring, and verified UI tabs",
    () =>
      Effect.gen(function* () {
        expect(OPS_BOARD_QUERY_PRESETS["workflow-optics-smt"]).toBeDefined();

        const tmp = mkdtempSync(join(tmpdir(), "lion-optics-wiring-"));
        try {
          const storePath = join(tmp, "project.sqlite");
          const handle = yield* Effect.promise(() =>
            openSharedQueueSession(REPO_ROOT, storePath)
          );
          try {
            // 1. Evaluate the new Mission Control Board SMT preset live
            const defaults = createDefaultOpsUiState();
            const boardRes = yield* Effect.promise(() =>
              handleOpsBoardAction({
                action: {
                  preset: "workflow-optics-smt",
                  type: "board-eval-preset",
                },
                drafts: defaults.drafts,
                replicaHandle: handle,
                repoRoot: REPO_ROOT,
                storePath,
              })
            );
            expect(boardRes.boardEvalResult?.ok).toBe(true);
            expect(boardRes.boardEvalResult?.holds).toBe(true);
            expect(boardRes.boardEvalResult?.valid).toBe(true);
            expect(boardRes.boardEvalResult?.engine).toBe("proof/smt");

            // 2. Dogfood live Para(Optic) bidirectional workflow optics with reparametrization + feedback loop
            const model: ModelAdapter = {
              generate: (request) => {
                const lastUser = [...request.messages]
                  .reverse()
                  .find((m) => m.role === "user");
                const inputs = extractStructuredInputs(lastUser?.content ?? "");
                const threshold = Number(inputs.threshold ?? 0);
                const prev = inputs.previous as
                  | { readonly score?: number }
                  | undefined;
                if (prev === undefined) {
                  return Effect.succeed({
                    text: JSON.stringify({ score: threshold }),
                  });
                }
                const score = Number(prev.score ?? 0);
                return Effect.succeed({
                  text: JSON.stringify({
                    accepted: score >= 10,
                    score,
                  }),
                });
              },
              summarize: () => Effect.succeed("summary"),
            };

            const host = yield* createAgentHost({ model });
            const bindings = makeWorkflowBindings(host);
            for (const key of WORKFLOW_COMBINATOR_BINDINGS) {
              expect(typeof bindings[key]).toBe("function");
            }

            const scale2Cell = reparametrization2Cell({
              backward: (_outer, innerUpdate) => ({
                threshold: Number(innerUpdate.threshold ?? 0),
              }),
              forward: (outer) => ({
                threshold: Number(outer.threshold ?? 0) * 2,
              }),
              id: "double-threshold",
            });

            const produceStage = reparametrizeWorkflowOptic(
              workflowOptic({
                coplay: (_ctx, signal) => ({
                  paramUpdate: {
                    threshold:
                      Number(
                        (signal.counterexample as { readonly score?: number })
                          ?.score ?? 0
                      ) + 5,
                  },
                }),
                id: "produce",
                play: agentStep({
                  id: "produce-agent",
                  task: "Produce candidate score",
                }),
              }),
              scale2Cell
            );

            const verifyStage = workflowOptic({
              coplay: (ctx, signal) => ({
                inputFeedback: {
                  ...signal,
                  counterexample: ctx.input,
                },
              }),
              id: "verify",
              play: agentStep({
                id: "verify-agent",
                task: "Verify candidate score >= 10",
              }),
              returnSchema: [
                "schema/open",
                {
                  accepted: true,
                  score: "value/number?",
                },
              ],
            });

            const pipelineOptic = composeWorkflowOptics(
              [produceStage, verifyStage],
              { id: "dogfood-verify-loop", stageCostEstimate: 100 }
            );

            const singleFail = yield* Effect.promise(() =>
              runWorkflowOptic(host, pipelineOptic, {
                params: { threshold: 2 },
              })
            );
            expect(singleFail.ok).toBe(false);
            expect(singleFail.coplaySavingsVerified).toBe(true);
            expect(singleFail.coplayTrace.length).toBeGreaterThanOrEqual(1);

            const loopRes = yield* Effect.promise(() =>
              runWorkflowOpticFeedbackLoop(host, pipelineOptic, {
                hardCap: 4,
                initialParams: { threshold: 2 },
                maxIterations: 4,
              })
            );
            expect(loopRes.converged).toBe(true);
            expect(loopRes.iterations).toBe(2);
            expect(loopRes.lastResult.ok).toBe(true);

            // 3. Record work/feature_wiring & verify Mission Control snapshot + UI tree
            yield* Effect.promise(() =>
              recordWorkFeatureWiring(handle.session, {
                agentsMdWired: true,
                area: "agent",
                dogfoodStatus: "active",
                featureId:
                  "res-khio-parametrized-bidirectional-workflow-optics",
                opsWired: true,
              })
            );
            const wiringRows = yield* Effect.promise(() =>
              queryWorkFeatureWiring(handle.session)
            );
            expect(
              wiringRows.some(
                (w) =>
                  w.featureId ===
                    "res-khio-parametrized-bidirectional-workflow-optics" &&
                  w.opsWired &&
                  w.agentsMdWired &&
                  w.dogfoodStatus === "active"
              )
            ).toBe(true);

            const snap = yield* Effect.promise(() =>
              collectOpsSnapshot({
                handle,
                repoRoot: REPO_ROOT,
                storePath,
              })
            );
            const cleanSnap = {
              ...snap,
              inboxItems: [],
              researchRuns: [],
              roadmap: [],
              scoutLeads: [],
              workerRuns: [],
            };
            for (const tab of ["overview", "board", "proofs"] as const) {
              const ui = buildOpsDashboardUi(
                cleanSnap,
                { ...defaults, activeTab: tab },
                [],
                REPO_ROOT
              );
              const report = yield* verifyUiTree(ui);
              expect(report.violations).toEqual([]);
            }
          } finally {
            handle.close();
          }
        } finally {
          rmSync(tmp, { force: true, recursive: true });
        }
      })
  );

  it("documents Para(Optic) bidirectional workflow optics in docs-model/repo/{agents,guidelines}.json", () => {
    const agentsModel = readFileSync(
      join(REPO_ROOT, "docs-model/repo/agents.json"),
      "utf8"
    );
    const guidelinesModel = readFileSync(
      join(REPO_ROOT, "docs-model/repo/guidelines.json"),
      "utf8"
    );
    expect(agentsModel).toContain("Para(Optic)");
    expect(agentsModel).toContain("workflow-optics-kernel.ts");
    expect(guidelinesModel).toContain("workflowOptic");
    expect(guidelinesModel).toContain("runWorkflowOpticFeedbackLoop");
    expect(guidelinesModel).toContain("workflow-optics-smt");
  });
});
