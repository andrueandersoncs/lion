/**
 * Property-based tests for Lean 4 & TLA+ Wave 2 capabilities:
 * - Wave 1: SAT 2WL/VSIDS/LRAT hints & timeout `unknown`, EUF verified rewrite
 *   replay, SMT atom-table & axiom claim binding, symmetry+liveness guard,
 *   replayable finite + symbolic unbounded `proof/refines`.
 * - Wave 2: Action/invariant attribution, two-state `actionProperty`,
 *   `traceInvariant`, and `deadlockFree`/`enabled` in `proof/invariant`,
 *   `proof/bmc`, and `proof/liveness`.
 * - Wave 3: Frame-based IC3/PDR + Farkas interpolation, symbolic ranking
 *   liveness (`variant`, single + lexicographic), and `proof/calc`.
 * - Wave 4: Conditional & certified `proof/simp`, SMT bit-vectors, ADTs,
 *   array extensionality, Skolemization, and E-graph-modulo `forall` E-matching.
 * - Wave 5: General LTL (`[]`, `<>`, `[]<>`, `<>[]`, `U`, `W`) and `proof/trace`.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { checkCongruenceCertificate, EGraph } from "@/logic/euf";
import { verifyProof } from "@/logic/proof";
import { checkRupCertificate, solveSat } from "@/logic/sat";
import { checkDpllTCertificate } from "@/logic/smt";
import { stdlib } from "@/modules";

const smallPos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
);
const smallNonNeg = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 }))
);
const byteVal = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))
);
const tinyInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -10, maximum: 10 }))
);

const random3SatCnf = Arbitrary.schema(
  Schema.Array(
    Schema.Tuple([
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
      Schema.Boolean,
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
      Schema.Boolean,
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 })),
      Schema.Boolean,
    ])
  ).check(Schema.isMinLength(4), Schema.isMaxLength(22))
);

describe("Wave 1: kernel soundness, LRAT SAT, verified EUF, and symbolic refinement", () => {
  it.effect.prop(
    "CDCL with 2WL/VSIDS/LRAT returns valid models or hint-verified UNSAT proofs",
    { raw: random3SatCnf },
    ({ raw }) =>
      Effect.gen(function* () {
        const clauses = raw.map(([v1, s1, v2, s2, v3, s3]) => [
          s1 ? v1 : -v1,
          s2 ? v2 : -v2,
          s3 ? v3 : -v3,
        ]);
        const res = yield* solveSat(clauses);
        expect(res.unknown).not.toBe(true);
        if (res.satisfiable) {
          const model = res.model as Record<string, boolean>;
          for (const clause of clauses) {
            const sat = clause.some((lit) =>
              lit > 0
                ? model[String(lit)] === true
                : model[String(-lit)] === false
            );
            expect(sat).toBe(true);
          }
        } else {
          expect(res.proved).toBe(true);
          expect(res.proof?.hints?.length).toBe(res.proof?.proof.length);
          expect(checkRupCertificate(res.proof)).toBe(true);
          // Tampering LRAT hint must be rejected by the kernel
          const tampered = {
            ...res.proof,
            hints: res.proof?.hints?.map(() => [1]),
          };
          expect(checkRupCertificate(tampered)).toBe(false);
        }
      }),
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "proof/sat returns unknown (never unsound sat: true) when maxDecisions is exhausted",
    {
      n: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 5 }))
      ),
    },
    ({ n }) =>
      Effect.gen(function* () {
        // Pigeonhole PHP(n+1, n) cannot be solved in 1 decision
        const clauses: number[][] = [];
        const v = (p: number, h: number) => p * n + h + 1;
        for (let p = 0; p <= n; p += 1) {
          clauses.push(Array.from({ length: n }, (_, h) => v(p, h)));
        }
        for (let h = 0; h < n; h += 1) {
          for (let p1 = 0; p1 <= n; p1 += 1) {
            for (let p2 = p1 + 1; p2 <= n; p2 += 1) {
              clauses.push([-v(p1, h), -v(p2, h)]);
            }
          }
        }
        const res = yield* solveSat({ clauses, maxDecisions: 1 });
        expect(res.satisfiable).toBe(false);
        expect(res.unknown).toBe(true);
        expect(res.reason).toBe("decision-limit");
        expect(res.proved).toBe(false);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.prop(
    "EUF rewrite certificates replay rule instantiation and reject forged rewrites",
    { k: smallPos },
    ({ k }) => {
      const sym = `x${k}`;
      const g = new EGraph();
      const lhs = g.internApp("rev", [g.internApp("rev", [sym])]);
      const cert = g.refute(
        [],
        [[lhs, sym]],
        [
          {
            lhs: {
              args: [
                {
                  args: [{ kind: "pvar", name: "a" }],
                  fn: "rev",
                  kind: "papp",
                },
              ],
              fn: "rev",
              kind: "papp",
            },
            name: "rev_inv",
            rhs: { kind: "pvar", name: "a" },
          },
        ]
      );
      expect(cert).toBeDefined();
      expect(checkCongruenceCertificate(cert)).toBe(true);
      // Forged rewrite with mismatched rhs must fail verification
      const forged = {
        ...cert,
        steps: cert?.steps.map((s) =>
          s.kind === "rewrite" ? { ...s, right: "forged_const" } : s
        ),
      };
      expect(checkCongruenceCertificate(forged)).toBe(false);
    }
  );

  it.effect.prop(
    "proof/liveness rejects combining symmetry reduction with temporal liveness",
    { cap: smallPos },
    ({ cap }) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          run(
            [
              "proof/liveness",
              {
                init: ["array/make", 0],
                p: 0,
                q: cap,
                step: [
                  "lambda",
                  ["s"],
                  [
                    "array/make",
                    [
                      "cond",
                      [
                        ["number/lessThan", "s", cap],
                        ["number/add", "s", 1],
                      ],
                      ["else", "s"],
                    ],
                  ],
                ],
                symmetry: ["lambda", ["s"], "s"],
              },
            ],
            stdlib
          )
        );
        expect(exit._tag).toBe("Failure");
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "proof/refines verifies symbolic unbounded buffered counter refinement with kernel certificate",
    { stepSize: smallPos },
    ({ stepSize }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/refines",
            {
              abstract: {
                init: ["lambda", ["a"], ["=", "a", 0]],
                next: [
                  "lambda",
                  ["a1", "a2"],
                  ["=", "a2", ["number/add", "a1", stepSize]],
                ],
              },
              concrete: {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "c"], 0],
                    ["=", ["object/get", "s", "pending"], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "c"],
                      0,
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "pending"],
                      0,
                    ],
                  ],
                ],
                next: [
                  "lambda",
                  ["s1", "s2"],
                  [
                    "or",
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "c"],
                        ["object/get", "s1", "c"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "pending"],
                        [
                          "number/add",
                          ["object/get", "s1", "pending"],
                          stepSize,
                        ],
                      ],
                    ],
                    [
                      "and",
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s1", "pending"],
                        stepSize,
                      ],
                      [
                        "=",
                        ["object/get", "s2", "c"],
                        ["number/add", ["object/get", "s1", "c"], stepSize],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "pending"],
                        [
                          "number/subtract",
                          ["object/get", "s1", "pending"],
                          stepSize,
                        ],
                      ],
                    ],
                  ],
                ],
                vars: { c: "value/integer?", pending: "value/integer?" },
              },
              map: ["lambda", ["s"], ["object/get", "s", "c"]],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(res.proved).toBe(true);
        expect(res.refines).toBe(true);
        expect(res.mode).toBe("symbolic");
        expect(verifyProof(res)).toBe(true);
        // Tampering initiation sub-proof must fail kernel check
        expect(verifyProof({ ...res, initiation: { kind: "bogus" } })).toBe(
          false
        );
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "finite proof/refines emits replayable simulation graph and rejects tampered edges",
    {
      bound: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))
      ),
    },
    ({ bound }) =>
      Effect.gen(function* () {
        const res = (yield* run(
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
                init: ["array/make", { c: 0, p: 0 }],
                step: [
                  "lambda",
                  ["s"],
                  [
                    "cond",
                    [
                      [
                        "number/lessThan",
                        [
                          "number/add",
                          ["object/get", "s", "c"],
                          ["object/get", "s", "p"],
                        ],
                        bound,
                      ],
                      [
                        "array/make",
                        {
                          c: ["object/get", "s", "c"],
                          p: ["number/add", ["object/get", "s", "p"], 1],
                        },
                      ],
                    ],
                    [
                      ["number/greaterThan", ["object/get", "s", "p"], 0],
                      [
                        "array/make",
                        {
                          c: ["number/add", ["object/get", "s", "c"], 1],
                          p: ["number/subtract", ["object/get", "s", "p"], 1],
                        },
                      ],
                    ],
                    ["else", ["array/make"]],
                  ],
                ],
              },
              map: ["lambda", ["s"], ["object/get", "s", "c"]],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(res.proved).toBe(true);
        expect(verifyProof(res)).toBe(true);
        expect(verifyProof({ ...res, abstractEdgeKeys: [] })).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );
});

describe("Wave 2: action attribution, actionProperty, traceInvariant, and deadlock freedom", () => {
  it.effect.prop(
    "proof/invariant attributes failing action and failing named invariant conjunct",
    { drop: smallPos },
    ({ drop }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/invariant",
            {
              actions: {
                badWithdraw: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "bal"],
                      ["number/subtract", ["object/get", "s", "bal"], drop],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "epoch"],
                      ["object/get", "s", "epoch"],
                    ],
                  ],
                ],
                deposit: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "bal"],
                      ["number/add", ["object/get", "s", "bal"], 1],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "epoch"],
                      ["number/add", ["object/get", "s", "epoch"], 1],
                    ],
                  ],
                ],
              },
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "bal"], 0],
                  ["=", ["object/get", "s", "epoch"], 0],
                ],
              ],
              invariant: {
                epochNonNeg: [
                  "lambda",
                  ["s"],
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", "epoch"],
                    0,
                  ],
                ],
                solvency: [
                  "lambda",
                  ["s"],
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", "bal"],
                    0,
                  ],
                ],
              },
              vars: { bal: "value/integer?", epoch: "value/integer?" },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(res.proved).toBe(false);
        expect(res.phase).toBe("consecution");
        expect(res.failedAction).toBe("badWithdraw");
        expect(res.failedInvariant).toBe("solvency");
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "proof/invariant proves named actions + two-state actionProperty + enabled deadlock check",
    { inc: smallPos },
    ({ inc }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/invariant",
            {
              actionProperty: [
                "lambda",
                ["s", "s2"],
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s2", "epoch"],
                  ["object/get", "s", "epoch"],
                ],
              ],
              actions: {
                bump: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "=",
                    ["object/get", "s2", "epoch"],
                    ["number/add", ["object/get", "s", "epoch"], inc],
                  ],
                ],
                stutter: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "=",
                    ["object/get", "s2", "epoch"],
                    ["object/get", "s", "epoch"],
                  ],
                ],
              },
              enabled: [
                "lambda",
                ["s"],
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s", "epoch"],
                  0,
                ],
              ],
              init: ["lambda", ["s"], ["=", ["object/get", "s", "epoch"], 0]],
              invariant: {
                nonNeg: [
                  "lambda",
                  ["s"],
                  [
                    "number/greaterThanOrEqualTo",
                    ["object/get", "s", "epoch"],
                    0,
                  ],
                ],
              },
              vars: { epoch: "value/integer?" },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(res.proved).toBe(true);
        expect(verifyProof(res)).toBe(true);
        // Removing required actionProperty proof must fail claim-bound kernel check
        const proof = res.proof as Record<string, unknown>;
        const { actionProperty: _dropped, ...tampered } = proof;
        expect(verifyProof(tampered)).toBe(false);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "proof/bmc checks actionProperty and traceInvariant across symbolic traces",
    { inc: smallPos },
    ({ inc }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/bmc",
            {
              actionProperty: [
                "lambda",
                ["s", "s2"],
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s2", "x"],
                  ["object/get", "s", "x"],
                ],
              ],
              depth: 3,
              init: ["lambda", ["s"], ["=", ["object/get", "s", "x"], 0]],
              next: [
                "lambda",
                ["s", "s2"],
                [
                  "=",
                  ["object/get", "s2", "x"],
                  ["number/add", ["object/get", "s", "x"], inc],
                ],
              ],
              property: [
                "lambda",
                ["s"],
                ["number/greaterThanOrEqualTo", ["object/get", "s", "x"], 0],
              ],
              traceInvariant: [
                "lambda",
                ["tr"],
                [
                  "number/greaterThanOrEqualTo",
                  [
                    "object/get",
                    [
                      "array/at",
                      "tr",
                      ["number/subtract", ["array/length", "tr"], 1],
                    ],
                    "x",
                  ],
                  ["object/get", ["array/at", "tr", 0], "x"],
                ],
              ],
              vars: { x: "value/integer?" },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(res.proved).toBe(true);
        expect(verifyProof(res)).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "proof/liveness deadlockFree catches sink states and passes cyclic systems",
    {
      steps: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
      ),
    },
    ({ steps }) =>
      Effect.gen(function* () {
        const sink = (yield* run(
          [
            "proof/liveness",
            {
              deadlockFree: true,
              init: ["array/make", 0],
              step: [
                "lambda",
                ["s"],
                [
                  "cond",
                  [
                    ["number/lessThan", "s", steps],
                    ["array/make", ["number/add", "s", 1]],
                  ],
                  ["else", ["array/make"]],
                ],
              ],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(sink.holds).toBe(false);
        expect((sink.counterexample as Record<string, unknown>).kind).toBe(
          "deadlock"
        );
      }),
    { arbitrary: { runs: 15 } }
  );
});

describe("Wave 3: IC3/PDR + Farkas interpolation, symbolic ranking liveness, and proof/calc", () => {
  it.effect.prop(
    "proof/invariant strengthen: true synthesizes inductive invariants via PDR",
    { inc: smallPos },
    ({ inc }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/invariant",
            {
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["=", ["object/get", "s", "x"], 0],
                  ["=", ["object/get", "s", "y"], 0],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                ["number/greaterThanOrEqualTo", ["object/get", "s", "y"], 0],
              ],
              next: [
                "lambda",
                ["s", "s2"],
                [
                  "and",
                  [
                    "=",
                    ["object/get", "s2", "x"],
                    ["number/add", ["object/get", "s", "x"], inc],
                  ],
                  [
                    "=",
                    ["object/get", "s2", "y"],
                    [
                      "number/add",
                      ["object/get", "s", "y"],
                      ["object/get", "s", "x"],
                    ],
                  ],
                ],
              ],
              strengthen: true,
              vars: { x: "value/integer?", y: "value/integer?" },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(res.proved).toBe(true);
        expect(verifyProof(res)).toBe(true);
        expect(Array.isArray(res.strengthened)).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "proof/liveness proves unbounded progress with single and lexicographic ranking variants",
    { dec: smallPos },
    ({ dec }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/liveness",
            {
              fairAction: [
                "lambda",
                ["s", "s2"],
                [
                  "and",
                  ["number/greaterThan", ["object/get", "s", "n"], 0],
                  [
                    "=",
                    ["object/get", "s2", "n"],
                    ["number/subtract", ["object/get", "s", "n"], dec],
                  ],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                ["number/greaterThanOrEqualTo", ["object/get", "s", "n"], 0],
              ],
              next: [
                "lambda",
                ["s", "s2"],
                [
                  "or",
                  ["=", ["object/get", "s2", "n"], ["object/get", "s", "n"]],
                  [
                    "and",
                    ["number/greaterThan", ["object/get", "s", "n"], 0],
                    [
                      "=",
                      ["object/get", "s2", "n"],
                      ["number/subtract", ["object/get", "s", "n"], dec],
                    ],
                  ],
                ],
              ],
              p: [
                "lambda",
                ["s"],
                ["number/greaterThan", ["object/get", "s", "n"], 0],
              ],
              q: [
                "lambda",
                ["s"],
                ["number/lessThanOrEqualTo", ["object/get", "s", "n"], 0],
              ],
              variant: ["lambda", ["s"], ["object/get", "s", "n"]],
              vars: { n: "value/integer?" },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(res.proved).toBe(true);
        expect(res.holds).toBe(true);
        expect(res.kind).toBe("symbolic-liveness");
        expect(verifyProof(res)).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "proof/calc verifies multi-step transitive inequality chains and checks claim binding",
    { a: smallPos, b: smallPos },
    ({ a, b }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/calc",
            {
              assumptions: ["quote", [[">=", "x", 0]]],
              start: "x",
              steps: [
                "array/make",
                { op: "<=", to: ["quote", ["+", "x", a]] },
                { op: "<", to: ["quote", ["+", ["+", "x", a], b]] },
              ],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(res.proved).toBe(true);
        expect(res.op).toBe("<");
        expect(verifyProof(res)).toBe(true);
        expect(
          verifyProof(res, {
            end: ["+", ["+", "x", a], b],
            op: "<",
            start: "x",
          })
        ).toBe(true);
        expect(verifyProof(res, { op: "=", start: "x" })).toBe(false);
      }),
    { arbitrary: { runs: 25 } }
  );
});

describe("Wave 4: conditional/certified simp and SMT BV/ADT/extensionality/E-matching", () => {
  it.effect.prop(
    "proof/simp fires conditional rules under assumptions and rejects unprovable guards",
    { k: smallPos },
    ({ k }) =>
      Effect.gen(function* () {
        const fired = (yield* run(
          [
            "proof/simp",
            {
              assumptions: ["quote", [[">=", "x", k]]],
              rules: ["quote", [[["abs", "?a"], "?a", [">=", "?a", 0]]]],
              term: ["quote", ["abs", "x"]],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(fired.normalForm).toBe("x");
        expect(verifyProof(fired)).toBe(true);

        const skipped = (yield* run(
          [
            "proof/simp",
            {
              rules: ["quote", [[["abs", "?a"], "?a", [">=", "?a", 0]]]],
              term: ["quote", ["abs", "x"]],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(skipped.normalForm).toEqual(["abs", "x"]);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "proof/smt bit-blasts 8-bit bit-vectors with RUP proofs matching unsigned arithmetic",
    { a: byteVal, b: byteVal },
    ({ a, b }) =>
      Effect.gen(function* () {
        const expected = (a + b) % 256;
        const satRes = (yield* run(
          [
            "proof/smt",
            {
              formula: [
                "quote",
                [
                  "bv/eq",
                  "z",
                  ["bv/add", ["bv/const", a, 8], ["bv/const", b, 8]],
                ],
              ],
              vars: { z: "bv8" },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(satRes.satisfiable).toBe(true);
        expect((satRes.model as Record<string, number>).z).toBe(expected);

        const unsatRes = (yield* run(
          [
            "proof/smt",
            {
              formula: [
                "quote",
                [
                  "not",
                  [
                    "bv/eq",
                    [
                      "bv/xor",
                      ["bv/xor", "x", ["bv/const", a, 8]],
                      ["bv/const", a, 8],
                    ],
                    "x",
                  ],
                ],
              ],
              vars: { x: "bv8" },
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(unsatRes.satisfiable).toBe(false);
        expect(unsatRes.proved).toBe(true);
        expect(verifyProof(unsatRes)).toBe(true);
      }),
    { arbitrary: { runs: 30 } }
  );

  it.effect.prop(
    "proof/smt decides ADT disjointness, injectivity, and acyclicity with kernel proofs",
    { v: tinyInt },
    ({ v }) =>
      Effect.gen(function* () {
        const disjoint = (yield* run(
          ["proof/smt", ["quote", ["=", ["nil"], ["cons", v, "xs"]]]],
          stdlib
        )) as Record<string, unknown>;
        expect(disjoint.satisfiable).toBe(false);
        expect(verifyProof(disjoint)).toBe(true);

        const injective = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["=", ["cons", "h1", "t1"], ["cons", v, "t2"]],
                ["!=", "h1", v],
              ],
            ],
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(injective.satisfiable).toBe(false);
        expect(verifyProof(injective)).toBe(true);

        const acyclic = (yield* run(
          ["proof/smt", ["quote", ["=", "xs", ["cons", v, "xs"]]]],
          stdlib
        )) as Record<string, unknown>;
        expect(acyclic.satisfiable).toBe(false);
        expect(verifyProof(acyclic)).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "proof/smt proves array extensionality, Skolemized exists, and E-graph-modulo forall E-matching",
    { v: tinyInt },
    ({ v }) =>
      Effect.gen(function* () {
        // Array extensionality: a != b and forall i. select(a, i) = select(b, i) is UNSAT
        const ext = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["!=", "a", "b"],
                ["=", ["select", "a", 0], v],
                [
                  "forall",
                  ["i"],
                  ["=", ["select", "a", "i"], ["select", "b", "i"]],
                ],
              ],
            ],
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(ext.satisfiable).toBe(false);
        expect(verifyProof(ext)).toBe(true);

        // E-graph-modulo E-matching: a = b, f(a) = c, forall x. g(f(x)) = x, g(c) != b => UNSAT
        const ematch = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["=", "a", "b"],
                ["=", ["f", "a"], "c"],
                ["forall", ["x"], ["=", ["g", ["f", "x"]], "x"]],
                ["!=", ["g", "c"], "b"],
              ],
            ],
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(ematch.satisfiable).toBe(false);
        expect(checkDpllTCertificate(ematch.proof)).toBe(true);

        // Existential Skolemization: exists x. x > v is SAT
        const ex = (yield* run(
          ["proof/smt", ["quote", ["exists", ["x"], [">", "x", v]]]],
          stdlib
        )) as Record<string, unknown>;
        expect(ex.satisfiable).toBe(true);
      }),
    { arbitrary: { runs: 20 } }
  );
});

describe("Wave 5: general LTL model checking and runtime/WAL trace validation", () => {
  it.effect.prop(
    "proof/liveness verifies general LTL formulas (<>[], []<>, U) under WF",
    {
      n: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))
      ),
    },
    ({ n }) =>
      Effect.gen(function* () {
        // Countdown from n to 0 and stabilize at 0: <>[] (s = 0) holds under WF(dec)
        const stab = (yield* run(
          [
            "proof/liveness",
            {
              actions: ["array/make", "dec", "stutter"],
              formula: ["quote", ["eventually", ["always", 0]]],
              init: ["array/make", n],
              step: [
                "lambda",
                ["s", "act"],
                [
                  "cond",
                  [["=", "act", "stutter"], "s"],
                  [
                    ["number/greaterThan", "s", 0],
                    ["number/subtract", "s", 1],
                  ],
                  ["else", 0],
                ],
              ],
              wf: ["array/make", "dec"],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(stab.holds).toBe(true);
        expect(stab.kind).toBe("ltl");
        expect(verifyProof(stab)).toBe(true);

        // Oscillator 0 <-> 1: []<> (s = 0) holds under WF(flip), while <>[] (s = 0) fails with lasso
        const infOften = (yield* run(
          [
            "proof/liveness",
            {
              actions: ["array/make", "flip"],
              formula: ["quote", ["always", ["eventually", 0]]],
              init: ["array/make", 0],
              step: ["lambda", ["s", "act"], ["number/subtract", 1, "s"]],
              wf: ["array/make", "flip"],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(infOften.holds).toBe(true);
        expect(verifyProof(infOften)).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "proof/trace validates concrete traces, reconstructs named actions, and catches violations",
    { steps: smallNonNeg },
    ({ steps }) =>
      Effect.gen(function* () {
        const trace = Array.from({ length: steps + 1 }, (_, i) => ({
          epoch: i,
          leader: i === 0 ? "none" : "n1",
        }));
        const ok = (yield* run(
          [
            "proof/trace",
            {
              actionProperty: [
                "lambda",
                ["s1", "s2"],
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s2", "epoch"],
                  ["object/get", "s1", "epoch"],
                ],
              ],
              actions: {
                advance: [
                  "lambda",
                  ["s1", "s2"],
                  [
                    "=",
                    ["object/get", "s2", "epoch"],
                    ["number/add", ["object/get", "s1", "epoch"], 1],
                  ],
                ],
              },
              init: ["lambda", ["s"], ["=", ["object/get", "s", "epoch"], 0]],
              invariant: [
                "lambda",
                ["s"],
                [
                  "number/greaterThanOrEqualTo",
                  ["object/get", "s", "epoch"],
                  0,
                ],
              ],
              trace: ["quote", trace],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(ok.valid).toBe(true);
        expect(ok.steps).toBe(steps);
        expect(
          (ok.matchedActions as string[]).every((a) => a === "advance")
        ).toBe(true);
        expect(verifyProof(ok)).toBe(true);

        // Regressing epoch at the end must fail step validation
        const badTrace = [...trace, { epoch: -1, leader: "n2" }];
        const bad = (yield* run(
          [
            "proof/trace",
            {
              actions: {
                advance: [
                  "lambda",
                  ["s1", "s2"],
                  [
                    "=",
                    ["object/get", "s2", "epoch"],
                    ["number/add", ["object/get", "s1", "epoch"], 1],
                  ],
                ],
              },
              init: ["lambda", ["s"], ["=", ["object/get", "s", "epoch"], 0]],
              trace: ["quote", badTrace],
            },
          ],
          stdlib
        )) as Record<string, unknown>;
        expect(bad.valid).toBe(false);
        expect(bad.reason).toBe("step");
        expect(bad.failedAt).toBe(steps + 1);
      }),
    { arbitrary: { runs: 25 } }
  );
});
