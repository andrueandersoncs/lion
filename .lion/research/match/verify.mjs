import invariant from "node:assert/strict";
import { system } from "../implicit/system.mjs";
import { audit } from "./audit.mjs";
import { link } from "./link.mjs";
import { move } from "./move.mjs";
import { analyze } from "./score.mjs";
import { trials } from "./trials.mjs";

function check(first) {
  const data = analyze(first);
  const { summary } = data;
  const { original, cost, counts, results } = summary;
  const builds = system(data);
  invariant.equal(builds.authored.files, 500);
  invariant.equal(builds.complete.files, 497);
  invariant.equal(builds.report.checked.files, 469);
  invariant.equal(builds.report.input.files, 413);
  invariant.equal(builds.report.published.files, 57);
  invariant.equal(builds.execution.mismatches, 0);
  invariant.equal(counts.before, 29_310);
  invariant.equal(
    counts.after + results.inferred + results.derived,
    counts.allUses
  );
  invariant.equal(counts.allUses, counts.before + counts.charge);
  invariant.equal(original.specs.controls, 1978);
  invariant.equal(original.raw.nodes, 580_803);
  invariant.equal(cost.nodes, original.raw.nodes + summary.compiler.raw.nodes);
  return {
    summary,
    builds,
    observations: {
      extra: original.specs.controls >= 1900,
      parity: builds.report.checked.files === builds.report.all.files,
      policies: results.derived > 3000,
      quarter: 4 * counts.after <= 3 * counts.before,
      charged: 4 * counts.allUses <= 3 * counts.before,
      nodes: cost.nodes < original.raw.nodes,
    },
  };
}
const initial = check(true);
const revised = check(false);
invariant.deepEqual(initial.builds.report, revised.builds.report);
invariant.deepEqual(initial.builds.complete, revised.builds.complete);
const probes = link(analyze().programs);
const tests = trials();
invariant.equal(probes.terms, 8665);
invariant.equal(probes.sites, 14_289);
invariant.equal(probes.relations, initial.summary.results.relations);
invariant.equal(probes.groups, initial.summary.results.groups);
invariant.equal(probes.comparisons, probes.terms * probes.vectors * 2);
invariant.equal(tests.cases, 15);
const proof = audit();
const metrics = {
  ...initial.observations,
  order: probes.comparisons === 225_290 && proof.proof.length === 14,
};
console.log(
  JSON.stringify({
    initial,
    revised,
    metrics,
    proof,
    tests,
    probes,
    move: move(),
  })
);
