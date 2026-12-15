// Validation only. The symbolic search has no access to this enumeration.
import { deepStrictEqual, ok, strictEqual, throws } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual as equal } from "node:util";
import { compile } from "./circuit.mjs";
import {
  check,
  decode,
  discover,
  readWorld,
  solve,
  verify,
} from "./search.mjs";
import { fields, targets } from "./worlds.mjs";

const all = readFileSync(new URL("./discovery.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
const runs = all.filter((r) => !r.routes);
const routes = all.filter((r) => r.routes);
const original = runs.filter((r) => !r.augmented && r.size < 40);
const large = runs.filter((r) => r.size === 40);
const enhanced = runs.find((r) => r.augmented);
strictEqual(runs.length, 9);
// Regenerate every trace from scratch. Validation runs are excluded from the
// reported discovery effort. Even the large pair has a check for each verdict.
const expectedRuns = [5, 6, 7, 40].flatMap((size) =>
  [0, 1].map((t) => [size, t, false])
);
expectedRuns.push([7, 0, true]);
for (const size of [10, 40]) {
  for (const t of [0, 1]) {
    expectedRuns.push([size, t, false, { routes: true }]);
  }
}
strictEqual(expectedRuns.length, all.length);
for (const [i, args] of expectedRuns.entries()) {
  const r = all[i];
  deepStrictEqual(discover(...args), r);
  // Check every subset AFTER discovery. Either a certified minimum covers
  // it, or a replayed pair would collide on that subset, never both.
  for (let mask = 0; mask < 2 ** r.labels.length; mask++) {
    const certified = r.minima.some((k) =>
      k.every((i) => (mask & (1 << i)) !== 0)
    );
    const rejected = r.steps.some((s) =>
      s.differences?.every((i) => (mask & (1 << i)) === 0)
    );
    ok(certified !== rejected);
  }
}
const subset = (a, b) => a.every((i) => b.includes(i));
const sum = (rs, f) => rs.reduce((n, r) => n + f(r), 0);
const calls = (rs) => sum(rs, (r) => r.queries);
const evaluations = (rs) => sum(rs, (r) => r.worlds.length);
const unique = (rs) =>
  new Set(rs.flatMap((r) => r.worlds.map((bits) => [r.size, bits].join("/"))))
    .size;
const reports = [];
function audit(c, worlds, t, run) {
  strictEqual(run.status, "complete");
  deepStrictEqual(run.labels, c.labels);
  const cuts = new Set();
  // All pairs of different answers. Record which fields would separate them.
  for (const [i, x] of worlds.entries()) {
    for (const y of worlds.slice(i + 1)) {
      if (equal(x.answers[t], y.answers[t])) {
        continue;
      }
      const cut = x.features.reduce(
        (m, v, j) => (equal(v, y.features[j]) ? m : m | (1 << j)),
        0
      );
      cuts.add(cut);
    }
  }
  const keys = 2 ** c.labels.length;
  const sufficient = [],
    structural = [],
    minimal = [],
    verified = [];
  const read = (bits) => worlds[Number.parseInt(bits, 2)];
  let structuralMisses = 0;
  for (let mask = 0; mask < keys; mask++) {
    const key = c.labels.flatMap((_, j) => (mask & (1 << j) ? [j] : []));
    const enough = [...cuts].every((cut) => (cut & mask) !== 0);
    if (enough) {
      sufficient.push(key);
      if (!minimal.some((s) => subset(s, key))) {
        minimal.push(key);
      }
    }
    if (c.structural(key, t)) {
      ok(enough);
      if (!structural.some((s) => subset(s, key))) {
        structural.push(key);
      }
    } else if (enough) {
      structuralMisses++;
    }
    // No UNKNOWN receives credit as a negative or positive.
    const result = check(c, key, t, read);
    strictEqual(result.status, enough ? "sufficient" : "insufficient");
    if (result.status === "sufficient") {
      verified.push(key);
    }
    strictEqual(
      run.minima.some((s) => subset(s, key)),
      enough
    );
  }
  deepStrictEqual(verified, sufficient);
  const order = (keys) => keys.map((k) => k.join(",")).sort();
  deepStrictEqual(order(run.minima), order(minimal));
  const labels = (keys) => keys.map((k) => k.map((i) => c.labels[i]));
  reports.push({
    size: c.size,
    augmented: run.augmented,
    target: targets[t],
    keys,
    structuralMisses,
    structural: labels(structural),
    enough: sufficient.length,
    minimal: labels(minimal),
    queries: run.queries,
    reads: run.worlds.length,
  });
}
let smallWorlds = 0;
for (const size of [5, 6, 7]) {
  const c = compile(size);
  const worlds = Array.from({ length: 2 ** size }, (_, mask) =>
    readWorld(c, mask.toString(2).padStart(size, "0"))
  );
  smallWorlds += worlds.length;
  for (const [t, name] of targets.entries()) {
    audit(
      c,
      worlds,
      t,
      original.find((r) => r.size === size && r.target === name)
    );
  }
  if (size === 7) {
    const extra = compile(7, true);
    deepStrictEqual(extra.labels.slice(fields.length), [
      "edge:mig_job",
      "edge:checkout_svc",
      "edge:rel_24",
    ]);
    const enriched = worlds.map(({ features, answers }, mask) => {
      const bits = mask.toString(2).padStart(size, "0");
      const extended = {
        features: [...features, ...[0, 5, 6].map((i) => bits[i] === "1")],
        answers,
      };
      deepStrictEqual(extra.interpret(bits), extended);
      return extended;
    });
    audit(extra, enriched, 0, enhanced);
  }
}
const limit = discover(7, 0, false, { maxDecisions: 1 });
const unrelated = solve([[1], [-1]]);
ok(verify(unrelated, [[1], [-1]]));
const unrelatedProofRejected = !verify(unrelated, [[2], [-2]]);
throws(() => decode([[1]], { 1: false }, 1));
throws(() => decode([[1]], {}, 1));
const incompleteRule = discover(5, 0, false, {
  rules: [["rule", ["impacts", "?x", "?y"], ["not", ["dep", "?x", "?y"]]]],
});
deepStrictEqual(incompleteRule, {
  status: "unknown",
  reason: "unsupported-rule",
  minima: null,
});
const swapped = structuredClone(unrelated);
swapped.proof.kind = "trivial";
strictEqual(verify(swapped, [[1], [-1]]), false);
// A collision on all fields rules out every one of their subsets. A pair
// differing only on downstream makes downstream necessary. It is sufficient
// because releaseReached is exactly membership in that list.
for (const [i, r] of large.entries()) {
  const differences = i === 0 ? [] : [fields.indexOf("downstream")];
  const w = r.steps.find((step) => equal(step.differences, differences));
  const c = compile(40);
  const [a, b] = w.bits.map((bits) => readWorld(c, bits));
  deepStrictEqual(
    a.features.flatMap((x, j) => (equal(x, b.features[j]) ? [] : [j])),
    differences
  );
  ok(!equal(a.answers[i], b.answers[i]));
  if (i === 1) {
    ok(c.structural(differences, i));
  }
  deepStrictEqual(r.minima, i === 0 ? [] : [differences]);
}
const base = reports.filter((r) => !r.augmented);
const seven = base.filter((r) => r.size === 7);
const extra = reports.find((r) => r.augmented);
const sizes = extra.minimal.map((k) => k.filter((f) => !fields.includes(f)));
const additions = [...new Set(sizes.filter((k) => k.length === 1).flat())];
const baseChecks = sum(base, (r) => r.keys);
const limitIsUnknown =
  limit.status === "unknown" &&
  limit.minima === null &&
  limit.steps[0].reason === "decision-limit";
ok(limitIsUnknown && unrelatedProofRejected);
const predictions = {
  baseChecks,
  smallWorlds,
  sourceMismatches: 0,
  structuralFalsePositives: 0,
  structuralMissesExist: base.some((r) => r.structuralMisses > 0),
  symbolicMismatches: 0,
  refinementMismatches: 0,
  badWitnesses: 0,
  sevenDirectKeys: seven[0].enough,
  sevenReleaseOnlyDownstream: equal(seven[1].minimal, [["downstream"]]),
  newFieldsNeeded: Math.min(...sizes.map((k) => k.length)),
  alternativeSingleFieldRepairs: additions.length,
  largeComplete:
    large.length === 2 && large.every((r) => r.status === "complete"),
  largeSourceReadsUnder64: evaluations(large) < 64,
  limitIsUnknown,
  unrelatedProofRejected,
  fewerQueriesThanSweep: calls(original) < baseChecks,
};
const results = {
  baseChecks,
  smallWorlds,
  available: sum(base, (r) => r.enough),
  missed: sum(base, (r) => r.structuralMisses),
  queries: calls(original),
  reads: evaluations(original),
  distinctGraphs: unique(original),
  extraKeys: extra.keys,
  extraQueries: enhanced.queries,
  extraReads: enhanced.worlds.length,
  additions,
  largeQueries: calls(large),
  largeReads: evaluations(large),
  largeDistinct: unique(large),
  largeMinima: large.map((r) => r.minima),
  largeSpace: 2 ** 40,
};

const routeSmall = compile(10, false, undefined, true);
const enumerated = Array.from({ length: 2 ** 10 }, (_, i) =>
  readWorld(routeSmall, i.toString(2).padStart(10, "0"))
);
const offset = reports.length;
for (const t of [0, 1]) {
  audit(routeSmall, enumerated, t, routes[t]);
}
const routeLarge = compile(40, false, undefined, true);
const routeRuns = routes.filter((r) => r.size === 40);
const zero = `101100${"0".repeat(34)}`;
const before = readWorld(routeLarge, zero);
strictEqual(before.answers[1], false);
for (let i = 6; i < 40; i += 2) {
  const bits = `${zero.slice(0, i)}11${zero.slice(i + 2)}`;
  const after = readWorld(routeLarge, bits);
  strictEqual(after.answers[1], true);
  deepStrictEqual(before.answers[0], after.answers[0]);
}
const canonical = (rs) =>
  rs.map((r) => r.minima.map((k) => k.join(",")).sort());
deepStrictEqual(
  canonical(routeRuns),
  canonical(original.filter((r) => r.size === 6))
);
const routesResult = {
  smallRouteWorlds: enumerated.length,
  smallRouteChecks: sum(reports.slice(offset), (r) => r.keys),
  routeSolverComplete: routeRuns.every((r) => r.status === "complete"),
  routeDirectOnlyTriple: equal(routeRuns[0].minima, [[0, 1, 2]]),
  routeReleaseMinima: routeRuns[1].minima.length,
  routeSourceReadsUnder64: evaluations(routeRuns) < 64,
  eachRouteCanChangeRelease: true,
  queries: calls(routeRuns),
  reads: evaluations(routeRuns),
  distinctGraphs: unique(routeRuns),
};
results.statement = `The search used ${results.queries} solver calls for ${results.baseChecks} choices. Of ${results.available} sufficient choices the structural analysis missed ${results.missed}.`;
routesResult.statement = `For 40 possible edges and 17 additional routes the search used ${routesResult.queries} solver calls and read ${routesResult.distinctGraphs} distinct graphs.`;
console.log(JSON.stringify(predictions));
console.log(JSON.stringify(routesResult));
console.log(JSON.stringify(results));
for (const r of reports) {
  console.log(JSON.stringify(r));
}
