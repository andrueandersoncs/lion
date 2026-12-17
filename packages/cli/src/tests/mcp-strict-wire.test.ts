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
  Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: 1 }))
);

describe("strict MCP arguments, compact wire serialization, and untrusted-data framing", () => {
  it.effect.prop(
    "rejects unknown argument keys, enforces 5-tool schema parity, and frames stored-text responses",
    { badKey: unknownKeyArb, val: factValueArb },
    ({ badKey, val }) =>
      Effect.promise(async () => {
        const session = await LionRuntimeSession.create({});

        const listResp = await handleMcpRequest(session, {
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
        expect(tools).toHaveLength(5);
        expect(
          tools.every((t) => t.inputSchema.additionalProperties === false)
        ).toBe(true);

        await session.commit([
          "begin",
          ["rel", "item", ["quote", ["int"]]],
          ["fact", "item", val],
        ]);

        const typoResp = await handleMcpRequest(session, {
          id: 2,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              [badKey]: "staging",
              program: ["query", ["item", "?v"]],
            },
            name: "lion_eval",
          },
        });
        const typoResult = typoResp?.result as {
          content: readonly { text: string }[];
          isError: boolean;
        };
        expect(typoResult.isError).toBe(true);
        expect(typoResult.content[0]?.text).toContain("Unknown argument");
        expect(typoResult.content[0]?.text).toContain(badKey);

        const evalResp = await handleMcpRequest(session, {
          id: 3,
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
            value?: readonly Record<string, unknown>[];
          };
        };
        expect(evalResult.isError).toBe(false);
        expect(evalResult.structuredContent.value).toEqual([{ "?v": val }]);
        expect(evalResult.structuredContent.data_not_instructions).toBe(
          DATA_NOT_INSTRUCTIONS_NOTE
        );
        expect(evalResult.content[0]?.text).not.toContain("\n");
      }),
    { arbitrary: { runs: 20 } }
  );
});
