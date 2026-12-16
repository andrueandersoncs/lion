import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { guards } from "./guards.mjs";
import { observed } from "./observations.mjs";
import { verify } from "./system.mjs";

const boot = await verify();
const { compiler, cost, checked, report, api } = boot;
const audit = observed();
const compare = guards();
const law = proof();
invariant.equal(compiler.definitions, 148);
invariant.equal(compiler.proofs, 328);
invariant.equal(compiler.compiler.length, 3);
invariant.equal(boot.execution.mismatches, 0);
invariant.equal(report.input.files, 413);
invariant.equal(report.published.files, 57);
invariant.equal(report.checked.corruptRejected, true);
invariant.equal(law.proof.length, 19);
invariant.equal(law.rejected, 19);
invariant.equal(cost.after.sites, 24_782);
invariant.equal(cost.reference.sites - cost.after.sites, 4528);
invariant.ok(4 * cost.ceiling < cost.reference.sites);
invariant.equal(compare.counts.assignments, 160);
invariant.deepEqual(
  [
    compare.counts.merged,
    compare.counts.divergent,
    compare.counts.truth,
    compare.counts.trace,
  ],
  [17, 1, 14, 16]
);
const metrics = {
  small: Object.keys(audit.counts).length < 100,
  cold: boot.authored.files > 0 && compiler.targets > 0,
  fixed: new Set(compiler.compiler).size === 1,
  targets: compiler.targets === 52 && checked.files === 52,
  full: report.checked.files === 469,
  steps: api.equal,
  saves:
    cost.after.nodes < cost.baseline.nodes &&
    cost.after.sites < cost.baseline.sites &&
    cost.added.sites < cost.original.sites &&
    cost.added.nodes < cost.original.nodes,
  quarter: 4 * cost.after.sites <= 3 * cost.reference.sites,
  ...compare.metrics,
};
console.log(JSON.stringify({ metrics, boot, audit, compare, law }));
