import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  isKnownTypesafeMember,
  makeTypeSafeModule,
} from "@lionlang/typesafe-ai";
import { resolveTypesafeProxyMethod } from "@lionlang/typesafe-ai/proxy";
import { Arbitrary, Effect, Schema } from "effect";
import { ERROR_CODES, type ErrorCode, toErrorBody } from "../http-utils.ts";
import { handleMcpRequest, LionRuntimeSession, serveMcpStdio } from "../mcp.ts";
import { TOOL_DEFINITIONS } from "../mcp-protocol.ts";
import {
  LionRuntimeSession as RuntimeLionRuntimeSession,
  createSseHub as runtimeCreateSseHub,
  handleMcpRequest as runtimeHandleMcpRequest,
  listenHttpServer as runtimeListenHttpServer,
  serveMcpStdio as runtimeServeMcpStdio,
  startLionServer as runtimeStartLionServer,
} from "../runtime.ts";
import { startLionServer } from "../server.ts";
import {
  FsObjectStore,
  openStoreFromSpec,
  SqliteObjectStore,
} from "../storage.ts";

describe("Unified 5-tool MCP registry, TypeSafe proxy, http-utils, and @lionlang/cli subpaths", () => {
  it.effect.prop(
    "exposes the lean 5-tool MCP registry and rejects unknown arguments strictly",
    {
      val: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
      ),
    },
    ({ val }) =>
      Effect.gen(function* () {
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
        const session = yield* LionRuntimeSession.create();
        yield* session.commit([
          "begin",
          ["relation", "item", ["v"]],
          ["relation", "doubled", ["x"]],
          [
            "rule",
            ["doubled", "?x"],
            ["item", "?v"],
            ["=", "?x", ["number/multiply", "?v", 2]],
          ],
          ["fact", ["item", val]],
        ]);
        const listRes = yield* handleMcpRequest(session, {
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

        const queryRes = yield* handleMcpRequest(session, {
          id: 2,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { query: ["doubled", "?x"] },
            name: "lion_query",
          },
        });
        expect(
          (queryRes?.result as { readonly isError?: boolean }).isError
        ).toBe(false);

        const whyRes = yield* handleMcpRequest(session, {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { fact: ["doubled", val * 2] },
            name: "lion_why",
          },
        });
        expect((whyRes?.result as { readonly isError?: boolean }).isError).toBe(
          false
        );

        const badArgRes = yield* handleMcpRequest(session, {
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

  it.prop(
    "http-utils error contract, TypeSafe helpers, and @lionlang/cli runtime/storage subpaths stay in sync",
    {
      code: Arbitrary.schema(
        Schema.Literals(Object.keys(ERROR_CODES) as [ErrorCode, ...ErrorCode[]])
      ),
    },
    ({ code }) => {
      const formatted = toErrorBody({
        code,
        details: { outcome: "unknown" },
        message: "test",
        requestId: "req-1",
        retryable: true,
      });
      expect(formatted.body.retryable).toBe(false);
      expect(formatted.status).toBe(ERROR_CODES[code].status);
      const mod = makeTypeSafeModule({ apiKey: "test-key" });
      for (const member of Object.keys(mod)) {
        expect(isKnownTypesafeMember(member)).toBe(true);
      }
      expect(resolveTypesafeProxyMethod("v1/systemone")).toBe("POST");
      expect(typeof RuntimeLionRuntimeSession).toBe("function");
      expect(typeof runtimeHandleMcpRequest).toBe("function");
      expect(typeof runtimeListenHttpServer).toBe("function");
      expect(typeof runtimeCreateSseHub).toBe("function");
      expect(runtimeServeMcpStdio).toBe(serveMcpStdio);
      expect(runtimeStartLionServer).toBe(startLionServer);
      expect(typeof SqliteObjectStore).toBe("function");
      expect(typeof FsObjectStore).toBe("function");
      expect(typeof openStoreFromSpec).toBe("function");
    },
    { arbitrary: { runs: 16 } }
  );
});
