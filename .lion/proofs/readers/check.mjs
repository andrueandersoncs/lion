// Run in independent module registries. Compare results with and without
// service instrumentation. The check emits JSON Lines in stable case order.
import { deepStrictEqual as equal, ok, strictEqual } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { isDeepStrictEqual as same } from "node:util";
import { counts } from "./bench.mjs";
import { tap } from "./tap.mjs";
import { options, root, sha, withCopy } from "./variants.mjs";

const service = readdirSync(`${root}/modules`, { recursive: true })
  .filter(
    (p) =>
      p.endsWith(".ts") &&
      readFileSync(`${root}/modules/${p}`, "utf8").includes(
        "LionDatabaseService"
      )
  )
  .sort();
equal(service, ["db.ts", "planning/native.ts", "proof.ts"]);
const run = (temp) =>
  JSON.parse(
    execFileSync("bun", [`${import.meta.dir}/run.mjs`, temp], {
      encoding: "utf8",
    })
  );
const visible = (r) => r.history.map(({ phases, ...c }) => c);
const record = Object.fromEntries(
  options.map((mode) => [
    mode,
    withCopy(mode, (temp, changes) => {
      const plain = run(temp);
      tap(temp);
      const { phase, ...tapped } = run(temp);
      equal(
        { ...plain, history: visible(plain) },
        { ...tapped, history: visible(tapped) },
        mode
      );
      const {
        cases,
        inventory,
        replay,
        history,
        controls,
        classified,
        delayed,
      } = tapped;
      strictEqual(replay.total, 768);
      strictEqual(cases.length, 180);
      const wrong = cases
        .map(({ expected, actual }, i) => (same(expected, actual) ? null : i))
        .filter((i) => i !== null);
      const failures = history.reduce((sum, h) => {
        const targets = [h.states[1], h.states.at(-2), h.states.at(-1)];
        strictEqual(h.listeners.length, 3);
        if (h.forced) {
          ok(h.failure.sameBase);
        }
        return (
          sum +
          h.states.filter((s) => !s.correct).length +
          h.listeners.filter((v, i) => !same(v, targets[i].cold)).length
        );
      }, 0);
      return {
        inventory,
        cases,
        wrong,
        checks: {
          disagreements: wrong.length,
          historyDisagreements: failures,
          controls,
          replay,
          phase,
          classified,
          delayed,
          changes,
        },
        history,
        downstream: tapped.downstream,
      };
    }),
  ])
);
const { current, shared, dispatch, lazy, published, selective } = record;
const report = (x) => console.log(JSON.stringify(x));
const oracle = ({ cases }) =>
  cases.map(({ name, test, expected }) => [name, test, expected]);
for (const item of Object.values(record)) {
  equal(item.inventory, current.inventory);
  equal(oracle(item), oracle(current));
}
const wrong = (m, test) => {
  const rows = record[m].cases.filter((r) => r.test === test);
  strictEqual(rows.length, 1);
  return !same(rows[0].actual, rows[0].expected);
};
const errors = ({ checks: { replay: r } }) => r.accepted + r.rejected;
const sum = (item) =>
  item.wrong.length + errors(item) + item.checks.replay.indirect;
const regressions = (x, y) =>
  y.wrong.filter((i) => !x.wrong.includes(i)).length;
const pull = (m) => wrong(m, "ground pull");
const stale = (m) => wrong(m, "bound proof warm write 1");
const snapshot = (m) => wrong(m, "reload assumed removal");
const count = (f) =>
  [current, record.local, shared].reduce(
    (n, r) => n + r.wrong.filter((i) => f(r.cases[i])).length,
    0
  );
const protocol = {
  readerNames: current.inventory.length,
  baselineProofErrors: errors(current),
  localProofErrors: errors(record.local),
  sharedProofErrors: errors(shared),
  baselinePullError: pull("current"),
  localPullError: pull("local"),
  sharedPullError: pull("shared"),
  baselineRuleStale: stale("current"),
  localRuleStale: stale("local"),
  sharedRuleStale: stale("shared"),
  baselineSnapshotError: snapshot("current"),
  sharedSnapshotError: snapshot("shared"),
  sharedRegressions: regressions(current, shared),
  pureControlErrors: count(
    (r) => r.name === "pure" || r.test.startsWith("control ")
  ),
  leaks: count((r) => r.test.startsWith("leak ")),
};
const scenario = (item, forced = false, consumer = true) =>
  item.history.find((h) => h.forced === forced && h.consumer === consumer);
const behind = ({ states }) =>
  [states[1], states.at(-2), states.at(-1)].every((s) =>
    s.warm.every((rows) => same(rows, [{ v: s.v, n: s.n - 1 }]))
  );
