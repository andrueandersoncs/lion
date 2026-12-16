import invariant from "node:assert/strict";
import { ordered } from "../breadth/compare.mjs";
import { cases, controls } from "./held.mjs";
import { intervals } from "./intervals.mjs";
import { native } from "./native.mjs";
import source from "./offers.json";

const ids = (mask, n) =>
  Array.from({ length: n }, (_, i) => i).filter((i) => mask & (1 << i));
const bits = (xs) => xs.reduce((m, i) => m | (1 << i), 0);
const inside = (m, lo, hi) => (m & lo) === lo && (m & hi) === m;
const cost = (from, to, add, drop) => {
  let price = 0;
  for (let diff = from ^ to; diff; diff &= diff - 1) {
    const i = 31 - Math.clz32(diff & -diff);
    const fee = (to & (1 << i) ? add : drop)[i];
    if (fee === null) {
      return null;
    }
    price += fee;
  }
  return price;
};
export function endpoints(best) {
  const all = new Set();
  for (const { must, may } of best) {
    const lo = bits(must),
      hi = bits(may);
    invariant.ok(inside(lo, lo, hi));
    const free = hi ^ lo;
    let extra = free;
    for (;;) {
      all.add(lo | extra);
      if (!extra) {
        break;
      }
      extra = (extra - 1) & free;
    }
  }
  return all;
}
function stale(q) {
  const c = q.certificate();
  invariant.ok(q.check(c));
  const edits = [
    (a) => a.cover.pop(),
    (a) => a.cover[1].must.pop(),
    (a) => a.cover[1].answer[0]++,
    (a) => a.cover[1].may.push(1),
    (a) => a.cover[1].may.pop(),
    (a) => (a.rule[1][1][0] = "aggregate/argMax"),
  ];
  for (const f of edits) {
    const b = structuredClone(c);
    f(b);
    invariant.ok(!q.check(b));
  }
  const a = q.plan(source.request);
  invariant.ok(q.verify(source.request, a));
  const errors = [
    (p) => p.request.start.pop(),
    (p) => p.request.add[4]++,
    (p) => (p.request.drop[1] = null),
    (p) => p.rows.reverse(),
    (p) => p.best.pop(),
    (p) => p.best[0].must.pop(),
    (p) => p.best[0].may.push(1),
    (p) => p.cost--,
    (p) => (p.rule[1][1][0] = "aggregate/argMax"),
  ];
  for (const f of errors) {
    const b = structuredClone(a);
    f(b);
    invariant.ok(!q.verify(source.request, b));
  }
  invariant.throws(
    () => q.plan({ ...source.request, extra: [] }),
    /Unsupported/
  );
  return edits.length + errors.length + 1;
}
function audit(run, q) {
  const n = source.rows.length;
  const worlds = Array.from({ length: 1 << n }, (_, m) => ids(m, n));
  const labels = worlds.map((xs, i) =>
    JSON.stringify(i ? ordered(source, xs) : null)
  );
  const answers = [...new Set(labels)];
  const targets = answers.map((x) => JSON.parse(x));
  let partial = 0;
  for (const [index, xs] of worlds.entries()) {
    invariant.deepEqual(q.ask(xs, xs), [JSON.parse(labels[index])]);
    const proof = q.explain(xs);
    invariant.ok(proof.length);
    for (const interval of proof) {
      invariant.equal(JSON.stringify(interval.answer), labels[index]);
    }
    for (let lower = index; ; lower = (lower - 1) & index) {
      const expected = new Set();
      for (let j = index; ; j = (j - 1) & index) {
        if ((j & lower) === lower) {
          expected.add(labels[j]);
        }
        if (j === 0) {
          break;
        }
      }
      const actual = q.ask(worlds[lower], xs);
      invariant.deepEqual(
        new Set(actual.map((v) => JSON.stringify(v))),
        expected
      );
      partial++;
      if (lower === 0) {
        break;
      }
    }
  }
  invariant.deepEqual(q.ask([0], []), []);
  const trials = [];
  for (const mode of ["directional", "free", "restricted"]) {
    const add = [];
    const drop = [];
    for (let i = 0; i < n; i++) {
      add[i] =
        mode === "restricted" && i % 3 === 0
          ? null
          : mode === "free"
            ? i % 2
            : 1 + ((i * 2) % 5);
      drop[i] =
        mode === "restricted" && i % 3 === 1
          ? null
          : mode === "free"
            ? i % 3
            : 1 + ((i * 3) % 7);
    }
    let possible = 0,
      tied = 0,
      plans = 0,
      largest = 0;
    for (const [s, start] of worlds.entries()) {
      const table = new Map(
        answers.map((a) => [a, { price: null, ends: new Set() }])
      );
      for (let t = 0; t < worlds.length; t++) {
        const row = table.get(labels[t]);
        const bill = cost(s, t, add, drop);
        if (bill === null) {
          continue;
        }
        if (row.price === null || bill < row.price) {
          row.price = bill;
          row.ends.clear();
        }
        if (bill === row.price) {
          row.ends.add(t);
        }
      }
      for (const [j, target] of targets.entries()) {
        const expected = table.get(answers[j]);
        const request = { start, target, add, drop };
        const p = q.plan(request);
        invariant.equal(p.cost, expected.price);
        invariant.deepEqual(endpoints(p.best), expected.ends);
        if (p.cost !== null) {
          possible++;
        }
        if (expected.ends.size > 1) {
          tied++;
        }
        largest = Math.max(largest, expected.ends.size);
        plans++;
      }
    }
    trials.push({ mode, plans, possible, tied, largest });
  }
  const corpus = cases();
  const results = corpus.map(({ source: s, cost: price, best, ...request }) => {
    const other = intervals(run, s);
    const actual = other.plan(request);
    invariant.equal(actual.cost, price);
    invariant.deepEqual(endpoints(actual.best), new Set(best.map(bits)));
    return { price, ends: best.length };
  });
  return {
    calls: q.calls,
    intervals: q.certificate().cover.length,
    worlds: worlds.length,
    answers: answers.length,
    partial,
    trials,
    results,
    controls: controls(run),
  };
}
export function compare({ evalLionSync, createSession }) {
  const q = intervals(evalLionSync, source);
  const rejected = stale(q);
  const observed = audit(evalLionSync, q);
  const direct = native(createSession);
  for (const { start, costs, target, price, optimum, ends } of direct.cases) {
    const request = {
      start: ids(start, costs.length),
      add: costs,
      drop: costs,
      target,
    };
    const p = q.plan(request);
    invariant.equal(p.cost, optimum);
    invariant.deepEqual(endpoints(p.best), new Set(ends));
    invariant.equal(price ?? null, p.cost);
  }
  return { observed, direct, rejected };
}
if (import.meta.main) {
  console.log(JSON.stringify(compare(await import("@lionlang/core"))));
}
