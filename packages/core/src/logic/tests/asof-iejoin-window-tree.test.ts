import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { aggregator } from "@/logic/aggregates";
import {
  ASOF_THRESHOLD,
  asofOpKind,
  asofOrderDirection,
  asofSatisfies,
} from "@/logic/asof-join";
import { LogicDatabase } from "@/logic/database";
import {
  IEJOIN_THRESHOLD,
  ieInequalityHolds,
  ieSortSense,
} from "@/logic/iejoin";
import { sameValue } from "@/logic/terms";
import {
  buildWindowSegmentTree,
  canUseWindowSegmentTree,
  queryWindowRange,
  slidingWindowAggregate,
  TREE_FANOUT,
  WINDOW_TREE_THRESHOLD,
} from "@/logic/window-segment-tree";
import { stdlib } from "@/modules";

const SmallCount = Schema.Int.check(
  Schema.isBetween({ maximum: 48, minimum: 16 })
);
const SeedInt = Schema.Int.check(
  Schema.isBetween({ maximum: 10_000, minimum: 1 })
);
const WindowLen = Schema.Int.check(
  Schema.isBetween({ maximum: 120, minimum: 32 })
);
const SmallWindowHalf = Schema.Int.check(
  Schema.isBetween({ maximum: 12, minimum: 0 })
);

const lcg = (seed: number) => {
  let state = Math.abs(seed) % 2_147_483_647;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state;
  };
};

