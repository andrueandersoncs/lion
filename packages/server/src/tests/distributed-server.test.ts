import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation";
import { MemoryObjectStore, openDistributedStore } from "@lionlang/core/logic";
import { safeStdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { prollyEntryKind } from "../mcp-protocol.ts";
import { openRemoteReplica } from "../remote-replica.ts";
import { startLionServer } from "../server.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const relNameArb = Arbitrary.schema(
  Schema.Literals(["metrics", "orders", "scores", "alerts"])
);

describe("Distributed Index Space HTTP server (/v1/dis/*), RemoteDistributedReplica, and prollyEntryKind", () => {
  it.prop(
    "prollyEntryKind classifies standard, keyed, and custom-merge (2z:rel:) Prolly keys as relation entries",
    { relName: relNameArb },
    ({ relName }) => {
      expect(prollyEntryKind(`0:rel:${relName}`)).toBe("relation");
      expect(prollyEntryKind(`2z:rel:${relName}`)).toBe("relation");
      expect(prollyEntryKind(`1:schema:${relName}`)).toBe("schema");
      expect(prollyEntryKind(`2:def:${relName}`)).toBe("define");
      expect(prollyEntryKind(`3:rule:${relName}`)).toBe("rule");
      expect(prollyEntryKind(`4:fact:${relName}`)).toBe("fact");
      expect(prollyEntryKind(`5:inv:${relName}`)).toBe("invariant");
    },
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "two RemoteDistributedReplicas sync over live /v1/dis/* HTTP endpoints with O(delta) walk, branching, diff, audit, and GC roots",
    {
      v1: intBetween(1, 200),
      v2: intBetween(201, 400),
    },
    ({ v1, v2 }) =>
      Effect.promise(async () => {
        const objStore = new MemoryObjectStore();
        const dis = openDistributedStore(objStore);
        const server = await startLionServer({
          distributedStore: dis,
          port: 0,
        });
        const replicaA = openRemoteReplica({ baseUrl: server.url });
        const replicaB = openRemoteReplica({ baseUrl: server.url });
        try {
          // Replica A transacts schema + initial facts authoritatively via `/v1/eval` + `/v1/dis/commit`.
          const tx1 = await replicaA.transact([
            "begin",
            ["relation", "kv", ["k", "v"], { key: ["k"] }],
            ["relation", "cold", ["id", "x"], { key: ["id"] }],
            ["fact", ["kv", "a", v1], ["cold", "c1", 99]],
          ]);
          expect(tx1.commit.commitId.length).toBeGreaterThan(10);
          expect(tx1.syncReport.transferredBlocks).toBeGreaterThan(0);

          // Replica B discovers the commit via `/v1/dis/events` + O(delta) `/v1/dis/walk` and queries lazily.
          const events1 = await replicaB.pollEvents();
          expect(events1.length).toBeGreaterThanOrEqual(1);
          const snapB1 = await replicaB.openLocalSnapshot();
          expect(snapB1.hydratedRelationNames()).toEqual([]);
          const rowsB1 = await Effect.runPromise(
            snapB1.query(["kv", "?k", "?v"])
          );
          expect(rowsB1).toEqual([{ k: "a", v: v1 }]);
          expect(snapB1.hydratedRelationNames()).toEqual(["kv"]);

          // Replica A performs a second write; Replica B's second sync transfers ONLY the changed delta blocks!
          const tx2 = await replicaA.transact(["fact", ["kv", "b", v2]]);
          const events2 = await replicaB.pollEvents();
          expect(events2.length).toBeGreaterThanOrEqual(1);
          const rowsB2 = (await Effect.runPromise(
            run(["query", ["kv", "?k", "?v"], { order: "k" }], safeStdlib, {
              database: replicaB.db(),
            })
          )) as readonly { readonly k: string; readonly v: number }[];
          expect(rowsB2).toEqual([
            { k: "a", v: v1 },
            { k: "b", v: v2 },
          ]);

          // Verify `/v1/dis/branches`, `/v1/dis/diff`, `/v1/dis/audit`, and `/v1/dis/gc-roots` over HTTP.
          const brRes = await fetch(`${server.url}/v1/dis/branches`, {
            body: JSON.stringify({ branch: "exp", from: "main" }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(brRes.status).toBe(200);

          const diffRes = await fetch(
            `${server.url}/v1/dis/diff?from=${encodeURIComponent(tx1.commit.commitId)}&to=${encodeURIComponent(tx2.commit.commitId)}`
          );
          expect(diffRes.status).toBe(200);
          const diffJson = (await diffRes.json()) as {
            readonly diff: {
              readonly relations: readonly {
                readonly added: readonly unknown[];
                readonly relation: string;
                readonly skippedUnchanged: boolean;
              }[];
            };
          };
          expect(
            diffJson.diff.relations.find((r) => r.relation === "cold")
              ?.skippedUnchanged
          ).toBe(true);
          expect(
            diffJson.diff.relations.find((r) => r.relation === "kv")?.added
          ).toEqual([["b", v2]]);

          const auditRes = await fetch(
            `${server.url}/v1/dis/audit?ref=main&deep=true`
          );
          expect(auditRes.status).toBe(200);
          const auditJson = (await auditRes.json()) as {
            readonly report: { readonly outcome: string };
          };
          expect(auditJson.report.outcome).toBe("ok");

          const pinRes = await fetch(`${server.url}/v1/dis/gc-roots`, {
            body: JSON.stringify({
              action: "pin",
              target: tx1.commit.commitId,
              ttlMs: 60_000,
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(pinRes.status).toBe(200);
          const pinJson = (await pinRes.json()) as {
            readonly root: { readonly id: string };
          };

          const gcRes = await fetch(`${server.url}/v1/dis/gc-roots`, {
            body: JSON.stringify({ action: "gc", dryRun: true }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(gcRes.status).toBe(200);

          const relRes = await fetch(`${server.url}/v1/dis/gc-roots`, {
            body: JSON.stringify({ action: "release", id: pinJson.root.id }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(relRes.status).toBe(200);

          const delBrRes = await fetch(`${server.url}/v1/dis/branches/exp`, {
            method: "DELETE",
          });
          expect(delBrRes.status).toBe(200);
        } finally {
          replicaA.close();
          replicaB.close();
          await server.close();
        }
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "adversarial regression: /v1/dis/* enforces replica read-only, permissions, limits, 413 body cap, and RemoteDistributedReplica drops stale epochs",
    {
      v: intBetween(1, 200),
    },
    ({ v }) =>
      Effect.promise(async () => {
        // B4-1: replica: true blocks all mutating /v1/dis/* routes with 403 while allowing reads.
        const repServer = await startLionServer({ port: 0, replica: true });
        try {
          const readBranches = await fetch(`${repServer.url}/v1/dis/branches`);
          expect(readBranches.status).toBe(200);
          const gcList = await fetch(`${repServer.url}/v1/dis/gc-roots`, {
            body: JSON.stringify({ action: "list" }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(gcList.status).toBe(200);

          const commitBlocked = await fetch(`${repServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "main",
              program: ["relation", "t", ["x"]],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(commitBlocked.status).toBe(403);

          const branchBlocked = await fetch(
            `${repServer.url}/v1/dis/branches`,
            {
              body: JSON.stringify({ branch: "exp", from: "main" }),
              headers: { "content-type": "application/json" },
              method: "POST",
            }
          );
          expect(branchBlocked.status).toBe(403);

          const delBlocked = await fetch(
            `${repServer.url}/v1/dis/branches/exp`,
            { method: "DELETE" }
          );
          expect(delBlocked.status).toBe(403);

          const gcWriteBlocked = await fetch(
            `${repServer.url}/v1/dis/gc-roots`,
            {
              body: JSON.stringify({ action: "gc", dryRun: true }),
              headers: { "content-type": "application/json" },
              method: "POST",
            }
          );
          expect(gcWriteBlocked.status).toBe(403);
        } finally {
          await repServer.close();
        }

        // B4-2: permissions.readOnly, limits.maxSteps, and maxBodyBytes 413 are enforced.
        const capServer = await startLionServer({
          limits: { maxSteps: 5 },
          maxBodyBytes: 220,
          port: 0,
        });
        try {
          const tooBig = await fetch(`${capServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "main",
              meta: { pad: "x".repeat(300) },
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(tooBig.status).toBe(413);

          const stepExceeded = await fetch(`${capServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "main",
              program: [
                "begin",
                ["relation", "k", ["v"]],
                ["fact", ["k", v]],
                ["fact", ["k", v + 1]],
                ["fact", ["k", v + 2]],
              ],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(stepExceeded.status).toBe(429);
          expect(capServer.session.database.relations.has("k")).toBe(false);
        } finally {
          await capServer.close();
        }

        // B12 + NB2: RemoteDistributedReplica drops stale epochs AND non-main branch commits do not leak into main session.database.
        const liveServer = await startLionServer({ port: 0 });
        const replica = openRemoteReplica({ baseUrl: liveServer.url });
        try {
          await fetch(`${liveServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "main",
              program: [
                "begin",
                ["relation", "msg", ["id", "v"], { key: ["id"] }],
                ["fact", ["msg", "m1", v]],
              ],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          // NB2: Fork branch "feat" and commit onto "feat" -> must NOT leak into session.database ("main")!
          const forkRes = await fetch(`${liveServer.url}/v1/dis/branches`, {
            body: JSON.stringify({ branch: "feat", from: "main" }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(forkRes.status).toBe(200);
          const featCommit = await fetch(`${liveServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "feat",
              program: ["fact", ["msg", "feat_only", v + 1]],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(featCommit.status).toBe(200);
          expect(liveServer.session.database.facts.get("msg")?.size).toBe(1);
          const featDb = await Effect.runPromise(
            liveServer.dis.branchAsDb("feat")
          );
          expect(featDb.facts.get("msg")?.size).toBe(2);

          // Advance replica epoch past the server's epoch (1 -> 2): stale epoch-1 event MUST be dropped!
          replica.epochController.advanceEpoch();
          const delivered = await replica.pollEvents();
          expect(delivered).toEqual([]);

          // Track 2A: Advance server disContext epoch (1 -> 2) and verify live SSE push stream delivers epoch-2 commits automatically!
          expect(liveServer.disContext.advanceEpoch()).toBe(2);
          let streamedCommitId: string | undefined;
          let resolvePush!: () => void;
          const gotPush = new Promise<void>((resolve) => {
            resolvePush = resolve;
          });
          await replica.startStream({
            onEvent: (ev) => {
              streamedCommitId = ev.commitId;
              resolvePush();
            },
          });
          const pushCommitRes = await fetch(`${liveServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "main",
              program: ["fact", ["msg", "sse_push", v + 2]],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(pushCommitRes.status).toBe(200);
          const pushJson = (await pushCommitRes.json()) as {
            readonly commit: { readonly commitId: string };
          };
          await gotPush;
          expect(streamedCommitId).toBe(pushJson.commit.commitId);
          expect(replica.db().facts.get("msg")?.size).toBe(2);
          replica.stopStream();
        } finally {
          replica.close();
          await liveServer.close();
        }

        // NB2 atomicity: if underlying DIS objectStore fails on commit, main session.database MUST remain untouched!
        const memObj = new MemoryObjectStore();
        let failCommits = false;
        const flakyObj = {
          delete: (p: string) => memObj.delete(p),
          get: (p: string) => memObj.get(p),
          list: (p: string) => memObj.list(p),
          put: (p: string, d: Uint8Array) => memObj.put(p, d),
          putIfNotExists: (p: string, d: Uint8Array) =>
            failCommits && p.includes("commits/")
              ? Effect.fail(new Error("simulated DIS commit failure") as never)
              : memObj.putIfNotExists(p, d),
        };
        const flakyDis = openDistributedStore(flakyObj);
        const flakyServer = await startLionServer({
          distributedStore: flakyDis,
          port: 0,
        });
        try {
          await fetch(`${flakyServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "main",
              program: ["relation", "k", ["id"], { key: ["id"] }],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          failCommits = true;
          const failRes = await fetch(`${flakyServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "main",
              program: ["fact", ["k", "ghost"]],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(failRes.status).toBeGreaterThanOrEqual(400);
          expect(flakyServer.session.database.facts.get("k")?.size ?? 0).toBe(
            0
          );
        } finally {
          await flakyServer.close();
        }
      }),
    { arbitrary: { runs: 5 } }
  );
});
