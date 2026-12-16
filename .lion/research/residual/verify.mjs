import invariant from "node:assert/strict";
import { mine } from "../branch/mine.mjs";
import { inventory } from "../implicit/inventory.mjs";
import { proof } from "./audit.mjs";
import { paired } from "./build.mjs";
import { score } from "./cost.mjs";
import { check } from "./engine.mjs";
import { controls } from "./machine.mjs";

const { data, cost } = score();
const { checked, api } = await paired(data);
const tests = controls();
const execution = check(data.library);
const raw = inventory();
const reference = check(mine({ ...raw.core, ...raw.tool }).library);
const law = proof();
const { screen, alternatives, before, after } = cost;
const { counts, roots, retained, total } = screen;
const chosen = alternatives.find((x) => x.plan.extra === cost.selected);
const amount = (r) => r.filter(([action]) => action === "debit 1").length;
invariant.equal(amount(tests.funded.left), 2);
invariant.equal(amount(tests.funded.right), 2);
invariant.deepEqual(
  tests.interrupted.left.map(([s]) => s),
  ["debit 1", "callback", "debit 1", "exhausted"]
);
invariant.deepEqual(
  tests.interrupted.right.map(([s]) => s),
  ["debit 1", "debit 1", "exhausted", "exhausted"]
);
invariant.deepEqual(
  Object.values(tests).map((x) => x.word),
  [null, [1], [1], [1], [0], [0], [0], []]
);
invariant.equal(roots + retained, total);
invariant.equal(total, 29_310);
invariant.equal(chosen.plan.definitions, execution.templates);
invariant.equal(chosen.plan.families, execution.roots);
invariant.ok(
  execution.injected > execution.observed && execution.operatorErrors > 0
);
invariant.ok(reference.arms > 0 && reference.repeated > 0);
invariant.ok(alternatives.every((x) => x.plan.gain <= x.plan.free));
invariant.equal(checked.report.checked.corruptRejected, true);
invariant.equal(checked.complete.files, 497);
invariant.equal(checked.execution.mismatches, 0);
invariant.ok(checked.report.published.files === 57);
const metrics = {
  exactQuarter: counts.fixed.free * 4 >= total,
  openQuarter: counts.slots.free * 4 >= total,
  chargedQuarter: after.sites * 4 <= total * 3,
  package:
    checked.report.checked.files === 469 && checked.report.all.files === 469,
  steps: api.equal,
  prefix: tests.interrupted.word !== null && tests.funded.word !== null,
  quotient:
    counts.slots.states < counts.fixed.states && tests.cycle.word === null,
  law: law.proof.length === 31 && law.rejected === 20,
  nodesQuarter: after.nodes * 4 <= before.nodes * 3,
};
console.log(
  JSON.stringify({
    metrics,
    cost,
    checked,
    api,
    tests,
    execution,
    reference,
    law,
  })
);
