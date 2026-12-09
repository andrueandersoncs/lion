/**
 * Property-based tests for the pure-Lion outer Datalog duality finite bisimulation
 * and functor-parametric CoFix<F> library (`packages/examples/bisimulation-cofix.json`).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { load } from "../lion.ts";
import { CORE, REPOSITORY } from "../sources.ts";

const libraryPath = join(
  REPOSITORY,
  "packages/examples/bisimulation-cofix.json"
);
const libraryProgram = JSON.parse(
  readFileSync(libraryPath, "utf8")
) as unknown[];

const firstFactIdx = libraryProgram.findIndex(
  (form) => Array.isArray(form) && form[0] === "fact"
);
if (firstFactIdx <= 1) {
  throw new Error(
    "Expected packages/examples/bisimulation-cofix.json to declare library rules/defines before demo facts."
  );
}
const libraryPrelude = libraryProgram.slice(1, firstFactIdx);

interface PolyNode {
  readonly children: Readonly<Record<string, string>>;
  readonly id: string;
  readonly payload: number;
  readonly tag: string;
}

/**
 * Independent Moore greatest-fixed-point partition refinement oracle for finite
 * polynomial-functor coalgebras (S, tag, payload, slot -> target).
 */
const computeMooreBisimOracle = (
  nodes: readonly PolyNode[]
): ReadonlySet<string> => {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const pairKey = (a: string, b: string): string => `${a}\u0000${b}`;
  let current = new Set<string>();
  for (const x of nodes) {
    for (const y of nodes) {
      current.add(pairKey(x.id, y.id));
    }
  }
  const slotKeysMatch = (
    cx: Readonly<Record<string, string>>,
    cy: Readonly<Record<string, string>>
  ): boolean => {
    const kx = Object.keys(cx);
    const ky = Object.keys(cy);
    if (kx.length !== ky.length) {
      return false;
    }
    return kx.every((k) => Object.hasOwn(cy, k));
  };
  for (;;) {
    const next = new Set<string>();
    for (const x of nodes) {
      for (const y of nodes) {
        if (x.tag !== y.tag || x.payload !== y.payload) {
          continue;
        }
        if (!slotKeysMatch(x.children, y.children)) {
          continue;
        }
        const childrenRelated = Object.entries(x.children).every(
          ([slot, cx]) => {
            const cy = y.children[slot];
            return (
              cy !== undefined &&
              byId.has(cx) &&
              byId.has(cy) &&
              current.has(pairKey(cx, cy))
            );
          }
        );
        if (childrenRelated) {
          next.add(pairKey(x.id, y.id));
        }
      }
    }
    if (next.size === current.size) {
      return next;
    }
    current = next;
  }
};

const tagSchema = Schema.Literals(["Const", "Mul", "Add"]);
const payloadSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 2, minimum: 0 })
);
const idxSchema = Schema.Int.check(
  Schema.isBetween({ maximum: 15, minimum: 0 })
);
const nodeSpecSchema = Schema.Struct({
  hasLeft: Schema.Boolean,
  hasRight: Schema.Boolean,
  leftIdx: idxSchema,
  payload: payloadSchema,
  rightIdx: idxSchema,
  tag: tagSchema,
});
const coalgebraArb = Schema.Array(nodeSpecSchema).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(6)
);
const intSeedArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 20, minimum: -20 }))
);
const cutoffArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 7, minimum: 1 }))
);
const depthArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 8, minimum: 0 }))
);

