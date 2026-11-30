import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import {
  type Certificate,
  checksProof,
  contradictionCertificate,
  type SplitCertificate,
} from "@/logic/certificate";
import { LogicDatabase } from "@/logic/database";
import {
  loadDatabaseFromProlly,
  MemoryBlockStore,
  snapshotDatabaseToProlly,
} from "@/logic/prolly";
import { checkDpllTCertificate } from "@/logic/smt";
import { loadDatabase, saveDatabase } from "@/logic/snapshot";
import { stdlib } from "@/modules";

const smallOdd = Arbitrary.map(
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ minimum: -20, maximum: 20 }))
  ),
  (m) => 2 * m + 1
);

const smallPos = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
);

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);

const fieldTag = Arbitrary.schema(
  Schema.Literals(["a", "b", "c", "node", "leaf", "item"])
);

describe("kernel and solver soundness properties", () => {
  it.effect.prop(
    "proof/invariant SMT fallback does not prove false real-sorted invariants as integer UNSAT",
    { k: smallOdd },
    ({ k }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const res = (yield* run(
          [
            "proof/invariant",
            {
              init: [
                "lambda",
                ["s"],
                [
                  "and",
                  [
                    "or",
                    ["=", ["number/multiply", 2, ["object/get", "s", "x"]], k],
                    [
                      "=",
                      [
                        "number/multiply",
                        ["object/get", "s", "x"],
                        ["object/get", "s", "x"],
                      ],
                      -1,
                    ],
                  ],
                  ["=", ["number/multiply", 2, ["object/get", "s", "x"]], k],
                ],
              ],
              invariant: [
                "lambda",
                ["s"],
                [
                  "not",
                  ["=", ["number/multiply", 2, ["object/get", "s", "x"]], k],
                ],
              ],
              next: [
                "lambda",
                ["s", "s2"],
                ["=", ["object/get", "s2", "x"], ["object/get", "s", "x"]],
              ],
              vars: { x: "value/number?" },
            },
          ],
          stdlib,
          { database: db }
        )) as { readonly proved: boolean };

        // x = k / 2 is a valid real number (value/number?) satisfying init and violating invariant.
        expect(res.proved).toBe(false);
      })
  );

  it.prop(
    "certificate checker rejects tightened Chvatal-Gomory rounding on real or unsorted variables",
    { a: smallPos, k: smallOdd },
    ({ a, k }) => {
      const twoA = 2 * a;
      const baseCert = {
        constraints: [
          { constant: -k, relation: "=" as const, sum: { x: twoA } },
        ],
        steps: [{ from: [[0, 1] as const], tightened: true }],
      };

      // Without integer sort declaration, tightening on variable x must be rejected.
      expect(checksProof(baseCert as Certificate)).toBe(false);

      // With x declared as real, tightening must be rejected (x = k / 2a is a real solution).
      expect(
        checksProof({ ...baseCert, sorts: { x: "real" } } as Certificate)
      ).toBe(false);

      // With x declared as integer, 2a*x = k (odd) is genuinely UNSAT by CG rounding.
      expect(
        checksProof({ ...baseCert, sorts: { x: "integer" } } as Certificate)
      ).toBe(true);
    }
  );

  it.prop(
    "certificate checker rejects integer dichotomy split on real or unsorted variables",
    { b: smallInt },
    ({ b }) => {
      // System: 2*x = 2*b + 1. Splitting on x <= b vs x >= b + 1 is ONLY valid for integers!
      const c = -(2 * b + 1);
      const baseLine = { constant: c, relation: "=" as const, sum: { x: 2 } };
      const lowLine = { constant: b, relation: ">=" as const, sum: { x: -1 } };
      const highLine = {
        constant: -(b + 1),
        relation: ">=" as const,
        sum: { x: 1 },
      };
      // low: -(2x - (2b+1)) + 2*(-x + b) = -4x + 4b + 1? Wait:
      // (2x - 2b - 1) + 2*(-x + b) = -1 >= 0 -> false!
      const lowCert: Certificate = {
        constraints: [baseLine, lowLine],
        steps: [
          {
            from: [
              [0, 1],
              [1, 2],
            ],
            tightened: false,
          },
        ],
      };
      // high: -(2x - 2b - 1) + 2*(x - b - 1) = -1 >= 0 -> false!
      const highCert: Certificate = {
        constraints: [baseLine, highLine],
        steps: [
          {
            from: [
              [0, -1],
              [1, 2],
            ],
            tightened: false,
          },
        ],
      };
      const splitCert: SplitCertificate = {
        bound: b,
        constraints: [baseLine],
        expr: { x: 1 },
        high: highCert,
        kind: "split",
        low: lowCert,
      };

      expect(checksProof(splitCert)).toBe(false);
      expect(checksProof({ ...splitCert, sorts: { x: "real" } })).toBe(false);
      expect(checksProof({ ...splitCert, sorts: { x: "integer" } })).toBe(true);
    }
  );

  it.effect.prop(
    "uninhabited recursive schema induction emits a directly kernel-valid induction proof",
    { field: fieldTag },
    ({ field }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const result = (yield* run(
          [
            "begin",
            ["schema", "Uninhabited", { [field]: "Uninhabited" }],
            [
              "proof/prove",
              [
                "not",
                [
                  "exists",
                  ["?x"],
                  ["and", ["schema/fits?", "?x", "Uninhabited"], ["=", 1, 1]],
                ],
              ],
            ],
          ],
          stdlib,
          { database: db }
        )) as {
          readonly proof: {
            readonly induction?: {
              readonly cases?: readonly Record<string, unknown>[];
              readonly kind?: string;
            };
            readonly kind?: string;
          };
          readonly proved: boolean;
        };

        expect(result.proved).toBe(true);
        // Must not have fallen back to { kind: "trivial", value: true }
        expect(result.proof.kind).not.toBe("trivial");
        const ind = result.proof.induction ?? result.proof;
        expect(ind.kind).toBe("induction");
        expect(
          yield* run(["proof/valid?", ["quote", ind]], stdlib, { database: db })
        ).toBe(true);
      })
  );

  it.prop(
    "DPLL(T) kernel rejects forged 0 > 0 contradiction lemma bound to unrelated linear atoms",
    { k: smallPos },
    ({ k }) => {
      // Atom 1 is (x >= k), satisfiable! Forging a 0 > 0 linear lemma for clause [-1] must fail.
      const forged = {
        atoms: {
          "1": [">=", "x", k],
        },
        kind: "dpll-t",
        lemmas: [
          {
            certificate: contradictionCertificate(),
            clause: [-1],
          },
        ],
        rup: {
          clauses: [[1], [-1]],
          kind: "rup",
          proof: [[]],
        },
      };
      expect(checkDpllTCertificate(forged)).toBe(false);
    }
  );

  it.effect.prop(
    "prolly snapshot round-trips custom-merge relations closing over local bindings identically to snapshot",
    { a: smallInt, b: smallInt, key: fieldTag },
    ({ a, b, key }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            [
              "define",
              "chooseMax",
              [
                "lambda",
                ["x", "y"],
                [
                  "cond",
                  [["number/greaterThan", "x", "y"], "x"],
                  ["else", "y"],
                ],
              ],
            ],
            [
              "relation",
              "score",
              ["k", "v"],
              {
                key: ["k"],
                merge: {
                  v: ["lambda", ["x", "y"], ["chooseMax", "x", "y"]],
                },
              },
            ],
            ["fact", ["score", ["quote", key], a]],
          ],
          stdlib,
          { database: db }
        );

        // Save/load via standard snapshot
        const snapProg = yield* saveDatabase(db);
        const fromSnap = yield* loadDatabase(snapProg, stdlib);
        yield* run(["fact", ["score", ["quote", key], b]], stdlib, {
          database: fromSnap,
        });
        const snapAnswer = yield* run(
          ["find", "?v", ["score", ["quote", key], "?v"]],
          stdlib,
          { database: fromSnap }
        );

        // Save/load via Prolly snapshot
        const store = new MemoryBlockStore();
        const root = yield* snapshotDatabaseToProlly(db, store);
        const fromProlly = yield* loadDatabaseFromProlly(root, store, stdlib);
        yield* run(["fact", ["score", ["quote", key], b]], stdlib, {
          database: fromProlly,
        });
        const prollyAnswer = yield* run(
          ["find", "?v", ["score", ["quote", key], "?v"]],
          stdlib,
          { database: fromProlly }
        );

        expect(prollyAnswer).toEqual(snapAnswer);
        expect(prollyAnswer).toEqual([Math.max(a, b)]);
      })
  );

  it.effect.prop(
    "proof/prove on conjunctions of universally quantified arithmetic goals returns a kernel-valid cases certificate",
    { a: smallPos, b: smallPos },
    ({ a, b }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const res = (yield* run(
          [
            "proof/prove",
            [
              "and",
              [
                "not",
                [
                  "exists",
                  ["?x"],
                  [
                    "and",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["number/greaterThanOrEqualTo", "?x", 0],
                    ["number/lessThan", ["number/add", "?x", a], a],
                  ],
                ],
              ],
              [
                "not",
                [
                  "exists",
                  ["?y"],
                  [
                    "and",
                    ["schema/fits?", "?y", "value/integer?"],
                    ["number/greaterThanOrEqualTo", "?y", 0],
                    ["number/lessThan", ["number/add", "?y", b], b],
                  ],
                ],
              ],
            ],
          ],
          stdlib,
          { database: db }
        )) as {
          readonly proof?: {
            readonly cases?: readonly unknown[];
            readonly kind?: string;
          };
          readonly proved: boolean;
        };

        expect(res.proved).toBe(true);
        expect(res.proof?.kind).toBe("cases");
        expect(res.proof?.cases?.length).toBe(2);
        expect(
          yield* run(["proof/valid?", ["quote", res.proof]], stdlib, {
            database: db,
          })
        ).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "proof/prove on mixed quantified + concrete-true conjunctions unwraps into a kernel-valid certificate",
    { a: smallPos },
    ({ a }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const res = (yield* run(
          [
            "proof/prove",
            [
              "and",
              [
                "not",
                [
                  "exists",
                  ["?x"],
                  [
                    "and",
                    ["schema/fits?", "?x", "value/integer?"],
                    ["number/greaterThanOrEqualTo", "?x", 0],
                    ["number/lessThan", ["number/add", "?x", a], a],
                  ],
                ],
              ],
              ["=", ["number/add", a, 1], a + 1],
            ],
          ],
          stdlib,
          { database: db }
        )) as {
          readonly proof?: Record<string, unknown>;
          readonly proved: boolean;
        };

        expect(res.proved).toBe(true);
        expect(res.proof).toBeDefined();
        expect("check" in (res.proof ?? {})).toBe(false);
        expect(
          yield* run(["proof/valid?", ["quote", res.proof]], stdlib, {
            database: db,
          })
        ).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );
});
