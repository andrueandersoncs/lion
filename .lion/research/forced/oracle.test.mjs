import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { decisions, disclosure, observe, oracle } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

beforeAll(() => {
  const { metrics, strategy, joint, zero } = oracle();
  expect(metrics).toEqual({ exhaustive: true, coupled: true, zero: true });
  // For k worlds sharing a label, each action survives 2^k masks.
  // Exactly one mask tuple admits both. Two labels have either a 3/0
  // split (two assignments) or a 2/1 split (six assignments).
  const success = 2 * 15 + 6 * 7 * 3;
  const unique = 2 * 14 + 6 * 6 * 2;
  expect(strategy).toMatchObject({
    tested: 512,
    none: 512 - success,
    unique,
    ambiguous: success - unique,
    uninhabited: 2 * 64,
    spuriousTies: 2 * 14,
    conflict: 8 * 3 ** 3 - success,
  });
  expect(joint.product).toBe(16);
  expect(joint.pair).toEqual({
    rows: [0, 3],
    best: [1, 2],
    single: 0,
    minimum: 1,
    product: false,
  });
  // If any bit cannot flip alone, fixing the other three suffices.
  // Requiring all four is equivalent to permitting every single flip.
  expect(joint.minima[4]).toBe(2 ** 11);
  expect(joint.gaps[4]).toBe(0);
  expect(joint.largestGap).toBe(3);
  expect(zero.rows.at(-1).bodies).toEqual([
    { value: 0, calls: ["read"] },
    { value: 0, calls: ["read", "fallback"] },
  ]);
});

const world = Arbitrary.all([
  Arbitrary.schema(int(0, 1)),
  Arbitrary.schema(int(0, 3)),
]);
it.prop(
  "choosing per world works only if actions agree on indistinguishable replies",
  { worlds: Arbitrary.array(world, { maxLength: 7 }) },
  ({ worlds }) => {
    const masks = [[], [0], [1], [0, 1]];
    const results = new Set();
    const plans = worlds.reduce(
      (paths, [, m]) => paths.flatMap((xs) => masks[m].map((a) => [...xs, a])),
      [[]]
    );
    for (const path of plans) {
      const pair = [null, null];
      worlds.forEach(([r], i) => {
        pair[r] = path[i];
      });
      if (worlds.every(([r], i) => pair[r] === path[i])) {
        results.add(JSON.stringify(pair));
      }
    }
    const { plans: actual, total } = decisions(worlds);
    expect(actual.map((p) => JSON.stringify(p)).sort()).toEqual(
      [...results].sort()
    );
    const visible = new Set(worlds.map(([r]) => r));
    expect(total).toBe(actual.length * 2 ** (2 - visible.size));
    expect(decisions([...worlds].reverse().concat(worlds)).plans).toEqual(
      actual
    );
  },
  options
);

const nums = Array.from({ length: 16 }, (_, i) => i);
const digits = (n) => n.toString(2).padStart(4, "0").split("");
it.prop(
  "projection on retained positions singles out precisely the original assignment",
  { mask: int(0, 65_535), original: int(0, 15) },
  ({ mask, original }) => {
    const rows = nums.filter((n) => n === original || mask & (1 << n));
    const reference = digits(original);
    const strings = rows.map(digits);
    const alternatives = strings.filter((x) =>
      x.some((b, i) => b !== reference[i])
    );
    const unique = nums.filter((held) => {
      const disclosed = digits(held);
      const project = (row) =>
        row.filter((_, i) => disclosed[i] === "1").join("");
      return alternatives.every((x) => project(x) !== project(reference));
    });
    const width = (x) => digits(x).filter((b) => b === "1").length;
    const minimum = Math.min(...unique.map(width));
    const single = alternatives.filter(
      (x) => x.filter((b, i) => b !== reference[i]).length === 1
    ).length;
    const product = nums.every(
      (n) =>
        rows.includes(n) ||
        digits(n).some((b, i) => strings.every((x) => x[i] !== b))
    );
    const expected = {
      single,
      minimum,
      product,
      best: unique.filter((n) => width(n) === minimum),
    };
    expect(disclosure(rows, original)).toEqual(expected);
    expect(disclosure(rows.map((n) => n ^ original))).toEqual(expected);
  },
  options
);

it.prop(
  "a visible fallback distinguishes equal typed results and can fail on zero",
  { value: int(1, 65_535), negative: Schema.Boolean },
  ({ value, negative }) => {
    const n = negative ? -value : value;
    const failure = new Error(String(n));
    const fault = () => {
      throw failure;
    };
    for (const x of [undefined, null, n]) {
      expect(observe(x, 0, () => n)).toEqual(observe(x, 1, () => n));
    }
    expect(observe(0, 0, fault)).toEqual({ value: 0, calls: ["read"] });
    expect(() => observe(0, 1, fault)).toThrow(failure);
    expect(observe(0, 0, () => 0).value).toBe(observe(0, 1, () => 0).value);
  },
  options
);
