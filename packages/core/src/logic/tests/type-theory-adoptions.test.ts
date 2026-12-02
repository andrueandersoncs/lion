/**
 * Property-based tests for the 5 Set-Theory-to-Type-Theory adoptions:
 * 1. `schema/scalarset` opaque equality-only atoms + symmetry soundness guard
 * 2. Sorted `exists` binders (`["exists", [["?x", schema], ...], body]`)
 * 3. `proof/transport` + zero-solver `transport-kernel` (refinement & bijection)
 * 4. Dependent `lambda` contracts, `schema/fn` chaperone & Π-subtyping, `schema/dependent` Σ-records
 * 5. Strictly-positive `schema/inductive` descriptors + total `schema/elim` recursor
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { lint } from "@/analysis/lint";
import { run } from "@/evaluation/evaluate";
import { decodeWire, encodeWire } from "@/evaluation/wire";
import { includes } from "@/logic/inclusion";
import { toJsonSchema } from "@/logic/json-schema";
import { verifyProof } from "@/logic/proof";
import { ScalarsetAtom } from "@/logic/terms";
import { verifyTransportCertificate } from "@/logic/transport-kernel";
import { stdlib } from "@/modules";

const smallSize = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))
);
const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -12, maximum: 12 }))
);
const smallNonNeg = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }))
);
const nonZeroShift = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))
);

describe("Adoption 1: schema/scalarset opaque types and symmetry soundness", () => {
  it.effect.prop(
    "scalarset lists exactly n distinct opaque atoms, separates domains, rejects ordering, and round-trips through wire format",
    { n: smallSize },
    ({ n }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "begin",
            ["define", "A", ["schema/scalarset", "NodeA", n]],
            ["define", "B", ["schema/scalarset", "NodeB", n]],
            ["define", "xs", ["find", "?x", ["schema/fits?", "?x", "A"]]],
            ["define", "ys", ["find", "?y", ["schema/fits?", "?y", "B"]]],
            ["define", "a0", ["array/at", "xs", 0]],
            ["define", "b0", ["array/at", "ys", 0]],
            [
              "define",
              "cmpErr",
              [
                "func/catch",
                ["lambda", [], ["value/compare", "a0", "a0"]],
                ["lambda", ["e"], ["object/get", "e", "message"]],
              ],
            ],
            [
              "define",
              "sortErr",
              [
                "func/catch",
                ["lambda", [], ["array/sort", "xs"]],
                ["lambda", ["e"], ["object/get", "e", "message"]],
              ],
            ],
            {
              a0: "a0",
              aFitsA: ["schema/fits?", "a0", "A"],
              aFitsB: ["schema/fits?", "a0", "B"],
              b0: "b0",
              cmpErr: "cmpErr",
              countA: ["array/length", "xs"],
              countB: ["array/length", "ys"],
              eqSelf: ["=", "a0", "a0"],
              neqCross: ["not", ["=", "a0", "b0"]],
              sortErr: "sortErr",
              xs: "xs",
            },
          ],
          stdlib
        )) as {
          a0: ScalarsetAtom;
          aFitsA: boolean;
          aFitsB: boolean;
          b0: ScalarsetAtom;
          cmpErr: string;
          countA: number;
          countB: number;
          eqSelf: boolean;
          neqCross: boolean;
          sortErr: string;
          xs: readonly ScalarsetAtom[];
        };

        expect(res.countA).toBe(n);
        expect(res.countB).toBe(n);
        expect(res.aFitsA).toBe(true);
        expect(res.aFitsB).toBe(false);
        expect(res.eqSelf).toBe(true);
        expect(res.neqCross).toBe(true);
        expect(res.cmpErr).toContain("equality (=) only");
        if (n >= 2) {
          expect(res.sortErr).toContain("equality (=) only");
        }

        // Lossless wire round-trip
        for (const atom of res.xs) {
          expect(atom).toBeInstanceOf(ScalarsetAtom);
          const decoded = yield* decodeWire(encodeWire(atom));
          expect(decoded).toBeInstanceOf(ScalarsetAtom);
          expect((decoded as ScalarsetAtom).domain).toBe(atom.domain);
          expect((decoded as ScalarsetAtom).index).toBe(atom.index);
          expect((decoded as ScalarsetAtom).size).toBe(atom.size);
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "proof/liveness and proof/refines reject non-equivariant or property-breaking custom symmetry canonicalizers, while accepting scalarset symmetry",
    {
      n: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 4 }))
      ),
    },
    ({ n }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "begin",
            ["define", "Proc", ["schema/scalarset", ["quote", "Proc"], n]],
            ["define", "procs", ["find", "?p", ["schema/fits?", "?p", "Proc"]]],
            ["define", "p0", ["array/at", "procs", 0]],
            [
              "define",
              "liveOk",
              [
                "proof/liveness",
                {
                  init: ["array/make", { active: "p0", ok: true }],
                  invariant: ["lambda", ["s"], ["object/get", "s", "ok"]],
                  step: [
                    "lambda",
                    ["s"],
                    [
                      "array/make",
                      { active: ["object/get", "s", "active"], ok: true },
                    ],
                  ],
                  symmetry: "scalarset",
                },
              ],
            ],
            [
              "define",
              "badLiveErr",
              [
                "func/catch",
                [
                  "lambda",
                  [],
                  [
                    "proof/liveness",
                    {
                      init: ["array/make", { x: 0 }, { x: 1 }],
                      invariant: [
                        "lambda",
                        ["s"],
                        ["=", ["object/get", "s", "x"], 1],
                      ],
                      step: [
                        "lambda",
                        ["s"],
                        ["array/make", { x: ["object/get", "s", "x"] }],
                      ],
                      symmetry: ["lambda", ["_s"], { x: 1 }],
                    },
                  ],
                ],
                ["lambda", ["e"], ["object/get", "e", "message"]],
              ],
            ],
            [
              "define",
              "badRefineErr",
              [
                "func/catch",
                [
                  "lambda",
                  [],
                  [
                    "proof/refines",
                    {
                      abstract: {
                        init: ["array/make", { y: 0 }],
                        step: ["lambda", ["_a", "_b"], true],
                      },
                      concrete: {
                        init: ["array/make", { x: 0 }],
                        step: [
                          "lambda",
                          ["s"],
                          [
                            "cond",
                            [
                              ["=", ["object/get", "s", "x"], 0],
                              ["array/make", { x: 1 }],
                            ],
                            ["else", ["array/make", { x: 1 }]],
                          ],
                        ],
                      },
                      map: ["lambda", ["s"], { y: ["object/get", "s", "x"] }],
                      symmetry: ["lambda", ["_s"], { x: 0 }],
                    },
                  ],
                ],
                ["lambda", ["e"], ["object/get", "e", "message"]],
              ],
            ],
            {
              badLiveErr: "badLiveErr",
              badRefineErr: "badRefineErr",
              liveOk: ["object/get", "liveOk", "proved"],
            },
          ],
          stdlib
        )) as {
          badLiveErr: string;
          badRefineErr: string;
          liveOk: boolean;
        };

        expect(res.liveOk).toBe(true);
        expect(res.badLiveErr).toContain("symmetry canonicalizer");
        expect(res.badRefineErr).toContain("symmetry canonicalizer");
      }),
    { arbitrary: { runs: 10 } }
  );
});

describe("Adoption 2: sorted exists binders", () => {
  it.effect.prop(
    "sorted exists matches desugared schema/fits? across plain code, query, find, rule, why, assuming, and passes lint cleanly",
    {
      hi: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 8 }))
      ),
      lo: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -3, maximum: 2 }))
      ),
      target: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 10 }))
      ),
    },
    ({ hi, lo, target }) =>
      Effect.gen(function* () {
        const rangeSchema = [
          "schema/allOf",
          "value/integer?",
          ["lambda", ["n"], ["number/greaterThanOrEqualTo", "n", lo]],
          ["lambda", ["n"], ["number/lessThanOrEqualTo", "n", hi]],
        ];
        const prog = [
          "begin",
          ["define", "Range", rangeSchema],
          ["relation", "goal", ["t"]],
          ["relation", "hit_sorted", ["t"]],
          ["relation", "hit_plain", ["t"]],
          ["fact", ["goal", target]],
          [
            "rule",
            ["hit_sorted", "?t"],
            ["goal", "?t"],
            ["exists", [["?x", "Range"]], ["=", "?x", "?t"]],
          ],
          [
            "rule",
            ["hit_plain", "?t"],
            ["goal", "?t"],
            [
              "exists",
              ["?x"],
              ["and", ["schema/fits?", "?x", "Range"], ["=", "?x", "?t"]],
            ],
          ],
          {
            assumingSorted: [
              "assuming",
              ["fact", ["goal", lo]],
              ["exists", [["?x", "Range"]], ["goal", "?x"]],
            ],
            inhabited: ["exists", [["?x", "Range"]], true],
            plainBool: [
              "exists",
              ["?x"],
              ["and", ["schema/fits?", "?x", "Range"], ["=", "?x", target]],
            ],
            queryPlain: ["query", ["hit_plain", "?t"]],
            querySorted: ["query", ["hit_sorted", "?t"]],
            sortedBool: ["exists", [["?x", "Range"]], ["=", "?x", target]],
            whyHit: ["why", ["hit_sorted", target]],
          },
        ];

        const res = (yield* run(prog, stdlib)) as {
          assumingSorted: boolean;
          inhabited: boolean;
          plainBool: boolean;
          queryPlain: readonly unknown[];
          querySorted: readonly unknown[];
          sortedBool: boolean;
          whyHit: unknown;
        };

        const expected = target >= lo && target <= hi;
        expect(res.sortedBool).toBe(expected);
        expect(res.sortedBool).toBe(res.plainBool);
        expect(res.querySorted).toEqual(res.queryPlain);
        expect(res.inhabited).toBe(true);
        expect(res.assumingSorted).toBe(true);
        expect(
          res.whyHit !== null &&
            typeof res.whyHit === "object" &&
            "rule" in (res.whyHit as Record<string, unknown>)
        ).toBe(expected);

        const findings = yield* lint(prog, Object.keys(stdlib));
        const varErrors = findings.filter(
          (f) => f.warning.includes("?x") || f.warning.includes("unbound")
        );
        expect(varErrors).toEqual([]);
      }),
    { arbitrary: { runs: 25 } }
  );
});

describe("Adoption 3: proof/transport and zero-solver transport-kernel", () => {
  it.effect.prop(
    "refinement transport lifts verified invariants and rejects tampered certificates",
    { bound: smallNonNeg },
    ({ bound }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "inv",
              [
                "proof/invariant",
                {
                  init: [
                    "lambda",
                    ["s"],
                    ["number/equals?", ["object/get", "s", "a"], bound],
                  ],
                  invariant: [
                    "lambda",
                    ["s"],
                    [
                      "number/greaterThanOrEqualTo",
                      ["object/get", "s", "a"],
                      bound,
                    ],
                  ],
                  next: [
                    "lambda",
                    ["s", "s2"],
                    [
                      "number/equals?",
                      ["object/get", "s2", "a"],
                      ["number/add", ["object/get", "s", "a"], 1],
                    ],
                  ],
                  vars: { a: "value/integer?" },
                },
              ],
            ],
            [
              "define",
              "ref",
              [
                "proof/refines",
                {
                  abstract: {
                    init: ["array/make", { a: bound }],
                    step: [
                      "lambda",
                      ["a1", "a2"],
                      [
                        "or",
                        [
                          "=",
                          ["object/get", "a2", "a"],
                          ["object/get", "a1", "a"],
                        ],
                        [
                          "=",
                          ["object/get", "a2", "a"],
                          ["number/add", ["object/get", "a1", "a"], 1],
                        ],
                      ],
                    ],
                  },
                  concrete: {
                    init: ["array/make", { c: bound }],
                    step: [
                      "lambda",
                      ["s"],
                      [
                        "cond",
                        [
                          [
                            "number/lessThan",
                            ["object/get", "s", "c"],
                            bound + 2,
                          ],
                          [
                            "array/make",
                            { c: ["number/add", ["object/get", "s", "c"], 1] },
                          ],
                        ],
                        ["else", ["array/make", "s"]],
                      ],
                    ],
                  },
                  map: ["lambda", ["s"], { a: ["object/get", "s", "c"] }],
                },
              ],
            ],
            [
              "define",
              "tr",
              ["proof/transport", { refinement: "ref", source: "inv" }],
            ],
            {
              tr: "tr",
              valid: ["proof/valid?", "tr"],
            },
          ],
          stdlib
        )) as {
          tr: Record<string, unknown>;
          valid: boolean;
        };

        expect(res.tr.proved).toBe(true);
        expect(res.valid).toBe(true);

        const cert = res.tr;
        expect(cert.kind).toBe("transport");
        expect(verifyTransportCertificate(cert, () => true)).toBe(true);
        expect(verifyTransportCertificate(cert, () => false)).toBe(false);

        // Tampering claim.abstractVars, claim.sourceKind, or mode must fail the pure kernel check
        const baseClaim = cert.claim as Record<string, unknown>;
        const tamperedVars = {
          ...cert,
          claim: { ...baseClaim, abstractVars: [] },
        };
        expect(verifyTransportCertificate(tamperedVars, () => true)).toBe(
          false
        );
        expect(verifyProof(tamperedVars)).toBe(false);

        const tamperedKind = {
          ...cert,
          claim: { ...baseClaim, sourceKind: "bmc" },
          source: { proved: true, proof: { kind: "bmc" } },
        };
        expect(verifyTransportCertificate(tamperedKind, () => true)).toBe(
          false
        );
        expect(verifyProof(tamperedKind)).toBe(false);

        const tamperedRef = {
          ...cert,
          refinement: {
            checkedStates: 1,
            checkedTransitions: 1,
            kind: "refinement",
            proved: true,
            refines: true,
          },
        };
        expect(verifyTransportCertificate(tamperedRef, () => true)).toBe(false);

        // Tampering mode must fail the pure kernel check
        const tamperedMode = {
          ...cert,
          mode: "equivalence",
        };
        expect(verifyTransportCertificate(tamperedMode, () => true)).toBe(
          false
        );
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "equivalence transport discharges linear bijections and refutes non-bijections",
    { offset: smallInt, wrongDelta: nonZeroShift },
    ({ offset, wrongDelta }) =>
      Effect.gen(function* () {
        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "src",
              [
                "proof/prove",
                [
                  "not",
                  [
                    "exists",
                    [["?x", "value/integer?"]],
                    ["not", ["=", ["number/add", "?x", 0], "?x"]],
                  ],
                ],
              ],
            ],
            [
              "define",
              "good",
              [
                "proof/transport",
                {
                  equivalence: {
                    codomain: "value/integer?",
                    domain: "value/integer?",
                    from: ["lambda", ["y"], ["number/subtract", "y", offset]],
                    to: ["lambda", ["x"], ["number/add", "x", offset]],
                  },
                  source: "src",
                },
              ],
            ],
            [
              "define",
              "bad",
              [
                "proof/transport",
                {
                  equivalence: {
                    codomain: "value/integer?",
                    domain: "value/integer?",
                    from: [
                      "lambda",
                      ["y"],
                      ["number/subtract", "y", offset + wrongDelta],
                    ],
                    to: ["lambda", ["x"], ["number/add", "x", offset]],
                  },
                  source: "src",
                },
              ],
            ],
            {
              badProved: ["object/get", "bad", "proved"],
              goodProved: ["object/get", "good", "proved"],
              goodValid: ["proof/valid?", "good"],
            },
          ],
          stdlib
        )) as {
          badProved: boolean;
          goodProved: boolean;
          goodValid: boolean;
        };

        expect(res.goodProved).toBe(true);
        expect(res.goodValid).toBe(true);
        expect(res.badProved).toBe(false);
      }),
    { arbitrary: { runs: 15 } }
  );
});

describe("Adoption 4: dependent lambda contracts, schema/fn, and schema/dependent", () => {
  it.effect.prop(
    "dependent lambda contracts, schema/fn chaperone, and schema/dependent enforce valid/invalid inputs and outputs",
    {
      a: smallInt,
      delta: nonZeroShift,
    },
    ({ a, delta }) =>
      Effect.gen(function* () {
        const hi = a + delta;
        const lo = a - delta;
        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "span",
              [
                "lambda",
                [
                  ["x", "value/integer?"],
                  [
                    "y",
                    [
                      "schema/allOf",
                      "value/integer?",
                      [
                        "lambda",
                        ["v"],
                        ["number/greaterThanOrEqualTo", "v", "x"],
                      ],
                    ],
                  ],
                ],
                ["number/subtract", "y", "x"],
                [
                  "schema/allOf",
                  "value/integer?",
                  ["lambda", ["r"], ["number/greaterThanOrEqualTo", "r", 0]],
                ],
              ],
            ],
            [
              "define",
              "FnInc",
              [
                "schema/fn",
                ["array/make", "value/integer?"],
                [
                  "lambda",
                  ["x"],
                  [
                    "schema/allOf",
                    "value/integer?",
                    ["lambda", ["r"], ["number/greaterThan", "r", "x"]],
                  ],
                ],
              ],
            ],
            [
              "define",
              "goodInc",
              [
                "schema/assert",
                ["lambda", ["x"], ["number/add", "x", 1]],
                "FnInc",
              ],
            ],
            [
              "define",
              "badInc",
              [
                "schema/assert",
                ["lambda", ["x"], ["number/subtract", "x", 1]],
                "FnInc",
              ],
            ],
            [
              "define",
              "Packet",
              [
                "schema/dependent",
                "kind",
                ["schema/anyOf", ["quote", "num"], ["quote", "str"]],
                [
                  "lambda",
                  ["k"],
                  [
                    "cond",
                    [
                      ["=", "k", ["quote", "num"]],
                      { payload: "value/integer?" },
                    ],
                    ["else", { payload: "value/string?" }],
                  ],
                ],
              ],
            ],
            {
              badParamFails: [
                "func/catch",
                ["lambda", [], ["span", hi, lo]],
                ["lambda", ["_e"], true],
              ],
              badReturnFails: [
                "func/catch",
                ["lambda", [], ["badInc", a]],
                ["lambda", ["_e"], true],
              ],
              callerBlameFails: [
                "func/catch",
                ["lambda", [], ["goodInc", ["quote", "not-an-int"]]],
                ["lambda", ["_e"], true],
              ],
              depBadNum: [
                "schema/fits?",
                { kind: "num", payload: "oops" },
                "Packet",
              ],
              depGoodNum: [
                "schema/fits?",
                { kind: "num", payload: a },
                "Packet",
              ],
              depGoodStr: [
                "schema/fits?",
                { kind: "str", payload: "ok" },
                "Packet",
              ],
              fnFits: ["schema/fits?", "goodInc", "FnInc"],
              goodIncOut: ["goodInc", a],
              spanOut: ["span", a, hi],
            },
          ],
          stdlib
        )) as {
          badParamFails: boolean;
          badReturnFails: boolean;
          callerBlameFails: boolean;
          depBadNum: boolean;
          depGoodNum: boolean;
          depGoodStr: boolean;
          fnFits: boolean;
          goodIncOut: number;
          spanOut: number;
        };

        expect(res.spanOut).toBe(delta);
        expect(res.badParamFails).toBe(true);
        expect(res.fnFits).toBe(true);
        expect(res.goodIncOut).toBe(a + 1);
        expect(res.badReturnFails).toBe(true);
        expect(res.callerBlameFails).toBe(true);
        expect(res.depGoodNum).toBe(true);
        expect(res.depGoodStr).toBe(true);
        expect(res.depBadNum).toBe(false);

        // Contravariant domain / covariant codomain Π-subtyping
        const schemas = (yield* run(
          {
            broadToNarrow: [
              "schema/fn",
              ["array/make", "value/number?"],
              "value/integer?",
            ],
            narrowToBroad: [
              "schema/fn",
              ["array/make", "value/integer?"],
              "value/number?",
            ],
          },
          stdlib
        )) as { broadToNarrow: unknown; narrowToBroad: unknown };
        expect(
          yield* includes(schemas.broadToNarrow, schemas.narrowToBroad)
        ).toBe(true);
        expect(
          yield* includes(schemas.narrowToBroad, schemas.broadToNarrow)
        ).toBe(false);
      }),
    { arbitrary: { runs: 20 } }
  );
});

describe("Adoption 5: schema/inductive and schema/elim", () => {
  it.effect.prop(
    "schema/inductive rejects non-strictly-positive or baseless definitions, checks recursive structures, and schema/elim satisfies ι-reduction",
    {
      a: smallInt,
      b: smallInt,
      depth: smallNonNeg,
    },
    ({ a, b, depth }) =>
      Effect.gen(function* () {
        const buildNat = (n: number): Record<string, unknown> =>
          n === 0 ? { tag: "Z" } : { pred: buildNat(n - 1), tag: "S" };
        const natVal = buildNat(depth);
        const treeVal = {
          left: { tag: "Leaf", val: a },
          right: { tag: "Leaf", val: b },
          tag: "Branch",
        };

        const res = (yield* run(
          [
            "begin",
            [
              "define",
              "Nat",
              [
                "schema/inductive",
                ["quote", "Nat"],
                { S: { pred: ["quote", "Nat"] }, Z: {} },
              ],
            ],
            [
              "define",
              "Tree",
              [
                "schema/inductive",
                ["quote", "Tree"],
                {
                  Branch: { left: ["quote", "Tree"], right: ["quote", "Tree"] },
                  Leaf: { val: "value/integer?" },
                },
              ],
            ],
            [
              "define",
              "Color",
              ["schema/inductive", ["quote", "Color"], { Blue: {}, Red: {} }],
            ],
            [
              "define",
              "toInt",
              [
                "schema/elim",
                "Nat",
                {
                  S: [
                    "lambda",
                    ["r"],
                    ["number/add", 1, ["object/get", "r", "pred"]],
                  ],
                  Z: ["lambda", ["_r"], 0],
                },
              ],
            ],
            [
              "define",
              "sumTree",
              [
                "schema/elim",
                "Tree",
                {
                  Branch: [
                    "lambda",
                    ["r"],
                    [
                      "number/add",
                      ["object/get", "r", "left"],
                      ["object/get", "r", "right"],
                    ],
                  ],
                  Leaf: ["lambda", ["r"], ["object/get", "r", "val"]],
                },
              ],
            ],
            {
              badFits: ["schema/fits?", { tag: "Bogus" }, "Nat"],
              baselessErr: [
                "func/catch",
                [
                  "lambda",
                  [],
                  [
                    "schema/inductive",
                    ["quote", "Loop"],
                    { Next: { x: ["quote", "Loop"] } },
                  ],
                ],
                ["lambda", ["e"], ["object/get", "e", "message"]],
              ],
              colors: ["find", "?c", ["schema/fits?", "?c", "Color"]],
              missingHandlerErr: [
                "func/catch",
                [
                  "lambda",
                  [],
                  ["schema/elim", "Nat", { Z: ["lambda", ["_r"], 0] }],
                ],
                ["lambda", ["e"], ["object/get", "e", "message"]],
              ],
              natFits: ["schema/fits?", ["quote", natVal], "Nat"],
              natInt: ["toInt", ["quote", natVal]],
              negPosErr: [
                "func/catch",
                [
                  "lambda",
                  [],
                  [
                    "schema/inductive",
                    ["quote", "Bad"],
                    {
                      Base: {},
                      Wrap: {
                        fn: [
                          "schema/fn",
                          ["array/make", ["quote", "Bad"]],
                          "value/boolean?",
                        ],
                      },
                    },
                  ],
                ],
                ["lambda", ["e"], ["object/get", "e", "message"]],
              ],
              treeFits: ["schema/fits?", ["quote", treeVal], "Tree"],
              treeSum: ["sumTree", ["quote", treeVal]],
            },
          ],
          stdlib
        )) as {
          badFits: boolean;
          baselessErr: string;
          colors: readonly unknown[];
          missingHandlerErr: string;
          natFits: boolean;
          natInt: number;
          negPosErr: string;
          treeFits: boolean;
          treeSum: number;
        };

        expect(res.natFits).toBe(true);
        expect(res.badFits).toBe(false);
        expect(res.treeFits).toBe(true);
        expect(res.natInt).toBe(depth);
        expect(res.treeSum).toBe(a + b);
        expect(res.colors).toHaveLength(2);
        expect(res.negPosErr).toContain("strict positivity");
        expect(res.baselessErr).toContain("base constructor");
        expect(res.missingHandlerErr).toContain("missing handler");

        // JSON Schema export includes $defs for schema/inductive
        const natSchema = yield* run(
          [
            "schema/inductive",
            ["quote", "Nat"],
            { S: { pred: ["quote", "Nat"] }, Z: {} },
          ],
          stdlib
        );
        const js = toJsonSchema(natSchema) as Record<string, unknown>;
        expect(js.$ref).toBe("#/$defs/Nat");
        expect(js.$defs).toBeDefined();
      }),
    { arbitrary: { runs: 15 } }
  );
});
