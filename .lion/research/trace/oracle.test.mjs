import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { native, oracle, tables } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

// Pure assessment tables only. Expand all reachable paths even beyond
// the budget or an earlier optimum. A pruned path and its descendants
// have an earlier, no dearer goal because action costs are positive.
function exhaustive(costs, budget, assess) {
  const full = [];
  function expand(path, price) {
    const row = { path, ...assess(path) };
    full.push({ price, row });
    if (row.state === "open") {
      for (const [i, c] of costs.entries()) {
        if (!path.includes(i)) {
          expand([...path, i], price + c);
        }
      }
    }
  }
  expand([], 0);
  const goal = ({ row }) => row.state === "goal";
  const eligible = full.filter(({ price }, i) =>
    full
      .slice(0, i)
      .filter(goal)
      .every((x) => x.price > price)
  );
  const cut = eligible.length > budget;
  const visits = eligible.slice(0, budget).map((x) => x.row);
  const goals = (cut ? eligible.slice(0, budget) : full).filter(goal);
  const price = goals.length ? Math.min(...goals.map((x) => x.price)) : null;
  const path = goals.find((x) => x.price === price)?.row.path ?? null;
  const result = { cut, price, path, visited: visits.length };
  if (cut) {
    return { result, visits, coverage: null };
  }
  const required = ["root"];
  const visited = [];
  for (const { row, price: cost } of full) {
    const id = ["root", ...row.path].join(",");
    if (row.path.length === 0 || price === null || cost < price) {
      visited.push(id);
    }
    if (row.state === "open") {
      for (const [i, c] of costs.entries()) {
        if (!row.path.includes(i) && (price === null || cost + c < price)) {
          required.push([id, i].join(","));
        }
      }
    }
  }
  invariant.deepEqual([...visited].sort(), [...required].sort());
  return { result, visits, coverage: { required, visited } };
}
function check(costs, budget, assess) {
  const expected = exhaustive(costs, budget, assess);
  invariant.deepEqual(oracle(costs, budget, assess), expected);
  const { result, visits } = expected;
  invariant.deepEqual(native(costs, budget, assess), { result, visits });
  return expected;
}

beforeAll(() => {
  const distinct = new Set();
  let total = 0;
  for (const { costs, budget, assess } of tables()) {
    const tree = [[], [0], [1], [0, 1], [1, 0]].map((p) => assess(p).state);
    invariant(tree.every((s) => ["open", "blocked", "goal"].includes(s)));
    invariant(costs.length === 2 && costs.every((c) => c === 1 || c === 2));
    invariant(Number.isInteger(budget) && budget >= 0 && budget <= 5);
    distinct.add(JSON.stringify([tree, costs, budget]));
    check(costs, budget, assess);
    total++;
  }
  invariant.equal(total, 5832);
  invariant.equal(distinct.size, total);
}, 60_000);

it.prop(
  "the transcript is an ordered prefix of all record-eligible assessments",
  {
    width: int(0, 4),
    prices: Schema.Tuple(Array.from({ length: 4 }, () => int(1, 5))),
    seed: int(0, 65_520),
    budget: int(0, 66),
    open: Schema.Boolean,
  },
  ({ width, prices, seed, budget, open }) => {
    check(prices.slice(0, width), budget, (path) => {
      const code = path.reduce((s, x) => (s * 139 + x + 1) % 65_521, seed);
      const state = open ? "open" : ["open", "blocked", "goal"][code % 3];
      return { state, failed: state === "blocked" ? code : -1 };
    });
  },
  options
);

it.prop(
  "a tied later branch is skipped before the budget test, a cheaper one forces cut",
  { k: int(1, 500) },
  ({ k }) => {
    const assess = (path) => {
      if (path.includes(1)) {
        throw new Error("Unexpected extra assessment");
      }
      return { state: path.length ? "goal" : "open", failed: -1 };
    };
    for (const cut of [false, true]) {
      const price = k + Number(cut);
      const costs = [price, k];
      const { result, visits, coverage } = oracle(costs, 2, assess);
      expect(result).toEqual({ path: [0], price, visited: 2, cut });
      expect(coverage).toEqual(
        cut ? null : { required: ["root"], visited: ["root"] }
      );
      expect(native(costs, 2, assess)).toEqual({ result, visits });
    }
  },
  options
);

it.prop(
  "the empty action domain still requires root evidence, even for a zero-cost goal",
  { budget: int(0, 2), failed: int(0, 500) },
  ({ budget, failed }) => {
    for (const state of ["open", "blocked", "goal"]) {
      const { result, coverage } = check([], budget, () => ({
        state,
        failed: state === "blocked" ? failed : -1,
      }));
      const solved = budget > 0 && state === "goal";
      expect(result).toEqual({
        price: solved ? 0 : null,
        path: solved ? [] : null,
        visited: Math.min(budget, 1),
        cut: budget === 0,
      });
      expect(coverage).toEqual(
        budget ? { required: ["root"], visited: ["root"] } : null
      );
    }
  },
  options
);
