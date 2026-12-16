// GF.CYCLE. Public leads-to programs with a deterministic successor per
// state and action. State zero is initial. A null successor means disabled.
import invariant from "node:assert/strict";
import { evalLionSync } from "@lionlang/core";

const ring = [
  [0, "toggle", 1],
  [1, "toggle", 0],
  [0, "work", 2],
];
const intermittent = { wf: ["toggle"], sf: ["work"] };
const weak = { wf: ["toggle", "work"] };
const changing = [[0, "work", 2]];
const afterGoal = [...ring, [2, "skip", 3]];

function ask(
  edges,
  { p = 0, q = 2, wf = [], sf = [], stuttering = true },
  holds
) {
  const step = [
    "lambda",
    ["s", "act"],
    [
      "cond",
      ...edges.map(([from, action, to]) => [
        ["and", ["=", "s", from], ["=", "act", action]],
        to,
      ]),
      ["else", null],
    ],
  ];
  const spec = {
    actions: ["array/make", "toggle", "work", "skip"],
    init: ["array/make", 0],
    p,
    q,
    wf: ["array/make", ...wf],
    sf: ["array/make", ...sf],
    step,
    stuttering,
  };
  const program = [
    "begin",
    ["define", "question", spec],
    ["define", "answer", ["proof/liveness", "question"]],
    {
      answer: "answer",
      valid: ["proof/valid?", "answer"],
      matching: ["proof/valid?", "answer", "question"],
      different: ["proof/valid?", "answer", { ...spec, q: q === 2 ? 1 : 2 }],
    },
  ];
  const actual = evalLionSync(program);
  const { answer } = actual;
  invariant.equal(answer.kind, "liveness");
  invariant.equal(answer.checkedTransitions, edges.length);
  invariant.equal(answer.holds, holds);
  invariant.equal(answer.proved, holds);
  invariant.equal(actual.valid, holds);
  // Supplying the live question itself fails even for successful proofs.
  invariant.equal(actual.matching, false);
  invariant.equal(actual.different, false);
  if (!holds) {
    invariant.equal(answer.counterexample.kind, "lasso");
    invariant.ok(answer.counterexample.cycle.length > 0);
  }
  return { program, actual };
}

function challenge(samples) {
  const base = samples.strong.actual.answer;
  const extra = samples.restart.actual.answer;
  const safe = samples.afterGoal.actual.answer;
  // Remove the return from 2 to 0. Its absence is a different, true graph.
  invariant.deepEqual(extra.edges.at(-1), [2, 1, 0]);
  const fewer = extra.edges.slice(0, -1);
  const shorter = { ...extra, edges: fewer, checkedTransitions: fewer.length };
  invariant.deepEqual(shorter, base);
  const moved = { ...base, pIndices: [1] };
  invariant.deepEqual(moved, samples.changedP.actual.answer);
  // State 3 is normally reachable only after satisfying q. Adding a direct
  // skip from state 0 permits a fair stuttering loop there without q.
  invariant.deepEqual(safe.actions, ["toggle", "work", "skip"]);
  invariant.deepEqual(safe.edges.at(-1), [2, 2, 3]);
  const unsafe = {
    ...safe,
    edges: [...safe.edges, [0, 2, 3]],
    checkedTransitions: safe.checkedTransitions + 1,
  };
  const challenges = {
    original: [base, true],
    shorter: [shorter, true],
    staleCount: [{ ...extra, edges: fewer }, false],
    changedP: [moved, true],
    changedQ: [{ ...base, qIndices: [1] }, false],
    weakWork: [{ ...base, ...weak, sf: [] }, false],
    unsafe: [unsafe, false],
    withoutBypass: [safe, true],
    // These fields are displayed by the producer. The public replay uses
    // the saved graph and proved flag, even if these other fields disagree.
    conflictingHolds: [{ ...base, holds: false }, true],
    emptyEliminations: [{ ...base, sccsEliminated: [] }, true],
    conflictingProved: [{ ...base, proved: false }, false],
  };
  const program = Object.fromEntries(
    Object.entries(challenges).map(([name, [proof]]) => [
      name,
      ["proof/valid?", ["quote", proof]],
    ])
  );
  const actual = evalLionSync(program);
  for (const [name, [, expected]] of Object.entries(challenges)) {
    invariant.equal(actual[name], expected, name);
  }
  return { program, actual };
}

export function publicCases() {
  const cases = {
    weak: ask(ring, weak, false),
    strong: ask(ring, intermittent, true),
    // Work exists at both ring states. A self step at 1 neither makes
    // changing work continuously enabled nor discharges strong fairness.
    unchangedWeak: ask([...ring, [1, "work", 1]], weak, false),
    unchangedStrong: ask([...ring, [1, "work", 1]], intermittent, true),
    continuousWeak: ask([...ring, [1, "work", 2]], weak, true),
    changedP: ask(ring, { ...intermittent, p: 1 }, true),
    changedQ: ask(ring, { ...intermittent, q: 1 }, false),
    restart: ask([...ring, [2, "work", 0]], intermittent, true),
    self: ask([[0, "work", 0]], { wf: ["work"] }, false),
    changing: ask(changing, { wf: ["work"] }, true),
    noFairness: ask(changing, {}, false),
    dead: ask([], { stuttering: false }, true),
    stuttering: ask([], { stuttering: true }, false),
    afterGoal: ask(afterGoal, intermittent, true),
    bypass: ask([...afterGoal, [0, "skip", 3]], intermittent, false),
  };
  const counter = (name) => cases[name].actual.answer.counterexample;
  invariant.deepEqual(counter("weak").cycleActions, ["toggle", "toggle"]);
  invariant.deepEqual(counter("unchangedWeak"), counter("weak"));
  invariant.deepEqual(
    cases.unchangedStrong.actual.answer.edges.at(-1),
    [1, 1, 1]
  );
  invariant.ok(
    cases.strong.actual.answer.sccsEliminated.some(
      (item) => item.rule === "sf" && item.action === "work"
    )
  );
  invariant.deepEqual(counter("self").cycleActions, ["work"]);
  invariant.deepEqual(counter("noFairness").cycleActions, ["stutter"]);
  invariant.deepEqual(counter("stuttering").cycleActions, ["stutter"]);
  invariant.deepEqual(counter("bypass").prefixActions, ["skip"]);
  invariant.deepEqual(counter("bypass").cycle, [3]);
  return { public: true, cases, challenge: challenge(cases) };
}

if (import.meta.main) {
  console.log(JSON.stringify(publicCases()));
}
