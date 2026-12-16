import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { compare, diagrams } from "./diagrams.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 90_000 };
const price = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }));
const fixed = (t, n) =>
  Arbitrary.array(Arbitrary.schema(t), { minLength: n, maxLength: n });

beforeAll(() => {
  const r = diagrams();
  expect(r.failed).toEqual([]);
  expect(r.metrics).toEqual({ diagrams: true, skipped: true, tie: true });
  expect(r.counts.tested).toBe(256 * 8);
  expect(r.counts.assignments).toBe(256 * 8 * 8);
  expect(r.counts.tied).toBe(330);
  expect(r.counts.lowWrong).toBe(218);
  expect(r.counts.freeChanged).toBe(1247);
  expect(r.plans.greedy).toEqual({
    path: [2],
    normalCheck: { error: "Incorrect optimum" },
    lowCheck: 2,
  });
  expect(r.zero.visited).toEqual([
    { error: "Missing edit cost" },
    { error: "Unpriced decision" },
  ]);
});

it.prop(
  "arbitrary five-variable functions preserve the exact minimum and every tied model",
  { table: fixed(Schema.Boolean, 32), costs: fixed(price, 5) },
  ({ table, costs }) => {
    const { expected, actual, low, tie, free, skips } = compare(table, costs);
    expect(actual).toEqual(expected);
    expect(tie.winners).toHaveLength(Math.min(1, actual.winners.length));
    for (const m of tie.winners) {
      expect(actual.winners).toContain(m);
    }
    for (const m of actual.winners) {
      expect(free.winners).toContain(m);
    }
    expect(free.winners.length > actual.winners.length).toBe(skips.length > 0);
    if (expected.bound === null) {
      expect(low).toEqual(expected);
    } else {
      expect(low.bound).toBeGreaterThanOrEqual(expected.bound);
      expect(low.winners.length).toBeGreaterThan(0);
      for (const m of low.winners) {
        expect(table[m]).toBe(true);
        expect(costs.reduce((sum, c, i) => sum + ((m >> i) & 1) * c, 0)).toBe(
          low.bound
        );
      }
    }
  },
  options
);

it.prop(
  "the shared feasible-low fault agrees on an overpriced edit while a lost tie preserves only price",
  { p: price, delta: price, extra: price },
  ({ p, delta, extra }) => {
    // Models 1, 4 and 6. Model 4 is feasible without edit 0. Model 6
    // can conceal the cheaper model after the winner cut excludes 4.
    const table = Array.from({ length: 8 }, (_, i) => [1, 4, 6].includes(i));
    const { actual, low } = compare(table, [p, extra, p + delta]);
    expect(actual).toEqual({ bound: p, winners: [1] });
    expect(low).toEqual({ bound: p + delta, winners: [4] });
    const tie = compare(table, [p, extra, p]);
    expect(tie.actual).toEqual({ bound: p, winners: [1, 4] });
    expect(tie.tie).toEqual({ bound: p, winners: [4] });
  },
  options
);

it.prop(
  "a price-positive skipped bit cannot be present in any winner",
  {
    bit: Schema.Literals([0, 1, 2, 3]),
    costs: fixed(price, 4),
    small: fixed(Schema.Boolean, 8),
  },
  ({ bit, costs, small }) => {
    const table = Array.from(
      { length: 16 },
      (_, m) => small[(m & ((1 << bit) - 1)) | ((m >> (bit + 1)) << bit)]
    );
    const { expected, actual, free } = compare(table, costs);
    expect(actual).toEqual(expected);
    for (const m of actual.winners) {
      expect(m & (1 << bit)).toBe(0);
      expect(free.winners).toContain(m | (1 << bit));
    }
    expect(actual.winners.length > 0).toBe(small.includes(true));
  },
  options
);
