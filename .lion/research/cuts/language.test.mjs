import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { derive, search, verify } from "./language.mjs";
import { explicit, inspect, recorded, subsets, tags } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const price = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 30 }));
const group = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 65_535 })
);
const fixtures = subsets(4);
const sample = (mask, prices) => ({
  prices,
  supports: fixtures.filter((_, i) => mask & (1 << i)),
});

it.prop(
  "every positive ground question gives every cheapest defeating set, independent of witness order",
  { mask: group, a: price, b: price, c: price, d: price },
  ({ mask, a, b, c, d }) => {
    const input = sample(mask, [a, b, c, d]),
      result = recorded(input),
      oracle = explicit(input);
    expect(inspect(input, result, oracle)).toBe(true);
    const other = derive({ ...input, supports: input.supports.toReversed() });
    expect(tags(other.cuts)).toEqual(tags(result.cuts));
    expect(other.price).toBe(result.price);
    expect(verify(input, structuredClone(result))).toBe(true);
    expect(derive(input, result.log.length - 1).status).toBe("unknown");
    expect(verify(input, derive(input, result.log.length - 1))).toBe(false);
    expect(() => derive(input, -1)).toThrow();
  },
  options
);

it.prop(
  "leaving one successful proposal out or presenting only a more expensive successful one fails the lower bound",
  { fee: price, f: Schema.Boolean },
  ({ fee, f }) => {
    const input = { prices: [fee, fee, fee + 1], supports: [[0, 1, 2]] };
    const result = recorded(input);
    expect(result.cuts).toEqual([[0], [1]]);
    expect(verify(input, { ...result, cuts: [[Number(f)]] })).toBe(false);
    expect(verify(input, { ...result, cuts: [[2]], price: fee + 1 })).toBe(
      false
    );
    expect(verify(input, { ...result, learned: [[0, 1]] })).toBe(false);
    expect(verify({ ...input, prices: [fee, fee, fee + 2] }, result)).toBe(
      false
    );
    expect(verify({ ...input, supports: [[0], [1]] }, result)).toBe(false);
    expect(() => search(input.prices, () => [0])).toThrow();
  },
  options
);

it.prop(
  "a certificate of optimality cannot substantiate an omitted, reordered or fabricated transcript",
  { fee: price, k: Schema.Int },
  ({ fee, k }) => {
    const input = { prices: [fee, fee], supports: [[0, 1]] };
    const c = recorded(input),
      oracle = explicit(input);
    expect(c.log).toHaveLength(3);
    const extra = structuredClone(c.log);
    extra[0][1].push((Math.abs(k) % 10) + 2);
    for (const log of [
      c.log.slice(1),
      c.log.toReversed(),
      extra,
      c.log.concat(c.log.slice(0, 1)),
    ]) {
      expect(verify(input, { ...c, log })).toBe(true);
      expect(inspect(input, { ...c, log }, oracle)).toBe(false);
    }
  },
  options
);

it.prop(
  "valid explanations need not be minimal, so the call bound counts possible explanations, not source rules",
  { a: price, b: price },
  ({ a, b }) => {
    const input = { prices: [a + b + 1, a, b], supports: [[0]] };
    const r = recorded(input, (xs) =>
      xs.includes(0) ? null : [0, ...[1, 2].filter((i) => !xs.includes(i))]
    );
    expect(inspect(input, r, explicit(input))).toBe(true);
    expect(r.cuts).toEqual([[0]]);
    expect(r.log.length).toBe(5);
    expect(recorded(input).log.length).toBe(2);
  },
  options
);

it.prop(
  "the supported domain excludes incomplete cells, zero prices and unsafe total prices",
  { fee: price },
  ({ fee }) => {
    const input = { prices: [fee, fee], supports: [[0, 1]] };
    const good = recorded(input);
    for (const prices of [
      [0, fee],
      [fee, Number.MAX_SAFE_INTEGER],
      new Array(2),
      [fee, fee + 0.5],
    ]) {
      const broken = { ...input, prices };
      expect(() => derive(broken)).toThrow();
      expect(verify(broken, good)).toBe(false);
    }
    expect(() => derive({ ...input, supports: [new Array(2)] })).toThrow();
    expect(() => derive({ ...input, supports: [[0, 2]] })).toThrow();
  },
  options
);
