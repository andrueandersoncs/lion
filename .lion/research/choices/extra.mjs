import invariant from "node:assert/strict";
import { createDatabase, evalLionSync } from "@lionlang/core";

const depots = [0, 1, 2, 3, 4];
const borders = depots.slice(0, -1);
const request = [
  "quote",
  {
    goal: ["and", ...borders.map((i) => ["ready", i])],
    preserve: [],
    budget: 2048,
    actions: borders.map((i) => ({
      id: String(i),
      cost: 1,
      edit: ["fact", ["adapter", i]],
    })),
  },
];

// Each border can be traversed when the two gauges agree or an adapter
// is installed there. The available actions and the user's goal stay fixed.
function price(mask) {
  const database = createDatabase();
  const evaluate = (p) => evalLionSync(p, { database });
  const gauges = depots.map((i) => (mask & (1 << i) ? "broad" : "narrow"));
  evaluate([
    "begin",
    ["relation", "gauge", ["depot", "width"]],
    ["relation", "neighbor", ["a", "b"]],
    ["relation", "adapter", ["depot"]],
    ["relation", "ready", ["depot"]],
    [
      "rule",
      ["ready", "?a"],
      ["neighbor", "?a", "?b"],
      ["gauge", "?a", "?w"],
      ["gauge", "?b", "?w"],
    ],
    ["rule", ["ready", "?a"], ["adapter", "?a"]],
    [
      "fact",
      ...borders.map((i) => ["neighbor", i, i + 1]),
      ...depots.map((i) => ["gauge", i, gauges[i]]),
    ],
  ]);
  const plan = evaluate(["plan/make-true", request]);
  const verify = (p) => evaluate(["plan/verify?", request, ["quote", p]]);
  const verified = verify(plan);
  invariant.equal(plan.status, "optimal");
  invariant.equal(verified, true);
  invariant.equal(verify({ ...plan, cost: plan.cost + 1 }), false);
  // Every dissimilar pair needs its own dedicated adapter. Check the actual
  // proposal, including multiplicity, before projecting to a price quote.
  const required = borders.filter((i) => gauges[i] !== gauges[i + 1]);
  invariant.deepEqual(
    plan.witness.steps.map((step) => step.action.id).sort(),
    required.map(String)
  );
  invariant.equal(plan.cost, required.length);
  return { cost: plan.cost, verified };
}

export function extra() {
  const labels = depots.map((i) => `depot ${i} uses broad gauge`);
  const outputs = Array.from({ length: 2 ** labels.length }, (_, mask) =>
    price(mask)
  );
  return { labels, outputs };
}

if (import.meta.main) {
  console.log(JSON.stringify(extra()));
}
