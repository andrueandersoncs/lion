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

  it.effect.prop(
    "decides Theory of Arrays (select/store) and record updates (object/get/set) with kernel-verified array-axiom certificates",
    { v1: smallPosArb, v2: smallPosArb },
    ({ v1, v2 }) =>
      Effect.gen(function* () {
        const other = v2 === v1 ? v1 + 1 : v2;
        // Read-over-write same index combined with EUF + LIA inequality (bidirectional Nelson-Oppen)
        const rowSame = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["=", "b", ["store", "a", "i", v1]],
                ["<=", "i", "j"],
                ["<=", "j", "i"],
                ["<", ["select", "b", "j"], v1],
              ],
            ],
          ],
          stdlib
        )) as {
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
          readonly satisfiable: boolean;
        };
        expect(rowSame.satisfiable).toBe(false);
        expect(rowSame.proved).toBe(true);
        expect(verifyProof(rowSame.proof)).toBe(true);

        // Read-over-write distinct index: i < j implies select(store(a, i, v1), j) = select(a, j)
        const rowOther = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["=", "b", ["store", "a", "i", v1]],
                ["<", "i", "j"],
                ["!=", ["select", "b", "j"], ["select", "a", "j"]],
              ],
            ],
          ],
          stdlib
        )) as {
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
          readonly satisfiable: boolean;
        };
        expect(rowOther.satisfiable).toBe(false);
        expect(rowOther.proved).toBe(true);
        expect(verifyProof(rowOther.proof)).toBe(true);

        // Record updates with quoted string keys: setting "role" preserves "tier"
        const recProof = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["=", "r1", ["object/set", "r0", ["quote", "role"], v1]],
                [
                  "!=",
                  ["object/get", "r1", ["quote", "tier"]],
                  ["object/get", "r0", ["quote", "tier"]],
                ],
              ],
            ],
          ],
          stdlib
        )) as {
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
          readonly satisfiable: boolean;
        };
        expect(recProof.satisfiable).toBe(false);
        expect(recProof.proved).toBe(true);
        expect(verifyProof(recProof.proof)).toBe(true);

        // Tampering with an array-axiom certificate fails independent verification
        expect(
          verifyProof({
            array: "a",
            expected: other,
            index: "i",
            kind: "array-axiom",
            readIndex: "j",
            readOp: "select",
            readTerm: ["select", ["store", "a", "i", v1], "j"],
            rule: "row-same",
            value: v1,
            writeOp: "store",
          })
        ).toBe(false);

        // Satisfiable array formula forces i != j when written value != read value
        const satArr = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["=", ["select", ["store", "a", "i", v1], "j"], other],
                ["=", ["select", "a", "j"], other],
              ],
            ],
          ],
          stdlib
        )) as {
          readonly model: { readonly i: number; readonly j: number };
          readonly satisfiable: boolean;
        };
        expect(satArr.satisfiable).toBe(true);
        expect(satArr.model.i).not.toBe(satArr.model.j);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "proves non-1-inductive invariants automatically via k-induction with kernel-checked certificates",
    { base: nonNegArb, step: smallPosArb },
    ({ base, step }) =>
      Effect.gen(function* () {
        const makeSpec = (k: number, nextA: unknown) => ({
          init: [
            "lambda",
            ["s"],
            [
              "and",
              ["=", ["object/get", "s", "a"], base],
              ["=", ["object/get", "s", "b"], base],
            ],
          ],
          invariant: [
            "lambda",
            ["s"],
            ["number/greaterThanOrEqualTo", ["object/get", "s", "b"], base],
          ],
          k,
          next: [
            "lambda",
            ["s", "s2"],
            [
              "and",
              ["=", ["object/get", "s2", "a"], nextA],
              ["=", ["object/get", "s2", "b"], ["object/get", "s", "a"]],
            ],
          ],
          vars: { a: "value/integer?", b: "value/integer?" },
        });

        // 1-induction fails because s0.a is unconstrained
        const k1 = (yield* run(
          ["proof/invariant", makeSpec(1, base + step)],
          stdlib
        )) as { readonly phase?: string; readonly proved: boolean };
        expect(k1.proved).toBe(false);
        expect(k1.phase).toBe("consecution");

        // k=3 automatically discovers a k=2 inductive proof
        const k3 = (yield* run(
          ["proof/invariant", makeSpec(3, base + step)],
          stdlib
        )) as {
          readonly k?: number;
          readonly proof?: Record<string, unknown>;
          readonly proved: boolean;
        };
        expect(k3.proved).toBe(true);
        expect(k3.k).toBe(2);
        expect(k3.proof?.kind).toBe("k-induction");
        expect(verifyProof(k3.proof)).toBe(true);

        // Tampering with k-induction base array length fails kernel verification
        expect(verifyProof({ ...k3.proof, k: 3 })).toBe(false);

        // A genuinely broken pipeline fails during base case (depth 2) with a reachable trace
        const broken = (yield* run(
          ["proof/invariant", makeSpec(4, base - 1)],
          stdlib
        )) as {
          readonly counterexample?: readonly unknown[];
          readonly depth?: number;
          readonly phase?: string;
          readonly proved: boolean;
        };
        expect(broken.proved).toBe(false);
        expect(broken.phase).toBe("initiation");
        expect(broken.depth).toBe(2);
        expect(Array.isArray(broken.counterexample)).toBe(true);
        expect(broken.counterexample?.length).toBe(3);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "instantiates quantified forall axioms via E-matching with kernel-checked forall-inst certificates",
    { bound: nonNegArb, shift: smallPosArb },
    ({ bound, shift }) =>
      Effect.gen(function* () {
        // Involution law: forall x. inv(inv(x)) = x, a = b, inv(inv(a)) != b -> UNSAT
        const invol = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                ["forall", ["x"], ["=", ["inv", ["inv", "x"]], "x"]],
                ["=", "a", "b"],
                ["!=", ["inv", ["inv", "a"]], "b"],
              ],
            ],
          ],
          stdlib
        )) as {
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
          readonly satisfiable: boolean;
        };
        expect(invol.satisfiable).toBe(false);
        expect(invol.proved).toBe(true);
        expect(verifyProof(invol.proof)).toBe(true);

        // Quantified arithmetic axiom: forall i. i >= 0 => f(i) >= bound
        const mono = (yield* run(
          [
            "proof/smt",
            [
              "quote",
              [
                "and",
                [
                  "forall",
                  ["i"],
                  ["implies", [">=", "i", 0], [">=", ["f", "i"], bound]],
                ],
                [">=", "k", shift],
                ["<", ["f", "k"], bound],
              ],
            ],
          ],
          stdlib
        )) as {
          readonly proof: Record<string, unknown>;
          readonly proved: boolean;
          readonly satisfiable: boolean;
        };
        expect(mono.satisfiable).toBe(false);
        expect(mono.proved).toBe(true);
        expect(verifyProof(mono.proof)).toBe(true);

        // Tampering with a forall-inst certificate fails independent kernel verification
        expect(
          verifyProof({
            body: ["=", ["inv", ["inv", "x"]], "x"],
            instance: ["=", ["inv", ["inv", "a"]], "b"],
            kind: "forall-inst",
            subst: { x: "a" },
            vars: ["x"],
          })
        ).toBe(false);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "strengthens non-inductive invariants automatically via CTI-guided PDR-lite lemmas",
    { base: nonNegArb, step: smallPosArb },
    ({ base, step }) =>
      Effect.gen(function* () {
        const spec = {
          init: [
            "lambda",
            ["s"],
            [
              "and",
              ["=", ["object/get", "s", "x"], 0],
              ["=", ["object/get", "s", "y"], base],
            ],
          ],
          invariant: [
            "lambda",
            ["s"],
            ["number/greaterThanOrEqualTo", ["object/get", "s", "y"], base],
          ],
          next: [
            "lambda",
            ["s", "s2"],
            [
              "and",
              [
                "=",
                ["object/get", "s2", "x"],
                ["number/add", ["object/get", "s", "x"], step],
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
          vars: { x: "value/integer?", y: "value/integer?" },
        };

        // Plain 1-induction fails without auxiliary lemma x >= 0
        const plain = (yield* run(["proof/invariant", spec], stdlib)) as {
          readonly phase?: string;
          readonly proved: boolean;
        };
        expect(plain.proved).toBe(false);
        expect(plain.phase).toBe("consecution");

        // strengthen: true automatically discovers x >= 0 and produces a kernel-valid proof
        const auto = (yield* run(
          ["proof/invariant", { ...spec, strengthen: true }],
          stdlib
        )) as {
          readonly proof?: Record<string, unknown>;
          readonly proved: boolean;
          readonly strengthened?: readonly string[];
        };
        expect(auto.proved).toBe(true);
        expect(auto.strengthened).toContain("x >= 0");
        expect(verifyProof(auto.proof)).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "proof/optimize computes exact certified min and max optima, checks claims, and rejects tampered proofs",
    {
      cap: smallPosArb,
      floor: smallPosArb,
    },
    ({ cap, floor }) =>
      Effect.gen(function* () {
        const hi = floor + cap + 2;
        const maxRes = (yield* run(
          [
            "proof/optimize",
            "max",
            ["number/add", ["number/multiply", 2, "?x"], "?y"],
            [
              "and",
              ["schema/fits?", "?x", "value/integer?"],
              ["schema/fits?", "?y", "value/integer?"],
              ["number/greaterThanOrEqualTo", "?x", floor],
              ["number/lessThanOrEqualTo", "?x", hi],
              ["number/greaterThanOrEqualTo", "?y", 0],
              ["number/lessThanOrEqualTo", ["number/add", "?x", "?y"], hi + 3],
            ],
          ],
          stdlib
        )) as {
          readonly direction: string;
          readonly kind: string;
          readonly optimal: number;
          readonly status: string;
          readonly witness?: Record<string, number>;
        };
        const expectedMax = 2 * hi + 3;
        expect(maxRes.kind).toBe("optimize");
        expect(maxRes.direction).toBe("max");
        expect(maxRes.status).toBe("optimal");
        expect(maxRes.optimal).toBe(expectedMax);
        expect(verifyProof(maxRes)).toBe(true);
        expect(verifyProof(maxRes, { atMost: expectedMax })).toBe(true);
        expect(verifyProof(maxRes, { atMost: expectedMax - 1 })).toBe(false);
        expect(verifyProof({ ...maxRes, optimal: expectedMax - 1 })).toBe(
          false
        );

        const minRes = (yield* run(
          [
            "proof/optimize",
            "min",
            ["number/add", ["number/multiply", 3, "?a"], "?b"],
            [
              "and",
              ["schema/fits?", "?a", "value/integer?"],
              ["schema/fits?", "?b", "value/integer?"],
              ["number/greaterThanOrEqualTo", "?a", floor],
              ["number/greaterThanOrEqualTo", "?b", cap],
            ],
          ],
          stdlib
        )) as {
          readonly optimal: number;
          readonly status: string;
        };
        const expectedMin = 3 * floor + cap;
        expect(minRes.status).toBe("optimal");
        expect(minRes.optimal).toBe(expectedMin);
        expect(verifyProof(minRes)).toBe(true);
        expect(verifyProof(minRes, { atLeast: expectedMin })).toBe(true);
        expect(verifyProof(minRes, { atLeast: expectedMin + 1 })).toBe(false);

        const infeas = (yield* run(
          [
            "proof/optimize",
            "min",
            "?x",
            [
              "and",
              ["schema/fits?", "?x", "value/integer?"],
              ["number/greaterThanOrEqualTo", "?x", hi],
              ["number/lessThan", "?x", floor],
            ],
          ],
          stdlib
        )) as { readonly status: string };
        expect(infeas.status).toBe("infeasible");
        expect(verifyProof(infeas)).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );
});
