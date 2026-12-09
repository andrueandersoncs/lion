import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { verifyProof } from "@/logic/proof";
import {
  classifyCoinductiveVerdictCode,
  meetsRequireProven,
} from "@/logic/verify-kernel";
import { stdlib } from "@/modules";
import type { LionExpressionType } from "@/schemas/lion-expression";
import { scaledTestTimeoutMs } from "./programs";

const intBetween = (min: number, max: number) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: min, maximum: max }))
  );

const OPTIONS = {
  arbitrary: { runs: 25 },
  timeout: scaledTestTimeoutMs(30_000),
};

const COFIX_EXPR_PRELUDE: readonly LionExpressionType[] = [
  [
    "define",
    "mkConst",
    ["lambda", ["v"], ["delay", { tag: "Const", val: "v" }]],
  ],
  [
    "define",
    "mulChain",
    [
      "lambda",
      ["n"],
      [
        "delay",
        {
          left: ["mkConst", "n"],
          right: ["mulChain", ["number/add", "n", 1]],
          tag: "Mul",
        },
      ],
    ],
  ],
  [
    "define",
    "cutChain",
    [
      "lambda",
      ["n", "m"],
      [
        "delay",
        [
          "cond",
          [["=", "n", "m"], { tag: "Const", val: 0 }],
          [
            "else",
            {
              left: ["mkConst", "n"],
              right: ["cutChain", ["number/add", "n", 1], "m"],
              tag: "Mul",
            },
          ],
        ],
      ],
    ],
  ],
  ["define", "unfoldLayer", ["lambda", ["x"], ["value/force", "x"]]],
  [
    "define",
    "exprFmap",
    [
      "lambda",
      ["f", "layer"],
      [
        "cond",
        [["=", ["object/get", "layer", "tag"], "Const"], "layer"],
        [
          "else",
          {
            left: ["f", ["object/get", "layer", "left"]],
            right: ["f", ["object/get", "layer", "right"]],
            tag: ["object/get", "layer", "tag"],
          },
        ],
      ],
    ],
  ],
  [
    "define",
    "exprZip",
    [
      "lambda",
      ["lx", "ly"],
      [
        "cond",
        [
          [
            "not",
            ["=", ["object/get", "lx", "tag"], ["object/get", "ly", "tag"]],
          ],
          null,
        ],
        [
          ["=", ["object/get", "lx", "tag"], "Const"],
          [
            "cond",
            [
              ["=", ["object/get", "lx", "val"], ["object/get", "ly", "val"]],
              { tag: "Const", val: ["object/get", "lx", "val"] },
            ],
            ["else", null],
          ],
        ],
        [
          "else",
          {
            left: [
              "array/make",
              ["object/get", "lx", "left"],
              ["object/get", "ly", "left"],
            ],
            right: [
              "array/make",
              ["object/get", "lx", "right"],
              ["object/get", "ly", "right"],
            ],
            tag: ["object/get", "lx", "tag"],
          },
        ],
      ],
    ],
  ],
  [
    "define",
    "exprEvery",
    [
      "lambda",
      ["p", "layer"],
      [
        "cond",
        [["=", ["object/get", "layer", "tag"], "Const"], true],
        [
          "else",
          [
            "and",
            ["p", ["object/get", "layer", "left"]],
            ["p", ["object/get", "layer", "right"]],
          ],
        ],
      ],
    ],
  ],
  [
    "define",
    "exprLift",
    [
      "lambda",
      ["rel", "lx", "ly"],
      [
        "begin",
        ["define", "z", ["exprZip", "lx", "ly"]],
        [
          "cond",
          [["=", "z", null], false],
          [
            "else",
            [
              "exprEvery",
              [
                "lambda",
                ["p"],
                ["rel", ["array/at", "p", 0], ["array/at", "p", 1]],
              ],
              "z",
            ],
          ],
        ],
      ],
    ],
  ],
  [
    "define",
    "exprEqUpto",
    [
      "lambda",
      ["k", "x", "y"],
      [
        "cond",
        [["=", "k", 0], true],
        [
          "else",
          [
            "exprLift",
            [
              "lambda",
              ["a", "b"],
              ["exprEqUpto", ["number/subtract", "k", 1], "a", "b"],
            ],
            ["unfoldLayer", "x"],
            ["unfoldLayer", "y"],
          ],
        ],
      ],
    ],
  ],
  [
    "define",
    "coalgUnfold",
    [
      "lambda",
      ["coalg", "seed"],
      [
        "delay",
        [
          "exprFmap",
          ["lambda", ["s"], ["coalgUnfold", "coalg", "s"]],
          ["coalg", "seed"],
        ],
      ],
    ],
  ],
  [
    "define",
    "chainCoalg",
    [
      "lambda",
      ["seed"],
      [
        "cond",
        [
          ["object/get", "seed", "leaf"],
          { tag: "Const", val: ["object/get", "seed", "n"] },
        ],
        [
          "else",
          {
            left: { leaf: true, n: ["object/get", "seed", "n"] },
            right: {
              leaf: false,
              n: ["number/add", ["object/get", "seed", "n"], 1],
            },
            tag: "Mul",
          },
        ],
      ],
    ],
  ],
  [
    "define",
    "mirrorExpr",
    [
      "lambda",
      ["x"],
      [
        "delay",
        [
          "begin",
          ["define", "lx", ["unfoldLayer", "x"]],
          [
            "cond",
            [["=", ["object/get", "lx", "tag"], "Const"], "lx"],
            [
              "else",
              {
                left: ["mirrorExpr", ["object/get", "lx", "right"]],
                right: ["mirrorExpr", ["object/get", "lx", "left"]],
                tag: ["object/get", "lx", "tag"],
              },
            ],
          ],
        ],
      ],
    ],
  ],
];

