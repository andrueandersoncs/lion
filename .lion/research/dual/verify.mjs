import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { calls } from "./calls.mjs";
import { laws } from "./laws.mjs";
import { build } from "./system.mjs";

const checked = proof(),
  tests = await calls(),
  evidence = laws();
const { changed, modes, cost, built } = build();
const slots = Object.values(changed).flat().length;
const observed = Object.values(modes).map((x) =>
  Object.values(x).reduce((a, b) => a + b, 0)
);
invariant.deepEqual(observed, [8, 2, 2, 1]);
invariant.equal(slots, 23);
invariant.equal(built.complete.files, 497);
invariant.equal(built.report.published.files, 57);
invariant.equal(built.execution.mismatches, 0);
const metrics = {
  unique:
    checked.proof.length === 12 &&
    checked.rejected === 16 &&
    evidence.results.length === 2,
  ordinary:
    tests.total === 1020 &&
    tests.mismatches === 0 &&
    tests.empty > 0 &&
    tests.negative > 0,
  schedule:
    evidence.modes.length === 2 && tests.lateErrors > 0 && tests.traceOnly > 0,
  shared: slots >= 12 && Object.keys(changed).length >= 4,
  full: built.report.checked.files === 469,
  smaller: cost.sites < cost.baseline && cost.after.nodes < cost.before.nodes,
};
console.log(
  JSON.stringify({
    metrics,
    checked,
    tests,
    evidence,
    changed,
    modes,
    cost,
    built,
  })
);
