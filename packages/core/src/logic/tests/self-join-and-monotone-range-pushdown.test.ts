/**
 * Property-based, formal-proof, and TLA+ behavioral tests for DuckDB-inspired
 * semantics-preserving Datalog optimizer passes:
 *   1. SelfJoinAggregate (`v1 < v2` -> single-pass `min != max`) + lazy `why` + `assuming`
 *   2. MonotonePreimage exact-rational inversion + bound-key `SortedColumnIndex` seeks
 *   3. Dynamic join-filter min/max pushdown into `LsmSpine` `SpineZoneMap` + `EmptyResultPullup`
 *   4. Formal Lion proofs (`proof/prove`, `proof/smt`, `proof/bounds`, `proof/valid?`)
 *   5. TLA+ behavioral model (`proof/invariant`, `proof/bmc` + injected bug, `proof/liveness` + WF, `proof/refines`)
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { compileRule } from "@/logic/compile";
import { LogicDatabase } from "@/logic/database";
import { MemoryBlockStore } from "@/logic/prolly";
import { spillRelation } from "@/logic/spine";
import { stdlib } from "@/modules";

const groupValArb = Arbitrary.schema(
  Schema.Array(
    Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
  ).check(Schema.isMinLength(1), Schema.isMaxLength(8))
);

const affineSlopeArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -7, maximum: 7 }))
);

const affineOffsetArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -40, maximum: 40 }))
);

const thresholdArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 120 }))
);

const custIdxArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
);

const spineBoundArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 180 }))
);

describe("SelfJoinAggregate optimizer pass", () => {
  it.effect.prop(
    "matches reference grouped min < max across arbitrary groups, preserves lazy canonical why provenance, and handles assuming add/retract",
    {
      g0: groupValArb,
      g1: groupValArb,
      g2: groupValArb,
    },
    ({ g0, g1, g2 }) =>
      Effect.gen(function* () {
        const groups: readonly (readonly [string, readonly number[]])[] = [
          ["g0", g0],
          ["g1", g1],
          ["g2", g2],
        ];
        const facts: unknown[] = [];
        const expectedDisputed: string[] = [];
        for (const [name, vals] of groups) {
          for (const v of vals) {
            facts.push(["reading", name, v]);
          }
          const lo = Math.min(...vals);
          const hi = Math.max(...vals);
          if (lo < hi) {
            expectedDisputed.push(name);
          }
        }
        expectedDisputed.sort();

        const db = new LogicDatabase();
        const out = (yield* run(
          [
            "begin",
            ["relation", "reading", ["grp", "val"]],
            ["fact", ...facts],
            ["relation", "disputed_lt", ["grp"]],
            ["relation", "disputed_gt", ["grp"]],
            [
              "rule",
              ["disputed_lt", "?g"],
              ["reading", "?g", "?v1"],
              ["reading", "?g", "?v2"],
              ["number/lessThan", "?v1", "?v2"],
            ],
            [
              "rule",
              ["disputed_gt", "?g"],
              ["reading", "?g", "?v1"],
              ["reading", "?g", "?v2"],
              ["number/greaterThan", "?v1", "?v2"],
            ],
            ["define", "ltRows", ["find", "?g", ["disputed_lt", "?g"]]],
            ["define", "gtRows", ["find", "?g", ["disputed_gt", "?g"]]],
            [
              "define",
              "assumedNew",
              [
                "assuming",
                ["fact", ["reading", "g_new", 1], ["reading", "g_new", 9]],
                ["find", "?g", ["disputed_lt", "?g"]],
              ],
            ],
            {
              assumedNew: "assumedNew",
              gtRows: "gtRows",
              ltRows: "ltRows",
            },
          ],
          stdlib,
          { database: db }
        )) as {
          readonly assumedNew: readonly string[];
          readonly gtRows: readonly string[];
          readonly ltRows: readonly string[];
        };

        expect([...out.ltRows].sort()).toEqual(expectedDisputed);
        expect([...out.gtRows].sort()).toEqual(expectedDisputed);
        expect([...out.assumedNew].sort()).toEqual(
          [...expectedDisputed, "g_new"].sort()
        );

        // Compile-time plan metadata is attached on compiled rules
        const compiledDisputed = db.rules.filter(
          (r) => r.head.relation.name === "disputed_lt"
        );
        expect(compiledDisputed.length).toBe(1);
        expect(compiledDisputed[0]?.selfJoinAggregate).toBeDefined();

        // Lazy canonical `why` witness pair reconstruction works for every disputed group
        for (const g of expectedDisputed) {
          const whyRes = (yield* run(["why", ["disputed_lt", g]], stdlib, {
            database: db,
          })) as { readonly because?: readonly unknown[] };
          expect(Array.isArray(whyRes.because)).toBe(true);
          expect(whyRes.because?.length).toBe(3);
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "supports string inequalities, ground constant filters, duplicate shared vars, and preserves exact error fallback on non-numeric rows",
    () =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const res = (yield* run(
          [
            "begin",
            ["relation", "tag", ["status", "grp", "label"]],
            [
              "fact",
              ["tag", "active", "a", "beta"],
              ["tag", "active", "a", "alpha"],
              ["tag", "active", "b", "same"],
              ["tag", "active", "b", "same"],
              ["tag", "archived", "c", "x"],
              ["tag", "archived", "c", "y"],
            ],
            ["relation", "str_disputed", ["grp"]],
            [
              "rule",
              ["str_disputed", "?g"],
              ["tag", "active", "?g", "?s1"],
              ["tag", "active", "?g", "?s2"],
              ["string/lessThan", "?s1", "?s2"],
            ],
            ["find", "?g", ["str_disputed", "?g"]],
          ],
          stdlib,
          { database: db }
        )) as readonly string[];
        expect(res).toEqual(["a"]);

        // Error fallback on non-numeric value even with a single row
        const badDb = new LogicDatabase();
        const errExit = yield* Effect.exit(
          run(
            [
              "begin",
              ["relation", "bad_reading", ["grp", "val"]],
              ["fact", ["bad_reading", "g0", "not-a-number"]],
              ["relation", "bad_disputed", ["grp"]],
              [
                "rule",
                ["bad_disputed", "?g"],
                ["bad_reading", "?g", "?v1"],
                ["bad_reading", "?g", "?v2"],
                ["number/lessThan", "?v1", "?v2"],
              ],
              ["find", "?g", ["bad_disputed", "?g"]],
            ],
            stdlib,
            { database: badDb }
          )
        );
        expect(Exit.isFailure(errExit)).toBe(true);

        // Ensure `compileRule` does NOT attach selfJoinAggregate when v1 is exposed in head
        const nonEligibleDb = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "r", ["g", "v"]],
            ["relation", "pairs", ["g", "v"]],
            [
              "rule",
              ["pairs", "?g", "?v1"],
              ["r", "?g", "?v1"],
              ["r", "?g", "?v2"],
              ["number/lessThan", "?v1", "?v2"],
            ],
          ],
          stdlib,
          { database: nonEligibleDb }
        );
        expect(nonEligibleDb.rules[0]?.selfJoinAggregate).toBeUndefined();
        expect(typeof compileRule).toBe("function");
      })
  );
});

describe("MonotonePreimage inversion and bound-key SortedColumnIndex seeks", () => {
  it.effect.prop(
    "matches brute-force reference for composed affine monotone wrappers (positive/negative slope, subtraction, division) and keyed range seeks",
    {
      aRaw: affineSlopeArb,
      b: affineOffsetArb,
      custIdx: custIdxArb,
      threshold: thresholdArb,
    },
    ({ aRaw, b, custIdx, threshold }) =>
      Effect.gen(function* () {
        const a = aRaw === 0 ? 3 : aRaw;
        const cust = `c${custIdx}`;
        const rows: {
          readonly id: number;
          readonly cust: string;
          readonly amt: number;
        }[] = [];
        const facts: unknown[] = [];
        for (let i = 0; i < 120; i += 1) {
          const c = `c${i % 5}`;
          rows.push({ amt: i, cust: c, id: i });
          facts.push(["ord", i, c, i]);
        }

        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "ord", ["id", "cust", "amt"]],
            ["fact", ...facts],
          ],
          stdlib,
          { database: db }
        );

        // Warm up SortedColumnIndex on column 2 (amt)
        yield* run(
          [
            "query",
            [
              "and",
              ["ord", "?id", "?c", "?a"],
              ["number/greaterThan", "?a", 110],
            ],
          ],
          stdlib,
          { database: db }
        );

        // 1. Composed affine wrapper: a * ?x + b > threshold
        const affineExpected = rows
          .filter((r) => a * r.amt + b > threshold)
          .map((r) => r.id);
        const affineActual = (yield* run(
          [
            "find",
            "?id",
            [
              "and",
              ["ord", "?id", "?c", "?a"],
              [
                "number/greaterThan",
                ["number/add", ["number/multiply", "?a", a], b],
                threshold,
              ],
            ],
          ],
          stdlib,
          { database: db }
        )) as readonly number[];
        expect(affineActual).toEqual(affineExpected);

        // 2. Order-reversing subtraction: b - a * ?x <= threshold
        const revExpected = rows
          .filter((r) => b - a * r.amt <= threshold)
          .map((r) => r.id);
        const revActual = (yield* run(
          [
            "find",
            "?id",
            [
              "and",
              ["ord", "?id", "?c", "?a"],
              [
                "number/lessThanOrEqualTo",
                ["number/subtract", b, ["number/multiply", "?a", a]],
                threshold,
              ],
            ],
          ],
          stdlib,
          { database: db }
        )) as readonly number[];
        expect(revActual).toEqual(revExpected);

        // 3. Bound-key SortedColumnIndex seek (equality key cust + direct and monotone-wrapped range!)
        const keyedExpected = rows
          .filter((r) => r.cust === cust && r.amt > threshold)
          .map((r) => r.id);
        const keyedDirect = (yield* run(
          [
            "find",
            "?id",
            [
              "and",
              ["ord", "?id", cust, "?a"],
              ["number/greaterThan", "?a", threshold],
            ],
          ],
          stdlib,
          { database: db }
        )) as readonly number[];
        const keyedWrapped = (yield* run(
          [
            "find",
            "?id",
            [
              "and",
              ["ord", "?id", cust, "?a"],
              [
                "number/greaterThan",
                ["number/divide", ["number/multiply", "?a", 2], 1],
                threshold * 2,
              ],
            ],
          ],
          stdlib,
          { database: db }
        )) as readonly number[];
        expect(keyedDirect).toEqual(keyedExpected);
        expect(keyedWrapped).toEqual(keyedExpected);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "safely falls back on zero-factor, non-monotone (absolute/remainder), and right-hand division without corrupting results",
    () =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const facts: unknown[] = [];
        for (let i = -20; i <= 20; i += 1) {
          if (i !== 0) {
            facts.push(["num", i]);
          }
        }
        yield* run(
          ["begin", ["relation", "num", ["x"]], ["fact", ...facts]],
          stdlib,
          {
            database: db,
          }
        );
        // Warm range index
        yield* run(
          ["query", ["and", ["num", "?x"], ["number/greaterThan", "?x", 15]]],
          stdlib,
          { database: db }
        );
        const zeroRes = (yield* run(
          [
            "find",
            "?x",
            [
              "and",
              ["num", "?x"],
              ["number/greaterThan", ["number/multiply", "?x", 0], -1],
            ],
          ],
          stdlib,
          { database: db }
        )) as readonly number[];
        expect(zeroRes.length).toBe(40);

        const absRes = (yield* run(
          [
            "find",
            "?x",
            [
              "and",
              ["num", "?x"],
              ["number/lessThanOrEqualTo", ["number/absolute", "?x"], 2],
            ],
          ],
          stdlib,
          { database: db }
        )) as readonly number[];
        expect([...absRes].sort((x, y) => x - y)).toEqual([-2, -1, 1, 2]);

        const divRes = (yield* run(
          [
            "find",
            "?x",
            [
              "and",
              ["num", "?x"],
              ["number/greaterThan", ["number/divide", 10, "?x"], 3],
            ],
          ],
          stdlib,
          { database: db }
        )) as readonly number[];
        expect([...divRes].sort((x, y) => x - y)).toEqual([1, 2, 3]);
      })
  );
});

describe("Dynamic join-filter min/max LsmSpine zone-map pushdown and EmptyResultPullup", () => {
  it.effect.prop(
    "matches in-memory Datalog for direct/monotone range pushdown, wide (>256) dynamic join-filter min/max pushdown, and zero-read EmptyResultPullup without hydrating spines",
    {
      b1: spineBoundArb,
      b2: spineBoundArb,
    },
    ({ b1, b2 }) =>
      Effect.gen(function* () {
        const lo = Math.min(b1, b2);
        const hi = Math.max(b1, b2);

        const memDb = new LogicDatabase();
        const spilledDb = new LogicDatabase();

        // 400 spilled rows across many small flushed runs with monotonic keys
        const bigFacts: unknown[] = [];
        for (let i = 1; i <= 400; i += 1) {
          bigFacts.push(["big_ord", i, i * 5]);
        }
        // Wide seed (>256 keys, exceeding MAX_PUSHDOWN_PROBES=256!) in [lo, lo + 279]
        const wideSeedFacts: unknown[] = [];
        for (let k = lo; k < lo + 280; k += 1) {
          wideSeedFacts.push(["wide_seed", k]);
        }

        const setup = [
          "begin",
          ["relation", "big_ord", ["id", "amt"]],
          ["relation", "wide_seed", ["id"]],
          ["fact", ...bigFacts, ...wideSeedFacts],
        ];
        yield* run(setup, stdlib, { database: memDb });
        yield* run(setup, stdlib, { database: spilledDb });

        const backing = new MemoryBlockStore();
        const spine = yield* spillRelation(spilledDb, "big_ord", backing, {
          compactionThreshold: 100,
          memtableLimit: 25,
        });
        expect(spilledDb.hydratedSpines.size).toBe(0);
        expect(spine.columnZoneBounds(0)).toEqual({ max: 400, min: 1 });
        expect(spine.columnZoneBounds(1)).toEqual({ max: 2000, min: 5 });

        const queries: unknown[] = [
          // 1. Direct numeric range predicate pushdown into LsmSpine.rangeLookup
          [
            "find",
            "?id",
            [
              "and",
              ["big_ord", "?id", "?amt"],
              ["number/greaterThanOrEqualTo", "?id", lo],
              ["number/lessThanOrEqualTo", "?id", hi],
            ],
          ],
          // 2. Monotone-wrapped range pushdown (2 * ?amt + 10 >= 2 * (lo * 5) + 10)
          [
            "find",
            "?id",
            [
              "and",
              ["big_ord", "?id", "?amt"],
              [
                "number/greaterThanOrEqualTo",
                ["number/add", ["number/multiply", "?amt", 2], 10],
                lo * 10 + 10,
              ],
              ["number/lessThanOrEqualTo", "?amt", hi * 5],
            ],
          ],
          // 3. Dynamic join-filter min/max pushdown when seed exceeds MAX_PUSHDOWN_PROBES (280 > 256)
          [
            "find",
            "?amt",
            ["and", ["wide_seed", "?id"], ["big_ord", "?id", "?amt"]],
          ],
        ];

        for (const q of queries) {
          const expected = yield* run(q, stdlib, { database: memDb });
          const actual = yield* run(q, stdlib, { database: spilledDb });
          expect(actual).toEqual(expected);
        }

        // 4. EmptyResultPullup: contradictory range AND zone-map disjoint range do ZERO extra block reads!
        const readsBeforeEmpty =
          spine.stats().cache.misses + spine.stats().cache.hits;
        const emptyContradictory = yield* run(
          [
            "find",
            "?id",
            [
              "and",
              ["big_ord", "?id", "?amt"],
              ["number/greaterThan", "?id", hi + 5],
              ["number/lessThan", "?id", lo],
            ],
          ],
          stdlib,
          { database: spilledDb }
        );
        const emptyDisjointZone = yield* run(
          [
            "find",
            "?id",
            [
              "and",
              ["big_ord", "?id", "?amt"],
              ["number/greaterThan", "?amt", 99_999],
            ],
          ],
          stdlib,
          { database: spilledDb }
        );
        const readsAfterEmpty =
          spine.stats().cache.misses + spine.stats().cache.hits;

        expect(emptyContradictory).toEqual([]);
        expect(emptyDisjointZone).toEqual([]);
        expect(readsAfterEmpty).toBe(readsBeforeEmpty);
        expect(spilledDb.hydratedSpines.size).toBe(0);
      }),
    { arbitrary: { runs: 10 } }
  );
});

describe("Formal Lion proofs and TLA+ behavioral model for optimizer passes", () => {
  it.effect(
    "verifies kernel proofs (proof/prove, proof/smt, proof/bounds, proof/valid?) and TLA+ model (proof/invariant, proof/bmc + injected bug, proof/liveness + WF, proof/refines)",
    () =>
      Effect.gen(function* () {
        const program = [
          "begin",
          // 1. Formal proofs: SelfJoinAggregate soundness, monotone preimage exactness, SMT zone-map pruning, bounds
          [
            "define",
            "self_join_proof",
            [
              "proof/prove",
              [
                "not",
                [
                  "exists",
                  ["?lo", "?hi", "?v1", "?v2"],
                  [
                    "and",
                    ["schema/fits?", "?lo", "value/number?"],
                    ["schema/fits?", "?hi", "value/number?"],
                    ["schema/fits?", "?v1", "value/number?"],
                    ["schema/fits?", "?v2", "value/number?"],
                    ["=", "?lo", "?hi"],
                    ["number/lessThanOrEqualTo", "?lo", "?v1"],
                    ["number/lessThanOrEqualTo", "?v1", "?hi"],
                    ["number/lessThanOrEqualTo", "?lo", "?v2"],
                    ["number/lessThanOrEqualTo", "?v2", "?hi"],
                    ["number/lessThan", "?v1", "?v2"],
                  ],
                ],
              ],
            ],
          ],
          [
            "define",
            "zone_smt_proof",
            [
              "proof/smt",
              {
                formula: [
                  "quote",
                  [
                    "and",
                    ["<=", "zmin", "v"],
                    ["<=", "v", "zmax"],
                    ["<=", "qmin", "v"],
                    ["<=", "v", "qmax"],
                    [">", "qmin", "zmax"],
                  ],
                ],
              },
            ],
          ],
          [
            "define",
            "preimage_bounds",
            [
              "proof/bounds",
              "?x",
              [
                "and",
                ["schema/fits?", "?x", "value/integer?"],
                [
                  "number/greaterThanOrEqualTo",
                  ["number/multiply", "?x", 2],
                  100,
                ],
                [
                  "number/lessThanOrEqualTo",
                  ["number/add", ["number/multiply", "?x", 2], 10],
                  210,
                ],
              ],
            ],
          ],
          // 2. TLA+ behavioral model of single-pass SelfJoinAggregate sweep + EmptyResultPullup
          // Concrete state: [scannedIdx, spanSeen] where scannedIdx in 0..3, spanSeen in 0..1 (1 iff min < max observed)
          [
            "define",
            "opt_step",
            [
              "lambda",
              ["s", "act"],
              [
                "begin",
                ["define", "idx", ["array/at", "s", 0]],
                ["define", "seen", ["array/at", "s", 1]],
                [
                  "cond",
                  [["=", "act", "stutter"], "s"],
                  [
                    [
                      "and",
                      ["=", "act", "scan_same"],
                      ["number/lessThan", "idx", 3],
                    ],
                    ["array/make", ["number/add", "idx", 1], "seen"],
                  ],
                  [
                    [
                      "and",
                      ["=", "act", "scan_witness"],
                      ["number/lessThan", "idx", 3],
                    ],
                    ["array/make", ["number/add", "idx", 1], 1],
                  ],
                  ["else", null],
                ],
              ],
            ],
          ],
          // 2a. Symbolic TLA+ Inductive Invariant: span bounds lo <= hi and idx in [0, 100]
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
                    ["=", ["object/get", "s", "idx"], 0],
                    ["=", ["object/get", "s", "lo"], 10],
                    ["=", ["object/get", "s", "hi"], 10],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "idx"],
                      0,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", "idx"],
                      100,
                    ],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", "lo"],
                      ["object/get", "s", "hi"],
                    ],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    // Expand upper bound (hi' = hi + 1) while idx < 100
                    [
                      "and",
                      ["number/lessThan", ["object/get", "s", "idx"], 100],
                      [
                        "=",
                        ["object/get", "s2", "idx"],
                        ["number/add", ["object/get", "s", "idx"], 1],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "lo"],
                        ["object/get", "s", "lo"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "hi"],
                        ["number/add", ["object/get", "s", "hi"], 1],
                      ],
                    ],
                    // Expand lower bound (lo' = lo - 1) while idx < 100
                    [
                      "and",
                      ["number/lessThan", ["object/get", "s", "idx"], 100],
                      [
                        "=",
                        ["object/get", "s2", "idx"],
                        ["number/add", ["object/get", "s", "idx"], 1],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "lo"],
                        ["number/subtract", ["object/get", "s", "lo"], 1],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "hi"],
                        ["object/get", "s", "hi"],
                      ],
                    ],
                    // Stutter
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "idx"],
                        ["object/get", "s", "idx"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "lo"],
                        ["object/get", "s", "lo"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "hi"],
                        ["object/get", "s", "hi"],
                      ],
                    ],
                  ],
                ],
                vars: {
                  hi: "value/integer?",
                  idx: "value/integer?",
                  lo: "value/integer?",
                },
              },
            ],
          ],
          // 2b. Symbolic BMC: safe guarded scan holds; injected bug (unclamped lo := lo + 2 breaking lo <= hi) produces counterexample!
          [
            "define",
            "bmc_ok",
            [
              "proof/bmc",
              {
                bound: 4,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "lo"], 10],
                    ["=", ["object/get", "s", "hi"], 10],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "lo"],
                      ["object/get", "s", "lo"],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "hi"],
                      ["number/add", ["object/get", "s", "hi"], 1],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "number/lessThanOrEqualTo",
                    ["object/get", "s", "lo"],
                    ["object/get", "s", "hi"],
                  ],
                ],
                vars: { hi: "value/integer?", lo: "value/integer?" },
              },
            ],
          ],
          [
            "define",
            "bmc_bug",
            [
              "proof/bmc",
              {
                bound: 4,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "lo"], 10],
                    ["=", ["object/get", "s", "hi"], 10],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "lo"],
                      ["number/add", ["object/get", "s", "lo"], 2],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "hi"],
                      ["number/add", ["object/get", "s", "hi"], 1],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "number/lessThanOrEqualTo",
                    ["object/get", "s", "lo"],
                    ["object/get", "s", "hi"],
                  ],
                ],
                vars: { hi: "value/integer?", lo: "value/integer?" },
              },
            ],
          ],
          // 2c. Liveness: stuttering blocks scan completion without WF; WF(scan_same) proves completion
          [
            "define",
            "live_no_wf",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "scan_same"],
                init: ["array/make", ["array/make", 0, 0]],
                p: ["lambda", ["s"], ["=", ["array/at", "s", 0], 0]],
                q: ["lambda", ["s"], ["=", ["array/at", "s", 0], 3]],
                step: "opt_step",
              },
            ],
          ],
          [
            "define",
            "live_with_wf",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "scan_same"],
                init: ["array/make", ["array/make", 0, 0]],
                p: ["lambda", ["s"], ["=", ["array/at", "s", 0], 0]],
                q: ["lambda", ["s"], ["=", ["array/at", "s", 0], 3]],
                step: "opt_step",
                wf: ["array/make", "scan_same"],
              },
            ],
          ],
          // 2d. Refinement: concrete [scannedIdx, spanSeen] refines abstract scan progress counter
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
                  actions: [
                    "array/make",
                    "stutter",
                    "scan_same",
                    "scan_witness",
                  ],
                  init: ["array/make", ["array/make", 0, 0]],
                  step: "opt_step",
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
            preimageMax: ["object/get", "preimage_bounds", "max"],
            preimageMin: ["object/get", "preimage_bounds", "min"],
            preimageValid: ["proof/valid?", "preimage_bounds", { atLeast: 50 }],
            refHolds: ["object/get", "ref_cert", "refines"],
            refValid: ["proof/valid?", "ref_cert"],
            selfJoinValid: ["proof/valid?", "self_join_proof"],
            zoneSmtUnsat: [
              "boolean/not",
              ["object/get", "zone_smt_proof", "satisfiable"],
            ],
            zoneSmtValid: ["proof/valid?", "zone_smt_proof"],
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
          readonly preimageMax: number;
          readonly preimageMin: number;
          readonly preimageValid: boolean;
          readonly refHolds: boolean;
          readonly refValid: boolean;
          readonly selfJoinValid: boolean;
          readonly zoneSmtUnsat: boolean;
          readonly zoneSmtValid: boolean;
        };

        expect(out.selfJoinValid).toBe(true);
        expect(out.zoneSmtUnsat).toBe(true);
        expect(out.zoneSmtValid).toBe(true);
        expect(out.preimageMin).toBe(50);
        expect(out.preimageMax).toBe(100);
        expect(out.preimageValid).toBe(true);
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
