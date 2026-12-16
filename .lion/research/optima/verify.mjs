import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { diagrams } from "./diagrams.mjs";
import { publicPlans } from "./public.mjs";
import { system } from "./system.mjs";

const run = await system(),
  { cost, changes, report, api, execution, compiler } = run;
const tables = diagrams(),
  client = publicPlans(),
  laws = audit();
invariant.deepEqual(tables.counts, {
  tested: 2048,
  assignments: 16_384,
  impossible: 8,
  unequal: 1536,
  tied: 330,
  winning: 2406,
  lowWrong: 218,
  lowMismatch: 0,
  tieLost: 330,
  tiePriceChanged: 0,
  hasGap: 1247,
  freeMismatch: 0,
  freeChanged: 1247,
});
invariant.deepEqual(client.builds.original.steps, {
  make: 696,
  verify: 421,
  replay: 529,
});
invariant.deepEqual(client.builds.both.steps, {
  make: 705,
  verify: 430,
  replay: 547,
});
invariant.deepEqual(client.cross, {
  original: { both: false },
  optimizer: { original: true, both: false },
  checker: { original: false, both: true },
});
const metrics = {
  laws: laws.proof.length === 16 && laws.rejected === 18,
  ...tables.metrics,
  ...client.metrics,
  shared:
    cost.uses === 4 &&
    Object.values(changes).every((paths) => paths.length === 2) &&
    Object.keys(changes).length === 4,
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
    cost.expandedNodes < 580_803 &&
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
console.log(JSON.stringify({ metrics, run, tables, client, laws }));
