import http from "node:http";
import { describe, expect, it } from "@effect/vitest";
import { decodeWire, valEq } from "@lionlang/core";
import { SqliteObjectStore } from "@lionlang/store";
import { Arbitrary, Effect, Schema } from "effect";
import { LionClient, LionClientError, type LionWatchEvent } from "../client.ts";
import { startLionServer } from "../server.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 200, minimum: 1 }))
);

describe("LionClient SDK and 3-node partition-heal gossip mesh", () => {
  it.effect.prop(
    "round-trips exact rationals, handles OCC retries, idempotency receipts, and streams SSE watch deltas via LionClient",
    {
      num: smallInt,
      v1: smallInt,
      v2: smallInt,
    },
    ({ num, v1, v2 }) =>
      Effect.promise(async () => {
        const token = "sdk-auth-secret";
        const sqlite = await SqliteObjectStore.open(":memory:");
        const server = await startLionServer({
          authToken: token,
          objectStore: sqlite,
          port: 0,
        });
        try {
          // Unauthenticated client gets LionClientError(401).
          const unauth = new LionClient({ baseUrl: server.url });
          await expect(unauth.inspect()).rejects.toBeInstanceOf(
            LionClientError
          );

          const client = new LionClient({
            authToken: token,
            baseUrl: server.url,
          });
          expect((await client.health()).ok).toBe(true);

          // Commit exact rational facts with an idempotencyKey.
          const facts = Array.from({ length: 6 }, (_, i) => [
            "fact",
            "item",
            ["quote", `k${i}`],
            ["/", num + i, 3],
          ]);
          const seedCommit = await client.commit(
            ["begin", ["rel", "item", ["quote", ["str", "rat"]]], ...facts],
            { idempotencyKey: "seed-items" }
          );
          expect(seedCommit.changed).toBe(true);

          // Replaying the same idempotencyKey deduplicates cleanly and receipt lookup succeeds.
          const dedupCommit = await client.commit(
            ["begin", ["rel", "item", ["quote", ["str", "rat"]]], ...facts],
            { idempotencyKey: "seed-items" }
          );
          expect(dedupCommit.deduplicated).toBe(true);
          expect(dedupCommit.revision).toBe(seedCommit.revision);
          const receipt = await client.getCommitReceipt("seed-items");
          expect(receipt.found).toBe(true);
          expect(receipt.revision).toBe(seedCommit.revision);

          const evalRes = await client.eval([
            "query",
            ["item", ["quote", "k0"], "?v"],
          ]);
          const expected = await client.evalVal(["/", num, 3]);
          const rows = evalRes.value as readonly { readonly "?v": unknown }[];
          expect(rows.length).toBe(1);
          expect(valEq(decodeWire(rows[0]?.["?v"]), expected.value)).toBe(true);

          // Concurrent commitWithRetry resolves OCC conflicts automatically.
          const [r1, r2] = await Promise.all([
            client.commitWithRetry((rev) => [
              "fact",
              "item",
              ["quote", `occ-a-${rev}`],
              v1,
            ]),
            client.commitWithRetry((rev) => [
              "fact",
              "item",
              ["quote", `occ-b-${rev}`],
              v2,
            ]),
          ]);
          expect(r1.changed).toBe(true);
          expect(r2.changed).toBe(true);

          // Stream SSE watch deltas via async iterator.
          const ac = new AbortController();
          const events: LionWatchEvent[] = [];
          const watchTask = (async () => {
            for await (const ev of client.watch(
              ["query", ["item", ["quote", "watched"], "?v"]],
              { signal: ac.signal }
            )) {
              events.push(ev);
              if (ev.event === "delta") {
                ac.abort();
                break;
              }
            }
          })();

          for (let i = 0; i < 20 && events.length === 0; i += 1) {
            await new Promise((r) => setTimeout(r, 10));
          }
          const watchedCommit = await client.commit([
            "fact",
            "item",
            ["quote", "watched"],
            v1,
          ]);
          await watchTask.catch(() => undefined);
          expect(events.some((e) => e.event === "initial")).toBe(true);
          expect(
            events.some(
              (e) =>
                e.event === "delta" &&
                e.revision === watchedCommit.revision &&
                Array.isArray(e.added) &&
                e.added.some(
                  (row) =>
                    typeof row === "object" &&
                    row !== null &&
                    (row as { readonly "?v"?: unknown })["?v"] === v1
                )
            )
          ).toBe(true);
        } finally {
          await server.close();
          sqlite.close();
        }
      }),
    { arbitrary: { runs: 5 } }
  );

  it.effect.prop(
    "converges a 3-node partitioned mesh to identical Prolly Merkle roots after heal",
    {
      a: smallInt,
      b: smallInt,
      c: smallInt,
    },
    ({ a, b, c }) =>
      Effect.promise(async () => {
        const n1 = await startLionServer({ port: 0 });
        const n2 = await startLionServer({ port: 0 });
        const n3 = await startLionServer({ port: 0 });
        try {
          const c1 = new LionClient({ baseUrl: n1.url });
          const c2 = new LionClient({ baseUrl: n2.url });
          const c3 = new LionClient({ baseUrl: n3.url });

          const schema = ["rel", "score", ["quote", ["str", "int"]]];
          await Promise.all([
            c1.commit(schema),
            c2.commit(schema),
            c3.commit(schema),
          ]);

          // Partitioned writes with both overlapping and disjoint facts.
          await c1.commit([
            "begin",
            ["fact", "score", ["quote", "shared"], a],
            ["fact", "score", ["quote", "from-1"], a],
          ]);
          await c2.commit([
            "begin",
            ["fact", "score", ["quote", "shared"], b],
            ["fact", "score", ["quote", "from-2"], b],
          ]);
          await c3.commit([
            "begin",
            ["fact", "score", ["quote", "shared"], c],
            ["fact", "score", ["quote", "from-3"], c],
          ]);

          // Heal partition via asymmetric ring sync (1<-2, 2<-3, 3<-1, 1<-2, 2<-3).
          await c1.syncFromPeer(n2.url);
          await c2.syncFromPeer(n3.url);
          await c3.syncFromPeer(n1.url);
          await c1.syncFromPeer(n2.url);
          await c2.syncFromPeer(n3.url);

          const [m1, m2, m3] = await Promise.all([
            c1.merkle(),
            c2.merkle(),
            c3.merkle(),
          ]);
          // All 3 peers converge to the exact same history-independent Prolly Merkle root hash!
          expect(m1.hash).toBe(m2.hash);
          expect(m2.hash).toBe(m3.hash);

          const shared = await c1.eval([
            "query",
            ["score", ["quote", "shared"], "?v"],
          ]);
          const vals = (shared.value as readonly { readonly "?v": number }[])
            .map((r) => r["?v"])
            .sort((x, y) => x - y);
          expect(vals).toEqual([...new Set([a, b, c])].sort((x, y) => x - y));
        } finally {
          await n1.close();
          await n2.close();
          await n3.close();
        }
      }),
    { arbitrary: { runs: 5 } }
  );

  it.effect.prop(
    "blocks DNS rebinding (421), cross-site/foreign browser origins (403) without wildcard CORS, and supports explicit opt-in corsOrigins",
    {
      path: Arbitrary.schema(
        Schema.Literals(["/health", "/v1/inspect", "/v1/commit", "/v1/watch"])
      ),
    },
    ({ path }) =>
      Effect.promise(async () => {
        const token = "cors-secret";
        const allowedOrigin = "http://localhost:3000";

        // 1. Default fail-closed server (no corsOrigins): rejects cross-origin & DNS rebind with zero "*" CORS
        const defaultServer = await startLionServer({
          authToken: token,
          port: 0,
        });
        try {
          const deniedPreflight = await fetch(`${defaultServer.url}${path}`, {
            headers: {
              "access-control-request-headers": "authorization, content-type",
              "access-control-request-method": "POST",
              origin: allowedOrigin,
            },
            method: "OPTIONS",
          });
          expect(deniedPreflight.status).toBe(403);
          expect(
            deniedPreflight.headers.get("access-control-allow-origin")
          ).toBeNull();

          const deniedCrossSite = await fetch(`${defaultServer.url}/health`, {
            headers: {
              authorization: `Bearer ${token}`,
              "sec-fetch-site": "cross-site",
            },
          });
          expect(deniedCrossSite.status).toBe(403);

          // Raw HTTP request with spoofed Host header simulates DNS rebinding -> 421
          const rebindStatus = await new Promise<number>((resolve, reject) => {
            const req = http.request(
              {
                headers: {
                  authorization: `Bearer ${token}`,
                  host: `attacker.example:${defaultServer.port}`,
                },
                host: "127.0.0.1",
                method: "GET",
                path: "/health",
                port: defaultServer.port,
              },
              (res) => {
                res.resume();
                resolve(res.statusCode ?? 0);
              }
            );
            req.on("error", reject);
            req.end();
          });
          expect(rebindStatus).toBe(421);
        } finally {
          await defaultServer.close();
        }

        // 2. Explicit opt-in corsOrigins reflects ONLY the exact allowlisted origin + Vary: Origin (never "*")
        const server = await startLionServer({
          authToken: token,
          corsOrigins: [allowedOrigin],
          port: 0,
        });
        try {
          const preflight = await fetch(`${server.url}${path}`, {
            headers: {
              "access-control-request-headers": "authorization, content-type",
              "access-control-request-method": "POST",
              origin: allowedOrigin,
            },
            method: "OPTIONS",
          });
          expect(preflight.status).toBe(204);
          expect(preflight.headers.get("access-control-allow-origin")).toBe(
            allowedOrigin
          );
          expect(preflight.headers.get("vary")).toBe("Origin");
          expect(
            preflight.headers.get("access-control-allow-headers")
          ).toContain("authorization");

          const health = await fetch(`${server.url}/health`, {
            headers: { origin: allowedOrigin },
          });
          expect(health.status).toBe(200);
          expect(health.headers.get("access-control-allow-origin")).toBe(
            allowedOrigin
          );

          const evilOrigin = await fetch(`${server.url}/health`, {
            headers: { origin: "https://evil.example" },
          });
          expect(evilOrigin.status).toBe(403);
          expect(
            evilOrigin.headers.get("access-control-allow-origin")
          ).toBeNull();

          // Browser `window.fetch` throws `Illegal invocation` if called as a method on LionClient.
          function strictFetch(
            this: unknown,
            input: Parameters<typeof fetch>[0],
            init?: Parameters<typeof fetch>[1]
          ) {
            if (this !== undefined && this !== globalThis) {
              throw new TypeError("Illegal invocation");
            }
            return globalThis.fetch(input, init);
          }
          const browserClient = new LionClient({
            authToken: token,
            baseUrl: server.url,
            fetchFn: strictFetch,
          });
          expect((await browserClient.health()).ok).toBe(true);
        } finally {
          await server.close();
        }
      }),
    { arbitrary: { runs: 4 } }
  );
});
