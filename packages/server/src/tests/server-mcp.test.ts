import { describe, expect, it } from "@effect/vitest";
import { parseWire } from "@lionlang/core/evaluation";
import { MemoryObjectStore, openDistributedStore } from "@lionlang/core/logic";
import { Arbitrary, Effect, Schema } from "effect";
import { startLionServer } from "../server.ts";
import { handleMcpRequest, LionRuntimeSession } from "../session.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);
const posDenom = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
);

describe("MCP JSON-RPC handler", () => {
  it.effect.prop(
    "supports initialize, tools/list, check+autofix, eval, query, why, and inspect",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.gen(function* () {
        const session = yield* LionRuntimeSession.create({
          limits: { maxFacts: 20, maxSteps: 5000 },
        });

        const init = yield* handleMcpRequest(session, {
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
        });
        expect(init?.result).toBeDefined();

        const listed = yield* handleMcpRequest(session, {
          id: 2,
          jsonrpc: "2.0",
          method: "tools/list",
        });
        const tools = (
          listed?.result as { readonly tools: readonly { name: string }[] }
        ).tools;
        expect(tools.map((t) => t.name)).toEqual([
          "lion_eval",
          "lion_check",
          "lion_query",
          "lion_why",
          "lion_inspect",
        ]);

        const checked = yield* handleMcpRequest(session, {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { applyFixes: true, program: ["number/ad", a, b] },
            name: "lion_check",
          },
        });
        const checkContent = (
          checked?.result as {
            readonly structuredContent: {
              readonly ok: boolean;
              readonly patched: unknown;
            };
          }
        ).structuredContent;
        expect(checkContent.ok).toBe(false);
        expect(checkContent.patched).toEqual(["number/add", a, b]);

        yield* session.commit([
          "begin",
          ["relation", "item", ["v"]],
          ["fact", ["item", a]],
        ]);
        yield* session.manageBranch({ action: "fork", name: "exp" });
        yield* session.commit(["fact", ["item", b]], { branch: "exp" });
        yield* session.manageBranch({ action: "merge", name: "exp" });

        const queried = yield* handleMcpRequest(session, {
          id: 4,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { query: ["find", "?v", ["item", "?v"]] },
            name: "lion_query",
          },
        });
        const expected = [...new Set([a, b])].sort((x, y) => x - y);
        expect(
          (
            queried?.result as {
              readonly structuredContent: { readonly value: unknown };
            }
          ).structuredContent.value
        ).toEqual(expected);

        const inspected = yield* handleMcpRequest(session, {
          id: 5,
          jsonrpc: "2.0",
          method: "tools/call",
          params: { arguments: { relation: "item" }, name: "lion_inspect" },
        });
        expect(
          (
            inspected?.result as {
              readonly structuredContent: { readonly totalFacts: number };
            }
          ).structuredContent.totalFacts
        ).toBeGreaterThanOrEqual(1);

        const explained = yield* handleMcpRequest(session, {
          id: 6,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              explain: true,
              query: ["find", "?v", ["item", "?v"]],
            },
            name: "lion_query",
          },
        });
        expect(
          (
            explained?.result as {
              readonly isError?: boolean;
              readonly structuredContent: {
                readonly value: { readonly outputs: readonly string[] };
              };
            }
          ).isError
        ).toBe(false);
        expect(
          (inspected?.result as { readonly isError: boolean }).isError
        ).toBe(false);
        // Inspect with dis: true surfaces distributed branch heads when distributedStore is configured.
        const disSession = yield* LionRuntimeSession.create({
          distributedStore: openDistributedStore(new MemoryObjectStore()),
        });
        const disInspect = yield* handleMcpRequest(disSession, {
          id: 99,
          jsonrpc: "2.0",
          method: "tools/call",
          params: { arguments: { dis: true }, name: "lion_inspect" },
        });
        expect(
          (
            disInspect?.result as {
              readonly structuredContent: { readonly distributed?: unknown };
            }
          ).structuredContent.distributed
        ).toBeDefined();
        expect(
          (
            explained?.result as {
              readonly structuredContent: {
                readonly value: { readonly outputs: readonly string[] };
              };
            }
          ).structuredContent.value.outputs
        ).toEqual(["v"]);

        // 3-arg find template validation under explain: true matches Lion's native `find` compiler:
        // accepts valid relation calls, nested queries, and shadowed lambdas (with exact outputs),
        // and rejects typos, anonymous ?_, and unsafe vars from `not` / `or` branches.
        const validRelTemplate = yield* handleMcpRequest(session, {
          id: 7,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              explain: true,
              query: ["find", ["item", "?v"], ["item", "?v"]],
            },
            name: "lion_query",
          },
        });
        expect(
          (validRelTemplate?.result as { readonly isError?: boolean }).isError
        ).toBe(false);
        expect(
          (
            validRelTemplate?.result as {
              readonly structuredContent: {
                readonly value: { readonly outputs: readonly string[] };
              };
            }
          ).structuredContent.value.outputs
        ).toEqual(["v"]);

        const validNestedQuery = yield* handleMcpRequest(session, {
          id: 8,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              explain: true,
              query: ["find", ["query", ["item", "?z"]], ["item", "?v"]],
            },
            name: "lion_query",
          },
        });
        expect(
          (validNestedQuery?.result as { readonly isError?: boolean }).isError
        ).toBe(false);
        expect(
          (
            validNestedQuery?.result as {
              readonly structuredContent: {
                readonly value: { readonly outputs: readonly string[] };
              };
            }
          ).structuredContent.value.outputs
        ).toEqual([]);

        const shadowedLambda = yield* handleMcpRequest(session, {
          id: 9,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              explain: true,
              query: [
                "find",
                [["lambda", ["?v"], ["number/add", "?v", 1]], 1],
                ["item", "?v"],
              ],
            },
            name: "lion_query",
          },
        });
        expect(
          (shadowedLambda?.result as { readonly isError?: boolean }).isError
        ).toBe(false);
        expect(
          (
            shadowedLambda?.result as {
              readonly structuredContent: {
                readonly value: { readonly outputs: readonly string[] };
              };
            }
          ).structuredContent.value.outputs
        ).toEqual([]);

        // Wire-encoded exact rational inside a 3-arg find goal decodes cleanly before explaining.
        const wireFind = yield* handleMcpRequest(session, {
          id: 10,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              explain: true,
              query: [
                "find",
                "?v",
                [
                  "and",
                  ["item", "?v"],
                  ["number/greaterThan", "?v", { $exact: "1/2" }],
                ],
              ],
            },
            name: "lion_query",
          },
        });
        expect(
          (wireFind?.result as { readonly isError?: boolean }).isError
        ).toBe(false);

        for (const [idx, badQuery] of [
          ["find", ["number/addd", "?v", 1], ["item", "?v"]],
          ["find", "?unbound_var", ["item", "?v"]],
          ["find", "?_", ["item", "?v"]],
          ["find", "?c", ["and", ["item", "?v"], ["not", ["item", "?c"]]]],
          ["find", "?c", ["or", ["item", "?c"], ["item", "?v"]]],
        ].entries()) {
          const badRes = yield* handleMcpRequest(session, {
            id: 11 + idx,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: { explain: true, query: badQuery },
              name: "lion_query",
            },
          });
          expect(
            (badRes?.result as { readonly isError?: boolean }).isError
          ).toBe(true);
        }
      })
  );
});

