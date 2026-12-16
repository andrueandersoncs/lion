import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compare } from "./actual.mjs";
import { binding } from "./binding.mjs";
import { rule } from "./clients.mjs";
import { decision } from "./decision.mjs";
import { examples, identifies } from "./examples.mjs";
import { assignments, legal, only, partitions } from "./partitions.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const index = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 65_535 })
);
const size = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }));
const words = Array.from({ length: 7 }, (_, i) => [...partitions(i)]);
const bits = Array.from({ length: 7 }, (_, i) => assignments(i));
const fields = { n: size, i: index, mask: index, value: index };

it.prop(
  "the criterion agrees with every rival even on repeated, incomplete or contradictory examples",
  fields,
  ({ n, i, mask, value }) => {
    const ps = words[n],
      names = ps[i % ps.length];
    const tests = examples(names).filter((_, j) =>
      Boolean((mask >> (j % 16)) & 1)
    );
    for (const x of [value, mask, i, mask ^ value]) {
      const row = bits[n][x % bits[n].length];
      tests.push({ row, accepted: legal(names, row) });
    }
    expect(identifies(names, tests)).toBe(only(ps, tests).length === 1);
    const [one] = tests;
    expect(
      identifies(names, [...tests, { row: one.row, accepted: !one.accepted }])
    ).toBe(false);
    expect(
      identifies(names, [
        ...examples(names),
        { row: [...one.row, false], accepted: true },
      ])
    ).toBe(false);
  },
  options
);

it.prop(
  "partially supplied rows preserve native occurrences and charges with duplicates and empty relations",
  fields,
  ({ n, i, mask, value }) => {
    const names = words[n][i % words[n].length].map((x) => `p${x}`);
    const known = new Map();
    for (const [j, name] of names.entries()) {
      if ((mask >> j) & 1) {
        known.set(name, Boolean((value >> j) & 1));
      }
    }
    const rows = [mask, value, mask, i]
      .slice(0, value % 5)
      .map((x) => bits[n][x % bits[n].length]);
    const seen = compare(names, known, rows);
    expect(seen.charges.length).toBeGreaterThanOrEqual(seen.results.length);
    const r = binding(names, known, Object.is);
    for (const { slot, answer } of seen.results) {
      const over = new Map([...answer, ["stale", true]]);
      expect(r.check(rows[slot], over)).toBe(false);
      for (const [key, old] of answer) {
        expect(r.check(rows[slot], new Map([...answer, [key, !old]]))).toBe(
          false
        );
      }
    }
    expect(() => r.check(new Array(n + 1).fill(true), known)).toThrow(
      RangeError
    );
  },
  options
);

it.prop(
  "the same assignment gives which events to withdraw under every subset of the three approvals",
  {
    mask: index,
    first: size,
    second: size,
    last: size,
    policy: Schema.Literals(["repeated", "free", "distinct"]),
  },
  ({ mask, first, second, last, policy }) => {
    const cases = [
      [1, 2, 2, 10],
      [1, 1, 1, 20],
      [1, 0, 3, 30],
      [2, 9, 9, 40],
    ].filter((_, i) => (mask >> i) & 1);
    const prices = new Map([
      [10, first + 1],
      [20, second + 1],
      [30, last + 1],
      [40, 1],
    ]);
    const ask = (rows, menu = prices, form = rule(policy)) =>
      decision(form, rows, new Map([["?case", 1]]), menu);
    const allowed = cases.filter(
      ([key, a, b]) =>
        key === 1 &&
        (policy === "free" || (a === b) === (policy === "repeated"))
    );
    const ids = allowed.map((x) => x[3]);
    const answer = ask(cases.toReversed());
    expect(answer.events).toEqual(ids);
    expect(answer.price).toBe(ids.reduce((n, id) => n + prices.get(id), 0));
    expect(answer.first).toBe(ids.at(-1));
    if (ids.length) {
      expect(() => ask([...cases, ...cases])).toThrow(RangeError);
      expect(() => ask(cases, new Map())).toThrow(RangeError);
    }
    expect(() =>
      ask(cases, prices, [...rule(policy).slice(0, 3), ["bad"]])
    ).toThrow(TypeError);
  },
  options
);
