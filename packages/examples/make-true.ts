/** Run with bun packages/examples/make-true.ts after the workspace build. */
import { makeTrue, verifyChange } from "@lionlang/core";
import { planHole } from "@lionlang/factory";

const p = await Bun.file(
  new URL("../factory/src/lion/deployment.json", import.meta.url)
).json();
for (const problem of [
  p,
  { ...p, budget: 4 },
  { ...p, actions: p.actions.slice(0, 1) },
]) {
  const q = makeTrue(problem);
  if (!verifyChange(problem, q)) {
    throw new Error("Rejected evidence");
  }
  console.log(
    JSON.stringify({
      status: q.status,
      cost: q.cost,
      visited: q.visits.length,
      steps: q.witness?.steps.map((s) => s.action.id),
    })
  );
}
const hole = planHole({
  expression: [
    "lambda",
    ["n"],
    ["number/add", "n", ["func/hole", "offset", "number"]],
  ],
  candidates: [
    { value: 1, cost: 1 },
    { value: 2, cost: 2 },
  ],
  cases: [
    { args: [1], expected: 3 },
    { args: [-2], expected: 0 },
  ],
  budget: 3,
});
console.log(
  JSON.stringify({ status: hole.proposal.status, filled: hole.filled })
);

import {
  type ChangeProposal,
  createSession,
  type PlanRequest,
} from "@lionlang/core";

// The active session supplies the database, including rules and constraints.
const demonstrate = (
  label: string,
  program: unknown[],
  request: PlanRequest,
  expected: number
) => {
  const session = createSession();
  session.evalSync(program);
  const quote = ["quote", request];
  const proposal = session.evalSync([
    "plan/make-true",
    quote,
  ]) as ChangeProposal;
  if (
    proposal.cost !== expected ||
    proposal.status !== "optimal" ||
    !session.evalSync(["plan/verify?", quote, ["quote", proposal]])
  ) {
    throw new Error(`Unverified ${label}`);
  }
  const result = session.evalSync([
    "plan/replay",
    quote,
    ["quote", proposal],
    proposal.digest,
  ]);
  const checked = createSession();
  checked.evalSync(result);
  if (
    (checked.evalSync(["plan/make-true", quote]) as ChangeProposal).cost !== 0
  ) {
    throw new Error("Unmet goal");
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
  [
    "begin",
    ["relation", "salary", ["amount"]],
    ["relation", "contract", ["amount"]],
    ["relation", "revenue", ["period", "amount"], { key: ["period"] }],
    ["relation", "profitable", ["period"]],
    ["fact", ["salary", 80], ["contract", 30], ["revenue", "year", 100]],
    [
      "rule",
      ["profitable", "?p"],
      ["salary", "?s"],
      ["contract", "?c"],
      ["revenue", "?p", "?r"],
      ["number/greaterThan", "?r", ["number/add", "?s", "?c"]],
    ],
  ],
  {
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
    budget: 16,
  },
  3
);

demonstrate(
  "single node failure",
  [
    "begin",
    ["relation", "node", ["id"]],
    ["relation", "online", ["id"]],
    ["relation", "survives", ["failed"]],
    ["fact", ["node", "a"], ["node", "b"], ["node", "c"], ["online", "a"]],
    [
      "rule",
      ["survives", "?failed"],
      ["node", "?failed"],
      ["online", "?other"],
      ["not", ["=", "?other", "?failed"]],
    ],
  ],
  {
    goal: [
      "forall",
      ["?id"],
      ["implies", ["node", "?id"], ["survives", "?id"]],
    ],
    actions: [
      { id: "start b", edit: ["fact", ["online", "b"]], cost: 4 },
      { id: "start c", edit: ["fact", ["online", "c"]], cost: 2 },
    ],
    protect: [{ relation: "node", except: [] }],
    preserve: [],
    budget: 8,
  },
  2
);

const ids = Array.from({ length: 128 }, (_, i) => i);
const rollout = {
  revision: "fleet-v1",
  program: [
    "begin",
    ["relation", "host", ["id"]],
    ["relation", "ready", ["id"]],
    ["fact", ...ids.map((i) => ["host", i])],
  ],
  goal: [
    "forall",
    ["?h"],
    ["implies", ["host", "?h"], ["ready", "?h"]],
  ] as const,
  actions: ids.map((i) => ({
    id: `enable ${i}`,
    edit: ["fact", ["ready", i]] as const,
    cost: 1,
  })),
  preserve: [],
  protect: [{ relation: "host", except: [] }],
  budget: ids.length + 1,
};
const proposed = makeTrue(rollout);
if (
  !verifyChange(rollout, proposed) ||
  proposed.cost !== ids.length ||
  !proposed.coverage?.cuts
) {
  throw new Error("Expected a certified full rollout");
}
console.log(
  JSON.stringify({
    label: "complete rollout",
    cost: proposed.cost,
    edits: proposed.witness?.steps.length,
    optimalityBytes: Buffer.byteLength(JSON.stringify(proposed.coverage)),
  })
);
