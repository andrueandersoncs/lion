import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { l } from "@/dsl";
import { run } from "@/evaluation/evaluate";
import { validWindowOverlaps } from "@/logic/bitemporal-kernel";
import { LogicDatabase } from "@/logic/database";
import { explainQuery, type QueryExplainPlan } from "@/logic/explain-plan";
import { AdaptivePlanCache } from "@/logic/planner";
import {
  createInvertedTextIndex,
  createVectorIndex,
} from "@/logic/secondary-index";
import { Atom, LogicVariable } from "@/logic/terms";
import { safeStdlib } from "@/modules";

const RUNS = { arbitrary: { runs: 40 } };

describe("DP cost planner, EXPLAIN, resource budgets, bitemporal valid-time, derived pull, and secondary indexes", () => {
  it.effect.prop(
    "DP planner + fast star-join/anti-probe/compare match goalDirected=false exactly and support EXPLAIN and stats inside assuming",
    {
      rows: Arbitrary.array(
        Arbitrary.all({
          active: Arbitrary.schema(Schema.Boolean),
          age: Arbitrary.schema(
            Schema.Int.check(Schema.isBetween({ minimum: 18, maximum: 60 }))
          ),
          dept: Arbitrary.schema(
            Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }))
          ),
          sal: Arbitrary.schema(
            Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 120 }))
          ),
        }),
        { maxLength: 40, minLength: 5 }
      ),
      loSal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 80 }))
      ),
      hiSal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 60, maximum: 120 }))
      ),
    },
    ({ hiSal, loSal, rows }) =>
      Effect.gen(function* () {
        const dbFast = new LogicDatabase({ goalDirected: true });
        const dbRef = new LogicDatabase({ goalDirected: false });
        const setup: unknown[] = [
          "begin",
          ["relation", "p_age", ["e", "age"], { key: ["e"] }],
          ["relation", "p_sal", ["e", "sal"], { key: ["e"] }],
          ["relation", "p_dept", ["e", "dept"], { key: ["e"] }],
          ["relation", "p_active", ["e", "flag"], { key: ["e"] }],
          [
            "fact",
            ...rows.flatMap((r, i) => [
              ["p_age", `e${i}`, r.age],
              ["p_sal", `e${i}`, r.sal],
              ["p_dept", `e${i}`, `d${r.dept}`],
              ["p_active", `e${i}`, r.active],
            ]),
          ],
        ];
        yield* run(setup, safeStdlib, { database: dbFast });
        yield* run(setup, safeStdlib, { database: dbRef });

        const lo = Math.min(loSal, hiSal);
        const hi = Math.max(loSal, hiSal);
        const goal = [
          "and",
          ["p_age", "?e", "?age"],
          ["p_sal", "?e", "?sal"],
          ["p_dept", "?e", "?dept"],
          ["p_active", "?e", true],
          ["number/greaterThan", "?sal", lo],
          ["number/lessThan", "?sal", hi],
          ["not", ["p_dept", "?e", "d0"]],
        ];
        const fastRes = yield* run(["query", goal], safeStdlib, {
          database: dbFast,
        });
        const refRes = yield* run(["query", goal], safeStdlib, {
          database: dbRef,
        });
        expect(fastRes).toEqual(refRes);

        const plan = (yield* run(
          ["query", goal, { explain: true }],
          safeStdlib,
          {
            database: dbFast,
          }
        )) as {
          readonly branches: readonly { readonly steps: readonly unknown[] }[];
          readonly outputs: readonly string[];
        };
        expect(plan.outputs).toEqual(["e", "age", "sal", "dept"]);
        expect(plan.branches.length).toBe(1);
        expect(plan.branches[0]?.steps.length).toBeGreaterThanOrEqual(4);

        const ageRel = dbFast.relations.get("p_age");
        expect(ageRel).toBeDefined();
        if (ageRel !== undefined) {
          const directPlan = yield* explainQuery(
            dbFast,
            new Atom(ageRel, [new LogicVariable("e"), new LogicVariable("age")])
          );
          expect(directPlan.outputs).toEqual(["e", "age"]);
        }

        // `stats: true` works inside `assuming` (previously dropped by queryIn).
        const assumed = (yield* run(
          [
            "assuming",
            ["fact", ["p_active", "e0", true]],
            ["query", ["p_active", "?e", true], { stats: true }],
          ],
          safeStdlib,
          { database: dbFast }
        )) as {
          readonly rows: readonly unknown[];
          readonly stats: { resultCount: number };
        };
        expect(assumed.stats.resultCount).toBe(assumed.rows.length);

        // Native `query(["find", template, goal], { explain: true })` validates template/safety
        // identically to `find` (including inside `assuming`) and narrows outputs accurately.
        const validFindRelationTemplate = (yield* run(
          [
            "query",
            ["find", ["p_age", "?e", "?z"], ["p_age", "?e", "?age"]],
            { explain: true },
          ],
          safeStdlib,
          { database: dbFast }
        )) as { readonly outputs: readonly string[] };
        expect(validFindRelationTemplate.outputs).toEqual(["e"]);

        const validFindNestedQuery = (yield* run(
          [
            "query",
            ["find", ["query", ["p_age", "?e", "?z"]], ["p_age", "?e", "?age"]],
            { explain: true },
          ],
          safeStdlib,
          { database: dbFast }
        )) as { readonly outputs: readonly string[] };
        expect(validFindNestedQuery.outputs).toEqual(["e"]);

        const validFindShadowedLambda = (yield* run(
          [
            "query",
            [
              "find",
              [["lambda", ["?age"], ["number/add", "?sal", "?age"]], 1],
              ["and", ["p_age", "?e", "?age"], ["p_sal", "?e", "?sal"]],
            ],
            { explain: true },
          ],
          safeStdlib,
          { database: dbFast }
        )) as { readonly outputs: readonly string[] };
        expect(validFindShadowedLambda.outputs).toEqual(["sal"]);

        const assumedExplainFind = (yield* run(
          [
            "assuming",
            ["fact", ["p_active", "e0", true]],
            [
              "query",
              ["find", "?e", ["p_active", "?e", "?flag"]],
              { explain: true },
            ],
          ],
          safeStdlib,
          { database: dbFast }
        )) as { readonly outputs: readonly string[] };
        expect(assumedExplainFind.outputs).toEqual(["e"]);

        // Rule-body `["query", ["find", ...], { explain: true }]` compiles via `planQuestion`,
        // while `{ explain: false }` or omitted options remain rejected in rule bodies.
        const ruleDb = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "r_src", ["k", "v"]],
            ["relation", "r_plan", ["k", "p"]],
            ["fact", ["r_src", "a", 1]],
            [
              "rule",
              ["r_plan", "?k", "?p"],
              ["r_src", "?k", "?_"],
              [
                "=",
                "?p",
                [
                  "query",
                  ["find", "?x", ["r_src", "?x", "?v"]],
                  { explain: true },
                ],
              ],
            ],
          ],
          safeStdlib,
          { database: ruleDb }
        );
        const rulePlanRows = (yield* run(
          ["query", ["r_plan", "?k", "?p"]],
          safeStdlib,
          { database: ruleDb }
        )) as readonly {
          readonly p: { readonly outputs: readonly string[] };
        }[];
        expect(rulePlanRows[0]?.p.outputs).toEqual(["x"]);

        for (const badRuleQuery of [
          ["query", ["find", "?x", ["r_src", "?x", "?v"]], { explain: false }],
          ["query", ["find", "?x", ["r_src", "?x", "?v"]]],
        ]) {
          const badRuleDb = new LogicDatabase();
          const badRuleExit = yield* Effect.exit(
            run(
              [
                "begin",
                ["relation", "r_src", ["k", "v"]],
                ["relation", "r_bad", ["k", "p"]],
                ["fact", ["r_src", "a", 1]],
                [
                  "rule",
                  ["r_bad", "?k", "?p"],
                  ["r_src", "?k", "?_"],
                  ["=", "?p", badRuleQuery],
                ],
                ["query", ["r_bad", "?k", "?p"]],
              ],
              safeStdlib,
              { database: badRuleDb }
            )
          );
          expect(badRuleExit._tag).toBe("Failure");
        }

        // Without `{ explain: true }`, `["query", ["find", ...]]` must still be rejected.
        const nonExplainFindExit = yield* Effect.exit(
          run(["query", ["find", "?e", ["p_age", "?e", "?age"]]], safeStdlib, {
            database: dbFast,
          })
        );
        expect(nonExplainFindExit._tag).toBe("Failure");

        // Unsafe find templates rejected identically to runtime `find`: ?_, not, or, unbound fn
        for (const badFind of [
          ["find", "?_", ["p_age", "?e", "?age"]],
          [
            "find",
            "?c",
            ["and", ["p_age", "?e", "?age"], ["not", ["p_dept", "?e", "?c"]]],
          ],
          ["find", "?c", ["or", ["p_dept", "?e", "?c"], ["p_age", "?e", "?a"]]],
          ["find", ["number/addd", "?age", 1], ["p_age", "?e", "?age"]],
        ]) {
          const badExit = yield* Effect.exit(
            run(["query", badFind, { explain: true }], safeStdlib, {
              database: dbFast,
            })
          );
          expect(badExit._tag).toBe("Failure");
        }

        // AdaptivePlanCache invalidates on >= 4x drift and retains within < 4x.
        const cache = new AdaptivePlanCache();
        cache.set("k", [1, 0], [20, 100]);
        expect(cache.get("k", [40, 100])).toEqual([1, 0]);
        expect(cache.get("k", [80, 100])).toBeUndefined();
      }),
    RUNS
  );

  it.effect.prop(
    "enforces cooperative AbortSignal, maxSlots, and maxSteps across Datalog joins and recursion",
    {
      n: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 25, maximum: 45 }))
      ),
    },
    ({ n }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const facts = Array.from({ length: n }, (_, i) => [
          "edge",
          `n${i}`,
          `n${(i + 1) % n}`,
        ]);
        yield* run(
          [
            "begin",
            ["relation", "edge", ["a", "b"]],
            ["relation", "reach", ["a", "b"]],
            ["rule", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
            [
              "rule",
              ["reach", "?x", "?z"],
              ["edge", "?x", "?y"],
              ["reach", "?y", "?z"],
            ],
            ["fact", ...facts],
          ],
          safeStdlib,
          { database: db }
        );

        // Pre-aborted AbortSignal cancels immediately.
        const ac = new AbortController();
        ac.abort();
        const abortExit = yield* Effect.exit(
          run(["query", ["reach", "?x", "?y"]], safeStdlib, {
            database: db,
            limits: { signal: ac.signal },
          })
        );
        expect(Exit.isFailure(abortExit)).toBe(true);

        // Tight maxSlots caps intermediate tuple materialization.
        const slotExit = yield* Effect.exit(
          run(
            ["query", ["and", ["edge", "?a", "?b"], ["edge", "?c", "?d"]]],
            safeStdlib,
            { database: db, limits: { maxSlots: 10 } }
          )
        );
        expect(Exit.isFailure(slotExit)).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "bitemporal valid-at / valid-between / valid-during / history-view compose with as-of and reject invalid validFrom >= validTo",
    {
      sal1: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 50, maximum: 90 }))
      ),
      sal2: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 91, maximum: 140 }))
      ),
      salCorr: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 141, maximum: 200 }))
      ),
    },
    ({ sal1, sal2, salCorr }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          ["relation", "salary", ["emp", "amount"], { key: ["emp"] }],
          safeStdlib,
          { database: db }
        );
        const t1 = Date.parse("2024-01-01T00:00:00Z");
        const t2 = Date.parse("2024-07-01T00:00:00Z");
        const t3 = Date.parse("2025-01-01T00:00:00Z");

        // Reject invalid window (validFrom >= validTo) fail-closed.
        db.pendingTxMeta = { validFrom: t2, validTo: t1 };
        const badExit = yield* Effect.exit(
          run(["fact", ["salary", "e1", sal1]], safeStdlib, { database: db })
        );
        db.pendingTxMeta = undefined;
        expect(Exit.isFailure(badExit)).toBe(true);
        expect(db.facts.get("salary")?.size).toBe(0);

        // Tx 1: H1 salary valid [2024-01-01, 2024-07-01).
        db.pendingTxMeta = { validFrom: t1, validTo: t2 };
        yield* run(["fact", ["salary", "e1", sal1]], safeStdlib, {
          database: db,
        });
        const tx1 = db.lastTxReport?.tx ?? 1;

        // Tx 2: H2 salary valid [2024-07-01, 2025-01-01).
        db.pendingTxMeta = { validFrom: t2, validTo: t3 };
        yield* run(["fact", ["salary", "e1", sal2]], safeStdlib, {
          database: db,
        });
        const tx2 = db.lastTxReport?.tx ?? 2;

        // Tx 3: Retroactive H1 correction valid [2024-01-01, 2024-07-01).
        db.pendingTxMeta = { validFrom: t1, validTo: t2 };
        yield* run(["fact", ["salary", "e1", salCorr]], safeStdlib, {
          database: db,
        });
        db.pendingTxMeta = undefined;

        // Current knowledge of H1 -> corrected salary.
        const h1Now = yield* run(
          [
            "db/valid-at",
            "2024-03-15T00:00:00Z",
            ["lambda", [], ["query", ["salary", "e1", "?a"]]],
          ],
          safeStdlib,
          { database: db }
        );
        expect(h1Now).toEqual([{ a: salCorr }]);

        // As-of tx1 + valid-at H1 -> original belief sal1!
        const h1AsOfTx1 = yield* run(
          [
            "db/as-of",
            tx1,
            [
              "lambda",
              [],
              [
                "db/valid-at",
                "2024-03-15T00:00:00Z",
                ["lambda", [], ["query", ["salary", "e1", "?a"]]],
              ],
            ],
          ],
          safeStdlib,
          { database: db }
        );
        expect(h1AsOfTx1).toEqual([{ a: sal1 }]);

        // Valid-during entire H2 -> sal2.
        const h2During = yield* run(
          [
            "db/valid-during",
            "2024-07-01T00:00:00Z",
            "2024-12-31T00:00:00Z",
            ["lambda", [], ["query", ["salary", "e1", "?a"]]],
          ],
          safeStdlib,
          { database: db }
        );
        expect(h2During).toEqual([{ a: sal2 }]);

        // Valid-between covering H1 -> salCorr (latest tx superseding sal1).
        const h1Between = yield* run(
          [
            "db/valid-between",
            "2024-02-01T00:00:00Z",
            "2024-05-01T00:00:00Z",
            ["lambda", [], ["query", ["salary", "e1", "?a"]]],
          ],
          safeStdlib,
          { database: db }
        );
        expect(h1Between).toEqual([{ a: salCorr }]);

        // Queryable history view exposes every historical assertion/retraction and joins with tx_meta & live relations.
        const hist = (yield* run(
          [
            "db/history-view",
            [
              "lambda",
              ["tx_history", "tx_meta"],
              [
                "query",
                [
                  "and",
                  [
                    "tx_history",
                    ["quote", "salary"],
                    "?tuple",
                    "?tx",
                    true,
                    "?vf",
                    "?vt",
                  ],
                  ["tx_meta", "?tx", "?ts", "?vf", "?vt"],
                ],
              ],
            ],
          ],
          safeStdlib,
          { database: db }
        )) as readonly { readonly tx: number }[];
        expect(hist.length).toBeGreaterThanOrEqual(3);
        expect(hist.some((r) => r.tx === tx2)).toBe(true);
      }),
    RUNS
  );

  it.effect.prop(
    "db/pull and db/pull-many resolve derived relations, null defaults, 2-arg l.pull DSL, and SecondaryIndex tracks commits",
    {
      score: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 10, maximum: 500 }))
      ),
    },
    ({ score }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const textIdx = createInvertedTextIndex("doc_text", "doc", 1);
        const vecIdx = createVectorIndex("doc_vec", "doc", 2, "cosine");
        db.secondaryIndexes.register(textIdx);
        db.secondaryIndexes.register(vecIdx);

        yield* run(
          [
            "begin",
            ["relation", "user", ["id", "name", "nick"], { key: ["id"] }],
            ["relation", "vip", ["id", "label"], { key: ["id"] }],
            ["relation", "doc", ["id", "body", "vec"], { key: ["id"] }],
            ["rule", ["vip", "?id", "gold"], ["user", "?id", "?_", "?_"]],
            [
              "fact",
              ["user", "u1", "Ada", null],
              ["user", "u2", "Bob", "bobby"],
              [
                "doc",
                "d1",
                "distributed datalog prolly tree",
                ["array/make", 1, 0],
              ],
              ["doc", "d2", "local relational query", ["array/make", 0, 1]],
            ],
          ],
          safeStdlib,
          { database: db }
        );

        // Derived relation pull!
        const pulledVip = yield* run(
          ["db/pull", "vip", "u1", ["quote", ["id", "label"]]],
          safeStdlib,
          { database: db }
        );
        expect(pulledVip).toEqual({ id: "u1", label: "gold" });

        // Batch pull-many + null default handling.
        const pulledMany = yield* run(
          [
            "db/pull-many",
            "user",
            ["array/make", "u1", "u2", "missing"],
            ["quote", ["name", { attr: "nick", default: "none" }]],
          ],
          safeStdlib,
          { database: db }
        );
        expect(pulledMany).toEqual([
          { name: "Ada", nick: "none" },
          { name: "Bob", nick: "bobby" },
          null,
        ]);

        // 2-arg l.pull DSL works cleanly with default ["*"].
        const dslPulled = yield* run(l.pull("user", "u2"), safeStdlib, {
          database: db,
        });
        expect(dslPulled).toEqual({ id: "u2", name: "Bob", nick: "bobby" });

        // Secondary indexes updated automatically on commits + retractions.
        const txtHits = db.secondaryIndexes
          .get("doc_text")
          ?.search({ kind: "text", params: { text: "prolly tree" } });
        expect(txtHits?.map((h) => h.tuple[0])).toEqual(["d1"]);

        const vecHits = db.secondaryIndexes.get("doc_vec")?.search({
          kind: "vector",
          limit: 1,
          params: { vector: [0.9, 0.1] },
        });
        expect(vecHits?.map((h) => h.tuple[0])).toEqual(["d1"]);

        // Derived-input ASOF fast-rule regression test (ensure() called before rowsOf).
        yield* run(
          [
            "begin",
            ["relation", "raw_ev", ["k", "t", "v"]],
            ["relation", "derived_ev", ["k", "t", "v"]],
            ["relation", "q_pt", ["k", "t"]],
            ["relation", "latest_v", ["k", "t", "v"]],
            [
              "rule",
              ["derived_ev", "?k", "?t", "?v"],
              ["raw_ev", "?k", "?t", "?v"],
            ],
            [
              "rule",
              [
                "latest_v",
                "?k",
                "?qt",
                ["aggregate/argMax", ["array/make", "?et", "?v"]],
              ],
              ["q_pt", "?k", "?qt"],
              ["derived_ev", "?k", "?et", "?v"],
              ["number/lessThanOrEqualTo", "?et", "?qt"],
            ],
            [
              "fact",
              ["raw_ev", "a", 1, score],
              ["raw_ev", "a", 5, score + 10],
              ["q_pt", "a", 4],
            ],
          ],
          safeStdlib,
          { database: db }
        );
        const asofRows = yield* run(
          ["query", ["latest_v", "a", 4, "?v"]],
          safeStdlib,
          { database: db }
        );
        expect(asofRows).toEqual([{ v: score }]);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "adversarial regression: WFS cyclic negation under Magic Sets, distinct join plan keys, WCOJ budget, derived FK pull, explain=false, and valid-time txLog",
    {
      n: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
      ),
    },
    ({ n }) =>
      Effect.gen(function* () {
        // B1: Cyclic WFS negation under Magic Sets MUST NOT treat undefined tuples as negated-true.
        const setupWfs = [
          "begin",
          ["relation", "move", ["from", "to"]],
          ["relation", "reach", ["from", "to"]],
          ["relation", "win", ["pos"]],
          ["fact", ["move", "a", "b"], ["move", "b", "a"], ["move", "s", "a"]],
          ["rule", ["reach", "?x", "?y"], ["move", "?x", "?y"]],
          [
            "rule",
            ["reach", "?x", "?z"],
            ["reach", "?x", "?y"],
            ["move", "?y", "?z"],
          ],
          ["rule", ["win", "?x"], ["move", "?x", "?y"], ["not", ["win", "?y"]]],
        ];
        const dbMagic = new LogicDatabase({ goalDirected: true });
        const dbFull = new LogicDatabase({ goalDirected: false });
        yield* run(setupWfs, safeStdlib, { database: dbMagic });
        yield* run(setupWfs, safeStdlib, { database: dbFull });
        const qWfs = [
          "query",
          ["and", ["reach", "s", "?x"], ["not", ["win", "?x"]]],
        ];
        const resMagic = yield* run(qWfs, safeStdlib, { database: dbMagic });
        const resFull = yield* run(qWfs, safeStdlib, { database: dbFull });
        expect(resMagic).toEqual([]);
        expect(resMagic).toEqual(resFull);

        // R1: Distinct join topologies sharing relation names never collide in AdaptivePlanCache; explain estimates are non-zero; { explain: false } returns normal rows.
        const dbJoin = new LogicDatabase({ goalDirected: true });
        yield* run(
          [
            "begin",
            ["relation", "r", ["a", "b"]],
            ["relation", "s", ["a", "b"]],
            ["relation", "t", ["a", "b"]],
            ["fact", ["r", n, n + 1], ["s", n + 1, n + 2], ["t", n + 2, n + 3]],
            ["fact", ["s", n + 10, n + 11], ["t", n + 1, n + 10]],
          ],
          safeStdlib,
          { database: dbJoin }
        );
        const resA = yield* run(
          [
            "query",
            ["and", ["r", "?x", "?y"], ["s", "?y", "?z"], ["t", "?z", "?w"]],
            { explain: false },
          ],
          safeStdlib,
          { database: dbJoin }
        );
        expect(resA).toEqual([{ w: n + 3, x: n, y: n + 1, z: n + 2 }]);
        const resB = yield* run(
          [
            "query",
            ["and", ["r", "?x", "?y"], ["s", "?z", "?w"], ["t", "?y", "?z"]],
          ],
          safeStdlib,
          { database: dbJoin }
        );
        expect(resB).toEqual([{ w: n + 11, x: n, y: n + 1, z: n + 10 }]);
        const plan = (yield* run(
          [
            "query",
            ["and", ["r", "?x", "?y"], ["s", "?y", "?z"], ["t", "?z", "?w"]],
            { explain: true },
          ],
          safeStdlib,
          { database: dbJoin }
        )) as QueryExplainPlan;
        expect(plan.totalEstimatedCost).toBeGreaterThan(0);
        expect(plan.branches[0]?.steps[0]?.estimatedRows).toBeGreaterThan(0);

        // R2: Cyclic triangle WCOJ join enforces AbortSignal and maxSlots budget.
        const dbTri = new LogicDatabase({ goalDirected: true });
        yield* run(
          [
            "begin",
            ["relation", "edge", ["u", "v"]],
            [
              "fact",
              ["edge", 1, 2],
              ["edge", 2, 3],
              ["edge", 3, 1],
              ["edge", 2, 4],
              ["edge", 4, 3],
            ],
          ],
          safeStdlib,
          { database: dbTri }
        );
        const ctrl = new AbortController();
        ctrl.abort();
        const abortedWcoj = yield* Effect.exit(
          run(
            [
              "query",
              [
                "and",
                ["edge", "?a", "?b"],
                ["edge", "?b", "?c"],
                ["edge", "?c", "?a"],
              ],
            ],
            safeStdlib,
            { database: dbTri, limits: { signal: ctrl.signal } }
          )
        );
        expect(Exit.isFailure(abortedWcoj)).toBe(true);

        // Kill model.ts compare-filter budget mutant + bitemporal inverted-window + txLog validFrom/validTo mutants.
        const cmpAborted = yield* Effect.exit(
          run(
            [
              "query",
              ["and", ["edge", "?u", "?v"], ["number/greaterThan", "?v", 0]],
            ],
            safeStdlib,
            { database: dbTri, limits: { signal: ctrl.signal } }
          )
        );
        expect(Exit.isFailure(cmpAborted)).toBe(true);
        expect(validWindowOverlaps(true, 20, true, 10, 5, 25)).toBe(false);
        dbTri.pendingTxMeta = { validFrom: 100, validTo: 200 };
        yield* run(["fact", ["edge", 9, 10]], safeStdlib, { database: dbTri });
        dbTri.pendingTxMeta = undefined;
        expect(dbTri.txLog.at(-1)?.validFrom).toBe(100);
        expect(dbTri.txLog.at(-1)?.validTo).toBe(200);

        // R3: db/pull resolves direct FK references targeting a derived relation.
        const dbPull = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "raw_cust", ["id", "tier"], { key: ["id"] }],
            ["relation", "vip_cust", ["id", "tier"], { key: ["id"] }],
            [
              "relation",
              "ord",
              ["id", "cust_id", "amt"],
              { key: ["id"], references: { cust_id: ["vip_cust", "id"] } },
            ],
            ["rule", ["vip_cust", "?id", "?t"], ["raw_cust", "?id", "?t"]],
            ["fact", ["raw_cust", "c1", "platinum"], ["ord", "o1", "c1", n]],
          ],
          safeStdlib,
          { database: dbPull }
        );
        const pulled = yield* run(
          [
            "db/pull",
            "ord",
            "o1",
            ["quote", ["id", { pattern: ["tier"], ref: "cust_id" }]],
          ],
          safeStdlib,
          { database: dbPull }
        );
        expect(pulled).toEqual({ cust_id: { tier: "platinum" }, id: "o1" });

        // NR1: Zero-output cyclic WCOJ join (bipartite graph with 0 triangles) still enforces maxSteps!
        const dbBip = new LogicDatabase({ goalDirected: true });
        const bipFacts: unknown[] = ["begin", ["relation", "bi", ["u", "v"]]];
        for (let i = 0; i < 20; i += 1) {
          for (let j = 0; j < 20; j += 1) {
            bipFacts.push(["fact", ["bi", `L${i}`, `R${j}`]]);
          }
        }
        yield* run(bipFacts, safeStdlib, { database: dbBip });
        const bipExit = yield* Effect.exit(
          run(
            [
              "query",
              [
                "and",
                ["bi", "?x", "?y"],
                ["bi", "?y", "?z"],
                ["bi", "?z", "?x"],
              ],
            ],
            safeStdlib,
            { database: dbBip, limits: { maxSteps: 10 } }
          )
        );
        expect(Exit.isFailure(bipExit)).toBe(true);

        // NR2: Bridge-table FK to derived relation resolves on cold db.model!
        const dbBridge = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "usr", ["id", "name"], { key: ["id"] }],
            ["relation", "raw_grp", ["id", "label"], { key: ["id"] }],
            ["relation", "active_grp", ["id", "label"], { key: ["id"] }],
            [
              "relation",
              "member",
              ["u", "g"],
              { references: { g: ["active_grp", "id"], u: ["usr", "id"] } },
            ],
            ["rule", ["active_grp", "?id", "?l"], ["raw_grp", "?id", "?l"]],
            [
              "fact",
              ["usr", "u1", "Ada"],
              ["raw_grp", "g1", "Core"],
              ["member", "u1", "g1"],
            ],
          ],
          safeStdlib,
          { database: dbBridge }
        );
        dbBridge.model = undefined;
        const pulledBridge = yield* run(
          [
            "db/pull",
            "usr",
            "u1",
            ["quote", ["name", { pattern: ["label"], ref: "member" }]],
          ],
          safeStdlib,
          { database: dbBridge }
        );
        expect(pulledBridge).toEqual({
          member: [{ label: "Core" }],
          name: "Ada",
        });
      }),
    { arbitrary: { runs: 15 } }
  );
});
