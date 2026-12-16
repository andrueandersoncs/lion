// GF.CHANGES. Positive ground rules, each reading only the stated leaf facts.
// The only editable inputs are those facts. Positions are one-based in the
// sorted list of facts returned by proof/prove after the first retraction.
import invariant from "node:assert/strict";
import { evalLionSync } from "@lionlang/core";

const leaf = (id) => ["leaf", id];
const goal = ["ok", 0];
const query = ["query", goal];
const proof = ["proof/prove", goal];
const retract = (...ids) => ["retract", ...ids.map(leaf)];
const assume = (ids, body) => ["assuming", retract(...ids), body];

export function example(count = 64, position = count + 1) {
  invariant.ok(Number.isSafeInteger(count) && count > 0);
  invariant.ok(
    Number.isSafeInteger(position) && position >= 1 && position <= count + 1
  );
  const digits = Math.max(2, String(count).length);
  const label = (i) => `b${String(i).padStart(digits, "0")}`;
  const others = Array.from({ length: count }, (_, i) => label(i + 1));
  const z = position === count + 1 ? "z" : `${label(position - 1)}z`;
  const supports = [["a"], [...others, z], [z]];
  const base = [
    "begin",
    ["relation", "leaf", ["id"]],
    ["relation", "ok", ["id"]],
    ["fact", ...["a", ...others, z].map(leaf)],
    ...supports.map((facts) => ["rule", goal, ...facts.map(leaf)]),
  ];
  const sensitivity = ["proof/sensitivity", goal];
  const cut = ["a", z];
  const program = [
    ...base,
    {
      query,
      proof,
      why: ["why", goal],
      afterA: assume(["a"], proof),
      afterZ: assume([z], proof),
      third: assume(["a", others[0]], proof),
      sensitivity,
      // Test every possible second edit after a, including the last one.
      bySecond: Object.fromEntries(
        supports[1].map((k) => [k, assume(["a", k], goal)])
      ),
      preview: assume(cut, query),
      restored: query,
    },
  ];
  return {
    count,
    position,
    z,
    supports,
    base,
    program,
    cut,
    cutProgram: [...base, sensitivity],
    deletionProgram: [
      ...base,
      retract(...cut),
      { query, proof, why: ["why", goal] },
    ],
  };
}

// Keep the full native outputs accessible without embedding large repeated
// proof trees in the summary. Each top-level evaluation uses a fresh database.
export function trace(sample) {
  const observations = evalLionSync(sample.program);
  const standalone = evalLionSync(sample.cutProgram);
  invariant.deepEqual(observations.sensitivity, standalone);
  return { observations, deletion: evalLionSync(sample.deletionProgram) };
}

function inspect(sample) {
  const { position, count, z, cut, supports } = sample;
  const { observations: r, deletion } = trace(sample);
  function support(result, index) {
    invariant.equal(result.proved, true);
    const ids = supports[index];
    invariant.deepEqual(result.proof.rule, ["rule", goal, ...ids.map(leaf)]);
    invariant.deepEqual(result.facts, ids.toSorted().map(leaf));
    return result.facts.map(([, id]) => id);
  }
  invariant.deepEqual(r.query, [{}]);
  invariant.deepEqual(r.proof.proof, r.why);
  const first = support(r.proof, 0);
  const next = support(r.afterA, 1);
  invariant.equal(next.indexOf(z) + 1, position);
  support(r.afterZ, 0);
  const third = support(r.third, 2);
  // F and H alone force a and z respectively. The two singleton probes
  // witness that neither deletion alone works. The pair also hits G.
  invariant.deepEqual(
    r.bySecond,
    Object.fromEntries(next.map((k) => [k, k !== z]))
  );
  invariant.deepEqual(r.preview, []);
  invariant.deepEqual(r.restored, r.query);
  invariant.deepEqual(deletion.query, r.preview);
  invariant.equal(deletion.proof.proved, false);
  invariant.deepEqual(deletion.why, deletion.proof.reason);
  invariant.deepEqual(deletion.why.absent, goal);
  const native = r.sensitivity;
  invariant.equal(native.holds, true);
  invariant.deepEqual(native.critical, []);
  invariant.deepEqual(native.redundant, [leaf("a")]);
  const found = native.minCutSize === 2;
  invariant.ok(found || native.minCutSize === null);
  invariant.deepEqual(native.minimalCuts, found ? [cut.map(leaf)] : []);
  return {
    count,
    z,
    first,
    nextLength: next.length,
    position,
    third,
    direct: {
      cut,
      tested: next.length,
      preview: r.preview,
      explicit: deletion.query,
      restored: r.restored,
    },
    native,
  };
}

export function bound() {
  const below = inspect(example(2));
  const exact = inspect(example(63));
  const early = example(64, 64);
  const late = example(64, 65);
  // Renaming z is the only difference in the two 65-candidate programs.
  invariant.equal(
    JSON.stringify(early.program).replaceAll(
      JSON.stringify(early.z),
      JSON.stringify(late.z)
    ),
    JSON.stringify(late.program)
  );
  const hit = inspect(early);
  const miss = inspect(late);
  const beyond = inspect(example(65));
  return {
    limit:
      [below, exact, hit].every((x) => x.native.minCutSize === 2) &&
      [miss, beyond].every((x) => x.native.minCutSize === null),
    cases: [below, exact, hit, miss, beyond],
    scope:
      "Ordered positive ground rules and deletions of leaf facts only. A null native minimum with an empty list reports no cut found. It cannot establish absence of a pair.",
  };
}

if (import.meta.main) {
  console.log(JSON.stringify(bound(), null, 2));
}