const COALGEBRA_MORPHISM_GOAL: LionExpressionType = [
  "not",
  [
    "exists",
    ["?leaf", "?n"],
    [
      "and",
      ["schema/fits?", "?leaf", "value/integer?"],
      ["schema/fits?", "?n", "value/integer?"],
      ["number/greaterThanOrEqualTo", "?leaf", 0],
      ["number/lessThanOrEqualTo", "?leaf", 1],
      [
        "or",
        [
          "not",
          [
            "=",
            ["cond", [["=", "?leaf", 1], 0], ["else", 1]],
            ["number/subtract", 1, "?leaf"],
          ],
        ],
        [
          "not",
          [
            "=",
            [
              "cond",
              [["=", "?leaf", 1], "?n"],
              ["else", ["number/add", "?n", 1]],
            ],
            ["number/add", "?n", ["number/subtract", 1, "?leaf"]],
          ],
        ],
      ],
    ],
  ],
];

describe("Graduated coinductive verification (bounded eq_upto refuter paired with coinduction)", () => {
  it.prop(
    "verify-kernel classifyCoinductiveVerdictCode never promotes bounded eq_upto to proven",
    {
      allowAssumed: Arbitrary.schema(Schema.Boolean),
      coinductionProved: Arbitrary.schema(Schema.Boolean),
      eqUptoPassed: Arbitrary.schema(Schema.Boolean),
      hasAssumed: Arbitrary.schema(Schema.Boolean),
      hasHole: Arbitrary.schema(Schema.Boolean),
      refuted: Arbitrary.schema(Schema.Boolean),
    },
    ({
      allowAssumed,
      coinductionProved,
      eqUptoPassed,
      hasAssumed,
      hasHole,
      refuted,
    }) => {
      const code = classifyCoinductiveVerdictCode(
        refuted,
        hasHole,
        hasAssumed,
        coinductionProved,
        eqUptoPassed
      );
      expect([0, 1, 2, 3, 4]).toContain(code);
      if (refuted) {
        expect(code).toBe(0);
        expect(meetsRequireProven(code, allowAssumed)).toBe(false);
      } else if (hasHole) {
        expect(code).toBe(1);
        expect(meetsRequireProven(code, allowAssumed)).toBe(false);
      } else if (hasAssumed) {
        expect(code).toBe(2);
        expect(meetsRequireProven(code, allowAssumed)).toBe(allowAssumed);
      } else if (coinductionProved) {
        expect(code).toBe(4);
        expect(meetsRequireProven(code, allowAssumed)).toBe(true);
      } else if (eqUptoPassed) {
        expect(code).toBe(3);
        expect(meetsRequireProven(code, allowAssumed)).toBe(false);
      } else {
        expect(code).toBe(1);
        expect(meetsRequireProven(code, allowAssumed)).toBe(false);
      }
    },
    OPTIONS
  );

  it.effect.prop(
    "bounded eq_upto refutes cut_chain(start, start + mismatchDepth - 1) at exact depth mismatchDepth and emits fuzzed (never proven) below mismatchDepth",
    {
      allowAssumed: Arbitrary.schema(Schema.Boolean),
      depth: intBetween(1, 6),
      mismatchDepth: intBetween(1, 5),
      start: intBetween(1, 5),
    },
    ({ allowAssumed, depth, mismatchDepth, start }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "begin",
            ...COFIX_EXPR_PRELUDE,
            [
              "proof/verify",
              {
                allowAssumed,
                eqUpto: {
                  depth,
                  left: ["mulChain", start],
                  right: ["cutChain", start, start + mismatchDepth - 1],
                },
                name: "mul-vs-cut",
              },
            ],
          ],
          stdlib
        )) as Record<string, unknown>;

        const eqSummary = res.eqUpto as Record<string, unknown>;
        expect(res.meetsRequireProven).toBe(false);
        expect(res.valid).toBe(false);
        expect(res.proof).toBeNull();

        if (depth < mismatchDepth) {
          expect(res.verdict).toBe("fuzzed");
          expect(res.verdictCode).toBe(3);
          expect(res.foundBy).toBe("eq-upto-bounded");
          expect(res.tested).toBe(depth);
          expect(res.counterexample).toBeNull();
          expect(eqSummary).toEqual({
            checkedDepth: depth,
            depth,
            passed: true,
            refuted: false,
          });
        } else {
          expect(res.verdict).toBe("failed");
          expect(res.verdictCode).toBe(0);
          expect(res.foundBy).toBe("eq-upto-refuter");
          expect(res.tested).toBe(mismatchDepth);
          expect(res.counterexample).toEqual({
            depth: mismatchDepth,
            kind: "eq-upto-divergence",
          });
          expect(eqSummary).toEqual({
            checkedDepth: mismatchDepth,
            depth,
            passed: false,
            refuted: true,
          });
        }
      }),
    OPTIONS
  );

  it.effect.prop(
    "functor-parametric zip/every, lift, and custom check modes agree on cut_chain refutation boundary and never promote to proven",
    {
      depth: intBetween(1, 5),
      mismatchDepth: intBetween(1, 4),
    },
    ({ depth, mismatchDepth }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "begin",
            ...COFIX_EXPR_PRELUDE,
            {
              byCheck: [
                "proof/verify",
                {
                  eqUpto: {
                    check: "exprEqUpto",
                    depth,
                    left: ["mulChain", 1],
                    right: ["cutChain", 1, mismatchDepth],
                  },
                  name: "by-check",
                },
              ],
              byLift: [
                "proof/verify",
                {
                  eqUpto: {
                    depth,
                    left: ["mulChain", 1],
                    lift: "exprLift",
                    right: ["cutChain", 1, mismatchDepth],
                    unfold: "unfoldLayer",
                  },
                  name: "by-lift",
                },
              ],
              byZipEvery: [
                "proof/verify",
                {
                  eqUpto: {
                    depth,
                    every: "exprEvery",
                    left: ["mulChain", 1],
                    right: ["cutChain", 1, mismatchDepth],
                    unfold: "unfoldLayer",
                    zip: "exprZip",
                  },
                  name: "by-zip-every",
                },
              ],
            },
          ],
          stdlib
        )) as {
          byCheck: Record<string, unknown>;
          byLift: Record<string, unknown>;
          byZipEvery: Record<string, unknown>;
        };

        const expectedVerdict = depth < mismatchDepth ? "fuzzed" : "failed";
        const expectedCode = depth < mismatchDepth ? 3 : 0;
        const expectedTested = depth < mismatchDepth ? depth : mismatchDepth;
        for (const entry of [res.byCheck, res.byLift, res.byZipEvery]) {
          expect(entry.verdict).toBe(expectedVerdict);
          expect(entry.verdictCode).toBe(expectedCode);
          expect(entry.tested).toBe(expectedTested);
          expect(entry.meetsRequireProven).toBe(false);
          expect(entry.valid).toBe(false);
        }
      }),
    OPTIONS
  );

  it.effect.prop(
    "pairing 1-step coinduction proof with eq_upto promotes to proven when consistent, catches cross-check divergence, and rejects forged certificates",
    {
      depth: intBetween(2, 5),
      start: intBetween(1, 5),
    },
    ({ depth, start }) =>
      Effect.gen(function* () {
        const results = (yield* run(
          [
            "begin",
            ...COFIX_EXPR_PRELUDE,
            ["define", "coindCert", ["proof/prove", COALGEBRA_MORPHISM_GOAL]],
            {
              crossCheckBug: [
                "proof/verify",
                {
                  eqUpto: {
                    depth,
                    left: ["mulChain", start],
                    right: ["cutChain", start, start + 1],
                  },
                  goal: COALGEBRA_MORPHISM_GOAL,
                  name: "mismatched-cross-check",
                },
              ],
              forgedCert: [
                "proof/verify",
                {
                  coinductionProof: {
                    depth: 999,
                    kind: "eq-upto",
                    proved: true,
                  },
                  eqUpto: {
                    depth,
                    left: ["mulChain", start],
                    right: [
                      "coalgUnfold",
                      "chainCoalg",
                      { leaf: false, n: start },
                    ],
                  },
                  name: "forged-cert",
                },
              ],
              provenByCert: [
                "proof/verify",
                {
                  coinductionProof: "coindCert",
                  eqUpto: {
                    depth,
                    left: ["mirrorExpr", ["mirrorExpr", ["mulChain", start]]],
                    right: ["mulChain", start],
                  },
                  name: "mirror-involution",
                },
              ],
              provenByGoal: [
                "proof/verify",
                {
                  eqUpto: {
                    depth,
                    left: ["mulChain", start],
                    right: [
                      "coalgUnfold",
                      "chainCoalg",
                      { leaf: false, n: start },
                    ],
                  },
                  goal: COALGEBRA_MORPHISM_GOAL,
                  name: "mul-vs-coalg",
                },
              ],
            },
          ],
          stdlib
        )) as {
          crossCheckBug: Record<string, unknown>;
          forgedCert: Record<string, unknown>;
          provenByCert: Record<string, unknown>;
          provenByGoal: Record<string, unknown>;
        };

        const byGoal = results.provenByGoal;
        expect(byGoal.verdict).toBe("proven");
        expect(byGoal.verdictCode).toBe(4);
        expect(byGoal.meetsRequireProven).toBe(true);
        expect(byGoal.valid).toBe(true);
        expect(byGoal.foundBy).toBe("solver");
        expect(verifyProof(byGoal.proof)).toBe(true);
        expect(byGoal.eqUpto).toEqual({
          checkedDepth: depth,
          depth,
          passed: true,
          refuted: false,
        });

        const byCert = results.provenByCert;
        expect(byCert.verdict).toBe("proven");
        expect(byCert.verdictCode).toBe(4);
        expect(byCert.meetsRequireProven).toBe(true);
        expect(byCert.valid).toBe(true);
        expect(byCert.foundBy).toBe("coinduction-certificate");
        expect(verifyProof(byCert.proof)).toBe(true);

        const crossBug = results.crossCheckBug;
        expect(crossBug.verdict).toBe("failed");
        expect(crossBug.verdictCode).toBe(0);
        expect(crossBug.meetsRequireProven).toBe(false);
        expect(crossBug.valid).toBe(false);
        expect(crossBug.foundBy).toBe("cross-check-prover-bug");
        expect(crossBug.counterexample).toEqual({
          depth: 2,
          kind: "eq-upto-divergence",
        });

        const forged = results.forgedCert;
        expect(forged.verdict).toBe("fuzzed");
        expect(forged.verdictCode).toBe(3);
        expect(forged.meetsRequireProven).toBe(false);
        expect(forged.valid).toBe(false);
        expect(forged.proof).toBeNull();
      }),
    OPTIONS
  );

  it.effect(
    "handles depth=0 as incomplete, catches non-productive reentrant delay cycles as failed, and rejects negative depth",
    () =>
      Effect.gen(function* () {
        const edgeResults = (yield* run(
          [
            "begin",
            ...COFIX_EXPR_PRELUDE,
            ["define", "badLoop", ["delay", ["value/force", "badLoop"]]],
            {
              assumedBlocked: [
                "proof/verify",
                {
                  allowAssumed: false,
                  assumed: true,
                  eqUpto: {
                    depth: 3,
                    left: ["mulChain", 1],
                    right: ["mulChain", 1],
                  },
                  name: "assumed-blocked",
                },
              ],
              holed: [
                "proof/verify",
                {
                  eqUpto: {
                    depth: 3,
                    left: ["mulChain", 1],
                    right: ["mulChain", 1],
                  },
                  hasHole: true,
                  name: "holed",
                },
              ],
              nonProductive: [
                "proof/verify",
                {
                  eqUpto: { depth: 2, left: "badLoop", right: ["mulChain", 1] },
                  name: "reentrant-cycle",
                },
              ],
              zeroDepth: [
                "proof/verify",
                {
                  eqUpto: {
                    depth: 0,
                    left: ["mulChain", 1],
                    right: ["cutChain", 1, 1],
                  },
                  name: "zero-depth",
                },
              ],
            },
          ],
          stdlib
        )) as {
          assumedBlocked: Record<string, unknown>;
          holed: Record<string, unknown>;
          nonProductive: Record<string, unknown>;
          zeroDepth: Record<string, unknown>;
        };

        expect(edgeResults.zeroDepth.verdict).toBe("incomplete");
        expect(edgeResults.zeroDepth.verdictCode).toBe(1);
        expect(edgeResults.zeroDepth.meetsRequireProven).toBe(false);

        expect(edgeResults.holed.verdict).toBe("incomplete");
        expect(edgeResults.holed.verdictCode).toBe(1);
        expect(edgeResults.holed.meetsRequireProven).toBe(false);

        expect(edgeResults.assumedBlocked.verdict).toBe("assumed");
        expect(edgeResults.assumedBlocked.verdictCode).toBe(2);
        expect(edgeResults.assumedBlocked.meetsRequireProven).toBe(false);

        expect(edgeResults.nonProductive.verdict).toBe("failed");
        expect(edgeResults.nonProductive.verdictCode).toBe(0);
        expect(edgeResults.nonProductive.meetsRequireProven).toBe(false);
        expect(edgeResults.nonProductive.foundBy).toBe("eq-upto-refuter");

        const badDepth = yield* Effect.result(
          run(
            [
              "proof/verify",
              { eqUpto: { depth: -1, left: 1, right: 1 }, name: "neg-depth" },
            ],
            stdlib
          )
        );
        expect(badDepth._tag).toBe("Failure");
      }),
    scaledTestTimeoutMs(30_000)
  );
});
