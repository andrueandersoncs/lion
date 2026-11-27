import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { startLionServer } from "../server.ts";
import { openStoreFromSpec, SqliteObjectStore } from "../storage.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
);

const jsonPost = async (url: string, body: unknown) => {
  const res = await fetch(url, {
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
    method: "POST",
  });
  return {
    data: (await res.json()) as Record<string, unknown>,
    status: res.status,
  };
};

const jsonGet = async (url: string) => {
  const res = await fetch(url);
  return {
    data: (await res.json()) as Record<string, unknown>,
    status: res.status,
  };
};

describe("SQLite ObjectStore, Prolly Merkle range-sync, and multi-tenant hibernation", () => {
  it.effect.prop(
    "SqliteObjectStore enforces ACID CAS, prefix listing with wildcards, and restart durability",
    {
      values: Arbitrary.array(smallInt, { maxLength: 4, minLength: 1 }),
    },
    ({ values }) =>
      Effect.promise(async () => {
        const dir = await mkdtemp(join(tmpdir(), "lion-sqlite-"));
        const dbPath = join(dir, "store.db");
        try {
          const sqlite = await Effect.runPromise(
            SqliteObjectStore.open(dbPath)
          );
          const bytes = new TextEncoder().encode("hello");
          await Effect.runPromise(sqlite.putIfNotExists("a/100%_test", bytes));
          const dup = await Effect.runPromise(
            Effect.exit(sqlite.putIfNotExists("a/100%_test", bytes))
          );
          expect(Exit.isFailure(dup)).toBe(true);
          // Prefix listing treats % and _ literally.
          await Effect.runPromise(sqlite.put("a/100x/other", bytes));
          expect(await Effect.runPromise(sqlite.list("a/100%"))).toEqual([
            "a/100%_test",
          ]);
          sqlite.close();

          // Open via sqlite:// URI, commit facts, close, and reopen cleanly.
          const spec = `sqlite://${dbPath}`;
          const opened1 = await Effect.runPromise(openStoreFromSpec(spec));
          const s1 = await startLionServer({
            objectStoreJournal: opened1.journalStore,
            port: 0,
            store: opened1.journalStore,
          });
          await jsonPost(`${s1.url}/v1/commit`, {
            program: ["relation", "k", ["id", "v"], { key: ["id"] }],
          });
          for (const [i, v] of values.entries()) {
            await jsonPost(`${s1.url}/v1/commit`, {
              program: ["fact", ["k", i, v]],
            });
          }
          await s1.close();
          opened1.close?.();

          const opened2 = await Effect.runPromise(openStoreFromSpec(spec));
          const s2 = await startLionServer({
            objectStoreJournal: opened2.journalStore,
            port: 0,
            store: opened2.journalStore,
          });
          const res = await jsonPost(`${s2.url}/v1/eval`, {
            program: ["query", ["k", "?id", "?v"], { order: "id" }],
          });
          expect(res.status).toBe(200);
          expect((res.data.value as unknown[]).length).toBe(values.length);
          await s2.close();
          opened2.close?.();
        } finally {
          await rm(dir, { force: true, recursive: true });
        }
      }),
    { fastCheck: { numRuns: 5 } }
  );

  it.effect.prop(
    "synchronizes diverged HTTP peers via O(diff) Prolly Merkle range-sync and skips non-confluent relations",
    {
      extraA: smallInt,
      extraB: smallInt,
    },
    ({ extraA, extraB }) =>
      Effect.promise(async () => {
        const peerA = await startLionServer({ port: 0 });
        const peerB = await startLionServer({ port: 0 });
        try {
          const baseFacts = Array.from({ length: 40 }, (_, i) => [
            "score",
            `k${i}`,
            i + 1,
          ]);
          const setup = [
            "begin",
            [
              "relation",
              "score",
              ["id", "val"],
              { key: ["id"], merge: { val: "aggregate/max" } },
            ],
            ["relation", "secret", ["id", "val"], { key: ["id"] }],
            ["fact", ...baseFacts],
          ];
          await jsonPost(`${peerA.url}/v1/commit`, { program: setup });
          await jsonPost(`${peerB.url}/v1/commit`, { program: setup });

          // Peers diverge by one confluent fact each, plus a non-confluent fact on peerB.
          await jsonPost(`${peerA.url}/v1/commit`, {
            program: ["fact", ["score", "only-a", extraA]],
          });
          await jsonPost(`${peerB.url}/v1/commit`, {
            program: [
              "begin",
              ["fact", ["score", "only-b", extraB]],
              ["fact", ["secret", "s1", 999]],
            ],
          });

          // PeerA pulls from PeerB using Prolly Merkle range-sync.
          const syncAB = await jsonPost(`${peerA.url}/v1/sync/prolly`, {
            peerUrl: peerB.url,
          });
          expect(syncAB.status).toBe(200);
          expect(syncAB.data.changed).toBe(true);
          expect(syncAB.data.mergedFacts).toBe(1);
          expect(syncAB.data.skippedRelations).toEqual(["secret"]);
          expect(Number(syncAB.data.fetchedBlocks)).toBeGreaterThan(0);
          expect(Number(syncAB.data.fetchedBlocks)).toBeLessThan(20);

          // PeerB pulls from PeerA via MCP tool `lion_sync(action: "prolly")`.
          const mcpSync = await jsonPost(`${peerB.url}/v1/mcp`, {
            id: 1,
            jsonrpc: "2.0",
            method: "tools/call",
            params: {
              arguments: { action: "prolly", peerUrl: peerA.url },
              name: "lion_sync",
            },
          });
          expect(mcpSync.status).toBe(200);
          const structured = (
            mcpSync.data.result as {
              readonly structuredContent: Record<string, unknown>;
            }
          ).structuredContent;
          expect(structured.changed).toBe(true);
          expect(structured.mergedFacts).toBe(1);

          // Both peers now agree on all confluent `score` rows; PeerA did not pull `secret`.
          const qScore = ["query", ["score", "?id", "?v"], { order: "id" }];
          const qa = await jsonPost(`${peerA.url}/v1/eval`, {
            program: qScore,
          });
          const qb = await jsonPost(`${peerB.url}/v1/eval`, {
            program: qScore,
          });
          expect(qa.data.value).toEqual(qb.data.value);
          const qSecret = await jsonPost(`${peerA.url}/v1/eval`, {
            program: ["find", "?v", ["secret", "s1", "?v"]],
          });
          expect(qSecret.data.value).toEqual([]);
        } finally {
          await peerA.close();
          await peerB.close();
        }
      })
  );

  it.effect.prop(
    "isolates multi-tenant actors over SQLite with LRU eviction, explicit hibernation, and durable cold-start wakeup",
    {
      vA: smallInt,
      vB: smallInt,
      vC: smallInt,
    },
    ({ vA, vB, vC }) =>
      Effect.promise(async () => {
        const sqlite = await Effect.runPromise(
          SqliteObjectStore.open(":memory:")
        );
        const server = await startLionServer({
          idleTimeoutMs: 60_000,
          maxActiveTenants: 2,
          multiTenant: true,
          objectStore: sqlite,
          port: 0,
        });
        try {
          // Concurrent cold-start wakeups for the same tenant coalesce without fencing.
          const [h1, h2] = await Promise.all([
            jsonGet(`${server.url}/v1/tenants/acme/health`),
            jsonGet(`${server.url}/v1/tenants/acme/health`),
          ]);
          expect(h1.status).toBe(200);
          expect(h2.status).toBe(200);

          await jsonPost(`${server.url}/v1/tenants/acme/v1/commit`, {
            program: [
              "begin",
              ["relation", "kv", ["k", "v"]],
              ["fact", ["kv", "x", vA]],
            ],
          });
          await jsonPost(`${server.url}/v1/tenants/beta/v1/commit`, {
            program: [
              "begin",
              ["relation", "kv", ["k", "v"]],
              ["fact", ["kv", "x", vB]],
            ],
          });
          // Waking a 3rd tenant exceeds maxActiveTenants=2 and LRU-hibernates `acme`.
          await jsonPost(`${server.url}/v1/tenants/gamma/v1/commit`, {
            program: [
              "begin",
              ["relation", "kv", ["k", "v"]],
              ["fact", ["kv", "x", vC]],
            ],
          });

          const listed = await jsonGet(`${server.url}/v1/tenants`);
          expect(listed.status).toBe(200);
          const activeIds = (
            listed.data.active as readonly { readonly tenantId: string }[]
          ).map((t) => t.tenantId);
          expect(activeIds).toEqual(["beta", "gamma"]);
          expect(listed.data.hibernated).toEqual(["acme"]);

          // Explicitly hibernate `beta` too.
          const hib = await jsonPost(
            `${server.url}/v1/tenants/beta/hibernate`,
            {}
          );
          expect(hib.status).toBe(200);
          expect(hib.data.hibernated).toBe(true);
          expect(hib.data.compacted).toBe(true);

          // Cold-start waking `acme` and `beta` restores their exact isolated state.
          const resA = await jsonPost(`${server.url}/v1/tenants/acme/v1/eval`, {
            program: ["find", "?v", ["kv", "x", "?v"]],
          });
          const resB = await jsonPost(`${server.url}/v1/tenants/beta/v1/eval`, {
            program: ["find", "?v", ["kv", "x", "?v"]],
          });
          const resC = await jsonPost(
            `${server.url}/v1/tenants/gamma/v1/eval`,
            { program: ["find", "?v", ["kv", "x", "?v"]] }
          );
          expect(resA.data.value).toEqual([vA]);
          expect(resB.data.value).toEqual([vB]);
          expect(resC.data.value).toEqual([vC]);
        } finally {
          await server.close();
          sqlite.close();
        }
      })
  );

  it.effect.prop(
    "coalesces concurrent commits via WAL group commit, auto-compacts into Prolly checkpoints, and enforces auth + background peer gossip",
    {
      vals: Arbitrary.array(smallInt, { maxLength: 5, minLength: 3 }),
      peerVal: smallInt,
    },
    ({ vals, peerVal }) =>
      Effect.promise(async () => {
        const token = "lion-secret-test-token";
        const authHeaders = {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        };
        const dir = await mkdtemp(join(tmpdir(), "lion-gossip-"));
        const dbPath = join(dir, "peer-a.db");
        const openedA = await Effect.runPromise(
          openStoreFromSpec(`sqlite://${dbPath}`)
        );
        const peerA = await startLionServer({
          authToken: token,
          compactEvery: 3,
          groupCommitMs: 15,
          objectStoreJournal: openedA.journalStore,
          port: 0,
          store: openedA.journalStore,
        });
        const peerB = await startLionServer({
          authToken: token,
          peerSyncMs: 50,
          peers: [peerA.url],
          port: 0,
        });
        try {
          // /health stays open; protected routes reject missing/wrong bearer token with 401.
          expect((await fetch(`${peerA.url}/health`)).status).toBe(200);
          expect((await fetch(`${peerA.url}/v1/inspect`)).status).toBe(401);

          const init = [
            "relation",
            "metric",
            ["k", "v"],
            { key: ["k"], merge: { v: "aggregate/max" } },
          ];
          const postAuth = async (url: string, body: unknown) => {
            const res = await fetch(url, {
              body: JSON.stringify(body),
              headers: authHeaders,
              method: "POST",
            });
            return {
              data: (await res.json()) as Record<string, unknown>,
              status: res.status,
            };
          };

          await postAuth(`${peerA.url}/v1/commit`, { program: init });
          await postAuth(`${peerB.url}/v1/commit`, { program: init });

          // Fire concurrent commits into peerA's group-commit window.
          const walBefore = (
            await Effect.runPromise(openedA.objectStore.list("wal/"))
          ).length;
          const results = await Promise.all(
            vals.map((v, i) =>
              postAuth(`${peerA.url}/v1/commit`, {
                program: ["fact", ["metric", `k${i}`, v]],
              })
            )
          );
          expect(results.every((r) => r.status === 200)).toBe(true);
          const walAfter = (
            await Effect.runPromise(openedA.objectStore.list("wal/"))
          ).length;
          // Group commit coalesced concurrent requests into fewer WAL puts than commits.
          expect(walAfter - walBefore).toBeLessThan(vals.length);

          // Auto-compaction produced a Prolly checkpoint backed by blocks/.
          const checkpoints = await Effect.runPromise(
            openedA.objectStore.list("checkpoints/")
          );
          expect(checkpoints.length).toBeGreaterThan(0);

          // Also write a fact on peerB; wait for peerB's background gossip to pull from peerA.
          await postAuth(`${peerB.url}/v1/commit`, {
            program: ["fact", ["metric", "from-b", peerVal]],
          });
          let converged = false;
          for (let attempt = 0; attempt < 25; attempt += 1) {
            const evalB = await postAuth(`${peerB.url}/v1/eval`, {
              program: ["query", ["metric", "?k", "?v"], { order: "k" }],
            });
            const rows = (evalB.data.value as unknown[]) ?? [];
            if (rows.length >= vals.length + 1) {
              converged = true;
              break;
            }
            await new Promise((r) => setTimeout(r, 40));
          }
          expect(converged).toBe(true);
        } finally {
          await peerB.close();
          await peerA.close();
          openedA.close?.();
          await rm(dir, { force: true, recursive: true });
        }
      }),
    { fastCheck: { numRuns: 5 } }
  );
});
