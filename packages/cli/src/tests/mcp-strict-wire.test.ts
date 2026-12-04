import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  DATA_NOT_INSTRUCTIONS_NOTE,
  handleMcpRequest,
  LionRuntimeSession,
} from "../mcp.ts";

const unknownKeyArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^typo_[a-z]{3,10}$/))
);

const factValueArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))
);

describe("strict MCP arguments, compact wire serialization, and untrusted-data framing", () => {
  it.effect.prop(
    "rejects any unknown argument key on lion_commit without mutating main, emits compact JSON, and frames stored-text responses",
    { badKey: unknownKeyArb, val: factValueArb },
    ({ badKey, val }) =>
      Effect.gen(function* () {
        const session = yield* LionRuntimeSession.create({});

        // Every tool schema declares additionalProperties: false
        const listResp = yield* handleMcpRequest(session, {
          id: 1,
          jsonrpc: "2.0",
          method: "tools/list",
        });
        const tools = (
          listResp?.result as {
            tools: readonly {
              inputSchema: { additionalProperties?: boolean };
              name: string;
            }[];
          }
        ).tools;
        expect(tools.length).toBeGreaterThanOrEqual(12);
        expect(
          tools.every((t) => t.inputSchema.additionalProperties === false)
        ).toBe(true);

        // Fork a branch and attempt commit with an unknown typo key
        yield* handleMcpRequest(session, {
          id: 2,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              program: ["relation", "item", ["v"]],
            },
            name: "lion_commit",
          },
        });
        yield* handleMcpRequest(session, {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { action: "fork", name: "staging" },
            name: "lion_branch",
          },
        });

        const typoResp = yield* handleMcpRequest(session, {
          id: 4,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              [badKey]: "staging",
              program: ["fact", ["item", val]],
            },
            name: "lion_commit",
          },
        });
        const typoResult = typoResp?.result as {
          content: readonly { text: string }[];
          isError: boolean;
        };
        expect(typoResult.isError).toBe(true);
        expect(typoResult.content[0]?.text).toContain("Unknown argument");
        expect(typoResult.content[0]?.text).toContain(badKey);

        // Main branch must remain untouched (0 rows leaked)
        const evalResp = yield* handleMcpRequest(session, {
          id: 5,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { program: ["query", ["item", "?v"]] },
            name: "lion_eval",
          },
        });
        const evalResult = evalResp?.result as {
          content: readonly { text: string }[];
          isError: boolean;
          structuredContent: {
            data_not_instructions?: string;
            value: readonly unknown[];
          };
        };
        expect(evalResult.isError).toBe(false);
        expect(evalResult.structuredContent.value).toEqual([]);
        expect(evalResult.structuredContent.data_not_instructions).toBe(
          DATA_NOT_INSTRUCTIONS_NOTE
        );

        // Compact wire JSON: zero pretty-print newlines and strictly <= indented JSON
        const inspectResp = yield* handleMcpRequest(session, {
          id: 6,
          jsonrpc: "2.0",
          method: "tools/call",
          params: { arguments: {}, name: "lion_inspect" },
        });
        const inspectResult = inspectResp?.result as {
          content: readonly { text: string }[];
          structuredContent: unknown;
        };
        const wireText = inspectResult.content[0]?.text ?? "";
        expect(wireText.includes("\n  ")).toBe(false);
        expect(JSON.parse(wireText)).toEqual(inspectResult.structuredContent);
        expect(Buffer.byteLength(wireText, "utf8")).toBeLessThan(
          Buffer.byteLength(
            JSON.stringify(inspectResult.structuredContent, null, 2),
            "utf8"
          )
        );
      }),
    { arbitrary: { runs: 25 } }
  );
});
