import invariant from "node:assert/strict";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { proof } from "./audit.mjs";
import { experiment } from "./check.mjs";
import { scope } from "./scope.mjs";

const run = experiment();
const observations = scope();
invariant.deepEqual(observations, scope(evalLionSync));
const law = proof();
const has = (name) => law.proof.some((s) => s.includes(`.${name}'`));
invariant.equal(law.proof.length, 18);
invariant.ok(law.rejected > 0);
invariant.equal(run.results.boolean.comparisons, 21_240);
invariant.deepEqual(observations.limits[0], {
  native: 1,
  bind: 2,
  inline: 2,
  lifted: 4,
});
invariant.equal(observations.full.native.proof.proved, true);
invariant.equal(observations.full.lifted.proof.proved, false);
const metrics = {
  bind: has("booleanChoice") && run.metrics.all,
  private:
    has("cellChoice") && has("arbitraryChoice") && has("Example.exposed"),
  typed:
    has("Pure.noSelector") && run.failure.includes("expects goals or booleans"),
  ...run.metrics,
  ...observations.metrics,
  parity:
    observations.full.native.proof.proved ===
    observations.full.lifted.proof.proved,
};
console.log(JSON.stringify({ metrics, run, observations, law }));
