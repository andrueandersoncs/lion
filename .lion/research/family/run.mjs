import { safeStdlib } from "../../../packages/core/src/modules/index.ts";
import { runtimeFor } from "../../../packages/core/src/modules/planning/runtime.ts";
import { link } from "./link.mjs";

if (![3, 4].includes(process.argv.length)) {
  throw new Error("Pass a problem and optionally a proposal as JSON");
}
const [problem, proposal] = process.argv.slice(2).map((x) => JSON.parse(x));
const planner = (await link())(runtimeFor(() => safeStdlib));
console.log(
  JSON.stringify(
    process.argv.length === 3
      ? planner.makeTrue(problem)
      : planner.verifyChange(problem, proposal)
  )
);
