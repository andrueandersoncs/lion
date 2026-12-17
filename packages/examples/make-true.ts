/**
 * End-to-end counterfactual planning & syntax-guided program synthesis demo
 * using `@lionlang/ui/why-answers` (`makeTrue`, `verifyChange`, `approveChange`),
 * `@lionlang/factory` (`planHole`, `planProgram`, `verifyProgram`, `approveProgram`),
 * and `@lionlang/core` (`createKernel`).
 *
 * Run with: `bun packages/examples/make-true.ts`
 */

import {
  createKernel,
  isDataVal,
  type JsonExpr,
  valToJson,
} from "@lionlang/core";
import {
  approveProgram,
  planHole,
  planProgram,
  verifyProgram,
} from "@lionlang/factory";
import {
  approveChange,
  type MakeTrueProblem,
  makeTrue,
  verifyChange,
} from "@lionlang/ui/why-answers";

const evalJson = (expr: JsonExpr): unknown => {
  const out = createKernel().eval(expr);
  if (out.tag !== "ok" || !isDataVal(out.value)) {
    throw new Error(
      out.tag === "err" ? out.error : `Evaluation halted (${out.tag})`
    );
  }
  return valToJson(out.value);
};

// 1. Deployment RBAC planning across optimal, tight-budget, and impossible variants.
const deploymentProblem: MakeTrueProblem = {
  revision: "deployment-v1",
  program: [
    "begin",
    ["rel", "member", ["quote", ["str", "str"]]],
    ["rel", "inherits", ["quote", ["str", "str"]]],
    ["rel", "grants", ["quote", ["str", "str"]]],
    ["rel", "suspended", ["quote", ["str"]]],
    ["rel", "has-role", ["quote", ["str", "str"]]],
    ["rel", "can", ["quote", ["str", "str"]]],
    ["fact", "member", ["quote", "bo"], ["quote", "lead"]],
    ["fact", "inherits", ["quote", "lead"], ["quote", "editor"]],
    ["fact", "inherits", ["quote", "editor"], ["quote", "viewer"]],
    ["fact", "grants", ["quote", "editor"], ["quote", "deploy"]],
    ["fact", "grants", ["quote", "editor"], ["quote", "publish"]],
    ["fact", "grants", ["quote", "release"], ["quote", "deploy"]],
    ["fact", "suspended", ["quote", "bo"]],
    ["fact", "member", ["quote", "ana"], ["quote", "editor"]],
    ["rule", "r-role-base", ["has-role", "?u", "?r"], ["member", "?u", "?r"]],
    [
      "rule",
      "r-role-step",
      ["has-role", "?u", "?p"],
      ["has-role", "?u", "?r"],
      ["inherits", "?r", "?p"],
    ],
    [
      "rule",
      "r-can",
      ["can", "?u", "?a"],
      ["has-role", "?u", "?r"],
      ["grants", "?r", "?a"],
      ["not", ["suspended", "?u"]],
    ],
  ],
  goal: ["can", "bo", "deploy"],
  preserve: [
    ["not", ["can", "bo", "publish"]],
    ["can", "ana", "deploy"],
    ["can", "ana", "publish"],
  ],
  actions: [
    {
      id: "Lift suspension",
      cost: 1,
      edit: ["retract", ["suspended", "bo"]],
    },
    {
      id: "Drop bo lead role",
      cost: 1,
      edit: ["retract", ["member", "bo", "lead"]],
    },
    {
      id: "Assign release role",
      cost: 1,
      edit: ["fact", ["member", "bo", "release"]],
    },
  ],
  protect: [{ relation: "can", except: [["can", "bo", "deploy"]] }],
  budget: 32,
};

for (const problem of [
  deploymentProblem,
  { ...deploymentProblem, budget: 2 },
  { ...deploymentProblem, actions: deploymentProblem.actions.slice(0, 1) },
]) {
  const proposal = makeTrue(problem);
  if (!verifyChange(problem, proposal)) {
    throw new Error("Rejected evidence");
  }
  console.log(
    JSON.stringify({
      status: proposal.status,
      cost: proposal.cost,
      visited: proposal.visits.length,
      steps: proposal.witness?.steps.map((s) => s.action.id),
    })
  );
}

// 2. Typed-hole synthesis via `@lionlang/factory`'s `planHole`.
const hole = planHole({
  expression: ["fn", ["n"], ["+", "n", ["hole", "offset:number"]]],
  candidates: [
    { value: 1, cost: 1 },
    { value: 2, cost: 2 },
  ],
  cases: [
    { args: [1], expected: 3 },
    { args: [-2], expected: 0 },
  ],
  budget: 8,
});
console.log(
  JSON.stringify({ status: hole.proposal.status, filled: hole.filled })
);

// 3. Verified change approval & replay on positive margin and single-node-failure.
const demonstrate = (
  label: string,
  problem: MakeTrueProblem,
  expectedCost: number
) => {
  const proposal = makeTrue(problem);
  if (
    proposal.cost !== expectedCost ||
    proposal.status !== "optimal" ||
    !verifyChange(problem, proposal)
  ) {
    throw new Error(`Unverified ${label}`);
  }
  const replayedProgram = approveChange(problem, proposal, proposal.digest);
  const checked = makeTrue({
    ...problem,
    program: replayedProgram,
    revision: `${problem.revision}-approved`,
  });
  if (checked.status !== "optimal" || checked.cost !== 0) {
    throw new Error(`Unmet goal after replay for ${label}`);
  }
  console.log(
    JSON.stringify({
      label,
      cost: proposal.cost,
      delta: proposal.witness?.delta,
    })
  );
};

