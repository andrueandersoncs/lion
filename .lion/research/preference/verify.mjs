import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { system } from "./system.mjs";

const evidence = await system(),
  laws = audit();
const { report, observations, alternate, cost, ranges, induction, changes } =
  evidence;
const both = (k) => observations[k] && alternate.observations[k];
invariant.deepEqual(evidence.api.candidate, [1346, 814, 1053]);
invariant.equal(evidence.execution.examples, 6);
invariant.equal(evidence.execution.mismatches, 0);
invariant.equal(evidence.compiler.proofs, 328);
invariant.equal(induction.falseAccepts, 6);
invariant.equal(induction.rejectedMatchingRows, 6);
invariant.equal(induction.wrongRelationRejected, 44);
invariant.equal(induction.rows.length, 22);
invariant.ok(ranges.answers[0].json !== ranges.answers[1].json);
const changed =
  ["least", "greatest"].every(
    (k) =>
      observations[k].direct !== alternate.observations[k].direct &&
      observations[k].weak.length !== alternate.observations[k].weak.length
  ) &&
  ranges.answers.every(
    (x, i) => x.winning[0] !== alternate.windows.answers[i].winning[0]
  );
const metrics = {
  law: laws.proof.length === 24 && laws.rejected === 21,
  scan: both("scan"),
  merge: ranges.merge && alternate.windows.merge,
  guard: both("guard"),
  withdraw: both("withdraw"),
  refusal: both("refusal"),
  proofGap: induction.proofGap,
  projection: induction.projection,
  shared: cost.uses === 8 && changes.length === 2,
  changed: alternate.rejected && changed,
  package:
    report.all.files === 469 &&
    report.checked.files === 469 &&
    report.published.files === 57,
  smaller: cost.after.nodes < cost.baseline.nodes,
  quarter: 4 * cost.strict <= 3 * 29_310,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["merge", "smaller", "quarter"]
);
console.log(JSON.stringify({ metrics, laws, evidence }));
