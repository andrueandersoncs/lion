// Each observation starts from the full, ordered Lion program. Index i
// identifies the sole editable input flag(i). Retained indices are ascending.
import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "@lionlang/core";

const ids = (n) => Array.from({ length: n }, (_, i) => i);
const flag = (i) => ["flag", i];
const goal = ["ok", 1];
const view = {
  answer: ["query", goal],
  proof: ["proof/prove", goal],
  why: ["why", goal],
};
const quote = (value) => ["quote", value];
const valid = (proof) => ["proof/valid?", quote(proof), quote(goal)];

function question(id, n, bodies) {
  const all = ids(n);
  const setup = [
    "begin",
    ["relation", "flag", ["id"]],
    ["relation", "ok", ["id"]],
    ["fact", ...all.map(flag)],
    ...bodies.map((body) => ["rule", goal, ...body]),
  ];
  return { id, n, all, setup };
}
const positive = (id, n, groups) =>
  question(
    id,
    n,
    groups.map((xs) => xs.map(flag))
  );
const first = positive(
  "chain",
  6,
  ids(6).map((i) => [i])
);
const questions = [
  first,
  positive("shadow", 2, [[0, 1], [0]]),
  positive("swap", 2, [[0], [0, 1]]),
  positive("overlap", 4, [
    [0, 1],
    [1, 2],
    [2, 3],
  ]),
  positive("separate", 4, [
    [0, 1],
    [2, 3],
  ]),
  question("negative", 2, [[flag(0), ["not", flag(1)]], [flag(0)]]),
  question("hidden", 2, [
    [flag(0), ["=", ["array/length", ["query", flag(1)]], 1]],
  ]),
];

function fresh(q, retained, preview = false) {
  const kept = q.all.filter((i) => retained.includes(i));
  invariant.deepEqual(retained, kept);
  const removed = q.all.filter((i) => !kept.includes(i));
  const change = removed.length ? ["retract", ...removed.map(flag)] : null;
  const session = createSession();
  session.evalSync(q.setup);
  if (change && !preview) {
    session.evalSync(change);
  }
  return { session, change };
}
function observe(q, retained) {
  const { session } = fresh(q, retained);
  const value = session.evalSync(view);
  const { proof, answer, why } = value;
  invariant.equal(typeof proof.proved, "boolean");
  invariant.deepEqual(answer, proof.proved ? [{}] : []);
  invariant.deepEqual(why, proof.proved ? proof.proof : proof.reason);
  invariant.equal(session.evalSync(valid(proof)), proof.proved);
  if (!proof.proved) {
    return { need: [], value };
  }
  const facts = session.evalSync(["proof/facts", quote(proof.proof)]);
  invariant.deepEqual(facts, proof.facts);
  const need = retained.filter((i) => facts.some((f) => same(flag(i), f)));
  invariant.deepEqual(facts, need.map(flag));
  return { need, value };
}

export function catalog() {
  return questions.map((q) => ({
    id: q.id,
    n: q.n,
    ask: (xs) => observe(q, xs),
  }));
}

// Exhaust lower limits one by one. Setup and retraction precede the budgeted
// public call on a new session, even when the preceding attempt failed.
function threshold(retained, expr, expected) {
  for (let maxSteps = 0; ; maxSteps++) {
    const { session } = fresh(first, retained);
    let value;
    try {
      value = session.evalSync(expr, { limits: { maxSteps } });
    } catch (error) {
      invariant.equal(error._tag, "ResourceLimitError");
      invariant.equal(error.limit, "steps");
      invariant.equal(error.limitValue, maxSteps);
      invariant.equal(error.actual, maxSteps + 1);
      continue;
    }
    invariant.deepEqual(value, expected);
    return maxSteps;
  }
}
function budget(retained) {
  const reply = observe(first, retained);
  const steps = { view: threshold(retained, view, reply.value) };
  for (const [key, expr] of Object.entries(view)) {
    steps[key] = threshold(retained, expr, reply.value[key]);
  }
  return { retained, reply, steps };
}

// Check actual edits against scoped retractions. Separately revalidate the
// original successful proof in each new world, before asking that world's query.
function comparisons() {
  const count = {
    worlds: 0,
    proved: 0,
    previews: 0,
    restored: 0,
    priorValid: 0,
  };
  for (const q of questions) {
    const full = observe(q, q.all);
    invariant.ok(full.value.proof.proved);
    for (let mask = 0; mask < 2 ** q.n; mask++) {
      const xs = q.all.filter((i) => mask & (2 ** i));
      const reply = observe(q, xs);
      count.worlds++;
      count.proved += Number(reply.value.proof.proved);
      const priorValid = fresh(q, xs).session.evalSync(valid(full.value.proof));
      invariant.equal(priorValid, same(reply.value.proof, full.value.proof));
      count.priorValid += Number(priorValid);
      const { session, change } = fresh(q, xs, true);
      if (change) {
        invariant.deepEqual(
          session.evalSync(["assuming", change, view]),
          reply.value
        );
        count.previews++;
        invariant.deepEqual(session.evalSync(view), full.value);
        count.restored++;
      }
    }
  }
  return count;
}

export function controls() {
  const all = budget(first.all);
  const single = budget([0]);
  const ask = Object.fromEntries(catalog().map((q) => [q.id, q.ask]));
  const examples = {
    priority: [ask.shadow([0, 1]), ask.swap([0, 1])],
    failure: [ask.overlap([0]), ask.overlap([])],
    negative: [ask.negative([0, 1]), ask.negative([0])],
    hidden: [ask.hidden([0, 1]), ask.hidden([0])],
    order: [
      observe(positive("forward", 2, [[0, 1]]), [0, 1]),
      observe(positive("backward", 2, [[1, 0]]), [0, 1]),
    ],
  };
  return {
    metrics: {
      work:
        same(all.reply, single.reply) && all.steps.proof !== single.steps.proof,
    },
    work: { all, single },
    observations: comparisons(),
    examples,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(controls()));
}
