import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { run } from "./system.mjs";

const laws = audit(),
  evidence = await run();
const { cases: c, report, traps, budget, reference, candidate } = evidence;
const metrics = {
  laws: laws.proof.length === 20 && laws.rejected === 17,
  states: c.states === 145 && c.histories === 9425,
  visits: c.preprocessing === 0,
  plans: c.plans === 580 && c.replays === 580 && c.wrong === 580,
  observations: c.proofs === 99 && c.excluded === 482 && c.counts === 190,
  omissions: traps.metrics.omissions && traps.metrics.empty,
  unknown: traps.metrics.changed && traps.exact.cost === 5,
  evidence:
    budget.budgets.every(
      (x) =>
        !(x.directOnGrouped || x.groupedOnDirect) &&
        x.direct.verified &&
        x.grouped.verified
    ) && evidence.incumbent === 3,
  difference: budget.difference && c.visits !== 1822,
  smaller: c.goals < 10_190,
  package:
    report.all.files === 469 &&
    report.checked.files === 469 &&
    report.published.files === 57,
  quarter: 4 * candidate.sites <= 3 * reference.sites,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["quarter"]
);
console.log(JSON.stringify({ metrics, laws, evidence }));
