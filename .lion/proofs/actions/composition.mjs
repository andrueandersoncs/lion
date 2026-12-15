import { deepStrictEqual as equal, ok } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { bisim } from "./bisim.mjs";
import { pairs, path, refine, separate, visible } from "./compare.mjs";
import { openPolicy, restrict } from "./controls.mjs";
import { machines, native } from "./machines.mjs";

const all = machines();
const open = openPolicy(all.find((m) => m.name === "all"));
const families = [
  open,
  ...all.filter(
    (m) => m.name.startsWith("authority") || m.name.startsWith("deployment")
  ),
];
// Keep the first label on the left to count each unordered split once.
function* subsets(n) {
  for (let mask = 1; mask < 2 ** n - 1; mask += 2) {
    yield (i) => Boolean(mask & (1 << i));
  }
}
function partition(states) {
  const keys = states.map((s) => JSON.stringify(s));
  const first = new Map();
  return keys.map((k, i) => {
    if (!first.has(k)) {
      first.set(k, i);
    }
    return first.get(k);
  });
}
function intersect(left, right) {
  const a = refine(left).reps,
    b = refine(right).reps;
  return partition(a.map((x, i) => [x, b[i]]));
}
const enrich = (m, labels) => ({
  ...m,
  states: m.states.map((s, i) => ({ ...s, view: labels[i] })),
});
function actions(m) {
  const expected = refine(m).reps;
  equal(expected, bisim(m));
  let splits = 0,
    failures = 0,
    extraPairs = 0,
    refinementErrors = 0;
  const affected = new Set(),
    histogram = {};
  let example = null;
  for (const belongs of subsets(m.actions.length)) {
    const left = restrict(m, (_, i) => belongs(i)),
      right = restrict(m, (_, i) => !belongs(i));
    const merged = intersect(left, right);
    const corrected = refine(enrich(m, merged)).reps;
    if (!same(corrected, expected)) {
      refinementErrors++;
    }
    splits++;
    let wrong = 0;
    for (const [x, y] of pairs(m)) {
      if (expected[x] === expected[y]) {
        equal(merged[x], merged[y]);
        continue;
      }
      if (merged[x] !== merged[y]) {
        continue;
      }
      wrong++;
      affected.add(`${x}/${y}`);
      if (!example) {
        const word = separate(m, x, y);
        ok(
          word.some((a) => left.actions.includes(a)) &&
            word.some((a) => right.actions.includes(a))
        );
        equal(separate(left, x, y), null);
        equal(separate(right, x, y), null);
        example = {
          left: left.actions,
          right: right.actions,
          starts: [m.states[x].id, m.states[y].id],
          word,
        };
      }
    }
    if (wrong) {
      failures++;
    }
    histogram[wrong] = (histogram[wrong] ?? 0) + 1;
    extraPairs += wrong;
  }
  return {
    name: m.name,
    splits,
    failures,
    affected: affected.size,
    extraPairs,
    refinementErrors,
    histogram,
    example,
  };
}
function questions(m) {
  const fields = Object.keys(m.states[0].view);
  const result = [];
  const expected = refine(m).reps;
  for (const belongs of subsets(fields.length)) {
    const project = (p) =>
      enrich(
        m,
        m.states.map((s) => fields.filter((_, i) => p(i)).map((k) => s.view[k]))
      );
    const left = project(belongs),
      right = project((i) => !belongs(i));
    const combined = intersect(left, right);
    equal(bisim(left), refine(left).reps);
    equal(bisim(right), refine(right).reps);
    result.push({
      name: m.name,
      left: fields.filter((_, i) => belongs(i)),
      right: fields.filter((_, i) => !belongs(i)),
      errors: combined.filter((v, i) => v !== expected[i]).length,
    });
  }
  return result;
}
const roles = families.map(actions),
  views = families.flatMap(questions);
const first = restrict(open, (a) => a.slice(1) === "group");
const second = restrict(open, (a) => a.slice(1) !== "group");
const ids = ["001010", "010010"];
const [i, j] = ids.map((id) => open.states.findIndex((s) => s.id === id));
const split = [first, second].map((m) => {
  const labels = bisim(m);
  return {
    actions: m.actions,
    same: labels[i] === labels[j] && separate(m, i, j) === null,
    classes: new Set(labels).size,
  };
});
const word = ["+group", "-blocked"];
const trace = ids.map((id, k) => {
  const actual = native("all", id, word);
  equal(path(open, k ? j : i, word), actual);
  return visible(actual);
});
const composition = {
  permissionSplits: roles[0].splits,
  unsafeIntersections: roles[0].failures > 0,
  allSplitsFail: roles[0].failures === roles[0].splits,
  observerIntersectionErrors: views.reduce((n, r) => n + r.errors, 0),
  refinementErrors: roles.reduce((n, r) => n + r.refinementErrors, 0),
  alternationWitness:
    split.every((s) => s.same) && separate(open, i, j)?.length === 2,
  survivesSeparateRepetition: split.every((s) => s.same),
  twoEditReplay:
    same(trace[0].slice(0, 2), trace[1].slice(0, 2)) &&
    !same(trace[0][2], trace[1][2]),
  workflowSplitCanFail: roles.slice(1).some((r) => r.failures > 0),
};
for (const x of [
  { composition },
  { ids, word, split, trace },
  { views },
  ...roles,
]) {
  console.log(JSON.stringify(x));
}
