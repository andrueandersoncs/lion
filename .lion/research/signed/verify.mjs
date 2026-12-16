import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { costs } from "./measure.mjs";
import { contrasts, controls, trials } from "./trials.mjs";

const info = trials(),
  observed = contrasts(info.examples),
  checks = controls(),
  law = proof(),
  cost = costs();
invariant.equal(info.worlds, 1024);
invariant.equal(info.queries, 6144);
invariant.equal(info.port.n, info.queries);
invariant.equal(info.tests, 15_360);
invariant.equal(
  info.counts.positive + info.counts.negative + info.counts.undecided,
  2048
);
invariant.equal(info.counts.undecided, 528);
invariant.equal(info.counts.conflict + info.counts.unsupported, 0);
invariant.equal(info.failUniform, 3872);
invariant.deepEqual(observed.signs, [-1, 0, 1]);
invariant.equal(cost.scale.at(-1).worlds, 4096);
invariant.ok(cost.scale.at(-1).evidence > cost.scale.at(-1).program * 400);
const metrics = {
  pointwise: !info.incorrect.length,
  native: !(info.differences.length || info.port.differences.length),
  edits: !info.editDiff.length && info.tied > 0 && info.impossible > 0,
  order: observed.proofs[0] !== observed.proofs[1],
  rejects: new Set(checks.bad).size === 19,
  trace: observed.first.edits[0] !== observed.second.edits[0],
  law: law.proof.length === 35 && law.rejected === 22,
};
console.log(JSON.stringify({ metrics, info, observed, checks, law, cost }));
