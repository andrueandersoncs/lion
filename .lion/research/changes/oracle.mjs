import invariant from "node:assert/strict";
import { createHash } from "node:crypto";
import { search, verify } from "./solve.mjs";

const bits = (size, mask) =>
  Array.from({ length: size }, (_, i) => i).filter((i) => mask & (1 << i));
const fact = (i) => ["f", i];
export function problem(size, family) {
  return {
    columns: { f: 1 },
    facts: Array.from({ length: size }, (_, i) => fact(i)),
    goal: ["or", ...family.map((ids) => ["and", ...ids.map(fact)])],
  };
}
export function oracle(size, family) {
  const accepted = [];
  for (let mask = 0; mask < 2 ** size; mask++) {
    const gone = bits(size, mask);
    if (family.every((ids) => ids.some((i) => gone.includes(i)))) {
      accepted.push(gone);
    }
  }
  const min = accepted.reduce(
    (a, b) => Math.min(a, b.length),
    Number.POSITIVE_INFINITY
  );
  return {
    cuts: accepted.filter((a) => a.length === min).sort(),
    cost: accepted.length ? min : null,
  };
}
function all() {
  const h = createHash("sha256");
  let families = 0,
    visits = 0,
    max = 0,
    frontiers = 0,
    terminal = 0;
  const costs = {};
  for (let world = 0; world < 256; world++) {
    const sets = bits(8, world).map((i) => bits(3, i));
    const expected = oracle(3, sets),
      instance = problem(3, sets);
    const receipt = search(instance);
    invariant.equal(
      verify(instance, JSON.parse(JSON.stringify(receipt))),
      true,
      world.toString()
    );
    invariant.deepEqual({ cuts: receipt.cuts, cost: receipt.cost }, expected);
    h.update(JSON.stringify(receipt));
    costs[expected.cost] = (costs[expected.cost] ?? 0) + 1;
    families++;
    visits += receipt.visits;
    max = Math.max(max, receipt.visits);
    terminal += receipt.cuts.length;
    for (let i = 0; i < receipt.visits; i++) {
      const pending = search(instance, i);
      invariant.ok(
        !("cuts" in pending || "cost" in pending || pending.complete)
      );
      invariant.ok(!verify(instance, pending));
      invariant.ok(
        !verify(instance, { ...pending, complete: true, ...expected })
      );
      frontiers++;
    }
    invariant.deepEqual(search(instance, receipt.visits), receipt);
  }
  return {
    families,
    visits,
    max,
    costs,
    terminal,
    frontiers,
    hash: h.digest("hex"),
  };
}
// Counterexample to a verifier that checks only that the proposed change works.
function faults() {
  const p = problem(3, [
    [0, 1],
    [1, 2],
  ]);
  const r = search(p);
  invariant.deepEqual(r.cuts, [[1]]);
  const tests = {
    omittedBranch: (x) => x.tree.children.pop(),
    wrongSupport: (x) => {
      x.tree.support[1] = 0;
    },
    falseHit: (x) => {
      x.tree.support[1] = 1;
    },
    stale: (x) => {
      x.basis = "another revision";
    },
    extra: (x) => x.tree.children.push({ success: true }),
    lying: (x) => {
      x.tree.children[1] = { success: true };
    },
    larger: (x) => {
      x.cuts = [[0, 2]];
      x.cost = 2;
    },
    missing: (x) => {
      x.cuts = [];
    },
    duplicate: (x) => x.cuts.push([1]),
    cheaper: (x) => {
      x.cuts = [[]];
      x.cost = 0;
    },
    incomplete: (x) => {
      x.complete = false;
    },
    wrongCount: (x) => {
      x.visits--;
    },
    mixed: (x) => {
      x.tree.children[0].pending = true;
    },
  };
  for (const [name, change] of Object.entries(tests)) {
    const x = structuredClone(r);
    change(x);
    invariant.ok(!verify(p, x), name);
    invariant.ok(verify(p, r), name);
  }
  const q = problem(3, [[0, 1]]);
  invariant.ok(!verify(q, r));
  invariant.ok(!verify(q, { ...r, basis: JSON.stringify(q) }));
  const fresh = search(q);
  invariant.ok(verify(q, fresh));
  invariant.ok(!verify(q, { ...fresh, cuts: fresh.cuts.slice(1) }));
  invariant.throws(() => search({ ...q, goal: ["not", ["f", 2]] }));
  return [
    ...Object.keys(tests),
    "revision",
    "rebound",
    "equalPriceOmission",
    "negativePremise",
  ];
}
export function exhaustive() {
  return { ...all(), controls: faults() };
}
if (import.meta.main) {
  console.log(JSON.stringify(exhaustive()));
}
