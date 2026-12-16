import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { checks } from "./check.mjs";
import { build } from "./system.mjs";

const controls = checks(),
  law = proof();
const { before, cost, built } = build();
invariant.equal(law.proof.length, 14);
invariant.equal(law.rejected, 16);
invariant.equal(built.complete.files, 497);
invariant.equal(built.report.published.files, 57);
invariant.equal(built.execution.mismatches, 0);
const metrics = {
  bounded: before.bounded && before.sensitivity.boundedWithoutSpecs,
  thousand: cost.counts.removed >= 1000,
  full: built.report.checked.files === 469,
  nodes: cost.raw.nodes < cost.before.nodes,
  ambiguity: controls.errors === 7 && controls.values[0] !== controls.values[1],
};
console.log(JSON.stringify({ metrics, law, controls, before, cost, built }));
