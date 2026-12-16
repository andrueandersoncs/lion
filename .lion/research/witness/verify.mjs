import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { controls } from "./controls.mjs";
import { checkCoverage } from "./cover.mjs";
import { system } from "./system.mjs";

const run = await system();
const {
  observations: { native, order },
  report,
  compiler,
  execution,
  api,
  changes,
  cost,
} = run;
const laws = audit(),
  cover = checkCoverage(),
  faults = controls();
const lost = Object.fromEntries(
  Object.entries(faults.results).map(([key, value]) => [key, value.detected])
);
invariant.deepEqual(lost, {
  all: [
    "supplied",
    "same",
    "listed",
    "why",
    "proof",
    "symbolic",
    "required",
    "missing",
    "recursive",
  ],
  fit: ["supplied", "same", "listed", "why", "proof", "recursive"],
  listing: ["listed", "proof"],
  symbolic: ["required"],
  symbols: ["symbolic"],
});
invariant.equal(run.parent.changes.mutations.length, 12);
invariant.equal(cost.after.nodes, cost.baseline.nodes + cost.delta.nodes);
invariant.equal(cost.after.sites, cost.baseline.sites + cost.delta.sites);
invariant.equal(order.observed, true);
invariant.deepEqual(order.missedWitness, ["b", "unionAB", "meetBA"]);
invariant.deepEqual(order.missedCounterexample, ["a", "unionBA", "meetAB"]);
invariant.deepEqual(cover, {
  increasing: 168,
  tested: 2688,
  accepted: 1344,
  denied: 1344,
  wrong: 884,
});
const metrics = {
  laws: laws.proof.length === 20 && laws.rejected === 17,
  cover: cover.tested === 2688 && cover.wrong > 0,
  ...native.metrics,
  ...order.metrics,
  shared:
    changes.swapped.length === 6 && cost.uses === 15 && lost.all.length === 9,
  faults:
    changes.damaged.length === 14 &&
    Object.values(lost).every((x) => x.length > 0),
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

console.log(JSON.stringify({ metrics, cover, laws, faults, run }));
