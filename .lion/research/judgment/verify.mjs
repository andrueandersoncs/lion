import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { live } from "./live.mjs";
import { oracle } from "./search.mjs";
import { system } from "./system.mjs";

const run = await system();
const { api, report, cost, execution, compiler } = run;
const policies = live();
const cases = oracle();
const law = proof();
invariant.equal(report.checked.corruptRejected, true);
invariant.equal(execution.mismatches, 0);
invariant.equal(report.input.files, 413);
invariant.equal(report.published.files, 57);
invariant.equal(compiler.proofs, 328);
invariant.equal(compiler.targets, 52);
invariant.equal(new Set(compiler.compiler).size, 1);
invariant.equal(cost.after.sites, cost.baseline.sites + cost.delta.sites);
invariant.equal(cost.after.nodes, cost.baseline.nodes + cost.delta.nodes);
invariant.equal(cost.emitted, 47);
invariant.equal(cases.singletons, 4);
invariant.equal(
  cases.splits,
  Array.from({ length: 7 }, (_, i) => (1 + i) * 4 ** i).reduce((a, b) => a + b)
);
const metrics = {
  laws: law.proof.length === 21 && law.rejected === 20,
  words: cases.words === (4 ** 7 - 1) / 3,
  order:
    cases.changedVerdict > 0 &&
    cases.changedWinner > 0 &&
    cases.hiddenError > 0 &&
    cases.hiddenBlock > 0,
  files: report.checked.files === 469,
  limits: api.equal,
  ...policies.metrics,
  growth: cost.delta.nodes > 0,
  quarter: 4 * cost.strict <= 29_310 * 3,
  leaf: false,
};
console.log(JSON.stringify({ metrics, run, policies, cases, law }));
