import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { audit } from "./audit.mjs";
import { clients } from "./clients.mjs";
import { controls } from "./controls.mjs";
import { build, prepare } from "./system.mjs";

const checks = controls(),
  law = audit(),
  data = prepare(),
  publicChange = clients(data),
  { checked, api } = await build(data);
const { record: cost } = data,
  { after, audit: a } = cost;
invariant.deepEqual(
  [a.sites, a.uses, a.open, a.groups, a.files, a.args],
  [1607, 1484, 962, 80, 136, 3996]
);
invariant.equal(Object.keys(cost.usage).length, 24);
invariant.equal(publicChange.uses, 6);
invariant.equal(publicChange.files.length, 4);
invariant.equal(checked.report.checked.corruptRejected, true);
invariant.equal(checked.complete.files, 497);
invariant.equal(checked.report.published.files, 57);
invariant.equal(checked.report.input.files, 413);
invariant.deepEqual(api.candidate, [1346, 814, 1053]);
const source = readFileSync(".lion/proofs/commit/Commit.lean", "utf8");
const lean = {
  bytes: Buffer.byteLength(source),
  lines: source.split("\n").length - 1,
};
const metrics = {
  law: law.proof.length === 11 && law.rejected === 22,
  refuse: checks.refuse && checks.faults === 736 && checks.rules === 80,
  reachable: a.sites > 100 && a.files >= 10,
  multiple: a.groups > 0,
  both: ["logic/solver.ts", "logic/proof.ts"].every((p) =>
    a.modules.includes(`packages/core/src/${p}`)
  ),
  parity:
    checked.report.checked.files === 469 && checked.report.all.files === 469,
  client: checked.execution.mismatches === 0 && api.equal,
  changed:
    publicChange.all[1][0].low !== publicChange.one[1][0].low &&
    publicChange.all[0] !== publicChange.reference[0],
  sites: after.sites < cost.retained.sites,
  nodes: after.nodes < cost.retained.nodes,
  quarter: 4 * after.conservative <= 3 * cost.reference.sites,
};
console.log(
  JSON.stringify({
    metrics,
    cost,
    publicChange,
    checked,
    api,
    law,
    lean,
    checks,
  })
);
