import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { firstIs, inspect, order } from "./order.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const n = Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }));

beforeAll(() => {
  const result = order();
  expect(result.metrics).toEqual({ binding: true, inclusion: true });
  expect(result.controls).toBe(true);
  expect(result.observed).toBe(true);
  expect(result.missedWitness).toEqual(["b", "unionAB", "meetBA"]);
  expect(result.missedCounterexample).toEqual(["a", "unionBA", "meetAB"]);
});

it.prop(
  "a union retains the final equal representation and an intersection uses its first listable source",
  {
    n,
    reverse: Schema.Boolean,
    unary: Schema.Boolean,
    union: Schema.Boolean,
    repeat: Schema.Boolean,
  },
  ({ n, reverse, unary, union, repeat }) => {
    const key = `k${n}`;
    const a = { [key]: n, other: 1 },
      b = { other: 1, [key]: n };
    const [first, last] = reverse ? [b, a] : [a, b];
    const parts = repeat ? [first, last, first] : [first, last];
    const shape = unary
      ? first
      : [union ? "schema/anyOf" : "schema/allOf", ...parts];
    const selected = unary || !union ? first : parts.at(-1);
    const row = inspect(shape, firstIs(key), [a, b], true);
    expect(row.supplied.map((v) => [v.member, v.filtered])).toEqual([
      [true, true],
      [true, false],
    ]);
    expect(row.listed).toEqual([Object.keys(selected)]);
    expect(row.assuming).toEqual([[{ v: a }], []]);
    expect(row.binding).toEqual(selected === a ? [{ v: a }] : []);
    expect(row.inclusion).toBe(selected === a);
    expect(row.some.result.proved).toBe(selected === a);
    expect(row.universal).toEqual(selected === a ? [{}] : []);
    expect(row.all.valid).toBe(selected === a);
    if (selected === a) {
      expect(row.all.result.proof.exhaustion.checkedCases).toBe(1);
    } else {
      expect(Object.keys(row.all.result.counterexample["?v"])).toEqual(
        Object.keys(b)
      );
    }
  },
  options
);

it.prop(
  "differing values restore both observations and a structural test gives order-independent truth on equal values",
  {
    n,
    reverse: Schema.Boolean,
    distinct: Schema.Boolean,
    accept: Schema.Boolean,
  },
  ({ n, reverse, distinct, accept }) => {
    const a = { a: n, b: 0 },
      b = { b: distinct ? 1 : 0, a: n };
    const shape = reverse ? ["schema/anyOf", b, a] : ["schema/anyOf", a, b];
    const predicate = distinct
      ? firstIs("a")
      : ["lambda", ["r"], ["=", "r", ["quote", accept ? a : { a: n, b: 1 }]]];
    const row = inspect(shape, predicate, [a, b]);
    expect(row.listed).toHaveLength(distinct ? 2 : 1);
    expect(row.binding).toHaveLength(distinct || accept ? 1 : 0);
    expect(row.inclusion).toBe(!distinct && accept);
    expect(row.supplied.map((r) => r.filtered)).toEqual(
      distinct ? [true, false] : [accept, accept]
    );
  },
  options
);
