import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { linked } from "./control.mjs";
import { live } from "./live.mjs";
import { partitionChecks } from "./partition.mjs";
import { build, material } from "./system.mjs";

const shared = await linked(material().data);
const checks = partitionChecks();
const actual = await live();
const theorems = proof();
const { score, built } = build();
invariant.equal(built.complete.files, 497);
invariant.equal(built.report.checked.files, 469);
invariant.equal(built.report.published.files, 57);
invariant.equal(built.execution.mismatches, 0);
invariant.equal(theorems.proof.length, 15);
invariant.equal(theorems.rejected, 17);
invariant.equal(actual.comparisons, 21);
invariant.ok(Object.values(actual.coverage).every((x) => x > 0));
invariant.ok(score.after[0] > score.baseline);
const metrics = {
  partition: checks.count === 65_536 && actual.exclusion,
  full: built.report.all.files === 469,
  linked: shared.diffs.length === 4 && shared.missing === 4,
  schedule: actual.schedule,
  local: score.local < score.sites,
  nodes: score.total.nodes < score.before.nodes,
};
console.log(
  JSON.stringify({ metrics, shared, checks, actual, theorems, score, built })
);
