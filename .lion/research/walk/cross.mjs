import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { lasso, verifies } from "../cycle/evidence.mjs";
import { cases, check, valid } from "../cycle/native.mjs";
import { comparison } from "../cycle/project.mjs";
import { ordered } from "./progress.mjs";
import { components } from "./walk.mjs";

const member = (...args) => components(...args).map((row) => row.reverse());
const component = (...args) => components(...args).reverse();
function route(reverse) {
  const go = (from, to) => ({ from, action: "move", to });
  const split = [go(0, 1), go(0, 2)];
  return {
    states: [0, 1, 2, 3, 4],
    initial: [0],
    edges: [
      ...(reverse ? split.reverse() : split),
      go(1, 3),
      go(2, 3),
      go(3, 3),
    ],
    pIndices: [0],
    qIndices: [4],
  };
}
const request = { stuttering: false, wf: [], sf: [] };
function tied() {
  const out = [];
  for (const reverse of [false, true]) {
    const s = route(reverse);
    const result = ordered(s, request);
    invariant.equal(JSON.stringify(result), JSON.stringify(check(s, request)));
    invariant.ok(lasso(s, request, result.counterexample));
    out.push(result.counterexample.prefix);
  }
  invariant.deepEqual(out, [
    [0, 1, 3],
    [0, 2, 3],
  ]);
  return out;
}
export function cross() {
  const counters = { member: 0, component: 0 },
    first = {},
    digest = createHash("sha256");
  let positive = 0,
    negative = 0;
  for (const [id, s, o] of cases()) {
    const res = ordered(s, o),
      native = check(s, o),
      expected = JSON.stringify(native);
    invariant.deepEqual(res, native, JSON.stringify(id));
    invariant.equal(JSON.stringify(res), expected);
    digest.update(JSON.stringify([id, res]));
    if (res.proved) {
      invariant.ok(valid(res) && verifies(s, o, res));
      positive++;
    } else {
      invariant.ok(lasso(s, o, res.counterexample));
      negative++;
    }
    for (const [kind, mutate] of Object.entries({ member, component })) {
      const changed = ordered(s, o, mutate);
      invariant.equal(changed.holds, res.holds);
      if (JSON.stringify(changed) !== expected) {
        counters[kind]++;
        first[kind] ??= { id, s, o, changed, res };
      }
    }
  }
  const { sample, rows } = comparison();
  let nonidentity = 0;
  for (const [name, { indexed, named, options }] of Object.entries(rows)) {
    const s = { ...indexed, states: named.states };
    const observed = sample.cases[name].actual.answer;
    if (named.states.some((v, i) => v !== i)) {
      nonidentity++;
    }
    invariant.deepEqual(ordered(s, options), observed, name);
  }
  return {
    positive,
    negative,
    counters,
    first,
    tie: tied(),
    programs: Object.keys(rows).length,
    nonidentity,
    digest: digest.digest("hex"),
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(cross()));
}
