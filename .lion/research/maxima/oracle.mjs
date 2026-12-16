import invariant from "node:assert/strict";
import { same as equal, least, recover, reply, verify } from "./language.mjs";

// Independent enumeration. Dense bit masks are only an oracle for tiny domains.
export function worlds(n) {
  invariant.ok(n >= 0 && n <= 16);
  let xs = [[]];
  for (let i = 0; i < n; i++) {
    xs = xs.concat(xs.map((ys) => [...ys, i]));
  }
  return xs;
}
const mask = (xs) => xs.reduce((a, i) => a + 2 ** i, 0);
const holds = (lo, hi) => (lo & hi) === lo;
export function ordered(supports) {
  return (xs) => {
    const enabled = supports.findIndex((ys) => ys.every((i) => xs.includes(i)));
    return {
      need: enabled < 0 ? [] : supports[enabled],
      value: enabled < 0 ? null : enabled,
    };
  };
}
export function table(n, ask) {
  const xs = worlds(n);
  const replies = xs.map((x) => ask(x));
  const askAt = (x) => replies[mask(x)];
  const failures = [];
  const maxima = [];
  let pairs = 0;
  for (const [upper, r] of replies.entries()) {
    let maximum = true;
    for (const [lower, s] of replies.entries()) {
      if (!holds(lower, upper)) {
        if (holds(upper, lower) && equal(r, s)) {
          maximum = false;
        }
        continue;
      }
      if (holds(mask(r.need), lower)) {
        pairs++;
        if (!equal(r, s)) {
          failures.push([upper, lower]);
        }
      }
    }
    if (maximum) {
      maxima.push(upper);
    }
  }
  return { n, xs, replies, askAt, pairs, failures, maxima };
}
function identify(t) {
  const { n, xs, replies, askAt, maxima } = t;
  const actual = recover(n, askAt);
  invariant.ok(verify(n, askAt, actual.rows.toReversed()));
  invariant.deepEqual(
    xs.map((x) => reply(actual, x)),
    replies
  );
  const tops = actual.rows.map((row) => mask(row.top)).sort((a, b) => a - b);
  invariant.deepEqual(tops, maxima);
  const less = recover(n, askAt, actual.calls - 1);
  invariant.equal(less.status, "unknown");
  // Challenge every single possible omission with a competing reader.
  for (const [i, changed] of xs.entries()) {
    const altered = table(n, (x) =>
      mask(x) === i ? { value: "new", need: x } : askAt(x)
    );
    invariant.equal(altered.failures.length === 0, maxima.includes(i));
    const differs = xs.filter((_, j) => !equal(replies[j], altered.replies[j]));
    invariant.deepEqual(differs, [changed]);
  }
  return actual;
}
export function brute(t, start, prices, predicate, protectedFacts = []) {
  const buckets = new Map();
  let cost = null;
  for (const [i, row] of t.replies.entries()) {
    const diff = t.xs[mask(start) ^ i];
    if (!predicate(row.value) || diff.some((k) => protectedFacts.includes(k))) {
      continue;
    }
    const price = diff.reduce((s, j) => s + prices[j], 0);
    if (cost === null || price < cost) {
      cost = price;
    }
    if (!buckets.has(price)) {
      buckets.set(price, []);
    }
    buckets.get(price).push(diff);
  }
  return { cost, sets: cost === null ? [] : buckets.get(cost).sort() };
}
export function priceCheck(t, index, initial, prices, accept, fixed = []) {
  const expected = brute(t, initial, prices, accept, fixed);
  const actual = least(index, initial, prices, accept, fixed);
  invariant.deepEqual(actual, expected);
  return actual.sets.length;
}

// Each mask of three facts may return any one of its own subsets as
// the chosen proof, or a single common failure with no prerequisites.
// This includes empty proofs and readers with no static proof priority.
function* readers(xs, acc = []) {
  if (acc.length === xs.length) {
    yield acc;
    return;
  }
  for (const need of xs) {
    if (holds(mask(need), acc.length)) {
      yield* readers(xs, [...acc, { need, value: mask(need) }]);
    }
  }
  yield* readers(xs, [...acc, { need: [], value: null }]);
}
function canRank(t) {
  const remaining = new Set(
    t.replies.map((r) => r.value).filter((v) => v !== null)
  );
  while (remaining.size) {
    const best = [...remaining].find((x) =>
      t.replies.every(
        (r, i) => !(remaining.has(r.value) && holds(x, i)) || r.value === x
      )
    );
    if (best === undefined) {
      return false;
    }
    remaining.delete(best);
  }
  return true;
}
function cycle() {
  // a beats b, b beats c, c beats a. In the full world a new proof
  // requiring all three is enabled. Feasible menus omit the bare triple.
  const xs = worlds(3);
  const winners = [null, 1, 2, 1, 4, 4, 2, 7];
  const t = table(3, (world) => {
    const value = winners[mask(world)];
    return { value, need: xs[value ?? 0] };
  });
  invariant.ok(!(t.failures.length || canRank(t)));
  return { winners, calls: identify(t).calls };
}
export function exhaustive() {
  const n = 3,
    xs = worlds(n),
    histogram = new Array(xs.length + 1).fill(0);
  const count = {
    total: 0,
    stable: 0,
    cyclic: 0,
    pairs: 0,
    necessary: 0,
    forced: 0,
    questions: 0,
    ties: 0,
    plans: 0,
  };
  for (const rows of readers(xs)) {
    count.total++;
    const t = table(n, (x) => rows[mask(x)]);
    if (t.failures.length) {
      continue;
    }
    count.stable++;
    count.pairs += t.pairs;
    if (!canRank(t)) {
      count.cyclic++;
    }
    const q = identify(t);
    histogram[q.calls]++;
    count.necessary += q.calls;
    count.forced += xs.length - q.calls;
    for (const start of xs) {
      const current = t.askAt(start).value;
      for (const goal of [
        (v) => v !== null,
        (v) => v === null,
        (v) => v !== current && v !== null,
      ]) {
        for (const prices of [
          [1, 1, 1],
          [2, 1, 3],
        ]) {
          for (const locked of [[], [1]]) {
            const total = priceCheck(t, q, start, prices, goal, locked);
            count.questions++;
            count.plans += total;
            count.ties += Number(total > 1);
          }
        }
      }
    }
  }
  return { count, histogram, cycle: cycle() };
}
export function faults() {
  const xs = [
      [0, 1],
      [1, 2],
      [2, 3],
    ],
    ask = ordered(xs);
  const q = recover(4, ask);
  const altered = structuredClone(q.rows);
  altered[0].need = [];
  const checks = [
    () => verify(4, ask, q.rows.slice(1)),
    () => verify(4, ask, [...q.rows, q.rows[0]]),
    () => verify(4, ask, altered),
    () => verify(4, ordered(xs.toReversed()), q.rows),
    () => reply(recover(4, ask, 0), []),
    () => recover(1, () => ({ need: [2], value: true })),
    () => least(q, [], [1, 1, 0, 1], () => true),
    () => least(q, [1, 1], [1, 1, 1, 1], () => true),
    () =>
      verify(2, (x) => ({ need: [], value: x.length ? x[0] : 0 }), [
        { top: [0], value: 0, need: [] },
        { top: [1], value: 1, need: [] },
      ]),
  ];
  for (const attempt of checks) {
    invariant.throws(attempt);
  }
  invariant.ok(verify(4, ask, q.rows));
  return checks.length;
}
if (import.meta.main) {
  console.log(JSON.stringify({ matrix: exhaustive(), faults: faults() }));
}
