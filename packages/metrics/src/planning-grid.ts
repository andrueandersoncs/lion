import type { Expression } from "./grid-cases.ts";
export const planningGrid = (variable: string): readonly Expression[] => [
  {
    name: "verified proposal cost",
    setup: [
      ["relation", "plan_target", ["k"]],
      [
        "define",
        "plan_request",
        [
          "quote",
          {
            goal: ["plan_target", 1],
            actions: [
              { id: "insert", cost: 1, edit: ["fact", ["plan_target", 1]] },
            ],
            preserve: [],
            budget: 2,
          },
        ],
      ],
      ["define", "planned", ["plan/make-true", "plan_request"]],
      [
        "define",
        "price_of_plan",
        [
          "cond",
          [
            ["plan/verify?", "plan_request", "planned"],
            ["object/get", "planned", "cost"],
          ],
          ["else", -1],
        ],
      ],
    ],
    form: ["number/add", variable, "price_of_plan"],
  },
  {
    name: "verified family minimum",
    setup: [
      ["relation", "choice", ["id"]],
      [
        "define",
        "request",
        [
          "quote",
          {
            goal: ["choice", 1],
            preserve: [
              {
                atom: ["and", ["choice", 1], ["not", ["choice", 2]]],
                holds: false,
              },
            ],
            actions: [1, 2, 3, 4].map((i) => ({
              id: String(i),
              cost: 1,
              edit: ["fact", ["choice", i]],
            })),
            budget: 3,
          },
        ],
      ],
      ["define", "answer", ["plan/make-true", "request"]],
      [
        "define",
        "minimum",
        [
          "and",
          ["plan/verify?", "request", "answer"],
          ["object/has?", ["object/get", "answer", "coverage"], "cuts"],
          ["=", ["object/get", "answer", "cost"], 2],
        ],
      ],
    ],
    form: ["and", "minimum", ["number/greaterThan", variable, 0]],
    boolean: true,
  },
  {
    name: "verified concrete minimum",
    setup: [
      ["relation", "selected", ["id"]],
      [
        "define",
        "contract",
        [
          "quote",
          {
            goal: ["selected", 1],
            budget: 24,
            preserve: [],
            actions: [1, 2].map((i) => ({
              id: String(i),
              cost: i,
              edit: ["fact", ["selected", i]],
            })),
            observe: [["selected", 2]],
            requirements: [
              {
                name: "pair",
                uses: [0],
                predicate: ["lambda", ["x"], "x"],
                counterexample: [false],
              },
            ],
          },
        ],
      ],
      ["define", "realized", ["plan/make-true", "contract"]],
      [
        "define",
        "minimum",
        [
          "cond",
          [
            ["plan/verify?", "contract", "realized"],
            ["object/get", "realized", "cost"],
          ],
          ["else", -1],
        ],
      ],
    ],
    form: ["number/add", variable, "minimum"],
  },
  {
    name: "proof sensitivity check",
    setup: [
      ["relation", "base_ok", ["k"]],
      ["relation", "derived_ok", ["k"]],
      ["fact", ["base_ok", 1], ["base_ok", 2]],
      ["rule", ["derived_ok", "?k"], ["base_ok", "?k"]],
    ],
    form: [
      "object/get",
      ["proof/sensitivity", ["derived_ok", variable]],
      "holds",
    ],
    boolean: true,
  },
];
