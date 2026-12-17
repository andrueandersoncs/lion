import { describe, expect, it } from "@effect/vitest";
import { snapshotDatabase } from "@lionlang/core";
import {
  MemoryObjectStore,
  type ObjectStore,
  openDistributedStore,
} from "@lionlang/store";
import { Arbitrary, Effect, Schema } from "effect";
import { openRemoteReplica } from "../remote-replica.ts";
import { startLionServer } from "../server.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("Distributed Index Space HTTP server (/v1/dis/*) and RemoteDistributedReplica", () => {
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
          // Replica A transacts schema + initial facts authoritatively via `/v1/dis/commit`.
          const tx1 = await replicaA.transact([
            "begin",
            ["rel", "kv", ["quote", ["str", "int"]]],
            ["rel", "cold", ["quote", ["str", "int"]]],
            ["fact", "kv", ["quote", "a"], v1],
            ["fact", "cold", ["quote", "c1"], 99],
          ]);
          expect(tx1.commit.commitId.length).toBeGreaterThan(10);
          expect(tx1.syncReport.transferredCommits).toBe(1);
          expect(tx1.syncReport.transferredSnapshots).toBe(1);

          // Replica B discovers the commit via `/v1/dis/events` + O(delta) `/v1/dis/walk` and queries locally.
          const events1 = await replicaB.pollEvents();
          expect(events1.length).toBeGreaterThanOrEqual(1);
          const rowsB1 = replicaB.evalLocal(["query", ["kv", "?k", "?v"]]) as {
            readonly "?k": string;
            readonly "?v": number;
          }[];
          expect(rowsB1).toEqual([{ "?k": "a", "?v": v1 }]);

          // Replica A performs a second write; Replica B's second sync transfers ONLY the new delta commit!
          const tx2 = await replicaA.transact([
            "fact",
            "kv",
            ["quote", "b"],
            v2,
          ]);
          expect(tx2.syncReport.transferredCommits).toBe(1);
          const events2 = await replicaB.pollEvents();
          expect(events2.length).toBeGreaterThanOrEqual(1);
          const rowsB2 = (
            replicaB.evalLocal(["query", ["kv", "?k", "?v"]]) as {
              readonly "?k": string;
              readonly "?v": number;
            }[]
          ).sort((x, y) => x["?k"].localeCompare(y["?k"]));
          expect(rowsB2).toEqual([
            { "?k": "a", "?v": v1 },
            { "?k": "b", "?v": v2 },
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
              readonly factsAdded: readonly {
                readonly args: readonly unknown[];
                readonly rel: string;
              }[];
              readonly identical: boolean;
            };
          };
          expect(diffJson.diff.identical).toBe(false);
          expect(diffJson.diff.factsAdded).toEqual([
            expect.objectContaining({ args: ["b", v2], rel: "kv" }),
          ]);

          const auditRes = await fetch(
            `${server.url}/v1/dis/audit?ref=main&deep=true`
          );
          expect(auditRes.status).toBe(200);
          const auditJson = (await auditRes.json()) as {
            readonly report: { readonly ok: boolean };
          };
          expect(auditJson.report.ok).toBe(true);

          const pinRes = await fetch(`${server.url}/v1/dis/gc-roots`, {
            body: JSON.stringify({
              action: "pin",
              commitId: tx1.commit.commitId,
              name: "pin-initial",
              reason: "test-retention",
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(pinRes.status).toBe(200);

          const gcRes = await fetch(`${server.url}/v1/dis/gc-roots`, {
            body: JSON.stringify({ action: "gc", dryRun: true }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(gcRes.status).toBe(200);

          const unpinRes = await fetch(`${server.url}/v1/dis/gc-roots`, {
            body: JSON.stringify({ action: "unpin", name: "pin-initial" }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(unpinRes.status).toBe(200);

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
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "adversarial regression: /v1/dis/* enforces replica read-only, fuelBudget 429, maxBodyBytes 413, branch isolation, epoch fencing, SSE push, and commit atomicity",
    {
      v: intBetween(1, 200),
    },
    ({ v }) =>
      Effect.promise(async () => {
        // 1. replica: true blocks all mutating /v1/dis/* routes with 403 while allowing reads.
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
              program: ["rel", "t", ["quote", ["int"]]],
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

        // 2. fuelBudget (429) and maxBodyBytes (413) are enforced without mutating DB.
        const capServer = await startLionServer({
          fuelBudget: 5,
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

          const fuelExceeded = await fetch(`${capServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "main",
              program: [
                "begin",
                ["rel", "k", ["quote", ["int"]]],
                ["fact", "k", v],
                ["fact", "k", v + 1],
                ["fact", "k", v + 2],
              ],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(fuelExceeded.status).toBe(429);
          expect(capServer.session.database.schemas.has("k")).toBe(false);
        } finally {
          await capServer.close();
        }

        // 3. Branch isolation, stale epoch drop, and live SSE push stream delivery.
        const liveServer = await startLionServer({ port: 0 });
        const replica = openRemoteReplica({ baseUrl: liveServer.url });
        try {
          await fetch(`${liveServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "main",
              program: [
                "begin",
                ["rel", "msg", ["quote", ["str", "int"]]],
                ["fact", "msg", ["quote", "m1"], v],
              ],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          // Fork branch "feat" and commit onto "feat" -> must NOT leak into session.database ("main")!
          const forkRes = await fetch(`${liveServer.url}/v1/dis/branches`, {
            body: JSON.stringify({ branch: "feat", from: "main" }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(forkRes.status).toBe(200);
          const featCommit = await fetch(`${liveServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "feat",
              program: ["fact", "msg", ["quote", "feat_only"], v + 1],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(featCommit.status).toBe(200);
          expect(
            snapshotDatabase(liveServer.session.database).baseFactCount
          ).toBe(1);
          const featDb = await liveServer.dis.loadSnapshot("feat");
          expect(snapshotDatabase(featDb).baseFactCount).toBe(2);

          // Advance replica epoch past the server's epoch (1 -> 2): stale epoch-1 event MUST be dropped!
          replica.epochController.advanceEpoch();
          const delivered = await replica.pollEvents();
          expect(delivered).toEqual([]);

          // Advance server disContext epoch (1 -> 2) and verify live SSE push stream delivers epoch-2 commits automatically!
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
              program: ["fact", "msg", ["quote", "sse_push"], v + 2],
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
          expect(snapshotDatabase(replica.db()).baseFactCount).toBe(2);
          replica.stopStream();
        } finally {
          replica.close();
          await liveServer.close();
        }

        // 4. Commit atomicity: if underlying DIS objectStore fails on commit, main session.database MUST remain untouched!
        const memObj = new MemoryObjectStore();
        let failCommits = false;
        const flakyObj: ObjectStore = {
          delete: (p, o) => memObj.delete(p, o),
          get: (p, o) => memObj.get(p, o),
          list: (p, o) => memObj.list(p, o),
          put: (p, d, o) => memObj.put(p, d, o),
          putIfAbsent: (p, d, o) =>
            failCommits && p.includes("commits/")
              ? Promise.reject(new Error("simulated DIS commit failure"))
              : memObj.putIfAbsent(p, d, o),
          stat: (p, o) => memObj.stat(p, o),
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
              program: ["rel", "k", ["quote", ["str"]]],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          failCommits = true;
          const failRes = await fetch(`${flakyServer.url}/v1/dis/commit`, {
            body: JSON.stringify({
              branch: "main",
              program: ["fact", "k", ["quote", "ghost"]],
            }),
            headers: { "content-type": "application/json" },
            method: "POST",
          });
          expect(failRes.status).toBeGreaterThanOrEqual(400);
          expect(
            snapshotDatabase(flakyServer.session.database).baseFactCount
          ).toBe(0);
        } finally {
          await flakyServer.close();
        }
      }),
    { arbitrary: { runs: 5 } }
  );
});
