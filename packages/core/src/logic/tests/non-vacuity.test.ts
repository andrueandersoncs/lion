/**
 * Property-based non-vacuity and proof-kernel soundness tests covering:
 * - Trusted kernel rejection of forged `{ absent, because: [] }`, `vacuous: true`, and 0-state certificates.
 * - First-class `forall` and `implies` special forms across evaluation, queries, rules, assuming, and `proof/prove`.
 * - Non-vacuity witness enforcement across `forall`, `implies`, `not(exists ...)`, `using` lemmas,
 *   symbolic & Datalog `invariant`/`bmc`, finite & symbolic `proof/liveness` & `proof/refines`,
 *   `smt`, `proof/rules`, `proof/laws`, CRDT `certifyMergeAci`, and `proof/verify`.
 * - Strict option-key validation rejecting silently-ignored keys (`"bound"`, `"sorts"`, `"identity"`).
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { makeEnvironment } from "@/evaluation/environment";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { verifyProof } from "@/logic/proof";
import { certifyMergeAci } from "@/logic/verify";
import { stdlib } from "@/modules";
import { LionEnvironmentService } from "@/services/evaluation";

const smallInt = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const relIdent = Arbitrary.schema(
  Schema.Literals(["alpha", "beta", "gamma", "delta", "omega"])
);

const badOptionKey = Arbitrary.schema(
  Schema.Literals(["bound", "maxSteps", "timeoutMs", "unusedFlag"])
);

describe("non-vacuity and trusted proof-kernel soundness", () => {
  it.prop(
    "proof/valid? rejects forged empty-because absent trees, vacuous: true proofs, and 0-state certificates",
    {
      a: smallInt(-20, 20),
      b: smallInt(-20, 20),
      badCount: smallInt(-5, 0),
      goodCount: smallInt(1, 20),
      rel: relIdent,
    },
    ({ a, b, badCount, goodCount, rel }) => {
      // 1. Forged empty-`because` absent tree for non-ground logic goal (the original kernel bypass).
      expect(
        verifyProof({
          absent: ["exists", ["?x"], ["and", ["=", "?x", a], ["=", "?x", b]]],
          because: [],
        })
      ).toBe(false);
      expect(
        verifyProof({
          absent: ["=", a, b],
          because: [],
        })
      ).toBe(false);
      expect(
        verifyProof({
          absent: ["forall", ["?x"], ["=", "?x", a]],
          because: [],
        })
      ).toBe(false);

      // 2. Any proof record marked vacuous: true must fail proof/valid?.
      expect(
        verifyProof({
          absent: [rel, a],
          exhaustion: { checkedCases: goodCount, kind: "finite-exhaustion" },
          vacuous: true,
        })
      ).toBe(false);
      expect(
        verifyProof({
          checkedCases: goodCount,
          kind: "finite-exhaustion",
          vacuous: true,
        })
      ).toBe(false);

      // 3. Counts alone cannot establish exhaustion of a proposition.
      expect(
        verifyProof({
          checkedCases: badCount,
          kind: "finite-exhaustion",
        })
      ).toBe(false);
      expect(
        verifyProof({
          checkedCases: goodCount,
          kind: "finite-exhaustion",
        })
      ).toBe(false);

      // 4. 0-state finite-state-check, liveness, ltl, and refinement certificates must be rejected.
      expect(
        verifyProof({
          initIndices: [],
          invIndices: [],
          kind: "finite-state-check",
          phase: "initiation",
          stateCount: 0,
        })
      ).toBe(false);
      expect(
        verifyProof({
          actions: [],
          edges: [],
          initial: [],
          kind: "liveness",
          pIndices: [],
          proved: true,
          qIndices: [],
          sf: [],
          states: 0,
          wf: [],
        })
      ).toBe(false);
      expect(
        verifyProof({
          acceptSets: [],
          actions: [],
          checkedStates: 0,
          edges: [],
          initial: [],
          kind: "ltl",
          productStates: 0,
          proved: true,
          sf: [],
          wf: [],
        })
      ).toBe(false);
      expect(
        verifyProof({
          abstractSteps: 0,
          checkedStates: 0,
          checkedTransitions: 0,
          initialChecked: 0,
          kind: "refinement",
          proved: true,
          stutteringSteps: 0,
        })
      ).toBe(false);
    },
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "first-class forall and implies emit kernel-valid witnesses when satisfiable and fail closed when vacuous",
    {
      gap: smallInt(1, 15),
      lo: smallInt(-10, 10),
    },
    ({ gap, lo }) =>
      Effect.gen(function* () {
        const hi = lo + gap;

        // Satisfiable universal theorem -> proved: true, valid certificate, concrete witness in [lo, hi].
        const validRes = (yield* run(
          [
            "begin",
            [
              "define",
              "p",
              [
                "proof/prove",
                [
                  "forall",
                  ["?x"],
                  [
                    "implies",
                    [
                      "and",
                      ["schema/fits?", "?x", "value/integer?"],
                      ["number/greaterThanOrEqualTo", "?x", lo],
                      ["number/lessThanOrEqualTo", "?x", hi],
                    ],
                    [
                      "number/greaterThanOrEqualTo",
                      ["number/add", "?x", 1],
                      lo,
                    ],
                  ],
                ],
              ],
            ],
            { proof: "p", valid: ["proof/valid?", "p"] },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly proof: {
            readonly proved: boolean;
            readonly trivial?: boolean;
            readonly vacuous?: boolean;
            readonly witness?: Record<string, unknown>;
          };
          readonly valid: boolean;
        };
        expect(validRes.proof.proved).toBe(true);
        expect(validRes.proof.vacuous).not.toBe(true);
        expect(validRes.proof.trivial).not.toBe(true);
        expect(validRes.valid).toBe(true);
        expect(validRes.proof.witness).toBeDefined();
        const wx = Number(validRes.proof.witness?.["?x"]);
        expect(Number.isInteger(wx)).toBe(true);
        expect(wx).toBeGreaterThanOrEqual(lo);
        expect(wx).toBeLessThanOrEqual(hi);

        // Contradictory antecedent (?x > hi ∧ ?x < lo) -> fail closed: proved: false, vacuous: true.
        const vacuousArith = (yield* run(
          [
            "begin",
            [
              "define",
              "p",
              [
                "proof/prove",
                [
                  "forall",
                  ["?x"],
                  [
                    "implies",
                    [
                      "and",
                      ["schema/fits?", "?x", "value/integer?"],
                      ["number/greaterThan", "?x", hi],
                      ["number/lessThan", "?x", lo],
                    ],
                    ["=", "?x", 999_999],
                  ],
                ],
              ],
            ],
            { proof: "p", valid: ["proof/valid?", "p"] },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly proof: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
          };
          readonly valid: boolean;
        };
        expect(vacuousArith.proof.proved).toBe(false);
        expect(vacuousArith.proof.vacuous).toBe(true);
        expect(vacuousArith.valid).toBe(false);

        // Empty finite domain -> fail closed: proved: false, vacuous: true.
        const vacuousEmpty = (yield* run(
          [
            "begin",
            [
              "define",
              "p",
              [
                "proof/prove",
                [
                  "forall",
                  ["?x"],
                  ["implies", ["in", "?x", ["array/make"]], ["=", 1, 2]],
                ],
              ],
            ],
            { proof: "p", valid: ["proof/valid?", "p"] },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly proof: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
          };
          readonly valid: boolean;
        };
        expect(vacuousEmpty.proof.proved).toBe(false);
        expect(vacuousEmpty.proof.vacuous).toBe(true);
        expect(vacuousEmpty.valid).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "forall and implies compose cleanly across plain evaluation, query, rule, find, assuming, and why",
    {
      a: smallInt(-10, 10),
      b: smallInt(-10, 10),
    },
    ({ a, b }) =>
      Effect.gen(function* () {
        const minVal = Math.min(a, b);
        const maxVal = Math.max(a, b);
        const res = (yield* run(
          [
            "begin",
            ["relation", "item", ["v"]],
            ["fact", ["item", a]],
            ["fact", ["item", b]],
            ["relation", "all_ge", ["bound"]],
            [
              "rule",
              ["all_ge", "?m"],
              ["item", "?m"],
              [
                "forall",
                ["?v"],
                [
                  "implies",
                  ["item", "?v"],
                  ["number/greaterThanOrEqualTo", "?v", "?m"],
                ],
              ],
            ],
            {
              assumed: [
                "assuming",
                ["fact", ["item", minVal - 1]],
                [
                  "query",
                  [
                    "forall",
                    ["?v"],
                    [
                      "implies",
                      ["item", "?v"],
                      ["number/greaterThanOrEqualTo", "?v", minVal],
                    ],
                  ],
                ],
              ],
              found: ["find", "?m", ["all_ge", "?m"]],
              plainFalse: ["implies", true, false],
              plainTrue: ["implies", false, false],
              whyMin: ["why", ["all_ge", minVal]],
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly assumed: readonly unknown[];
          readonly found: readonly number[];
          readonly plainFalse: boolean;
          readonly plainTrue: boolean;
          readonly whyMin: unknown;
        };

        expect(res.plainTrue).toBe(true);
        expect(res.plainFalse).toBe(false);
        expect(res.found).toEqual([minVal]);
        expect(res.assumed).toEqual([]);
        expect(verifyProof(res.whyMin)).toBe(true);
        expect(maxVal).toBeGreaterThanOrEqual(minVal);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "legacy not(exists ...) rejects vacuous domains even with verified using lemmas, and detects trivial tautologies without false positives",
    {
      gap: smallInt(1, 10),
      k: smallInt(-10, 10),
    },
    ({ gap, k }) =>
      Effect.gen(function* () {
        const hi = k + gap;
        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "lemma",
              [
                "proof/prove",
                [
                  "forall",
                  ["?x"],
                  [
                    "implies",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["=", ["number/add", "?x", 0], "?x"],
                  ],
                ],
              ],
            ],
            [
              "define",
              "vacuousWithLemma",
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
                      ["number/greaterThan", "?x", hi],
                      ["number/lessThan", "?x", k],
                      ["not", ["=", "?x", 0]],
                    ],
                  ],
                ],
                { using: ["array/make", "lemma"] },
              ],
            ],
            [
              "define",
              "reflexiveTrivial",
              [
                "proof/prove",
                [
                  "forall",
                  ["?x"],
                  [
                    "implies",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["=", "?x", "?x"],
                  ],
                ],
              ],
            ],
            [
              "define",
              "substantive",
              [
                "proof/prove",
                [
                  "forall",
                  ["?x"],
                  [
                    "implies",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["=", ["number/add", "?x", k], ["number/add", k, "?x"]],
                  ],
                ],
              ],
            ],
            {
              reflexiveTrivial: "reflexiveTrivial",
              substantive: "substantive",
              substantiveValid: ["proof/valid?", "substantive"],
              vacuousValid: ["proof/valid?", "vacuousWithLemma"],
              vacuousWithLemma: "vacuousWithLemma",
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly reflexiveTrivial: { readonly trivial?: boolean };
          readonly substantive: {
            readonly proved: boolean;
            readonly trivial?: boolean;
          };
          readonly substantiveValid: boolean;
          readonly vacuousValid: boolean;
          readonly vacuousWithLemma: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
          };
        };

        expect(res.vacuousWithLemma.proved).toBe(false);
        expect(res.vacuousWithLemma.vacuous).toBe(true);
        expect(res.vacuousValid).toBe(false);
        expect(res.reflexiveTrivial.trivial).toBe(true);
        expect(res.substantive.proved).toBe(true);
        expect(res.substantive.trivial).not.toBe(true);
        expect(res.substantiveValid).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "symbolic and Datalog invariant/bmc reject vacuous init or dead transitions and reject unknown option keys",
    {
      badKey: badOptionKey,
      k: smallInt(0, 15),
    },
    ({ badKey, k }) =>
      Effect.gen(function* () {
        // 1. Symbolic invariant with unsatisfiable init -> vacuous: true, proved: false.
        const emptyInitInv = (yield* run(
          [
            "proof/prove",
            {
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["number/greaterThan", ["object/get", "s", "x"], k],
                  ["number/lessThan", ["object/get", "s", "x"], k],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                ["number/greaterThanOrEqualTo", ["object/get", "s", "x"], k],
              ],
              next: [
                "lambda",
                ["s", "s2"],
                [
                  "=",
                  ["object/get", "s2", "x"],
                  ["number/add", ["object/get", "s", "x"], 1],
                ],
              ],
              vars: { x: "value/integer?" },
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as { readonly proved: boolean; readonly vacuous?: boolean };
        expect(emptyInitInv.proved).toBe(false);
        expect(emptyInitInv.vacuous).toBe(true);

        // 2. Symbolic invariant with satisfiable init but dead next -> vacuous: true, proved: false.
        const deadNextInv = (yield* run(
          [
            "proof/prove",
            {
              init: ["lambda", ["s"], ["=", ["object/get", "s", "x"], k]],
              invariant: [
                "lambda",
                ["s"],
                ["number/greaterThanOrEqualTo", ["object/get", "s", "x"], k],
              ],
              next: [
                "lambda",
                ["s", "s2"],
                [
                  "and",
                  ["number/greaterThan", ["object/get", "s2", "x"], k],
                  ["number/lessThan", ["object/get", "s2", "x"], k],
                ],
              ],
              vars: { x: "value/integer?" },
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as { readonly proved: boolean; readonly vacuous?: boolean };
        expect(deadNextInv.proved).toBe(false);
        expect(deadNextInv.vacuous).toBe(true);

        // 3. Valid symbolic invariant -> proved: true, proof/valid?: true, concrete witness.init.
        const goodInv = (yield* run(
          [
            "begin",
            [
              "define",
              "p",
              [
                "proof/prove",
                {
                  init: ["lambda", ["s"], ["=", ["object/get", "s", "x"], k]],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "x"],
                      k,
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "=",
                      ["object/get", "s2", "x"],
                      ["number/add", ["object/get", "s", "x"], 1],
                    ],
                  ],
                  vars: { x: "value/integer?" },
                },
              ],
            ],
            { proof: "p", valid: ["proof/valid?", "p"] },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly proof: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
            readonly witness?: { readonly init?: { readonly x?: unknown } };
          };
          readonly valid: boolean;
        };
        expect(goodInv.proof.proved).toBe(true);
        expect(goodInv.proof.vacuous).not.toBe(true);
        expect(goodInv.valid).toBe(true);
        expect(Number(goodInv.proof.witness?.init?.x)).toBe(k);

        // 4. Symbolic BMC with empty init -> vacuous: true, proved: false.
        const emptyBmc = (yield* run(
          [
            "proof/prove",
            {
              depth: 2,
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  ["number/greaterThan", ["object/get", "s", "x"], k],
                  ["number/lessThan", ["object/get", "s", "x"], k],
                ],
              ],
              next: [
                "lambda",
                ["s", "s2"],
                ["=", ["object/get", "s2", "x"], ["object/get", "s", "x"]],
              ],
              property: [
                "lambda",
                ["s"],
                ["number/greaterThanOrEqualTo", ["object/get", "s", "x"], k],
              ],
              vars: { x: "value/integer?" },
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as { readonly proved: boolean; readonly vacuous?: boolean };
        expect(emptyBmc.proved).toBe(false);
        expect(emptyBmc.vacuous).toBe(true);

        // 5. Unknown option key (including deprecated "bound") on BMC fails with error.
        const badBmcExit = yield* Effect.exit(
          run(
            [
              "proof/prove",
              {
                [badKey]: 3,
                depth: 2,
                init: ["lambda", ["s"], ["=", ["object/get", "s", "x"], k]],
                next: [
                  "lambda",
                  ["s", "s2"],
                  ["=", ["object/get", "s2", "x"], ["object/get", "s", "x"]],
                ],
                property: [
                  "lambda",
                  ["s"],
                  ["number/greaterThanOrEqualTo", ["object/get", "s", "x"], k],
                ],
                vars: { x: "value/integer?" },
              },
            ],
            stdlib,
            { database: new LogicDatabase() }
          )
        );
        expect(Exit.isFailure(badBmcExit)).toBe(true);

        // 6. Datalog invariant & BMC with empty init relation -> vacuous: true, proved: false.
        const emptyDatalog = (yield* run(
          [
            "begin",
            ["relation", "init_s", ["x"]],
            ["relation", "step_s", ["x", "x2"]],
            ["relation", "inv_s", ["x"]],
            ["fact", ["inv_s", k]],
            {
              bmc: [
                "proof/prove",
                {
                  depth: 2,
                  init: "init_s",
                  property: "inv_s",
                  step: "step_s",
                },
              ],
              inv: [
                "proof/prove",
                {
                  init: "init_s",
                  invariant: "inv_s",
                  step: "step_s",
                },
              ],
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly bmc: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
          };
          readonly inv: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
          };
        };
        expect(emptyDatalog.inv.proved).toBe(false);
        expect(emptyDatalog.inv.vacuous).toBe(true);
        expect(emptyDatalog.bmc.proved).toBe(false);
        expect(emptyDatalog.bmc.vacuous).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "finite and symbolic proof/liveness and proof/refines reject empty init, unreachable p, dead actions, and unknown options",
    {
      badKey: badOptionKey,
      start: smallInt(1, 8),
    },
    ({ badKey, start }) =>
      Effect.gen(function* () {
        // 1. Finite liveness: empty init and unreachable p both fail closed as vacuous.
        const finiteLiv = (yield* run(
          [
            "begin",
            ["relation", "empty_init", ["x"]],
            ["relation", "good_init", ["x"]],
            ["fact", ["good_init", start]],
            ["relation", "step", ["x", "x2"]],
            ["fact", ["step", start, 0]],
            ["fact", ["step", 0, 0]],
            ["relation", "p_never", ["x"]],
            ["fact", ["p_never", -99]],
            ["relation", "p_start", ["x"]],
            ["fact", ["p_start", start]],
            ["relation", "q_done", ["x"]],
            ["fact", ["q_done", 0]],
            [
              "define",
              "okLiv",
              [
                "proof/liveness",
                {
                  init: "good_init",
                  p: "p_start",
                  q: "q_done",
                  step: "step",
                  wf: ["quote", ["step"]],
                },
              ],
            ],
            {
              emptyInit: [
                "proof/liveness",
                {
                  init: "empty_init",
                  p: "p_start",
                  q: "q_done",
                  step: "step",
                },
              ],
              okLiv: "okLiv",
              okValid: ["proof/valid?", "okLiv"],
              unreachableP: [
                "proof/liveness",
                {
                  init: "good_init",
                  p: "p_never",
                  q: "q_done",
                  step: "step",
                },
              ],
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly emptyInit: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
          };
          readonly okLiv: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
          };
          readonly okValid: boolean;
          readonly unreachableP: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
          };
        };
        expect(finiteLiv.emptyInit.proved).toBe(false);
        expect(finiteLiv.emptyInit.vacuous).toBe(true);
        expect(finiteLiv.unreachableP.proved).toBe(false);
        expect(finiteLiv.unreachableP.vacuous).toBe(true);
        expect(finiteLiv.okLiv.proved).toBe(true);
        expect(finiteLiv.okLiv.vacuous).not.toBe(true);
        expect(finiteLiv.okValid).toBe(true);

        // 2. Symbolic liveness: unsatisfiable inv ∧ p fails closed as vacuous; valid countdown proves cleanly.
        const symLiv = (yield* run(
          [
            "begin",
            [
              "define",
              "vacuousSym",
              [
                "proof/liveness",
                {
                  fairAction: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "=",
                      ["object/get", "s2", "x"],
                      ["number/subtract", ["object/get", "s", "x"], 1],
                    ],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "x"],
                      0,
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "=",
                      ["object/get", "s2", "x"],
                      ["number/subtract", ["object/get", "s", "x"], 1],
                    ],
                  ],
                  p: [
                    "lambda",
                    ["s"],
                    ["number/lessThan", ["object/get", "s", "x"], 0],
                  ],
                  q: ["lambda", ["s"], ["=", ["object/get", "s", "x"], 0]],
                  variant: ["lambda", ["s"], ["object/get", "s", "x"]],
                  vars: { x: "value/integer?" },
                },
              ],
            ],
            [
              "define",
              "goodSym",
              [
                "proof/liveness",
                {
                  fairAction: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "and",
                      ["number/greaterThan", ["object/get", "s", "x"], 0],
                      [
                        "=",
                        ["object/get", "s2", "x"],
                        ["number/subtract", ["object/get", "s", "x"], 1],
                      ],
                    ],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "x"],
                      0,
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "or",
                      [
                        "and",
                        ["number/greaterThan", ["object/get", "s", "x"], 0],
                        [
                          "=",
                          ["object/get", "s2", "x"],
                          ["number/subtract", ["object/get", "s", "x"], 1],
                        ],
                      ],
                      [
                        "and",
                        ["=", ["object/get", "s", "x"], 0],
                        ["=", ["object/get", "s2", "x"], 0],
                      ],
                    ],
                  ],
                  p: [
                    "lambda",
                    ["s"],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "x"],
                      0,
                    ],
                  ],
                  q: ["lambda", ["s"], ["=", ["object/get", "s", "x"], 0]],
                  variant: ["lambda", ["s"], ["object/get", "s", "x"]],
                  vars: { x: "value/integer?" },
                },
              ],
            ],
            {
              goodSym: "goodSym",
              goodValid: ["proof/valid?", "goodSym"],
              vacuousSym: "vacuousSym",
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly goodSym: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
          };
          readonly goodValid: boolean;
          readonly vacuousSym: {
            readonly proved: boolean;
            readonly vacuous?: boolean;
          };
        };
        expect(symLiv.vacuousSym.proved).toBe(false);
        expect(symLiv.vacuousSym.vacuous).toBe(true);
        expect(symLiv.goodSym.proved).toBe(true);
        expect(symLiv.goodSym.vacuous).not.toBe(true);
        expect(symLiv.goodValid).toBe(true);

        // 3. Finite & symbolic refinement: empty concrete.init fails closed as vacuous.
        const refRes = (yield* run(
          [
            "begin",
            ["relation", "c_empty", ["x"]],
            ["relation", "c_step", ["x", "x2"]],
            ["relation", "a_init", ["x"]],
            ["fact", ["a_init", start]],
            ["relation", "a_step", ["x", "x2"]],
            ["fact", ["a_step", start, start]],
            {
              finiteEmpty: [
                "proof/prove",
                {
                  abstract: { init: "a_init", step: "a_step" },
                  concrete: { init: "c_empty", step: "c_step" },
                  map: ["lambda", ["s"], "s"],
                },
              ],
              symEmpty: [
                "proof/prove",
                {
                  abstract: {
                    init: [
                      "lambda",
                      ["a"],
                      ["=", ["object/get", "a", "y"], start],
                    ],
                    next: [
                      "lambda",
                      ["a", "a2"],
                      [
                        "=",
                        ["object/get", "a2", "y"],
                        ["object/get", "a", "y"],
                      ],
                    ],
                    vars: { y: "value/integer?" },
                  },
                  concrete: {
                    init: [
                      "lambda",
                      ["c"],
                      [
                        "and",
                        ["number/greaterThan", ["object/get", "c", "x"], start],
                        ["number/lessThan", ["object/get", "c", "x"], start],
                      ],
                    ],
                    next: [
                      "lambda",
                      ["c", "c2"],
                      [
                        "=",
                        ["object/get", "c2", "x"],
                        ["object/get", "c", "x"],
                      ],
                    ],
                    vars: { x: "value/integer?" },
                  },
                  map: ["lambda", ["c"], { y: ["object/get", "c", "x"] }],
                },
              ],
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly finiteEmpty: {
            readonly proved: boolean;
            readonly refines?: boolean;
            readonly vacuous?: boolean;
          };
          readonly symEmpty: {
            readonly proved: boolean;
            readonly refines?: boolean;
            readonly vacuous?: boolean;
          };
        };
        expect(refRes.finiteEmpty.proved).toBe(false);
        expect(refRes.finiteEmpty.refines).toBe(false);
        expect(refRes.finiteEmpty.vacuous).toBe(true);
        expect(refRes.symEmpty.proved).toBe(false);
        expect(refRes.symEmpty.refines).toBe(false);
        expect(refRes.symEmpty.vacuous).toBe(true);

        // 4. Unknown option key on proof/liveness fails with LogicError.
        const badLivExit = yield* Effect.exit(
          run(
            [
              "proof/liveness",
              {
                [badKey]: 1,
                init: "good_init",
                p: "p_start",
                q: "q_done",
                step: "step",
              },
            ],
            stdlib,
            { database: new LogicDatabase() }
          )
        );
        expect(Exit.isFailure(badLivExit)).toBe(true);
      }),
    { arbitrary: { runs: 8 } }
  );

  it.effect.prop(
    "SMT, proof/rules, proof/laws, certifyMergeAci, and proof/verify enforce non-vacuity and strict options",
    {
      k: smallInt(1, 12),
    },
    ({ k }) =>
      Effect.gen(function* () {
        // 1. SMT: contradictory ground and quantified axioms -> vacuous: true, proved: false; deprecated "sorts" -> error; constantOnly flagged.
        const smtContra = (yield* run(
          [
            "proof/prove",
            {
              axioms: [
                "quote",
                [
                  ["number/greaterThan", "x", k],
                  ["number/lessThan", "x", k],
                ],
              ],
              formula: ["quote", ["=", "x", 0]],
              vars: { x: "integer" },
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as { readonly proved: boolean; readonly vacuous?: boolean };
        expect(smtContra.proved).toBe(false);
        expect(smtContra.vacuous).toBe(true);

        const smtQuantContra = (yield* run(
          [
            "proof/prove",
            {
              axioms: [
                "quote",
                [
                  ["forall", ["u"], ["=", ["f", "u"], k]],
                  ["forall", ["u"], ["=", ["f", "u"], k + 1]],
                ],
              ],
              formula: ["quote", ["=", ["f", "a"], 999]],
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as { readonly proved: boolean; readonly vacuous?: boolean };
        expect(smtQuantContra.proved).toBe(false);
        expect(smtQuantContra.vacuous).toBe(true);

        const smtBadOpt = yield* Effect.exit(
          run(
            [
              "proof/prove",
              {
                formula: ["quote", ["=", "?x", "?x"]],
                sorts: { x: "integer" },
              },
            ],
            stdlib,
            { database: new LogicDatabase() }
          )
        );
        expect(Exit.isFailure(smtBadOpt)).toBe(true);

        const smtConst = (yield* run(
          [
            "proof/prove",
            {
              formula: ["quote", ["=", ["number/add", k, 1], k + 1]],
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as { readonly constantOnly?: boolean };
        expect(smtConst.constantOnly).toBe(true);

        // 2. proof/rules: rule with unsatisfiable body -> vacuous: true, proved: false.
        const vacuousRules = (yield* run(
          [
            "begin",
            [
              "schema",
              "PosInt",
              [
                "schema/allOf",
                "value/integer?",
                ["lambda", ["v"], ["number/greaterThanOrEqualTo", "v", k]],
              ],
            ],
            ["schema", "SrcRow", { v: "PosInt" }],
            ["schema", "OutRow", { v: "PosInt" }],
            ["relation", "src", ["v"], { schema: "SrcRow" }],
            ["relation", "out", ["v"]],
            [
              "rule",
              ["out", "?v"],
              ["src", "?v"],
              ["number/lessThan", "?v", k],
            ],
            ["proof/prove", "out", "OutRow"],
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as { readonly proved: boolean; readonly vacuous?: boolean };
        expect(vacuousRules.proved).toBe(false);
        expect(vacuousRules.vacuous).toBe(true);

        // 3. proof/laws: uninhabited domain schema -> vacuous: true, proved: false; deprecated "identity" key -> error.
        const emptyLaws = (yield* run(
          [
            "proof/prove",
            {
              domain: [
                "schema/allOf",
                "value/integer?",
                [
                  "lambda",
                  ["x"],
                  [
                    "and",
                    ["number/greaterThan", "x", k],
                    ["number/lessThan", "x", k],
                  ],
                ],
              ],
              laws: ["quote", ["commutative"]],
              op: ["lambda", ["a", "b"], ["number/add", "a", "b"]],
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as { readonly proved: boolean; readonly vacuous?: boolean };
        expect(emptyLaws.proved).toBe(false);
        expect(emptyLaws.vacuous).toBe(true);

        const badLawsOpt = yield* Effect.exit(
          run(
            [
              "proof/prove",
              {
                domain: "value/integer?",
                identity: 0,
                laws: ["quote", ["commutative"]],
                op: ["lambda", ["a", "b"], ["number/add", "a", "b"]],
              },
            ],
            stdlib,
            { database: new LogicDatabase() }
          )
        );
        expect(Exit.isFailure(badLawsOpt)).toBe(true);

        // 4. certifyMergeAci with empty fallbacks -> false (never vacuously certifies ACI).
        const emptyAci = yield* certifyMergeAci(
          (a: unknown, b: unknown) => Math.max(Number(a), Number(b)),
          ["number/max", "a", "b"],
          undefined,
          []
        ).pipe(
          Effect.provideService(LionEnvironmentService, makeEnvironment(stdlib))
        );
        expect(emptyAci).toBe(false);

        // 5. proof/verify: 100%-discarded requires -> vacuous: true, verdict: "incomplete".
        const vacuousVerify = (yield* run(
          [
            "proof/prove",
            {
              ensures: [
                "lambda",
                ["x", "r"],
                ["number/greaterThanOrEqualTo", "r", k],
              ],
              fn: ["lambda", ["x"], ["number/multiply", "x", "x"]],
              fuzzCases: 20,
              name: "impossible_req",
              requires: [
                "lambda",
                ["x"],
                [
                  "and",
                  ["number/greaterThan", "x", k],
                  ["number/lessThan", "x", k],
                ],
              ],
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as { readonly vacuous?: boolean; readonly verdict: string };
        expect(vacuousVerify.vacuous).toBe(true);
        expect(vacuousVerify.verdict).toBe("incomplete");
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "proof/prove rejects unknown explicit modes and unknown option keys on calm and explicit rules specs",
    {
      badMode: Arbitrary.schema(
        Schema.Literals(["livenes", "bogus", "smt2", "bmc-fast"])
      ),
      badKey: badOptionKey,
      rel: relIdent,
    },
    ({ badKey, badMode, rel }) =>
      Effect.gen(function* () {
        // 1. Unknown explicit mode on object spec fails instead of silently falling back.
        const badObjMode = yield* Effect.exit(
          run(
            [
              "proof/prove",
              {
                formula: ["quote", ["=", "x", "x"]],
                mode: badMode,
              },
            ],
            stdlib,
            { database: new LogicDatabase() }
          )
        );
        expect(Exit.isFailure(badObjMode)).toBe(true);

        // 2. Unknown explicit mode on array formula target fails instead of silently falling through to SMT.
        const badArrMode = yield* Effect.exit(
          run(
            ["proof/prove", ["quote", ["=", "x", "x"]], { mode: badMode }],
            stdlib,
            { database: new LogicDatabase() }
          )
        );
        expect(Exit.isFailure(badArrMode)).toBe(true);

        // 3. Unknown option key on CALM proof spec fails instead of silently checking the whole DB.
        const badCalm = yield* Effect.exit(
          run(
            [
              "begin",
              ["relation", rel, ["v"]],
              ["proof/prove", { [badKey]: rel, mode: "calm" }],
            ],
            stdlib,
            { database: new LogicDatabase() }
          )
        );
        expect(Exit.isFailure(badCalm)).toBe(true);

        // 4. Valid CALM proof spec succeeds and passes proof/valid?.
        const goodCalm = (yield* run(
          [
            "begin",
            ["relation", rel, ["v"]],
            ["define", "c", ["proof/prove", { mode: "calm", relation: rel }]],
            { cert: "c", valid: ["proof/valid?", "c"] },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as {
          readonly cert: { readonly proved: boolean };
          readonly valid: boolean;
        };
        expect(goodCalm.cert.proved).toBe(true);
        expect(goodCalm.valid).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "multi-branch Datalog absence proofs with deduplicated absent base-relation premises pass proof/valid? while bare top-level absent records remain rejected",
    {
      a: smallInt(1, 50),
      b: smallInt(51, 100),
      rel: relIdent,
    },
    ({ a, b, rel }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "begin",
            ["relation", "item", ["id", "tag"]],
            ["relation", "missing_flag", ["tag", "val"]],
            ["relation", "bad", ["id"]],
            [
              "fact",
              ["item", a, rel],
              ["item", b, rel],
              ["missing_flag", "other_tag", 1],
            ],
            [
              "rule",
              ["bad", "?x"],
              ["item", "?x", "?t"],
              ["missing_flag", "?t", "?_"],
            ],
            ["define", "p", ["proof/prove", ["not", ["bad", "?x"]]]],
            {
              proved: ["object/get", "p", "proved"],
              valid: ["proof/valid?", ["object/get", "p", "proof"]],
            },
          ],
          stdlib,
          { database: new LogicDatabase() }
        )) as { readonly proved: boolean; readonly valid: boolean };
        expect(res.proved).toBe(true);
        expect(res.valid).toBe(true);
        // Bare top-level absent record without because/certificate must still be rejected.
        expect(verifyProof({ absent: [rel, a] })).toBe(false);
        expect(
          verifyProof({ absent: ["exists", ["?x"], ["=", "?x", a]] })
        ).toBe(false);
      }),
    { arbitrary: { runs: 12 } }
  );
});
