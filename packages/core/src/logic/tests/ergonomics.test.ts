import { describe, expect, it } from "@effect/vitest";
import { Effect, Exit, Schema } from "effect";
import { lint } from "@/analysis/lint";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { stdlib } from "@/modules";

const smallInt = Schema.Int.check(
  Schema.isBetween({ maximum: 20, minimum: 1 })
);
const relNameArb = Schema.Literals(["totals", "counts", "metrics", "batches"]);
const countAggArb = Schema.Literals(["aggregate/count"]);

describe("ergonomics: query in assuming, mixed-aggregate lint, cross-module suggestions, and refines arity", () => {
  it.effect.prop(
    "query inside assuming evaluates against hypothetical facts without mutating the live database",
    {
      edges: Schema.Array(Schema.Tuple([smallInt, smallInt])).check(
        Schema.isMaxLength(8)
      ),
      extra: Schema.Tuple([smallInt, smallInt]),
      limit: Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: 1 })),
    },
    ({ edges, extra, limit }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const prog = [
          "begin",
          ["relation", "edge", ["from", "to"]],
          ...(edges.length > 0
            ? [["fact", ...edges.map(([a, b]) => ["edge", a, b])]]
            : []),
          {
            before: ["query", ["edge", "?a", "?b"], { order: ["?a", "?b"] }],
            hypFind: [
              "assuming",
              ["fact", ["edge", extra[0], extra[1]]],
              ["find", ["array/make", "?a", "?b"], ["edge", "?a", "?b"]],
            ],
            hypQuery: [
              "assuming",
              ["fact", ["edge", extra[0], extra[1]]],
              ["query", ["edge", "?a", "?b"], { limit, order: ["?a", "?b"] }],
            ],
            after: ["query", ["edge", "?a", "?b"], { order: ["?a", "?b"] }],
          },
        ];
        const res = (yield* run(prog as never, stdlib, { database: db })) as {
          readonly after: readonly Record<string, number>[];
          readonly before: readonly Record<string, number>[];
          readonly hypFind: readonly (readonly [number, number])[];
          readonly hypQuery: readonly Record<string, number>[];
        };
        expect(res.after).toEqual(res.before);
        const expected = res.hypFind
          .slice(0, limit)
          .map(([a, b]) => ({ a, b }));
        expect(res.hypQuery).toEqual(expected);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "lint warns when a relation mixes aggregate/count with a plain fallback rule, while allowing aggregate/sum candidates, separated helpers, and lattice recursion",
    {
      agg: countAggArb,
      rel: relNameArb,
    },
    ({ agg, rel }) =>
      Effect.gen(function* () {
        const mixedProgram = [
          "begin",
          ["relation", "item", ["g", "v"]],
          ["relation", rel, ["g", "out"]],
          ["rule", [rel, "?g", 0], ["item", "?g", "?_"]],
          ["rule", [rel, "?g", [agg, "?v"]], ["item", "?g", "?v"]],
        ];
        const mixedWarnings = yield* lint(mixedProgram);
        expect(
          mixedWarnings.some((w) =>
            w.warning.includes(`Relation "${rel}" mixes an aggregating rule`)
          )
        ).toBe(true);

        const sumCandidateProgram = [
          "begin",
          ["relation", "sale", ["g", "v"]],
          ["relation", "refund", ["g", "v"]],
          ["relation", rel, ["g", "out"]],
          ["rule", [rel, "?g", ["aggregate/sum", "?v"]], ["sale", "?g", "?v"]],
          ["rule", [rel, "?g", "?v"], ["refund", "?g", "?v"]],
        ];
        const sumWarnings = yield* lint(sumCandidateProgram);
        expect(
          sumWarnings.some((w) =>
            w.warning.includes("mixes an aggregating rule")
          )
        ).toBe(false);

        const separatedProgram = [
          "begin",
          ["relation", "item", ["g", "v"]],
          ["relation", `${rel}_raw`, ["g", "out"]],
          ["relation", rel, ["g", "out"]],
          ["rule", [`${rel}_raw`, "?g", [agg, "?v"]], ["item", "?g", "?v"]],
          ["rule", [rel, "?g", "?n"], [`${rel}_raw`, "?g", "?n"]],
        ];
        const separatedWarnings = yield* lint(separatedProgram);
        expect(
          separatedWarnings.some((w) =>
            w.warning.includes("mixes an aggregating rule")
          )
        ).toBe(false);

        const latticeProgram = [
          "begin",
          ["relation", "start", ["x"]],
          ["relation", "edge", ["a", "b", "w"]],
          ["relation", rel, ["x", "d"], { key: "x" }],
          ["rule", [rel, "?x", 0], ["start", "?x"]],
          [
            "rule",
            [rel, "?y", ["aggregate/min", ["number/add", "?d", "?w"]]],
            [rel, "?x", "?d"],
            ["edge", "?x", "?y", "?w"],
          ],
        ];
        const latticeWarnings = yield* lint(latticeProgram);
        expect(
          latticeWarnings.some((w) =>
            w.warning.includes("mixes an aggregating rule")
          )
        ).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );

  const expectedCrossModule: Readonly<Record<string, string>> = {
    "array/split": "string/split",
    "object/trim": "string/trim",
    "value/to-string": "number/toString",
  };

  it.effect.prop(
    "unknown symbols in known modules receive cross-module suffix suggestions while unknown-prefix strings remain plain values",
    {
      badName: Schema.Literals([
        "value/to-string",
        "array/split",
        "object/trim",
      ]),
      unknownPrefix: Schema.Literals(["foo/bar", "acme/widget", "x/y-z"]),
    },
    ({ badName, unknownPrefix }) =>
      Effect.gen(function* () {
        const plain = yield* run(unknownPrefix as never, stdlib);
        expect(plain).toBe(unknownPrefix);

        const exit = yield* Effect.exit(run(badName as never, stdlib));
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) {
          const msg = String(exit.cause);
          expect(msg).toContain(expectedCrossModule[badName]);
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "proof/refines validates step lambda arity upfront with an explicit signature message",
    {
      wrongArity: Schema.Literals([1, 3, 4]),
    },
    ({ wrongArity }) =>
      Effect.gen(function* () {
        const params = Array.from({ length: wrongArity }, (_, i) => `p${i}`);
        const program = [
          "proof/refines",
          {
            abstract: {
              actions: ["quote", ["inc"]],
              init: ["quote", [0]],
              step: ["lambda", ["s", "a"], ["number/add", "s", 1]],
            },
            concrete: {
              actions: ["quote", ["inc"]],
              init: ["quote", [0]],
              step: ["lambda", params, 1],
            },
            map: ["lambda", ["s"], "s"],
          },
        ];
        const exit = yield* Effect.exit(
          run(program as never, stdlib, { database: new LogicDatabase() })
        );
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) {
          const msg = String(exit.cause);
          expect(msg).toContain(
            "expects a 2-argument (state, action) step function"
          );
          expect(msg).toContain(`taking ${wrongArity} argument(s)`);
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});
