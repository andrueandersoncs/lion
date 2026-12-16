import invariant from "node:assert/strict";
import { replay } from "../sharing/replay.mjs";
import { audit } from "./audit.mjs";
import { charge } from "./charge.mjs";
import { effects } from "./effects.mjs";
import { build, score } from "./system.mjs";

const data = score();
const c = charge(data.programs, data.library);
const { counts: q, body, adjusted } = data.results;
for (const k of ["before", "uses", "when", "removed", "retained", "residual"]) {
  invariant.equal(q[k], c[k]);
}
invariant.equal(c.after + q.charge, q.after);
invariant.equal(c.hiddenSites, q.residual);
invariant.equal(c.headers, q.definitions);
invariant.equal(c.templates + c.branchDefinitions, q.shared);
invariant.equal(c.guards.total, 5888);
invariant.equal(c.guards.converted, q.when);
invariant.equal(c.source.bytes, body.raw.bytes);
invariant.equal(
  adjusted.nodes,
  c.source.nodes +
    adjusted.expanded -
    body.raw.nodes -
    q.when -
    2 * q.definitions
);
const observed = effects();
const tests = replay(data.library);
invariant.equal(tests.definitions, q.definitions);
invariant.equal(tests.reads + tests.hooks, tests.injected);
const proof = audit();
const report = build(data);
invariant.equal(report.complete.files, 497);
invariant.equal(report.report.published.files, 57);
invariant.equal(report.execution.mismatches, 0);
const metrics = {
  full: report.report.checked.files === 469,
  extra: 25_880 - q.after >= 3000,
  nodes: adjusted.nodes < 580_803,
  quarter: 4 * q.after <= 3 * q.before,
  effects:
    Object.keys(observed.paths).length === 6 &&
    observed.injected === 51 &&
    proof.proof.length === 19 &&
    tests.injected > 0,
};
console.log(
  JSON.stringify({
    metrics,
    proof,
    report,
    library: data.library,
    rest: data.rest,
    score: data.results,
    checked: c,
    observed,
    tests,
  })
);
