import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { sum } from "../conflict/language.mjs";
import { direct, pairs, recover, separates } from "./pairs.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const integer = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const family = integer(0, 65_535);
const items = [0, 1, 2, 3];
const sets = Array.from({ length: 16 }, (_, m) =>
  items.filter((i) => m & (1 << i))
);
const decode = (f) => sets.filter((_, i) => f & (1 << i));
const prices = Arbitrary.array(Arbitrary.schema(integer(0, 9)), {
  minLength: 4,
  maxLength: 4,
});

beforeAll(() => {
  const row = pairs();
  expect(row.firstFailure).toBeNull();
  expect(row.metrics).toEqual({ pairs: true, nonlinear: true, zero: true });
  expect(row.counts).toMatchObject({
    pairs: 65_536,
    comparisons: 4_194_304,
    antichains: 20,
    dominates: 39_147,
    separated: 26_389,
    priceEqual: 17_822,
    equalPositiveTies: 17_822,
    equalAllTies: 256,
  });
  expect(row.cells).toMatchObject({
    positive: 2048,
    positiveTied: 330,
    freeLoss: 3956,
  });
});

it.prop(
  "for four ingredients the minimal implication matches all zero-or-one tests and a failure blocks the left",
  { a: family, b: family, prices },
  ({ a, b, prices }) => {
    const left = decode(a),
      right = decode(b),
      witness = separates(left, right);
    const le = (p) => direct(left, p).price <= direct(right, p).price;
    expect(witness === undefined).toBe(
      sets.every((zs) => le(items.map((i) => Number(!zs.includes(i)))))
    );
    if (witness === undefined) {
      expect(le(prices)).toBe(true);
    } else {
      const p = items.map((i) =>
        witness.includes(i) ? 0 : Number.POSITIVE_INFINITY
      );
      expect(direct(left, p)).toEqual({
        price: Number.POSITIVE_INFINITY,
        winners: [],
      });
      expect(direct(right, p).price).toBe(0);
    }
  },
  options
);

it.prop(
  "enlarging minimal winners with free ingredients recovers exactly the offered tied supports, including impossible inputs",
  { a: family, prices, reverse: Schema.Boolean },
  ({ a, prices, reverse }) => {
    const terms = decode(a);
    if (reverse) {
      terms.reverse();
    }
    const p = prices.map((c) => (c === 9 ? Number.POSITIVE_INFINITY : c));
    const expected = direct(terms, p);
    expect(direct(sum(terms), p).price).toBe(expected.price);
    expect(recover(terms, p)).toEqual(expected.winners);
    const positive = prices.map((c) => c + 1);
    const canonical = (xs) => xs.map((row) => row.join(",")).sort();
    expect(canonical(direct(sum(terms), positive).winners)).toEqual(
      canonical(direct(terms, positive).winners)
    );
  },
  options
);

it.prop(
  "a repeated charge reverses the order while the two set projections agree",
  { x: integer(1, 20), gap: integer(1, 20) },
  ({ x, gap }) => {
    const a = [[0, 0, 1]],
      b = [[0, 1, 1]];
    expect(sum(a)).toEqual(sum(b));
    expect(direct(a, [x, x + gap]).price).toBeLessThan(
      direct(b, [x, x + gap]).price
    );
    expect(direct(a, [x + gap, x]).price).toBeGreaterThan(
      direct(b, [x + gap, x]).price
    );
  },
  options
);

it.prop(
  "the finite price sample one and two alone stops separating all supports at four ingredients",
  { gap: integer(1, 20), prices },
  ({ gap, prices }) => {
    const a = [[3]],
      b = [[3], [0, 1, 2]];
    const small = prices.map((n) => 1 + (n % 2));
    expect(direct(a, small)).toEqual(direct(b, small));
    expect(separates(a, b)).toEqual([0, 1, 2]);
    const wide = [1, 1, 1, 3 + gap];
    expect(direct(a, wide).price).toBeGreaterThan(direct(b, wide).price);
  },
  options
);
