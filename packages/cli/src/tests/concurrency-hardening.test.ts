/**
 * Property-based tests for Stage 1A CLI concurrency hardening:
 * - `SqliteObjectStore` durable `modified_at` timestamps across reopen + `busy_timeout`
 * - `TenantHost` `inFlightCount` eviction protection + zero-copy `cloneToPrefix` fork
 * - Tenant-restricted API key enforcement on `/v1/threads` + SSE `Last-Event-ID` watch resume
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { MemoryObjectStore } from "@lionlang/core/logic/object-store";
import { Arbitrary, Effect, Schema } from "effect";
import { ApiKeyRegistry } from "../admission.ts";
import { startLionServer } from "../server.ts";
import { SqliteObjectStore } from "../storage.ts";
import { TenantHost } from "../tenants.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("CLI storage, tenant host, and server concurrency hardening", () => {
  it.effect.prop(
    "SqliteObjectStore persists modified_at across reopen for durable GC grace windows",
    {
      payload: intBetween(1, 10_000),
    },
    ({ payload }) =>
      Effect.gen(function* () {
        const dir = mkdtempSync(join(tmpdir(), "lion-sqlite-stat-"));
        const dbPath = join(dir, "store.sqlite");
        try {
          const store1 = yield* SqliteObjectStore.open(dbPath);
          const bytes = new TextEncoder().encode(`val:${payload}`);
          yield* store1.put("k/item.bin", bytes);
          const stat1 = yield* store1.stat("k/item.bin");
          store1.close();

          expect(stat1).toBeDefined();
          expect(stat1?.size).toBe(bytes.length);

          // Wait briefly and reopen; persisted modified_at must match original timestamp.
          yield* Effect.promise(
            () => new Promise<void>((resolve) => setTimeout(resolve, 15))
          );
          const store2 = yield* SqliteObjectStore.open(dbPath);
          const stat2 = yield* store2.stat("k/item.bin");
          store2.close();

          expect(stat2?.modifiedAtMs).toBe(stat1?.modifiedAtMs);
          expect(stat2?.size).toBe(bytes.length);
        } finally {
          rmSync(dir, { force: true, recursive: true });
        }
      })
  );

  it.effect.prop(
    "TenantHost protects in-flight tenants from hibernate/LRU eviction and clones child threads via cloneToPrefix",
    {
      val: intBetween(1, 500),
    },
    ({ val }) =>
      Effect.gen(function* () {
        const objectStore = new MemoryObjectStore();
        const host = new TenantHost({
          idleTimeoutMs: 5,
          maxActiveTenants: 1,
          objectStore,
        });
        try {
          let blockedIdle: readonly string[] = [];
          let blockedManual = false;
          yield* Effect.promise(() =>
            host.withTenant("busy", async (session) => {
              await Effect.runPromise(
                session.commit([
                  "begin",
                  ["relation", "t", ["x"]],
                  ["fact", ["t", val]],
                ])
              );
              // Both idle sweep and explicit non-forced hibernate must skip busy tenant.
              blockedIdle = await host.hibernateIdle(Date.now() + 60_000);
              const res = await host.hibernate("busy");
              blockedManual = res.hibernated;
              // Waking a second tenant while busy is in-flight must not evict busy.
              await host.getOrWake("other");
              expect(host.isActive("busy")).toBe(true);
            })
          );
          expect(blockedIdle).toEqual([]);
          expect(blockedManual).toBe(false);

          // Once the in-flight request completes, hibernate succeeds cleanly.
          const after = yield* Effect.promise(() => host.hibernate("busy"));
          expect(after.hibernated).toBe(true);

          // Child thread fork uses zero-copy cloneToPrefix and preserves parent facts.
          const rootThread = yield* Effect.promise(() =>
            host.allocateRootThread({ actor: "agent", instance: `inst-${val}` })
          );
          yield* Effect.promise(() =>
            host.withTenant(rootThread.id, async (session) => {
              await Effect.runPromise(
                session.commit([
                  "begin",
                  ["relation", "kv", ["k", "v"], { key: ["k"] }],
                  ["fact", ["kv", "seed", val]],
                ])
              );
            })
          );
          const child = yield* Effect.promise(() =>
            host.allocateChildThread({
              forkState: true,
              name: "child-cow",
              parentThreadId: rootThread.id,
            })
          );
          expect(child.childBaseRevision).toBe(1);
          const childSeen = yield* Effect.promise(() =>
            host.withTenant(child.id, (s) =>
              Effect.runPromise(
                s.evalReadOnly(["find", "?v", ["kv", "seed", "?v"]])
              )
            )
          );
          expect(childSeen.value).toEqual([val]);
        } finally {
          yield* Effect.promise(() => host.close());
        }
      })
  );

  it.effect.prop(
    "server enforces tenant-restricted API keys on /v1/threads and emits SSE id + Last-Event-ID resume metadata",
    {
      val: intBetween(1, 500),
    },
    ({ val }) =>
      Effect.gen(function* () {
        const apiKeys = new ApiKeyRegistry();
        const admin = apiKeys.create({
          id: "admin-key",
          scopes: ["read", "write", "admin"],
        });
        const scoped = apiKeys.create({
          id: "acme-key",
          scopes: ["read", "write"],
          tenants: ["acme"],
        });

        const running = yield* Effect.promise(() =>
          startLionServer({
            apiKeys,
            multiTenant: true,
            objectStore: new MemoryObjectStore(),
            port: 0,
          })
        );
        try {
          // Tenant-restricted key MUST be rejected on cluster-wide /v1/threads and foreign /v1/threads/<other>/lineage.
          const listDenied = yield* Effect.promise(() =>
            fetch(`${running.url}/v1/threads`, {
              headers: { authorization: `Bearer ${scoped.secret}` },
            })
          );
          expect(listDenied.status).toBe(403);

          const foreignDenied = yield* Effect.promise(() =>
            fetch(`${running.url}/v1/threads/other-thread/lineage`, {
              headers: { authorization: `Bearer ${scoped.secret}` },
            })
          );
          expect(foreignDenied.status).toBe(403);

          // Admin key can commit and watch with Last-Event-ID resume.
          const commitRes = yield* Effect.promise(() =>
            fetch(`${running.url}/v1/commit`, {
              body: JSON.stringify({
                program: [
                  "begin",
                  ["relation", "sig", ["v"]],
                  ["fact", ["sig", val]],
                ],
              }),
              headers: {
                authorization: `Bearer ${admin.secret}`,
                "content-type": "application/json",
              },
              method: "POST",
            })
          );
          expect(commitRes.status).toBe(200);

          const ac = new AbortController();
          const watchRes = yield* Effect.promise(() =>
            fetch(`${running.url}/v1/watch`, {
              body: JSON.stringify({ query: ["find", "?v", ["sig", "?v"]] }),
              headers: {
                authorization: `Bearer ${admin.secret}`,
                "content-type": "application/json",
                "last-event-id": "0",
              },
              method: "POST",
              signal: ac.signal,
            })
          );
          expect(watchRes.status).toBe(200);
          const reader = watchRes.body?.getReader();
          const chunk = yield* Effect.promise(async () => {
            const r = await reader?.read();
            ac.abort();
            return new TextDecoder().decode(r?.value ?? new Uint8Array());
          });
          expect(chunk).toContain("id: 1");
          expect(chunk).toContain("event: initial");
          expect(chunk).toContain('"resumedFromRevision":0');
          expect(chunk).toContain('"missedRevisions":1');
        } finally {
          yield* Effect.promise(() => running.close());
        }
      })
  );
});