describe("outer bisimulation-cofix pure-Lion library", () => {
  it.effect.prop(
    "runnable library example derives exact 15/34 bisimulation partition, 4-state quotient, why provenance, assuming counterfactual, CoFix helpers, and valid kernel proofs",
    { _tick: Schema.Literal(1) },
    () =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const out = (yield* lion.run(libraryProgram, lion.stdlib, {
          database: new lion.LogicDatabase(),
        })) as {
          readonly bisimN0D0Empty: boolean;
          readonly bisimN0N1: readonly unknown[];
          readonly bisimN0N2: readonly unknown[];
          readonly bisimPairsCount: number;
          readonly coalgebraMorphismCheckedAt1: boolean;
          readonly coalgebraMorphismProved: boolean;
          readonly coalgebraMorphismValid: boolean;
          readonly cofixEqUpto3VsCut4: boolean;
          readonly cofixEqUpto4AddMirrorInvolution: boolean;
          readonly cofixEqUpto4MirrorInvolution: boolean;
          readonly cofixEqUpto4MulVsAna: boolean;
          readonly cofixEqUpto4VsCut4: boolean;
          readonly cofixTakeLayer2: {
            readonly left: { readonly tag: string; readonly val: number };
            readonly right: {
              readonly left: { readonly tag: string };
              readonly right: { readonly tag: string };
              readonly tag: string;
            };
            readonly tag: string;
          };
          readonly counterfactualThreeCycleBisim: readonly unknown[];
          readonly danglingChildren: readonly unknown[];
          readonly datalogGateExceeded: readonly unknown[];
          readonly datalogGateOk: readonly { readonly n: number }[];
          readonly datalogStateCount: readonly { readonly n: number }[];
          readonly delayStructuralEqFalse: boolean;
          readonly mirrorInvolutionProved: boolean;
          readonly mirrorInvolutionValid: boolean;
          readonly notBisimPairsCount: number;
          readonly quotientChildren: readonly {
            readonly rep: string;
            readonly slot: string;
            readonly target: string;
          }[];
          readonly quotientStateCount: readonly { readonly n: number }[];
          readonly quotientStates: readonly {
            readonly payload: number | null;
            readonly rep: string;
            readonly tag: string;
          }[];
          readonly roseEqUpto2ArityMismatch: boolean;
          readonly roseEqUpto2Match: boolean;
          readonly streamEqUpto5: boolean;
          readonly streamTake4: readonly number[];
          readonly whyNotBisimN0D0: { readonly fact: readonly unknown[] };
        };

        expect(out.datalogStateCount).toEqual([{ n: 7 }]);
        expect(out.datalogGateOk).toEqual([{ n: 7 }]);
        expect(out.datalogGateExceeded).toEqual([]);
        expect(out.danglingChildren).toEqual([]);
        expect(out.bisimPairsCount).toBe(15);
        expect(out.notBisimPairsCount).toBe(34);
        expect(out.bisimPairsCount + out.notBisimPairsCount).toBe(49);
        expect(out.bisimN0N1.length).toBe(1);
        expect(out.bisimN0N2.length).toBe(1);
        expect(out.bisimN0D0Empty).toBe(true);
        expect(out.quotientStateCount).toEqual([{ n: 4 }]);
        expect(out.quotientStates.map((s) => s.rep)).toEqual([
          "c0",
          "c1",
          "d0",
          "n0",
        ]);
        expect(out.quotientChildren).toContainEqual({
          rep: "d0",
          slot: "right",
          target: "c0",
        });
        expect(out.quotientChildren).toContainEqual({
          rep: "n0",
          slot: "right",
          target: "n0",
        });
        expect(out.whyNotBisimN0D0.fact).toEqual(["not_bisim", "n0", "d0"]);
        expect(out.counterfactualThreeCycleBisim.length).toBe(1);
        expect(out.delayStructuralEqFalse).toBe(false);
        expect(out.cofixEqUpto4MulVsAna).toBe(true);
        expect(out.cofixEqUpto4MirrorInvolution).toBe(true);
        expect(out.cofixEqUpto4AddMirrorInvolution).toBe(true);
        expect(out.cofixEqUpto3VsCut4).toBe(true);
        expect(out.cofixEqUpto4VsCut4).toBe(false);
        expect(out.cofixTakeLayer2).toEqual({
          left: { tag: "Const", val: 1 },
          right: {
            left: { tag: "_Cutoff" },
            right: { tag: "_Cutoff" },
            tag: "Mul",
          },
          tag: "Mul",
        });
        expect(out.streamEqUpto5).toBe(true);
        expect(out.streamTake4).toEqual([10, 11, 12, 13]);
        expect(out.roseEqUpto2Match).toBe(true);
        expect(out.roseEqUpto2ArityMismatch).toBe(false);
        expect(out.coalgebraMorphismCheckedAt1).toBe(true);
        expect(out.coalgebraMorphismProved).toBe(true);
        expect(out.coalgebraMorphismValid).toBe(true);
        expect(out.mirrorInvolutionProved).toBe(true);
        expect(out.mirrorInvolutionValid).toBe(true);
      }),
    { arbitrary: { runs: 1 } }
  );

  it.effect.prop(
    "2-stratum Datalog bisim agrees exactly with Moore GFP oracle, forms an equivalence partition, minimizes the quotient, and matches lazy CoFix<TaggedF> eq_upto at depth |S|",
    { specs: coalgebraArb },
    ({ specs }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const n = specs.length;
        const nodes: PolyNode[] = specs.map((spec, idx) => {
          const id = `s${idx}`;
          const children: Record<string, string> = {};
          if (spec.tag !== "Const") {
            if (spec.hasLeft) {
              children.left = `s${spec.leftIdx % n}`;
            }
            if (spec.hasRight) {
              children.right = `s${spec.rightIdx % n}`;
            }
          }
          return {
            children,
            id,
            payload: spec.payload,
            tag: spec.tag,
          };
        });

        const oracleBisim = computeMooreBisimOracle(nodes);
        const facts: unknown[] = [];
        const stateTable: Record<
          string,
          {
            readonly children: Readonly<Record<string, string>>;
            readonly data: number;
            readonly tag: string;
          }
        > = {};
        for (const node of nodes) {
          facts.push(["coalg_state", node.id, node.tag, node.payload]);
          for (const [slot, target] of Object.entries(node.children)) {
            facts.push(["coalg_child", node.id, slot, target]);
          }
          stateTable[node.id] = {
            children: node.children,
            data: node.payload,
            tag: node.tag,
          };
        }

        const pairExprs: unknown[] = [];
        for (const x of nodes) {
          for (const y of nodes) {
            pairExprs.push([
              "array/make",
              x.id,
              y.id,
              [
                "cofix/eq-upto",
                "tagged/functor",
                n,
                ["tagged/from-state-table", ["quote", stateTable], x.id],
                ["tagged/from-state-table", ["quote", stateTable], y.id],
              ],
            ]);
          }
        }

        const res = (yield* lion.run(
          [
            "begin",
            ...libraryPrelude,
            ["fact", ...facts],
            {
              bisim: ["query", ["bisim", "?x", "?y"]],
              cofixPairs: ["array/make", ...pairExprs],
              notBisim: ["query", ["not_bisim", "?x", "?y"]],
              quotientCount: ["query", ["quotient_state_count", "?n"]],
              reps: ["query", ["bisim_rep", "?x", "?rep"]],
            },
          ],
          lion.stdlib,
          { database: new lion.LogicDatabase() }
        )) as {
          readonly bisim: readonly {
            readonly x: string;
            readonly y: string;
          }[];
          readonly cofixPairs: readonly [string, string, boolean][];
          readonly notBisim: readonly {
            readonly x: string;
            readonly y: string;
          }[];
          readonly quotientCount: readonly { readonly n: number }[];
          readonly reps: readonly {
            readonly rep: string;
            readonly x: string;
          }[];
        };

        const pairKey = (a: string, b: string): string => `${a}\u0000${b}`;
        const actualBisim = new Set(res.bisim.map((r) => pairKey(r.x, r.y)));
        const actualNotBisim = new Set(
          res.notBisim.map((r) => pairKey(r.x, r.y))
        );

        // Exact agreement with Moore GFP oracle + complete disjoint partition of S x S.
        expect(actualBisim).toEqual(oracleBisim);
        expect(actualBisim.size + actualNotBisim.size).toBe(n * n);
        for (const k of actualBisim) {
          expect(actualNotBisim.has(k)).toBe(false);
        }

        // Reflexivity & symmetry of bisim.
        for (const x of nodes) {
          expect(actualBisim.has(pairKey(x.id, x.id))).toBe(true);
          for (const y of nodes) {
            expect(actualBisim.has(pairKey(x.id, y.id))).toBe(
              actualBisim.has(pairKey(y.id, x.id))
            );
          }
        }

        // Quotient state count equals number of distinct equivalence classes.
        const distinctReps = new Set(res.reps.map((r) => r.rep));
        expect(res.quotientCount).toEqual([{ n: distinctReps.size }]);

        // Lazy CoFix<TaggedF> eq_upto at depth |S| agrees 100% with Datalog bisim.
        for (const [x, y, eq] of res.cofixPairs) {
          expect(eq).toBe(actualBisim.has(pairKey(x, y)));
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "Datalog |S| <= 500 gate suppresses quadratic pair-table materialization when state count exceeds 500",
    {
      extra: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 15, minimum: 1 }))
      ),
    },
    ({ extra }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const total = 500 + extra;
        const facts: unknown[] = [];
        for (let i = 0; i < total; i += 1) {
          facts.push(["coalg_state", `s${i}`, "Const", i % 2]);
        }
        const res = (yield* lion.run(
          [
            "begin",
            ...libraryPrelude,
            ["fact", ...facts],
            {
              bisimCount: ["array/length", ["query", ["bisim", "?x", "?y"]]],
              gateExceeded: ["query", ["datalog_gate_exceeded", "?n"]],
              gateOk: ["query", ["datalog_gate_ok", "?n"]],
              notBisimCount: [
                "array/length",
                ["query", ["not_bisim", "?x", "?y"]],
              ],
            },
          ],
          lion.stdlib,
          { database: new lion.LogicDatabase() }
        )) as {
          readonly bisimCount: number;
          readonly gateExceeded: readonly { readonly n: number }[];
          readonly gateOk: readonly unknown[];
          readonly notBisimCount: number;
        };

        expect(res.gateOk).toEqual([]);
        expect(res.gateExceeded).toEqual([{ n: total }]);
        expect(res.notBisimCount).toBe(0);
        expect(res.bisimCount).toBe(0);
      }),
    { arbitrary: { runs: 3 } }
  );

  it.effect.prop(
    "CoFix<ExprF> satisfies uniform cut_chain(n, n+m-1) agreement iff k < m, ana/mirror equivalence, and coalgebra-morphism checks",
    { k: depthArb, m: cutoffArb, n: intSeedArb },
    ({ k, m, n }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const res = (yield* lion.run(
          [
            "begin",
            ...libraryPrelude,
            [
              "define",
              "morphism",
              [
                "lambda",
                ["s"],
                [
                  "cond",
                  [
                    ["object/get", "s", "leaf"],
                    ["expr/const", ["object/get", "s", "n"]],
                  ],
                  ["else", ["expr/mul-chain", ["object/get", "s", "n"]]],
                ],
              ],
            ],
            [
              "define",
              "approxRel",
              [
                "lambda",
                ["a", "b"],
                ["cofix/eq-upto", "expr/functor", 2, "a", "b"],
              ],
            ],
            {
              anaMatchesDirect: [
                "cofix/eq-upto",
                "expr/functor",
                k,
                ["expr/mul-chain", n],
                [
                  "cofix/ana",
                  "expr/functor",
                  "expr/chain-coalg",
                  { leaf: false, n },
                ],
              ],
              cutAgrees: [
                "cofix/eq-upto",
                "expr/functor",
                k,
                ["expr/mul-chain", n],
                ["expr/cut-chain", n, n + m - 1],
              ],
              mirrorInvolution: [
                "cofix/eq-upto",
                "expr/functor",
                k,
                ["expr/mirror", ["expr/mirror", ["expr/mul-chain", n]]],
                ["expr/mul-chain", n],
              ],
              morphismLeafOk: [
                "cofix/check-coalgebra-morphism",
                "expr/functor",
                "expr/chain-coalg",
                "morphism",
                "approxRel",
                { leaf: true, n },
              ],
              morphismNodeOk: [
                "cofix/check-coalgebra-morphism",
                "expr/functor",
                "expr/chain-coalg",
                "morphism",
                "approxRel",
                { leaf: false, n },
              ],
            },
          ],
          lion.stdlib,
          { database: new lion.LogicDatabase() }
        )) as {
          readonly anaMatchesDirect: boolean;
          readonly cutAgrees: boolean;
          readonly mirrorInvolution: boolean;
          readonly morphismLeafOk: boolean;
          readonly morphismNodeOk: boolean;
        };

        expect(res.cutAgrees).toBe(k < m);
        expect(res.anaMatchesDirect).toBe(true);
        expect(res.mirrorInvolution).toBe(true);
        expect(res.morphismLeafOk).toBe(true);
        expect(res.morphismNodeOk).toBe(true);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "functor-parametric CoFix helpers satisfy fmap identity/composition laws, stream/rose operations, and bisimulation relation checking",
    {
      a: intSeedArb,
      b: intSeedArb,
      k: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: 1 }))
      ),
    },
    ({ a, b, k }) =>
      Effect.gen(function* () {
        const lion = yield* load(join(REPOSITORY, CORE));
        const res = (yield* lion.run(
          [
            "begin",
            ...libraryPrelude,
            ["define", "inc", ["lambda", ["x"], ["number/add", "x", 1]]],
            ["define", "dbl", ["lambda", ["x"], ["number/multiply", "x", 2]]],
            [
              "define",
              "taggedSample",
              ["tagged/layer", "Node", a, { left: a, right: b }],
            ],
            ["define", "exprSample", { left: a, right: b, tag: "Add" }],
            ["define", "streamSample", { head: a, tag: "Cons", tail: b }],
            [
              "define",
              "roseSample",
              { children: ["array/make", a, b], label: a, tag: "Rose" },
            ],
            [
              "define",
              "sA",
              [
                "cofix/defer",
                [
                  "lambda",
                  [],
                  { head: a, tag: "Cons", tail: ["stream/repeat", a] },
                ],
              ],
            ],
            ["define", "sB", ["stream/repeat", a]],
            ["define", "sDiff", ["stream/repeat", a + 1]],
            {
              brokenBisim: [
                "cofix/check-bisimulation",
                "stream/functor",
                ["lambda", ["_x", "_y"], true],
                ["array/make", ["array/make", "sA", "sDiff"]],
              ],
              exprCompLaw: [
                "=",
                ["expr/fmap", "dbl", ["expr/fmap", "inc", "exprSample"]],
                [
                  "expr/fmap",
                  ["lambda", ["x"], ["dbl", ["inc", "x"]]],
                  "exprSample",
                ],
              ],
              exprIdLaw: [
                "=",
                ["expr/fmap", "value/identity", "exprSample"],
                "exprSample",
              ],
              roseCompLaw: [
                "=",
                ["rose/fmap", "dbl", ["rose/fmap", "inc", "roseSample"]],
                [
                  "rose/fmap",
                  ["lambda", ["x"], ["dbl", ["inc", "x"]]],
                  "roseSample",
                ],
              ],
              roseIdLaw: [
                "=",
                ["rose/fmap", "value/identity", "roseSample"],
                "roseSample",
              ],
              streamCompLaw: [
                "=",
                ["stream/fmap", "dbl", ["stream/fmap", "inc", "streamSample"]],
                [
                  "stream/fmap",
                  ["lambda", ["x"], ["dbl", ["inc", "x"]]],
                  "streamSample",
                ],
              ],
              streamIdLaw: [
                "=",
                ["stream/fmap", "value/identity", "streamSample"],
                "streamSample",
              ],
              streamMapShift: [
                "cofix/eq-upto",
                "stream/functor",
                k,
                ["stream/map", "inc", ["stream/from", a]],
                ["stream/from", a + 1],
              ],
              taggedCompLaw: [
                "=",
                ["tagged/fmap", "dbl", ["tagged/fmap", "inc", "taggedSample"]],
                [
                  "tagged/fmap",
                  ["lambda", ["x"], ["dbl", ["inc", "x"]]],
                  "taggedSample",
                ],
              ],
              taggedIdLaw: [
                "=",
                ["tagged/fmap", "value/identity", "taggedSample"],
                "taggedSample",
              ],
              validBisim: [
                "cofix/check-bisimulation",
                "stream/functor",
                [
                  "lambda",
                  ["x", "y"],
                  ["cofix/eq-upto", "stream/functor", 1, "x", "y"],
                ],
                ["array/make", ["array/make", "sA", "sB"]],
              ],
            },
          ],
          lion.stdlib,
          { database: new lion.LogicDatabase() }
        )) as {
          readonly brokenBisim: boolean;
          readonly exprCompLaw: boolean;
          readonly exprIdLaw: boolean;
          readonly roseCompLaw: boolean;
          readonly roseIdLaw: boolean;
          readonly streamCompLaw: boolean;
          readonly streamIdLaw: boolean;
          readonly streamMapShift: boolean;
          readonly taggedCompLaw: boolean;
          readonly taggedIdLaw: boolean;
          readonly validBisim: boolean;
        };

        expect(res.taggedIdLaw).toBe(true);
        expect(res.taggedCompLaw).toBe(true);
        expect(res.exprIdLaw).toBe(true);
        expect(res.exprCompLaw).toBe(true);
        expect(res.streamIdLaw).toBe(true);
        expect(res.streamCompLaw).toBe(true);
        expect(res.roseIdLaw).toBe(true);
        expect(res.roseCompLaw).toBe(true);
        expect(res.streamMapShift).toBe(true);
        expect(res.validBisim).toBe(true);
        expect(res.brokenBisim).toBe(false);
      }),
    { arbitrary: { runs: 20 } }
  );
});
