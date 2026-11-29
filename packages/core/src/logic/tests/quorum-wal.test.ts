import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { MemoryJournalStore, openJournal } from "@/logic/journal";
import { InMemoryQuorumNetwork, QuorumNode } from "@/logic/quorum";
import { stdlib } from "@/modules";

const smallStepArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: 1 }))
);
const leaderPickArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 2, minimum: 0 }))
);

const makeCluster = (
  nodeIds: readonly string[],
  env: Record<string, unknown>
) =>
  Effect.gen(function* () {
    const network = new InMemoryQuorumNetwork();
    const nodes: QuorumNode[] = [];
    for (const nodeId of nodeIds) {
      const journal = yield* openJournal(new MemoryJournalStore(), env);
      const node = new QuorumNode({
        journal,
        nodeId,
        peers: nodeIds,
        transport: network.transportFor(nodeId),
      });
      network.register(node);
      nodes.push(node);
    }
    return { network, nodes };
  });

const assertClusterConverged = (nodes: readonly QuorumNode[]) =>
  Effect.gen(function* () {
    const roots = yield* Effect.all(
      nodes.map((node) => node.journal.merkleRoot())
    );
    const first = roots[0];
    for (const root of roots) {
      expect(root.hash).toBe(first?.hash);
      expect(root.count).toBe(first?.count);
    }
    for (const node of nodes) {
      expect(node.commitIndex).toBe(nodes[0]?.commitIndex);
      expect(node.lastApplied).toBe(nodes[0]?.lastApplied);
    }
  });

const mustNode = (node: QuorumNode | undefined): QuorumNode => {
  if (node === undefined) {
    throw new Error("Expected QuorumNode");
  }
  return node;
};

