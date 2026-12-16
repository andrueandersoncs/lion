import invariant from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { createSession, safeStdlib } from "@lionlang/core";
import { range, recover, same, verify } from "../maxima/language.mjs";
import { brute, worlds } from "../maxima/oracle.mjs";
import { check, discover } from "./dialogue.mjs";
import { interaction } from "./interaction.mjs";
import { evaluate } from "./lion.mjs";
import { programs } from "./programs.mjs";

export function inspect(n, run) {
  const xs = worlds(n);
  const replies = xs.map((x) => {
    const events = [];
    const result = run((i) => {
      const read = x.includes(i);
      events.push([i, read]);
      return read;
    });
    return { value: { events, result } };
  });
  const t = { xs, replies };
  const proof = discover(n, run);
  const database = check(n, run, proof);
  invariant.ok(
    same(
      xs.map((x) => database.at(x)),
      replies.map((r) => r.value)
    )
  );
  return { proof, database, t };
}
function* information(n) {
  if (n === 0) {
    yield [];
    return;
  }
  for (const rest of information(n - 1)) {
    yield rest;
    yield [...rest, [n - 1, false]];
    yield [...rest, [n - 1, true]];
  }
}
export function confirm(n, run, accept) {
  const { proof, database: q, t } = inspect(n, run);
  let partial = 0,
    possible = 0,
    guaranteed = 0,
    changes = 0,
    plans = 0,
    ties = 0;
  for (const facts of information(n)) {
    const candidates = t.xs.flatMap((xs, i) =>
      facts.every(([k, v]) => xs.includes(k) === v)
        ? [accept(t.replies[i].value)]
        : []
    );
    invariant.ok(candidates.length);
    const pair = q.decide(facts, accept);
    invariant.equal(pair.possible, candidates.some(Boolean));
    invariant.equal(pair.guaranteed, candidates.every(Boolean));
    partial++;
    possible += Number(pair.possible);
    guaranteed += Number(pair.guaranteed);
  }
  for (const xs of t.xs) {
    for (const prices of [
      range(n).map(() => 1),
      range(n).map((i) => 1 + (i % 3)),
    ]) {
      for (const locked of [[], [0]]) {
        for (const want of [
          accept,
          (row) => !same(row.result, t.replies.at(0).value.result),
          (row) => row.events.length === n,
        ]) {
          const v = q.edit(xs, prices, want, locked);
          invariant.deepEqual(v, brute(t, xs, prices, want, locked));
          changes++;
          plans += v.sets.length;
          ties += Number(v.sets.length > 1);
        }
      }
    }
  }
  return {
    calls: proof.records.length,
    partial,
    possible,
    guaranteed,
    changes,
    plans,
    ties,
  };
}
export function outcomes() {
  const rows = [...programs(), ...interaction()].map(({ id, n, program }) => {
    const accept = ({ result: { returned: v } }) => {
      switch (id) {
        case "repeat":
          return v;
        case "preview":
          return v.during.proof.proved;
        case "interaction":
          return v.verified && v.plan.cost === 1;
        default:
          return v.proof.proved;
      }
    };
    const results = confirm(n, evaluate(program), accept);
    return { id, ...results };
  });
  const total = (k) => rows.reduce((s, x) => s + x[k], 0);
  const budgets = inspect(4, evaluate(interaction()[0].program, 50));
  const amounts = budgets.t.replies.map((r) => r.value.result.stopped.actual);
  return {
    rows,
    partial: total("partial"),
    changes: total("changes"),
    plans: total("plans"),
    ties: total("ties"),
    interrupted: {
      calls: budgets.proof.records.length,
      first: Math.min(...amounts),
      last: Math.max(...amounts),
    },
  };
}
export function counterexamples() {
  const repeat = (read) => [read(0), read(0)];
  const proof = discover(4, repeat);
  const [left, right] = proof.records;
  const wrong = structuredClone(left);
  wrong.result[0] = true;
  const shorter = { ...left, events: left.events.slice(1) };
  const flip = {
    ...left,
    events: [
      [0, true],
      [0, false],
    ],
  };
  const changed = {
    ...left,
    events: [
      [1, false],
      [1, false],
    ],
  };
  const tests = [
    [],
    [left],
    [left, left],
    [wrong, right],
    [shorter, right],
    [flip, right],
    [changed, right],
  ];
  const certified = check(4, repeat, proof);
  for (const records of tests) {
    invariant.throws(() => check(4, repeat, { ...proof, records }));
  }
  invariant.throws(() =>
    certified.decide(
      [
        [0, true],
        [0, false],
      ],
      () => true
    )
  );
  invariant.throws(() => check(4, repeat, discover(4, repeat, 1)));
  invariant.throws(() => discover(1, (read) => read(1)));
  invariant.throws(() => check(4, (read) => [read(0), false], proof));
  // Changing only an untracked operation invalidates the premise. No
  // sample-only test using the first host environment notices the change.
  const external = (bit) => (read) =>
    createSession({
      environment: { ...safeStdlib, "read-bit": read, extra: () => bit },
    }).evalSync(["extra"]);
  const saved = discover(1, external(false));
  const ignored = check(1, external(false), saved).at([0]).result;
  const live = external(true)(() => true);
  invariant.notEqual(ignored, live);
  invariant.throws(() => check(1, external(true), saved));
  const weight = (rows) =>
    rows.reduce((s, r) => s + 2 ** (4 - new Map(r.events).size), 0);
  return {
    rejected: tests.length + 5,
    worlds: weight(proof.records),
    duplicate: weight([left, left]),
    byOccurrence: proof.records.reduce(
      (s, r) => s + 2 ** (4 - r.events.length),
      0
    ),
    ignored,
    live,
  };
}
if (import.meta.main) {
  console.log(
    JSON.stringify({ faults: counterexamples(), observed: outcomes() })
  );
}
// Reordering the keys preserves structural equality. The public continuation
// below nevertheless changes its answer. Keep the old test as a negative control.
export function order() {
  const ask = evaluate({ a: ["read-bit", 0], b: 7 });
  const proof = discover(1, ask);
  const correct = check(1, ask, proof);
  const want = (v) =>
    createSession().evalSync([
      "object/keys",
      ["quote", v.result.returned],
    ])[0] === "a";
  const damaged = structuredClone(proof);
  const wrong = damaged.records[0];
  wrong.result.returned = { b: 7, a: false };
  invariant.ok(isDeepStrictEqual(proof, damaged));
  invariant.ok(want(correct.at([])) && !want(wrong));
  const minimal = correct.edit([], [1], want);
  const faulty = damaged.records.findIndex(want);
  invariant.equal(minimal.cost, 0);
  invariant.equal(faulty, 1);
  invariant.ok(correct.decide([], want).guaranteed);
  invariant.throws(() => check(1, ask, damaged), /Changed payload/);
  const basis = (xs) => ({ need: xs, value: ask((i) => xs.includes(i)) });
  const q = recover(1, basis);
  invariant.ok(verify(1, basis, q.rows));
  q.rows.find((x) => x.top.length === 0).value = wrong.result;
  invariant.throws(() => verify(1, basis, q.rows), /Changed payload/);
  invariant.throws(() => correct.edit([], [1], async () => false));
  invariant.throws(() => correct.decide([[0, false, 42]], want));
  return {
    ordered: true,
    wrongCost: faulty,
    actualCost: minimal.cost,
    safety: true,
  };
}