demonstrate(
  "positive margin",
  {
    revision: "margin-v1",
    program: [
      "begin",
      ["rel", "salary", ["quote", ["int"]]],
      ["rel", "contract", ["quote", ["int"]]],
      ["rel", "revenue", ["quote", ["str", "int"]]],
      ["rel", "covers_cost", ["quote", ["int", "int", "int"]]],
      ["rel", "profitable", ["quote", ["str"]]],
      ["fact", "salary", 80],
      ["fact", "contract", 30],
      ["fact", "revenue", ["quote", "year"], 100],
      ["fact", "covers_cost", 120, 80, 30],
      ["fact", "covers_cost", 140, 80, 30],
      ["fact", "covers_cost", 100, 80, 0],
      [
        "rule",
        "r-profitable",
        ["profitable", "?p"],
        ["salary", "?s"],
        ["contract", "?c"],
        ["revenue", "?p", "?r"],
        ["covers_cost", "?r", "?s", "?c"],
      ],
    ],
    goal: ["profitable", "year"],
    actions: [
      { id: "grow sales", edit: ["fact", ["revenue", "year", 120]], cost: 3 },
      { id: "cancel contract", edit: ["retract", ["contract", 30]], cost: 1 },
      {
        id: "larger campaign",
        edit: ["fact", ["revenue", "year", 140]],
        cost: 5,
      },
    ],
    protect: [
      { relation: "salary", except: [] },
      { relation: "contract", except: [] },
    ],
    preserve: [],
    budget: 32,
  },
  3
);

demonstrate(
  "single node failure",
  {
    revision: "ha-v1",
    program: [
      "begin",
      ["rel", "node", ["quote", ["str"]]],
      ["rel", "online", ["quote", ["str"]]],
      ["rel", "distinct_node", ["quote", ["str", "str"]]],
      ["rel", "survives", ["quote", ["str"]]],
      ["rel", "vulnerable", ["quote", ["str"]]],
      ["rel", "any_vulnerable", ["quote", ["int"]]],
      ["rel", "scope", ["quote", ["int"]]],
      ["rel", "ha_safe", ["quote", ["int"]]],
      ["fact", "scope", 1],
      ["fact", "node", ["quote", "a"]],
      ["fact", "node", ["quote", "b"]],
      ["fact", "node", ["quote", "c"]],
      ["fact", "online", ["quote", "a"]],
      ["fact", "distinct_node", ["quote", "a"], ["quote", "b"]],
      ["fact", "distinct_node", ["quote", "a"], ["quote", "c"]],
      ["fact", "distinct_node", ["quote", "b"], ["quote", "a"]],
      ["fact", "distinct_node", ["quote", "b"], ["quote", "c"]],
      ["fact", "distinct_node", ["quote", "c"], ["quote", "a"]],
      ["fact", "distinct_node", ["quote", "c"], ["quote", "b"]],
      [
        "rule",
        "r-survives",
        ["survives", "?failed"],
        ["node", "?failed"],
        ["online", "?other"],
        ["distinct_node", "?other", "?failed"],
      ],
      [
        "rule",
        "r-vulnerable",
        ["vulnerable", "?n"],
        ["node", "?n"],
        ["not", ["survives", "?n"]],
      ],
      ["rule", "r-any-vulnerable", ["any_vulnerable", 1], ["vulnerable", "?_"]],
      [
        "rule",
        "r-ha-safe",
        ["ha_safe", "?s"],
        ["scope", "?s"],
        ["not", ["any_vulnerable", "?s"]],
      ],
    ],
    goal: ["ha_safe", 1],
    actions: [
      { id: "start b", edit: ["fact", ["online", "b"]], cost: 4 },
      { id: "start c", edit: ["fact", ["online", "c"]], cost: 2 },
    ],
    protect: [{ relation: "node", except: [] }],
    preserve: [],
    budget: 16,
  },
  2
);

// 4. Syntax-guided program synthesis (`planProgram`, `verifyProgram`, `approveProgram`).
const specification = {
  template: [
    "fn",
    ["x"],
    ["+", ["hole", "term:number"], ["hole", "shift:number"]],
  ],
  grammar: [
    {
      name: "term",
      choices: [
        { cost: 1, body: "x" },
        { cost: 2, body: ["+", "x", "x"] },
        { cost: 4, body: ["*", 2, "x"] },
      ],
    },
    {
      name: "shift",
      choices: [
        { cost: 1, body: 0 },
        { cost: 2, body: 3 },
      ],
    },
  ],
  domain: [Array.from({ length: 11 }, (_, i) => i - 5)],
  properties: [
    {
      name: "balance",
      predicate: [
        "fn",
        ["n", "value"],
        ["=", ["-", "value", "n"], ["+", "n", 3]],
      ],
      reject: -100,
    },
  ],
  budget: 300,
};

const synthesis = await planProgram(specification);
if (!(await verifyProgram(specification, synthesis)) || synthesis.cost !== 4) {
  throw new Error("Unverified program");
}
const synthesizedFn = (await approveProgram(
  specification,
  synthesis,
  synthesis.digest
)) as JsonExpr;
console.log(
  JSON.stringify({
    program: synthesizedFn,
    cost: synthesis.cost,
    rejected: synthesis.refinement.previous.length,
    output: evalJson([synthesizedFn, 9]),
  })
);
