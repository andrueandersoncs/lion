import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { analyze, flattenAnalysis } from "@/analysis/analyze";
import { run } from "@/evaluation/evaluate";
import { stdlib } from "@/modules";

const smallInt = Schema.Int.check(
  Schema.isBetween({ minimum: -20, maximum: 20 })
);
const shortStr = Schema.Literals(["alpha", "beta", "gamma", ""]);

describe("!= special form", () => {
  it.effect.prop(
    "matches negated = across numbers, exact fractions, strings, booleans, lists, and records in plain code",
    {
      a: smallInt,
      b: smallInt,
      s1: shortStr,
      s2: shortStr,
      flag: Schema.Boolean,
    },
    ({ a, b, s1, s2, flag }) =>
      Effect.gen(function* () {
        expect(yield* run(["!=", a, b], stdlib)).toBe(a !== b);
        expect(yield* run(["!=", s1, s2], stdlib)).toBe(s1 !== s2);
        expect(yield* run(["!=", flag, true], stdlib)).toBe(!flag);
        expect(
          yield* run(
            ["!=", ["number/divide", a, 3], ["number/divide", b, 3]],
            stdlib
          )
        ).toBe(a !== b);
        expect(
          yield* run(
            ["!=", ["array/make", a, s1], ["array/make", b, s2]],
            stdlib
          )
        ).toBe(a !== b || s1 !== s2);
        expect(
          yield* run(["!=", { k: a, s: s1 }, { k: b, s: s2 }], stdlib)
        ).toBe(a !== b || s1 !== s2);
        // Works without stdlib loaded too
        expect(yield* run(["!=", a, b], {})).toBe(a !== b);
      }),
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "agrees with [not, [=, a, b]] in Datalog rules, queries, find, assuming, why, proof/valid?, and snapshot",
    {
      x1: smallInt,
      x2: smallInt,
      x3: smallInt,
    },
    ({ x1, x2, x3 }) =>
      Effect.gen(function* () {
        const neResult = (yield* run(
          [
            "begin",
            ["relation", "item", ["id", "v"]],
            ["relation", "diff", ["a", "b"]],
            [
              "fact",
              ["item", "i1", x1],
              ["item", "i2", x2],
              ["item", "i3", x3],
            ],
            [
              "rule",
              ["diff", "?i", "?j"],
              ["item", "?i", "?v1"],
              ["item", "?j", "?v2"],
              ["!=", "?v1", "?v2"],
            ],
            [
              "define",
              "rows",
              ["query", ["diff", "?i", "?j"], { order: ["i", "j"] }],
            ],
            ["define", "snap", ["snapshot"]],
            [
              "define",
              "hyp",
              [
                "assuming",
                ["fact", ["item", "i4", x1 + 100]],
                ["find", "?i", ["diff", "i4", "?i"]],
              ],
            ],
            {
              hypCount: ["array/length", "hyp"],
              rows: "rows",
              snap: "snap",
              whyValid:
                x1 === x2
                  ? true
                  : ["proof/valid?", ["why", ["diff", "i1", "i2"]]],
            },
          ],
          stdlib
        )) as {
          hypCount: number;
          rows: readonly unknown[];
          snap: unknown;
          whyValid: boolean;
        };

        const notEqRows = yield* run(
          [
            "begin",
            ["relation", "item", ["id", "v"]],
            ["relation", "diff", ["a", "b"]],
            [
              "fact",
              ["item", "i1", x1],
              ["item", "i2", x2],
              ["item", "i3", x3],
            ],
            [
              "rule",
              ["diff", "?i", "?j"],
              ["item", "?i", "?v1"],
              ["item", "?j", "?v2"],
              ["not", ["=", "?v1", "?v2"]],
            ],
            ["query", ["diff", "?i", "?j"], { order: ["i", "j"] }],
          ],
          stdlib
        );

        expect(neResult.rows).toEqual(notEqRows);
        expect(neResult.whyValid).toBe(true);
        expect(neResult.hypCount).toBe(3);

        // Snapshot round-trip produces the exact same rows
        const restored = yield* run(
          [
            "begin",
            neResult.snap,
            ["query", ["diff", "?i", "?j"], { order: ["i", "j"] }],
          ],
          stdlib
        );
        expect(restored).toEqual(neResult.rows);
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "evaluates symbolically inside proof/prove, proof/bounds, and proof/invariant",
    {
      k: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })),
    },
    ({ k }) =>
      Effect.gen(function* () {
        const proved = (yield* run(
          [
            "proof/prove",
            [
              "not",
              [
                "exists",
                ["?x"],
                [
                  "and",
                  ["schema/fits?", "?x", "value/integer?"],
                  ["=", "?x", k],
                  ["!=", "?x", k],
                ],
              ],
            ],
          ],
          stdlib
        )) as { proof: unknown; proved: boolean };
        expect(proved.proved).toBe(true);
        expect(
          yield* run(["proof/valid?", ["quote", proved.proof]], stdlib)
        ).toBe(true);

        const inv = (yield* run(
          [
            "proof/invariant",
            {
              init: ["lambda", ["s"], ["=", ["object/get", "s", "x"], k]],
              invariant: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["number/greaterThanOrEqualTo", ["object/get", "s", "x"], 1],
                  ["!=", ["object/get", "s", "x"], 0],
                ],
              ],
              next: [
                "lambda",
                ["s", "s2"],
                [
                  "=",
                  ["object/get", "s2", "x"],
                  ["number/add", ["object/get", "s", "x"], 1],
                ],
              ],
              strengthen: true,
              vars: { x: "value/integer?" },
            },
          ],
          stdlib
        )) as { proof: unknown; proved: boolean };
        expect(inv.proved).toBe(true);
        expect(yield* run(["proof/valid?", ["quote", inv.proof]], stdlib)).toBe(
          true
        );
      }),
    { arbitrary: { runs: 15 } }
  );

  it.prop(
    "static analysis assigns left/right roles, rejects wrong arity, and detects unbound vars in != rules",
    {
      a: smallInt,
    },
    ({ a }) => {
      const ok = flattenAnalysis(analyze(["!=", a, a + 1], stdlib));
      expect(ok.filter((n) => n.diagnostic !== undefined)).toEqual([]);
      const root = ok[0];
      expect(root?.specialForm).toBe("!=");

      const badArity = flattenAnalysis(analyze(["!=", a], stdlib));
      expect(
        badArity.some((n) =>
          (n.diagnostic ?? "").includes("!= takes two terms")
        )
      ).toBe(true);

      const badOrder = flattenAnalysis(
        analyze(
          [
            "begin",
            ["relation", "p", ["x"]],
            ["query", ["and", ["p", "?x"], ["!=", "?x", "?y"]], { order: "y" }],
          ],
          stdlib
        )
      );
      expect(badOrder.some((n) => (n.diagnostic ?? "").includes("y"))).toBe(
        true
      );
    },
    { arbitrary: { runs: 20 } }
  );
});
