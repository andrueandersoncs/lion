import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { census } from "./census.mjs";
import { run } from "./live.mjs";
import { simulate } from "./simulate.mjs";

const law = proof();
const exercise = simulate();
invariant.equal(exercise.comparisons, 1125);
invariant.equal(exercise.trees, 142);
invariant.equal(exercise.mismatches, 0);
invariant.equal(exercise.injectedFaults, 24);
invariant.deepEqual(exercise.skippedFaults, []);
const live = run();
const coverage = census();
invariant.equal(coverage.baseline, live.model.baseline.sites);
invariant.equal(coverage.needed, 2800);
invariant.deepEqual(
  [coverage.loops, coverage.stops, coverage.limited.free, coverage.wide.free],
  [1942, 763, 2705, 6821]
);
const metrics = {
  law:
    law.proof.length === 16 &&
    law.proof.some((x) => x.includes(".criterion'")) &&
    law.proof.some((x) => x.includes(".firstWithDrain'")),
  empty:
    law.proof.some((x) => x.includes(".noProjection'")) &&
    exercise.byMode.certificate.empty > 0 &&
    exercise.byMode.certificate.missing > 0,
  mutants:
    law.rejected === 20 &&
    Object.values(exercise.mutations).length === 4 &&
    Object.values(exercise.mutations).every((x) => x > 0),
  ...live.metrics,
  ...coverage.metrics,
};
console.log(JSON.stringify({ metrics, law, exercise, live, coverage }));
