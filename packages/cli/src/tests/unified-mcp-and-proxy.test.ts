import { existsSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  isKnownTypesafeMember,
  makeTypeSafeModule,
} from "@lionlang/typesafe-ai";
import {
  handleTypesafeProxyRequest,
  resolveTypesafeProxyMethod,
} from "@lionlang/typesafe-ai/proxy";
import { Arbitrary, Effect, Schema } from "effect";
import { ERROR_CODES, type ErrorCode } from "../admission.ts";
import { errorStatusForCode } from "../admission-kernel.ts";
import { handleMcpRequest, LionRuntimeSession, serveMcpStdio } from "../mcp.ts";
import { TOOL_DEFINITIONS } from "../mcp-protocol.ts";
import { serializeYaml } from "../ossie.ts";
import { isYamlKeyword, isYamlScalar } from "../ossie-kernel.ts";
import {
  type LionServerOptions,
  type RunningLionServer,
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

describe("Unified MCP registry, TypeSafe proxy, wired kernels, and @lionlang/cli subpaths", () => {
  it.effect.prop(
    "specs/cli/mcp-protocol.lion.json is the sole MCP registry (mcp-tools.json deleted) and lion_compact accepts dryRun/graceMs/orphanGraceMs",
    {
      dryRun: Arbitrary.schema(Schema.Boolean),
      gc: Arbitrary.schema(Schema.Boolean),
    },
    ({ dryRun, gc }) =>
      Effect.gen(function* () {
        expect(
          existsSync(resolve(import.meta.dirname, "../mcp-tools.json"))
        ).toBe(false);
        const names = TOOL_DEFINITIONS.map((t) => t.name);
        expect(new Set(names).size).toBe(names.length);
        for (const tool of TOOL_DEFINITIONS) {
          const schema = tool.inputSchema;
          expect(schema.additionalProperties).toBe(false);
        }
        const session = yield* LionRuntimeSession.create();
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
        expect(listedTools.some((t) => t.name === "lion_compact")).toBe(true);
        expect(listedTools.some((t) => t.name === "lion_memory_approve")).toBe(
          true
        );
        expect(
          listedTools.some((t) => t.name === "lion_facts_since_written")
        ).toBe(true);
        expect(listedTools.some((t) => t.name === "lion_rex_status")).toBe(
          true
        );

        const compactRes = yield* handleMcpRequest(session, {
          id: 2,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { dryRun, gc, graceMs: 1000, orphanGraceMs: 2000 },
            name: "lion_compact",
          },
        });
        expect(compactRes?.error).toBeUndefined();

        const badArgRes = yield* handleMcpRequest(session, {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { bogusExtraFlag: true },
            name: "lion_compact",
          },
        });
        const badResult = badArgRes?.result as
          | { readonly isError?: boolean }
          | undefined;
        expect(badResult?.isError).toBe(true);
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "@lionlang/typesafe-ai/proxy enforces route allowlist, method checks, bounded POST body size (413), and response header forwarding",
    {
      requestId: Arbitrary.schema(Schema.Literals(["req-1", "req-2", "req-3"])),
      route: Arbitrary.schema(
        Schema.Literals(["v1/models", "v1/systemone", "v1/unknown"])
      ),
    },
    ({ route, requestId }) =>
      Effect.promise(async () => {
        const expectedMethod = resolveTypesafeProxyMethod(route);
        const server = http.createServer(async (req, res) => {
          const handled = await handleTypesafeProxyRequest(req, res, {
            fetchFn: (async () =>
              new Response(JSON.stringify({ ok: true, route }), {
                headers: {
                  "content-type": "application/json",
                  "retry-after": "5",
                  "x-typesafe-request-id": requestId,
                },
                status: 200,
              })) as unknown as typeof fetch,
            maxBodyBytes: 64,
          });
          if (!handled) {
            res.writeHead(404);
            res.end("not-proxy");
          }
        });
        await runtimeListenHttpServer(server, 0, "127.0.0.1");
        try {
          const port = (server.address() as AddressInfo).port;
          const url = `http://127.0.0.1:${port}/api/typesafe/${route}`;
          if (expectedMethod === undefined) {
            const res = await fetch(url, {
              headers: { authorization: "Bearer test" },
            });
            expect(res.status).toBe(404);
            return;
          }
          // Missing auth -> 401
          const noAuth = await fetch(url, { method: expectedMethod });
          expect(noAuth.status).toBe(401);
          // Valid request forwards headers
          const okRes = await fetch(url, {
            ...(expectedMethod === "POST"
              ? { body: JSON.stringify({ q: 1 }) }
              : {}),
            headers: {
              authorization: "Bearer test",
              "content-type": "application/json",
            },
            method: expectedMethod,
          });
          expect(okRes.status).toBe(200);
          expect(okRes.headers.get("cache-control")).toBe("no-store");
          expect(okRes.headers.get("retry-after")).toBe("5");
          expect(okRes.headers.get("x-typesafe-request-id")).toBe(requestId);
          // Oversized POST body -> 413
          if (expectedMethod === "POST") {
            const bigRes = await fetch(url, {
              body: "x".repeat(200),
              headers: { authorization: "Bearer test" },
              method: "POST",
            });
            expect(bigRes.status).toBe(413);
          }
        } finally {
          await new Promise<void>((resolveClose) =>
            server.close(() => resolveClose())
          );
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.prop(
    "wired kernels (admission-kernel, ossie-kernel, binding-kernel) and @lionlang/cli runtime/storage subpaths stay in sync",
    {
      code: Arbitrary.schema(
        Schema.Literals(Object.keys(ERROR_CODES) as [ErrorCode, ...ErrorCode[]])
      ),
      yamlKw: Arbitrary.schema(
        Schema.Literals([
          "true",
          "false",
          "null",
          "yes",
          "no",
          "on",
          "off",
          "~",
        ])
      ),
    },
    ({ code, yamlKw }) => {
      expect(ERROR_CODES[code].status).toBe(errorStatusForCode(code));
      expect(isYamlKeyword(yamlKw)).toBe(true);
      expect(isYamlScalar(yamlKw)).toBe(true);
      expect(serializeYaml(yamlKw)).toBe(JSON.stringify(yamlKw));
      const mod = makeTypeSafeModule({ apiKey: "test-key" });
      for (const member of Object.keys(mod)) {
        expect(isKnownTypesafeMember(member)).toBe(true);
      }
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

  it.effect.prop(
    "@lionlang/cli/runtime startLionServer boots an ephemeral loopback server and handles MCP initialize",
    {
      reqId: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 999, minimum: 1 }))
      ),
    },
    ({ reqId }) =>
      Effect.promise(async () => {
        const opts: LionServerOptions = { host: "127.0.0.1", port: 0 };
        const running: RunningLionServer = await runtimeStartLionServer(opts);
        try {
          const res = await fetch(`${running.url}/v1/mcp`, {
            body: JSON.stringify({
              id: reqId,
              jsonrpc: "2.0",
              method: "initialize",
              params: {},
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(res.status).toBe(200);
          const payload = (await res.json()) as {
            readonly id?: number;
            readonly result?: {
              readonly serverInfo?: { readonly name?: string };
            };
          };
          expect(payload.id).toBe(reqId);
          expect(payload.result?.serverInfo?.name).toBe("lion-mcp");
        } finally {
          await running.close();
        }
      }),
    { arbitrary: { runs: 3 } }
  );
});
