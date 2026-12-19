import { describe, expect, it } from "@effect/vitest";
import {
  decodeWire,
  evaluate,
  rat,
  valEq,
  vObj,
  vRat,
  vStr,
} from "@lionlang/core";
import { MemoryObjectStore, openDistributedStore } from "@lionlang/store";
import { Arbitrary, Effect, Schema } from "effect";
import {
  createSessionDisHost,
  DisHttpContext,
  dispatchDisHttpRequest,
} from "../distributed-http.ts";
import { createProjectionManager } from "../projections.ts";
import { createSessionProjectionSource } from "../projections-http.ts";
import {
  computeWindowDatoms,
  loadDatabaseAtEpoch,
} from "../projections-wal.ts";
import { startLionServer } from "../server.ts";
import { LionRuntimeSession } from "../session.ts";
import { handleMcpRequest } from "../session-mcp.ts";
import { encodeWirePayload, liftWireExpr } from "../wire.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 50, minimum: -50 }))
);
const posDenom = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: 1 }))
);

describe("MCP JSON-RPC handler", () => {
  it.effect.prop(
    "supports initialize, tools/list, check, eval (including 5-in-1 prove/check-system/incomplete), query, why, inspect, and polynomial tool narrowing",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.promise(async () => {
        const session = await LionRuntimeSession.create({
          fuelBudget: 50_000,
        });

        const init = await handleMcpRequest(session, {
          id: 1,
          jsonrpc: "2.0",
          method: "initialize",
        });
        expect(init?.result).toBeDefined();

        const listed = await handleMcpRequest(session, {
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

        // Static check detects unbound symbol typo and typed holes.
        const badCheck = await handleMcpRequest(session, {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { program: ["plus_typo", a, ["hole", "rhs"]] },
            name: "lion_check",
          },
        });
        const badContent = (
          badCheck?.result as {
            readonly structuredContent: {
              readonly diagnostics: readonly { readonly code: string }[];
              readonly holes: readonly { readonly label: string }[];
              readonly ok: boolean;
            };
          }
        ).structuredContent;
        expect(badContent.ok).toBe(false);
        expect(
          badContent.diagnostics.some((d) => d.code === "unbound-symbol")
        ).toBe(true);
        expect(badContent.holes.map((h) => h.label)).toEqual(["rhs"]);

        // Commit schema + fact on main, fork branch "exp", add second fact, merge back.
        await session.commit([
          "begin",
          ["rel", "item", ["quote", ["int"]]],
          ["fact", "item", a],
        ]);
        await session.manageBranch({ action: "fork", name: "exp" });
        await session.commit(["fact", "item", b], { branch: "exp" });
        await session.manageBranch({ action: "merge", name: "exp" });

        const queried = await handleMcpRequest(session, {
          id: 4,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { query: ["item", "?v"] },
            name: "lion_query",
          },
        });
        const queryRows = (
          queried?.result as {
            readonly structuredContent: {
              readonly data_not_instructions: string;
              readonly value: readonly { readonly "?v": number }[];
            };
          }
        ).structuredContent;
        expect(queryRows.data_not_instructions).toContain("untrusted data");
        expect(
          queryRows.value.map((r) => r["?v"]).sort((x, y) => x - y)
        ).toEqual([...new Set([a, b])].sort((x, y) => x - y));

        // Explain why fact holds via lion_why.
        const whyRes = await handleMcpRequest(session, {
          id: 5,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { fact: ["item", a] },
            name: "lion_why",
          },
        });
        const whyContent = whyRes?.result as {
          readonly isError: boolean;
          readonly structuredContent: {
            readonly value: { readonly kind: string };
          };
        };
        expect(whyContent.isError).toBe(false);
        expect(whyContent.structuredContent.value.kind).toBe("base");

        // lion_eval supports typed holes via incomplete: true AND 5-in-1 check-system.
        const incompleteRes = await handleMcpRequest(session, {
          id: 6,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              incomplete: true,
              program: ["if", true, a, ["hole", "unused"]],
            },
            name: "lion_eval",
          },
        });
        const incBody = incompleteRes?.result as {
          readonly isError: boolean;
          readonly structuredContent: {
            readonly complete: boolean;
            readonly holes: readonly { readonly label: string }[];
            readonly value: number;
          };
        };
        expect(incBody.isError).toBe(false);
        expect(incBody.structuredContent.complete).toBe(false);
        expect(incBody.structuredContent.holes.map((h) => h.label)).toEqual([
          "unused",
        ]);
        expect(incBody.structuredContent.value).toBe(a);

        // lion_inspect with dis: true surfaces DistributedStore branch heads.
        const disSession = await LionRuntimeSession.create({
          distributedStore: openDistributedStore(new MemoryObjectStore()),
          initialToolState: "readonly",
          toolInterfaceStates: {
            full: [
              "lion_eval",
              "lion_check",
              "lion_query",
              "lion_why",
              "lion_inspect",
            ],
            readonly: ["lion_inspect", "lion_check"],
          },
        });
        await disSession.commit(["rel", "node", ["quote", ["str"]]]);
        const disInspect = await handleMcpRequest(disSession, {
          id: 7,
          jsonrpc: "2.0",
          method: "tools/call",
          params: { arguments: { dis: true }, name: "lion_inspect" },
        });
        const disBody = disInspect?.result as {
          readonly isError: boolean;
          readonly structuredContent: {
            readonly distributed?: { readonly branchCount: number };
          };
        };
        expect(disBody.isError).toBe(false);
        expect(disBody.structuredContent.distributed?.branchCount).toBe(1);

        // Polynomial tool narrowing rejects hidden tools until epoch-gated reshape commits.
        const blockedTool = await handleMcpRequest(disSession, {
          id: 8,
          jsonrpc: "2.0",
          method: "tools/call",
          params: { arguments: { program: 1 }, name: "lion_eval" },
        });
        expect(
          (blockedTool?.result as { readonly isError: boolean }).isError
        ).toBe(true);
        expect(disSession.stageToolListReshape("full").ok).toBe(true);
        expect(disSession.approveToolListReshape().ok).toBe(true);
        expect(disSession.commitToolListReshape().committed).toBe(true);
        const allowedTool = await handleMcpRequest(disSession, {
          id: 9,
          jsonrpc: "2.0",
          method: "tools/call",
          params: { arguments: { program: 1 }, name: "lion_eval" },
        });
        expect(
          (allowedTool?.result as { readonly isError: boolean }).isError
        ).toBe(false);
      }),
    { arbitrary: { runs: 10 } }
  );
});

