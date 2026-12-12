/**
 * User-defined relation merge lambdas with automatic solver ACI certification.
 *
 * When a keyed relation declares `merge: { col: ["lambda", ["a", "b"], ...] }`,
 * Lion's symbolic solver checks whether the merge lambda satisfies the
 * join-semilattice laws (associativity, commutativity, idempotence). Certified
 * ACI merges unlock CALM coordination-free confluence and monotone recursion;
 * uncertified merges still combine rows canonically but are classified as
 * coordinated and cannot recurse.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { analyzeCalm } from "@/logic/calm-analysis";
import { LogicDatabase } from "@/logic/database";
import { loadDatabase, saveDatabase } from "@/logic/snapshot";
import { stdlib } from "@/modules";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const intList = Arbitrary.schema(
  Schema.Array(
    Schema.Int.check(Schema.isBetween({ minimum: -20, maximum: 20 }))
  ).check(Schema.isMinLength(1), Schema.isMaxLength(6))
);

const MAX_LAMBDA = [
  "lambda",
  ["a", "b"],
  ["cond", [["number/greaterThan", "a", "b"], "a"], ["else", "b"]],
];

const CLOCK_MERGE_ACI = [
  "lambda",
  [
    ["a", "Clock"],
    ["b", "Clock"],
  ],
  [
    "cond",
    [
      [
        "number/greaterThan",
        ["object/get", "a", "epoch"],
        ["object/get", "b", "epoch"],
      ],
      "a",
    ],
    [
      [
        "number/lessThan",
        ["object/get", "a", "epoch"],
        ["object/get", "b", "epoch"],
      ],
      "b",
    ],
    [
      [
        "number/greaterThan",
        ["object/get", "a", "val"],
        ["object/get", "b", "val"],
      ],
      "a",
    ],
    ["else", "b"],
  ],
  "Clock",
];

const CLOCK_MERGE_BROKEN = [
  "lambda",
  [
    ["a", "Clock"],
    ["b", "Clock"],
  ],
  [
    "cond",
    [
      [
        "number/greaterThan",
        ["object/get", "a", "epoch"],
        ["object/get", "b", "epoch"],
      ],
      "a",
    ],
    ["else", "b"],
  ],
  "Clock",
];

describe("solver-certified custom merge lambdas", () => {
  it.effect.prop(
    "certified numeric ACI merge agrees with aggregate/max in any order, recurses, and is CALM-confluent",
    { values: intList },
    ({ values }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const facts = values.map((v) => ["best", "k", v]);
        const reversed = [...facts].reverse();
        const forward = yield* run(
          [
            "begin",
            [
              "relation",
              "best",
              ["k", "v"],
              { key: "k", merge: { v: MAX_LAMBDA } },
            ],
            ["fact", ...facts],
            ["find", "?v", ["best", "k", "?v"]],
          ],
          stdlib,
          { database: db }
        );
        const backward = yield* run(
          [
            "begin",
            [
              "relation",
              "best",
              ["k", "v"],
              { key: "k", merge: { v: MAX_LAMBDA } },
            ],
            ["fact", ...reversed],
            ["find", "?v", ["best", "k", "?v"]],
          ],
          stdlib
        );
        const expected = Math.max(...values);
        expect(forward).toEqual([expected]);
        expect(backward).toEqual([expected]);

        const calm = analyzeCalm(db);
        expect(calm.confluentRelations).toContain("best");
        expect(calm.coordinationFree).toBe(true);
      })
  );

  it.effect.prop(
    "certified ACI custom merge supports monotone recursion in Datalog rules",
    { w1: int(1, 5), w2: int(1, 5), w3: int(1, 5) },
    ({ w1, w2, w3 }) =>
      Effect.gen(function* () {
        const minLambda = [
          "lambda",
          ["a", "b"],
          ["cond", [["number/lessThan", "a", "b"], "a"], ["else", "b"]],
        ];
        const result = yield* run(
          [
            "begin",
            ["relation", "edge", ["from", "to", "w"]],
            [
              "relation",
              "dist",
              ["node", "d"],
              { key: "node", merge: { d: minLambda } },
            ],
            [
              "fact",
              ["edge", "a", "b", w1],
              ["edge", "b", "c", w2],
              ["edge", "a", "c", w3],
              ["dist", "a", 0],
            ],
            [
              "rule",
              ["dist", "?to", ["number/add", "?d", "?w"]],
              ["dist", "?from", "?d"],
              ["edge", "?from", "?to", "?w"],
            ],
            ["find", "?d", ["dist", "c", "?d"]],
          ],
          stdlib
        );
        expect(result).toEqual([Math.min(w3, w1 + w2)]);
      })
  );

  it.effect.prop(
    "contracted record CRDT merge is solver-certified ACI, converges under reordering, and round-trips snapshots",
    {
      e1: int(0, 5),
      e2: int(0, 5),
      v1: int(-10, 10),
      v2: int(-10, 10),
    },
    ({ e1, e2, v1, v2 }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const r1 = { epoch: e1, val: v1 };
        const r2 = { epoch: e2, val: v2 };
        const answer = yield* run(
          [
            "begin",
            [
              "schema",
              "Clock",
              { epoch: "value/integer?", val: "value/integer?" },
            ],
            [
              "relation",
              "reg",
              ["k", "state"],
              { key: "k", merge: { state: CLOCK_MERGE_ACI } },
            ],
            ["fact", ["reg", "x", ["quote", r1]], ["reg", "x", ["quote", r2]]],
            ["find", "?s", ["reg", "x", "?s"]],
          ],
          stdlib,
          { database: db }
        );
        const winner = e1 > e2 || (e1 === e2 && v1 >= v2) ? r1 : r2;
        expect(answer).toEqual([winner]);
        expect(analyzeCalm(db).confluentRelations).toContain("reg");

        // Snapshot round-trip preserves the custom merge and rows.
        const saved = yield* saveDatabase(db);
        const restored = yield* loadDatabase(saved, stdlib);
        const restoredAnswer = yield* run(
          ["find", "?s", ["reg", "x", "?s"]],
          stdlib,
          { database: restored }
        );
        expect(restoredAnswer).toEqual([winner]);
        expect(analyzeCalm(restored).confluentRelations).toContain("reg");
      })
  );

  it.effect.prop(
    "non-ACI custom merges are rejected from CALM confluence and blocked in recursion",
    { a: int(1, 10), b: int(1, 10) },
    ({ a, b }) =>
      Effect.gen(function* () {
        // 1. Broken LWW clock merge without tie-breaker fails commutativity.
        const brokenDb = new LogicDatabase();
        yield* run(
          [
            "begin",
            [
              "schema",
              "Clock",
              { epoch: "value/integer?", val: "value/integer?" },
            ],
            [
              "relation",
              "reg",
              ["k", "state"],
              { key: "k", merge: { state: CLOCK_MERGE_BROKEN } },
            ],
          ],
          stdlib,
          { database: brokenDb }
        );
        expect(analyzeCalm(brokenDb).coordinatedRelations).toContain("reg");

        // 2. Non-idempotent addition merge agrees with sum non-recursively, but is coordinated.
        // Use distinct input rows (`a` and `b`) derived by a rule so equal values still contribute twice.
        const sumDb = new LogicDatabase();
        const summed = yield* run(
          [
            "begin",
            ["relation", "item", ["id", "n"]],
            [
              "relation",
              "total",
              ["k", "n"],
              {
                key: "k",
                merge: {
                  n: ["lambda", ["x", "y"], ["number/add", "x", "y"]],
                },
              },
            ],
            ["fact", ["item", 1, a], ["item", 2, b]],
            ["rule", ["total", "k", "?n"], ["item", "?_", "?n"]],
            ["find", "?n", ["total", "k", "?n"]],
          ],
          stdlib,
          { database: sumDb }
        );
        expect(summed).toEqual([a + b]);
        expect(analyzeCalm(sumDb).coordinatedRelations).toContain("total");

        // 3. Recursion through non-ACI merge is rejected.
        const recursive = yield* Effect.exit(
          run(
            [
              "begin",
              ["relation", "step", ["x", "y"]],
              [
                "relation",
                "acc",
                ["k", "n"],
                {
                  key: "k",
                  merge: {
                    n: ["lambda", ["x", "y"], ["number/add", "x", "y"]],
                  },
                },
              ],
              ["fact", ["step", "a", "b"], ["acc", "a", a]],
              [
                "rule",
                ["acc", "?y", "?n"],
                ["acc", "?x", "?n"],
                ["step", "?x", "?y"],
              ],
            ],
            stdlib
          )
        );
        expect(recursive._tag).toBe("Failure");
      })
  );
});
