import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { MemoryJournalStore, openJournal } from "@/logic/journal";
import {
  MemoryObjectStore,
  ObjectStoreJournalStore,
} from "@/logic/object-store";
import {
  InMemoryQuorumNetwork,
  MemoryQuorumStateStore,
  ObjectStoreQuorumStateStore,
  QuorumNode,
} from "@/logic/quorum";
import { safeStdlib } from "@/modules";

const SmallCount = Schema.Int.check(
  Schema.isBetween({ maximum: 5, minimum: 1 })
);
const SnapCount = Schema.Int.check(
  Schema.isBetween({ maximum: 5, minimum: 2 })
);

describe("Crash-durable Quorum WAL and Prolly InstallSnapshot", () => {
  it.effect.prop(
    "preserves term, votedFor, committed WAL, and election safety across simulated crash-restart via ObjectStoreQuorumStateStore",
    { count: SmallCount },
    ({ count }) =>
      Effect.gen(function* () {
        const net = new InMemoryQuorumNetwork();
        const peers = ["n1", "n2", "n3"] as const;
        const backing = new Map<
          string,
          {
            readonly journalStore: ObjectStoreJournalStore;
            readonly objectStore: MemoryObjectStore;
            readonly stateStore: ObjectStoreQuorumStateStore;
          }
        >();

        const openNode = (id: string) =>
          Effect.gen(function* () {
            let entry = backing.get(id);
            if (entry === undefined) {
              const objectStore = new MemoryObjectStore();
              const journalStore = new ObjectStoreJournalStore(
                objectStore,
                `node-${id}`
              );
              const stateStore = new ObjectStoreQuorumStateStore(
                objectStore,
                id,
                `node-${id}/quorum`
              );
              entry = { journalStore, objectStore, stateStore };
              backing.set(id, entry);
            }
            const journal = yield* openJournal(entry.journalStore, safeStdlib);
            const node = yield* QuorumNode.open({
              journal,
              nodeId: id,
              peers,
              stateStore: entry.stateStore,
              transport: net.transportFor(id),
            });
            net.register(node);
            return node;
          });

        const n1 = yield* openNode("n1");
        const n2 = yield* openNode("n2");
        const n3 = yield* openNode("n3");

        expect(yield* n1.startElection()).toBe(true);
        yield* n1.commit(["relation", "item", ["id", "val"], { key: "id" }]);
        for (let i = 1; i <= count; i += 1) {
          yield* n1.commit(["fact", ["item", `k${i}`, i * 10]]);
        }

        const leaderRoot = yield* n1.journal.merkleRoot();
        const savedTerm = n2.term;
        const savedVote = n2.status().votedFor;
        expect(savedVote).toBe("n1");

        // Crash n2 completely and reopen from durable ObjectStore + QuorumStateStore.
        const n2Recovered = yield* openNode("n2");
        expect(n2Recovered.term).toBe(savedTerm);
        expect(n2Recovered.status().votedFor).toBe("n1");
        expect(n2Recovered.commitIndex).toBe(n1.commitIndex);

        // Election safety: recovered node MUST refuse to double-vote for n3 in the same term.
        const secondVote = yield* n2Recovered.handleRequestVoteDurable({
          candidateId: "n3",
          lastLogIndex: n3.lastLogIndex() + 10,
          lastLogTerm: savedTerm,
          term: savedTerm,
        });
        expect(secondVote.voteGranted).toBe(false);

        const recoveredRoot = yield* n2Recovered.journal.merkleRoot();
        expect(recoveredRoot.hash).toBe(leaderRoot.hash);

        const rows = (yield* n2Recovered.journal.read([
          "find",
          ["array/make", "?k", "?v"],
          ["item", "?k", "?v"],
        ])) as unknown[];
        expect(rows.length).toBe(count);
      })
  );

  it.effect.prop(
    "compacts committed WAL into a Prolly snapshot and catches up partitioned followers via InstallSnapshot + AppendEntries",
    { afterSnap: SmallCount, beforeSnap: SnapCount },
    ({ afterSnap, beforeSnap }) =>
      Effect.gen(function* () {
        const net = new InMemoryQuorumNetwork();
        const peers = ["n1", "n2", "n3"] as const;
        const stores = new Map<
          string,
          {
            readonly journalStore: MemoryJournalStore;
            readonly stateStore: MemoryQuorumStateStore;
          }
        >();

        const openNode = (id: string) =>
          Effect.gen(function* () {
            let entry = stores.get(id);
            if (entry === undefined) {
              entry = {
                journalStore: new MemoryJournalStore(),
                stateStore: new MemoryQuorumStateStore(),
              };
              stores.set(id, entry);
            }
            const journal = yield* openJournal(entry.journalStore, safeStdlib);
            const node = yield* QuorumNode.open({
              journal,
              nodeId: id,
              peers,
              stateStore: entry.stateStore,
              transport: net.transportFor(id),
            });
            net.register(node);
            return node;
          });

        const n1 = yield* openNode("n1");
        const n2 = yield* openNode("n2");
        const n3 = yield* openNode("n3");

        expect(yield* n1.startElection()).toBe(true);

        // Partition n3 away BEFORE any commits so it falls behind the compacted prefix.
        net.isolate("n3");

        yield* n1.commit(["relation", "kv", ["k", "v"], { key: "k" }]);
        for (let i = 1; i <= beforeSnap; i += 1) {
          yield* n1.commit(["fact", ["kv", `pre_${i}`, i]]);
        }

        const compactRes = yield* n1.compactLog();
        expect(compactRes.snapshotIndex).toBe(beforeSnap + 1);
        expect(compactRes.trimmedEntries).toBe(beforeSnap + 1);
        expect(compactRes.blockCount).toBeGreaterThan(0);
        expect(n1.entries().length).toBe(0);

        // Commit additional entries AFTER snapshot compaction.
        for (let i = 1; i <= afterSnap; i += 1) {
          yield* n1.commit(["fact", ["kv", `post_${i}`, i * 100]]);
        }
        expect(n1.entries().length).toBe(afterSnap);
        expect(n3.lastLogIndex()).toBe(0);

        // Heal partition and replicate: n3 must catch up via InstallSnapshot + AppendEntries!
        net.heal();
        const acks = yield* n1.replicateAll();
        expect(acks).toBe(3);

        const root1 = yield* n1.journal.merkleRoot();
        const root2 = yield* n2.journal.merkleRoot();
        const root3 = yield* n3.journal.merkleRoot();
        expect(root2.hash).toBe(root1.hash);
        expect(root3.hash).toBe(root1.hash);
        expect(n3.snapshotIndex).toBe(beforeSnap + 1);
        expect(n3.commitIndex).toBe(beforeSnap + 1 + afterSnap);

        // Crash and restart n3 AFTER InstallSnapshot: must recover full state cleanly!
        const n3Restarted = yield* openNode("n3");
        const root3After = yield* n3Restarted.journal.merkleRoot();
        expect(root3After.hash).toBe(root1.hash);
        expect(n3Restarted.snapshotIndex).toBe(beforeSnap + 1);
        expect(n3Restarted.commitIndex).toBe(n1.commitIndex);
      })
  );
});
