/**
 * Property-based tests for Lion's Track 3A & Track 3B verification frontiers:
 * - `proof/invariant`: TLAPS-style symbolic inductive invariants over unbounded
 *   integers (conservation laws, monotonicity) with kernel-verified certificates
 *   and exact initiation/consecution/safety counterexamples.
 * - `proof/bmc`: Apalache-style symbolic bounded model checking returning either
 *   exact symbolic counterexample traces or kernel-verified `bmc` certificates.
 * - `proof/simp`: terminating directed term rewriting (`rewrite` / `rewrite-eq`)
 *   with independent kernel certificate replay and tamper rejection.
 * - `proof/sat`: CDCL SAT solving with 1-UIP learning, model soundness on SAT
 *   instances, and independent kernel-checked RUP proofs on UNSAT instances
 *   (including pigeonhole contradictions and propositional tautologies).
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { verifyProof } from "@/logic/proof";
import { stdlib } from "@/modules";

const posInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))
);
const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -20, maximum: 20 }))
);
const depthArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 5 }))
);

describe("proof/invariant (TLAPS-style symbolic inductive invariants)", () => {
  it.effect.prop(
    "proves unbounded conservation invariant a + b = total with kernel-verified certificate",
    { total: posInt },
    ({ total }) =>
      Effect.gen(function* () {
        const result = (yield* run(
          [
            "begin",
            [
              "define",
              "res",
              [
                "proof/invariant",
                {
                  init: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      ["=", ["object/get", "s", "a"], total],
                      ["=", ["object/get", "s", "b"], 0],
                    ],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "and",
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s", "a"],
                        0,
                      ],
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s", "b"],
                        0,
                      ],
                      [
                        "=",
                        [
                          "number/add",
                          ["object/get", "s", "a"],
                          ["object/get", "s", "b"],
                        ],
                        total,
                      ],
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "and",
                      [
                        "number/greaterThanOrEqualTo",
                        ["object/get", "s", "a"],
                        1,
                      ],
                      [
                        "=",
                        ["object/get", "s2", "a"],
                        ["number/subtract", ["object/get", "s", "a"], 1],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "b"],
                        ["number/add", ["object/get", "s", "b"], 1],
                      ],
                    ],
                  ],
                  property: [
                    "lambda",
                    ["s"],
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", "b"],
                      total,
                    ],
                  ],
                  vars: { a: "value/integer?", b: "value/integer?" },
                },
              ],
            ],
            {
              proved: ["object/get", "res", "proved"],
              valid: ["proof/valid?", ["object/get", "res", "proof"]],
            },
          ],
          stdlib
        )) as { readonly proved: boolean; readonly valid: boolean };

        expect(result.proved).toBe(true);
        expect(result.valid).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "finds a consecution counterexample when a transition breaks the invariant",
    { step: posInt },
    ({ step }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/invariant",
            {
              init: ["lambda", ["x"], ["=", "x", 0]],
              invariant: [
                "lambda",
                ["x"],
                ["number/greaterThanOrEqualTo", "x", 0],
              ],
              next: [
                "lambda",
                ["x", "x2"],
                ["=", "x2", ["number/subtract", "x", step]],
              ],
              vars: "value/integer?",
            },
          ],
          stdlib
        )) as {
          readonly counterexample: {
            readonly from: number;
            readonly to: number;
          };
          readonly phase: string;
          readonly proved: boolean;
        };
        expect(res.proved).toBe(false);
        expect(res.phase).toBe("consecution");
        expect(res.counterexample.from).toBeGreaterThanOrEqual(0);
        expect(res.counterexample.to).toBeLessThan(0);
      }),
    { arbitrary: { runs: 10 } }
  );
});

describe("proof/bmc (Apalache-style symbolic bounded model checking)", () => {
  it.effect.prop(
    "proves bounded safety up to depth k and finds exact counterexample trace when violated at step k",
    { depth: depthArb },
    ({ depth }) =>
      Effect.gen(function* () {
        // Safe for depths 0..depth because counter starts at 0 and increments by 1 each step
        const safe = (yield* run(
          [
            "begin",
            [
              "define",
              "res",
              [
                "proof/bmc",
                {
                  depth,
                  init: ["lambda", ["x"], ["=", "x", 0]],
                  next: [
                    "lambda",
                    ["x", "x2"],
                    ["=", "x2", ["number/add", "x", 1]],
                  ],
                  property: [
                    "lambda",
                    ["x"],
                    ["number/lessThanOrEqualTo", "x", depth],
                  ],
                  vars: "value/integer?",
                },
              ],
            ],
            {
              proved: ["object/get", "res", "proved"],
              valid: ["proof/valid?", ["object/get", "res", "proof"]],
            },
          ],
          stdlib
        )) as { readonly proved: boolean; readonly valid: boolean };
        expect(safe.proved).toBe(true);
        expect(safe.valid).toBe(true);

        // Violated at exact step `depth` when property requires x < depth
        const unsafe = (yield* run(
          [
            "proof/bmc",
            {
              depth,
              init: ["lambda", ["x"], ["=", "x", 0]],
              next: [
                "lambda",
                ["x", "x2"],
                ["=", "x2", ["number/add", "x", 1]],
              ],
              property: ["lambda", ["x"], ["number/lessThan", "x", depth]],
              vars: "value/integer?",
            },
          ],
          stdlib
        )) as {
          readonly depth: number;
          readonly proved: boolean;
          readonly trace: readonly number[];
        };
        expect(unsafe.proved).toBe(false);
        expect(unsafe.depth).toBe(depth);
        expect(unsafe.trace).toEqual(
          Array.from({ length: depth + 1 }, (_, i) => i)
        );
      }),
    { arbitrary: { runs: 8 } }
  );
});

describe("proof/simp (directed rewriting with kernel certificates)", () => {
  it.effect.prop(
    "normalizes algebraic terms, proves equivalence, and rejects tampered rewrite certificates",
    { n: smallInt },
    ({ n }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "proof/simp",
            {
              rules: [
                "quote",
                [
                  [["+", "?x", 0], "?x"],
                  [["+", 0, "?x"], "?x"],
                  [["*", "?x", 1], "?x"],
                  [["*", "?x", 0], 0],
                ],
              ],
              target: ["quote", ["*", n, 1]],
              term: ["quote", ["+", ["*", n, 1], ["*", 99, 0]]],
            },
          ],
          stdlib
        )) as {
          readonly equal: boolean;
          readonly normalForm: unknown;
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
        };
        expect(res.proved).toBe(true);
        expect(res.equal).toBe(true);
        expect(res.normalForm).toBe(n);
        expect(verifyProof(res.proof)).toBe(true);

        // Tampering the target normal form must fail kernel verification
        expect(verifyProof({ ...res.proof, normalForm: n + 1 })).toBe(false);
      }),
    { arbitrary: { runs: 20 } }
  );
});

describe("proof/sat (CDCL SAT solver with RUP certificates)", () => {
  it.effect.prop(
    "produces kernel-verified RUP UNSAT proofs for tautology negations and valid models for SAT formulas",
    { seed: posInt },
    ({ seed }) =>
      Effect.gen(function* () {
        const a = `p_${seed}`;
        const b = `q_${seed}`;
        const c = `r_${seed}`;

        // Negation of transitivity of implication ((a => b) & (b => c)) => (a => c) is UNSAT
        const unsat = (yield* run(
          [
            "proof/sat",
            [
              "quote",
              ["and", ["implies", a, b], ["implies", b, c], a, ["not", c]],
            ],
          ],
          stdlib
        )) as {
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
          readonly satisfiable: boolean;
        };
        expect(unsat.satisfiable).toBe(false);
        expect(unsat.proved).toBe(true);
        expect(verifyProof(unsat.proof)).toBe(true);
        // Tampered RUP proof without empty clause fails kernel check
        expect(verifyProof({ ...unsat.proof, proof: [[1]] })).toBe(false);

        // Satisfiable 3-variable formula produces a genuine satisfying assignment
        const sat = (yield* run(
          [
            "proof/sat",
            ["quote", ["and", ["xor", a, b], ["implies", b, c], ["or", a, c]]],
          ],
          stdlib
        )) as {
          readonly model: Record<string, boolean>;
          readonly satisfiable: boolean;
        };
        expect(sat.satisfiable).toBe(true);
        const va = Boolean(sat.model[a]);
        const vb = Boolean(sat.model[b]);
        const vc = Boolean(sat.model[c]);
        expect(va !== vb).toBe(true);
        expect(!vb || vc).toBe(true);
        expect(va || vc).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect(
    "proves Pigeonhole Principle PHP(3, 2) UNSAT with a kernel-checked RUP certificate",
    () =>
      Effect.gen(function* () {
        // 3 pigeons (1,2,3) in 2 holes: p_{i,h} = (i-1)*2 + h
        // Every pigeon in some hole: [1,2], [3,4], [5,6]
        // At most one pigeon per hole: [-1,-3], [-1,-5], [-3,-5], [-2,-4], [-2,-6], [-4,-6]
        const php32 = [
          [1, 2],
          [3, 4],
          [5, 6],
          [-1, -3],
          [-1, -5],
          [-3, -5],
          [-2, -4],
          [-2, -6],
          [-4, -6],
        ];
        const res = (yield* run(["proof/sat", ["quote", php32]], stdlib)) as {
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
          readonly satisfiable: boolean;
        };
        expect(res.satisfiable).toBe(false);
        expect(res.proved).toBe(true);
        expect(verifyProof(res.proof)).toBe(true);
      })
  );
});
