import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { cases } from "./cases.mjs";
import { compare } from "./compare.mjs";
import { oracle } from "./oracle.mjs";
import { build, prepare } from "./system.mjs";

const { rows, ...observed } = await oracle();
const probes = compare({ rows, ...observed }),
  domain = cases();
const { counts } = observed.routes;
invariant.deepEqual(
  [counts.forms, counts.functions, counts.expressions, counts.namedCallOverlap],
  [31, 210, 11, 95]
);
invariant.equal(observed.routes.checked, 256);
invariant.equal(rows.length, 64);
const different = Object.values(probes.results).reduce(
  (a, b) => a + b.different,
  0
);
invariant.equal(different, 58);
invariant.equal(
  Object.values(probes.results).reduce((a, b) => a + b.ok, 0),
  28
);
invariant.equal(Object.keys(domain.directions).length, 5);
invariant.equal(domain.evidence.validSwitchedEqualityRule, false);
invariant.equal(domain.evidence.validGroundRows, true);
invariant.equal(domain.evidence.validExistentialExamples, false);
const data = prepare();
const { result } = data;
const { checked, api } = await build(data);
const law = proof();
invariant.equal(checked.complete.files, 497);
invariant.equal(checked.report.published.files, 57);
invariant.equal(checked.report.checked.corruptRejected, true);
invariant.equal(checked.execution.mismatches, 0);
invariant.equal(law.proof.length, 26);
invariant.equal(law.rejected, 22);
const metrics = {
  forms: observed.forms.length === 3 && observed.routes.errors.length === 0,
  directions: Object.values(observed.pairs).flat().length === 5,
  ready: Object.values(probes.results).every((x) => x.ok > 0 && x.total > x.ok),
  order: different > 0,
  scope: observed.scope.overstates,
  explanation: observed.explanation.overstates,
  removed: probes.deletions.length === 5,
  project:
    result.uses >= 12 &&
    result.controls.changes.every((x) => x.touched.length >= 3),
  full: checked.report.checked.files === 469,
  steps: api.equal,
  saves:
    result.after.nodes < result.baseline.nodes &&
    result.after.sites < result.baseline.sites,
  quarter: result.after.sites * 4 <= 29_310 * 3,
};
console.log(
  JSON.stringify({
    metrics,
    observed,
    probes,
    domain,
    result,
    checked,
    api,
    law,
  })
);