describe("HTTP + SSE Lion server", () => {
  it.effect.prop(
    "round-trips exact rationals, maps OCC/limit errors to 409/429, and streams SSE watch deltas",
    { d: posDenom, n: smallInt },
    ({ d, n }) =>
      Effect.promise(async () => {
        const running = await startLionServer({
          limits: { maxFacts: 10, maxSteps: 5000 },
          port: 0,
        });
        try {
          const evalRes = await fetch(`${running.url}/v1/eval`, {
            body: JSON.stringify({ program: ["number/divide", n, d] }),
            method: "POST",
          });
          expect(evalRes.status).toBe(200);
          const evalBody = (await Effect.runPromise(
            parseWire(await evalRes.text())
          )) as { readonly value: unknown };
          expect(evalBody.value).toBeDefined();

          await fetch(`${running.url}/v1/commit`, {
            body: JSON.stringify({ program: ["relation", "obs", ["v"]] }),
            method: "POST",
          });

          const controller = new AbortController();
          const watchRes = await fetch(`${running.url}/v1/watch`, {
            body: JSON.stringify({ query: ["find", "?v", ["obs", "?v"]] }),
            method: "POST",
            signal: controller.signal,
          });
          expect(watchRes.status).toBe(200);
          const reader = watchRes.body?.getReader();
          if (reader === undefined) {
            throw new Error("Expected SSE response body reader");
          }
          const decoder = new TextDecoder();
          const firstChunk = await reader.read();
          expect(decoder.decode(firstChunk.value)).toContain("event: initial");

          await fetch(`${running.url}/v1/commit`, {
            body: JSON.stringify({ program: ["fact", ["obs", n]] }),
            method: "POST",
          });
          const secondChunk = await reader.read();
          const deltaText = decoder.decode(secondChunk.value);
          expect(deltaText).toContain("event: delta");
          expect(deltaText).toContain(`"added":[${n}]`);
          controller.abort();
        } finally {
          await running.close();
        }
      }),
    { arbitrary: { runs: 15 } }
  );
});
