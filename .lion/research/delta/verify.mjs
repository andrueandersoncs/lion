// Verify the abstract law, ordered executable and production observations
// separately. The public category covers membership and sampled explanations.
import invariant from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { measure, sum } from "../parity/cost.mjs";
import { binding } from "./binding.mjs";
import { pairs } from "./examples.mjs";
import { native } from "./native.mjs";
import { exhaustive, signed } from "./oracle.mjs";
import { order } from "./order.mjs";
import { project } from "./project.mjs";

function certify() {
  const file = ".lion/proofs/delta/Observe.lean";
  const lean = () => execFileSync("lean", [file], { encoding: "utf8" });
  const output = lean();
  const proof = output.trim().split("\n");
  invariant.equal(proof.length, 17);
  for (const line of proof) {
    invariant.match(
      line,
      /^'Lion\.Observe\.[.\w]+' (does not depend on any axioms|depends on axioms: \[(propext|Classical\.choice|Quot\.sound)(, (propext|Classical\.choice|Quot\.sound))*\])$/
    );
  }
  const source = readFileSync(file, "utf8");
  const faults = [
    ["e.1 + 1", "e.1 + 2"],
    [
      "else (run now (next r)).map (start r)",
      "else (run before (next r)).map (start r)",
    ],
    ["then (update before now (next r)).map (shift r)", "then []"],
    ["if j < i then before reads[j]", "if j > i then before reads[j]"],
    ["total w (run old q) - total", "total w (run old q) + total"],
    ["| 0, x => seed x", "| 0, x => True"],
  ];
  for (const [from, to] of faults) {
    invariant.equal(source.split(from).length, 2, from);
    const bad = spawnSync("lean", ["--stdin"], {
      encoding: "utf8",
      input: source.replace(from, to),
    });
    invariant.equal(bad.status, 1, from);
    invariant.match(bad.stdout, /error:/);
  }
  invariant.equal(lean(), output);
  return { proof, mutations: faults.length };
}

function dense(n) {
  const all = Array.from({ length: n * n }, (_, i) => [
    Math.floor(i / n),
    i % n,
  ]);
  const previous = project(all);
  const after = project(all.slice(1), previous);
  invariant.equal(previous.tree.proofs.length, n ** 3);
  invariant.equal(after.tree.lost.length, 2 * n - 1);
  invariant.equal(after.tree.resumed, 0);
  invariant.equal(after.rows.length, n * n);
  return {
    n,
    retained: previous.tree.proofs.length,
    requests: after.tree.requested,
    lost: after.tree.lost.length,
    resumed: after.tree.resumed,
    keys: after.rows.length,
  };
}
function cost() {
  const parts = Object.fromEntries(
    ["trace", "project", "examples"].map((name) => {
      const file = join(import.meta.dirname, `${name}.mjs`);
      return [name, measure(file, readFileSync(file, "utf8"))];
    })
  );
  return {
    parts,
    written: sum(...Object.values(parts)),
    deleted: 0,
    scaling: [2, 4, 8, 16, 32].map(dense),
  };
}
export async function verify() {
  const lean = certify();
  const paths = exhaustive();
  const instrument = binding(signed);
  const api = await native(pairs);
  const ordered = await order();
  invariant.equal(instrument.paths, 2112);
  invariant.equal(instrument.extra, 1856);
  invariant.equal(instrument.changedOwners, 1344);
  invariant.equal(instrument.identityFailures, 326);
  invariant.equal(paths.total.witness, 136_000);
  invariant.deepEqual(ordered.misses, {
    initial: 0,
    preview: 0,
    sequential: 0,
    bulk: 35,
    fresh: 0,
    same: 67,
  });
  invariant.equal(ordered.cases, api.commits);
  invariant.equal(ordered.differences, api.previewOrderDifferences);
  invariant.throws(() => binding(() => []), invariant.AssertionError);
  await invariant.rejects(
    native(() => []),
    invariant.AssertionError
  );
  return { lean, paths, instrument, api, ordered, cost: cost() };
}
if (import.meta.main) {
  console.log(JSON.stringify(await verify()));
}
