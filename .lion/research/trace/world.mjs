import invariant from "node:assert/strict";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { runtimeFor } from "../../../packages/core/src/modules/planning/runtime.ts";
import {
  prepareWorld,
  validateProblem,
} from "../../../packages/core/src/modules/planning/world.ts";
import { planner } from "./live.mjs";

export function basis(key, kind, negative = true) {
  const fact = ["r", key],
    goal = ["not", fact],
    program = ["begin", ["relation", "r", ["i"]]];
  if (kind === "odd") {
    program.push(["rule", fact, goal]);
  }
  if (kind === "fact") {
    program.push(["fact", fact]);
  }
  return {
    revision: "r1",
    program,
    goal: negative ? goal : fact,
    actions: [],
    budget: 1,
    preserve: [],
  };
}
export function read(p) {
  validateProblem(p);
  const world = prepareWorld(
    runtimeFor(() => safeStdlib),
    p
  );
  return [world.measurePath([]), world.checkPrefix([])];
}
export function publicReading(key) {
  const { program, goal, actions, budget, preserve } = basis(key, "odd");
  const run = (expr) => evalLionSync([...program, expr]);
  const answers = [run(["query", goal[1]]), run(["query", goal])];
  invariant.deepEqual(answers, [[], []]);
  invariant.throws(
    () =>
      run(["plan/make-true", ["quote", { goal, actions, budget, preserve }]]),
    (e) =>
      e._tag === "LogicError" &&
      e.message.includes("Missing or incorrect prefix evidence")
  );
  return answers;
}
export async function disagreement() {
  const p = basis(0, "odd"),
    answers = read(p);
  invariant.deepEqual(answers, [
    { state: "open", failed: -1 },
    { state: "goal", failed: -1 },
  ]);
  const controls = [
    basis(0, "odd", false),
    basis(0, "fact"),
    basis(0, "absent"),
  ].map(read);
  for (const [a, b] of controls) {
    invariant.deepEqual(a, b);
  }
  const failures = [];
  for (const label of ["native", "candidate", "repeat"]) {
    const solver = await planner(label);
    invariant.throws(
      () => solver.makeTrue(p),
      (e) => {
        failures.push([label, e.message]);
        return String(e.message).includes(
          "Missing or incorrect prefix evidence"
        );
      }
    );
  }
  return { p, answers, controls, failures, queries: publicReading(0) };
}
if (import.meta.main) {
  console.log(JSON.stringify(await disagreement()));
}
