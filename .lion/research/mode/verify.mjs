import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { candidate, certify, cost } from "./candidate.mjs";
import { oracle } from "./oracle.mjs";

export function verify() {
  const file = ".lion/proofs/mode/Invariant.lean";
  const proof = execFileSync("lean", [file], { encoding: "utf8" })
    .trim()
    .split("\n");
  for (const line of proof) {
    invariant.match(
      line,
      / (does not depend on any axioms|depends on axioms: \[(propext|Classical\.choice|Quot\.sound)(, (propext|Classical\.choice|Quot\.sound))*\])$/
    );
  }
  for (const name of ["earliest", "agreement", "wrapper", "onDomain"]) {
    invariant.ok(
      proof.some((line) => line.startsWith(`'Lion.Invariant.${name}' `))
    );
  }
  const source = readFileSync(file, "utf8");
  const change = source.replace(
    "o.premise && !o.conclusion",
    "o.conclusion && !o.premise"
  );
  invariant.notEqual(change, source);
  const bad = spawnSync("lean", ["--stdin"], {
    input: change,
    encoding: "utf8",
  });
  invariant.equal(bad.status, 1);
  invariant.match(bad.stdout, /error:/);
  const result = candidate();
  const checks = oracle(result.text, result.mutant);
  invariant.ok(
    checks.counts.domain > 0 &&
      checks.counts.proofs > 0 &&
      checks.projectionMutationDetected
  );
  return {
    proof,
    reversedRejected: true,
    checks,
    cost: cost(result),
    packageProof: certify(result),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(verify()));
}
