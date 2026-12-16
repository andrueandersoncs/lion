import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { run } from "./system.mjs";

const laws = audit(),
  evidence = await run();
const { cases, report, gate, join, live, strict } = evidence;
invariant.deepEqual(gate.errors, []);
invariant.deepEqual([cases.full, cases.calls], [1141, 209]);
invariant.deepEqual(
  [join.positive.minimum, join.constrained.minimum, join.negative.minimum],
  [4, 5, 5]
);
invariant.deepEqual(live.actual, [4, 1]);
invariant.deepEqual(live.witness.ids, [1, 2]);
invariant.equal(gate.pairs.two.cases, 2);
const metrics = {
  law: laws.proof.length === 21 && laws.rejected === 20,
  sharp:
    cases.sharp.length === 6 &&
    cases.sharp.every((k, i) => k === i + 1) &&
    cases.shared.k === 1,
  support:
    cases.example.values === 41 &&
    cases.example.width === 2 &&
    cases.joint.width === 2,
  join: join.join && join.exclusions,
  mixed: gate.mixed,
  collect: gate.collect,
  unsupported: gate.unsupported,
  all: gate.all && Object.keys(gate.coverage).length === 21,
  saved: 2 * cases.calls <= cases.full,
  changed: cases.rejected === 63 && live.valid,
  independent: join.independent,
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
