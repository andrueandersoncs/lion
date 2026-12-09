import { describe, expect, it } from "@effect/vitest";
import { REX_MCP_TOOLS } from "@lionlang/rex";
import { Arbitrary, Effect, Schema } from "effect";
import { handleMcpRequest, LionRuntimeSession } from "../mcp.ts";
import { TOOL_DEFINITIONS } from "../mcp-protocol.ts";

const unknownStateArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^unknown_[a-z]{3,8}$/))
);

describe("MCP typed outputSchema and epoch-gated polynomial tool-interface reshaping", () => {
  it("declares typed outputSchema on all CLI and Rex MCP tool definitions", () => {
    expect(REX_MCP_TOOLS.length).toBe(3);
    for (const rexTool of REX_MCP_TOOLS) {
      expect(rexTool.outputSchema).toBeDefined();
      expect(rexTool.outputSchema.type).toBe("object");
    }
    expect(TOOL_DEFINITIONS.length).toBeGreaterThanOrEqual(23);
    for (const tool of TOOL_DEFINITIONS) {
      expect(tool.outputSchema).toBeDefined();
      expect(tool.outputSchema?.type).toBe("object");
    }
  });

  it.effect(
    "preserves default capabilities while enforcing opt-in epoch-gated listChanged and state-indexed tool narrowing",
    () =>
      Effect.gen(function* () {
        // Default session keeps legacy { resources: {}, tools: {} } capabilities
        const defaultSession = yield* LionRuntimeSession.create({});
        const defaultInit = yield* handleMcpRequest(defaultSession, {
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
        });
        expect(
          (
            defaultInit?.result as {
              readonly capabilities: Record<string, unknown>;
            }
          ).capabilities
        ).toEqual({ resources: {}, tools: {} });

        // Opt-in polynomial interface session narrows tools/list and gates list_changed on idle + approved epoch
        const polySession = yield* LionRuntimeSession.create({
          initialToolState: "readonly",
          toolInterfaceStates: {
            readonly: ["lion_check", "lion_eval"],
            write: ["lion_check", "lion_eval", "lion_commit"],
          },
        });

        const polyInit = yield* handleMcpRequest(polySession, {
          id: 2,
          jsonrpc: "2.0",
          method: "initialize",
        });
        expect(
          (
            polyInit?.result as {
              readonly capabilities: Record<string, unknown>;
            }
          ).capabilities
        ).toEqual({ resources: {}, tools: { listChanged: true } });

        const listReadOnly = yield* handleMcpRequest(polySession, {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/list",
        });
        const readOnlyTools = (
          listReadOnly?.result as {
            readonly tools: readonly {
              readonly name: string;
              readonly outputSchema?: Readonly<Record<string, unknown>>;
            }[];
          }
        ).tools;
        expect(readOnlyTools.map((t) => t.name)).toEqual([
          "lion_check",
          "lion_eval",
        ]);
        expect(readOnlyTools.every((t) => t.outputSchema !== undefined)).toBe(
          true
        );

        // Calling lion_commit while in readonly state is rejected
        const blockedCommit = yield* handleMcpRequest(polySession, {
          id: 4,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { program: ["relation", "item", ["v"]] },
            name: "lion_commit",
          },
        });
        const blockedResult = blockedCommit?.result as {
          readonly content: readonly { readonly text: string }[];
          readonly isError: boolean;
        };
        expect(blockedResult.isError).toBe(true);
        expect(blockedResult.content[0]?.text).toContain(
          "PolynomialInterfaceError"
        );

        // Stage reshape -> unapproved commit fails closed
        expect(polySession.stageToolListReshape("write").ok).toBe(true);
        expect(polySession.commitToolListReshape().committed).toBe(false);

        // Approve reshape, then simulate in-flight tool call -> mid-call commit fails closed
        expect(polySession.approveToolListReshape().ok).toBe(true);
        polySession.beginToolCallEpoch();
        const midCallRes = polySession.commitToolListReshape();
        expect(midCallRes.committed).toBe(false);
        expect(polySession.getToolInterfaceEpochState().epoch).toBe(1);
        expect(polySession.getToolInterfaceEpochState().activeState).toBe(
          "readonly"
        );
        polySession.finishToolCallEpoch();

        // Now idle + approved: commit succeeds and emits notifications/tools/list_changed
        const committed = polySession.commitToolListReshape();
        expect(committed.committed).toBe(true);
        expect(committed.epoch).toBe(2);
        expect(committed.activeState).toBe("write");
        expect(committed.notification).toEqual({
          jsonrpc: "2.0",
          method: "notifications/tools/list_changed",
          params: { epoch: 2, state: "write" },
        });

        const listWrite = yield* handleMcpRequest(polySession, {
          id: 5,
          jsonrpc: "2.0",
          method: "tools/list",
        });
        const writeTools = (
          listWrite?.result as { readonly tools: readonly { name: string }[] }
        ).tools;
        expect(writeTools.map((t) => t.name)).toEqual([
          "lion_check",
          "lion_eval",
          "lion_commit",
        ]);

        // lion_commit now succeeds in write state
        const okCommit = yield* handleMcpRequest(polySession, {
          id: 6,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { program: ["relation", "item", ["v"]] },
            name: "lion_commit",
          },
        });
        expect(
          (okCommit?.result as { readonly isError: boolean }).isError
        ).toBe(false);
      })
  );

  it.effect.prop(
    "fails closed when staging unknown polynomial MCP states without mutating active epoch",
    { badState: unknownStateArb },
    ({ badState }) =>
      Effect.gen(function* () {
        const session = yield* LionRuntimeSession.create({
          initialToolState: "readonly",
          toolInterfaceStates: {
            readonly: ["lion_eval"],
          },
        });
        const staged = session.stageToolListReshape(badState);
        expect(staged.ok).toBe(false);
        expect(session.getToolInterfaceEpochState().epoch).toBe(1);
        expect(session.getToolInterfaceEpochState().activeState).toBe(
          "readonly"
        );
      })
  );
});
