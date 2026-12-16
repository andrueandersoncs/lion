import invariant from "node:assert/strict";
import { isDeepStrictEqual as same } from "node:util";

// Depot, handling fee, free pallets. A depot can offer several contracts.
// Publish only the cheapest depot and the one with greatest capacity.
const rows = [
  [17, 2, 8],
  [17, 8, 2],
  [31, 5, 5],
  [42, 1, 1],
  [53, 9, 9],
  [26, 5, 5],
];
const rule = [
  "rule",
  [
    "winners",
    ["aggregate/argMin", ["array/make", "?fee", "?depot"]],
    ["aggregate/argMax", ["array/make", "?space", "?depot"]],
  ],
  ["offer", "?depot", "?fee", "?space"],
];
const source = { rows, rule };
const indices = rows.map((_, i) => i);
const subsets = Array.from({ length: 1 << rows.length }, (_, m) =>
  indices.filter((i) => m & (1 << i))
);

// Exhaustive reference. Compute the two raw extrema before resolving ties.
export function winners(ids) {
  if (!ids.length) {
    return null;
  }
  const selected = ids.map((i) => rows[i]);
  const depot = (col, key) =>
    Math.min(
      ...selected.filter((row) => row[col] === key).map((row) => row[0])
    );
  return [
    depot(1, Math.min(...selected.map((r) => r[1]))),
    depot(2, Math.max(...selected.map((r) => r[2]))),
  ];
}

export function oracle(start, add, drop, target) {
  let cost = null;
  const best = [];
  for (const end of subsets) {
    if (!same(winners(end), target)) {
      continue;
    }
    const prices = indices
      .filter((i) => start.includes(i) !== end.includes(i))
      .map((i) => (end.includes(i) ? add[i] : drop[i]));
    if (prices.includes(null)) {
      continue;
    }
    const bill = prices.reduce((a, b) => a + b, 0);
    if (cost === null || bill < cost) {
      best.length = 0;
      cost = bill;
    }
    if (bill === cost) {
      best.push(end);
    }
  }
  return structuredClone({ source, start, add, drop, target, cost, best });
}

export function cases() {
  const add = [3, 1, 4, 2, 2, 4],
    drop = [1, 3, 2, 4, 3, 1];
  const locked = indices.map(() => null);
  return [
    // Tied paid repairs, then a free edit that can be optional or essential.
    oracle([2], add, drop, [17, 17]),
    oracle([2], [2, 0, null, null, null, null], drop, [17, 17]),
    oracle(indices, locked, [0, 0, 0, null, null, 0], [42, 53]),
    oracle([], add, drop, [42, 53]),
    oracle([2, 5], add, drop, [31, 31]),
    oracle([3], add, drop, [17, 53]),
    oracle([1, 3], add, drop, null),
    oracle([], add, drop, null),
    oracle([1], add, locked, null),
    oracle([], locked, drop, [17, 17]),
    oracle([], add, drop, [53, 42]),
  ];
}

const offer = (i) => ["offer", ...rows[i]];
const base = [
  "begin",
  ["relation", "offer", ["depot", "fee", "space"]],
  ["relation", "winners", ["cheap", "large"]],
  rule,
];
const read = ["query", ["winners", "?cheap", "?large"]];
const quote = (x) => ["quote", x];
export function controls(evalLionSync) {
  function answer(program) {
    const found = evalLionSync([...program, read]);
    invariant.ok(found.length <= 1);
    return found.length ? [found[0].cheap, found[0].large] : null;
  }
  const mismatches = subsets.filter(
    (ids) =>
      !same(
        answer(ids.length ? [...base, ["fact", ...ids.map(offer)]] : base),
        winners(ids)
      )
  );
  const pair = [0, 1].map((i) =>
    evalLionSync([
      ...base,
      ["fact", offer(i)],
      {
        before: read,
        after: ["assuming", ["fact", offer(2)], read],
        restored: read,
      },
    ])
  );
  const unchanged = [{ cheap: 17, large: 17 }],
    changed = [{ cheap: 31, large: 31 }];
  const hidden =
    pair.every(
      (r) => same(r.before, unchanged) && same(r.restored, unchanged)
    ) &&
    same(pair[0].after, unchanged) &&
    same(pair[1].after, changed);
  // A competing contract needs two permits. Each alone is harmless.
  const permits = [[], [0], [1], [0, 1]].map((ids) =>
    answer([
      ...base,
      ["relation", "permit", ["code"]],
      ["rule", offer(2), ["permit", 0], ["permit", 1]],
      ["fact", offer(1), ...ids.map((id) => ["permit", id])],
    ])
  );
  // The bundle opens two offers in one action. It costs less than the sum.
  const separate = [3, 4].map((i) => ({
    id: `open-${i}`,
    cost: 2,
    edit: ["fact", offer(i)],
  }));
  const joint = { id: "bundle", cost: 3, edit: ["fact", ["package", 1]] };
  const prices = [separate, [...separate, joint]].map((actions) => {
    const req = quote({
      actions,
      preserve: [],
      budget: 32,
      goal: ["winners", 42, 53],
    });
    const result = evalLionSync([
      ...base,
      ["relation", "package", ["id"]],
      ["rule", offer(3), ["package", 1]],
      ["rule", offer(4), ["package", 1]],
      ["define", "plan", ["plan/make-true", req]],
      { plan: "plan", checked: ["plan/verify?", req, "plan"] },
    ]);
    invariant.equal(result.checked, true);
    invariant.equal(result.plan.status, "optimal");
    return result.plan.cost;
  });
  const coupled =
    same(permits, [
      [17, 17],
      [17, 17],
      [17, 17],
      [31, 31],
    ]) && same(prices, [4, 3]);
  return {
    hidden,
    coupled,
    pair,
    permits,
    prices,
    worlds: subsets.length,
    mismatches,
  };
}
