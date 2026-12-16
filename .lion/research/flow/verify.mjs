import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { boundaries } from "./batches.mjs";
import { live } from "./live.mjs";
import { build } from "./system.mjs";

const batch = boundaries();
const real = await live(),
  theorems = proof();
const { cost, changes, built } = await build();
invariant.equal(real.comparisons, 10);
invariant.ok(real.timing);
invariant.equal(theorems.proof.length, 12);
invariant.equal(theorems.rejected, 16);
invariant.equal(built.complete.files, 497);
invariant.equal(built.report.published.files, 57);
invariant.equal(built.execution.mismatches, 0);
const metrics = {
  full: built.report.checked.files === 469,
  linked:
    changes.length === 8 && changes.filter((x) => x.count === 2).length === 5,
  partial:
    batch.length === 8 &&
    batch[2].partial.length === 0 &&
    batch[4].partial[0] === 512,
  projection: real.projection,
  nodes: cost.adjusted < cost.before.nodes,
  quarter: 4 * cost.controls <= 3 * cost.original,
};
console.log(
  JSON.stringify({ metrics, batch, real, theorems, cost, changes, built })
);
