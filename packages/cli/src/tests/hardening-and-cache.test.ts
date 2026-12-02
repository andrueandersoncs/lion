/**
 * Property-based tests for Kosha-inspired CLI hardening:
 * - `FairSemaphore` deficit-round-robin fairness & longest-queue tail shedding
 * - `ApiKeyRegistry` SHA-256 hashing, independent scopes, rotation, non-escalating delegation
 * - `ApiError` / `toErrorBody` machine-readable HTTP error contract
 * - `DiskCachedObjectStore` SIEVE + warm-set prewarming
 * - `startLionServer` fail-closed non-loopback bind, `maxBodyBytes` (413), scoped auth, and strong replica reads
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  MemoryObjectStore,
  ObjectStoreJournalStore,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { Arbitrary, Effect, Schema } from "effect";
import {
  ApiError,
  ApiKeyRegistry,
  ERROR_CODES,
  FairSemaphore,
  toErrorBody,
} from "../admission.ts";
import { startLionServer } from "../server.ts";
import { DiskCachedObjectStore } from "../storage.ts";

const ERROR_CODE_LIST = Object.keys(
  ERROR_CODES
) as readonly (keyof typeof ERROR_CODES)[];

describe("CLI hardening, fair admission, scoped keys, and disk cache", () => {
  it.prop(
    "toErrorBody emits retry_after_ms iff retryable and forces outcome=unknown to retryable=false",
    {
      code: Arbitrary.schema(Schema.Literals(ERROR_CODE_LIST)),
      unknownOutcome: Arbitrary.schema(Schema.Boolean),
    },
    ({ code, unknownOutcome }) => {
      const { body, retryAfterSeconds, status } = toErrorBody({
        code,
        details: unknownOutcome ? { outcome: "unknown" } : {},
        message: "test",
        requestId: "req-1",
      });
      expect(status).toBe(ERROR_CODES[code].status);
      expect(body.request_id).toBe("req-1");
      if (unknownOutcome) {
        expect(body.retryable).toBe(false);
        expect(body.retry_after_ms).toBeUndefined();
        expect(retryAfterSeconds).toBeUndefined();
      } else if (body.retryable) {
        expect(body.retry_after_ms).toBeGreaterThan(0);
        expect(retryAfterSeconds).toBeGreaterThan(0);
      } else {
        expect(body.retry_after_ms).toBeUndefined();
        expect(retryAfterSeconds).toBeUndefined();
      }
    },
    { arbitrary: { runs: 30 } }
  );

  it("FairSemaphore sheds from the longest tenant queue so quiet tenants are not starved", async () => {
    const sem = new FairSemaphore({
      maxConcurrent: 1,
      maxQueueDepth: 3,
      maxTenantQueueDepth: 3,
      queueTimeoutMs: 5000,
    });
    const releaseActive = await sem.acquire("busy");
    // Fill queue with 3 waiters from "busy".
    const busyWaiters = [
      sem.acquire("busy"),
      sem.acquire("busy"),
      sem.acquire("busy"),
    ];
    // Quiet tenant arrives when total queue is full -> newest waiter of "busy" is shed!
    const quietPromise = sem.acquire("quiet");
    await expect(busyWaiters[2]).rejects.toBeInstanceOf(ApiError);
    releaseActive();
    // Release remaining waiters cleanly.
    const r0 = await busyWaiters[0];
    r0?.();
    const rQuiet = await quietPromise;
    rQuiet();
    const r1 = await busyWaiters[1];
    r1?.();
    expect(sem.stats().shed).toBeGreaterThanOrEqual(1);
  });

  it("ApiKeyRegistry enforces independent scopes, tenant bounds, rotation overlap, and non-escalating delegation", () => {
    const registry = new ApiKeyRegistry();
    const now = 1_000_000;
    const parent = registry.create({
      expiresAtMs: now + 60_000,
      nowMs: now,
      scopes: ["read", "write"],
      tenants: ["acme", "beta"],
    });

    // Independent scopes: write does NOT imply admin.
    expect(registry.authenticate(parent.secret, "read", "acme", now).ok).toBe(
      true
    );
    expect(registry.authenticate(parent.secret, "write", "acme", now).ok).toBe(
      true
    );
    const adminCheck = registry.authenticate(
      parent.secret,
      "admin",
      "acme",
      now
    );
    expect(adminCheck.ok).toBe(false);
    if (!adminCheck.ok) {
      expect(adminCheck.code).toBe("forbidden");
    }
    // Wrong tenant is forbidden.
    expect(registry.authenticate(parent.secret, "read", "other", now).ok).toBe(
      false
    );

    // Non-escalating delegation: cannot delegate admin, wildcard tenants, or longer expiry.
    expect(() =>
      registry.create({
        expiresAtMs: now + 30_000,
        parent: parent.record,
        scopes: ["admin"],
        tenants: ["acme"],
      })
    ).toThrow(ApiError);
    expect(() =>
      registry.create({
        expiresAtMs: now + 30_000,
        parent: parent.record,
        scopes: ["read"],
      })
    ).toThrow(ApiError);
    expect(() =>
      registry.create({
        expiresAtMs: now + 120_000,
        parent: parent.record,
        scopes: ["read"],
        tenants: ["acme"],
      })
    ).toThrow(ApiError);

    // Narrowed delegation succeeds.
    const child = registry.create({
      expiresAtMs: now + 30_000,
      parent: parent.record,
      scopes: ["read"],
      tenants: ["acme"],
    });
    expect(registry.authenticate(child.secret, "read", "acme", now).ok).toBe(
      true
    );
    expect(registry.authenticate(child.secret, "write", "acme", now).ok).toBe(
      false
    );

    // Overlap rotation: both old & new work during overlap, old expires after overlap.
    const rotated = registry.rotate(child.id, {
      nowMs: now + 1000,
      overlapMs: 5000,
    });
    expect(
      registry.authenticate(child.secret, "read", "acme", now + 2000).ok
    ).toBe(true);
    expect(
      registry.authenticate(rotated.secret, "read", "acme", now + 2000).ok
    ).toBe(true);
    expect(
      registry.authenticate(child.secret, "read", "acme", now + 7000).ok
    ).toBe(false);
    expect(
      registry.authenticate(rotated.secret, "read", "acme", now + 7000).ok
    ).toBe(true);
  });

  it.effect(
    "DiskCachedObjectStore caches immutable blocks, bypasses manifest.json, and prewarms from decayed _warmset.json",
    () =>
      Effect.gen(function* () {
        const dir = yield* Effect.promise(() =>
          mkdtemp(join(tmpdir(), "lion-disk-cache-"))
        );
        try {
          const backing = new MemoryObjectStore();
          const payloadA = new TextEncoder().encode("alpha-block-payload");
          const payloadB = new TextEncoder().encode("beta-block-payload");
          const manifest = new TextEncoder().encode('{"version":1}');
          yield* backing.put("db/blocks/a.json", payloadA);
          yield* backing.put("db/blocks/b.json", payloadB);
          yield* backing.put("db/manifest.json", manifest);

          const cache1 = new DiskCachedObjectStore({
            backing,
            cacheDir: dir,
            maxBytes: 4096,
          });
          // First read misses, second hits local disk cache.
          expect(yield* cache1.get("db/blocks/a.json")).toEqual(payloadA);
          expect(yield* cache1.get("db/blocks/a.json")).toEqual(payloadA);
          expect(cache1.stats().misses).toBe(1);
          expect(cache1.stats().hits).toBe(1);

          // Mutable manifest.json is never cached.
          expect(yield* cache1.get("db/manifest.json")).toEqual(manifest);
          expect(cache1.stats().entries).toBe(1);

          // Persist warm set and prewarm a fresh restart instance within budget.
          const saved = yield* cache1.saveWarmSet();
          expect(saved).toBe(1);
          const cache2 = new DiskCachedObjectStore({
            backing,
            cacheDir: dir,
            maxBytes: 4096,
          });
          const warmed = yield* cache2.prewarm(4096);
          expect(warmed.keysLoaded).toBe(1);
          expect(yield* cache2.get("db/blocks/a.json")).toEqual(payloadA);
          expect(cache2.stats().hits).toBe(1);
          expect(cache2.stats().misses).toBe(0);
        } finally {
          yield* Effect.promise(() =>
            rm(dir, { force: true, recursive: true })
          );
        }
      })
  );

  it("enforces fail-closed non-loopback auth, 413 maxBodyBytes, X-Request-Id, scoped keys, and strong replica consistency over HTTP", async () => {
    // Fail-closed on non-loopback without auth.
    await expect(startLionServer({ host: "0.0.0.0", port: 0 })).rejects.toThrow(
      "Refusing to bind unauthenticated"
    );

    const backing = new MemoryObjectStore();
    const writerStore = await Effect.runPromise(
      openObjectStoreJournal(backing, "http-test")
    );
    const replicaStore = new ObjectStoreJournalStore(backing, "http-test");

    const keys = new ApiKeyRegistry();
    const readKey = keys.create({ scopes: ["read"] });
    const writeKey = keys.create({ scopes: ["read", "write"] });

    const writer = await startLionServer({
      apiKeys: keys,
      maxBodyBytes: 256,
      objectStoreJournal: writerStore,
      port: 0,
      store: writerStore,
    });
    const replica = await startLionServer({
      objectStoreJournal: replicaStore,
      port: 0,
      replica: true,
      store: replicaStore,
    });

    try {
      // Unauthenticated request -> 401 with unified error contract + X-Request-Id.
      const unauth = await fetch(`${writer.url}/v1/inspect`, {
        headers: { "x-request-id": "trace-401" },
      });
      expect(unauth.status).toBe(401);
      expect(unauth.headers.get("x-request-id")).toBe("trace-401");
      const unauthBody = (await unauth.json()) as {
        readonly code: string;
        readonly request_id: string;
        readonly retryable: boolean;
      };
      expect(unauthBody.code).toBe("unauthorized");
      expect(unauthBody.request_id).toBe("trace-401");
      expect(unauthBody.retryable).toBe(false);

      // Read-only key cannot commit -> 403 forbidden.
      const forbidden = await fetch(`${writer.url}/v1/commit`, {
        body: JSON.stringify({ program: ["relation", "k", ["v"]] }),
        headers: {
          authorization: `Bearer ${readKey.secret}`,
          "content-type": "application/json",
        },
        method: "POST",
      });
      expect(forbidden.status).toBe(403);
      expect(((await forbidden.json()) as { code: string }).code).toBe(
        "forbidden"
      );

      // Oversized body -> 413 payload_too_large.
      const tooBig = await fetch(`${writer.url}/v1/commit`, {
        body: JSON.stringify({ program: "x".repeat(512) }),
        headers: {
          authorization: `Bearer ${writeKey.secret}`,
          "content-type": "application/json",
        },
        method: "POST",
      });
      expect(tooBig.status).toBe(413);
      const tooBigBody = (await tooBig.json()) as {
        readonly code: string;
        readonly retryable: boolean;
      };
      expect(tooBigBody.code).toBe("payload_too_large");
      expect(tooBigBody.retryable).toBe(false);

      // Commit with write key, then read on replica with strong consistency.
      const commitRes = await fetch(`${writer.url}/v1/commit`, {
        body: JSON.stringify({
          program: [
            "begin",
            ["relation", "item", ["id"], { key: ["id"] }],
            ["fact", ["item", "fresh-1"]],
          ],
        }),
        headers: {
          authorization: `Bearer ${writeKey.secret}`,
          "content-type": "application/json",
        },
        method: "POST",
      });
      expect(commitRes.status).toBe(200);

      const strongEval = await fetch(`${replica.url}/v1/eval`, {
        body: JSON.stringify({
          consistency: "strong",
          program: ["find", "?id", ["item", "?id"]],
        }),
        headers: { "content-type": "application/json" },
        method: "POST",
      });
      expect(strongEval.status).toBe(200);
      const strongBody = (await strongEval.json()) as {
        readonly consistency: string;
        readonly consistencyFallback: boolean;
        readonly value: readonly string[];
      };
      expect(strongBody.consistency).toBe("strong");
      expect(strongBody.consistencyFallback).toBe(false);
      expect(strongBody.value).toEqual(["fresh-1"]);
    } finally {
      await writer.close();
      await replica.close();
    }
  });
});
