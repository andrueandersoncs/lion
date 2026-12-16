// GF.CHANGES. All inputs are unary ground facts. The only edits considered
// are deletions of subsets of these inputs, with the rules held fixed.
import invariant from "node:assert/strict";
import { evalLionSync } from "@lionlang/core";

const b = ["b", 0];
const other = ["b", 1];
const anchor = ["anchor", 0];
const goal = ["goal", 0];
const blocked = ["blocked", 0];
const clear = ["not", blocked];
const valid = ["proof/valid?", "old", ["quote", goal]];
const read = {
  truth: goal,
  b,
  anchor,
  why: ["why", goal],
  proof: ["proof/prove", goal],
  facts: ["proof/facts", ["why", goal]],
  sensitivity: ["proof/sensitivity", goal],
  valid,
  // In assuming, valid alone runs before the edit. Force the same check
  // after a database question as in .lion/proofs/contexts/example.json.
  delayed: [
    "cond",
    [["cond", [b, true], ["else", true]], valid],
    ["else", false],
  ],
};

// Replay every subset as an actual edit in a fresh database. A sufficient
// support must intersect every set of removals that falsifies the goal.
function census(setup, inputs) {
  const subsets = [[]];
  for (const fact of inputs) {
    subsets.push(...subsets.map((set) => [...set, fact]));
  }
  const edits = subsets.map((removed) => {
    const changes = removed.length ? [["retract", ...removed]] : [];
    const observation = {
      truth: goal,
      valid,
      rows: ["query", ["b", "?x"]],
      anchor,
    };
    const answer = evalLionSync([...setup, ...changes, observation]);
    const kept = inputs.filter((fact) => !removed.includes(fact));
    invariant.equal(answer.anchor, kept.includes(anchor));
    invariant.deepEqual(
      answer.rows,
      kept.filter(([name]) => name === "b").map(([, x]) => ({ x }))
    );
    invariant.equal(answer.truth, removed.length === 0);
    invariant.equal(answer.valid, answer.truth);
    return { removed, ...answer };
  });
  const cuts = edits.filter((edit) => !edit.truth).map((edit) => edit.removed);
  const stable = subsets.filter((support) =>
    cuts.every((cut) => cut.some((fact) => support.includes(fact)))
  );
  invariant.deepEqual(stable, [inputs]);
  return {
    edits,
    stable,
    singletonCuts: cuts.filter((cut) => cut.length === 1),
  };
}

function examine(inputs, objections, body, expected) {
  const setup = [
    "begin",
    ...["goal", "blocked", "b", "anchor"].map((name) => [
      "relation",
      name,
      ["x"],
    ]),
    ["fact", ...inputs],
    ...objections.map((test) => ["rule", blocked, ["not", test]]),
    ["rule", goal, ...body],
    ["define", "old", ["proof/prove", goal]],
  ];
  const program = [
    ...setup,
    {
      before: read,
      preview: ["assuming", ["retract", b], read],
      after: read,
    },
  ];
  const actual = evalLionSync(program);
  const { before, preview, after } = actual;
  invariant.deepEqual(after, before);
  invariant.equal(before.b, true);
  invariant.equal(before.truth, true);
  invariant.equal(before.valid, true);
  invariant.equal(before.delayed, true);
  invariant.equal(before.proof.proved, true);
  invariant.deepEqual(before.proof.proof, before.why);
  invariant.deepEqual(before.proof.facts ?? [], expected);
  invariant.deepEqual(before.facts, expected);
  invariant.deepEqual(before.sensitivity, {
    holds: true,
    resilient: expected.length === 0,
    critical: expected,
    redundant: [],
    minimalCuts: expected.map((fact) => [fact]),
    minCutSize: expected.length ? 1 : null,
  });
  invariant.equal(preview.b, false);
  invariant.equal(preview.anchor, before.anchor);
  invariant.equal(preview.truth, false);
  invariant.equal(preview.proof.proved, false);
  invariant.equal(preview.valid, true);
  invariant.equal(preview.delayed, false);
  const replay = census(setup, inputs);
  const missed = replay.singletonCuts.filter(
    (cut) =>
      !before.sensitivity.minimalCuts.some(
        (shown) => JSON.stringify(shown) === JSON.stringify(cut)
      )
  );
  return { program, actual, ...replay, missed };
}

export function negative() {
  const positive = examine([b], [], [b], [b]);
  const original = examine([b], [b], [clear], [b]);
  const unary = examine([b], [["and", b]], [clear], []);
  const separate = examine([b, other], [b, other], [clear], [b, other]);
  const conjunction = examine([b, other], [["and", b, other]], [clear], []);
  const anchored = examine(
    [b, anchor],
    [["and", b]],
    [anchor, clear],
    [anchor]
  );
  invariant.deepEqual(original.actual.before.why.because[0].because[0].but, {
    fact: b,
    given: true,
  });
  invariant.deepEqual(unary.actual.before.why.because[0].because[0].but, {
    check: ["and", b],
  });
  invariant.equal(anchored.actual.preview.anchor, true);
  invariant.deepEqual(
    [positive.missed, original.missed, separate.missed],
    [[], [], []]
  );
  invariant.deepEqual(unary.missed, [[b]]);
  invariant.deepEqual(conjunction.missed, [[b], [other]]);
  invariant.deepEqual(anchored.missed, [[b]]);
  return {
    negative: unary.missed.length > 0,
    positive,
    original,
    unary,
    separate,
    conjunction,
    anchored,
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(negative()));
}
