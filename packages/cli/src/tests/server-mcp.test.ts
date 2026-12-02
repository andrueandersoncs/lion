import { describe, expect, it } from "@effect/vitest";
import { parseWire } from "@lionlang/core/evaluation/wire";
import {
  MemoryObjectStore,
  ObjectStoreJournalStore,
} from "@lionlang/core/logic/object-store";
import { sameValue } from "@lionlang/core/logic/terms";
import { fromRational, ratio } from "@lionlang/core/numbers/exact";
import { Arbitrary, Effect, Schema } from "effect";
import { LionClient } from "../client.ts";
import { handleMcpRequest, LionRuntimeSession } from "../mcp.ts";
import { startLionServer } from "../server.ts";

const MCP_KEYWORD_RE = /^[a-z]{4,10}$/;

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);
const posDenom = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
);

describe("MCP JSON-RPC handler", () => {
  it.effect.prop(
    "supports initialize, tools/list, check+autofix, commit with OCC, eval, inspect, and branching",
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
        expect(tools.map((t) => t.name)).toContain("lion_commit");

        // Auto-fix misspelled stdlib name via lion_check.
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

        // Commit relation + fact.
        const committed = yield* handleMcpRequest(session, {
          id: 4,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              expectedRevision: 0,
              program: [
                "begin",
                ["relation", "item", ["v"]],
                ["fact", ["item", a]],
              ],
            },
            name: "lion_commit",
          },
        });
        expect(
          (committed?.result as { readonly isError: boolean }).isError
        ).toBe(false);

        // Fork, commit on branch, merge back.
        yield* handleMcpRequest(session, {
          id: 5,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { action: "fork", name: "exp" },
            name: "lion_branch",
          },
        });
        yield* handleMcpRequest(session, {
          id: 6,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { branch: "exp", program: ["fact", ["item", b]] },
            name: "lion_commit",
          },
        });
        yield* handleMcpRequest(session, {
          id: 7,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { action: "merge", name: "exp" },
            name: "lion_branch",
          },
        });

        const queried = yield* handleMcpRequest(session, {
          id: 8,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { program: ["find", "?v", ["item", "?v"]] },
            name: "lion_eval",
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
          // 1. Exact rational over HTTP wire format.
          const evalRes = await fetch(`${running.url}/v1/eval`, {
            body: JSON.stringify({ program: ["number/divide", n, d] }),
            method: "POST",
          });
          expect(evalRes.status).toBe(200);
          const evalBody = (await Effect.runPromise(
            parseWire(await evalRes.text())
          )) as { readonly value: unknown };
          expect(
            sameValue(evalBody.value, fromRational(ratio(BigInt(n), BigInt(d))))
          ).toBe(true);

          // 2. Commit with OCC: matching revision -> 200, stale -> 409.
          const c1 = await fetch(`${running.url}/v1/commit`, {
            body: JSON.stringify({
              expectedRevision: 0,
              program: ["relation", "obs", ["v"]],
            }),
            method: "POST",
          });
          expect(c1.status).toBe(200);

          const schemaRes = await fetch(`${running.url}/v1/schema?mode=query`);
          expect(schemaRes.status).toBe(200);
          const schemaBody = (await schemaRes.json()) as {
            readonly $defs: Record<string, unknown>;
            readonly $schema: string;
          };
          expect(schemaBody.$schema).toContain("2020-12");
          expect(schemaBody.$defs).toHaveProperty("Rel_obs");
          expect(schemaBody.$defs).toHaveProperty("LibraryCall");

          const stale = await fetch(`${running.url}/v1/commit`, {
            body: JSON.stringify({
              expectedRevision: 0,
              program: ["fact", ["obs", n]],
            }),
            method: "POST",
          });
          expect(stale.status).toBe(409);

          // 3. Open SSE watch stream, commit a fact, verify initial + delta events arrive.
          const controller = new AbortController();
          const watchRes = await fetch(`${running.url}/v1/watch`, {
            body: JSON.stringify({ query: ["find", "?v", ["obs", "?v"]] }),
            method: "POST",
            signal: controller.signal,
          });
          expect(watchRes.status).toBe(200);
          expect(watchRes.body).not.toBeNull();
          const reader = watchRes.body?.getReader();
          if (reader === undefined) {
            throw new Error("Expected SSE response body reader");
          }
          const decoder = new TextDecoder();

          const firstChunk = await reader.read();
          const initialText = decoder.decode(firstChunk.value);
          expect(initialText).toContain("event: initial");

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

  it.effect.prop(
    "runs a 3-node HTTP Quorum WAL cluster with failover and computes Prolly Merkle diffs across peers",
    { v1: smallInt, v2: smallInt },
    ({ v1, v2 }) =>
      Effect.promise(async () => {
        const peers: Record<string, string> = { n1: "", n2: "", n3: "" };
        const s1 = await startLionServer({
          port: 0,
          quorum: { nodeId: "n1", peers },
        });
        const s2 = await startLionServer({
          port: 0,
          quorum: { nodeId: "n2", peers },
        });
        const s3 = await startLionServer({
          port: 0,
          quorum: { nodeId: "n3", peers },
        });
        peers.n1 = s1.url;
        peers.n2 = s2.url;
        peers.n3 = s3.url;

        let s1Closed = false;
        try {
          const c1 = new LionClient({ baseUrl: s1.url });
          const c2 = new LionClient({ baseUrl: s2.url });
          const c3 = new LionClient({ baseUrl: s3.url });

          const elected1 = await c1.quorumElect();
          expect(elected1.elected).toBe(true);
          expect(elected1.status.role).toBe("leader");

          await c1.commit([
            "begin",
            [
              "relation",
              "score",
              ["player", "points"],
              { key: ["player"], merge: { points: "aggregate/max" } },
            ],
            ["fact", ["score", "alice", v1]],
          ]);

          const [m1, m2, m3] = await Promise.all([
            c1.merkle(),
            c2.merkle(),
            c3.merkle(),
          ]);
          expect(m1.hash).toBe(m2.hash);
          expect(m2.hash).toBe(m3.hash);

          // Simulate leader n1 crash; n2 wins term-2 election with 2/3 majority and commits.
          await s1.close();
          s1Closed = true;
          const elected2 = await c2.quorumElect();
          expect(elected2.elected).toBe(true);
          expect(elected2.status.term).toBeGreaterThan(elected1.status.term);

          await c2.commit(["fact", ["score", "bob", v2]]);
          const [m2After, m3After] = await Promise.all([
            c2.merkle(),
            c3.merkle(),
          ]);
          expect(m2After.hash).toBe(m3After.hash);

          // Prolly Merkle diff between a standalone peer and n2 reports the missing confluent facts.
          const peer = await startLionServer({ port: 0 });
          try {
            const cPeer = new LionClient({ baseUrl: peer.url });
            await cPeer.commit([
              "relation",
              "score",
              ["player", "points"],
              { key: ["player"], merge: { points: "aggregate/max" } },
            ]);
            const diffBefore = await cPeer.diffProlly({ peerUrl: s2.url });
            expect(diffBefore.identical).toBe(false);
            expect(diffBefore.confluentAdded).toBe(2);

            await cPeer.syncProlly(s2.url);
            const diffAfter = await cPeer.diffProlly({ peerUrl: s2.url });
            expect(diffAfter.identical).toBe(true);
            expect(diffAfter.confluentAdded).toBe(0);
          } finally {
            await peer.close();
          }
        } finally {
          if (!s1Closed) {
            await s1.close();
          }
          await s2.close();
          await s3.close();
        }
      }),
    { arbitrary: { runs: 5 } }
  );

  it.effect.prop(
    "persists quorum state across HTTP restarts and catches up lagging HTTP followers via Prolly InstallSnapshot",
    { v1: smallInt, v2: smallInt },
    ({ v1, v2 }) =>
      Effect.promise(async () => {
        const obj2 = new MemoryObjectStore();
        const peers: Record<string, string> = { n1: "", n2: "", n3: "" };
        const s1 = await startLionServer({
          port: 0,
          quorum: { nodeId: "n1", peers },
        });
        const s2 = await startLionServer({
          objectStoreJournal: new ObjectStoreJournalStore(obj2, "n2"),
          port: 0,
          quorum: { nodeId: "n2", peers },
        });
        peers.n1 = s1.url;
        peers.n2 = s2.url;
        // n3 starts offline (unreachable) while n1+n2 commit and compact.
        peers.n3 = "http://127.0.0.1:1";

        let s2Closed = false;
        let s2Restarted:
          | Awaited<ReturnType<typeof startLionServer>>
          | undefined;
        let s3: Awaited<ReturnType<typeof startLionServer>> | undefined;
        try {
          const c1 = new LionClient({ baseUrl: s1.url });
          const elected = await c1.quorumElect();
          expect(elected.elected).toBe(true);

          await c1.commit(["relation", "kv", ["k", "v"], { key: "k" }]);
          await c1.commit(["fact", ["kv", "a", v1]]);

          // Compact leader WAL into a Prolly snapshot via HTTP.
          const compactRes = await fetch(`${s1.url}/v1/quorum/compact`, {
            body: JSON.stringify({}),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(compactRes.ok).toBe(true);
          const compactJson = (await compactRes.json()) as {
            readonly snapshotIndex: number;
            readonly trimmedEntries: number;
          };
          expect(compactJson.snapshotIndex).toBe(2);
          expect(compactJson.trimmedEntries).toBe(2);

          // Commit one more entry AFTER compaction.
          await c1.commit(["fact", ["kv", "b", v2]]);

          // Bring lagging follower n3 online and replicate: catches up via /v1/quorum/snapshot!
          s3 = await startLionServer({
            port: 0,
            quorum: { nodeId: "n3", peers },
          });
          peers.n3 = s3.url;
          const repRes = await fetch(`${s1.url}/v1/quorum/replicate`, {
            method: "POST",
          });
          expect(repRes.ok).toBe(true);

          const c3 = new LionClient({ baseUrl: s3.url });
          const [m1, m3] = await Promise.all([c1.merkle(), c3.merkle()]);
          expect(m3.hash).toBe(m1.hash);

          // Crash and restart n2 backed by the same ObjectStore: Raft term/vote/state survive!
          await s2.close();
          s2Closed = true;
          s2Restarted = await startLionServer({
            objectStoreJournal: new ObjectStoreJournalStore(obj2, "n2"),
            port: 0,
            quorum: { nodeId: "n2", peers },
          });
          const c2Restarted = new LionClient({ baseUrl: s2Restarted.url });
          const status2 = await c2Restarted.quorumStatus();
          expect(status2.enabled).toBe(true);
          if (status2.enabled) {
            expect(status2.term).toBeGreaterThanOrEqual(1);
            expect(status2.votedFor).toBe("n1");
          }
          expect((await c2Restarted.merkle()).hash).toBe(m1.hash);
        } finally {
          await s1.close();
          if (!s2Closed) {
            await s2.close();
          }
          if (s2Restarted !== undefined) {
            await s2Restarted.close();
          }
          if (s3 !== undefined) {
            await s3.close();
          }
        }
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "exposes lion_describe introspection and lion_search scope=content/all over MCP",
    {
      keyword: Arbitrary.schema(
        Schema.String.check(
          Schema.isPattern(MCP_KEYWORD_RE),
          Schema.isMinLength(4),
          Schema.isMaxLength(10)
        )
      ),
      n: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 6 }))
      ),
    },
    ({ keyword, n }) =>
      Effect.gen(function* () {
        const session = yield* LionRuntimeSession.create();
        const facts = Array.from({ length: n }, (_, i) => [
          "event_log",
          i + 1,
          i === 0 ? `primary ${keyword} entry` : `routine step ${i + 1}`,
          { step: i + 1, tag: i === 0 ? keyword : "other" },
        ]);
        yield* handleMcpRequest(session, {
          id: 1,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: {
              program: [
                "begin",
                [
                  "relation",
                  "event_log",
                  ["seq", "body", "meta"],
                  {
                    description: "Event stream with payload metadata",
                    fulltext: ["body"],
                    key: ["seq"],
                  },
                ],
                ["fact", ...facts],
              ],
            },
            name: "lion_commit",
          },
        });

        // lion_describe returns bounded payload schema without leaking samples by default.
        const descResp = yield* handleMcpRequest(session, {
          id: 2,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { limit: 1, relation: "event_log" },
            name: "lion_describe",
          },
        });
        const desc = (
          descResp?.result as {
            readonly structuredContent: {
              readonly payloadFields: Record<string, Record<string, string[]>>;
              readonly sampledRows: number;
              readonly samples?: unknown;
              readonly totalRows: number;
              readonly truncated: boolean;
            };
          }
        ).structuredContent;
        expect(desc.totalRows).toBe(n);
        expect(desc.sampledRows).toBe(1);
        expect(desc.truncated).toBe(true);
        expect(desc.samples).toBeUndefined();
        expect(desc.payloadFields.meta?.step).toEqual(["number"]);

        // lion_search with scope="content" finds the keyword inside fact content.
        const searchResp = yield* handleMcpRequest(session, {
          id: 3,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { query: keyword, scope: "content" },
            name: "lion_search",
          },
        });
        const contentHits = (
          searchResp?.result as {
            readonly structuredContent: {
              readonly contentHits: readonly {
                readonly relation: string;
                readonly row: { readonly seq: number };
                readonly snippet: string;
              }[];
            };
          }
        ).structuredContent.contentHits;
        expect(contentHits.length).toBe(1);
        expect(contentHits[0]?.relation).toBe("event_log");
        expect(contentHits[0]?.row.seq).toBe(1);
        expect(contentHits[0]?.snippet).toContain(`[[${keyword}]]`);

        // lion_search with scope="all" returns both ontology hits and contentHits.
        const allResp = yield* handleMcpRequest(session, {
          id: 4,
          jsonrpc: "2.0",
          method: "tools/call",
          params: {
            arguments: { query: "event", scope: "all" },
            name: "lion_search",
          },
        });
        const allPayload = (
          allResp?.result as {
            readonly structuredContent: {
              readonly contentHits: readonly unknown[];
              readonly hits: readonly unknown[];
              readonly scope: string;
            };
          }
        ).structuredContent;
        expect(allPayload.scope).toBe("all");
        expect(allPayload.hits.length).toBeGreaterThan(0);
      }),
    { arbitrary: { runs: 15 } }
  );
});
