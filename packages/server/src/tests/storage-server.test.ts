import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { parseWire } from "@lionlang/core/evaluation/wire";
import { openJournal } from "@lionlang/core/logic/journal";
import { sameValue } from "@lionlang/core/logic/terms";
import { safeStdlib } from "@lionlang/core/modules";
import { FsObjectStore, openStoreFromSpec } from "@lionlang/store";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { startLionServer } from "../server.ts";
import { handleMcpRequest } from "../session.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);

describe("FsObjectStore concrete adapter", () => {
  it.effect.prop(
    "FsObjectStore enforces atomic wx CAS, survives restarts, and fences zombie writers",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.promise(async () => {
        const dir = await mkdtemp(join(tmpdir(), "lion-fs-store-"));
        try {
          const fsStore = new FsObjectStore(dir);
          // Atomic CAS: second putIfNotExists fails with ConflictError.
          const payload = new TextEncoder().encode("v1");
          await Effect.runPromise(fsStore.putIfNotExists("cas/slot", payload));
          const dup = await Effect.runPromiseExit(
            fsStore.putIfNotExists("cas/slot", payload)
          );
          expect(Exit.isFailure(dup)).toBe(true);

          // Path traversal is rejected.
          const escapeExit = await Effect.runPromiseExit(
            fsStore.get("../outside")
          );
          expect(Exit.isFailure(escapeExit)).toBe(true);

          // Durable journal round-trip + zombie fencing across FsObjectStore.
          const opened1 = await Effect.runPromise(
            openStoreFromSpec(`file://${dir}`)
          );
          const j1 = await Effect.runPromise(
            openJournal(opened1.journalStore, safeStdlib)
          );
          await Effect.runPromise(
            j1.commit([
              "begin",
              ["relation", "kv", ["k", "v"], { key: ["k"] }],
              ["fact", ["kv", "a", ["number/divide", a, 3]]],
            ])
          );

          // Opening a second writer claims a higher epoch and fences j1.
          const opened2 = await Effect.runPromise(openStoreFromSpec(dir));
          const j2 = await Effect.runPromise(
            openJournal(opened2.journalStore, safeStdlib)
          );
          const zombie = await Effect.runPromiseExit(
            j1.commit(["fact", ["kv", "z", 999]])
          );
          expect(Exit.isFailure(zombie)).toBe(true);

          await Effect.runPromise(
            j2.commit(["fact", ["kv", "b", ["number/divide", b, 3]]])
          );
          await Effect.runPromise(j2.compact());
          await Effect.runPromise(opened2.journalStore.gc());

          const reopened = await Effect.runPromise(
            openStoreFromSpec(dir, { replica: true })
          );
          const reader = await Effect.runPromise(
            openJournal(reopened.journalStore, safeStdlib)
          );
          const rows = await Effect.runPromise(
            reader.read(["query", ["kv", "?k", "?v"], { order: "k" }])
          );
          const liveRows = await Effect.runPromise(
            j2.read(["query", ["kv", "?k", "?v"], { order: "k" }])
          );
          expect(sameValue(rows, liveRows)).toBe(true);
        } finally {
          await rm(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});

describe("Durable writer + SWMR replica + CALM delta sync HTTP/MCP servers", () => {
  it.effect.prop(
    "serves SWMR read replicas, CALM analysis, peer-to-peer monotonic delta sync, compaction, and clones",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.promise(async () => {
        const dirA = await mkdtemp(join(tmpdir(), "lion-srv-a-"));
        const dirB = await mkdtemp(join(tmpdir(), "lion-srv-b-"));
        try {
          const storeA = await Effect.runPromise(openStoreFromSpec(dirA));
          const replicaStoreA = await Effect.runPromise(
            openStoreFromSpec(dirA, { replica: true })
          );
          const storeB = await Effect.runPromise(openStoreFromSpec(dirB));

          const writer = await startLionServer({
            objectStoreJournal: storeA.journalStore,
            port: 0,
            store: storeA.journalStore,
          });
          const replica = await startLionServer({
            objectStoreJournal: replicaStoreA.journalStore,
            port: 0,
            replica: true,
            store: replicaStoreA.journalStore,
          });
          const peer = await startLionServer({
            objectStoreJournal: storeB.journalStore,
            port: 0,
            store: storeB.journalStore,
          });

          try {
            const schemaProg = [
              "begin",
              ["relation", "edge", ["from", "to"]],
              [
                "relation",
                "peak",
                ["k", "v"],
                { key: ["k"], merge: { v: "aggregate/max" } },
              ],
            ];
            await fetch(`${writer.url}/v1/commit`, {
              body: JSON.stringify({ program: schemaProg }),
              method: "POST",
            });
            await fetch(`${peer.url}/v1/commit`, {
              body: JSON.stringify({ program: schemaProg }),
              method: "POST",
            });

            // Commit distinct facts on writer and peer.
            await fetch(`${writer.url}/v1/commit`, {
              body: JSON.stringify({
                program: ["fact", ["edge", "a", "b"], ["peak", "cpu", a]],
              }),
              method: "POST",
            });
            await fetch(`${peer.url}/v1/commit`, {
              body: JSON.stringify({
                program: ["fact", ["edge", "b", "c"], ["peak", "cpu", b]],
              }),
              method: "POST",
            });

            // Replica rejects writes with 403 and syncs incrementally via /v1/sync.
            const forbidden = await fetch(`${replica.url}/v1/commit`, {
              body: JSON.stringify({ program: ["fact", ["edge", "x", "y"]] }),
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

            // CALM report confirms monotonic/lattice schema is coordination-free.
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
              method: "POST",
            });
            expect(merge1.status).toBe(200);
            const merge2 = await fetch(`${peer.url}/v1/delta`, {
              body: JSON.stringify({ delta: deltaFromWriter.delta }),
              method: "POST",
            });
            expect(merge2.status).toBe(200);

            // Both peers converge to identical query answers (max(a, b)) and Merkle root!
            const q = { program: ["query", ["peak", "?k", "?v"]] };
            const wAns = (await Effect.runPromise(
              parseWire(
                await (
                  await fetch(`${writer.url}/v1/eval`, {
                    body: JSON.stringify(q),
                    method: "POST",
                  })
                ).text()
              )
            )) as { readonly value: unknown };
            const pAns = (await Effect.runPromise(
              parseWire(
                await (
                  await fetch(`${peer.url}/v1/eval`, {
                    body: JSON.stringify(q),
                    method: "POST",
                  })
                ).text()
              )
            )) as { readonly value: unknown };
            expect(wAns.value).toEqual([{ k: "cpu", v: Math.max(a, b) }]);
            expect(sameValue(wAns.value, pAns.value)).toBe(true);

            // Compaction + GC + zero-copy clone endpoints succeed.
            const compactRes = await fetch(`${writer.url}/v1/compact`, {
              body: JSON.stringify({ gc: true }),
              method: "POST",
            });
            expect(compactRes.status).toBe(200);
            const cloneRes = await fetch(`${writer.url}/v1/clone`, {
              body: JSON.stringify({ prefix: "staging" }),
              method: "POST",
            });
            expect(cloneRes.status).toBe(200);

            // MCP tool lion_inspect responds cleanly with CALM info.
            const mcpInspect = await Effect.runPromise(
              handleMcpRequest(writer.session, {
                id: 10,
                jsonrpc: "2.0",
                method: "tools/call",
                params: { arguments: {}, name: "lion_inspect" },
              })
            );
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
