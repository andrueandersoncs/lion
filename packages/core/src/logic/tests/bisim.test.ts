import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { checkBisimulationCertificate } from "@/logic/bisim-kernel";
import { verifyProof } from "@/logic/proof";
import { stdlib } from "@/modules";

const smallPos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))
);

const smallOffset = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -12, maximum: 12 }))
);

describe("proof/bisim — finite relational bisimulation (R <= Phi(R))", () => {
  it.effect.prop(
    "certifies 1-cycle vs n-cycle coalgebras with zero-solver replayable certificates and rejects tampering",
    { cycleLen: smallPos },
    ({ cycleLen }) =>
      Effect.gen(function* () {
        const pairs = Array.from({ length: cycleLen }, (_, i) => [0, i]);
        const res = (yield* run(
          [
            "proof/bisim",
            {
              left: {
                init: ["array/make", 0],
                observe: ["lambda", ["_s"], "Mul"],
                step: [
                  "lambda",
                  ["_s"],
                  ["array/make", { action: "right", to: 0 }],
                ],
              },
              pairs: ["quote", pairs],
              right: {
                init: ["array/make", 0],
                observe: ["lambda", ["_s"], "Mul"],
                step: [
                  "lambda",
                  ["s"],
                  [
                    "array/make",
                    {
                      action: "right",
                      to: [
                        "number/remainder",
                        ["number/add", "s", 1],
                        cycleLen,
                      ],
                    },
                  ],
                ],
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;

        expect(res.proved).toBe(true);
        expect(res.bisimilar).toBe(true);
        expect(res.mode).toBe("finite");
        expect(res.checkedPairs).toBe(cycleLen);
        expect(res.checkedForth).toBe(cycleLen);
        expect(res.checkedBack).toBe(cycleLen);
        expect(verifyProof(res)).toBe(true);
        expect(yield* run(["proof/valid?", ["quote", res]], stdlib)).toBe(true);

        // Tampering observations, edges, pairs, or counts must fail zero-solver kernel replay.
        expect(
          verifyProof({
            ...res,
            obs: [["Mul", "Const"], ...(res.obs as unknown[]).slice(1)],
          })
        ).toBe(false);
        expect(verifyProof({ ...res, leftEdges: [] })).toBe(false);
        expect(verifyProof({ ...res, checkedForth: cycleLen + 1 })).toBe(false);
        expect(verifyProof({ ...res, checkedPairs: 0 })).toBe(false);
        expect(
          checkBisimulationCertificate(
            { ...res, rightEdges: [["0", "wrong-act", "0"]] },
            () => true
          )
        ).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "explores reachable states from init + relation predicate and verifies labeled action transitions",
    () =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/bisim",
            {
              left: {
                actions: ["array/make", "tick"],
                init: ["array/make", 0],
                observe: ["lambda", ["s"], ["number/remainder", "s", 2]],
                step: [
                  "lambda",
                  ["s", "act"],
                  [
                    "cond",
                    [
                      ["=", "act", "tick"],
                      ["number/remainder", ["number/add", "s", 1], 4],
                    ],
                    ["else", null],
                  ],
                ],
              },
              relation: [
                "lambda",
                ["l", "r"],
                ["=", ["number/remainder", "l", 2], "r"],
              ],
              right: {
                actions: ["array/make", "tick"],
                init: ["array/make", 0],
                observe: ["lambda", ["s"], "s"],
                step: [
                  "lambda",
                  ["s", "act"],
                  [
                    "cond",
                    [
                      ["=", "act", "tick"],
                      ["number/remainder", ["number/add", "s", 1], 2],
                    ],
                    ["else", null],
                  ],
                ],
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;

        expect(res.proved).toBe(true);
        expect(res.bisimilar).toBe(true);
        expect(res.checkedPairs).toBe(4);
        expect(verifyProof(res)).toBe(true);
      })
  );

  it.effect(
    "closes one-way proof/refines stuttering blindness (dead stuttering or deadlocked concrete vs live abstract)",
    () =>
      Effect.gen(function* () {
        // 1. One-way proof/refines accepts dead stuttering concrete (0 -> 0) against live alternating abstract (0 -> 1 -> 0).
        const refRes = (yield* run(
          [
            "proof/refines",
            {
              abstract: {
                init: ["array/make", 0],
                step: ["lambda", ["a1", "a2"], ["not", ["=", "a1", "a2"]]],
              },
              concrete: {
                init: ["array/make", 0],
                step: ["lambda", ["s"], ["array/make", "s"]],
              },
              map: ["lambda", ["s"], "s"],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(refRes.proved).toBe(true);
        expect(refRes.stutteringSteps).toBe(1);
        expect(refRes.abstractSteps).toBe(0);

        // 2. proof/bisim rejects the dead stuttering machine immediately (unmatched transition).
        const bisimStutter = (yield* run(
          [
            "proof/bisim",
            {
              left: {
                init: ["array/make", 0],
                observe: ["lambda", ["s"], "s"],
                step: ["lambda", ["s"], ["array/make", "s"]],
              },
              pairs: ["quote", [[0, 0]]],
              right: {
                init: ["array/make", 0],
                observe: ["lambda", ["s"], "s"],
                step: [
                  "lambda",
                  ["s"],
                  ["array/make", ["number/subtract", 1, "s"]],
                ],
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(bisimStutter.proved).toBe(false);
        expect(bisimStutter.bisimilar).toBe(false);
        expect(bisimStutter.phase).toBe("forth");
        expect(verifyProof(bisimStutter)).toBe(false);

        // 3. Even without observations, a deadlocked left machine fails the back condition against a live right machine.
        const bisimDeadlock = (yield* run(
          [
            "proof/bisim",
            {
              left: {
                step: ["lambda", ["_s"], ["array/make"]],
              },
              pairs: ["quote", [[0, 0]]],
              right: {
                step: ["lambda", ["_s"], ["array/make", 0]],
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(bisimDeadlock.proved).toBe(false);
        expect(bisimDeadlock.phase).toBe("back");
      })
  );

  it.effect(
    "reports finite observation, initiation, and empty-relation counterexamples cleanly",
    () =>
      Effect.gen(function* () {
        const obsFail = (yield* run(
          [
            "proof/bisim",
            {
              left: {
                observe: ["lambda", ["s"], "s"],
                step: ["lambda", ["s"], ["array/make", "s"]],
              },
              pairs: ["quote", [[0, 1]]],
              right: {
                observe: ["lambda", ["s"], "s"],
                step: ["lambda", ["s"], ["array/make", "s"]],
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(obsFail.proved).toBe(false);
        expect(obsFail.phase).toBe("observation");

        const initFail = (yield* run(
          [
            "proof/bisim",
            {
              left: {
                init: ["array/make", 0, 1],
                step: ["lambda", ["s"], ["array/make", "s"]],
              },
              pairs: ["quote", [[0, 0]]],
              right: {
                init: ["array/make", 0],
                step: ["lambda", ["s"], ["array/make", "s"]],
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(initFail.proved).toBe(false);
        expect(initFail.phase).toBe("initiation");

        const emptyFail = (yield* run(
          [
            "proof/bisim",
            {
              left: { step: ["lambda", ["s"], ["array/make", "s"]] },
              pairs: ["quote", []],
              right: { step: ["lambda", ["s"], ["array/make", "s"]] },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(emptyFail.proved).toBe(false);
        expect(emptyFail.phase).toBe("empty-relation");
      })
  );
});

describe("proof/bisim — symbolic SMT relational bisimulation", () => {
  it.effect.prop(
    "proves unbounded deterministic offset-counter bisimulation via SMT and rejects tampered subproofs",
    { offset: smallOffset, stepSize: smallPos },
    ({ offset, stepSize }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/bisim",
            {
              left: {
                init: ["lambda", ["x"], ["=", "x", 0]],
                observe: ["lambda", ["x"], "x"],
                step: ["lambda", ["x"], ["number/add", "x", stepSize]],
                vars: "value/integer?",
              },
              relation: [
                "lambda",
                ["x", "y"],
                ["=", "y", ["number/add", "x", offset]],
              ],
              right: {
                init: ["lambda", ["y"], ["=", "y", offset]],
                observe: ["lambda", ["y"], ["number/subtract", "y", offset]],
                step: ["lambda", ["y"], ["number/add", "y", stepSize]],
                vars: "value/integer?",
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;

        expect(res.proved).toBe(true);
        expect(res.bisimilar).toBe(true);
        expect(res.mode).toBe("symbolic");
        expect(verifyProof(res)).toBe(true);
        expect(verifyProof({ ...res, forth: { kind: "bogus" } })).toBe(false);
        expect(verifyProof({ ...res, back: { kind: "bogus" } })).toBe(false);
        expect(verifyProof({ ...res, observation: { kind: "bogus" } })).toBe(
          false
        );
        expect(verifyProof({ ...res, initiation: { kind: "bogus" } })).toBe(
          false
        );
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "proves relational next(s, s') symbolic bisimulation with forth/back witness Skolem functions",
    { offset: smallOffset, stepSize: smallPos },
    ({ offset, stepSize }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/bisim",
            {
              back: [
                "lambda",
                ["_l", "_r", "rNext"],
                ["number/subtract", "rNext", offset],
              ],
              forth: [
                "lambda",
                ["_l", "_r", "lNext"],
                ["number/add", "lNext", offset],
              ],
              left: {
                next: [
                  "lambda",
                  ["x1", "x2"],
                  ["=", "x2", ["number/add", "x1", stepSize]],
                ],
                observe: ["lambda", ["x"], "x"],
                vars: "value/integer?",
              },
              relation: [
                "lambda",
                ["x", "y"],
                ["=", "y", ["number/add", "x", offset]],
              ],
              right: {
                next: [
                  "lambda",
                  ["y1", "y2"],
                  ["=", "y2", ["number/add", "y1", stepSize]],
                ],
                observe: ["lambda", ["y"], ["number/subtract", "y", offset]],
                vars: "value/integer?",
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;

        expect(res.proved).toBe(true);
        expect(res.bisimilar).toBe(true);
        expect(res.mode).toBe("symbolic");
        expect(verifyProof(res)).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "closes symbolic proof/refines stuttering blindness (stuttering concrete vs live incrementing abstract)",
    { stepSize: smallPos },
    ({ stepSize }) =>
      Effect.gen(function* () {
        // Stuttering concrete counter c' = c vs live abstract counter a' = a + stepSize.
        const res = (yield* run(
          [
            "proof/bisim",
            {
              back: ["lambda", ["l", "_r", "_rNext"], "l"],
              forth: ["lambda", ["_l", "r", "_lNext"], "r"],
              left: {
                next: ["lambda", ["c1", "c2"], ["=", "c2", "c1"]],
                observe: ["lambda", ["c"], "c"],
                vars: "value/integer?",
              },
              relation: ["lambda", ["c", "a"], ["=", "c", "a"]],
              right: {
                next: [
                  "lambda",
                  ["a1", "a2"],
                  ["=", "a2", ["number/add", "a1", stepSize]],
                ],
                observe: ["lambda", ["a"], "a"],
                vars: "value/integer?",
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;

        expect(res.proved).toBe(false);
        expect(res.bisimilar).toBe(false);
        expect(res.phase).toBe("forth");
        expect(res.counterexample).toBeDefined();
        expect(verifyProof(res)).toBe(false);
      }),
    { arbitrary: { runs: 10 } }
  );
});

describe("proof/bisim — single-step coalgebra morphism shorthand", () => {
  it.effect.prop(
    "proves symbolic single-step coalgebra morphism (observe + step commuting square) with kernel certificate",
    { offset: smallOffset, stepSize: smallPos },
    ({ offset, stepSize }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/bisim",
            {
              morphism: [
                "lambda",
                ["s"],
                {
                  leaf: ["object/get", "s", "leaf"],
                  val: ["number/add", ["object/get", "s", "n"], offset],
                },
              ],
              source: {
                observe: ["lambda", ["s"], ["object/get", "s", "leaf"]],
                step: [
                  "lambda",
                  ["s"],
                  {
                    leaf: ["number/subtract", 1, ["object/get", "s", "leaf"]],
                    n: ["number/add", ["object/get", "s", "n"], stepSize],
                  },
                ],
                vars: { leaf: "value/integer?", n: "value/integer?" },
              },
              target: {
                observe: ["lambda", ["t"], ["object/get", "t", "leaf"]],
                step: [
                  "lambda",
                  ["t"],
                  {
                    leaf: ["number/subtract", 1, ["object/get", "t", "leaf"]],
                    val: ["number/add", ["object/get", "t", "val"], stepSize],
                  },
                ],
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;

        expect(res.proved).toBe(true);
        expect(res.bisimilar).toBe(true);
        expect(res.mode).toBe("coalgebra-morphism");
        expect(res.symbolic).toBe(true);
        expect(verifyProof(res)).toBe(true);
        expect(verifyProof({ ...res, commute: { kind: "bogus" } })).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "proves functor-parametric unfold + fmap commuting square and refutes stuttering target",
    { shift: smallPos },
    ({ shift }) =>
      Effect.gen(function* () {
        const ok = (yield* run(
          [
            "proof/bisim",
            {
              fmap: [
                "lambda",
                ["f", "layer"],
                {
                  head: ["object/get", "layer", "head"],
                  tail: ["f", ["object/get", "layer", "tail"]],
                },
              ],
              morphism: ["lambda", ["n"], ["number/add", "n", shift]],
              source: {
                unfold: [
                  "lambda",
                  ["n"],
                  { head: "n", tail: ["number/add", "n", 1] },
                ],
              },
              target: {
                unfold: [
                  "lambda",
                  ["m"],
                  {
                    head: ["number/subtract", "m", shift],
                    tail: ["number/add", "m", 1],
                  },
                ],
              },
              vars: "value/integer?",
            },
          ],
          stdlib
        )) as Record<string, unknown>;

        expect(ok.proved).toBe(true);
        expect(ok.bisimilar).toBe(true);
        expect(ok.mode).toBe("coalgebra-morphism");
        expect(verifyProof(ok)).toBe(true);

        // Stuttering target (tail: m instead of m + 1) fails immediately on the single commuting square.
        const bad = (yield* run(
          [
            "proof/bisim",
            {
              fmap: [
                "lambda",
                ["f", "layer"],
                {
                  head: ["object/get", "layer", "head"],
                  tail: ["f", ["object/get", "layer", "tail"]],
                },
              ],
              morphism: ["lambda", ["n"], ["number/add", "n", shift]],
              source: {
                unfold: [
                  "lambda",
                  ["n"],
                  { head: "n", tail: ["number/add", "n", 1] },
                ],
              },
              target: {
                unfold: [
                  "lambda",
                  ["m"],
                  { head: ["number/subtract", "m", shift], tail: "m" },
                ],
              },
              vars: "value/integer?",
            },
          ],
          stdlib
        )) as Record<string, unknown>;

        expect(bad.proved).toBe(false);
        expect(bad.phase).toBe("commute");
        expect(verifyProof(bad)).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "proves finite multi-child coalgebra morphism (ExprF 2-cycle -> 1-cycle quotient) and rejects unclosed or broken squares",
    { cycleLen: smallPos },
    ({ cycleLen }) =>
      Effect.gen(function* () {
        const seeds = [
          "c1",
          ...Array.from({ length: cycleLen }, (_, i) => `n${i}`),
        ];
        const res = (yield* run(
          [
            "proof/bisim",
            {
              morphism: [
                "lambda",
                ["s"],
                ["cond", [["=", "s", "c1"], "c1"], ["else", "loop"]],
              ],
              seeds: ["quote", seeds],
              source: {
                observe: [
                  "lambda",
                  ["s"],
                  ["cond", [["=", "s", "c1"], "Const1"], ["else", "Mul"]],
                ],
                step: [
                  "lambda",
                  ["s"],
                  [
                    "cond",
                    [["=", "s", "c1"], ["array/make"]],
                    [
                      "else",
                      [
                        "array/make",
                        "c1",
                        [
                          "string/concat",
                          "n",
                          [
                            "number/toString",
                            [
                              "number/remainder",
                              [
                                "number/add",
                                ["number/fromString", ["string/slice", "s", 1]],
                                1,
                              ],
                              cycleLen,
                            ],
                          ],
                        ],
                      ],
                    ],
                  ],
                ],
              },
              target: {
                observe: [
                  "lambda",
                  ["t"],
                  ["cond", [["=", "t", "c1"], "Const1"], ["else", "Mul"]],
                ],
                step: [
                  "lambda",
                  ["t"],
                  [
                    "cond",
                    [["=", "t", "c1"], ["array/make"]],
                    ["else", ["array/make", "c1", "loop"]],
                  ],
                ],
              },
            },
          ],
          stdlib
        )) as Record<string, unknown>;

        expect(res.proved).toBe(true);
        expect(res.bisimilar).toBe(true);
        expect(res.mode).toBe("coalgebra-morphism");
        expect(res.symbolic).toBe(false);
        expect(res.checkedSeeds).toBe(cycleLen + 1);
        expect(verifyProof(res)).toBe(true);

        // Tampering squares or checkedSeeds must fail zero-solver kernel verification.
        expect(verifyProof({ ...res, checkedSeeds: 99 })).toBe(false);
        expect(
          verifyProof({
            ...res,
            squares: [["s0", "Mul", "Mul", [["missing_seed", "loop", "loop"]]]],
            checkedSeeds: 1,
          })
        ).toBe(false);
      }),
    { arbitrary: { runs: 10 } }
  );
});

describe("proof/bisim — strict purity enforcement", () => {
  it.effect(
    "rejects impure unfold/step/observe/morphism functions using set!, console/log, or time/now",
    () =>
      Effect.gen(function* () {
        const setErr = yield* Effect.flip(
          run(
            [
              "begin",
              ["define", "counter", 0],
              [
                "proof/bisim",
                {
                  left: {
                    observe: [
                      "lambda",
                      ["s"],
                      ["begin", ["set!", "counter", 1], "s"],
                    ],
                    step: ["lambda", ["s"], ["array/make", "s"]],
                  },
                  pairs: ["quote", [[0, 0]]],
                  right: {
                    observe: ["lambda", ["s"], "s"],
                    step: ["lambda", ["s"], ["array/make", "s"]],
                  },
                },
              ],
            ],
            stdlib
          )
        );
        expect(String(setErr)).toContain("impure function");

        const ioErr = yield* Effect.flip(
          run(
            [
              "proof/bisim",
              {
                morphism: [
                  "lambda",
                  ["s"],
                  ["begin", ["console/log", "s"], "s"],
                ],
                seeds: ["quote", [0]],
                source: { step: ["lambda", ["s"], "s"] },
                target: { step: ["lambda", ["s"], "s"] },
              },
            ],
            stdlib
          )
        );
        expect(String(ioErr)).toContain("impure function");

        const timeErr = yield* Effect.flip(
          run(
            [
              "proof/bisim",
              {
                left: {
                  observe: ["lambda", ["_s"], ["time/now"]],
                  step: ["lambda", ["s"], "s"],
                  vars: "value/integer?",
                },
                relation: ["lambda", ["l", "r"], ["=", "l", "r"]],
                right: {
                  observe: ["lambda", ["_s"], 0],
                  step: ["lambda", ["s"], "s"],
                  vars: "value/integer?",
                },
              },
            ],
            stdlib
          )
        );
        expect(String(timeErr)).toContain("impure function");
      })
  );
});
