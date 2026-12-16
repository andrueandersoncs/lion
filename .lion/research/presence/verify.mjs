import invariant from "node:assert/strict";
import { account } from "./cost.mjs";
import { law } from "./law.mjs";
import { migrate } from "./migrate.mjs";
import { recover } from "./phase.mjs";
import { probe } from "./probe.mjs";
import { restore } from "./restore.mjs";
import { run } from "./single.mjs";
import { system } from "./system.mjs";

export function verify() {
  const one = migrate();
  const single = { ...run(one), cost: account(one) };
  invariant.equal(single.omitted, single.cost.corrections);
  invariant.equal(single.stats.test.hits, single.cost.inferred.comparisons);
  invariant.equal(single.stats.optional.hits, single.cost.inferred.optional);
  invariant.deepEqual(probe(one), {
    files: 172,
    optional: 586,
    comparisons: 2569,
    shapes: 33,
    executions: 6648,
    mutations: 119,
  });
  const staged = restore();
  const cost = account(staged, true);
  const delivered = system(staged);
  const { revision, ...packageProof } = single.packageProof;
  invariant.equal(revision, "377bac0c42ec2cbccbf5e6eecebe6adaeceb6390");
  invariant.deepEqual(delivered.report, packageProof);
  invariant.equal(delivered.execution.mismatches, 0);
  invariant.equal(delivered.execution.examples, 6);
  invariant.equal(delivered.execution.presets, 14);
  invariant.equal(staged.passes.at(-1).retained, 0);
  invariant.equal(staged.passes.at(-1).inferred, cost.inferred.comparisons);
  invariant.equal(staged.omissions[0] + staged.omissions[1], cost.corrections);
  invariant.deepEqual(staged.output, one.output);
  const probeOutput = probe(staged);
  for (const invalid of [-1, 0.5, "1", null]) {
    invariant.throws(
      () => recover("unused", { file: [[invalid, ""]] }),
      /Invalid site/
    );
  }
  const phase = {
    ...delivered,
    cost,
    passes: staged.passes,
    omissions: staged.omissions,
    intermediate: true,
    malformed: 4,
  };
  return { law: law(), probe: probeOutput, single, phase };
}
if (import.meta.main) {
  console.log(JSON.stringify(verify()));
}
