import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  isKnownTypesafeMember,
  makeTypeSafeModule,
} from "@lionlang/typesafe-ai";
import { resolveTypesafeProxyMethod } from "@lionlang/typesafe-ai/proxy";
import { Arbitrary, Effect, Schema } from "effect";
import { handleMcpRequest, LionRuntimeSession, serveMcpStdio } from "../mcp.ts";
import { TOOL_DEFINITIONS } from "../mcp-protocol.ts";
import {
  LionRuntimeSession as RuntimeLionRuntimeSession,
  handleMcpRequest as runtimeHandleMcpRequest,
  serveMcpStdio as runtimeServeMcpStdio,
} from "../runtime.ts";

describe("Unified 5-tool MCP registry, TypeSafe proxy, and @lionlang/cli runtime subpaths", () => {
  it.effect.prop(
    "exposes the lean 5-tool MCP registry and rejects unknown arguments strictly",
    {
      val: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 500, minimum: 1 }))
      ),
    },
    ({ val }) =>
      Effect.promise(async () => {
        expect(
          existsSync(resolve(import.meta.dirname, "../mcp-tools.json"))
        ).toBe(false);
        const names = TOOL_DEFINITIONS.map((t) => t.name);
        expect(names).toEqual([
          "lion_eval",
          "lion_check",
          "lion_query",
          "lion_why",
          "lion_inspect",
        ]);
        for (const tool of TOOL_DEFINITIONS) {
          expect(tool.inputSchema.additionalProperties).toBe(false);
        }

        const session = await LionRuntimeSession.create();
        await session.commit([
          "begin",
          ["rel", "item", ["quote", ["int"]]],
          ["rel", "doubled", ["quote", ["int"]]],
          [
            "rule",
            "r_double",
            ["doubled", "?x"],
            ["item", "?v"],
            ["bind", "?x", ["*", "?v", 2]],
          ],
          ["fact", "item", val],
        ]);

        const listRes = await handleMcpRequest(session, {
          id: 1,
          jsonrpc: "2.0",
          method: "tools/list",
        });
        const listedTools = (
          listRes?.result as {
            readonly tools: readonly { readonly name: string }[];
          }
        ).tools;
        expect(listedTools.map((t) => t.name)).toEqual(names);

        const queryRes = await handleMcpRequest(session, {
          id: 2,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { query: ["doubled", "?x"] },
            name: "lion_query",
          },
        });
        const queryResult = queryRes?.result as {
          readonly isError?: boolean;
          readonly structuredContent: {
            readonly value: readonly { readonly "?x": number }[];
          };
        };
        expect(queryResult.isError).toBe(false);
        expect(queryResult.structuredContent.value).toEqual([
          { "?x": val * 2 },
        ]);

        const whyRes = await handleMcpRequest(session, {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { fact: ["doubled", val * 2] },
            name: "lion_why",
          },
        });
        const whyResult = whyRes?.result as {
          readonly isError?: boolean;
          readonly structuredContent: {
            readonly value: { readonly kind: string; readonly ruleId: string };
          };
        };
        expect(whyResult.isError).toBe(false);
        expect(whyResult.structuredContent.value).toMatchObject({
          kind: "derived",
          ruleId: "r_double",
        });

        const badArgRes = await handleMcpRequest(session, {
          id: 4,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { bogusExtraFlag: true },
            name: "lion_inspect",
          },
        });
        expect(
          (badArgRes?.result as { readonly isError?: boolean }).isError
        ).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it("TypeSafe helpers and @lionlang/cli runtime subpaths stay in sync", () => {
    const mod = makeTypeSafeModule({ apiKey: "test-key" });
    for (const member of Object.keys(mod)) {
      expect(isKnownTypesafeMember(member)).toBe(true);
    }
    expect(resolveTypesafeProxyMethod("v1/systemone")).toBe("POST");
    expect(typeof RuntimeLionRuntimeSession).toBe("function");
    expect(typeof runtimeHandleMcpRequest).toBe("function");
    expect(runtimeServeMcpStdio).toBe(serveMcpStdio);
    expect(typeof LionRuntimeSession.create).toBe("function");
    expect(typeof handleMcpRequest).toBe("function");
  });
});
