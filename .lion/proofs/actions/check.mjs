import { deepStrictEqual as equal, ok, throws } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { bisim, prepareBisim } from "./bisim.mjs";
import {
  pairs,
  path,
  predecessor,
  quotient,
  refine,
  separate,
  signature,
  visible,
} from "./compare.mjs";
import { machines, native } from "./machines.mjs";

const all = machines();
const reports = [];
const examples = {};
const pick = (key, item) => {
  examples[key] ??= item;
};
const errors = { native: 0, classes: 0, distance: 0, witness: 0, quotient: 0 };
const declined = (s) => s.edges.filter((e) => e.out === "refused").length;

function triple(rows, n) {
  for (let a = 0; a < n; a++) {
    for (let b = 0; b < n; b++) {
      if (rows[a][b]) {
        for (let c = 0; c < n; c++) {
          if (rows[b][c] && !rows[a][c]) {
            return [a, b, c];
          }
        }
      }
    }
  }
  return null;
}
function sample(m) {
  const { name, actions, states } = m;
  const { reps, layers, sizes } = refine(m);
  const lion = bisim(m);
  if (!same(lion, reps)) {
    errors.classes++;
  }
  const { reduced, map } = quotient(m, reps);
  const traces = new Map();
  function run(i, word) {
    const key = JSON.stringify([i, word]);
    if (!traces.has(key)) {
      const actual = native(name, states[i].id, word);
      if (!same(actual, path(m, i, word))) {
        errors.native++;
      }
      const result = visible(actual);
      if (!same(result, visible(path(reduced, map[i], word)))) {
        errors.quotient++;
      }
      traces.set(key, result);
    }
    return traces.get(key);
  }
  // Every single transition is replayed even if no witness uses it.
  for (const [i, s] of states.entries()) {
    run(i, []);
    for (const label of actions) {
      run(i, [label]);
    }
    if (s.edges.some((e) => e.out === "refused" && e.to !== i)) {
      throw new Error("unexpected refusal effect");
    }
  }
  const relation = states.map((_, i) => states.map((_, j) => i === j));
  const summary = {
    name,
    states: states.length,
    actions: actions.length,
    edges: states.length * actions.length,
    refusals: states.reduce((s, row) => s + declined(row), 0),
    current: sizes[0],
    withReplies: new Set(states.map((s) => JSON.stringify(signature(s)))).size,
    sizes,
    classes: sizes.at(-1),
    pairs: 0,
    indistinguishable: 0,
    commonMisses: 0,
    silentMisses: 0,
    silentExtra: 0,
    sameRepliesButDifferent: 0,
    depths: {},
  };
  // Compact index of a shortest word per pair in row-major upper-triangle order.
  // A null entry is an equivalent pair. The empty word distinguishes current views.
  const dictionary = new Map(),
    witnesses = [];
  for (const [x, y] of pairs(m)) {
    summary.pairs++;
    const word = separate(m, x, y);
    const other = predecessor(m, layers, x, y);
    if (word?.length !== other?.length) {
      errors.distance++;
    }
    if ((word === null) !== (lion[x] === lion[y])) {
      errors.classes++;
    }
    const common = separate(m, x, y, "common");
    const hidden = separate(m, x, y, "silent");
    relation[x][y] = relation[y][x] = common === null;
    if (word === null) {
      summary.indistinguishable++;
      if (hidden !== null) {
        summary.silentExtra++;
      }
      witnesses.push(null);
      continue;
    }
    if (!dictionary.has(JSON.stringify(word))) {
      dictionary.set(JSON.stringify(word), dictionary.size);
    }
    witnesses.push(dictionary.get(JSON.stringify(word)));
    summary.depths[word.length] = (summary.depths[word.length] ?? 0) + 1;
    const example = {
      name,
      start: [states[x].id, states[y].id],
      word,
      left: run(x, word),
      right: run(y, word),
    };
    for (const w of [word, other]) {
      if (w === null) {
        errors.witness++;
        continue;
      }
      const a = run(x, w),
        b = run(y, w);
      if (!same(a.slice(0, -1), b.slice(0, -1)) || same(a.at(-1), b.at(-1))) {
        errors.witness++;
      }
    }
    if (common === null) {
      summary.commonMisses++;
      pick("common", example);
    }
    if (hidden === null) {
      summary.silentMisses++;
      pick("hidden", example);
    }
    if (same(signature(states[x]), signature(states[y]))) {
      summary.sameRepliesButDifferent++;
      pick("later", example);
      if (name === "authority-handoff") {
        pick("handoff", example);
      }
    }
  }
  const violation = triple(relation, states.length);
  if (violation) {
    const [x, , y] = violation;
    pick("transitivity", {
      name,
      states: violation.map((i) => states[i].id),
      word: separate(m, x, y, "common"),
    });
  }
  summary.nonTransitive = !!violation;
  summary.nativeTraces = traces.size;
  return {
    summary,
    actions,
    ids: states.map((s) => s.id),
    reps,
    words: [...dictionary.keys()].map(JSON.parse),
    witnesses,
  };
}
for (const m of all) {
  reports.push(sample(m));
}
const totals = (key) => reports.reduce((n, r) => n + r.summary[key], 0);
const get = (name) => reports.find((r) => r.summary.name === name);
const original = get("all"),
  revoked = get("revoke"),
  report = get("report"),
  guarded = get("guard");
