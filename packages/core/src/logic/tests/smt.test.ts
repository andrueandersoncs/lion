/**
 * Property-based tests for Lion's native DPLL(T) SMT solver (`proof/smt`) and
 * nonlinear symbolic inductive invariants (`proof/invariant`):
 * - Boolean + LIA/LRA disjunctive theory combination with kernel-verified
 *   `dpll-t` certificates (RUP + Farkas/split linear lemmas) and model soundness.
 * - Nelson-Oppen equality sharing between LIA (`x <= y ∧ y <= x`) and EUF
 *   (`f(x) != f(y)`), yielding kernel-checked congruence + RUP proofs.
 * - Multivariate polynomial identity cancellation and sum-of-squares (`sos`)
 *   non-negativity refutation with independent kernel verification & tamper checks.
 * - Nonlinear inductive invariants (`x^2 + y^2 >= 0`) proved end-to-end by
 *   `proof/invariant` via transparent DPLL(T) fallback.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { verifyProof } from "@/logic/proof";
import { stdlib } from "@/modules";

const smallPosArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
);
const nonNegArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 }))
);

describe("proof/smt (native DPLL(T) SMT solver)", () => {
  it.effect.prop(
    "combines CDCL SAT + LIA/LRA with kernel-checked dpll-t certificates and sound SAT models",
    { k: smallPosArb },
    ({ k }) =>
      Effect.gen(function* () {
        // UNSAT disjunctive arithmetic: (x >= k | x <= -k) & (x < k) & (x > -k)
        const unsat = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["or", [">=", "x", k], ["<=", "x", -k]],
                ["<", "x", k],
                [">", "x", -k],
              ],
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

        // Tampering with the RUP proof fails independent kernel verification
        expect(
          verifyProof({
            ...unsat.proof,
            rup: { clauses: [[1]], kind: "rup", proof: [[1]] },
          })
        ).toBe(false);

        // SAT boolean + arithmetic formula returns a concrete satisfying model
        const sat = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["implies", "flag", [">=", "x", k]],
                "flag",
                ["<=", "x", k + 2],
              ],
            ],
          ],
          stdlib
        )) as {
          readonly model: { readonly flag: boolean; readonly x: number };
          readonly satisfiable: boolean;
        };
        expect(sat.satisfiable).toBe(true);
        expect(sat.model.flag).toBe(true);
        expect(sat.model.x).toBeGreaterThanOrEqual(k);
        expect(sat.model.x).toBeLessThanOrEqual(k + 2);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "shares arithmetic-implied equalities into EUF (Nelson-Oppen) with kernel-verified congruence + RUP proofs",
    { shift: smallPosArb },
    ({ shift }) =>
      Effect.gen(function* () {
        // x + shift <= y + shift & y <= x implies x = y -> contradicts f(x) != f(y)
        const res = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["<=", ["+", "x", shift], ["+", "y", shift]],
                ["<=", "y", "x"],
                ["!=", ["f", "x"], ["f", "y"]],
              ],
            ],
          ],
          stdlib
        )) as {
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
          readonly satisfiable: boolean;
        };
        expect(res.satisfiable).toBe(false);
        expect(res.proved).toBe(true);
        expect(verifyProof(res.proof)).toBe(true);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "proves polynomial cancellation and sum-of-squares non-negativity with kernel-checked sos certificates",
    { c: nonNegArb, k: smallPosArb },
    ({ c, k }) =>
      Effect.gen(function* () {
        // Sum-of-squares: a^2 + b^2 + c < 0 is impossible for any c >= 0
        const sos = (yield* run(
          [
            "proof/smt",
            ["quote", ["<", ["+", ["*", "a", "a"], ["*", "b", "b"], c], 0]],
          ],
          stdlib
        )) as {
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
          readonly satisfiable: boolean;
        };
        expect(sos.satisfiable).toBe(false);
        expect(sos.proved).toBe(true);
        expect(verifyProof(sos.proof)).toBe(true);

        // Polynomial cancellation: (x + k)^2 - x^2 - 2*k*x != k^2 is UNSAT
        const cancel = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "!=",
                [
                  "-",
                  ["*", ["+", "x", k], ["+", "x", k]],
                  ["*", "x", "x"],
                  ["*", 2 * k, "x"],
                ],
                k * k,
              ],
            ],
          ],
          stdlib
        )) as {
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
          readonly satisfiable: boolean;
        };
        expect(cancel.satisfiable).toBe(false);
        expect(cancel.proved).toBe(true);
        expect(verifyProof(cancel.proof)).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "enables nonlinear sum-of-squares inductive invariants in proof/invariant with kernel-verified certificates",
    { delta: smallPosArb },
    ({ delta }) =>
      Effect.gen(function* () {
        const out = (yield* run(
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
                      ["=", ["object/get", "s", "x"], 0],
                      ["=", ["object/get", "s", "y"], 0],
                    ],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "number/greaterThanOrEqualTo",
                      [
                        "number/add",
                        [
                          "number/multiply",
                          ["object/get", "s", "x"],
                          ["object/get", "s", "x"],
                        ],
                        [
                          "number/multiply",
                          ["object/get", "s", "y"],
                          ["object/get", "s", "y"],
                        ],
                      ],
                      0,
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "x"],
                        ["number/add", ["object/get", "s", "x"], delta],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "y"],
                        ["number/subtract", ["object/get", "s", "y"], 1],
                      ],
                    ],
                  ],
                  property: [
                    "lambda",
                    ["s"],
                    [
                      "number/greaterThanOrEqualTo",
                      [
                        "number/add",
                        [
                          "number/multiply",
                          ["object/get", "s", "x"],
                          ["object/get", "s", "x"],
                        ],
                        [
                          "number/multiply",
                          ["object/get", "s", "y"],
                          ["object/get", "s", "y"],
                        ],
                      ],
                      0,
                    ],
                  ],
                  vars: { x: "value/integer?", y: "value/integer?" },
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

        expect(out.proved).toBe(true);
        expect(out.valid).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );
});
