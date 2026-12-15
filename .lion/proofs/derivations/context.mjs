// Compare native APIs only. Neither the interpreter nor the guard compiler
// is used. A fixed singleton supplies an equal value via a deferred question.
import { deepStrictEqual, ok, strictEqual } from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { createSession } from "@lionlang/core";
import { known } from "../interpretations/cases.mjs";

const { declarations, optional, variants } = known[0];
const pin = ["pin", "same"];
const base = [
  ...declarations,
  ["relation", "pin", ["value"]],
  ...variants[0].rules,
];
const goal = ["can_access", "user"];
const why = ["why", goal],
  prove = ["proof/prove", goal];
const quote = (x) => ["quote", x];
const valid = (x) => ["proof/valid?", x, quote(goal)];
const has = (w, i) => Boolean(w & (2 ** i));
function state(mask) {
  const db = createSession();
  const facts = optional.filter((_, i) => has(mask, i));
  db.evalSync(["begin", ...base, ["fact", pin, ...facts]]);
  const read = () =>
    db.evalSync({
      goal,
      why,
      prove,
      facts: ["find", "?name", ["source", "user", "?name"]],
      pin,
    });
  const actual = read();
  deepStrictEqual(actual.facts, facts.map((f) => f[2]).sort());
  strictEqual(actual.prove.proved, actual.goal);
  return { db, mask, actual, read };
}
const states = Array.from({ length: 2 ** optional.length }, (_, i) => state(i));
const unique = new Map();
for (const s of states) {
  if (s.actual.goal) {
    unique.set(JSON.stringify(s.actual.prove.proof), s.actual.prove);
  }
}
const proofs = [...unique.values()];
strictEqual(proofs.length, 3);
const readings = proofs.map((p) =>
  states.map((s) => s.db.evalSync(valid(quote(p))))
);
const results = {
  comparisons: 0,
  wrongAccept: 0,
  wrongReject: 0,
  matchesOrigin: true,
  deferredErrors: 0,
  valueErrors: 0,
  goalErrors: 0,
  whyErrors: 0,
  proveErrors: 0,
  leaks: 0,
};
const observations = [];
for (const { db, mask: from, actual, read } of states) {
  for (const { mask: to, actual: target } of states) {
    const edits = optional.flatMap((a, i) =>
      has(from, i) === has(to, i) ? [] : [[has(to, i) ? "fact" : "retract", a]]
    );
    if (!edits.length) {
      edits.push(["fact", pin]);
    }
    const assume = (x) => ["assuming", ...edits, x];
    const check = (x) => db.evalSync(assume(x));
    const held = check(goal),
      selected = check(why),
      made = check(prove);
    if (!same(held, target.goal)) {
      results.goalErrors++;
    }
    if (!same(selected, target.why)) {
      results.whyErrors++;
    }
    if (!same(made, target.prove)) {
      results.proveErrors++;
    }
    const pairs = [];
    for (const [i, proof] of proofs.entries()) {
      const constant = quote(proof);
      const delayed = ["array/at", ["find", constant, pin], 0];
      const immediate = check(valid(constant)),
        deferred = check(valid(delayed));
      const expected = readings[i][to];
      strictEqual(typeof immediate, "boolean");
      strictEqual(typeof deferred, "boolean");
      if (!(same(check(delayed), proof) && same(check(constant), proof))) {
        results.valueErrors++;
      }
      results.comparisons++;
      if (immediate !== expected) {
        results[immediate ? "wrongAccept" : "wrongReject"]++;
      }
      if (immediate !== readings[i][from]) {
        results.matchesOrigin = false;
      }
      if (deferred !== expected) {
        results.deferredErrors++;
      }
      pairs.push([immediate, deferred]);
    }
    if (!same(read(), actual)) {
      results.leaks++;
    }
    observations.push({ from, to, pairs });
  }
}
ok(observations.length === states.length ** 2);
console.log(JSON.stringify(results));
console.log(
  JSON.stringify({
    base,
    optional,
    goal,
    proofs,
    readings,
    format:
      "Pairs are [constant, deferred] in proof order, indexed by source and destination masks.",
  })
);
for (const row of observations) {
  console.log(JSON.stringify(row));
}
