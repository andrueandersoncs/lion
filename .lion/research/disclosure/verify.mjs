import invariant from "node:assert/strict";
import { parts } from "../bounds/print.mjs";
import { questions } from "../bounds/questions.mjs";
import { audit } from "./audit.mjs";
import { inventory } from "./inventory.mjs";
import { assess } from "./measure.mjs";
import { matrix, variant } from "./worlds.mjs";

const evidence = await matrix();
const result = assess(evidence);
const { profiles: p, classes, tests, reason, difference, visibility } = result;
const coverage = inventory();
const laws = audit();
invariant.equal(result.inputDigest, coverage.inputs);
invariant.equal(
  result.dataDigest,
  "a50101a823fc5b7c38656d0ff274cab0893e880e221357f0963377d7a598ddce"
);
invariant.equal(
  result.programs,
  "bcb7bbb0ceec373a75b82ff0d4dd901f4798cf1f686455d63ce02483d9338354"
);
invariant.equal(
  coverage.digest,
  "8f1466a2e8111d966730cc85501ec2e332be7e96d1444cf993bcbb5533637166"
);
invariant.deepEqual(coverage.calls, [374, 7]);
invariant.deepEqual(variant(0), parts());
invariant.deepEqual(
  variant(15),
  parts({ ...questions, implies: ["not", ["and", 1, ["not", 0]]] })
);
invariant.deepEqual(classes, {
  repeated: 32,
  example: [65, 321],
  deltas: [256],
});
invariant.deepEqual(
  visibility.map((r) => r.changes),
  [93, 16, 22, 1, 6, 6, 67, 12, 13]
);
invariant.deepEqual(p.original.reference, [0, 8]);
invariant.deepEqual(p.joint.reference, [0]);
invariant.equal(p.joint.classes, 480);
invariant.equal(p.joint.selectedClasses, 80);
invariant.deepEqual(p.joint.plan.tests, [44, 254, 260, 280, 374]);
invariant.deepEqual(p.joint.plan.omitted, [4, 128, 32, 2, 8]);
invariant.deepEqual(p.joint.decl.minimal, [511]);
invariant.deepEqual(p.linked.decl.minimal, [63]);
invariant.deepEqual(p.linked.plan.tests, [44, 254, 260]);
invariant.equal(difference.call.id, "integer");
invariant.deepEqual(difference.first, []);
invariant.deepEqual(difference.second, [{ x: 0 }]);
invariant.equal(reason.first.proved, reason.second.proved);
invariant.notDeepEqual(reason.first.reason, reason.second.reason);
const subsets = Array.from(
  { length: 32 },
  (_, mask) =>
    evidence.data.filter((row) =>
      tests.every(
        ({ i }, j) => !(mask & (1 << j)) || row[i] === evidence.data[0][i]
      )
    ).length
);
invariant.equal(subsets[31], 1);
invariant.ok(subsets.slice(0, -1).every((x) => x > 1));
const metrics = {
  ...result.metrics,
  inventory:
    coverage.identities === 1668 &&
    coverage.areas === 24 &&
    coverage.mismatches === 0 &&
    coverage.grid.skipped === 182 &&
    coverage.grid.refused === 2 &&
    coverage.checkedPaths === 254,
  laws: laws.proof.length === 16 && laws.rejected === 16,
};
invariant.deepEqual(
  Object.keys(metrics).filter((k) => !metrics[k]),
  ["whole"]
);
console.log(JSON.stringify({ metrics, result, subsets, coverage, laws }));
