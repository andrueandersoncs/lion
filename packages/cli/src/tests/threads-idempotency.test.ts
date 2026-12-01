import { describe, expect, it } from "@effect/vitest";
import { MemoryObjectStore } from "@lionlang/core/logic/object-store";
import { Arbitrary, Effect, Schema } from "effect";
import { LionClient, LionClientError } from "../client.ts";
import { startLionServer } from "../server.ts";

const smallPos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
);

describe("CLI HTTP idempotency receipts, act previews, and hierarchical actor threads", () => {
  it.effect.prop(
    "deduplicates commits via Idempotency-Key header/body, serves receipts, and previews derived acts without mutating state",
    { n: smallPos },
    ({ n }) =>
      Effect.promise(async () => {
        const server = await startLionServer({ port: 0 });
        try {
          const client = new LionClient({ baseUrl: server.url });
          await client.commit([
            "begin",
            ["relation", "reading", ["id", "v"], { key: ["id"] }],
            ["relation", "act_done", ["id", "result"], { key: ["id"] }],
            ["relation", "want_act", ["id", "kind", "payload"]],
            [
              "rule",
              ["want_act", "?id", "alert", "?v"],
              ["reading", "?id", "?v"],
              ["number/greaterThan", "?v", 10],
              ["not", ["act_done", "?id", "?_"]],
            ],
          ]);

          const candidate = ["fact", ["reading", "r1", n]];
          const preview = await client.previewActs(candidate);
          expect(preview.added.length).toBe(n > 10 ? 1 : 0);
          if (n > 10) {
            expect(preview.added[0]).toEqual({
              id: "r1",
              kind: "alert",
              payload: n,
            });
          }

          // Preview did not mutate database state.
          const beforeEval = await client.eval([
            "find",
            "?v",
            ["reading", "r1", "?v"],
          ]);
          expect(beforeEval.value).toEqual([]);

          // Commit via Idempotency-Key HTTP header, then retry via client body key.
          const firstRes = await fetch(`${server.url}/v1/commit`, {
            body: JSON.stringify({
              program: ["begin", candidate, n],
            }),
            headers: {
              "content-type": "application/json",
              "idempotency-key": "k-header-1",
            },
            method: "POST",
          });
          expect(firstRes.status).toBe(200);
          const first = (await firstRes.json()) as {
            readonly changed: boolean;
            readonly revision: number;
            readonly value: unknown;
          };
          expect(first.changed).toBe(true);
          expect(first.value).toBe(n);

          const retry = await client.commit(["begin", candidate, n], {
            expectedRevision: 0,
            idempotencyKey: "k-header-1",
          });
          expect(retry.changed).toBe(false);
          expect(retry.deduplicated).toBe(true);
          expect(retry.revision).toBe(first.revision);
          expect(retry.value).toBe(n);

          // Receipt lookup returns recorded revision & value.
          const receipt = await client.getCommitReceipt("k-header-1");
          expect(receipt.found).toBe(true);
          expect(receipt.revision).toBe(first.revision);
          expect(receipt.value).toBe(n);

          // Mismatched payload under the same key fails with 409 Conflict.
          await expect(
            client.commit(["fact", ["reading", "r1", n + 1]], {
              idempotencyKey: "k-header-1",
            })
          ).rejects.toThrow(LionClientError);
        } finally {
          await server.close();
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "allocates hierarchical root/child actor threads with CoW state fork, tracks Lion supervisor lineage, and merges atomically under parent invariants",
    {
      childDelta: smallPos,
      parentSeed: smallPos,
    },
    ({ childDelta, parentSeed }) =>
      Effect.promise(async () => {
        const objectStore = new MemoryObjectStore();
        const server = await startLionServer({
          multiTenant: true,
          objectStore,
          port: 0,
        });
        try {
          const client = new LionClient({ baseUrl: server.url });

          // Root allocation is idempotent on (actor, instance, name).
          const root1 = await client.allocateThread({
            actor: "planner",
            instance: "rick",
            name: "main",
          });
          const root2 = await client.allocateThread({
            actor: "planner",
            instance: "rick",
            name: "main",
          });
          expect(root2.id).toBe(root1.id);
          expect(root1.parent).toBeNull();

          const rootTenant = client.tenant(root1.id);
          await rootTenant.commit([
            "begin",
            ["relation", "item", ["k", "v"], { key: ["k"] }],
            [
              "invariant",
              ["and", ["item", "?_", "?v"], ["number/lessThan", "?v", 0]],
              { assert: "none" },
            ],
            ["fact", ["item", "seed", parentSeed]],
          ]);

          // Allocate a child thread with CoW state fork.
          const child = await client.allocateThread({
            name: "researcher",
            parentThreadId: root1.id,
          });
          expect(child.parent).toBe(root1.id);

          // Grandchild thread checks multi-level ancestor derivation.
          const grandchild = await client.allocateThread({
            forkState: false,
            parentThreadId: child.id,
          });
          const grandLineage = await client.threadLineage(grandchild.id);
          expect(grandLineage.depth).toBe(2);
          expect(grandLineage.ancestors).toContain(root1.id);
          expect(grandLineage.ancestors).toContain(child.id);

          // Child inherited parent's seed state and isolates new commits before merge.
          const childTenant = client.tenant(child.id);
          const inherited = await childTenant.eval([
            "find",
            "?v",
            ["item", "seed", "?v"],
          ]);
          expect(inherited.value).toEqual([parentSeed]);

          await childTenant.commit(["fact", ["item", "child", childDelta]]);
          const parentBeforeMerge = await rootTenant.eval([
            "find",
            "?v",
            ["item", "child", "?v"],
          ]);
          expect(parentBeforeMerge.value).toEqual([]);

          // Merge child commits atomically back into parent.
          const merged = await client.mergeThread(child.id, {
            idempotencyKey: "merge-1",
          });
          expect(merged.changed).toBe(true);
          expect(merged.mergedEntries).toBe(1);
          expect(merged.parentId).toBe(root1.id);

          const parentAfterMerge = await rootTenant.eval([
            "find",
            "?v",
            ["item", "child", "?v"],
          ]);
          expect(parentAfterMerge.value).toEqual([childDelta]);

          // Idempotent retry of merge reuses the recorded commit.
          const mergedAgain = await client.mergeThread(child.id, {
            idempotencyKey: "merge-1",
          });
          expect(mergedAgain.deduplicated).toBe(true);
          expect(mergedAgain.parentRevision).toBe(merged.parentRevision);

          // Listing filtered by instance returns all 3 threads.
          const listed = await client.listThreads({ instance: "rick" });
          expect(listed.threads.map((t) => t.id).sort()).toEqual(
            [root1.id, child.id, grandchild.id].sort()
          );
        } finally {
          await server.close();
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});
