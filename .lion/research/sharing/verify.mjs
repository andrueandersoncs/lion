import invariant from "node:assert/strict";
import { audit } from "./audit.mjs";
import { bound } from "./bound.mjs";
import { replay } from "./replay.mjs";
import { build, score } from "./system.mjs";

const proof = audit(),
  ceiling = bound();
const data = score();
const effects = replay(data.library);
const report = build(data);
const { counts } = data.results;
invariant.equal(counts.before, ceiling.total);
invariant.equal(ceiling.covered - ceiling.roots, ceiling.maximum);
invariant.equal(ceiling.outside + ceiling.roots, ceiling.remaining);
invariant.ok(counts.after >= ceiling.remaining);
invariant.equal(effects.definitions, counts.definitions);
invariant.deepEqual(effects.controls, {
  eager: true,
  memo: true,
  capture: true,
});
invariant.equal(effects.reads + effects.hooks, effects.injected);
invariant.equal(report.complete.files, 497);
invariant.equal(report.report.published.files, 57);
invariant.equal(report.execution.mismatches, 0);
const metrics = {
  order:
    effects.injected > 0 &&
    effects.repeated > 0 &&
    effects.skipped > 0 &&
    proof.proof.length === 17,
  full: report.report.checked.files === 469,
  calls:
    counts.uses >= 100 &&
    data.results.applications.every((x) => x.controls >= 2),
  less: counts.after < counts.before,
  quarter: 4 * counts.after <= 3 * counts.before,
  bound: ceiling.maximum >= ceiling.quarter,
};
console.log(
  JSON.stringify({
    metrics,
    proof,
    ceiling,
    report,
    library: data.library,
    rest: data.rest,
    score: data.results,
    effects,
  })
);
