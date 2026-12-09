import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  DEFAULT_TOOL_CATALOG,
  getToolDirectionSchema,
} from "../context-helpers.ts";
import { AGENT_TOOL_SCHEMAS, buildAgentToolSchemas } from "../models.ts";
import {
  approvePolynomialReshape,
  beginPolynomialTurn,
  checkPolynomialEpochSafety,
  commitEpochGatedReshape,
  computePolynomialTokenSavings,
  createInitialPolynomialEpochState,
  DEFAULT_AGENT_POLYNOMIAL_TREE,
  finishPolynomialTurn,
  getActivePolynomialToolNames,
  stagePolynomialReshape,
  validatePolynomialInterfaceTree,
  validateToolOutputAgainstDirection,
} from "../polynomial-tool-interface.ts";
import {
  canCommitEpochReshape,
  computeEpochReshapeNextEpoch,
  estimateCatalogSchemaTokens,
  isActiveSchemaEpochSafe,
  isFiniteTreeDepthWithinBound,
} from "../polynomial-tool-interface-kernel.ts";
import {
  type AgentHost,
  createAgentHost,
  createMemoryWorkspace,
} from "../runtime.ts";

const bitArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
);
const epochArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
);
const approvedDeltaArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
);
const depthArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 20 }))
);
const maxDepthArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 16 }))
);
const narrowedPhaseArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 4, maximum: 12 }))
);

