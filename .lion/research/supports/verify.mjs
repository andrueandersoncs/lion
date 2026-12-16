import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { controls } from "./controls.mjs";
import { pairs } from "./pairs.mjs";
import { system } from "./system.mjs";

const run = await system(),
  { cost, report, api, execution, compiler } = run;
const tables = pairs(),
  client = controls(),
  laws = audit();
invariant.deepEqual(client.counts, {
  ok: 8,
  "outside supported language": 5,
  changed: 24,
  "repeated charge": 2,
  "different price": 8,
  "different read sequence": 1,
  "changed tie policy": 3,
});
invariant.equal(tables.counts.comparisons, 4_194_304);
invariant.equal(tables.errors, 0);
invariant.deepEqual(run.gate, [1, 0]);
const r = client.results;
const metrics = {
  laws: laws.proof.length === 16 && laws.rejected === 18,
  ...tables.metrics,
  reader:
    r.original === "ok" &&
    client.counts.ok === 8 &&
    Object.keys(r).length === 51,
  common:
    run.gate[0] === 1 &&
    run.gate[1] === 0 &&
    ["both", "checker", "optimizer"].every(
      (k) => r[k] === "outside supported language"
    ),
  ties: ["tie-low", "tie-high", "predicate"].every(
    (k) => r[k] === "changed tie policy"
  ),
  damage:
    r["double-scalar"] === "repeated charge" &&
    r["double-charge"] === "repeated charge" &&
    r["reverse-visits"] === "different read sequence" &&
    r["discard-action"] === "different price",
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
