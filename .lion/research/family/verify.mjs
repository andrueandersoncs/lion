import invariant from "node:assert/strict";
import { proof } from "./audit.mjs";
import { checkCases } from "./cases.mjs";
import { compare } from "./compare.mjs";
import { cost } from "./cost.mjs";
import { limit } from "./limit.mjs";
import { previous } from "./previous.mjs";
import { publicLimit } from "./public.mjs";

function summarized({ results, digest }, count, checked, models) {
  const rows = Object.values(results);
  invariant.equal(rows.length, count);
  const sum = (f) => rows.reduce((n, row) => n + Number(f(row)), 0);
  const summary = {
    digest,
    cases: rows.length,
    matched: sum((x) => x.equal),
    certified: sum(
      (x) => x.baseline && x.other && x.live && x.self && !x.bad && !x.stale
    ),
    assignments: sum((x) => x.checked ?? 0),
    misses: sum((x) => x.mismatch?.length ?? 0),
    symbolic: sum((x) => x.models[0] && x.models[1]),
    ordered: sum((x) => !!x.ordered),
    old: sum((x) => x.old),
    next: sum((x) => x.next),
    different: sum((x) => x.old !== x.next),
  };
  invariant.deepEqual(
    rows.map((x) => x.models[0]),
    rows.map((x) => x.models[1])
  );
  invariant.equal(summary.assignments, checked);
  invariant.equal(summary.symbolic, models);
  return summary;
}
const prior = await previous(),
  fixtures = checkCases();
const seed = summarized(await compare("seed"), 96, 2304, 96);
const tests = await compare("controls"),
  large = await compare("scale");
const controls = summarized(tests, 9, 128, 8);
const scale = summarized(large, 6, 0, 6);
const sizes = cost(),
  meter = await limit(),
  law = proof();
const same = (x) => x.matched === x.cases && x.certified === x.cases;
const data = [seed, controls, scale];
invariant.equal(fixtures.graph.orders, 40_320);
invariant.equal(fixtures.graph.n, 28);
invariant.equal(fixtures.graph.best, 60);
invariant.equal(large.results.imports.result.cost, fixtures.graph.best);
invariant.deepEqual(large.results.imports.result.path, fixtures.graph.actions);
invariant.deepEqual(Object.keys(large.results), [
  ...Object.keys(fixtures.prices),
  "imports",
]);
invariant.deepEqual(Object.keys(tests.results), Object.keys(fixtures.tests));
invariant.equal(large.results.required.result.path.length, 256);
invariant.equal(large.results.weighted.result.path.length, 53);
invariant.deepEqual(
  meter.full.map((x) => x.n),
  [1345, 2369]
);
invariant.equal(meter.boundary[1].runs[1].actual, 1583);
invariant.deepEqual(fixtures.totals, {
  changed: 63,
  impossible: 14,
  already: 19,
  edits: 114,
});
const api = await publicLimit();
invariant.deepEqual(
  Object.values(api.calls).map((x) => x.steps),
  [
    [1346, 2370],
    [814, 1326],
    [1053, 1565],
  ]
);
invariant.equal(api.calls.make.boundary[1].results[1].actual, 1584);
invariant.ok(Object.values(api.calls).every((x) => x.separated));
const metrics = {
  previous:
    prior.info.queries === 6144 &&
    prior.info.tests === 15_360 &&
    prior.info.differences.length === 0 &&
    prior.binary.tested === 131_072 &&
    prior.grant.families === 421,
  assignments: seed.misses === 0 && controls.misses === 0,
  proposals: same(seed) && seed.ordered === seed.cases,
  scale:
    same(scale) &&
    Object.entries(fixtures.prices).every(
      ([k, v]) =>
        large.results[k].result.cost === v && large.results[k].result.cuts
    ),
  ordered:
    same(controls) &&
    tests.results.prefix.result.status === "impossible" &&
    tests.results.budget.result.status === "incomplete" &&
    tests.results.duplicates.result.cost === 2 &&
    !tests.results.opposite.models[1],
  meter: data.some((x) => x.different > 0) && meter.separated && api.separated,
  larger: sizes.after.nodes > sizes.before.nodes,
  projection: law.proof.length === 30 && law.rejected === 20,
};
console.log(
  JSON.stringify({
    metrics,
    prior,
    fixtures,
    seed,
    controls,
    scale,
    sizes,
    meter,
    api,
    law,
    small: tests.results,
    large: large.results,
  })
);