const correct = (h) => h.states.every((s) => s.correct);
const early = (h) => h.phases[0].some((x) => same(x, [20, 1]));
const publication = {
  sharedBehind: behind(scenario(shared)),
  lazyWarmCorrect: correct(scenario(lazy)),
  lazyForcedBehind: behind(scenario(lazy, true)),
  publishedErrors: published.checks.historyDisagreements,
  refusalLeaks: [shared, lazy, published]
    .flatMap((item) => item.history)
    .filter((h) => h.failure && !h.failure.unchanged).length,
  phaseWitness:
    early(scenario(shared)) &&
    scenario(published).phases[0].some((x) => same(x, [20, 2])),
};
const fixed = (t) => wrong("shared", t) && !wrong("dispatch", t);
const routing = {
  embeddedFixed: fixed("verify embedded goal"),
  traceFixed: fixed("trace callback"),
  newDispatchErrors: regressions(shared, dispatch),
  combinedErrors: sum(published),
};
const selection = {
  selectiveErrors: sum(selective),
  selectivePhaseErrors: selective.checks.historyDisagreements,
  selectiveRetainsIndependentRows: selective.checks.controls.retained,
  fullRetainsIndependentRows: published.checks.controls.retained,
  lazyNeedsNoConsumer:
    correct(scenario(lazy, false, false)) && behind(scenario(lazy)),
  forcedEarlyRead:
    early(scenario(lazy, true, false)) && early(scenario(selective, true)),
};
const { candidate, joint, computed, marker } = record;
const misses = (item, field) =>
  item.downstream.graph.filter((row) => row.errors.includes(field)).length;
const allMisses = (item) =>
  item.downstream.graph.reduce((n, row) => n + row.errors.length, 0);
const dependents = {
  selectiveMissesDelta: misses(selective, "delta") > 0,
  selectiveMissesGraph: misses(selective, "nodes") > 0,
  publishedMisses: allMisses(published),
  markerAloneFixesDelta: !misses(marker, "delta"),
  markerAloneFixesGraph: !misses(marker, "nodes"),
  computedAloneFixesGraph: !misses(computed, "nodes"),
  computedAloneFixesDelta: !misses(computed, "delta"),
  jointMisses: allMisses(joint),
  jointRegressions: sum(joint) + joint.checks.historyDisagreements,
  jointRetainsIndependentRows: joint.checks.controls.retained,
};
const forbidden = (item) =>
  item.downstream.decisions.some((d) => d.accepted && !d.expected);
const code = await counts();
const tokens = (mode) => code.totals.find((t) => t.mode === mode).tokens;
const decisions = candidate.downstream.decisions;
const staged = {
  baselineAcceptsForbidden: forbidden(current),
  fullAcceptsForbidden: forbidden(published),
  jointAcceptsForbidden: forbidden(joint),
  candidateWrongDecisions: decisions.filter((d) => d.expected !== d.accepted)
    .length,
  candidateRefusalLeaks:
    decisions.filter((d) => d.leaked).length +
    candidate.history.filter((h) => h.failure && !h.failure.unchanged).length,
  candidateEarlySeesNewLog: candidate.history
    .filter((h) => h.forced)
    .every((h) => same(h.phases[0][0], [20, 2]) && !early(h)),
  candidateReaderErrors: sum(candidate),
  candidatePhaseErrors: candidate.checks.historyDisagreements,
  candidateDependentErrors: allMisses(candidate),
  candidateIncrementalDelta: candidate.downstream.graph.every(
    (d) => d.incremental
  ),
  candidateRetainsIndependentRows: candidate.checks.controls.retained,
  candidateSmallerThanJoint: tokens("candidate") < tokens("joint"),
};
report({
  protocol,
  publication,
  dispatch: routing,
  selective: selection,
  dependents,
  candidate: staged,
});
report({
  service,
  inventory: current.inventory,
  options,
  oracleHash: sha(JSON.stringify(oracle(current))),
});
for (const [mode, { checks }] of Object.entries(record)) {
  report({ mode, ...checks });
}
// Missing entries in disagreements mean exact matches to the reference.
for (const [i, [name, test, expected]] of oracle(current).entries()) {
  const disagreements = Object.fromEntries(
    options
      .filter((m) => record[m].wrong.includes(i))
      .map((m) => [m, record[m].cases[i].actual])
  );
  report({ name, test, expected, disagreements });
}
for (const [mode, item] of Object.entries(record)) {
  for (const history of item.history) {
    report({ mode, ...history });
  }
  report({ mode, ...item.downstream });
}
