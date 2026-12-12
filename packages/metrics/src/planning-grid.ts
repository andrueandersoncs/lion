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
