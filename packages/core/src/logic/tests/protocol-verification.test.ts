/**
 * Formal verification of Lion's own core engine protocols written in Lion and
 * verified by Lion's proof kernel (`proof/valid?`):
 *
 * 1. Quorum WAL Election Safety (`proof/invariant`) — at most one leader per term
 *    for any cluster size N = 2f + 1.
 * 2. Quorum Election Liveness (`proof/liveness` with WF) & Replicated Log
 *    Stuttering Refinement (`proof/refines`).
 * 3. OCC `commitWithRetry` Revision Monotonicity & No Lost Updates
 *    (`proof/invariant` + `proof/bmc` counterexample detection).
 * 4. `LsmSpine` Z-Set Compaction Weight Conservation (`proof/invariant`) over
 *    unbounded inserts, retractions, and flushes.
 * 5. Z-Set Algebraic Normalization (`proof/simp`) & 3-Node Quorum Majority
 *    Mutual Exclusion (`proof/sat` with kernel-verified RUP UNSAT proof).
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { stdlib } from "@/modules";

const faultCountArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
);
const initWeightArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 25 }))
);
const bmcDepthArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 }))
);
const quorumStepArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 5 }))
);

describe("formal verification of Lion core engine protocols", () => {
  it.effect.prop(
    "Quorum WAL Election Safety: proves at most one leader per term for any N = 2f + 1 (proof/invariant)",
    { f: faultCountArb },
    ({ f }) =>
      Effect.gen(function* () {
        const nodes = 2 * f + 1;
        const majority = f + 1;
        const program = [
          "begin",
          [
            "define",
            "res",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "votesA"], 0],
                    ["=", ["object/get", "s", "votesB"], 0],
                    ["=", ["object/get", "s", "electedA"], 0],
                    ["=", ["object/get", "s", "electedB"], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "votesA"],
                      0,
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "votesB"],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      [
                        "number/add",
                        ["object/get", "s", "votesA"],
                        ["object/get", "s", "votesB"],
                      ],
                      nodes,
                    ],
                    [
                      "or",
                      ["=", ["object/get", "s", "electedA"], 0],
                      [
                        "and",
                        ["=", ["object/get", "s", "electedA"], 1],
                        [
                          "number/greaterThanOrEqualTo",
                          ["object/get", "s", "votesA"],
                          majority,
                        ],
                      ],
                    ],
                    [
                      "or",
                      ["=", ["object/get", "s", "electedB"], 0],
                      [
                        "and",
                        ["=", ["object/get", "s", "electedB"], 1],
                        [
                          "number/greaterThanOrEqualTo",
                          ["object/get", "s", "votesB"],
                          majority,
                        ],
                      ],
                    ],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    // Vote for A (if unused votes remain)
                    [
                      "and",
                      [
                        "number/lessThan",
                        [
                          "number/add",
                          ["object/get", "s", "votesA"],
                          ["object/get", "s", "votesB"],
                        ],
                        nodes,
                      ],
                      [
                        "=",
                        ["object/get", "s2", "votesA"],
                        ["number/add", ["object/get", "s", "votesA"], 1],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "votesB"],
                        ["object/get", "s", "votesB"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "electedA"],
                        ["object/get", "s", "electedA"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "electedB"],
                        ["object/get", "s", "electedB"],
                      ],
                    ],
                    // Vote for B (if unused votes remain)
                    [
                      "and",
                      [
                        "number/lessThan",
                        [
                          "number/add",
                          ["object/get", "s", "votesA"],
                          ["object/get", "s", "votesB"],
                        ],
                        nodes,
                      ],
                      [
                        "=",
                        ["object/get", "s2", "votesA"],
                        ["object/get", "s", "votesA"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "votesB"],
                        ["number/add", ["object/get", "s", "votesB"], 1],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "electedA"],
                        ["object/get", "s", "electedA"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "electedB"],
                        ["object/get", "s", "electedB"],
                      ],
                    ],
                    // Candidate A wins election once it holds a majority
                    [
                      "and",
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s", "votesA"],
                        majority,
                      ],
                      [
                        "=",
                        ["object/get", "s2", "votesA"],
                        ["object/get", "s", "votesA"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "votesB"],
                        ["object/get", "s", "votesB"],
                      ],
                      ["=", ["object/get", "s2", "electedA"], 1],
                      [
                        "=",
                        ["object/get", "s2", "electedB"],
                        ["object/get", "s", "electedB"],
                      ],
                    ],
                    // Candidate B wins election once it holds a majority
                    [
                      "and",
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s", "votesB"],
                        majority,
                      ],
                      [
                        "=",
                        ["object/get", "s2", "votesA"],
                        ["object/get", "s", "votesA"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "votesB"],
                        ["object/get", "s", "votesB"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "electedA"],
                        ["object/get", "s", "electedA"],
                      ],
                      ["=", ["object/get", "s2", "electedB"], 1],
                    ],
                  ],
                ],
                // Safety: A and B can NEVER both be elected in the same term
                property: [
                  "lambda",
                  ["s"],
                  [
                    "number/lessThanOrEqualTo",
                    [
                      "number/add",
                      ["object/get", "s", "electedA"],
                      ["object/get", "s", "electedB"],
                    ],
                    1,
                  ],
                ],
                vars: {
                  electedA: "value/integer?",
                  electedB: "value/integer?",
                  votesA: "value/integer?",
                  votesB: "value/integer?",
                },
              },
            ],
          ],
          {
            proved: ["object/get", "res", "proved"],
            valid: ["proof/valid?", ["object/get", "res", "proof"]],
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly proved: boolean;
          readonly valid: boolean;
        };
        expect(out.proved).toBe(true);
        expect(out.valid).toBe(true);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "Quorum WAL Liveness & Log Refinement: proves election progress under WF and buffered replication refinement",
    { quorum: quorumStepArb },
    ({ quorum }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          // Election progress: idle (0) -> ... -> quorum votes (leader elected)
          [
            "define",
            "elect_step",
            [
              "lambda",
              ["v", "act"],
              [
                "cond",
                [["=", "act", "heartbeat"], "v"],
                [
                  ["number/lessThan", "v", quorum],
                  ["number/add", "v", 1],
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "live",
            [
              "proof/liveness",
              {
                actions: ["array/make", "heartbeat", "grant_vote"],
                init: ["array/make", 0],
                p: 0,
                q: quorum,
                step: "elect_step",
                wf: ["array/make", "grant_vote"],
              },
            ],
          ],
          // Buffered WAL replication refines abstract single-log commit counter
          [
            "define",
            "wal_step",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [
                  [
                    "boolean/and",
                    ["=", "act", "append_local"],
                    ["number/lessThan", ["object/get", "s", "pending"], 2],
                  ],
                  {
                    committed: ["object/get", "s", "committed"],
                    pending: ["number/add", ["object/get", "s", "pending"], 1],
                  },
                ],
                [
                  [
                    "boolean/and",
                    ["=", "act", "quorum_ack"],
                    [
                      "boolean/and",
                      ["number/greaterThan", ["object/get", "s", "pending"], 0],
                      [
                        "number/lessThan",
                        ["object/get", "s", "committed"],
                        quorum,
                      ],
                    ],
                  ],
                  {
                    committed: [
                      "number/add",
                      ["object/get", "s", "committed"],
                      1,
                    ],
                    pending: [
                      "number/subtract",
                      ["object/get", "s", "pending"],
                      1,
                    ],
                  },
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "ref_proof",
            [
              "proof/refines",
              {
                abstract: {
                  init: ["array/make", 0],
                  step: [
                    "lambda",
                    ["a1", "a2"],
                    ["=", "a2", ["number/add", "a1", 1]],
                  ],
                },
                concrete: {
                  actions: ["array/make", "append_local", "quorum_ack"],
                  init: ["array/make", { committed: 0, pending: 0 }],
                  step: "wal_step",
                },
                map: ["lambda", ["s"], ["object/get", "s", "committed"]],
              },
            ],
          ],
          {
            liveHolds: ["object/get", "live", "holds"],
            liveValid: ["proof/valid?", "live"],
            refinesHolds: ["object/get", "ref_proof", "refines"],
            refinesValid: ["proof/valid?", "ref_proof"],
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly liveHolds: boolean;
          readonly liveValid: boolean;
          readonly refinesHolds: boolean;
          readonly refinesValid: boolean;
        };
        expect(out.liveHolds).toBe(true);
        expect(out.liveValid).toBe(true);
        expect(out.refinesHolds).toBe(true);
        expect(out.refinesValid).toBe(true);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "OCC commitWithRetry: proves monotonic revision = committed (proof/invariant) and catches stale-write bug (proof/bmc)",
    { depth: bmcDepthArb },
    ({ depth }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          // Safe OCC: every successful CAS increments rev and committed together; retries leave both unchanged
          [
            "define",
            "occ_safe",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "rev"], 0],
                    ["=", ["object/get", "s", "committed"], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "rev"],
                      0,
                    ],
                    [
                      "=",
                      ["object/get", "s", "committed"],
                      ["object/get", "s", "rev"],
                    ],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    // CAS succeeds
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "rev"],
                        ["number/add", ["object/get", "s", "rev"], 1],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "committed"],
                        ["number/add", ["object/get", "s", "committed"], 1],
                      ],
                    ],
                    // CAS conflict -> retry without mutating state
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "rev"],
                        ["object/get", "s", "rev"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "committed"],
                        ["object/get", "s", "committed"],
                      ],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "committed"],
                      0,
                    ],
                    [
                      "=",
                      ["object/get", "s", "committed"],
                      ["object/get", "s", "rev"],
                    ],
                  ],
                ],
                vars: {
                  committed: "value/integer?",
                  rev: "value/integer?",
                },
              },
            ],
          ],
          // Buggy OCC without CAS check: lost update lets rev stay behind committed
          [
            "define",
            "occ_buggy",
            [
              "proof/bmc",
              {
                bound: depth,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "rev"], 0],
                    ["=", ["object/get", "s", "committed"], 0],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "rev"],
                      ["object/get", "s", "rev"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "committed"],
                      ["number/add", ["object/get", "s", "committed"], 1],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "=",
                    ["object/get", "s", "committed"],
                    ["object/get", "s", "rev"],
                  ],
                ],
                vars: {
                  committed: "value/integer?",
                  rev: "value/integer?",
                },
              },
            ],
          ],
          {
            buggyDepth: ["object/get", "occ_buggy", "depth"],
            buggyProved: ["object/get", "occ_buggy", "proved"],
            safeProved: ["object/get", "occ_safe", "proved"],
            safeValid: ["proof/valid?", ["object/get", "occ_safe", "proof"]],
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly buggyDepth: number;
          readonly buggyProved: boolean;
          readonly safeProved: boolean;
          readonly safeValid: boolean;
        };
        expect(out.safeProved).toBe(true);
        expect(out.safeValid).toBe(true);
        expect(out.buggyProved).toBe(false);
        expect(out.buggyDepth).toBe(1);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "LsmSpine Z-Set Compaction: proves mem + sst = total weight conservation across inserts, retractions, and flushes",
    { initial: initWeightArb },
    ({ initial }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          [
            "define",
            "res",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "mem"], initial],
                    ["=", ["object/get", "s", "sst"], 0],
                    ["=", ["object/get", "s", "total"], initial],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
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
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    // Insert (+1 weight in memtable)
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
                    // Retract (-1 tombstone weight in memtable)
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
                    // Flush / compact memtable into SSTable (mem -> 0, sst -> sst + mem)
                    [
                      "and",
                      ["=", ["object/get", "s2", "mem"], 0],
                      [
                        "=",
                        ["object/get", "s2", "sst"],
                        [
                          "number/add",
                          ["object/get", "s", "sst"],
                          ["object/get", "s", "mem"],
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "total"],
                        ["object/get", "s", "total"],
                      ],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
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
                vars: {
                  mem: "value/integer?",
                  sst: "value/integer?",
                  total: "value/integer?",
                },
              },
            ],
          ],
          {
            proved: ["object/get", "res", "proved"],
            valid: ["proof/valid?", ["object/get", "res", "proof"]],
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly proved: boolean;
          readonly valid: boolean;
        };
        expect(out.proved).toBe(true);
        expect(out.valid).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "Z-Set monoid rewrite (proof/simp) and 3-node Quorum majority exclusion (proof/sat RUP certificate)",
    { w: initWeightArb },
    ({ w }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          [
            "define",
            "simp",
            [
              "proof/simp",
              {
                rules: [
                  "quote",
                  [
                    [["zadd", "?x", 0], "?x"],
                    [["zadd", 0, "?x"], "?x"],
                    [["zadd", "?x", ["zneg", "?x"]], 0],
                    [["zneg", 0], 0],
                  ],
                ],
                target: ["quote", w],
                term: [
                  "quote",
                  ["zadd", ["zadd", w, ["zneg", 0]], ["zadd", 7, ["zneg", 7]]],
                ],
              },
            ],
          ],
          // 3 nodes (1,2,3); each casts at most one vote (not (vAi & vBi));
          // prove UNSAT that both A and B win >=2 of 3 votes!
          [
            "define",
            "sat_quorum",
            [
              "proof/sat",
              [
                "quote",
                [
                  "and",
                  // Each node votes for at most one candidate
                  ["not", ["and", "a1", "b1"]],
                  ["not", ["and", "a2", "b2"]],
                  ["not", ["and", "a3", "b3"]],
                  // Candidate A has >= 2 votes
                  [
                    "or",
                    ["and", "a1", "a2"],
                    ["and", "a1", "a3"],
                    ["and", "a2", "a3"],
                  ],
                  // Candidate B has >= 2 votes
                  [
                    "or",
                    ["and", "b1", "b2"],
                    ["and", "b1", "b3"],
                    ["and", "b2", "b3"],
                  ],
                ],
              ],
            ],
          ],
          {
            quorumProved: ["object/get", "sat_quorum", "proved"],
            quorumSat: ["object/get", "sat_quorum", "satisfiable"],
            quorumValid: [
              "proof/valid?",
              ["object/get", "sat_quorum", "proof"],
            ],
            simpEqual: ["object/get", "simp", "equal"],
            simpValid: ["proof/valid?", ["object/get", "simp", "proof"]],
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly quorumProved: boolean;
          readonly quorumSat: boolean;
          readonly quorumValid: boolean;
          readonly simpEqual: boolean;
          readonly simpValid: boolean;
        };
        expect(out.simpEqual).toBe(true);
        expect(out.simpValid).toBe(true);
        expect(out.quorumSat).toBe(false);
        expect(out.quorumProved).toBe(true);
        expect(out.quorumValid).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );
});
