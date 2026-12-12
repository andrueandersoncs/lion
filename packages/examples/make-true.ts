/** Run with bun packages/examples/make-true.ts after the workspace build. */
import { makeTrue, planHole, verifyChange } from "@lionlang/factory";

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
