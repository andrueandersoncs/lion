import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { decodeWire, valCmp, valEq } from "@lionlang/core";
import {
  ConflictError,
  FsObjectStore,
  openStoreFromSpec,
  StoreError,
} from "@lionlang/store";
import { Arbitrary, Effect, Schema } from "effect";
import { startLionServer } from "../server.ts";
import { handleMcpRequest } from "../session-mcp.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 50, minimum: -50 }))
);

describe("FsObjectStore concrete adapter", () => {
  it.effect.prop(
    "FsObjectStore enforces atomic putIfAbsent CAS, rejects path traversal, and survives restarts via DistributedStore",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.promise(async () => {
        const dir = await mkdtemp(join(tmpdir(), "lion-fs-store-"));
        try {
          const fsStore = new FsObjectStore(dir);
          // Atomic CAS: second putIfAbsent fails with ConflictError.
          const payload = new TextEncoder().encode("v1");
          await fsStore.putIfAbsent("cas/slot", payload);
          await expect(
            fsStore.putIfAbsent("cas/slot", payload)
          ).rejects.toBeInstanceOf(ConflictError);

          // Path traversal is rejected with StoreError.
          await expect(fsStore.get("../outside")).rejects.toBeInstanceOf(
            StoreError
          );

          // Durable DistributedStore round-trip + audit + GC across FsObjectStore.
          const opened1 = await openStoreFromSpec(`file://${dir}`);
          const c1 = await opened1.distributed.commit("main", [
            "begin",
            ["rel", "kv", ["quote", ["str", "rat"]]],
            ["fact", "kv", ["quote", "a"], ["/", a, 3]],
          ]);

          const opened2 = await openStoreFromSpec(dir);
          // Stale expectedParent fails with ConflictError.
          await expect(
            opened2.distributed.commit(
              "main",
              ["fact", "kv", ["quote", "z"], 999],
              { expectedParent: null }
            )
          ).rejects.toBeInstanceOf(ConflictError);

          const c2 = await opened2.distributed.commit(
            "main",
            [
              "begin",
              ["rel", "kv", ["quote", ["str", "rat"]]],
              ["fact", "kv", ["quote", "a"], ["/", a, 3]],
              ["fact", "kv", ["quote", "b"], ["/", b, 3]],
            ],
            { expectedParent: c1.commitId }
          );
          const audit = await opened2.distributed.audit(c2.commitId, {
            deep: true,
          });
          expect(audit.ok).toBe(true);
          await opened2.distributed.gc();

          // Reopen replica store and verify loaded snapshot matches exactly.
          const reopened = await openStoreFromSpec(dir, { replica: true });
          const reloaded = await reopened.distributed.loadSnapshot("main");
          const live = await opened2.distributed.loadSnapshot("main");
          expect(reloaded.baseFacts.size).toBe(live.baseFacts.size);
          const diff = await reopened.distributed.diff(
            c1.commitId,
            c2.commitId
          );
          expect(diff.factsAdded).toHaveLength(1);
        } finally {
          await rm(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});

describe("Durable writer + SWMR replica + CALM delta sync HTTP/MCP servers", () => {
  it.effect.prop(
    "serves SWMR read replicas, CALM analysis, peer-to-peer monotonic delta sync, GC, and MCP inspect",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.promise(async () => {
        const dirA = await mkdtemp(join(tmpdir(), "lion-srv-a-"));
        const dirB = await mkdtemp(join(tmpdir(), "lion-srv-b-"));
        try {
          const storeA = await openStoreFromSpec(dirA);
          const replicaStoreA = await openStoreFromSpec(dirA, {
            replica: true,
          });
          const storeB = await openStoreFromSpec(dirB);

          const writer = await startLionServer({
            distributedStore: storeA.distributed,
            port: 0,
          });
          const replica = await startLionServer({
            distributedStore: replicaStoreA.distributed,
            port: 0,
            replica: true,
          });
          const peer = await startLionServer({
            distributedStore: storeB.distributed,
            port: 0,
          });

          try {
            const schemaProg = [
              "begin",
              ["rel", "edge", ["quote", ["str", "str"]]],
              ["rel", "sample", ["quote", ["str", "int"]]],
            ];
            await fetch(`${writer.url}/v1/commit`, {
              body: JSON.stringify({ program: schemaProg }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            await fetch(`${peer.url}/v1/commit`, {
              body: JSON.stringify({ program: schemaProg }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });

            // Commit distinct facts on writer and peer.
            await fetch(`${writer.url}/v1/commit`, {
              body: JSON.stringify({
                program: [
                  "begin",
                  ["fact", "edge", ["quote", "a"], ["quote", "b"]],
                  ["fact", "sample", ["quote", "cpu"], a],
                ],
              }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            await fetch(`${peer.url}/v1/commit`, {
              body: JSON.stringify({
                program: [
                  "begin",
                  ["fact", "edge", ["quote", "b"], ["quote", "c"]],
                  ["fact", "sample", ["quote", "cpu"], b],
                ],
              }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });

            // Replica rejects writes with 403 and syncs incrementally via /v1/sync.
            const forbidden = await fetch(`${replica.url}/v1/commit`, {
              body: JSON.stringify({
                program: ["fact", "edge", ["quote", "x"], ["quote", "y"]],
              }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            expect(forbidden.status).toBe(403);

            const syncRes = await fetch(`${replica.url}/v1/sync`, {
              method: "POST",
            });
            expect(syncRes.status).toBe(200);
            const replicaMerkle = (await (
              await fetch(`${replica.url}/v1/merkle`)
            ).json()) as { readonly hash: string };
            const writerMerkle = (await (
              await fetch(`${writer.url}/v1/merkle`)
            ).json()) as { readonly hash: string };
            expect(replicaMerkle.hash).toBe(writerMerkle.hash);

            // CALM report confirms positive-only schema is coordination-free.
            const calmRes = (await (
              await fetch(`${writer.url}/v1/calm`)
            ).json()) as { readonly coordinationFree: boolean };
            expect(calmRes.coordinationFree).toBe(true);

            // Bidirectional CALM delta exchange between writer and peer.
            const deltaFromWriter = (await (
              await fetch(`${writer.url}/v1/delta`)
            ).json()) as { readonly delta: unknown };
            const deltaFromPeer = (await (
              await fetch(`${peer.url}/v1/delta`)
            ).json()) as { readonly delta: unknown };

            const merge1 = await fetch(`${writer.url}/v1/delta`, {
              body: JSON.stringify({ delta: deltaFromPeer.delta }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            expect(merge1.status).toBe(200);
            const merge2 = await fetch(`${peer.url}/v1/delta`, {
              body: JSON.stringify({ delta: deltaFromWriter.delta }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            expect(merge2.status).toBe(200);

            // Both peers converge to identical query answers and identical Prolly Merkle root!
            const q = { program: ["query", ["sample", "?k", "?v"]] };
            const wAns = (await (
              await fetch(`${writer.url}/v1/eval`, {
                body: JSON.stringify(q),
                headers: { "content-type": "application/json" },
                method: "POST",
              })
            ).json()) as { readonly value: unknown };
            const pAns = (await (
              await fetch(`${peer.url}/v1/eval`, {
                body: JSON.stringify(q),
                headers: { "content-type": "application/json" },
                method: "POST",
              })
            ).json()) as { readonly value: unknown };
            const sortRows = (raw: unknown) => {
              const decoded = decodeWire(raw);
              return decoded.tag === "arr"
                ? { ...decoded, items: [...decoded.items].sort(valCmp) }
                : decoded;
            };
            expect(valEq(sortRows(wAns.value), sortRows(pAns.value))).toBe(
              true
            );
            const wMerkleAfter = (await (
              await fetch(`${writer.url}/v1/merkle`)
            ).json()) as { readonly hash: string };
            const pMerkleAfter = (await (
              await fetch(`${peer.url}/v1/merkle`)
            ).json()) as { readonly hash: string };
            expect(wMerkleAfter.hash).toBe(pMerkleAfter.hash);

            // GC endpoint succeeds.
            const gcRes = await fetch(`${writer.url}/v1/gc`, {
              body: JSON.stringify({ dryRun: false }),
              headers: { "content-type": "application/json" },
              method: "POST",
            });
            expect(gcRes.status).toBe(200);

            // MCP tool lion_inspect responds cleanly with CALM info.
            const mcpInspect = await handleMcpRequest(writer.session, {
              id: 10,
              jsonrpc: "2.0",
              method: "tools/call",
              params: { arguments: {}, name: "lion_inspect" },
            });
            expect(
              (mcpInspect?.result as { readonly isError: boolean }).isError
            ).toBe(false);
          } finally {
            await Promise.all([writer.close(), replica.close(), peer.close()]);
          }
        } finally {
          await Promise.all([
            rm(dirA, { force: true, recursive: true }),
            rm(dirB, { force: true, recursive: true }),
          ]);
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
