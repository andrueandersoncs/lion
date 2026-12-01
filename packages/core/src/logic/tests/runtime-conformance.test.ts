/**
 * Live runtime-to-spec conformance verification (`proof/trace` + `proof/calc`).
 *
 * Bridges Lion's abstract formal specifications to Lion's actual TypeScript
 * engine implementations (`LsmSpine`, `JournaledDatabase`, `QuorumNode`) by
 * driving real randomized operations on the live classes, extracting concrete
 * execution traces, and validating every transition with `proof/trace` +
 * `proof/valid?`.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { MemoryJournalStore, openJournal } from "@/logic/journal";
import { MemoryBlockStore } from "@/logic/prolly";
import {
  InMemoryQuorumNetwork,
  MemoryQuorumStateStore,
  QuorumNode,
} from "@/logic/quorum";
import { LsmSpine } from "@/logic/spine";
import { stdlib } from "@/modules";

const smallKey = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
);

const spineOp = Arbitrary.all({
  key: smallKey,
  kind: Arbitrary.schema(Schema.Literals(["add", "remove", "compact"])),
});

const occOp = Arbitrary.schema(Schema.Literals(["commit", "stale"]));

const raftStep = Arbitrary.schema(
  Schema.Literals(["elect0", "elect1", "elect2", "commit", "isolate0", "heal"])
);

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);

const graphNode = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
);

const edgeOp = Arbitrary.all({
  from: graphNode,
  kind: Arbitrary.schema(Schema.Literals(["add", "remove"])),
  to: graphNode,
});

describe("Lion-on-Lion runtime trace conformance (proof/trace + proof/calc)", () => {
  it.effect.prop(
    "LsmSpine live execution trace conforms to Z-set weight conservation spec via proof/trace",
    {
      ops: Arbitrary.array(spineOp, { maxLength: 16, minLength: 3 }),
    },
    ({ ops }) =>
      Effect.gen(function* () {
        const backing = new MemoryBlockStore();
        const spine = new LsmSpine(backing, {
          compactionThreshold: 4,
          maxCachedBlocks: 8,
          memtableLimit: 5,
        });

        const totalWeight = () =>
          Effect.map(spine.scan(), (rows) =>
            rows.reduce((acc, row) => acc + row.weight, 0)
          );

        const trace: {
          readonly action?: string;
          readonly state: {
            readonly mem: number;
            readonly sst: number;
            readonly total: number;
          };
        }[] = [{ state: { mem: 0, sst: 0, total: 0 } }];

        // Track live memtable-vs-flushed weight split directly alongside spine.scan().
        let sstWeight = 0;
        let memWeight = 0;
        let lastRuns = spine.stats().runCount;

        for (const op of ops) {
          const tuple = [`k${op.key}`] as const;
          if (op.kind === "add") {
            yield* spine.add(tuple, 1);
            const runsAfter = spine.stats().runCount;
            if (runsAfter > lastRuns) {
              // Auto-flush moved memtable into a new SST run.
              const liveTotal = yield* totalWeight();
              sstWeight = liveTotal;
              memWeight = 0;
              lastRuns = runsAfter;
              trace.push({
                action: "insertAndFlush",
                state: { mem: memWeight, sst: sstWeight, total: liveTotal },
              });
            } else {
              memWeight += 1;
              const liveTotal = yield* totalWeight();
              trace.push({
                action: "insert",
                state: { mem: memWeight, sst: sstWeight, total: liveTotal },
              });
            }
          } else if (op.kind === "remove") {
            const w = yield* spine.weightOf(tuple);
            if (w > 0) {
              yield* spine.remove(tuple, 1);
              const runsAfter = spine.stats().runCount;
              const liveTotal = yield* totalWeight();
              if (runsAfter > lastRuns) {
                sstWeight = liveTotal;
                memWeight = 0;
                lastRuns = runsAfter;
                trace.push({
                  action: "retractAndFlush",
                  state: { mem: memWeight, sst: sstWeight, total: liveTotal },
                });
              } else {
                memWeight -= 1;
                trace.push({
                  action: "retract",
                  state: { mem: memWeight, sst: sstWeight, total: liveTotal },
                });
              }
            }
          } else {
            yield* spine.compact();
            const liveTotal = yield* totalWeight();
            sstWeight = liveTotal;
            memWeight = 0;
            lastRuns = spine.stats().runCount;
            trace.push({
              action: "compact",
              state: { mem: memWeight, sst: sstWeight, total: liveTotal },
            });
          }
        }

        const db = new LogicDatabase();
        const res = (yield* run(
          [
            "proof/trace",
            {
              actionProperty: [
                "lambda",
                ["s", "s2"],
                [
                  "=",
                  [
                    "number/add",
                    ["object/get", "s2", "mem"],
                    ["object/get", "s2", "sst"],
                  ],
                  ["object/get", "s2", "total"],
                ],
              ],
              actions: {
                compact: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["=", ["object/get", "s2", "mem"], 0],
                    [
                      "=",
                      ["object/get", "s2", "sst"],
                      ["object/get", "s", "total"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "total"],
                      ["object/get", "s", "total"],
                    ],
                  ],
                ],
                insert: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "mem"],
                      ["number/add", ["object/get", "s", "mem"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "sst"],
                      ["object/get", "s", "sst"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "total"],
                      ["number/add", ["object/get", "s", "total"], 1],
                    ],
                  ],
                ],
                insertAndFlush: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["=", ["object/get", "s2", "mem"], 0],
                    [
                      "=",
                      ["object/get", "s2", "sst"],
                      ["number/add", ["object/get", "s", "total"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "total"],
                      ["number/add", ["object/get", "s", "total"], 1],
                    ],
                  ],
                ],
                retract: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "mem"],
                      ["number/subtract", ["object/get", "s", "mem"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "sst"],
                      ["object/get", "s", "sst"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "total"],
                      ["number/subtract", ["object/get", "s", "total"], 1],
                    ],
                  ],
                ],
                retractAndFlush: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["=", ["object/get", "s2", "mem"], 0],
                    [
                      "=",
                      ["object/get", "s2", "sst"],
                      ["number/subtract", ["object/get", "s", "total"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "total"],
                      ["number/subtract", ["object/get", "s", "total"], 1],
                    ],
                  ],
                ],
              },
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "mem"], 0],
                  ["=", ["object/get", "s", "sst"], 0],
                  ["=", ["object/get", "s", "total"], 0],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                [
                  "and",
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", "total"],
                    0,
                  ],
                  [
                    "=",
                    [
                      "number/add",
                      ["object/get", "s", "mem"],
                      ["object/get", "s", "sst"],
                    ],
                    ["object/get", "s", "total"],
                  ],
                ],
              ],
              trace: ["quote", trace],
            },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly proof: unknown;
          readonly proved: boolean;
          readonly valid: boolean;
        };

        expect(res.valid).toBe(true);
        expect(res.proved).toBe(true);
        expect(
          yield* run(["proof/valid?", ["quote", res.proof]], stdlib, {
            database: db,
          })
        ).toBe(true);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "JournaledDatabase live OCC execution trace conforms to monotonic revision spec via proof/trace",
    {
      ops: Arbitrary.array(occOp, { maxLength: 10, minLength: 2 }),
    },
    ({ ops }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, stdlib);
        yield* journal.commit(["relation", "entry", ["id"], { key: ["id"] }]);

        let committed = journal.revision;
        let rejected = 0;
        const trace: {
          readonly action?: string;
          readonly state: {
            readonly committed: number;
            readonly rejected: number;
            readonly revision: number;
          };
        }[] = [{ state: { committed, rejected, revision: journal.revision } }];

        for (const [idx, kind] of ops.entries()) {
          if (kind === "commit") {
            yield* journal.commit(["fact", ["entry", idx + 1]], {
              expectedRevision: journal.revision,
            });
            committed += 1;
            trace.push({
              action: "commit",
              state: { committed, rejected, revision: journal.revision },
            });
          } else {
            const exit = yield* Effect.exit(
              journal.commit(["fact", ["entry", 1000 + idx]], {
                expectedRevision: journal.revision - 1,
              })
            );
            expect(Exit.isFailure(exit)).toBe(true);
            rejected += 1;
            trace.push({
              action: "rejectStale",
              state: { committed, rejected, revision: journal.revision },
            });
          }
        }

        const db = new LogicDatabase();
        const res = (yield* run(
          [
            "proof/trace",
            {
              actionProperty: [
                "lambda",
                ["s", "s2"],
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s2", "revision"],
                  ["object/get", "s", "revision"],
                ],
              ],
              actions: {
                commit: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "revision"],
                      ["number/add", ["object/get", "s", "revision"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "committed"],
                      ["number/add", ["object/get", "s", "committed"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "rejected"],
                      ["object/get", "s", "rejected"],
                    ],
                  ],
                ],
                rejectStale: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "revision"],
                      ["object/get", "s", "revision"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "committed"],
                      ["object/get", "s", "committed"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "rejected"],
                      ["number/add", ["object/get", "s", "rejected"], 1],
                    ],
                  ],
                ],
              },
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "revision"], 1],
                  ["=", ["object/get", "s", "committed"], 1],
                  ["=", ["object/get", "s", "rejected"], 0],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                [
                  "=",
                  ["object/get", "s", "revision"],
                  ["object/get", "s", "committed"],
                ],
              ],
              trace: ["quote", trace],
            },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly proof: unknown;
          readonly proved: boolean;
          readonly valid: boolean;
        };

        expect(res.valid).toBe(true);
        expect(res.proved).toBe(true);
        expect(
          yield* run(["proof/valid?", ["quote", res.proof]], stdlib, {
            database: db,
          })
        ).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "QuorumNode 3-node live cluster trace conforms to Raft Election Safety & Monotonicity via proof/trace",
    {
      steps: Arbitrary.array(raftStep, { maxLength: 8, minLength: 2 }),
    },
    ({ steps }) =>
      Effect.gen(function* () {
        const net = new InMemoryQuorumNetwork();
        const ids = ["n0", "n1", "n2"] as const;
        const nodes: QuorumNode[] = [];
        for (const id of ids) {
          const journal = yield* openJournal(new MemoryJournalStore(), stdlib);
          const node = new QuorumNode({
            journal,
            nodeId: id,
            peers: ids,
            stateStore: new MemoryQuorumStateStore(),
            transport: net.transportFor(id),
          });
          net.register(node);
          nodes.push(node);
        }

        const leadersByTerm = new Map<number, Set<string>>();
        const snapshotCluster = () => {
          let maxTerm = 0;
          let maxCommit = 0;
          for (const node of nodes) {
            const st = node.status();
            if (st.term > maxTerm) {
              maxTerm = st.term;
            }
            if (st.commitIndex > maxCommit) {
              maxCommit = st.commitIndex;
            }
            if (st.role === "leader") {
              let set = leadersByTerm.get(st.term);
              if (set === undefined) {
                set = new Set();
                leadersByTerm.set(st.term, set);
              }
              set.add(st.nodeId);
            }
          }
          let maxLeadersInTerm = 0;
          for (const set of leadersByTerm.values()) {
            if (set.size > maxLeadersInTerm) {
              maxLeadersInTerm = set.size;
            }
          }
          return {
            commitIndex: maxCommit,
            maxLeadersInTerm,
            maxTerm,
          };
        };

        const trace: {
          readonly action?: string;
          readonly state: {
            readonly commitIndex: number;
            readonly maxLeadersInTerm: number;
            readonly maxTerm: number;
          };
        }[] = [{ state: snapshotCluster() }];

        let committedRelation = false;
        let commitSeq = 0;
        for (const step of steps) {
          if (step === "elect0" || step === "elect1" || step === "elect2") {
            const idx = Number(step.slice(-1));
            yield* (nodes[idx] as QuorumNode).startElection();
            trace.push({ action: "elect", state: snapshotCluster() });
          } else if (step === "isolate0") {
            net.isolate("n0");
            trace.push({ action: "network", state: snapshotCluster() });
          } else if (step === "heal") {
            net.heal();
            trace.push({ action: "network", state: snapshotCluster() });
          } else {
            const leader = nodes.find((n) => n.status().role === "leader");
            if (leader !== undefined) {
              const prog = committedRelation
                ? ["fact", ["r", ++commitSeq]]
                : ["relation", "r", ["x"]];
              const exit = yield* Effect.exit(leader.commit(prog));
              if (Exit.isSuccess(exit)) {
                committedRelation = true;
              }
              trace.push({ action: "commit", state: snapshotCluster() });
            }
          }
        }

        const db = new LogicDatabase();
        const res = (yield* run(
          [
            "proof/trace",
            {
              actionProperty: [
                "lambda",
                ["s", "s2"],
                [
                  "and",
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s2", "maxTerm"],
                    ["object/get", "s", "maxTerm"],
                  ],
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s2", "commitIndex"],
                    ["object/get", "s", "commitIndex"],
                  ],
                ],
              ],
              actions: {
                commit: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s2", "maxTerm"],
                      ["object/get", "s", "maxTerm"],
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s2", "commitIndex"],
                      ["object/get", "s", "commitIndex"],
                    ],
                  ],
                ],
                elect: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s2", "maxTerm"],
                      ["object/get", "s", "maxTerm"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "commitIndex"],
                      ["object/get", "s", "commitIndex"],
                    ],
                  ],
                ],
                network: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "maxTerm"],
                      ["object/get", "s", "maxTerm"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "commitIndex"],
                      ["object/get", "s", "commitIndex"],
                    ],
                  ],
                ],
              },
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "maxTerm"], 0],
                  ["=", ["object/get", "s", "commitIndex"], 0],
                  ["=", ["object/get", "s", "maxLeadersInTerm"], 0],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                [
                  "number/lessThanOrEqualTo",
                  ["object/get", "s", "maxLeadersInTerm"],
                  1,
                ],
              ],
              stuttering: true,
              trace: ["quote", trace],
            },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly proof: unknown;
          readonly proved: boolean;
          readonly valid: boolean;
        };

        expect(res.valid).toBe(true);
        expect(res.proved).toBe(true);
        expect(
          yield* run(["proof/valid?", ["quote", res.proof]], stdlib, {
            database: db,
          })
        ).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "weights.ts incremental cyclic-reachability maintenance conforms to monotonic/exact derivation spec via proof/trace",
    {
      ops: Arbitrary.array(edgeOp, { maxLength: 14, minLength: 3 }),
    },
    ({ ops }) =>
      Effect.gen(function* () {
        const schemaAndRules = [
          "begin",
          ["relation", "edge", ["from", "to"]],
          ["relation", "reach", ["from", "to"]],
          ["rule", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
          [
            "rule",
            ["reach", "?x", "?z"],
            ["edge", "?x", "?y"],
            ["reach", "?y", "?z"],
          ],
        ];
        const liveDb = new LogicDatabase();
        yield* run(schemaAndRules, stdlib, { database: liveDb });
        // Prime the model so subsequent fact/retract calls go through weights.ts incremental maintenance.
        yield* run(
          [
            "aggregate/count",
            ["find", ["array/make", "?x", "?y"], ["reach", "?x", "?y"]],
          ],
          stdlib,
          {
            database: liveDb,
          }
        );

        const activeEdges = new Set<string>();
        const parseEdge = (key: string): readonly [number, number] => {
          const [a, b] = key.split(":");
          return [Number(a), Number(b)];
        };
        const freshReachCount = () =>
          Effect.gen(function* () {
            const freshDb = new LogicDatabase();
            const facts = [...activeEdges].map((k) => {
              const [a, b] = parseEdge(k);
              return ["edge", a, b];
            });
            yield* run(
              [
                ...schemaAndRules,
                ...(facts.length > 0 ? [["fact", ...facts]] : []),
              ],
              stdlib,
              { database: freshDb }
            );
            return (yield* run(
              [
                "aggregate/count",
                ["find", ["array/make", "?x", "?y"], ["reach", "?x", "?y"]],
              ],
              stdlib,
              { database: freshDb }
            )) as number;
          });

        const trace: {
          readonly action?: string;
          readonly state: {
            readonly edges: number;
            readonly freshReach: number;
            readonly liveReach: number;
          };
        }[] = [{ state: { edges: 0, freshReach: 0, liveReach: 0 } }];

        for (const op of ops) {
          const key = `${op.from}:${op.to}`;
          if (op.kind === "add" && !activeEdges.has(key)) {
            activeEdges.add(key);
            yield* run(["fact", ["edge", op.from, op.to]], stdlib, {
              database: liveDb,
            });
            const liveReach = (yield* run(
              [
                "aggregate/count",
                ["find", ["array/make", "?x", "?y"], ["reach", "?x", "?y"]],
              ],
              stdlib,
              { database: liveDb }
            )) as number;
            const freshReach = yield* freshReachCount();
            trace.push({
              action: "addEdge",
              state: { edges: activeEdges.size, freshReach, liveReach },
            });
          } else if (op.kind === "remove" && activeEdges.has(key)) {
            activeEdges.delete(key);
            yield* run(["retract", ["edge", op.from, op.to]], stdlib, {
              database: liveDb,
            });
            const liveReach = (yield* run(
              [
                "aggregate/count",
                ["find", ["array/make", "?x", "?y"], ["reach", "?x", "?y"]],
              ],
              stdlib,
              { database: liveDb }
            )) as number;
            const freshReach = yield* freshReachCount();
            trace.push({
              action: "removeEdge",
              state: { edges: activeEdges.size, freshReach, liveReach },
            });
          }
        }

        const verifyDb = new LogicDatabase();
        const res = (yield* run(
          [
            "proof/trace",
            {
              actions: {
                addEdge: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "edges"],
                      ["number/add", ["object/get", "s", "edges"], 1],
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s2", "liveReach"],
                      ["object/get", "s", "liveReach"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "liveReach"],
                      ["object/get", "s2", "freshReach"],
                    ],
                  ],
                ],
                removeEdge: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "edges"],
                      ["number/subtract", ["object/get", "s", "edges"], 1],
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s2", "liveReach"],
                      ["object/get", "s", "liveReach"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "liveReach"],
                      ["object/get", "s2", "freshReach"],
                    ],
                  ],
                ],
              },
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "edges"], 0],
                  ["=", ["object/get", "s", "liveReach"], 0],
                  ["=", ["object/get", "s", "freshReach"], 0],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                [
                  "and",
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", "edges"],
                    0,
                  ],
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", "liveReach"],
                    0,
                  ],
                  [
                    "=",
                    ["object/get", "s", "liveReach"],
                    ["object/get", "s", "freshReach"],
                  ],
                ],
              ],
              stuttering: true,
              trace: ["quote", trace],
            },
          ],
          stdlib,
          { database: verifyDb }
        )) as {
          readonly proof: unknown;
          readonly proved: boolean;
          readonly valid: boolean;
        };

        expect(res.valid).toBe(true);
        expect(res.proved).toBe(true);
        expect(
          yield* run(["proof/valid?", ["quote", res.proof]], stdlib, {
            database: verifyDb,
          })
        ).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "proof/calc certifies Z-set compaction transfer conservation (m + d) + (s - d) = m + s",
    { bias: smallInt },
    ({ bias }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const res = (yield* run(
          [
            "proof/calc",
            [
              "quote",
              {
                start: ["+", ["+", "m", "d"], ["+", ["-", "s", "d"], bias]],
                steps: [
                  {
                    op: "=",
                    to: ["+", ["+", "m", "s"], ["+", ["-", "d", "d"], bias]],
                  },
                  {
                    op: "=",
                    to: ["+", ["+", "m", "s"], bias],
                  },
                ],
                vars: { d: "integer", m: "integer", s: "integer" },
              },
            ],
          ],
          stdlib,
          { database: db }
        )) as { readonly proof: unknown; readonly proved: boolean };

        expect(res.proved).toBe(true);
        expect(
          yield* run(["proof/valid?", ["quote", res.proof]], stdlib, {
            database: db,
          })
        ).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );
});
