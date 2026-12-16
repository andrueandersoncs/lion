import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { controls } from "./controls.mjs";
import { queries } from "./cuts.mjs";
import { system } from "./system.mjs";

const run = await system();
const { observations, report, compiler, execution, api, changes, cost } = run;
const signed = queries();
const faults = controls();
const laws = audit();
const totals = Object.fromEntries(
  Object.entries(faults).map(([k, groups]) => [
    k,
    ["compound", "terms", "witness", "proof"].map((key) => groups[key].count),
  ])
);
invariant.deepEqual(totals, {
  shared: [27, 38, 5, 26],
  lower: [20, 20, 3, 8],
  why: [0, 0, 3, 6],
  premise: [0, 6, 0, 0],
  conclusion: [0, 6, 0, 0],
  quantifier: [0, 12, 0, 0],
  proof: [0, 0, 0, 19],
});
invariant.equal(cost.after.nodes, cost.baseline.nodes + cost.delta.nodes);
invariant.equal(cost.after.sites, cost.baseline.sites + cost.delta.sites);
invariant.equal(cost.emitted, 29);
invariant.equal(signed.undecided, 1584);
invariant.deepEqual(observations.proof.counts, {
  proved: 5,
  counterexample: 8,
  undecided: 6,
  vacuous: 13,
});
const metrics = {
  laws: laws.proof.length === 24 && laws.rejected === 16,
  ...observations.metrics,
  signed:
    signed.seen === 6144 &&
    signed.digest ===
      "0fa7fcc391c59fe9423ce9fb3f41e974a3427ce96924b53b19654b3d1d3230ca",
  shared:
    changes.mutations.length === 12 &&
    changes.reversed.length === 4 &&
    totals.shared.every((n) => n > 0),
  faults:
    totals.why[2] === 3 &&
    totals.why[0] === 0 &&
    totals.lower[0] > 0 &&
    totals.proof[3] > 0,
  terms:
    observations.terms.tested === 124 &&
    observations.terms.matched === 124 &&
    ["premise", "conclusion", "quantifier"].every((k) => totals[k][1] > 0),
  parity:
    report.checked.corruptRejected &&
    report.checked.files === 469 &&
    report.published.files === 57 &&
    report.input.files === 413 &&
    api.equal &&
    execution.mismatches === 0 &&
    compiler.proofs === 328 &&
    compiler.targets === 52 &&
    new Set(compiler.compiler).size === 1,
  fewer:
    cost.after.nodes < 580_803 &&
    cost.strict < 29_310 &&
    cost.after.bytes < 4_691_475,
  cheaper:
    cost.after.nodes < cost.baseline.nodes &&
    cost.after.sites < cost.baseline.sites,
  quarter: 4 * cost.strict <= 3 * 29_310,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["cheaper", "quarter"]
);
console.log(JSON.stringify({ metrics, signed, laws, faults, totals, run }));
