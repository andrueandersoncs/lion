import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { ordered } from "../breadth/compare.mjs";
import { endpoints } from "./compare.mjs";
import { cases, oracle } from "./held.mjs";
import { intervals } from "./intervals.mjs";
import offers from "./offers.json";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 240_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const bits = (xs) => xs.reduce((m, i) => m + (1 << i), 0);
const members = (m) => [0, 1, 2, 3, 4, 5].filter((i) => m & (1 << i));
const source = cases()[0].source;
const prepared = intervals(evalLionSync, source);
const price = int(-1, 3);
it.prop(
  "a price certificate covers exactly all cheapest endpoints including forbidden changes and free options",
  {
    from: int(0, 63),
    to: int(0, 63),
    fees: Schema.Array(price).check(
      Schema.isMinLength(12),
      Schema.isMaxLength(12)
    ),
  },
  ({ from, to, fees }) => {
    const values = fees.map((x) => (x < 0 ? null : x));
    const start = members(from),
      target = ordered(source, members(to));
    const add = values.slice(0, 6),
      drop = values.slice(6);
    const request = { start, add, drop, target };
    const opt = oracle(start, add, drop, target);
    const actual = prepared.plan(request);
    expect(actual.cost).toBe(opt.cost);
    expect(endpoints(actual.best)).toEqual(new Set(opt.best.map(bits)));
    expect(prepared.verify(request, actual)).toBe(true);
    actual.request.start = members(from ^ 1);
    expect(prepared.verify(request, actual)).toBe(false);
  },
  options
);
it.prop(
  "the same explanation and possible answers follow from the order on the original rows",
  {
    start: int(0, 63),
    low: int(0, 63),
    high: int(0, 63),
    bias: int(-20, 20),
  },
  ({ start, low, high, bias }) => {
    const data = {
      rule: offers.rule,
      rows: offers.rows.slice(0, 6).map(([p, v]) => [p + bias, v % 3]),
    };
    data.rows = Array.from(
      new Map(data.rows.map((r) => [JSON.stringify(r), r])).values()
    );
    const q = intervals(evalLionSync, data);
    const size = 2 ** data.rows.length;
    const must = low % size,
      may = high % size;
    const expected = new Set();
    for (let i = 0; i < size; i++) {
      if ((must & i) === must && (i & may) === i) {
        expected.add(JSON.stringify(ordered(data, members(i))));
      }
    }
    expect(
      new Set(q.ask(members(must), members(may)).map((x) => JSON.stringify(x)))
    ).toEqual(expected);
    const active = members(start % size);
    const proof = q.explain(active);
    expect(proof.length).toBeGreaterThan(0);
    for (const c of proof) {
      expect(c.answer).toEqual(ordered(data, active));
      const worlds = endpoints([c]);
      expect(worlds.has(bits(active))).toBe(true);
      for (const m of worlds) {
        expect(ordered(data, members(m))).toEqual(c.answer);
      }
    }
    const bad = q.certificate();
    bad.cover.shift();
    expect(q.check(bad)).toBe(false);
  },
  options
);
it.prop(
  "negative, fractional and unsafe costs cannot be certified",
  {
    n: int(1, 500),
    index: int(0, 5),
    field: Schema.Literals(["add", "drop"]),
  },
  ({ n, index, field }) => {
    for (const invalid of [-n, n + 0.5, Number.MAX_SAFE_INTEGER + n]) {
      const req = {
        start: [],
        target: null,
        add: new Array(6).fill(0),
        drop: new Array(6).fill(0),
      };
      req[field][index] = invalid;
      expect(() => prepared.plan(req)).toThrow("Invalid prices");
    }
  },
  options
);
