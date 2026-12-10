/**
 * Property-based tests for TPTP-driven SMT soundness, FOF/EPR quantifier
 * instantiation, uninterpreted predicates, functional Skolemization, minimal
 * EUF conflict cores, and existential-chase proof-kernel verification.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { verifyProof } from "@/logic/proof";
import { stdlib } from "@/modules";

const smallNonNegArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 15, minimum: 0 }))
);
const smallPosArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 12, minimum: 1 }))
);
const chainLenArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 4, minimum: 2 }))
);
const predNameArb = Arbitrary.schema(Schema.Literals(["P", "Q", "F", "Alive"]));
const symNameArb = Arbitrary.schema(
  Schema.Literals(["a", "b", "c", "m", "n", "u"])
);
const opNameArb = Arbitrary.schema(Schema.Literals(["mul", "op", "dot", "g"]));

interface SmtOutcome {
  readonly model?: Readonly<Record<string, unknown>>;
  readonly proof?: Record<string, unknown>;
  readonly proved?: boolean;
  readonly reason?: string;
  readonly satisfiable: boolean;
  readonly unknown?: boolean;
}

describe("TPTP SMT soundness, FOF/EPR quantifiers, and chase proof verification", () => {
  it.effect.prop(
    "returns sound unknown (never false satisfiable: true) on non-SOS nonlinear arithmetic and unrefuted quantified formulas",
    { k: smallNonNegArb, sym: symNameArb },
    ({ k, sym }) =>
      Effect.gen(function* () {
        const nra = (yield* run(
          [
            "proof/prove",
            {
              formula: [
                "quote",
                [
                  "and",
                  [">", ["*", "x", "y"], k],
                  ["<=", "x", 0],
                  [">=", "y", 0],
                ],
              ],
              vars: { x: "real", y: "real" },
            },
          ],
          stdlib
        )) as SmtOutcome;
        expect(nra.satisfiable).toBe(false);
        expect(nra.unknown).toBe(true);
        expect(nra.reason).toBe("incomplete-theory");

        // Unrefuted group-like quantified formula must not return false SAT
        const grp = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "and",
                ["forall", ["x"], ["=", ["mul", "e", "x"], "x"]],
                ["forall", ["x"], ["=", ["mul", "x", "x"], "e"]],
                ["!=", ["mul", sym, "z"], ["mul", "z", sym]],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(grp.satisfiable).toBe(false);
        expect(grp.unknown).toBe(true);
        expect(grp.reason).toBe("quantifiers");
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "prunes cyclic sub-triggers cleanly without stalling and still proves valid involution consequences",
    { sym: symNameArb },
    ({ sym }) =>
      Effect.gen(function* () {
        // Satisfiable involution f(f(x)) = x & f(sym) != sym terminates quickly as unknown (no matching loop)
        const cyclic = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "and",
                ["forall", ["x"], ["=", ["f", ["f", "x"]], "x"]],
                ["!=", ["f", sym], sym],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(cyclic.satisfiable).toBe(false);
        expect(cyclic.unknown).toBe(true);

        // Actual contradiction f(f(sym)) != sym is still proved with kernel-valid certificate
        const unsat = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "and",
                ["forall", ["x"], ["=", ["f", ["f", "x"]], "x"]],
                ["!=", ["f", ["f", sym]], sym],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(unsat.satisfiable).toBe(false);
        expect(unsat.proved).toBe(true);
        expect(verifyProof(unsat.proof)).toBe(true);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "accepts direct uninterpreted predicate atoms in proof/smt with EUF congruence and sound SAT models",
    { pred: predNameArb, x: symNameArb },
    ({ pred, x }) =>
      Effect.gen(function* () {
        const y = `${x}_2`;
        const cong = (yield* run(
          [
            "proof/prove",
            ["quote", ["and", ["=", x, y], [pred, x], ["not", [pred, y]]]],
          ],
          stdlib
        )) as SmtOutcome;
        expect(cong.satisfiable).toBe(false);
        expect(cong.proved).toBe(true);
        expect(verifyProof(cong.proof)).toBe(true);

        // Without x = y, P(x) & !P(y) is genuinely satisfiable
        const sat = (yield* run(
          ["proof/prove", ["quote", ["and", [pred, x], ["not", [pred, y]]]]],
          stdlib
        )) as SmtOutcome;
        expect(sat.satisfiable).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "Skolemizes nested forall/exists with functional Skolem terms to prove Drinker's Paradox (SYN387+1)",
    { pred: predNameArb },
    ({ pred }) =>
      Effect.gen(function* () {
        // Direct negated form: forall y. exists x. (P(y) & !P(x))
        const direct = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "forall",
                ["y"],
                ["exists", ["x"], ["and", [pred, "y"], ["not", [pred, "x"]]]],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(direct.satisfiable).toBe(false);
        expect(direct.proved).toBe(true);
        expect(verifyProof(direct.proof)).toBe(true);

        // Negated existential form: not(exists y. forall x. (P(y) -> P(x)))
        const negated = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "not",
                [
                  "exists",
                  ["y"],
                  ["forall", ["x"], ["implies", [pred, "y"], [pred, "x"]]],
                ],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(negated.satisfiable).toBe(false);
        expect(negated.proved).toBe(true);
        expect(verifyProof(negated.proof)).toBe(true);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "proves multi-variable Horn transitivity chains of varying lengths via multi-trigger E-matching",
    { len: chainLenArb, pred: predNameArb },
    ({ len, pred }) =>
      Effect.gen(function* () {
        const edges: unknown[] = [];
        for (let i = 0; i < len; i += 1) {
          edges.push([pred, `n${i}`, `n${i + 1}`]);
        }
        const res = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "and",
                [
                  "forall",
                  ["x", "y", "z"],
                  [
                    "implies",
                    ["and", [pred, "x", "y"], [pred, "y", "z"]],
                    [pred, "x", "z"],
                  ],
                ],
                ...edges,
                ["not", [pred, "n0", `n${len}`]],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(res.satisfiable).toBe(false);
        expect(res.proved).toBe(true);
        expect(verifyProof(res.proof)).toBe(true);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "proves quantified TPTP PUZ001+1 (Dreadbury Mansion) for arbitrary resident names with kernel-checked proof",
    { tag: smallPosArb },
    ({ tag }) =>
      Effect.gen(function* () {
        const v = `agatha_${tag}`;
        const b = `butler_${tag}`;
        const c = `charles_${tag}`;
        const res = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "and",
                ["lives", v],
                ["lives", b],
                ["lives", c],
                ["!=", v, b],
                ["!=", v, c],
                ["!=", b, c],
                ["exists", ["x"], ["and", ["lives", "x"], ["killed", "x", v]]],
                [
                  "forall",
                  ["x"],
                  [
                    "implies",
                    ["lives", "x"],
                    ["or", ["=", "x", v], ["=", "x", b], ["=", "x", c]],
                  ],
                ],
                [
                  "forall",
                  ["x", "y"],
                  [
                    "implies",
                    ["killed", "x", "y"],
                    ["and", ["hates", "x", "y"], ["not", ["richer", "x", "y"]]],
                  ],
                ],
                [
                  "forall",
                  ["x"],
                  ["implies", ["hates", v, "x"], ["not", ["hates", c, "x"]]],
                ],
                [
                  "forall",
                  ["x"],
                  [
                    "implies",
                    ["and", ["lives", "x"], ["!=", "x", b]],
                    ["hates", v, "x"],
                  ],
                ],
                ["not", ["hates", v, b]],
                [
                  "forall",
                  ["x"],
                  [
                    "implies",
                    ["and", ["lives", "x"], ["not", ["richer", "x", v]]],
                    ["hates", b, "x"],
                  ],
                ],
                [
                  "forall",
                  ["x"],
                  ["implies", ["hates", v, "x"], ["hates", b, "x"]],
                ],
                [
                  "forall",
                  ["x"],
                  [
                    "implies",
                    ["lives", "x"],
                    [
                      "exists",
                      ["y"],
                      ["and", ["lives", "y"], ["not", ["hates", "x", "y"]]],
                    ],
                  ],
                ],
                ["not", ["killed", v, v]],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(res.satisfiable).toBe(false);
        expect(res.proved).toBe(true);
        expect(verifyProof(res.proof)).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "verifies existential-chase key-merge proofs in proof/valid? (in-memory and JSON) while rejecting forged concrete same pairs",
    { a: smallPosArb, delta: smallPosArb },
    ({ a, delta }) =>
      Effect.gen(function* () {
        const parent = `parent_${a}`;
        const proved = (yield* run(
          [
            "begin",
            ["relation", "person", ["p"]],
            ["relation", "mother", ["c", "m"], { key: ["c"] }],
            ["relation", "twin", ["x", "y"]],
            [
              "rule",
              ["exists", ["?m"], ["mother", "?p", "?m"]],
              ["person", "?p"],
            ],
            [
              "rule",
              ["mother", "?y", "?m"],
              ["and", ["twin", "?x", "?y"], ["mother", "?x", "?m"]],
            ],
            ["fact", ["person", "alice"]],
            ["fact", ["person", "bob"]],
            ["fact", ["twin", "alice", "bob"]],
            ["fact", ["mother", "bob", parent]],
            ["proof/prove", ["mother", "alice", parent]],
          ],
          stdlib
        )) as { readonly proved: boolean };
        expect(proved.proved).toBe(true);
        expect(verifyProof(proved)).toBe(true);
        // Round-tripped JSON proof must also verify cleanly
        expect(verifyProof(JSON.parse(JSON.stringify(proved)))).toBe(true);
        // Forged concrete same pairs remain rejected
        expect(verifyProof({ same: [a, a + delta] })).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "certifies complete EPR finite-Herbrand FNT satisfiability with consistent predicate models while keeping function-symbol formulas unknown",
    { pred: predNameArb, u: symNameArb },
    ({ pred, u }) =>
      Effect.gen(function* () {
        const v = `${u}_next`;
        const fnt = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "and",
                ["forall", ["x"], ["not", [pred, "x", "x"]]],
                [
                  "forall",
                  ["x", "y"],
                  ["implies", [pred, "x", "y"], ["not", [pred, "y", "x"]]],
                ],
                [pred, u, v],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(fnt.satisfiable).toBe(true);
        expect(fnt.unknown).toBeUndefined();
        expect(fnt.model?.[`${pred}(${u},${v})`]).toBe(true);
        expect(fnt.model?.[`${pred}(${v},${u})`]).toBe(false);
        expect(fnt.model?.[`${pred}(${u},${u})`]).toBe(false);
        expect(fnt.model?.[`${pred}(${v},${v})`]).toBe(false);

        // Adding a function symbol leaves the EPR fragment and stays soundly unknown
        const nonEpr = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "and",
                ["forall", ["x"], ["not", [pred, "x", ["succ", "x"]]]],
                [pred, u, v],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(nonEpr.satisfiable).toBe(false);
        expect(nonEpr.unknown).toBe(true);
        expect(nonEpr.reason).toBe("quantifiers");
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "proves EPR unsatisfiability completely even without ground predicate triggers",
    { c: symNameArb, p1: predNameArb },
    ({ c, p1 }) =>
      Effect.gen(function* () {
        const p2 = `${p1}_alt`;
        const res = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "and",
                ["=", c, c],
                ["forall", ["x"], ["or", [p1, "x"], [p2, "x"]]],
                ["forall", ["x"], ["not", [p1, "x"]]],
                ["forall", ["x"], ["not", [p2, "x"]]],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(res.satisfiable).toBe(false);
        expect(res.proved).toBe(true);
        expect(verifyProof(res.proof)).toBe(true);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "proves UEQ theorems (GRP001-1 and unique identity) via bounded E-graph equality saturation with kernel-valid proofs",
    { a: symNameArb, op: opNameArb },
    ({ a, op }) =>
      Effect.gen(function* () {
        const b = `${a}_other`;
        const e = `${a}_id`;
        const grp = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "and",
                ["forall", ["x"], ["=", [op, e, "x"], "x"]],
                ["forall", ["x"], ["=", [op, "x", e], "x"]],
                ["forall", ["x"], ["=", [op, "x", "x"], e]],
                [
                  "forall",
                  ["x", "y", "z"],
                  ["=", [op, [op, "x", "y"], "z"], [op, "x", [op, "y", "z"]]],
                ],
                ["!=", [op, a, b], [op, b, a]],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(grp.satisfiable).toBe(false);
        expect(grp.proved).toBe(true);
        expect(verifyProof(grp.proof)).toBe(true);
        expect(verifyProof(JSON.parse(JSON.stringify(grp.proof)))).toBe(true);

        // Uniqueness of left/right identity: op(e1, x) = x & op(x, e2) = x => e1 = e2
        const e1 = `${a}_left`;
        const e2 = `${a}_right`;
        const uniq = (yield* run(
          [
            "proof/prove",
            [
              "quote",
              [
                "and",
                ["forall", ["x"], ["=", [op, e1, "x"], "x"]],
                ["forall", ["x"], ["=", [op, "x", e2], "x"]],
                ["!=", e1, e2],
              ],
            ],
          ],
          stdlib
        )) as SmtOutcome;
        expect(uniq.satisfiable).toBe(false);
        expect(uniq.proved).toBe(true);
        expect(verifyProof(uniq.proof)).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "rejects forged dpll-t congruence ruleDefs that are not bound to proof.axioms",
    { a: symNameArb },
    ({ a }) =>
      Effect.sync(() => {
        const b = `${a}_other`;
        const base = {
          atoms: { 1: ["!=", a, b] },
          formula: ["!=", a, b],
          kind: "dpll-t",
          lemmas: [
            {
              certificate: {
                disequality: [a, b],
                equalities: [],
                kind: "congruence",
                ruleDefs: [
                  {
                    lhs: { id: a, kind: "pconst" },
                    name: "forged_eq",
                    rhs: { id: b, kind: "pconst" },
                  },
                ],
                rules: ["forged_eq"],
                steps: [
                  {
                    kind: "rewrite",
                    left: a,
                    right: b,
                    rule: "forged_eq",
                    subst: {},
                  },
                ],
              },
              clause: [-1],
            },
          ],
          rup: {
            clauses: [[1], [-1]],
            kind: "rup",
            proof: [[]],
          },
        };
        // Rejected with empty axioms
        expect(verifyProof({ ...base, axioms: [] })).toBe(false);
        // Rejected with omitted axioms
        expect(verifyProof(base)).toBe(false);
        // Rejected with unrelated axiom
        expect(
          verifyProof({
            ...base,
            axioms: [{ body: ["=", "x", "x"], vars: ["x"] }],
          })
        ).toBe(false);
      }),
    { arbitrary: { runs: 12 } }
  );
});
