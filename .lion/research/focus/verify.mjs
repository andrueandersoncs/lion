import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { run } from "./system.mjs";

const laws = audit();
const evidence = await run();
const { report, candidate, reference, simple, cases } = evidence;
const { total: t, sample } = cases;
const metrics = {
  laws: laws.proof.length === 18 && laws.rejected === 18,
  states: t.states === 145 && t.histories === 9425,
  answers: t.answers === 99 && t.proved === 99 && t.absent === 338,
  witness:
    simple.price === 3 &&
    sample.prices.remove === 1 &&
    sample.prices.absent === 6,
  change:
    t.plans === 580 && t.checks === 1160 && t.replayed === 580 && t.bad === 580,
  preserve: t.changed === 24 && sample.prices.protect === 9,
  stale: !(simple.foreign || simple.stalePlan || simple.staleProof),
  new: t.missed === 4442 && t.lost === 826,
  held: sample.prices.single === 2 && sample.after.values.join() === "Rome",
  client:
    t.native < t.goals &&
    simple.empty === "impossible" &&
    simple.limited === "incomplete",
  package:
    report.all.files === 469 &&
    report.published.files === 57 &&
    report.checked.files === 469,
  quarter: 4 * candidate.sites <= 3 * reference.sites,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["quarter"]
);
console.log(JSON.stringify({ metrics, laws, evidence }));
