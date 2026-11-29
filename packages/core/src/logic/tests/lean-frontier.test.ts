import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import {
  appTermId,
  checkCongruenceCertificate,
  EGraph,
  type RewriteRule,
} from "@/logic/euf";
import { verifyProof } from "@/logic/proof";
import { stdlib } from "@/modules";

const smallPosArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 1 }))
);
const smallNonNegArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 10, minimum: 0 }))
);
const chainLenArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: 1 }))
);

describe("Lean 4 frontier: EUF congruence, lemma chaining, and strong remainder induction", () => {
  it.prop(
    "produces kernel-verified CongruenceCertificates for arbitrary equality chains and E-matching rewrites",
    { len: chainLenArb },
    ({ len }) => {
      const g = new EGraph();
      const eqs: (readonly [string, string])[] = [];
      for (let i = 0; i < len; i += 1) {
        eqs.push([`x${i}`, `x${i + 1}`]);
      }
      const f0 = g.internApp("f", ["x0"]);
      const fn = g.internApp("f", [`x${len}`]);
      const g0 = g.internApp("g", [f0]);
      const gn = g.internApp("g", [fn]);

      const cert = g.refute(eqs, [[g0, gn]]);
      expect(cert).toBeDefined();
      expect(checkCongruenceCertificate(cert)).toBe(true);
      expect(verifyProof(cert)).toBe(true);

      // Tampering with the premises must fail kernel verification.
      const tampered = { ...cert, equalities: [] };
      expect(checkCongruenceCertificate(tampered)).toBe(false);
      expect(verifyProof(tampered)).toBe(false);

      // E-matching rewrite rule: rev(rev(?x)) = ?x refutes rev(rev(x0)) != x_len.
      const g2 = new EGraph();
      const r1 = g2.internApp("rev", ["x0"]);
      const r2 = g2.internApp("rev", [r1]);
      const rules: readonly RewriteRule[] = [
        {
          lhs: {
            args: [
              { args: [{ kind: "pvar", name: "x" }], fn: "rev", kind: "papp" },
            ],
            fn: "rev",
            kind: "papp",
          },
          name: "rev-involutive",
          rhs: { kind: "pvar", name: "x" },
        },
      ];
      const rewriteCert = g2.refute(eqs, [[r2, `x${len}`]], rules);
      expect(rewriteCert).toBeDefined();
      expect(checkCongruenceCertificate(rewriteCert)).toBe(true);
      expect(rewriteCert?.disequality).toEqual([
        appTermId("rev", [appTermId("rev", ["x0"])]),
        `x${len}`,
      ]);
    }
  );

  it.effect.prop(
    "decides EUF + linear arithmetic congruence in query and proof/prove with kernel-valid certificates",
    { c: smallPosArb, k: smallNonNegArb },
    ({ c, k }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "p",
              [
                "proof/prove",
                [
                  "not",
                  [
                    "exists",
                    ["?x", "?y", "?z", "?f", "?g"],
                    [
                      "and",
                      ["schema/fits?", "?x", "value/integer?"],
                      ["schema/fits?", "?y", "value/integer?"],
                      ["schema/fits?", "?z", "value/integer?"],
                      ["=", "?x", "?y"],
                      ["=", "?y", "?z"],
                      [
                        "not",
                        [
                          "=",
                          [
                            "number/add",
                            ["number/multiply", c, ["?g", ["?f", "?x"]]],
                            k,
                          ],
                          [
                            "number/add",
                            ["number/multiply", c, ["?g", ["?f", "?z"]]],
                            k,
                          ],
                        ],
                      ],
                    ],
                  ],
                ],
              ],
            ],
            {
              proved: ["object/get", "p", "proved"],
              valid: ["proof/valid?", "p"],
            },
          ],
          stdlib
        )) as { readonly proved: boolean; readonly valid: boolean };
        expect(res).toEqual({ proved: true, valid: true });

        // Without x = y, ?f(x) = ?f(y) is NOT forced and yields a clean counterexample.
        const sat = (yield* run(
          [
            "proof/prove",
            [
              "not",
              [
                "exists",
                ["?x", "?y", "?f"],
                [
                  "and",
                  ["schema/fits?", "?x", "value/integer?"],
                  ["schema/fits?", "?y", "value/integer?"],
                  ["not", ["=", ["?f", "?x"], ["?f", "?y"]]],
                ],
              ],
            ],
          ],
          stdlib
        )) as {
          readonly counterexample?: Record<string, unknown>;
          readonly proved: boolean;
        };
        expect(sat.proved).toBe(false);
        expect(sat.counterexample?.["?x"]).not.toEqual(
          sat.counterexample?.["?y"]
        );
      })
  );

  it.effect.prop(
    "chains verified lemmas via proof/prove { using } into kernel-checked lemma certificates and rejects forged lemmas",
    { s: smallNonNegArb, w1: smallPosArb, w2: smallPosArb },
    ({ s, w1, w2 }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "sq_nonneg",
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
                      ["number/lessThan", ["number/multiply", "?x", "?x"], 0],
                    ],
                  ],
                ],
              ],
            ],
            [
              "define",
              "weighted",
              [
                "proof/prove",
                [
                  "not",
                  [
                    "exists",
                    ["?a", "?b"],
                    [
                      "and",
                      ["schema/fits?", "?a", "value/integer?"],
                      ["schema/fits?", "?b", "value/integer?"],
                      [
                        "number/lessThan",
                        [
                          "number/add",
                          [
                            "number/multiply",
                            w1,
                            ["number/multiply", "?a", "?a"],
                          ],
                          [
                            "number/multiply",
                            w2,
                            ["number/multiply", "?b", "?b"],
                          ],
                          s,
                        ],
                        s,
                      ],
                    ],
                  ],
                ],
                { using: ["array/make", "sq_nonneg"] },
              ],
            ],
            {
              kind: ["object/get", ["object/get", "weighted", "proof"], "kind"],
              proved: ["object/get", "weighted", "proved"],
              valid: ["proof/valid?", "weighted"],
            },
          ],
          stdlib
        )) as {
          readonly kind: string;
          readonly proved: boolean;
          readonly valid: boolean;
        };
        expect(res).toEqual({ kind: "lemma", proved: true, valid: true });

        // Forged plain objects MUST be rejected by `using`.
        const forged = yield* Effect.exit(
          run(
            [
              "proof/prove",
              true,
              {
                using: [
                  "array/make",
                  { proof: { kind: "trivial", value: true }, proved: true },
                ],
              },
            ],
            stdlib
          )
        );
        expect(Exit.isFailure(forged)).toBe(true);
      })
  );

  it.effect.prop(
    "proves Euclid's gcd positivity by strong remainder induction with kernel-verified certificates",
    { offset: smallNonNegArb },
    ({ offset }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "gcd",
              [
                "lambda",
                ["a", "b"],
                [
                  "cond",
                  [["number/equals?", "b", 0], "a"],
                  ["else", ["gcd", "b", ["number/remainder", "a", "b"]]],
                ],
              ],
            ],
            [
              "define",
              "p",
              [
                "proof/prove",
                [
                  "not",
                  [
                    "exists",
                    ["?a", "?b"],
                    [
                      "and",
                      ["schema/fits?", "?a", "value/integer?"],
                      ["schema/fits?", "?b", "value/integer?"],
                      ["number/greaterThan", "?a", 0],
                      ["number/greaterThanOrEqualTo", "?b", 0],
                      [
                        "number/lessThanOrEqualTo",
                        ["number/add", ["gcd", "?a", "?b"], offset],
                        offset,
                      ],
                    ],
                  ],
                ],
              ],
            ],
            {
              proved: ["object/get", "p", "proved"],
              valid: ["proof/valid?", "p"],
            },
          ],
          stdlib
        )) as { readonly proved: boolean; readonly valid: boolean };
        expect(res).toEqual({ proved: true, valid: true });
      })
  );
});
