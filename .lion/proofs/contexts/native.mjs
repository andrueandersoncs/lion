// No implementation edits. Directly evaluate expressions against the source.
import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { Effect } from "effect";
import { WaitingError } from "../../../packages/core/src/errors/evaluation.ts";
import { isWriting } from "../../../packages/core/src/evaluation/asking.ts";
import { safeStdlib } from "../../../packages/core/src/index.ts";
import {
  A,
  at,
  B,
  bit,
  branch,
  cond,
  monitor,
  move,
  pick,
  proof,
  quote,
  show,
  start,
  taut,
  words,
  worlds,
  wrap,
} from "./forms.mjs";

const samples = [];
const result = {
  nativeMismatches: 0,
  availabilityErrors: 0,
  readErrors: 0,
  scopeLeaks: 0,
};
function compare(metric, actual, expected, where) {
  if (actual !== expected) {
    if (!samples.some((s) => s.metric === metric)) {
      samples.push({ metric, where, expected, actual });
    }
    result[metric]++;
  }
}
const masks = Array.from({ length: 16 }, (_, i) => i);
function term(mask, swap) {
  const [p, q, u, v] = swap ? [B, A, 2, 1] : [A, B, 1, 2];
  return {
    mask,
    ready: false,
    exp: cond(
      p,
      cond(q, bit(mask, 3), bit(mask, u)),
      cond(q, bit(mask, v), bit(mask, 0))
    ),
  };
}
const reps = [
  { mask: 0, ready: true, exp: false },
  { mask: 15, ready: true, exp: true },
  ...masks.map((m) => term(m, false)),
];
const terms = [...reps, ...masks.map((m) => term(m, true))];
equal(new Set(terms.map((t) => JSON.stringify(t.exp))).size, 34);
const fresh = terms.map(({ exp }) => at.map((run) => run(exp)));
const observations = terms.map(({ exp, mask, ready }, i) => {
  const trace = words.map((word) => at[0](wrap(word, exp)));
  for (const [n, word] of words.entries()) {
    for (const w of worlds) {
      const goal = word.reduce(move, w);
      const actual = w === 0 ? trace[n] : at[w](wrap(word, exp));
      compare("nativeMismatches", actual, bit(mask, goal), { i, w, word });
      compare("readErrors", actual, fresh[i][goal], { i, w, word, goal });
    }
  }
  const waits = at[0](wrap([0], monitor(exp)));
  compare("availabilityErrors", waits, !ready, { i });
  return { trace, waits };
});
const keys = observations.map((r) => JSON.stringify(r.trace));
const groups = observations.map((r, i) => keys[i] + String(r.waits));
const histogram = { 0: 0, 1: 0, 2: 0, equal: 0 };
let pairs = 0,
  phaseSeparations = 0;
for (const [i, a] of observations.entries()) {
  for (const [j, b] of observations.slice(0, i).entries()) {
    const first = a.trace.findIndex((v, k) => v !== b.trace[k]);
    const differing = worlds.filter(
      (w) => bit(terms[i].mask, w) !== bit(terms[j].mask, w)
    );
    const depth = first === -1 ? "equal" : words[first].length;
    const minimal = differing.length
      ? Math.min(...differing.map((w) => [0, 1, 1, 2][w]))
      : "equal";
    compare("readErrors", depth, minimal, { i, j });
    histogram[depth]++;
    if (first === -1 && a.waits !== b.waits) {
      phaseSeparations++;
    }
    pairs++;
  }
}
Object.assign(result, {
  terms: terms.length,
  booleanClasses: new Set(keys).size,
  observedClasses: new Set(groups).size,
  pairs,
  equalBooleanPairs: histogram.equal,
  phaseSeparations,
  twoEditPairs: histogram[2],
});

let condTriples = 0,
  underChecks = 0;
function checkForm(exp, mask, ready) {
  for (const w of worlds) {
    compare("nativeMismatches", at[w](exp), bit(mask, w), { exp, w });
  }
  for (const probe of [monitor, branch]) {
    compare("availabilityErrors", at[0](wrap([0], probe(exp))), !ready, {
      exp,
      probe: probe.name,
    });
  }
}
for (const g of reps) {
  for (const a of worlds) {
    const table = worlds.reduce(
      (n, w) => n + (bit(g.mask, move(w, a)) ? 2 ** w : 0),
      0
    );
    checkForm(wrap([a], g.exp), table, false);
    underChecks++;
  }
  for (const t of reps) {
    for (const e of reps) {
      checkForm(
        cond(g.exp, t.exp, e.exp),
        (g.mask & t.mask) | (~g.mask & e.mask),
        g.ready && (g.mask ? t.ready : e.ready)
      );
      condTriples++;
    }
  }
}
result.condTriples = condTriples;
const timing = [];
for (const from of worlds) {
  for (const a of worlds) {
    const to = move(from, a);
    const actual = at[from];
    const seen = [true, taut].map((x) => {
      equal(actual(wrap([a], pick(x))), proof);
      equal(actual(wrap([a], x)), true);
      const probe = actual(wrap([a], monitor(x)));
      const arm = actual(wrap([a], branch(x)));
      equal(probe, arm);
      compare("availabilityErrors", probe, bit(x === true ? from : to, 0), {
        from,
        a,
        x,
      });
      return probe;
    });
    timing.push({ from, a, to, seen });
  }
}
result.proofTimingVisible = timing.some(({ seen: [x, y] }) => x !== y);
// Isolate when the verifier is called without changing what it checks.
function intervene(wait, x) {
  const writes = [];
  const environment = {
    ...safeStdlib,
    "proof/valid?": (...args) =>
      Effect.flatMap(isWriting, (writing) => {
        writes.push(writing);
        return wait && writing
          ? Effect.fail(new WaitingError({ value: null }))
          : safeStdlib["proof/valid?"](...args);
      }),
  };
  const actual = start(1, environment)(wrap([2], monitor(x)));
  return { actual, writes };
}
const intervention = [false, true].map((wait) =>
  [true, taut].map((x) => intervene(wait, x))
);
const gAsBool = cond(A, true, false);
const given = (x) => [
  "object/get",
  ["object/get", ["proof/prove", x], "proof", {}],
  "given",
  false,
];
const rawReadout = [A, gAsBool].map((x) => typeof at[1](x, true));
const evidence = [A, gAsBool].map((x) => ({
  truth: at.map((run) => run(x)),
  given: at[1](given(x)),
  proved: at[1](["object/get", ["proof/prove", x], "proved"]),
}));
equal(evidence[0].truth, evidence[1].truth);
ok(evidence.every((e) => e.proved));
result.evidenceVisible = evidence[0].given !== evidence[1].given;
result.syntaxVisible = !at[0](["=", quote(reps[2].exp), quote(terms[18].exp)]);
for (const w of worlds) {
  for (const [i, g] of [A, B].entries()) {
    compare("scopeLeaks", at[w](g), bit(w, i), { w, g });
  }
}
show(result);
show({
  histogram,
  underChecks,
  words: words.length,
  worlds: worlds.length,
  samples,
});
show({ timing, intervention, evidence, rawReadout });
