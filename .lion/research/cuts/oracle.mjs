import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";
import { ask, derive, search, verify } from "./language.mjs";

const indices = (n) => Array.from({ length: n }, (_, i) => i);
export const subsets = (n) =>
  indices(2 ** n).map((w) => indices(n).filter((i) => w & (1 << i)));
export const tags = (cuts) => cuts.map((xs) => JSON.stringify(xs)).sort();
export function explicit({ supports, prices }) {
  const winners = [];
  let best = null;
  for (const removed of subsets(prices.length)) {
    const active = prices.map((_, i) => !removed.includes(i));
    if (supports.some((group) => group.every((i) => active[i]))) {
      continue;
    }
    let price = 0;
    for (const id of removed) {
      price += prices[id];
    }
    if (best === null || price < best) {
      best = price;
      winners.length = 0;
    }
    if (price === best) {
      winners.push(removed);
    }
  }
  return { price: best, all: winners };
}

// Count actual oracle requests outside the implementation. Check that
// normalization of the presented set is the only difference from the log.
export function recorded(input, external = (xs) => ask(input, xs)) {
  const calls = [];
  const result = derive(input, Number.POSITIVE_INFINITY, (xs) => {
    const before = xs.slice();
    const evidence = external(xs);
    calls.push([
      before,
      evidence === null ? null : [...new Set(evidence)].sort((a, b) => a - b),
    ]);
    return evidence;
  });
  invariant.deepEqual(result.log, calls);
  return result;
}

// The mathematical certificate is independent of the transcript. Claims
// about this implementation's visits also require a faithful execution.
export function inspect(input, result, oracle) {
  try {
    if (!valid(input, result, oracle)) {
      return false;
    }
    const { basis: _, ...record } = result;
    let at = 0;
    const run = search(input.prices, (xs) => {
      const [proposal, reply] = result.log[at++];
      invariant.deepEqual(xs, proposal);
      return reply;
    });
    return at === result.log.length && same(run, record);
  } catch {
    return false;
  }
}
function valid(input, result, oracle) {
  const { all, price } = oracle;
  if (
    result.price !== price ||
    !same(tags(result.cuts), tags(all)) ||
    !verify(input, result)
  ) {
    return false;
  }
  const seen = new Set();
  const asked = new Set();
  for (const [p, answer] of result.log) {
    const key = JSON.stringify(p);
    if (asked.has(key)) {
      return false;
    }
    asked.add(key);
    const kept = input.supports.filter((group) =>
      group.every((f) => !p.includes(f))
    );
    if (answer === null) {
      if (kept.length || !all.some((xs) => same(p, xs))) {
        return false;
      }
    } else {
      const id = JSON.stringify(answer);
      if (
        seen.has(id) ||
        !kept.some((g) => g.every((x) => answer.includes(x)))
      ) {
        return false;
      }
      seen.add(id);
    }
  }
  return (
    asked.size === seen.size + all.length &&
    all.every((xs) => asked.has(JSON.stringify(xs)))
  );
}

function faults(input, result, tests) {
  const again = structuredClone(result);
  const failed = (name, r) => {
    invariant.equal(verify(input, r), false, name);
    tests[name] = (tests[name] ?? 0) + 1;
  };
  for (const k of ["cuts", "price", "learned", "basis", "status"]) {
    const missing = { ...result };
    delete missing[k];
    failed(k, missing);
  }
  again.basis.prices[0]++;
  failed("stale", again);
  failed("unsupported", { ...result, learned: [[]] });
  failed("overcharge", { ...result, price: result.price + 1 });
  failed("duplicate", {
    ...result,
    cuts: result.cuts.concat([result.cuts[0]]),
  });
  for (const i of result.cuts.keys()) {
    const without = result.cuts.toSpliced(i, 1);
    failed("omitted", { ...result, cuts: without });
  }
  if (result.price > 0) {
    failed("lower", { ...result, price: 0, cuts: [[]] });
  }
}

export function small() {
  const groups = subsets(3).slice(1);
  const scores = {
    trials: 0,
    ties: 0,
    answers: 0,
    unknown: 0,
    saved: 0,
    applications: 0,
    distinct: 0,
  };
  const rejections = {},
    calls = {};
  for (const subset of subsets(groups.length)) {
    const supports = subset.map((i) => groups[i]);
    for (const double of subsets(3)) {
      const prices = [0, 1, 2].map((i) => (double.includes(i) ? 2 : 1));
      const input = { supports, prices };
      const oracle = explicit(input);
      const result = recorded(input);
      invariant.ok(inspect(input, result, oracle));
      const n = result.log.length;
      invariant.ok(n <= supports.length + result.cuts.length);
      invariant.equal(n, new Set(result.log.map(([p]) => p.join(","))).size);
      invariant.deepEqual(derive(input, n), result);
      const incomplete = derive(input, n - 1);
      invariant.deepEqual(incomplete, {
        status: "unknown",
        log: result.log.slice(0, -1),
      });
      invariant.equal(verify(input, incomplete), false);
      scores.unknown++;
      scores.trials++;
      scores.ties += Number(result.cuts.length > 1);
      scores.answers += result.cuts.length;
      scores.applications += n;
      scores.distinct += result.learned.length;
      scores.saved += Number(n < 8);
      calls[n] = (calls[n] ?? 0) + 1;
      faults(input, result, rejections);
      for (let j = 0; j < n; ++j) {
        invariant.equal(
          inspect(
            input,
            { ...result, log: result.log.toSpliced(j, 1) },
            oracle
          ),
          false
        );
        rejections.history = (rejections.history ?? 0) + 1;
      }
    }
  }
  const impossible = { supports: [[]], prices: [] };
  const never = derive(impossible),
    already = derive({ supports: [], prices: [] });
  invariant.equal(never.status, "impossible");
  invariant.equal(verify(impossible, never), true);
  invariant.equal(already.price, 0);
  invariant.deepEqual(already.cuts, [[]]);
  const hidden = { supports: [[0, 1]], prices: [1, 2] };
  const observed = derive(hidden),
    wrong = derive({ ...hidden, supports: [[1]] });
  invariant.equal(verify(hidden, { ...wrong, basis: hidden }), false);
  invariant.throws(
    () =>
      derive(hidden, Number.POSITIVE_INFINITY, (xs) =>
        xs.includes(1) ? null : [1]
      ),
    /Unsupported/
  );
  // A valid, more expensive cut can pass local replay. A missing branch
  // at the lower bound cannot justify that amount.
  const overpriced = { ...observed, price: 2, cuts: [[1]] };
  invariant.equal(verify(hidden, overpriced), false);
  return {
    scores,
    rejections,
    calls,
    empty: [never, already],
    hidden: { observed, wrong },
  };
}
if (import.meta.main) {
  console.log(JSON.stringify(small()));
}
