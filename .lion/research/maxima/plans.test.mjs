import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { cheapest, plans } from "./plans.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const between = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
// Run each expensive native proposal, proof and replay once. No session
// or live database is reused by the generated cases below.
const { cases, checks, reordered, timing } = plans();
const index = between(0, cases.length - 1);
const lookup = (id) => checks.findIndex((r) => r.id === id);
const price = between(1, 100);
const tag = (xs) => JSON.stringify(xs);

// A positive-price optimum contains one or more hits on each support.
// Select one hit per support. Deduplicating those hits gives the original
// optimum, because removing an unselected element would save its price.
function product(supports, prices) {
  let choices = [[]];
  for (const xs of supports) {
    choices = choices.flatMap((ys) => xs.map((i) => [...ys, i]));
  }
  const amounts = new Map();
  for (const ys of choices) {
    const path = [...new Set(ys)].sort((a, b) => a - b);
    amounts.set(
      tag(path),
      path.reduce((n, i) => n + prices[i], 0)
    );
  }
  const cost = amounts.size ? Math.min(...amounts.values()) : null;
  return {
    cost,
    sets: [...amounts.keys()].filter((k) => amounts.get(k) === cost).sort(),
  };
}
const normalized = ({ cost, sets }) => ({ cost, sets: sets.map(tag).sort() });
it.prop(
  "independent choices of a hit per support recover every native minimum, including no proof and an unconditional proof",
  { index, price, i: between(0, 5), invalid: between(-100, 0) },
  (v) => {
    const row = cases[v.index];
    const { supports, prices, n, path } = row;
    expect(normalized(row)).toEqual(product(supports, prices));
    expect(
      path === null
        ? row.sets.length === 0
        : row.sets.some((xs) => tag(xs) === tag(path))
    ).toBe(true);
    const edits = prices.slice();
    edits[v.i % n] = v.price;
    expect(normalized(cheapest(supports, edits))).toEqual(
      product(supports, edits)
    );
    edits[v.i % n] = v.invalid;
    expect(() => cheapest(supports, edits)).toThrow();
  },
  options
);

it.prop(
  "the committed query selects the first surviving proof and keeps a prior proof only while its own support survives",
  { index, mask: between(0, 63) },
  ({ index, mask }) => {
    const { n, supports } = cases[index];
    const { worlds } = checks[index];
    expect(worlds).toHaveLength(2 ** n);
    const row = worlds[mask % worlds.length];
    const bit = (i) => Boolean(mask & (1 << i));
    const live = supports.filter((xs) => !xs.some(bit));
    expect(row.gone).toEqual([...new Array(n).keys()].filter(bit));
    expect(row.selected).toEqual(live[0] ?? null);
    expect(row.oldValid).toBe(
      Boolean(supports.length && !supports[0].some(bit))
    );
  },
  options
);

it.prop(
  "changing rule order changes the initial explanation but keeps the entire truth table, minimum price and selected plan",
  { pair: between(0, 2), mask: between(0, 15) },
  ({ pair, mask }) => {
    const [a, b] = [
      ["long", "short"],
      ["left", "right"],
      ["disjoint", "reverse"],
    ][pair].map(lookup);
    const one = checks[a].worlds,
      two = checks[b].worlds;
    expect(one[0].selected).not.toEqual(two[0].selected);
    const i = mask % one.length;
    expect(Boolean(one[i].selected)).toBe(Boolean(two[i].selected));
    expect(cases[a]).toEqual({
      ...cases[b],
      supports: cases[b].supports.toReversed(),
    });
    if (pair === 0) {
      expect(one[2]).toEqual({ gone: [1], selected: [0], oldValid: false });
      expect(two[2]).toEqual({ gone: [1], selected: [0], oldValid: true });
    }
  },
  options
);

it.prop(
  "prefix and symbolic plans can select different tied withdrawal sets solely because the action order changed",
  { symbolic: Schema.Boolean, scale: price },
  ({ symbolic, scale }) => {
    const id = symbolic ? "disjoint" : "tie";
    const i = lookup(id);
    const other = reordered.find((r) => r.id === id);
    const { path, cost, sets, prices, supports } = cases[i];
    expect(other.route).toBe(symbolic ? "symbolic" : "prefix");
    expect(other.route).toBe(checks[i].route);
    expect(other.path).toEqual(path.map((k) => other.order[k]));
    expect(other.cost).toBe(cost);
    const second = other.path.toSorted((a, b) => a - b);
    expect(second).not.toEqual(path);
    expect(sets).toContainEqual(second);
    expect(
      cheapest(
        supports,
        prices.map((p) => scale * p)
      )
    ).toEqual({ sets, cost: scale * cost });
  },
  options
);

it.prop(
  "a precomputed proof and a fresh proof use different validation contexts during both insertion and withdrawal",
  { insert: Schema.Boolean, alternative: Schema.Boolean },
  ({ insert, alternative }) => {
    const { before, preview, committed } = timing.find(
      (r) => r.insert === insert && r.alternative === alternative
    );
    expect(preview.answer).toBe(committed.answer);
    expect(preview.answer === before.answer).toBe(alternative);
    expect(preview.live).toBe(committed.live);
    expect(preview.saved).toBe(before.saved);
    expect(committed.saved).toBe(false);
    expect(preview.replacement).toBe(false);
    expect(committed.replacement).toBe(insert || alternative);
    if (insert) {
      expect(preview.live).not.toBe(preview.replacement);
    } else {
      expect(preview.saved).not.toBe(committed.saved);
    }
  },
  options
);