describe("polynomial tool-interface kernel and finite-state PolyTr trees", () => {
  it.prop(
    "enforces strict idle-boundary approved epoch-gated reshaping across arbitrary epochs and flags",
    {
      approved: bitArb,
      approvedDelta: approvedDeltaArb,
      epoch: epochArb,
      inFlight: bitArb,
      pending: bitArb,
    },
    ({ approved, approvedDelta, epoch, inFlight, pending }) => {
      const approvedEpoch = epoch + approvedDelta;
      const expected =
        inFlight === 0 &&
        pending === 1 &&
        approved === 1 &&
        approvedDelta === 1;
      expect(
        canCommitEpochReshape(inFlight, pending, approved, epoch, approvedEpoch)
      ).toBe(expected);
      expect(
        computeEpochReshapeNextEpoch(
          inFlight,
          pending,
          approved,
          epoch,
          approvedEpoch
        )
      ).toBe(expected ? epoch + 1 : epoch);

      // Active schema safety rejects mid-turn drift and unapproved epoch activation.
      expect(isActiveSchemaEpochSafe(0, epoch, epoch, epoch, epoch)).toBe(true);
      expect(isActiveSchemaEpochSafe(1, epoch, epoch, epoch, epoch)).toBe(true);
      expect(
        isActiveSchemaEpochSafe(1, epoch + 1, epoch, epoch + 1, epoch + 1)
      ).toBe(false);
      expect(
        isActiveSchemaEpochSafe(0, epoch + 1, epoch, epoch + 1, epoch)
      ).toBe(false);
    }
  );

  it.prop(
    "enforces finite-state tree depth truncation and calibrated schema token savings bounds",
    {
      activeCount: narrowedPhaseArb,
      depth: depthArb,
      maxDepth: maxDepthArb,
    },
    ({ activeCount, depth, maxDepth }) => {
      const withinBound = depth >= 0 && maxDepth >= 1 && depth <= maxDepth;
      expect(isFiniteTreeDepthWithinBound(depth, maxDepth)).toBe(withinBound);

      expect(estimateCatalogSchemaTokens(32, 65)).toBe(2080);
      const savings = computePolynomialTokenSavings(32, activeCount, 65);
      expect(savings.fullTokens).toBe(2080);
      expect(savings.activeTokens).toBe(activeCount * 65);
      expect(savings.savedTokensPerTurn).toBeGreaterThanOrEqual(1300);
      expect(savings.savedTokensPerTurn).toBeLessThanOrEqual(1820);
      expect(savings.reductionPercent).toBeGreaterThanOrEqual(62.5);
      expect(savings.reductionPercent).toBeLessThanOrEqual(87.5);
    }
  );

  it("validates DEFAULT_AGENT_POLYNOMIAL_TREE, checks dependent directionSchema, and enforces epoch barrier and maxDepth", () => {
    const validation = validatePolynomialInterfaceTree(
      DEFAULT_AGENT_POLYNOMIAL_TREE
    );
    expect(validation.ok).toBe(true);
    expect(validation.stateCount).toBe(4);
    expect(validation.errors).toEqual([]);

    const exploreTools = getActivePolynomialToolNames(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      "explore"
    );
    expect(exploreTools.length).toBe(8);
    expect(exploreTools).toContain("read-file");
    expect(exploreTools).not.toContain("edit-file");

    // Dependent output directionSchema checks
    const okRead = validateToolOutputAgainstDirection(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      "explore",
      "read-file",
      "ready_to_edit",
      "file body"
    );
    expect(okRead).toEqual({ nextState: "edit", ok: true });

    const badType = validateToolOutputAgainstDirection(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      "explore",
      "read-file",
      "ready_to_edit",
      42
    );
    expect(badType.ok).toBe(false);

    const missingKey = validateToolOutputAgainstDirection(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      "explore",
      "lion-eval",
      "ok",
      {}
    );
    expect(missingKey.ok).toBe(false);

    const unexposed = validateToolOutputAgainstDirection(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      "explore",
      "edit-file",
      "edited",
      "updated"
    );
    expect(unexposed.ok).toBe(false);

    // Epoch barrier lifecycle: mid-turn reshape is staged, never applied until idle + approved
    let state = createInitialPolynomialEpochState(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      0
    );
    expect(checkPolynomialEpochSafety(state)).toBe(true);
    state = beginPolynomialTurn(state);
    expect(state.inFlight).toBe(true);
    expect(state.turnStartEpoch).toBe(1);

    const staged = stagePolynomialReshape(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      state,
      "edit",
      "ready_to_edit"
    );
    expect(staged.ok).toBe(true);
    state = staged.state;
    expect(state.activeState).toBe("explore");
    expect(state.activeSchemaEpoch).toBe(1);
    expect(checkPolynomialEpochSafety(state)).toBe(true);

    // Unapproved commit fails closed
    const unapprovedCommit = commitEpochGatedReshape(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      state
    );
    expect(unapprovedCommit.committed).toBe(false);

    // Approve while in-flight: still cannot commit until turn finishes
    const approved = approvePolynomialReshape(state);
    expect(approved.ok).toBe(true);
    state = approved.state;
    expect(state.approvedEpoch).toBe(2);
    expect(state.activeSchemaEpoch).toBe(1);

    const midTurnCommit = commitEpochGatedReshape(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      state
    );
    expect(midTurnCommit.committed).toBe(false);
    expect(midTurnCommit.state.activeState).toBe("explore");
    expect(midTurnCommit.state.activeSchemaEpoch).toBe(1);

    // Finish turn -> idle boundary allows epoch-gated commit while keeping systemPromptEpoch=0
    state = finishPolynomialTurn(state);
    const committed = commitEpochGatedReshape(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      state
    );
    expect(committed.committed).toBe(true);
    expect(committed.state.activeState).toBe("edit");
    expect(committed.state.epoch).toBe(2);
    expect(committed.state.activeSchemaEpoch).toBe(2);
    expect(committed.state.systemPromptEpoch).toBe(0);
    expect(committed.state.depth).toBe(1);
    expect(checkPolynomialEpochSafety(committed.state)).toBe(true);

    // Finite-state truncation bound rejects exceeding maxDepth
    const shallowTree = { ...DEFAULT_AGENT_POLYNOMIAL_TREE, maxDepth: 1 };
    const overDepth = stagePolynomialReshape(
      shallowTree,
      committed.state,
      "verify",
      "exceeds_bound"
    );
    expect(overDepth.ok).toBe(false);
  });

  it("attaches directionSchema to all 32 DEFAULT_TOOL_CATALOG entries and narrows buildAgentToolSchemas", () => {
    expect(DEFAULT_TOOL_CATALOG.length).toBe(32);
    for (const entry of DEFAULT_TOOL_CATALOG) {
      expect(entry.directionSchema).toBeDefined();
      const kinds = entry.directionSchema?.outcomeKinds;
      expect(Array.isArray(kinds) && kinds.length > 0).toBe(true);
      expect(getToolDirectionSchema(entry.name)).toEqual(entry.directionSchema);
    }
    expect(getToolDirectionSchema("nonexistent-tool")).toBeUndefined();

    const explorePositions = getActivePolynomialToolNames(
      DEFAULT_AGENT_POLYNOMIAL_TREE,
      "explore"
    );
    const narrowed = buildAgentToolSchemas({
      polynomialPositions: explorePositions,
    });
    expect(Object.keys(narrowed).sort()).toEqual([...explorePositions].sort());
    expect("edit-file" in narrowed).toBe(false);

    const filtered = buildAgentToolSchemas({
      allowedTools: ["read-file", "lion-eval"],
      blockedTools: ["lion-eval"],
    });
    expect(Object.keys(filtered)).toEqual(["read-file"]);
    expect(Object.keys(buildAgentToolSchemas()).length).toBe(
      Object.keys(AGENT_TOOL_SCHEMAS).length
    );
  });

  it.effect(
    "reifies polynomial_interface_state and tool_direction_schema in AgentHost, blocks out-of-state tools in Datalog, and enforces mid-turn epoch barrier",
    () =>
      Effect.promise(async () => {
        let turnCallCount = 0;
        let observedActiveState: string | undefined;
        let observedActiveTools: readonly string[] | undefined;
        let observedEpoch: number | undefined;
        let midTurnCommitAttempted: boolean | undefined;

        let hostRef: AgentHost | undefined;

        const host = await Effect.runPromise(
          createAgentHost({
            model: {
              generate: (req) => {
                turnCallCount += 1;
                if (turnCallCount === 1) {
                  observedActiveState = req.activePolynomialState;
                  observedActiveTools = req.activePolynomialTools;
                  observedEpoch = req.activeSchemaEpoch;

                  // Stage + approve + attempt mid-turn commit: MUST be blocked while in-flight
                  const poly = hostRef?.polynomialInterface;
                  if (poly !== undefined) {
                    poly.stageReshape("edit", "mid_turn_request");
                    poly.approveReshape();
                    midTurnCommitAttempted = poly.commitReshape().committed;
                  }

                  // Attempt an edit-file tool call while still in read-only "explore" state
                  return Effect.succeed({
                    toolCalls: [
                      {
                        args: {
                          "new-string": "world",
                          "old-string": "hello",
                          path: "a.txt",
                        },
                        id: "tc_blocked_poly",
                        tool: "edit-file",
                      },
                    ],
                  });
                }
                return Effect.succeed({ text: "done exploring" });
              },
              summarize: () => Effect.succeed("summary"),
            },
            polynomialInterfaceTree: DEFAULT_AGENT_POLYNOMIAL_TREE,
            workspace: createMemoryWorkspace({ "a.txt": "hello" }),
          })
        );
        hostRef = host;

        const turn = await host.submitUserMessage(
          "try editing while exploring"
        );
        expect(observedActiveState).toBe("explore");
        expect(observedEpoch).toBe(1);
        expect(observedActiveTools).toContain("read-file");
        expect(observedActiveTools).not.toContain("edit-file");
        expect(midTurnCommitAttempted).toBe(false);

        // Datalog unsafe_tool_request blocked edit-file during explore phase
        expect(
          turn.unsafeTools.some((u) =>
            u.reason.includes(
              "Tool not exposed in active polynomial interface state (explore): edit-file"
            )
          )
        ).toBe(true);

        // Verify reified relations and zero epoch violations
        const dirSchemas = host.queryMemory([
          "find",
          "?n",
          ["tool_direction_schema", "?n", "?_"],
        ]);
        expect(dirSchemas.ok).toBe(true);
        expect((dirSchemas.value as readonly unknown[]).length).toBe(32);

        const activeStateRows = host.queryMemory([
          "query",
          ["active_polynomial_state", "?st", "?ep"],
        ]);
        expect(activeStateRows.ok).toBe(true);
        expect(activeStateRows.value).toEqual([{ ep: 1, st: "explore" }]);

        const violations = host.queryMemory([
          "query",
          ["polynomial_epoch_violation", "?ep", "?reason"],
        ]);
        expect(violations.ok).toBe(true);
        expect(violations.value).toEqual([]);

        // Now idle: commit the staged+approved reshape to "edit" at epoch 2
        const committed = host.polynomialInterface?.commitReshape();
        expect(committed?.committed).toBe(true);
        expect(committed?.state.epoch).toBe(2);
        expect(committed?.state.activeState).toBe("edit");
        expect(committed?.state.systemPromptEpoch).toBe(0);

        const activeAfter = host.queryMemory([
          "query",
          ["active_polynomial_state", "?st", "?ep"],
        ]);
        expect(activeAfter.value).toEqual([{ ep: 2, st: "edit" }]);

        const activeToolsAfter = host.queryMemory([
          "find",
          "?t",
          ["active_polynomial_tool", "?t"],
        ]);
        expect(activeToolsAfter.value as readonly string[]).toContain(
          "edit-file"
        );

        // system_prompt epoch 0 remains untouched (byte-0 KV cache prefix invariance)
        const promptEpochs = host.queryMemory([
          "find",
          "?ep",
          ["system_prompt", "?ep", "?_"],
        ]);
        expect(promptEpochs.value).toEqual([0]);

        const violationsAfter = host.queryMemory([
          "query",
          ["polynomial_epoch_violation", "?ep", "?reason"],
        ]);
        expect(violationsAfter.value).toEqual([]);
      })
  );
});
