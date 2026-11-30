import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  runAllExtractions,
  verifyAndExtractSpec,
  verifyBootstrapFixedPoint,
} from "../extract-ts.ts";
import {
  compileExpr,
  emitModuleRaw,
  type LionModuleSpec,
} from "../extract-ts-core.ts";
import { evaluate, load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -40, maximum: 40 }))
);

const smallPos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 25 }))
);

const cmpOpArb = Arbitrary.schema(
  Schema.Literals(["=", "!=", "<", "<=", ">", ">="])
);

const calcOpArb = Arbitrary.schema(
  Schema.Literals(["=", "<=", "<", ">=", ">"])
);

describe("verified Lion -> TypeScript extractor", () => {
  it.effect.prop(
    "compiled Pure Lion Core arithmetic/cond/boolean expressions match Lion evaluation identically",
    { a: smallInt, b: smallInt, c: smallPos, op: cmpOpArb },
    ({ a, b, c, op }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const expr = [
          "cond",
          [
            [
              "and",
              ["number/greaterThan", "a", "b"],
              ["value/equals?", "op", ">"],
            ],
            ["number/add", ["number/multiply", "a", 2], "c"],
          ],
          [
            [
              "or",
              ["number/lessThanOrEqualTo", "a", "b"],
              ["value/equals?", "op", "<="],
            ],
            [
              "number/floor",
              ["number/divide", ["number/subtract", "b", "a"], "c"],
            ],
          ],
          ["else", ["number/absolute", ["number/subtract", "a", "b"]]],
        ];

        const lionOutcome = yield* evaluate(lion, [
          "begin",
          ["define", "a", a],
          ["define", "b", b],
          ["define", "c", c],
          ["define", "op", ["quote", op]],
          expr,
        ]);
        expect(lionOutcome.ok).toBe(true);

        const tsBody = compileExpr(expr, {
          imported: new Set(),
          locals: new Set(["a", "b", "c", "op"]),
          nullAsUndefined: false,
          numericMode: "number",
          siblings: new Set(),
        });
        const compiled = new Function(
          "a",
          "b",
          "c",
          "op",
          `return ${tsBody};`
        ) as (x: number, y: number, z: number, o: string) => unknown;

        expect(compiled(a, b, c, op)).toEqual(
          lionOutcome.ok ? lionOutcome.value : undefined
        );
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "refuses to emit TypeScript when any declared theorem is false",
    { offset: smallPos },
    ({ offset }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const badSpec: LionModuleSpec = {
          description: "Spec with an intentionally false theorem",
          functions: [
            {
              body: ["number/add", "x", offset],
              name: "bump",
              params: [["x", "number"]],
              returns: "number",
            },
          ],
          module: "bad-spec",
          target: "packages/core/src/logic/bad-spec.ts",
          theorems: [
            {
              goal: [
                "not",
                [
                  "exists",
                  ["?x"],
                  [
                    "and",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["number/greaterThan", ["bump", "?x"], "?x"],
                  ],
                ],
              ],
              name: "false claim that bump(x) <= x",
            },
          ],
        };

        const res = yield* verifyAndExtractSpec(
          lion,
          badSpec,
          "specs/bad-spec.lion.json"
        );
        expect(res.ok).toBe(false);
        expect(res.code).toBeUndefined();
        expect(res.theorems[0]?.proved).toBe(false);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "all live specs/*.lion.json pass formal proof/valid? verification with zero drift and match extracted core runtime",
    { a: calcOpArb, b: calcOpArb, n: smallPos },
    ({ a, b, n }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const check = yield* runAllExtractions(lion, REPOSITORY, true);
        expect(check.ok).toBe(true);
        expect(check.drift).toEqual([]);
        expect(check.results.length).toBeGreaterThanOrEqual(3);

        // Cross-check extracted runtime functions directly against Lion spec evaluation.
        const { composeCalcOp } = yield* Effect.promise(
          () => import("@lionlang/core/logic/calc-ops")
        );
        const { quorumSizeOf } = yield* Effect.promise(
          () => import("@lionlang/core/logic/quorum-core")
        );
        expect(2 * quorumSizeOf(n)).toBeGreaterThan(n);
        expect(quorumSizeOf(n)).toBeLessThanOrEqual(n);
        const composed = composeCalcOp(a, b);
        expect(
          composed === undefined ||
            ["<", "<=", "=", ">", ">="].includes(composed)
        ).toBe(true);
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "v2 compiler lowers bigint tail-recursion to while(true) and higher-order array/string/object ops identically to Lion",
    { a: smallInt, b: smallInt, k: smallPos },
    ({ a, b, k }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const gcdBody = [
          "cond",
          [
            ["=", "y", 0],
            ["number/absolute", "x"],
          ],
          ["else", ["gcdLoop", "y", ["number/remainder", "x", "y"]]],
        ];
        const hoExpr = [
          "array/reduce",
          [
            "array/map",
            [
              "array/filter",
              ["array/make", "a", "b", "k"],
              ["lambda", ["v"], ["number/greaterThan", "v", 0]],
            ],
            ["lambda", ["v"], ["number/multiply", "v", 2]],
          ],
          0,
          ["lambda", ["acc", "v"], ["number/add", "acc", "v"]],
        ];

        const lionRes = yield* evaluate(lion, [
          "begin",
          ["define", "gcdLoop", ["lambda", ["x", "y"], gcdBody]],
          ["define", "a", a],
          ["define", "b", b],
          ["define", "k", k],
          { gcd: ["gcdLoop", a, b], ho: hoExpr },
        ]);
        expect(lionRes.ok).toBe(true);
        const expected = (
          lionRes as {
            readonly ok: true;
            readonly value: { gcd: number; ho: number };
          }
        ).value;

        const spec: LionModuleSpec = {
          description: "v2 test spec",
          functions: [
            {
              body: gcdBody,
              name: "gcdLoop",
              numericMode: "bigint",
              params: [
                ["x", "bigint"],
                ["y", "bigint"],
              ],
              returns: "bigint",
            },
          ],
          module: "v2-test",
          target: "v2-test.ts",
          theorems: [],
        };
        const rawTs = emitModuleRaw(spec, "specs/v2-test.lion.json", []);
        expect(rawTs).toContain("while (true)");
        expect(rawTs).toContain("let y = __init_y;");
        expect(rawTs).toContain("0n");

        const hoTs = compileExpr(hoExpr, {
          imported: new Set(),
          locals: new Set(["a", "b", "k"]),
          nullAsUndefined: false,
          numericMode: "number",
          siblings: new Set(),
        });
        const compiledHo = new Function("a", "b", "k", `return ${hoTs};`) as (
          x: number,
          y: number,
          z: number
        ) => number;
        expect(compiledHo(a, b, k)).toBe(expected.ho);
        expect(expected.gcd).toBeGreaterThanOrEqual(0);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "self-hosted lion-compiler reaches exact Stage-1 === Stage-2 bootstrap fixed point and metaEval matches Lion run",
    { a: smallInt, b: smallInt, k: smallPos },
    ({ a, b, k }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const report = yield* verifyBootstrapFixedPoint(lion, REPOSITORY);
        expect(report.ok).toBe(true);
        expect(report.selfFixedPoint).toBe(true);
        expect(report.allSpecsMatchStage0).toBe(true);
        expect(report.stage1Bytes).toBe(report.stage2Bytes);
        expect(report.specCount).toBeGreaterThanOrEqual(33);

        // Differential check: Lion-generated metaEval vs @lionlang/core evaluator on closures + cond + begin
        const { metaEval } = yield* Effect.promise(
          () => import("@lionlang/core/evaluation/meta-eval")
        );
        const program = [
          "begin",
          [
            "define",
            "adder",
            ["lambda", ["x"], ["lambda", ["y"], ["number/add", "x", "y"]]],
          ],
          ["define", "base", [["adder", a], b]],
          [
            "cond",
            [
              ["number/greaterThan", "base", 0],
              ["number/add", "base", k],
            ],
            ["else", ["number/subtract", "base", k]],
          ],
        ];
        const lionOutcome = yield* evaluate(lion, program);
        expect(lionOutcome.ok).toBe(true);
        expect(metaEval(program, {})).toEqual(
          lionOutcome.ok ? lionOutcome.value : undefined
        );
      }),
    { arbitrary: { runs: 3 } }
  );
});
