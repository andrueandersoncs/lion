import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import {
  check,
  emit,
  facts,
  inputs,
  names,
  observe,
  plans,
  session,
  states,
} from "./model.mjs";

const modes = ["truth", "matches", "positive", "full"];
const key = JSON.stringify;
const result = {
  programs: Object.keys(plans).length,
  worlds: 0,
  comparisonPairs: 0,
  snapshotErrors: 0,
  freshProofErrors: 0,
  oppositeAccepted: 0,
  replayDisagreements: 0,
  updateErrors: 0,
  restoreErrors: 0,
};
const table = {},
  records = {},
  examples = {},
  encoded = {};
let updates = 0,
  replays = 0,
  accepts = 0;
const count = (a) => new Set(a).size;
const profile = (ids) => states.map((w) => key(states.map((d) => ids[w & ~d])));
const sample = (test, plan, left, right, detail = {}) => {
  if (!examples[test]) {
    examples[test] = { plan, left, right, ...detail };
  }
};
for (const plan of Object.keys(plans)) {
  const sessions = states.map((w) => session(plan, w));
  const rows = sessions.map(observe);
  records[plan] = rows;
  const certs = new Map(rows.map((o) => [key(o.certificate), o]));
  for (const [w, o] of rows.entries()) {
    result.worlds++;
    const expected = names
      .filter((_, i) => {
        const bits = w >> (i * 3);
        return Boolean(bits & 4 && bits & (plan === "independent" ? 3 : 1));
      })
      .map((y) => ({ x: "u", y }));
    const truth = expected.length !== 0;
    if (
      !(
        same(expected, o.matches) &&
        same(o.rows, truth ? [{ x: "u" }] : []) &&
        same(o.values, truth ? ["u"] : []) &&
        o.truth === truth
      )
    ) {
      result.snapshotErrors++;
    }
    const run = sessions[w];
    if (
      !(
        o.certificate.proved &&
        same(o.certificate.proof, o.full) &&
        run(check(o.certificate, o.truth))
      )
    ) {
      result.freshProofErrors++;
    }
    // Identical certificates give identical calls. Group the sources only.
    for (const prior of certs.values()) {
      const valid = run(check(prior.certificate, prior.truth));
      replays++;
      if (valid) {
        accepts++;
      }
      if (valid !== same(o.full, prior.full)) {
        result.replayDisagreements++;
        sample("replay", plan, rows.indexOf(prior), w, { valid });
      }
      if (run(check(prior.certificate, !prior.truth))) {
        result.oppositeAccepted++;
      }
    }
    for (const fact of inputs(w)) {
      const v = w ^ (1 << facts.indexOf(fact));
      run(["retract", fact]);
      updates++;
      if (!same(observe(run), rows[v])) {
        result.updateErrors++;
        sample("update", plan, w, v);
      }
      run(["fact", fact]);
      if (!same(observe(run), o)) {
        result.restoreErrors++;
      }
    }
  }
  const ids = {},
    stats = {},
    all = {};
  for (const mode of modes) {
    const dictionary = new Map();
    ids[mode] = rows.map((r) => {
      const k = key(r[mode]);
      if (!dictionary.has(k)) {
        dictionary.set(k, dictionary.size);
      }
      return dictionary.get(k);
    });
    all[mode] = profile(ids[mode]);
    stats[mode] = { now: dictionary.size, after: count(all[mode]) };
  }
  encoded[plan] = ids;
  const splits = {
    nowMatches: 0,
    nowPositive: 0,
    matchesPositive: 0,
    positiveFull: 0,
    sameFullThenSplit: 0,
  };
  for (const a of states) {
    for (const b of states) {
      if (a >= b) {
        continue;
      }
      result.comparisonPairs++;
      const now = (mode) => ids[mode][a] === ids[mode][b];
      const future = (mode) => all[mode][a] === all[mode][b];
      if (now("matches") && !now("positive")) {
        splits.nowMatches++;
      }
      if (now("positive") && !now("matches")) {
        splits.nowPositive++;
      }
      if (future("matches") && !future("positive")) {
        splits.matchesPositive++;
        sample("equalMatches", plan, a, b);
      }
      if (future("positive") && !future("full")) {
        splits.positiveFull++;
        sample("equalPositive", plan, a, b);
      }
      if (now("full") && !future("full")) {
        splits.sameFullThenSplit++;
        const d = states.find((k) => ids.full[a & ~k] !== ids.full[b & ~k]);
        sample("sameFull", plan, a, b, { remove: inputs(d) });
      }
    }
  }
  table[plan] = { stats, splits, distinctCertificates: certs.size };
}
for (const plan of ["badge", "plain", "independent"]) {
  for (const mode of modes) {
    if (mode === "matches" && plan !== "badge") {
      continue;
    }
    result[plan + mode[0].toUpperCase() + mode.slice(1)] =
      table[plan].stats[mode].after;
  }
}
result.duplicateMatchesSingle = states.every((w) =>
  same(records.single[w].matches, records.duplicate[w].matches)
);
result.duplicateAffectsAbsence = states.some(
  (w) =>
    !(
      records.single[w].truth ||
      same(records.single[w].full, records.duplicate[w].full)
    )
);
result.equalMatchesDifferentPositive = Boolean(examples.equalMatches);
result.equalPositiveDifferentFailure = Boolean(examples.equalPositive);
result.positiveIncomparableWithMatchesToday = Object.values(table).some(
  (t) => t.splits.nowMatches && t.splits.nowPositive
);
equal(updates, 5 * 6 * 32);
ok(Object.keys(table).every((p) => Object.keys(encoded[p]).length === 4));
emit(result);
emit({ table, updates, replays, accepts, examples });
emit(encoded);
for (const [plan, world] of [
  ["badge", 0],
  ["badge", 1],
  ["badge", 5],
  ["badge", 7],
  ["badge", 45],
  ["badge", 61],
  ["duplicate", 0],
  ["single", 0],
]) {
  const { full, matches } = records[plan][world];
  emit({ plan, world, inputs: inputs(world), matches, full });
}