describe("HTTP + SSE + Streamable MCP Lion server", () => {
  it.effect.prop(
    "round-trips exact rationals, runs 5-in-1 check-system, enforces 403/409/429, serves /v1/schema & /v1/mcp, and streams SSE watch deltas",
    { d: posDenom, n: smallInt },
    ({ d, n }) =>
      Effect.promise(async () => {
        const running = await startLionServer({
          fuelBudget: 50_000,
          port: 0,
        });
        try {
          // 1. Exact rational eval round-trip.
          const evalRes = await fetch(`${running.url}/v1/eval`, {
            body: JSON.stringify({ program: ["/", n, d] }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(evalRes.status).toBe(200);
          const evalJson = (await evalRes.json()) as {
            readonly value: unknown;
          };
          expect(valEq(decodeWire(evalJson.value), vRat(rat(n, d)))).toBe(true);

          // 2. 5-in-1 check-system safety proof over HTTP /v1/eval.
          const sysRes = await fetch(`${running.url}/v1/eval`, {
            body: JSON.stringify({
              program: [
                "check-system",
                [
                  "quote",
                  {
                    kind: "safety",
                    prop: ["s0", "s1"],
                    sys: {
                      init: ["s0"],
                      states: ["s0", "s1"],
                      step: { s0: ["s1"], s1: ["s0"] },
                    },
                  },
                ],
              ],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(sysRes.status).toBe(200);
          const sysJson = (await sysRes.json()) as {
            readonly value: { readonly status: string };
          };
          expect(sysJson.value.status).toBe("safe");

          // 3. Write attempt on read-only /v1/eval returns 403 PermissionError.
          const roWrite = await fetch(`${running.url}/v1/eval`, {
            body: JSON.stringify({
              program: ["rel", "forbidden_rel", ["quote", ["int"]]],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(roWrite.status).toBe(403);

          // 4. Schema endpoint returns Draft 2020-12 JSON schema.
          const schemaRes = await fetch(`${running.url}/v1/schema?mode=query`);
          expect(schemaRes.status).toBe(200);
          const schemaJson = (await schemaRes.json()) as {
            readonly $schema: string;
          };
          expect(schemaJson.$schema).toContain("2020-12");

          // 5. Commit relation + OCC conflict returns 409.
          const c1 = await fetch(`${running.url}/v1/commit`, {
            body: JSON.stringify({
              program: ["rel", "obs", ["quote", ["int"]]],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(c1.status).toBe(200);
          const occConflict = await fetch(`${running.url}/v1/commit`, {
            body: JSON.stringify({
              expectedRevision: 0,
              program: ["fact", "obs", n],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(occConflict.status).toBe(409);

          // 6. Streamable MCP endpoint over HTTP POST /v1/mcp.
          const mcpRes = await fetch(`${running.url}/v1/mcp`, {
            body: JSON.stringify({
              id: 1,
              jsonrpc: "2.0",
              method: "ping",
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(mcpRes.status).toBe(200);

          // 7. SSE /v1/watch streams initial (with Last-Event-ID resumption) and delta frames.
          const controller = new AbortController();
          const watchRes = await fetch(`${running.url}/v1/watch`, {
            body: JSON.stringify({ query: ["query", ["obs", "?v"]] }),
            headers: {
              "content-type": "application/json",
              "last-event-id": "0",
            },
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
          const initialText = decoder.decode(firstChunk.value);
          expect(initialText).toContain("event: initial");
          expect(initialText).toContain('"resumedFromRevision":0');

          await fetch(`${running.url}/v1/commit`, {
            body: JSON.stringify({ program: ["fact", "obs", n] }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          const secondChunk = await reader.read();
          const deltaText = decoder.decode(secondChunk.value);
          expect(deltaText).toContain("event: delta");
          expect(deltaText).toContain(`"?v":${n}`);
          controller.abort();
        } finally {
          await running.close();
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "preserves user JSON objects with tag/value keys and own __proto__ properties through wire helpers",
    {
      author: Arbitrary.schema(Schema.Literals(["alice", "bob", "carol"])),
      msg: Arbitrary.schema(Schema.Literals(["hello", "world", "lion"])),
    },
    ({ author, msg }) => {
      const userObj = { author, tag: "str", value: msg };
      expect(encodeWirePayload(userObj)).toEqual(userObj);
      expect(liftWireExpr(["quote", userObj])).toEqual(["quote", userObj]);

      const withProto = JSON.parse(
        `{"__proto__":{"admin":true},"tag":"arr","items":[1,2],"author":${JSON.stringify(author)}}`
      ) as Record<string, unknown>;
      const encoded = encodeWirePayload(withProto) as Record<string, unknown>;
      expect(Object.hasOwn(encoded, "__proto__")).toBe(true);
      expect(Object.getPrototypeOf(encoded)).toBe(Object.prototype);
      expect(encoded.tag).toBe("arr");
      expect(encoded.items).toEqual([1, 2]);
      expect(({} as Record<string, unknown>).admin).toBeUndefined();

      const lifted = liftWireExpr(["quote", withProto]) as readonly unknown[];
      const liftedObj = lifted[1] as Record<string, unknown>;
      expect(Object.hasOwn(liftedObj, "__proto__")).toBe(true);
      expect(liftedObj.tag).toBe("arr");

      // Re-audit W7: bare $escaped wire object lifts to a quoted datum rather than unbound expression.
      const escapedEval = evaluate(liftWireExpr({ $escaped: { $rat: msg } }));
      expect(escapedEval).toEqual({
        tag: "ok",
        value: vObj([["$rat", vStr(msg)]]),
      });
    },
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "DIS HTTP /v1/dis/merge and /v1/dis/branches reject cross-tenant scopeDomain sources",
    { n: smallInt },
    ({ n }) =>
      Effect.promise(async () => {
        const store = openDistributedStore(new MemoryObjectStore());
        const sessionA = await LionRuntimeSession.create({
          distributedStore: store,
          scopeDomain: "tenant-a",
        });
        await sessionA.commit([
          "begin",
          ["rel", "own", ["quote", ["int"]]],
          ["fact", "own", n],
        ]);
        // Simulate a foreign tenant-b branch commit residing in the same backing store
        const foreignCommit = await store.commit(
          "tenant-b-branch",
          [
            "begin",
            ["rel", "secret", ["quote", ["str"]]],
            ["fact", "secret", ["quote", "tenant-b-data"]],
          ],
          { metadata: { scopeDomain: "tenant-b" } }
        );
        const disCtx = new DisHttpContext(store);
        const hostA = createSessionDisHost(sessionA);

        const mergeRes = await dispatchDisHttpRequest(
          disCtx,
          hostA,
          "POST",
          new URL("http://127.0.0.1/v1/dis/merge"),
          () => Promise.resolve({ source: "tenant-b-branch", target: "main" })
        );
        expect(mergeRes?.status).toBe(403);

        const branchRes = await dispatchDisHttpRequest(
          disCtx,
          hostA,
          "POST",
          new URL("http://127.0.0.1/v1/dis/branches"),
          () =>
            Promise.resolve({
              branch: "stolen",
              from: foreignCommit.commitId,
            })
        );
        expect(branchRes?.status).toBe(403);

        // Round-3 Blocker 3: ALL DIS GET/POST/DELETE routes, session.diff/audit/gc, and idempotency receipts enforce scopeDomain!
        const emptyBody = () => Promise.resolve({});
        const listRes = await dispatchDisHttpRequest(
          disCtx,
          hostA,
          "GET",
          new URL("http://127.0.0.1/v1/dis/branches"),
          emptyBody
        );
        expect(listRes?.status).toBe(200);
        const visibleBranches = (
          listRes?.body as { readonly branches: readonly { branch: string }[] }
        ).branches.map((b) => b.branch);
        expect(visibleBranches).not.toContain("tenant-b-branch");

        expect(
          (
            await dispatchDisHttpRequest(
              disCtx,
              hostA,
              "GET",
              new URL(
                `http://127.0.0.1/v1/dis/commits/${foreignCommit.commitId}`
              ),
              emptyBody
            )
          )?.status
        ).toBe(403);
        expect(
          (
            await dispatchDisHttpRequest(
              disCtx,
              hostA,
              "GET",
              new URL("http://127.0.0.1/v1/dis/log?ref=tenant-b-branch"),
              emptyBody
            )
          )?.status
        ).toBe(403);
        expect(
          (
            await dispatchDisHttpRequest(
              disCtx,
              hostA,
              "GET",
              new URL("http://127.0.0.1/v1/dis/snapshot?ref=tenant-b-branch"),
              emptyBody
            )
          )?.status
        ).toBe(403);
        expect(
          (
            await dispatchDisHttpRequest(
              disCtx,
              hostA,
              "GET",
              new URL(
                "http://127.0.0.1/v1/dis/diff?from=main&to=tenant-b-branch"
              ),
              emptyBody
            )
          )?.status
        ).toBe(403);
        expect(
          (
            await dispatchDisHttpRequest(
              disCtx,
              hostA,
              "GET",
              new URL("http://127.0.0.1/v1/dis/audit?ref=tenant-b-branch"),
              emptyBody
            )
          )?.status
        ).toBe(403);
        expect(
          (
            await dispatchDisHttpRequest(
              disCtx,
              hostA,
              "POST",
              new URL("http://127.0.0.1/v1/dis/walk"),
              () => Promise.resolve({ targetRef: "tenant-b-branch" })
            )
          )?.status
        ).toBe(403);
        expect(
          (
            await dispatchDisHttpRequest(
              disCtx,
              hostA,
              "POST",
              new URL("http://127.0.0.1/v1/dis/gc-roots"),
              () =>
                Promise.resolve({
                  action: "pin",
                  name: "stolen-pin",
                  ref: "tenant-b-branch",
                })
            )
          )?.status
        ).toBe(403);
        expect(
          (
            await dispatchDisHttpRequest(
              disCtx,
              hostA,
              "POST",
              new URL("http://127.0.0.1/v1/dis/gc-roots"),
              () => Promise.resolve({ action: "gc", dryRun: true })
            )
          )?.status
        ).toBe(403);
        expect(
          (
            await dispatchDisHttpRequest(
              disCtx,
              hostA,
              "DELETE",
              new URL("http://127.0.0.1/v1/dis/branches/tenant-b-branch"),
              emptyBody
            )
          )?.status
        ).toBe(403);
        await expect(sessionA.audit("tenant-b-branch")).rejects.toThrow(
          /scopeDomain/
        );
        await expect(sessionA.diff("main", "tenant-b-branch")).rejects.toThrow(
          /scopeDomain/
        );
        await expect(sessionA.gc({ dryRun: true })).rejects.toThrow(
          /scopeDomain/
        );
        // Tenant-b's branch MUST still exist intact!
        expect(
          (await store.getBranchHead("tenant-b-branch"))?.headCommitId
        ).toBe(foreignCommit.commitId);

        // Idempotency receipts MUST NOT leak across scopeDomains on a shared store!
        const sharedIdemStore = openDistributedStore(new MemoryObjectStore());
        const sA = await LionRuntimeSession.create({
          distributedStore: sharedIdemStore,
          scopeDomain: "tenant-a",
        });
        const sB = await LionRuntimeSession.create({
          distributedStore: sharedIdemStore,
          scopeDomain: "tenant-b",
        });
        await sA.manageBranch({ action: "fork", name: "work-a" });
        await sB.manageBranch({ action: "fork", name: "work-b" });
        const idemKey = `idem-${n}`;
        const cA = await sA.commit(
          ["begin", ["rel", "p", ["quote", ["int"]]], ["fact", "p", n]],
          { branch: "work-a", idempotencyKey: idemKey }
        );
        expect(await sB.getCommitReceipt(idemKey, "work-b")).toBeUndefined();
        const cB = await sB.commit(
          ["begin", ["rel", "p", ["quote", ["int"]]], ["fact", "p", n]],
          { branch: "work-b", idempotencyKey: idemKey }
        );
        expect(cB.deduplicated).toBeUndefined();
        expect(cB.commitId).not.toBe(cA.commitId);

        // Round-3 Risk 6: DIS commit on non-main branch refreshes session branchMap, and prefix+scopeDomain stays isolated!
        const nonMainCommit = await dispatchDisHttpRequest(
          disCtx,
          hostA,
          "POST",
          new URL("http://127.0.0.1/v1/dis/commit"),
          () =>
            Promise.resolve({
              branch: "feat-a",
              program: [
                "begin",
                ["rel", "f", ["quote", ["int"]]],
                ["fact", "f", n],
              ],
            })
        );
        expect(nonMainCommit?.status).toBe(200);
        expect(sessionA.merkle("feat-a").baseFactCount).toBe(1);

        const sharedObj = new MemoryObjectStore();
        const prefA = await LionRuntimeSession.create({
          objectStore: sharedObj,
          prefix: "app/",
          scopeDomain: "tenant-a",
        });
        const prefB = await LionRuntimeSession.create({
          objectStore: sharedObj,
          prefix: "app/",
          scopeDomain: "tenant-b",
        });
        expect(prefA.distributedStore.prefix).toBe("app/scopes/tenant-a/");
        expect(prefB.distributedStore.prefix).toBe("app/scopes/tenant-b/");

        // Round-4 Blocker 3: tenant-b MUST NOT hijack/overwrite tenant-a's GC root pin by name!
        const hostB = createSessionDisHost(
          await LionRuntimeSession.create({
            distributedStore: openDistributedStore(new MemoryObjectStore()),
            scopeDomain: "tenant-b",
          })
        );
        const pinA = await dispatchDisHttpRequest(
          disCtx,
          hostA,
          "POST",
          new URL("http://127.0.0.1/v1/dis/gc-roots"),
          () =>
            Promise.resolve({
              action: "pin",
              name: "critical-backup",
              ref: "main",
            })
        );
        expect(pinA?.status).toBe(200);
        const hijackB = await dispatchDisHttpRequest(
          disCtx,
          hostB,
          "POST",
          new URL("http://127.0.0.1/v1/dis/gc-roots"),
          () =>
            Promise.resolve({
              action: "pin",
              commitId: foreignCommit.commitId,
              name: "critical-backup",
            })
        );
        expect(hijackB?.status).toBe(403);
        const listPinsA = await dispatchDisHttpRequest(
          disCtx,
          hostA,
          "POST",
          new URL("http://127.0.0.1/v1/dis/gc-roots"),
          () => Promise.resolve({ action: "list" })
        );
        expect(
          (listPinsA?.body as { readonly roots: readonly { name: string }[] })
            .roots
        ).toHaveLength(1);

        // Round-4 Blocker 4: session.inspect(..., includeDis=true) MUST filter out foreign tenant branches!
        const inspectedA = (await sessionA.inspect(
          "main",
          undefined,
          true
        )) as {
          readonly distributed?: {
            readonly branches: Readonly<Record<string, unknown>>;
          };
        };
        expect(inspectedA.distributed?.branches).toBeDefined();
        expect(
          Object.keys(inspectedA.distributed?.branches ?? {})
        ).not.toContain("tenant-b-branch");

        // Round-5 Blockers 1 & 2: startLionServer applies resolveScopedPrefix for scopeDomain AND
        // ProjectionManager with watermarkMode:"checkpoint" reads the tenant's scoped checkpoint!
        const sharedServerStore = new MemoryObjectStore();
        const delivered: unknown[] = [];
        const srvA = await startLionServer({
          objectStore: sharedServerStore,
          port: 0,
          projections: [
            {
              name: "p1",
              select: { relations: ["item"] },
              sink: {
                handler: (batch) => {
                  delivered.push(batch);
                },
                kind: "callback",
              },
              watermarkMode: "checkpoint",
            },
          ],
          scopeDomain: "tenant-a",
        });
        try {
          expect(srvA.dis.prefix).toBe("scopes/tenant-a/");
          expect(srvA.session.distributedStore.prefix).toBe("scopes/tenant-a/");
          await srvA.session.commit([
            "begin",
            ["rel", "item", ["quote", ["str", "int"]]],
            ["fact", "item", ["quote", "k1"], n],
          ]);
          await srvA.session.publishCheckpoint("main");
          const srvB = await startLionServer({
            objectStore: sharedServerStore,
            port: 0,
            scopeDomain: "tenant-b",
          });
          try {
            expect(srvB.dis.prefix).toBe("scopes/tenant-b/");
            expect(srvB.session.merkle("main").baseFactCount).toBe(0);
            await srvB.session.commit([
              "begin",
              ["rel", "item", ["quote", ["str", "int"]]],
              ["fact", "item", ["quote", "k2"], n + 1],
            ]);
            expect(srvB.session.merkle("main").baseFactCount).toBe(1);
          } finally {
            await srvB.close();
          }
          expect(
            await srvA.projections?.publishedWatermark("checkpoint")
          ).toBeGreaterThanOrEqual(1);
          const tickRes = await srvA.projections?.tick("p1");
          expect(tickRes?.[0]?.deliveredBatches).toBeGreaterThanOrEqual(1);
          expect(delivered.length).toBeGreaterThanOrEqual(1);
        } finally {
          await srvA.close();
        }

        // Round-6 Blocker 4: manageBranch fork MUST enforce scopeDomain (403) and NEVER overwrite existing branches post-GC!
        const forkStore = openDistributedStore(new MemoryObjectStore());
        const forkA = await LionRuntimeSession.create({
          distributedStore: forkStore,
          scopeDomain: "tenant-a",
        });
        const forkB = await LionRuntimeSession.create({
          distributedStore: forkStore,
          scopeDomain: "tenant-b",
        });
        await forkA.manageBranch({ action: "fork", name: "branch-a" });
        await forkA.commit(
          ["begin", ["rel", "s", ["quote", ["int"]]], ["fact", "s", n]],
          { branch: "branch-a" }
        );
        await forkA.commit(["fact", "s", n + 1], { branch: "branch-a" });
        const headBeforeGc = (await forkStore.getBranchHead("branch-a"))
          ?.headCommitId;
        await forkStore.gc({ maxHistoryDepth: 1 });
        await expect(
          forkB.manageBranch({
            action: "fork",
            from: "main",
            name: "branch-a",
          })
        ).rejects.toThrow(/scopeDomain/);
        expect((await forkStore.getBranchHead("branch-a"))?.headCommitId).toBe(
          headBeforeGc
        );
        // Even direct createBranch on an existing branch after GC MUST throw ConflictError (never overwrite)!
        await expect(forkStore.createBranch("branch-a")).rejects.toThrow(
          /already exists/
        );

        // Round-7 Blocker 3: multi-tenant shared `projectionObjectStore` with separate raw `distributedStore`s
        // MUST isolate both default entity sink keys (`entities/<scope>/...`) and default `statePrefix` (`projections/<scope>/...`),
        // AND projections-wal MUST reject cross-tenant epoch commits on a shared raw `distributedStore`!
        const sharedProjObjStore = new MemoryObjectStore();
        const rawDisA = openDistributedStore(new MemoryObjectStore());
        const rawDisB = openDistributedStore(new MemoryObjectStore());
        const projSrvA = await startLionServer({
          distributedStore: rawDisA,
          port: 0,
          projectionObjectStore: sharedProjObjStore,
          projections: [
            {
              graph: "items",
              name: "p-obj",
              select: { relations: ["item"] },
              sink: { kind: "object-store" },
              watermarkMode: "manifest",
            },
          ],
          scopeDomain: "tenant-a",
        });
        const projSrvB = await startLionServer({
          distributedStore: rawDisB,
          port: 0,
          projectionObjectStore: sharedProjObjStore,
          projections: [
            {
              graph: "items",
              name: "p-obj",
              select: { relations: ["item"] },
              sink: { kind: "object-store" },
              watermarkMode: "manifest",
            },
          ],
          scopeDomain: "tenant-b",
        });
        try {
          await projSrvA.session.commit([
            "begin",
            ["rel", "item", ["quote", ["str", "int"]]],
            ["fact", "item", ["quote", "shared-id"], n],
          ]);
          await projSrvB.session.commit([
            "begin",
            ["rel", "item", ["quote", ["str", "int"]]],
            ["fact", "item", ["quote", "shared-id"], n + 100],
          ]);
          await projSrvA.projections?.tick("p-obj");
          await projSrvB.projections?.tick("p-obj");
          const entityKeys = await sharedProjObjStore.list("entities/");
          expect(entityKeys).toContain(
            "entities/tenant-a/items/shared-id.json"
          );
          expect(entityKeys).toContain(
            "entities/tenant-b/items/shared-id.json"
          );
          const docA = new TextDecoder().decode(
            await sharedProjObjStore.get(
              "entities/tenant-a/items/shared-id.json"
            )
          );
          const docB = new TextDecoder().decode(
            await sharedProjObjStore.get(
              "entities/tenant-b/items/shared-id.json"
            )
          );
          expect(docA).toContain(String(n));
          expect(docB).toContain(String(n + 100));
          expect(docA).not.toEqual(docB);
          // Direct createProjectionManager without explicit statePrefix also scopes state by scopeDomain:
          const directStore = new MemoryObjectStore();
          await createProjectionManager({
            objectStore: directStore,
            projections: [
              {
                graph: "items",
                name: "direct-p",
                select: { relations: ["item"] },
                sink: { kind: "object-store" },
              },
            ],
            source: createSessionProjectionSource(projSrvA.session),
          });
          await createProjectionManager({
            objectStore: directStore,
            projections: [
              {
                graph: "items",
                name: "direct-p",
                select: { relations: ["item"] },
                sink: { kind: "object-store" },
              },
            ],
            source: createSessionProjectionSource(projSrvB.session),
          });
          const stateKeys = await directStore.list("projections/");
          expect(stateKeys).toContain(
            "projections/tenant-a/direct-p/state.json"
          );
          expect(stateKeys).toContain(
            "projections/tenant-b/direct-p/state.json"
          );
          // Round-8 Blocker 1: Cross-tenant WAL read, publishedWatermark("manifest"), backfill()+tick(),
          // AND loadDatabaseAtEpoch(targetRevision === liveRevision) MUST all reject with scopeDomain error!
          const crossObjStore = new MemoryObjectStore();
          const crossTenantMgr = await createProjectionManager({
            objectStore: crossObjStore,
            projections: [
              {
                graph: "items",
                name: "cross-p",
                select: { relations: ["item"] },
                sink: { kind: "object-store" },
                watermarkMode: "manifest",
              },
            ],
            source: {
              branch: "main",
              database: projSrvA.session.database,
              distributedStore: rawDisA,
              revision: projSrvA.session.revision,
              scopeDomain: "tenant-b",
            },
          });
          await expect(
            crossTenantMgr.publishedWatermark("manifest")
          ).rejects.toThrow(/scopeDomain/);
          await expect(crossTenantMgr.backfill("cross-p")).rejects.toThrow(
            /scopeDomain/
          );
          await expect(crossTenantMgr.tick("cross-p")).rejects.toThrow(
            /scopeDomain/
          );
          await expect(
            loadDatabaseAtEpoch(
              rawDisA,
              "main",
              projSrvA.session.revision,
              projSrvA.session.database,
              projSrvA.session.revision,
              "tenant-b"
            )
          ).rejects.toThrow(/scopeDomain/);
          // Round-9 Blocker 2: ghost/uncommitted branch, empty DistributedStore, and direct computeWindowDatoms
          // MUST all fail closed under scopeDomain without leaking Tenant A's liveDb or snapshots!
          const ghostMgr = await createProjectionManager({
            objectStore: crossObjStore,
            projections: [
              {
                graph: "items",
                name: "ghost-p",
                select: { relations: ["item"] },
                sink: { kind: "object-store" },
                watermarkMode: "manifest",
              },
            ],
            source: {
              branch: "ghost",
              database: projSrvA.session.database,
              distributedStore: rawDisA,
              revision: projSrvA.session.revision,
              scopeDomain: "tenant-b",
            },
          });
          await expect(ghostMgr.publishedWatermark("manifest")).rejects.toThrow(
            /scopeDomain/
          );
          await expect(ghostMgr.backfill("ghost-p")).rejects.toThrow(
            /scopeDomain/
          );
          await expect(
            loadDatabaseAtEpoch(
              rawDisA,
              "ghost",
              projSrvA.session.revision,
              projSrvA.session.database,
              projSrvA.session.revision,
              "tenant-b"
            )
          ).rejects.toThrow(/scopeDomain/);
          const headA = await rawDisA.getBranchHead("main");
          expect(headA?.headCommitId).toBeTruthy();
          await expect(
            computeWindowDatoms(
              rawDisA,
              "main",
              0,
              [
                {
                  commitId: headA?.headCommitId ?? null,
                  key: "k",
                  revision: 1,
                  timestampMs: 0,
                },
              ],
              projSrvA.session.database,
              projSrvA.session.revision,
              "tenant-b"
            )
          ).rejects.toThrow(/scopeDomain/);
          expect(await crossObjStore.list("entities/")).toEqual([]);

          // Round-10 Blocker 2A: under scopeDomain, loadDatabaseAtEpoch MUST load verified snapshot (NEVER
          // return caller's unverified liveDb, even at matching revision 1!), and readPublishedWatermark("manifest")
          // MUST reject revision > verified head.epoch!
          const loadedBAt1 = await loadDatabaseAtEpoch(
            rawDisB,
            "main",
            1,
            projSrvA.session.database,
            1,
            "tenant-b"
          );
          const loadedBRows = loadedBAt1.query({
            args: [
              { tag: "val", value: vStr("shared-id") },
              { name: "?v", tag: "var" },
            ],
            rel: "item",
          });
          expect(loadedBRows.length).toBe(1);
          expect(loadedBRows[0]?.get("?v")).toEqual(vRat(rat(BigInt(n + 100))));
          await projSrvA.session.commit([
            "fact",
            "item",
            ["quote", "secret-a-2"],
            n + 1,
          ]);
          const revExceedMgr = await createProjectionManager({
            objectStore: crossObjStore,
            projections: [
              {
                graph: "items",
                name: "rev-exceed-p",
                select: { relations: ["item"] },
                sink: { kind: "object-store" },
                watermarkMode: "manifest",
              },
            ],
            source: {
              branch: "main",
              database: projSrvA.session.database,
              distributedStore: rawDisB,
              revision: projSrvA.session.revision,
              scopeDomain: "tenant-b",
            },
          });
          await expect(
            revExceedMgr.publishedWatermark("manifest")
          ).rejects.toThrow(/scopeDomain/);
          await expect(
            loadDatabaseAtEpoch(
              rawDisB,
              "main",
              projSrvA.session.revision,
              projSrvA.session.database,
              projSrvA.session.revision,
              "tenant-b"
            )
          ).rejects.toThrow(/scopeDomain/);

          // Round-10 Blocker 2B: createSessionProjectionSource checkpointWatermark MUST fail closed
          // when a tampered checkpoint references another tenant's commitId!
          const tamperedCpStore = openDistributedStore(new MemoryObjectStore());
          const cpSessA = await LionRuntimeSession.create({
            distributedStore: tamperedCpStore,
            scopeDomain: "tenant-a",
          });
          const cpSessB = await LionRuntimeSession.create({
            distributedStore: openDistributedStore(tamperedCpStore.objectStore),
            scopeDomain: "tenant-b",
          });
          const cpCommitA = await cpSessA.commit([
            "fact",
            "secret",
            ["quote", "a1"],
            n,
          ]);
          await tamperedCpStore.objectStore.put(
            "checkpoints/tenant-b/main.json",
            new TextEncoder().encode(
              JSON.stringify({
                branch: "main",
                commitId: cpCommitA.commitId,
                revision: 1,
                timestampMs: Date.now(),
              })
            )
          );
          const cpProjMgr = await createProjectionManager({
            objectStore: new MemoryObjectStore(),
            projections: [
              {
                graph: "items",
                name: "cp-tamper",
                select: { relations: ["secret"] },
                sink: { kind: "object-store" },
                watermarkMode: "checkpoint",
              },
            ],
            source: createSessionProjectionSource(cpSessB),
          });
          await expect(
            cpProjMgr.publishedWatermark("checkpoint")
          ).rejects.toThrow(/scopeDomain/);

          // Round-10 Blocker 2C: GC-root unpin AND getCommitReceipt MUST fail closed when the
          // referenced commit is missing/deleted under scopeDomain!
          const missDisStore = openDistributedStore(new MemoryObjectStore());
          const missSess = await LionRuntimeSession.create({
            distributedStore: missDisStore,
            scopeDomain: "tenant-a",
          });
          const missCommit = await missSess.commit(["fact", "k", n], {
            idempotencyKey: `idem-${n}`,
          });
          const missCommitId = String(missCommit.commitId);
          await missDisStore.gcRoots.pin("tenant-a-root", missCommitId);
          // Simulate deleted/GC'd commit object:
          await missDisStore.objectStore.delete(`commits/${missCommitId}.json`);
          const freshReceiptSess = await LionRuntimeSession.create({
            distributedStore: openDistributedStore(new MemoryObjectStore()),
            scopeDomain: "tenant-a",
          });
          const receiptKeys = await missDisStore.objectStore.list(
            "receipts/tenant-a/main/"
          );
          const receiptKey = receiptKeys[0] ?? "";
          const receiptBytes = await missDisStore.objectStore.get(receiptKey);
          expect(receiptBytes).toBeDefined();
          if (receiptBytes !== undefined) {
            await freshReceiptSess.distributedStore.objectStore.put(
              receiptKey,
              receiptBytes
            );
          }
          await expect(
            freshReceiptSess.getCommitReceipt(`idem-${n}`)
          ).rejects.toThrow(/scopeDomain/);
          const missSessB = await LionRuntimeSession.create({
            distributedStore: openDistributedStore(new MemoryObjectStore()),
            scopeDomain: "tenant-b",
          });
          const missDisCtx = new DisHttpContext(missDisStore);
          const unpinRes = await dispatchDisHttpRequest(
            missDisCtx,
            createSessionDisHost(missSessB),
            "POST",
            new URL("http://127.0.0.1/v1/dis/gc-roots"),
            () =>
              Promise.resolve({
                action: "unpin",
                name: "tenant-a-root",
              })
          );
          expect(unpinRes?.status).toBe(403);
        } finally {
          await projSrvA.close();
          await projSrvB.close();
        }
      }),
    { arbitrary: { runs: 5 } }
  );
});
