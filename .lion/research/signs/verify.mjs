import invariant from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { audit } from "./audit.mjs";
import { fault } from "./fault.mjs";
import { native } from "./native.mjs";
import { grid } from "./oracle.mjs";
import { tools } from "./price.mjs";
import { assemble, system } from "./system.mjs";

const table = grid();
const law = audit();
const basis = assemble();
const { cost, pack } = basis;
const challenge = fault(basis);
const actual = native();
const build = await system(basis);
const { scope, report, checked, compiler, execution, api } = build;
invariant.deepEqual(build.built, actual);
invariant.equal(actual.controls, true);
invariant.equal(actual.split.observed.mismatch, true);
invariant.equal(table.tests, 152);
invariant.equal(table.pairs, 128);
invariant.equal(table.signMiss, 14);
invariant.equal(table.cancellation, 17);
invariant.equal(
  table.faults.reduce((a, b) => a + b),
  384
);
const slots = Object.values(pack.slots);
const specs = new Set(slots.filter((k) => k.endsWith(".json")));
const ts = new Set(slots.filter((k) => k.endsWith(".ts")));
invariant.deepEqual([slots.length, ts.size, specs.size], [18, 7, 3]);
invariant.equal(scope.rows, 1668);
invariant.deepEqual(api.candidate, [1346, 814, 1053]);
invariant.equal(report.checked.corruptRejected, true);
const { after, delta, prior } = cost;
invariant.equal(prior.after.conservative, 24_814);
const lean = readFileSync(
  join(import.meta.dirname, "../../proofs/signs/Signs.lean"),
  "utf8"
);
const extra = {
  lean: { lines: lean.split("\n").length - 1, bytes: Buffer.byteLength(lean) },
  checks: tools([
    "native.mjs",
    "oracle.mjs",
    "cost.mjs",
    "price.mjs",
    "system.mjs",
    "fault.mjs",
    "audit.mjs",
    "verify.mjs",
  ]),
  properties: tools([
    "native.test.mjs",
    "law.test.mjs",
    "cost.test.mjs",
    "vitest.config.mjs",
  ]),
};
const metrics = {
  signs: table.tests === 152,
  least: table.pairs === 128 && table.signMiss > 0,
  opposite: table.opposite === 7 && table.shared === 2,
  zero: table.cancellation > 0 && actual.combinations.results.zero === false,
  integer:
    actual.integers.impossible > 0 && actual.public.intervals.length === 5,
  exact: checked.files === 52 && report.input.files === 413,
  cross: ts.size >= 2 && specs.size >= 2,
  alter: challenge.affected.length >= 3 && challenge.stopped,
  proof: law.proof.length === 35 && law.rejected === 34,
  // The split witness is a certificate trial too. A false positive
  // refutes the original forecast even if all fixed-sort trials agree.
  controls: actual.controls && !actual.split.observed.mismatch,
  parity: report.checked.files === 469 && report.published.files === 57,
  clients: execution.examples === 6 && execution.mismatches === 0 && api.equal,
  boot:
    compiler.targets === 52 &&
    compiler.proofs === 328 &&
    new Set(compiler.compiler).size === 1,
  local: delta.sites < 0,
  improve: after.sites < 24_782 && after.nodes < 559_163,
  quarter: 4 * after.conservative <= 3 * prior.reference.sites,
};
console.log(
  JSON.stringify({
    metrics,
    table,
    law,
    cost,
    extra,
    slots: pack.slots,
    build,
    challenge,
  })
);
