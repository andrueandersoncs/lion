import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { run } from "./system.mjs";

const laws = audit(),
  evidence = await run();
const { observed: o, report, live, direct, rejected, strict } = evidence;
invariant.deepEqual(
  o.trials.map((r) => [r.plans, r.possible, r.tied, r.largest]),
  [
    [21_504, 21_504, 0, 1],
    [21_504, 21_504, 12_672, 32],
    [21_504, 4960, 0, 1],
  ]
);
invariant.deepEqual(o.controls.prices, [4, 3]);
invariant.equal(live.plan.cost, 3);
invariant.deepEqual(live.before, [[4, 1]]);
invariant.equal(o.intervals, 46);
const metrics = {
  laws: laws.proof.length === 25 && laws.rejected === 21,
  worlds: o.worlds === 512 && o.answers === 42 && o.partial === 19_683,
  cheapest: o.trials.reduce((s, r) => s + r.plans, 0) === 64_512,
  ties: o.trials[1].tied > 0 && o.trials[1].largest > 1,
  authority:
    rejected === 16 &&
    direct.cases.every((c) => c.stale === false && !c.copied && c.verified),
  hidden: o.controls.hidden,
  coupled: o.controls.coupled,
  native: direct.native && direct.cases.length === 5,
  held:
    o.results.length === 11 &&
    o.controls.worlds === 64 &&
    !o.controls.mismatches.length,
  savings: o.calls === 129 && o.calls < o.worlds,
  package:
    report.all.files === 469 &&
    report.checked.files === 469 &&
    report.published.files === 57,
  quarter: 4 * strict <= 3 * 29_310,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["quarter"]
);
console.log(JSON.stringify({ metrics, laws, evidence }));