describe("Quorum WAL consensus", () => {
  const env = stdlib;

  it.effect.prop(
    "enforces election safety, majority commits, minority rejection, and Merkle convergence after partition heal",
    {
      a: smallStepArb,
      b: smallStepArb,
      c: smallStepArb,
      initialLeaderIdx: leaderPickArb,
    },
    ({ a, b, c, initialLeaderIdx }) =>
      Effect.gen(function* () {
        const ids = ["n1", "n2", "n3"] as const;
        const { network, nodes } = yield* makeCluster(ids, env);
        const leadersByTerm = new Map<number, string>();
        const recordLeader = (node: QuorumNode) => {
          if (node.role === "leader") {
            const existing = leadersByTerm.get(node.term);
            if (existing !== undefined) {
              expect(existing).toBe(node.nodeId);
            }
            leadersByTerm.set(node.term, node.nodeId);
          }
        };

        const leader0 = mustNode(nodes[initialLeaderIdx]);
        expect(yield* leader0.startElection()).toBe(true);
        recordLeader(leader0);

        // Initialize a coordinated database with a TLA+ `was` monotonic-epoch invariant.
        const init = yield* leader0.commit([
          "begin",
          ["relation", "epoch", ["id", "val"], { key: ["id"] }],
          ["relation", "ledger", ["id", "amount"], { key: ["id"] }],
          [
            "invariant",
            [
              "and",
              ["was", ["epoch", "cur", "?old"]],
              ["epoch", "cur", "?cur"],
              ["number/lessThan", "?cur", "?old"],
            ],
            { assert: "none" },
          ],
          ["fact", ["epoch", "cur", a], ["ledger", "init", a]],
        ]);
        expect(init.changed).toBe(true);
        expect(init.commitIndex).toBe(1);
        yield* assertClusterConverged(nodes);

        // Isolate the original leader into a minority partition; the remaining two form a majority.
        const others = nodes.filter((n) => n.nodeId !== leader0.nodeId);
        network.isolate(leader0.nodeId);

        // Minority leader MUST refuse coordinated writes without mutating its committed DB.
        const revBeforeStale = leader0.journal.revision;
        const staleWrite = yield* Effect.exit(
          leader0.commit(["fact", ["ledger", "stale", 999]])
        );
        expect(Exit.isFailure(staleWrite)).toBe(true);
        expect(leader0.journal.revision).toBe(revBeforeStale);

        // Majority partition elects a new leader in a strictly higher term and commits safely.
        const leader1 = mustNode(others[0]);
        expect(yield* leader1.startElection()).toBe(true);
        recordLeader(leader1);
        expect(leader1.term).toBeGreaterThan(leader0.term);

        const nextEpoch = a + b;
        const majorityCommit = yield* leader1.commit([
          "fact",
          ["epoch", "cur", nextEpoch],
          ["ledger", "majority", b],
        ]);
        expect(majorityCommit.changed).toBe(true);
        expect(majorityCommit.commitIndex).toBe(2);

        // Read-only query through commit() does not append a WAL entry.
        const readOnly = yield* leader1.commit([
          "find",
          "?x",
          ["epoch", "cur", "?x"],
        ]);
        expect(readOnly.changed).toBe(false);
        expect(readOnly.value).toEqual([nextEpoch]);
        expect(leader1.lastLogIndex()).toBe(2);

        // Heal the network: stale leader steps down on AppendEntries and catches up to identical Merkle root.
        network.heal();
        yield* leader1.replicateAll();
        expect(leader0.role).toBe("follower");
        expect(leader0.term).toBe(leader1.term);
        expect(leader0.leaderId).toBe(leader1.nodeId);
        yield* assertClusterConverged(nodes);

        // Commit one more transaction on the healed cluster and verify every node agrees.
        const finalEpoch = nextEpoch + c;
        yield* leader1.commit([
          "fact",
          ["epoch", "cur", finalEpoch],
          ["ledger", "healed", c],
        ]);
        yield* assertClusterConverged(nodes);

        for (const node of nodes) {
          const val = yield* node.journal.read([
            "find",
            "?x",
            ["epoch", "cur", "?x"],
          ]);
          expect(val).toEqual([finalEpoch]);
          const stale = yield* node.journal.read([
            "find",
            "?amt",
            ["ledger", "stale", "?amt"],
          ]);
          expect(stale).toEqual([]);
        }
      })
  );

  it.effect.prop(
    "rejects invariant violations without polluting the replicated WAL",
    { base: smallStepArb, drop: smallStepArb },
    ({ base, drop }) =>
      Effect.gen(function* () {
        const ids = ["n1", "n2", "n3"] as const;
        const { nodes } = yield* makeCluster(ids, env);
        const leader = mustNode(nodes[0]);
        expect(yield* leader.startElection()).toBe(true);

        const startEpoch = base + drop;
        yield* leader.commit([
          "begin",
          ["relation", "epoch", ["id", "val"], { key: ["id"] }],
          [
            "invariant",
            [
              "and",
              ["was", ["epoch", "cur", "?old"]],
              ["epoch", "cur", "?cur"],
              ["number/lessThan", "?cur", "?old"],
            ],
            { assert: "none" },
          ],
          ["fact", ["epoch", "cur", startEpoch]],
        ]);

        const logLenBefore = leader.lastLogIndex();
        const regression = yield* Effect.exit(
          leader.commit(["fact", ["epoch", "cur", startEpoch - drop]])
        );
        expect(Exit.isFailure(regression)).toBe(true);
        expect(leader.lastLogIndex()).toBe(logLenBefore);
        yield* assertClusterConverged(nodes);

        // A non-leader follower rejects client commits cleanly.
        const followerCommit = yield* Effect.exit(
          mustNode(nodes[1]).commit(["fact", ["epoch", "cur", startEpoch + 1]])
        );
        expect(Exit.isFailure(followerCommit)).toBe(true);
      })
  );

  it.effect.prop(
    "truncates conflicting uncommitted log suffixes on 5-node failover and converges",
    { v1: smallStepArb, v2: smallStepArb },
    ({ v1, v2 }) =>
      Effect.gen(function* () {
        const ids = ["n1", "n2", "n3", "n4", "n5"] as const;
        const { network, nodes } = yield* makeCluster(ids, env);
        const [n1, n2, n3] = nodes as [
          QuorumNode,
          QuorumNode,
          QuorumNode,
          QuorumNode,
          QuorumNode,
        ];

        // Elect n1 on full 5-node cluster and commit index 1.
        expect(yield* n1.startElection()).toBe(true);
        yield* n1.commit([
          "begin",
          ["relation", "kv", ["k", "v"], { key: ["k"] }],
          ["fact", ["kv", "init", v1]],
        ]);
        yield* assertClusterConverged(nodes);

        // Partition into minority [n1, n2] and majority [n3, n4, n5].
        network.partition([
          ["n1", "n2"],
          ["n3", "n4", "n5"],
        ]);

        // Directly deliver an uncommitted term-1 entry to n2 (simulating mid-flight crash).
        const staleAppend = yield* n2.handleAppendEntries({
          entries: [
            {
              index: 2,
              program: ["fact", ["kv", "ghost", v1 + 100]],
              term: n1.term,
            },
          ],
          leaderCommit: 1,
          leaderId: "n1",
          prevLogIndex: 1,
          prevLogTerm: n1.term,
          term: n1.term,
        });
        expect(staleAppend.success).toBe(true);
        expect(n2.lastLogIndex()).toBe(2);
        expect(n2.commitIndex).toBe(1);

        // Majority [n3, n4, n5] elects n3 in term 2 and commits a different entry at index 2.
        expect(yield* n3.startElection()).toBe(true);
        expect(n3.term).toBeGreaterThan(n1.term);
        yield* n3.commit(["fact", ["kv", "winner", v2]]);
        expect(n3.commitIndex).toBe(2);

        // Heal network: n3 overwrites n2's conflicting uncommitted term-1 entry at index 2.
        network.heal();
        yield* n3.replicateAll();
        yield* assertClusterConverged(nodes);

        for (const node of nodes) {
          expect(node.entryAt(2)?.term).toBe(n3.term);
          const ghost = yield* node.journal.read([
            "find",
            "?x",
            ["kv", "ghost", "?x"],
          ]);
          const winner = yield* node.journal.read([
            "find",
            "?x",
            ["kv", "winner", "?x"],
          ]);
          expect(ghost).toEqual([]);
          expect(winner).toEqual([v2]);
        }
      })
  );
});