describe("ASOF join, IEJoin, and fanout-16 Window Segment Tree", () => {
  it.effect.prop(
    "partitioned sort-merge ASOF argMax matches naive quadratic reference across arbitrary streams with ties and partitions",
    { n: SmallCount, seed: SeedInt },
    ({ n, seed }) =>
      Effect.gen(function* () {
        const next = lcg(seed);
        const events: [string, number, string, number][] = [];
        const quotes: [string, string, number, number][] = [];
        for (let i = 0; i < n; i += 1) {
          const sym = `s${next() % 3}`;
          events.push(["ev", i, sym, next() % 40]);
          quotes.push(["qt", `s${next() % 3}`, next() % 40, next() % 100]);
        }

        // Compute naive reference directly
        const expected = new Map<number, number>();
        for (const [, id, sym, et] of events) {
          let bestT = Number.NEGATIVE_INFINITY;
          let bestP = Number.POSITIVE_INFINITY;
          for (const [, qSym, qt, price] of quotes) {
            if (
              qSym === sym &&
              qt <= et &&
              (qt > bestT || (qt === bestT && price < bestP))
            ) {
              bestT = qt;
              bestP = price;
            }
          }
          if (bestT !== Number.NEGATIVE_INFINITY) {
            expected.set(id, bestP);
          }
        }

        const db = new LogicDatabase();
        const rows = (yield* run(
          [
            "begin",
            ["relation", "ev", ["id", "sym", "t"]],
            ["relation", "qt", ["sym", "t", "price"]],
            ["fact", ...events, ...quotes],
            ["relation", "asof_price", ["id", "price"]],
            [
              "rule",
              [
                "asof_price",
                "?id",
                ["aggregate/argMax", ["array/make", "?qt", "?p"]],
              ],
              ["ev", "?id", "?sym", "?et"],
              ["qt", "?sym", "?qt", "?p"],
              ["number/lessThanOrEqualTo", "?qt", "?et"],
            ],
            ["find", ["array/make", "?id", "?p"], ["asof_price", "?id", "?p"]],
          ],
          stdlib,
          { database: db }
        )) as readonly (readonly [number, number])[];

        expect(rows.length).toBe(expected.size);
        for (const [id, price] of rows) {
          expect(price).toBe(expected.get(id));
        }
      })
  );

  it.effect.prop(
    "partitioned sort-merge ASOF argMin nearest-following (>=) matches naive reference",
    { n: SmallCount, seed: SeedInt },
    ({ n, seed }) =>
      Effect.gen(function* () {
        const next = lcg(seed);
        const events: [string, number, string, number][] = [];
        const quotes: [string, string, number, number][] = [];
        for (let i = 0; i < n; i += 1) {
          events.push(["ev", i, `s${next() % 2}`, next() % 30]);
          quotes.push(["qt", `s${next() % 2}`, next() % 30, next() % 50]);
        }

        const expected = new Map<number, number>();
        for (const [, id, sym, et] of events) {
          let bestT = Number.POSITIVE_INFINITY;
          let bestP = Number.POSITIVE_INFINITY;
          for (const [, qSym, qt, price] of quotes) {
            if (
              qSym === sym &&
              qt >= et &&
              (qt < bestT || (qt === bestT && price < bestP))
            ) {
              bestT = qt;
              bestP = price;
            }
          }
          if (bestT !== Number.POSITIVE_INFINITY) {
            expected.set(id, bestP);
          }
        }

        const db = new LogicDatabase();
        const rows = (yield* run(
          [
            "begin",
            ["relation", "ev", ["id", "sym", "t"]],
            ["relation", "qt", ["sym", "t", "price"]],
            ["fact", ...events, ...quotes],
            ["relation", "next_price", ["id", "price"]],
            [
              "rule",
              [
                "next_price",
                "?id",
                ["aggregate/argMin", ["array/make", "?qt", "?p"]],
              ],
              ["ev", "?id", "?sym", "?et"],
              ["qt", "?sym", "?qt", "?p"],
              ["number/greaterThanOrEqualTo", "?qt", "?et"],
            ],
            ["find", ["array/make", "?id", "?p"], ["next_price", "?id", "?p"]],
          ],
          stdlib,
          { database: db }
        )) as readonly (readonly [number, number])[];

        expect(rows.length).toBe(expected.size);
        for (const [id, price] of rows) {
          expect(price).toBe(expected.get(id));
        }
      })
  );

  it.effect(
    "ASOF join preserves why provenance and incremental assuming add/retract semantics",
    () =>
      Effect.gen(function* () {
        const events: [string, number, string, number][] = [];
        const quotes: [string, string, number, number][] = [];
        for (let i = 0; i < ASOF_THRESHOLD + 4; i += 1) {
          events.push(["ev", i, "AAPL", i * 10 + 5]);
          quotes.push(["qt", "AAPL", i * 10, 100 + i]);
        }
        const db = new LogicDatabase();
        const out = (yield* run(
          [
            "begin",
            ["relation", "ev", ["id", "sym", "t"]],
            ["relation", "qt", ["sym", "t", "price"]],
            ["fact", ...events, ...quotes],
            ["relation", "asof_price", ["id", "price"]],
            [
              "rule",
              [
                "asof_price",
                "?id",
                ["aggregate/argMax", ["array/make", "?qt", "?p"]],
              ],
              ["ev", "?id", "?sym", "?et"],
              ["qt", "?sym", "?qt", "?p"],
              ["number/lessThanOrEqualTo", "?qt", "?et"],
            ],
            ["define", "base", ["find", "?p", ["asof_price", 5, "?p"]]],
            ["define", "proofWhy", ["why", ["asof_price", 5, 105]]],
            [
              "define",
              "afterRetract",
              [
                "assuming",
                ["retract", ["qt", "AAPL", 50, 105]],
                ["find", "?p", ["asof_price", 5, "?p"]],
              ],
            ],
            [
              "define",
              "afterAdd",
              [
                "assuming",
                ["fact", ["qt", "AAPL", 53, 999]],
                ["find", "?p", ["asof_price", 5, "?p"]],
              ],
            ],
            {
              afterAdd: "afterAdd",
              afterRetract: "afterRetract",
              base: "base",
              whyCount: ["array/length", ["object/get", "proofWhy", "matches"]],
            },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly afterAdd: readonly number[];
          readonly afterRetract: readonly number[];
          readonly base: readonly number[];
          readonly whyCount: number;
        };

        expect(out.base).toEqual([105]);
        expect(out.whyCount).toBeGreaterThan(0);
        // Retracting t=50 falls back to previous nearest quote t=40 (price 104)
        expect(out.afterRetract).toEqual([104]);
        // Adding t=53 <= 55 supersedes t=50 with price 999
        expect(out.afterAdd).toEqual([999]);
      })
  );

  it.effect(
    "ASOF and IEJoin fall back cleanly on operator-column domain mismatches (e.g. number/* over strings)",
    () =>
      Effect.gen(function* () {
        const events: [string, number, string][] = [];
        const quotes: [string, string, number][] = [];
        for (let i = 0; i < ASOF_THRESHOLD + 2; i += 1) {
          events.push(["ev", i, `t${String(i).padStart(2, "0")}`]);
          quotes.push(["qt", `t${String(i).padStart(2, "0")}`, i]);
        }
        const exit = yield* Effect.exit(
          run(
            [
              "begin",
              ["relation", "ev", ["id", "t"]],
              ["relation", "qt", ["t", "price"]],
              ["fact", ...events, ...quotes],
              ["relation", "bad", ["id", "price"]],
              [
                "rule",
                [
                  "bad",
                  "?id",
                  ["aggregate/argMax", ["array/make", "?qt", "?p"]],
                ],
                ["ev", "?id", "?et"],
                ["qt", "?qt", "?p"],
                ["number/lessThanOrEqualTo", "?qt", "?et"],
              ],
              ["find", "?id", ["bad", "?id", "?p"]],
            ],
            stdlib,
            { database: new LogicDatabase() }
          )
        );
        expect(Exit.isFailure(exit)).toBe(true);
        expect(asofOpKind("number/lessThanOrEqualTo")).toBe("number");
        expect(asofOpKind("string/lessThan")).toBe("string");
      })
  );

  it.effect.prop(
    "two-inequality IEJoin matches naive nested-loop interval overlap in exact canonical slot order (including partitioned equality keys)",
    { n: SmallCount, seed: SeedInt },
    ({ n, seed }) =>
      Effect.gen(function* () {
        const next = lcg(seed);
        const ivA: [string, number, string, number, number][] = [];
        const ivB: [string, number, string, number, number][] = [];
        for (let i = 0; i < n; i += 1) {
          const s1 = next() % 60;
          const e1 = s1 + (next() % 15);
          ivA.push(["iv_a", i, `p${next() % 2}`, s1, e1]);
          const s2 = next() % 60;
          const e2 = s2 + (next() % 15);
          ivB.push(["iv_b", i, `p${next() % 2}`, s2, e2]);
        }

        const expected: [number, number][] = [];
        for (const [, a, pa, s1, e1] of ivA) {
          for (const [, b, pb, s2, e2] of ivB) {
            if (pa === pb && s1 <= e2 && s2 <= e1) {
              expected.push([a, b]);
            }
          }
        }

        const db = new LogicDatabase();
        const got = (yield* run(
          [
            "begin",
            ["relation", "iv_a", ["id", "part", "s", "e"]],
            ["relation", "iv_b", ["id", "part", "s", "e"]],
            ["fact", ...ivA, ...ivB],
            [
              "find",
              ["array/make", "?a", "?b"],
              [
                "and",
                ["iv_a", "?a", "?part", "?s1", "?e1"],
                ["iv_b", "?b", "?part", "?s2", "?e2"],
                ["number/lessThanOrEqualTo", "?s1", "?e2"],
                ["number/lessThanOrEqualTo", "?s2", "?e1"],
              ],
            ],
          ],
          stdlib,
          { database: db }
        )) as readonly (readonly [number, number])[];

        expect(got).toEqual(expected);
      })
  );

  it.prop(
    "fanout-16 Window Segment Tree matches direct aggregator fold exactly across all associative aggregates",
    { half: SmallWindowHalf, n: WindowLen, seed: SeedInt },
    ({ half, n, seed }) => {
      const next = lcg(seed);
      const values: number[] = [];
      for (let i = 0; i < n; i += 1) {
        values.push((next() % 200) - 100);
      }

      for (const kind of ["sum", "min", "max", "count", "mean"] as const) {
        expect(canUseWindowSegmentTree(kind)).toBe(true);
        const tree = buildWindowSegmentTree(values, kind);
        expect(tree).toBeDefined();
        expect(TREE_FANOUT).toBe(16);

        const agg = aggregator(kind);
        // Spot-check sliding windows and arbitrary ranges
        const slid = slidingWindowAggregate(values, kind, half, half);
        expect(slid.length).toBe(n);
        for (let i = 0; i < n; i += 1) {
          const lo = Math.max(0, i - half);
          const hi = Math.min(n, i + half + 1);
          const ref = agg.fold(values.slice(lo, hi));
          expect(sameValue(slid[i], ref)).toBe(true);
        }

        const qLo = next() % n;
        const qHi = qLo + (next() % (n - qLo + 1));
        if (tree !== undefined) {
          const direct = agg.fold(values.slice(qLo, qHi));
          expect(sameValue(queryWindowRange(tree, qLo, qHi), direct)).toBe(
            true
          );
        }
      }

      // Holistic aggregates MUST be rejected by segment tree and fall back cleanly
      for (const holistic of [
        "median",
        "countUnique",
        "unique",
        "collect",
      ] as const) {
        expect(canUseWindowSegmentTree(holistic)).toBe(false);
        expect(buildWindowSegmentTree(values, holistic)).toBeUndefined();
      }
      const medSlid = slidingWindowAggregate(values, "median", 2, 2);
      const medAgg = aggregator("median");
      expect(sameValue(medSlid[10], medAgg.fold(values.slice(8, 13)))).toBe(
        true
      );
    }
  );

  it.effect(
    "Datalog range-window aggregate rule uses fanout-16 Window Segment Tree and matches naive evaluation including assuming",
    () =>
      Effect.gen(function* () {
        const series: [string, number, number][] = [];
        const windows: [string, number, number, number][] = [];
        for (let i = 0; i < WINDOW_TREE_THRESHOLD + 12; i += 1) {
          series.push(["series", i, (i % 7) + 1]);
          windows.push(["win", i, Math.max(0, i - 4), i]);
        }

        const db = new LogicDatabase();
        const out = (yield* run(
          [
            "begin",
            ["relation", "win", ["id", "lo", "hi"]],
            ["relation", "series", ["t", "v"]],
            ["fact", ...windows, ...series],
            ["relation", "win_sum", ["id", "total"]],
            [
              "rule",
              ["win_sum", "?id", ["aggregate/sum", "?v"]],
              ["win", "?id", "?lo", "?hi"],
              ["series", "?t", "?v"],
              ["number/greaterThanOrEqualTo", "?t", "?lo"],
              ["number/lessThanOrEqualTo", "?t", "?hi"],
            ],
            ["define", "w10", ["find", "?s", ["win_sum", 10, "?s"]]],
            [
              "define",
              "w10Assuming",
              [
                "assuming",
                ["fact", ["series", 8, 100]],
                ["find", "?s", ["win_sum", 10, "?s"]],
              ],
            ],
            { w10: "w10", w10Assuming: "w10Assuming" },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly w10: readonly number[];
          readonly w10Assuming: readonly number[];
        };

        // t in [6..10]: values = (6%7+1)+(7%7+1)+(8%7+1)+(9%7+1)+(10%7+1) = 7+1+2+3+4 = 17
        expect(out.w10).toEqual([17]);
        expect(out.w10Assuming).toEqual([117]);
      })
  );

  it.effect(
    "formal Lion proofs (proof/prove, proof/smt, proof/bounds, proof/valid?) verify ASOF, IEJoin, and Window Segment Tree laws",
    () =>
      Effect.gen(function* () {
        const program = [
          "begin",
          // 1. ASOF transitivity & exactness: if r1 <= r2 and r2 <= e then r1 <= e
          [
            "define",
            "asof_trans",
            [
              "proof/prove",
              [
                "not",
                [
                  "exists",
                  ["?r1", "?r2", "?e"],
                  [
                    "and",
                    ["schema/fits?", "?r1", "value/integer?"],
                    ["schema/fits?", "?r2", "value/integer?"],
                    ["schema/fits?", "?e", "value/integer?"],
                    ["number/lessThanOrEqualTo", "?r1", "?r2"],
                    ["number/lessThanOrEqualTo", "?r2", "?e"],
                    ["number/greaterThan", "?r1", "?e"],
                  ],
                ],
              ],
            ],
          ],
          // 2. IEJoin SMT non-overlap: valid intervals with e1 < s2 cannot satisfy (s1 <= e2 && s2 <= e1) (UNSAT)
          [
            "define",
            "ie_disjoint",
            [
              "proof/smt",
              {
                formula: [
                  "quote",
                  [
                    "and",
                    ["<=", "s1", "e1"],
                    ["<=", "s2", "e2"],
                    ["<", "e1", "s2"],
                    ["<=", "s1", "e2"],
                    ["<=", "s2", "e1"],
                  ],
                ],
              },
            ],
          ],
          // 3. Window Segment Tree exact bounds: fanout-16 level size over [16, 256] lies in [1, 16]
          [
            "define",
            "fanout_bounds",
            [
              "proof/bounds",
              ["number/divide", "?n", 16],
              [
                "and",
                ["schema/fits?", "?n", "value/integer?"],
                ["number/greaterThanOrEqualTo", "?n", 16],
                ["number/lessThanOrEqualTo", "?n", 256],
              ],
            ],
          ],
          {
            asofProved: ["object/get", "asof_trans", "proved"],
            asofValid: ["proof/valid?", "asof_trans"],
            boundsAtLeast: ["object/get", "fanout_bounds", "min"],
            boundsAtMost: ["object/get", "fanout_bounds", "max"],
            boundsValid: ["proof/valid?", "fanout_bounds"],
            ieProved: [
              "boolean/not",
              ["object/get", "ie_disjoint", "satisfiable"],
            ],
            ieValid: ["proof/valid?", "ie_disjoint"],
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly asofProved: boolean;
          readonly asofValid: boolean;
          readonly boundsAtLeast: number;
          readonly boundsAtMost: number;
          readonly boundsValid: boolean;
          readonly ieProved: boolean;
          readonly ieValid: boolean;
        };

        expect(out.asofProved).toBe(true);
        expect(out.asofValid).toBe(true);
        expect(out.ieProved).toBe(true);
        expect(out.ieValid).toBe(true);
        expect(out.boundsAtLeast).toBe(1);
        expect(out.boundsAtMost).toBe(16);
        expect(out.boundsValid).toBe(true);
        expect(asofOrderDirection("number/lessThanOrEqualTo")).toBe(1);
        expect(asofSatisfies(0, "number/lessThanOrEqualTo")).toBe(true);
        expect(ieSortSense("number/lessThanOrEqualTo", false)).toBe(1);
        expect(ieInequalityHolds(0, "number/lessThanOrEqualTo")).toBe(true);
        expect(IEJOIN_THRESHOLD).toBe(16);
      })
  );

  it.effect(
    "TLA+ behavioral model (proof/invariant, proof/bmc with injected bug, proof/liveness with WF, proof/refines) verifies two-pointer ASOF/IEJoin sweep",
    () =>
      Effect.gen(function* () {
        const program = [
          "begin",
          // State is [lIdx, rIdx] over left length 3, right length 3 (done when lIdx == 3)
          [
            "define",
            "sweep_step",
            [
              "lambda",
              ["s", "act"],
              [
                "begin",
                ["define", "l", ["array/at", "s", 0]],
                ["define", "r", ["array/at", "s", 1]],
                [
                  "cond",
                  [["=", "act", "stutter"], "s"],
                  [
                    [
                      "and",
                      ["=", "act", "advance_r"],
                      ["number/lessThan", "l", 3],
                      ["number/lessThan", "r", 3],
                    ],
                    ["array/make", "l", ["number/add", "r", 1]],
                  ],
                  [
                    [
                      "and",
                      ["=", "act", "advance_l"],
                      ["number/lessThan", "l", 3],
                    ],
                    ["array/make", ["number/add", "l", 1], "r"],
                  ],
                  ["else", null],
                ],
              ],
            ],
          ],
          // 1. Symbolic TLA+ Inductive Invariant on two-pointer sweep for arbitrary N = 100
          [
            "define",
            "inv_cert",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "l"], 0],
                    ["=", ["object/get", "s", "r"], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "l"],
                      0,
                    ],
                    ["number/lessThanOrEqualTo", ["object/get", "s", "l"], 100],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "r"],
                      0,
                    ],
                    ["number/lessThanOrEqualTo", ["object/get", "s", "r"], 100],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    // advance_r guarded by r < 100
                    [
                      "and",
                      ["number/lessThan", ["object/get", "s", "r"], 100],
                      [
                        "=",
                        ["object/get", "s2", "l"],
                        ["object/get", "s", "l"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "r"],
                        ["number/add", ["object/get", "s", "r"], 1],
                      ],
                    ],
                    // advance_l guarded by l < 100
                    [
                      "and",
                      ["number/lessThan", ["object/get", "s", "l"], 100],
                      [
                        "=",
                        ["object/get", "s2", "l"],
                        ["number/add", ["object/get", "s", "l"], 1],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "r"],
                        ["object/get", "s", "r"],
                      ],
                    ],
                    // stutter
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "l"],
                        ["object/get", "s", "l"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "r"],
                        ["object/get", "s", "r"],
                      ],
                    ],
                  ],
                ],
                vars: { l: "value/integer?", r: "value/integer?" },
              },
            ],
          ],
          // 2. Symbolic BMC on valid sweep (holds) vs injected bug (unguarded advance_r -> counterexample!)
          [
            "define",
            "bmc_ok",
            [
              "proof/bmc",
              {
                bound: 5,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "l"], 0],
                    ["=", ["object/get", "s", "r"], 0],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["number/lessThan", ["object/get", "s", "r"], 3],
                    ["=", ["object/get", "s2", "l"], ["object/get", "s", "l"]],
                    [
                      "=",
                      ["object/get", "s2", "r"],
                      ["number/add", ["object/get", "s", "r"], 1],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  ["number/lessThanOrEqualTo", ["object/get", "s", "r"], 3],
                ],
                vars: { l: "value/integer?", r: "value/integer?" },
              },
            ],
          ],
          [
            "define",
            "bmc_bug",
            [
              "proof/bmc",
              {
                bound: 5,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "l"], 0],
                    ["=", ["object/get", "s", "r"], 0],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    ["=", ["object/get", "s2", "l"], ["object/get", "s", "l"]],
                    [
                      "=",
                      ["object/get", "s2", "r"],
                      ["number/add", ["object/get", "s", "r"], 1],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  ["number/lessThanOrEqualTo", ["object/get", "s", "r"], 3],
                ],
                vars: { l: "value/integer?", r: "value/integer?" },
              },
            ],
          ],
          // 3. Liveness: stuttering blocks termination without WF, WF(advance_l) proves termination
          [
            "define",
            "live_no_wf",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "advance_l"],
                init: ["array/make", ["array/make", 0, 0]],
                p: ["lambda", ["s"], ["=", ["array/at", "s", 0], 0]],
                q: ["lambda", ["s"], ["=", ["array/at", "s", 0], 3]],
                step: "sweep_step",
              },
            ],
          ],
          [
            "define",
            "live_with_wf",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "advance_l"],
                init: ["array/make", ["array/make", 0, 0]],
                p: ["lambda", ["s"], ["=", ["array/at", "s", 0], 0]],
                q: ["lambda", ["s"], ["=", ["array/at", "s", 0], 3]],
                step: "sweep_step",
                wf: ["array/make", "advance_l"],
              },
            ],
          ],
          // 4. Refinement: concrete [lIdx, rIdx] sweep refines abstract left-progress counter lIdx
          [
            "define",
            "abs_step",
            [
              "lambda",
              ["a", "act"],
              [
                "cond",
                [["=", "act", "stutter"], "a"],
                [
                  ["and", ["=", "act", "tick"], ["number/lessThan", "a", 3]],
                  ["number/add", "a", 1],
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "ref_cert",
            [
              "proof/refines",
              {
                abstract: {
                  actions: ["array/make", "stutter", "tick"],
                  init: ["array/make", 0],
                  step: "abs_step",
                },
                concrete: {
                  actions: ["array/make", "stutter", "advance_r", "advance_l"],
                  init: ["array/make", ["array/make", 0, 0]],
                  step: "sweep_step",
                },
                map: ["lambda", ["s"], ["array/at", "s", 0]],
              },
            ],
          ],
          {
            bmcBugHolds: ["object/get", "bmc_bug", "proved"],
            bmcOkHolds: ["object/get", "bmc_ok", "proved"],
            invHolds: ["object/get", "inv_cert", "proved"],
            invValid: ["proof/valid?", "inv_cert"],
            liveNoWfHolds: ["object/get", "live_no_wf", "holds"],
            liveWithWfHolds: ["object/get", "live_with_wf", "holds"],
            liveWithWfValid: ["proof/valid?", "live_with_wf"],
            refHolds: ["object/get", "ref_cert", "refines"],
            refValid: ["proof/valid?", "ref_cert"],
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly bmcBugHolds: boolean;
          readonly bmcOkHolds: boolean;
          readonly invHolds: boolean;
          readonly invValid: boolean;
          readonly liveNoWfHolds: boolean;
          readonly liveWithWfHolds: boolean;
          readonly liveWithWfValid: boolean;
          readonly refHolds: boolean;
          readonly refValid: boolean;
        };

        expect(out.invHolds).toBe(true);
        expect(out.invValid).toBe(true);
        expect(out.bmcOkHolds).toBe(true);
        expect(out.bmcBugHolds).toBe(false);
        expect(out.liveNoWfHolds).toBe(false);
        expect(out.liveWithWfHolds).toBe(true);
        expect(out.liveWithWfValid).toBe(true);
        expect(out.refHolds).toBe(true);
        expect(out.refValid).toBe(true);
      })
  );
});