const equivalent = (r, x, y) =>
  r.reps[r.ids.indexOf(x)] === r.reps[r.ids.indexOf(y)];
const splits = (a, b) =>
  a.reps.some((r, i) =>
    a.reps.some((s, j) => r === s && b.reps[i] !== b.reps[j])
  );
const protocol = {
  machines: all.length,
  nativeErrors: errors.native,
  classErrors: errors.classes,
  distanceErrors: errors.distance,
  witnessErrors: errors.witness,
  quotientErrors: errors.quotient,
  currentAndEnabledInsufficient: totals("sameRepliesButDifferent") > 0,
  deeperThanOne: reports.some((r) => r.summary.sizes.length > 2),
  equivalentDifferentStates: totals("indistinguishable") > 0,
  restrictedSometimesSmaller:
    revoked.summary.classes < original.summary.classes,
  restrictedSometimesLarger: guarded.summary.classes > original.summary.classes,
};
const permissions = {
  originalViews: original.summary.current,
  allClasses: original.summary.classes,
  revokeClasses: revoked.summary.classes,
  reportClasses: report.summary.classes,
  guardClasses: guarded.summary.classes,
  revokeProperSubset:
    revoked.actions.length < original.actions.length &&
    revoked.actions.every((a) => original.actions.includes(a)),
  reportSplitsClass: splits(revoked, report),
  guardSplitsOldEquivalents: splits(original, guarded),
  deniedAttemptsOccur: guarded.summary.refusals > 0,
  revokePreservesPriorWitness:
    equivalent(revoked, "001010", "010010") &&
    !equivalent(original, "001010", "010010"),
};
const d = get("deployment").summary,
  h = get("authority-handoff");
const workflows = {
  deploymentStates: d.states,
  deploymentClasses: d.classes,
  expandedClasses: get("deployment-control").summary.classes,
  deploymentHasRefusal: d.refusals > 0,
  allPhases: get("authority-all").summary.classes,
  limitedPhases: get("authority-limited").summary.classes,
  handoffClasses: h.summary.classes,
  handoffHasMergedRoles: equivalent(h, "worker:4", "authority:4"),
  handoffHasSeparatedRoles: !equivalent(h, "worker:0", "authority:0"),
  preservationLeak: all
    .filter((m) => m.name.startsWith("deployment"))
    .some((m) =>
      m.states.some((s, i) =>
        s.edges.some((e) => e.out === "refused" && e.to !== i)
      )
    ),
};
const control = {
  name: "control",
  actions: ["step"],
  states: [3, 1, 2, 3].map((to, i) => ({
    id: String(i),
    view: i === 3,
    edges: [{ to, out: i === 1 ? "refused" : "ok" }],
  })),
};
const common = (a, b) => separate(control, a, b, "common");
const rejects = (edit) => {
  const m = structuredClone(control);
  edit(m);
  throws(() => prepareBisim(m));
  return true;
};
const substituted = structuredClone(all.find((m) => m.name === "deployment"));
const idx = substituted.states.findIndex((s) =>
  s.edges.some((e) => e.out === "refused")
);
const start = substituted.states[idx];
const slot = start.edges.findIndex((e) => e.out === "refused");
start.edges[slot].out = "ok";
const word = [substituted.actions[slot]];
prepareBisim(substituted);
const weak = {
  commonMisses: totals("commonMisses") > 0,
  nonTransitiveInFixtures: reports.some((r) => r.summary.nonTransitive),
  nonTransitiveControl:
    common(0, 1) === null && common(1, 2) === null && common(0, 2) !== null,
  hiddenResponseMisses: totals("silentMisses") > 0,
  hiddenCanIntroduceDistinctions: totals("silentExtra") > 0,
  omittedRejected: rejects((m) => m.states[0].edges.pop()),
  badTargetRejected: rejects((m) => {
    m.states[0].edges[0].to = 4;
  }),
  duplicateRejected: rejects((m) => {
    m.states[1].id = "0";
  }),
  substitutionDetected: !same(
    native(substituted.name, start.id, word),
    path(substituted, idx, word)
  ),
};
equal(new Set(reports.map((r) => r.summary.name)).size, reports.length);
ok(reports.every((r) => r.summary.pairs === r.witnesses.length));
const total = Object.fromEntries(
  [
    "states",
    "edges",
    "pairs",
    "nativeTraces",
    "indistinguishable",
    "commonMisses",
    "silentMisses",
    "sameRepliesButDifferent",
  ].map((k) => [k, totals(k)])
);
for (const row of [
  { protocol, permissions, workflows, weak },
  total,
  examples,
  ...reports.map((r) => r.summary),
  ...reports.map(({ summary, ...r }) => ({ name: summary.name, ...r })),
]) {
  console.log(JSON.stringify(row));
}
