import { describe, expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import {
  checkIndexedLeadsTo,
  checkLivenessCertificate,
  type LivenessCertificate,
} from "@/logic/temporal";
import { stdlib } from "@/modules";

const ChainLen = Schema.Int.check(
  Schema.isBetween({ maximum: 10, minimum: 1 })
);
const RingSize = Schema.Int.check(Schema.isBetween({ maximum: 6, minimum: 2 }));
const BoundN = Schema.Int.check(Schema.isBetween({ maximum: 5, minimum: 1 }));

describe("TLA+ temporal liveness, fairness, refinement, and symmetry reduction", () => {
  it.effect.prop(
    "stuttering breaks liveness without WF, WF proves arbitrary chain progress, and proof/valid? rejects tampered certificates",
    { n: ChainLen },
    ({ n }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          [
            "define",
            "step",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [["=", "act", "stutter"], "s"],
                [
                  ["number/lessThan", "s", n],
                  ["number/add", "s", 1],
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "no_fairness",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "work"],
                init: ["array/make", 0],
                p: 0,
                q: n,
                step: "step",
              },
            ],
          ],
          [
            "define",
            "with_wf",
            [
              "proof/liveness",
              {
                actions: ["array/make", "stutter", "work"],
                init: ["array/make", 0],
                p: 0,
                q: n,
                step: "step",
                wf: ["array/make", "work"],
              },
            ],
          ],
          {
            noFairness: "no_fairness",
            noFairnessValid: ["proof/valid?", "no_fairness"],
            withWf: "with_wf",
            withWfValid: ["proof/valid?", "with_wf"],
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly noFairness: {
            readonly counterexample: {
              readonly cycle: readonly unknown[];
              readonly kind: string;
            };
            readonly holds: boolean;
            readonly proved: boolean;
          };
          readonly noFairnessValid: boolean;
          readonly withWf: LivenessCertificate & { readonly holds: boolean };
          readonly withWfValid: boolean;
        };

        expect(out.noFairness.holds).toBe(false);
        expect(out.noFairness.proved).toBe(false);
        expect(out.noFairness.counterexample.kind).toBe("lasso");
        expect(out.noFairness.counterexample.cycle.length).toBeGreaterThan(0);
        expect(out.noFairnessValid).toBe(false);

        expect(out.withWf.holds).toBe(true);
        expect(out.withWf.proved).toBe(true);
        expect(out.withWf.checkedStates).toBe(n + 1);
        expect(out.withWfValid).toBe(true);

        // Tampering with the certificate (removing WF) must be rejected by the kernel.
        const tampered = { ...out.withWf, wf: [] };
        expect(checkLivenessCertificate(tampered)).toBe(false);
      })
  );

  it.effect.prop(
    "distinguishes Weak Fairness from Strong Fairness on intermittent-enabling oscillators",
    { k: RingSize },
    ({ k }) =>
      Effect.gen(function* () {
        // States 0..k-1 cycle via "toggle"; "grant" is only enabled at state 0 -> "done".
        const program = [
          "begin",
          [
            "define",
            "step",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [["=", "s", "done"], null],
                [
                  ["=", "act", "toggle"],
                  ["number/remainder", ["number/add", "s", 1], k],
                ],
                [["and", ["=", "act", "grant"], ["=", "s", 0]], "done"],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "under_wf",
            [
              "proof/liveness",
              {
                actions: ["array/make", "toggle", "grant"],
                init: ["array/make", 0],
                p: 0,
                q: "done",
                step: "step",
                wf: ["array/make", "toggle", "grant"],
              },
            ],
          ],
          [
            "define",
            "under_sf",
            [
              "proof/liveness",
              {
                actions: ["array/make", "toggle", "grant"],
                init: ["array/make", 0],
                p: 0,
                q: "done",
                sf: ["array/make", "grant"],
                step: "step",
                wf: ["array/make", "toggle"],
              },
            ],
          ],
          {
            sfValid: ["proof/valid?", "under_sf"],
            underSf: "under_sf",
            underWf: "under_wf",
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly sfValid: boolean;
          readonly underSf: {
            readonly holds: boolean;
            readonly proved: boolean;
            readonly sccsEliminated: readonly {
              readonly action: string;
              readonly rule: string;
            }[];
          };
          readonly underWf: {
            readonly counterexample: {
              readonly cycle: readonly unknown[];
              readonly cycleActions: readonly string[];
            };
            readonly holds: boolean;
          };
        };

        // WF(grant) is NOT enough because grant is disabled on states 1..k-1.
        expect(out.underWf.holds).toBe(false);
        expect(out.underWf.counterexample.cycle.length).toBeGreaterThanOrEqual(
          2
        );
        expect(out.underWf.counterexample.cycleActions).toContain("toggle");

        // SF(grant) + WF(toggle) eliminates the cycle and proves 0 ~> done.
        expect(out.underSf.holds).toBe(true);
        expect(out.underSf.proved).toBe(true);
        expect(out.sfValid).toBe(true);
        expect(
          out.underSf.sccsEliminated.some(
            (e) => e.rule === "sf" && e.action === "grant"
          )
        ).toBe(true);
      })
  );

  it.effect.prop(
    "checks stuttering-invariant refinement (Impl => Spec) and catches invalid abstract jumps",
    { bound: BoundN },
    ({ bound }) =>
      Effect.gen(function* () {
        // Concrete buffered counter: { c, pending } with enqueue (stutters c) and flush (c + 1).
        const okProgram = [
          "begin",
          [
            "define",
            "c_step",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [
                  [
                    "and",
                    ["=", "act", "enqueue"],
                    [
                      "number/lessThan",
                      [
                        "number/add",
                        ["object/get", "s", "c"],
                        ["object/get", "s", "pending"],
                      ],
                      bound,
                    ],
                  ],
                  {
                    c: ["object/get", "s", "c"],
                    pending: ["number/add", ["object/get", "s", "pending"], 1],
                  },
                ],
                [
                  [
                    "and",
                    ["=", "act", "flush"],
                    ["number/greaterThan", ["object/get", "s", "pending"], 0],
                  ],
                  {
                    c: ["number/add", ["object/get", "s", "c"], 1],
                    pending: [
                      "number/subtract",
                      ["object/get", "s", "pending"],
                      1,
                    ],
                  },
                ],
                ["else", null],
              ],
            ],
          ],
          [
            "define",
            "good",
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
                  actions: ["array/make", "enqueue", "flush"],
                  init: ["array/make", { c: 0, pending: 0 }],
                  step: "c_step",
                },
                map: ["lambda", ["s"], ["object/get", "s", "c"]],
              },
            ],
          ],
          [
            "define",
            "bad_step",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [
                  ["=", "act", "jump2"],
                  {
                    c: ["number/add", ["object/get", "s", "c"], 2],
                    pending: 0,
                  },
                ],
                ["else", ["c_step", "s", "act"]],
              ],
            ],
          ],
          [
            "define",
            "bad",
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
                  actions: ["array/make", "enqueue", "flush", "jump2"],
                  init: ["array/make", { c: 0, pending: 0 }],
                  step: "bad_step",
                },
                map: ["lambda", ["s"], ["object/get", "s", "c"]],
                maxStates: 500,
              },
            ],
          ],
          {
            bad: "bad",
            badValid: ["proof/valid?", "bad"],
            good: "good",
            goodValid: ["proof/valid?", "good"],
          },
        ];

        const out = (yield* run(okProgram, stdlib)) as {
          readonly bad: {
            readonly counterexample: {
              readonly action: string;
              readonly kind: string;
            };
            readonly proved: boolean;
            readonly refines: boolean;
          };
          readonly badValid: boolean;
          readonly good: {
            readonly abstractSteps: number;
            readonly proved: boolean;
            readonly refines: boolean;
            readonly stutteringSteps: number;
          };
          readonly goodValid: boolean;
        };

        expect(out.good.refines).toBe(true);
        expect(out.good.proved).toBe(true);
        expect(out.good.stutteringSteps).toBeGreaterThan(0);
        expect(out.good.abstractSteps).toBeGreaterThan(0);
        expect(out.goodValid).toBe(true);

        expect(out.bad.refines).toBe(false);
        expect(out.bad.proved).toBe(false);
        expect(out.bad.counterexample.kind).toBe("step");
        expect(out.bad.counterexample.action).toBe("jump2");
        expect(out.badValid).toBe(false);
      })
  );

  it.effect(
    "supports relation-backed liveness and TLC-style symmetry reduction (20 concrete -> 7 canonical states for 3-node mutex)",
    () =>
      Effect.gen(function* () {
        const program = [
          "begin",
          ["relation", "init_s", ["s"]],
          ["relation", "trans", ["from", "act", "to"]],
          ["fact", ["init_s", "idle"]],
          ["fact", ["trans", "idle", "stutter", "idle"]],
          ["fact", ["trans", "idle", "work", "done"]],
          [
            "define",
            "rel_live",
            [
              "proof/liveness",
              {
                init: "init_s",
                p: "idle",
                q: "done",
                step: "trans",
                wf: ["array/make", "work"],
              },
            ],
          ],
          // 3-node mutual exclusion: concrete (20 states) vs symmetry-reduced (7 states)
          [
            "define",
            "mutex_step",
            [
              "lambda",
              ["s"],
              [
                "begin",
                ["define", "a", ["array/at", "s", 0]],
                ["define", "b", ["array/at", "s", 1]],
                ["define", "c", ["array/at", "s", 2]],
                [
                  "array/concat",
                  [
                    "cond",
                    [
                      ["=", "a", "idle"],
                      ["array/make", ["array/make", "wait", "b", "c"]],
                    ],
                    [
                      [
                        "and",
                        ["=", "a", "wait"],
                        ["boolean/not", ["=", "b", "crit"]],
                        ["boolean/not", ["=", "c", "crit"]],
                      ],
                      ["array/make", ["array/make", "crit", "b", "c"]],
                    ],
                    [
                      ["=", "a", "crit"],
                      ["array/make", ["array/make", "idle", "b", "c"]],
                    ],
                    ["else", ["array/make"]],
                  ],
                  [
                    "cond",
                    [
                      ["=", "b", "idle"],
                      ["array/make", ["array/make", "a", "wait", "c"]],
                    ],
                    [
                      [
                        "and",
                        ["=", "b", "wait"],
                        ["boolean/not", ["=", "a", "crit"]],
                        ["boolean/not", ["=", "c", "crit"]],
                      ],
                      ["array/make", ["array/make", "a", "crit", "c"]],
                    ],
                    [
                      ["=", "b", "crit"],
                      ["array/make", ["array/make", "a", "idle", "c"]],
                    ],
                    ["else", ["array/make"]],
                  ],
                  [
                    "cond",
                    [
                      ["=", "c", "idle"],
                      ["array/make", ["array/make", "a", "b", "wait"]],
                    ],
                    [
                      [
                        "and",
                        ["=", "c", "wait"],
                        ["boolean/not", ["=", "a", "crit"]],
                        ["boolean/not", ["=", "b", "crit"]],
                      ],
                      ["array/make", ["array/make", "a", "b", "crit"]],
                    ],
                    [
                      ["=", "c", "crit"],
                      ["array/make", ["array/make", "a", "b", "idle"]],
                    ],
                    ["else", ["array/make"]],
                  ],
                ],
              ],
            ],
          ],
          [
            "define",
            "at_most_one_crit",
            [
              "lambda",
              ["s"],
              [
                "number/lessThanOrEqualTo",
                [
                  "array/length",
                  ["array/filter", "s", ["lambda", ["x"], ["=", "x", "crit"]]],
                ],
                1,
              ],
            ],
          ],
          [
            "define",
            "full_mutex",
            [
              "proof/liveness",
              {
                init: ["array/make", ["array/make", "idle", "idle", "idle"]],
                invariant: "at_most_one_crit",
                step: "mutex_step",
              },
            ],
          ],
          [
            "define",
            "sym_mutex",
            [
              "proof/liveness",
              {
                init: ["array/make", ["array/make", "idle", "idle", "idle"]],
                invariant: "at_most_one_crit",
                step: "mutex_step",
                symmetry: ["lambda", ["s"], ["array/sort", "s"]],
              },
            ],
          ],
          {
            fullStates: ["object/get", "full_mutex", "checkedStates"],
            relHolds: ["object/get", "rel_live", "holds"],
            relValid: ["proof/valid?", "rel_live"],
            symHolds: ["object/get", "sym_mutex", "holds"],
            symReduced: ["object/get", "sym_mutex", "symmetryReduced"],
            symStates: ["object/get", "sym_mutex", "checkedStates"],
          },
        ];

        const out = (yield* run(program, stdlib)) as {
          readonly fullStates: number;
          readonly relHolds: boolean;
          readonly relValid: boolean;
          readonly symHolds: boolean;
          readonly symReduced: boolean;
          readonly symStates: number;
        };

        expect(out.relHolds).toBe(true);
        expect(out.relValid).toBe(true);
        expect(out.fullStates).toBe(20);
        expect(out.symStates).toBe(7);
        expect(out.symHolds).toBe(true);
        expect(out.symReduced).toBe(true);

        // Sanity-check direct indexed API with explicit stuttering=false
        const direct = checkIndexedLeadsTo(
          {
            edges: [{ action: "go", from: 0, to: 1 }],
            initial: [0],
            pIndices: [0],
            qIndices: [1],
            states: ["a", "b"],
          },
          { stuttering: false }
        );
        expect(direct.holds).toBe(true);
      })
  );
});
