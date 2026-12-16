// A world is an ascending list of positions in one fixed inventory.
// A reply is {need, value}. The reader must return the same whole reply
// everywhere between need and the queried world. This is a premise, never
// inferred from the absence of a conflict in the samples.
import invariant from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
// Lion can return the keys of an object in insertion order.
export const same = (a, b) =>
  isDeepStrictEqual(a, b) && JSON.stringify(a) === JSON.stringify(b);
export const range = (n) => Array.from({ length: n }, (_, i) => i);
export const subset = (a, b) => a.every((i) => b.includes(i));
export const inside = (xs, { need, top }) =>
  subset(need, xs) && subset(xs, top);
const omit = (xs, k) => xs.filter((x) => x !== k);
function validate(xs, universe) {
  invariant.ok(
    Array.isArray(xs) &&
      xs.every((x, i) => universe.includes(x) && (!i || xs[i - 1] < x)),
    "Expected a sorted subset"
  );
}
function inventory(n) {
  invariant.ok(Number.isSafeInteger(n) && n >= 0);
  return range(n);
}
function insert(rows, row) {
  validate(row.need, row.top);
  for (const other of rows) {
    if (subset(other.need, row.top) && subset(row.need, other.top)) {
      invariant.ok(
        same(other.need, row.need) && same(other.value, row.value),
        "Contradictory replies"
      );
    }
  }
  rows.push(row);
}
export function recover(n, ask, budget = Number.POSITIVE_INFINITY) {
  const all = inventory(n);
  invariant.ok(
    budget === Number.POSITIVE_INFINITY ||
      (Number.isSafeInteger(budget) && budget >= 0)
  );
  const pending = range(n + 1).map(() => new Map());
  const queue = (xs) => pending[xs.length].set(xs.join(), xs);
  queue(all);
  const rows = [];
  let visited = 0;
  for (let size = n; size >= 0; size--) {
    for (const top of pending[size].values()) {
      visited++;
      let row = rows.find((r) => inside(top, r));
      if (!row) {
        if (rows.length === budget) {
          return { status: "unknown", calls: rows.length, visited };
        }
        const { need, value } = ask([...top]);
        row = structuredClone({ top, need, value });
        insert(rows, row);
      }
      // Every subset not accounted for by this reply omits a required
      // fact. Such a subset remains below the corresponding smaller top.
      for (const i of row.need) {
        queue(omit(top, i));
      }
    }
    pending[size].clear();
  }
  return { status: "complete", calls: rows.length, visited, n, rows };
}

// Verify a supplied collection in any order, independently of discovery.
// A failed coverage search finds a world outside all the intervals.
// Both this and recover are conditional on the reader's contraction law.
export function verify(n, ask, rows) {
  const all = inventory(n);
  const checked = [];
  for (const row of rows) {
    validate(row.top, all);
    const replay = ask([...row.top]);
    invariant.deepEqual(replay, { need: row.need, value: row.value });
    invariant.ok(same(replay.value, row.value), "Changed payload");
    insert(checked, row);
    for (const other of checked.slice(0, -1)) {
      invariant.ok(
        !(inside(other.top, row) || inside(row.top, other)),
        "Redundant maximum"
      );
    }
  }
  // Split an undecided bit. Branches may be closed by different samples.
  function check(lo, hi) {
    const possible = checked.filter(
      (row) => subset(row.need, hi) && subset(lo, row.top)
    );
    if (possible.some((row) => subset(row.need, lo) && subset(hi, row.top))) {
      return;
    }
    const ceiling = possible.find((row) => subset(hi, row.top));
    invariant.ok(ceiling, "Missing world");
    const key = ceiling.need.find((i) => !lo.includes(i));
    invariant.ok(key !== undefined);
    check([...lo, key], hi);
    check(lo, omit(hi, key));
  }
  check([], all);
  return true;
}
function ready(q, xs) {
  invariant.equal(q.status, "complete");
  validate(xs, inventory(q.n));
}
export function reply(q, xs) {
  ready(q, xs);
  const r = q.rows.find((row) => inside(xs, row));
  invariant.ok(r);
  return structuredClone({ need: r.need, value: r.value });
}

// Each fact is paid for once when flipped. A protected fact cannot change.
// All cheapest final worlds are returned, without duplicating an overlap.
export function least(q, initial, prices, accept, protectedFacts = []) {
  ready(q, initial);
  ready(q, protectedFacts);
  const all = inventory(q.n);
  invariant.ok(
    prices.length === q.n &&
      all.every((i) => Number.isSafeInteger(prices[i]) && prices[i] > 0) &&
      Number.isSafeInteger(prices.reduce((a, b) => a + b, 0))
  );
  const choices = new Map();
  let cost = null;
  for (const row of q.rows) {
    const accepted = accept(structuredClone(row.value));
    invariant.equal(typeof accepted, "boolean");
    if (!accepted) {
      continue;
    }
    const target = all.filter(
      (i) =>
        row.need.includes(i) || (initial.includes(i) && row.top.includes(i))
    );
    const flips = all.filter((i) => target.includes(i) !== initial.includes(i));
    if (flips.some((i) => protectedFacts.includes(i))) {
      continue;
    }
    const total = flips.reduce((s, i) => s + prices[i], 0);
    if (cost === null || total < cost) {
      choices.clear();
      cost = total;
    }
    if (total === cost) {
      choices.set(flips.join(), flips);
    }
  }
  return { cost, sets: [...choices.values()].sort() };
}
