import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { compare, law } from "./law.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const original = int(7);
const family = int(255);
const assignments = Array.from({ length: 8 }, (_, i) => i);
const rows = (mask, base) =>
  assignments.filter((x) => x === base || mask & (1 << x));

beforeAll(() => {
  const summary = law();
  expect(summary.tested).toBe(3 ** 7);
  expect(summary.disclosures).toBe(8 * 3 ** 7);
  expect(summary.proper).toBe(3 ** 7 - 2 ** 7);
  expect(summary.lost).toBeGreaterThan(summary.raised);
  expect(summary.single.isolatedRaised).toBeGreaterThan(0);
  expect(summary.single.isolatedRaised).toBeLessThan(summary.single.isolated);
  expect(summary.rejected).toBe(8);
});

it.prop(
  "recovery is unique completion of the partial assignment, including nonzero originals",
  { original, first: family, extra: family },
  ({ original: base, first, extra }) => {
    const old = rows(first, base);
    const more = rows(first | extra, base);
    const { before, after } = compare(old, more, base);
    const fix = (h) => assignments.filter((x) => (x & h) === (base & h));
    for (const [set, answer] of [
      [old, before],
      [more, after],
    ]) {
      const works = assignments.filter(
        (h) => fix(h).filter((x) => set.includes(x)).length === 1
      );
      expect(answer.works).toEqual(works);
      expect(answer.mandatory).toEqual(
        [1, 2, 4].filter((i) => works.every((h) => h & i))
      );
    }
    const move = (xs) => xs.map((x) => x ^ base).reverse();
    const translated = compare(move(old), move(more));
    expect(translated.before).toEqual(before);
    expect(translated.after).toEqual(after);
  },
  options
);

it.prop(
  "with any fixed price table, a rise is exactly the loss of every old minimizer",
  {
    original,
    first: family,
    extra: family,
    prices: Arbitrary.array(Arbitrary.schema(int(6)), {
      minLength: 8,
      maxLength: 8,
    }),
  },
  ({ original: base, first, extra, prices }) => {
    const old = rows(first, base);
    const more = rows(first | extra, base);
    const { before, after } = compare(old, more, base);
    const price = (x) => prices[x];
    const low = Math.min(...before.works.map(price));
    const high = Math.min(...after.works.map(price));
    const winners = before.works.filter((h) => price(h) === low);
    expect(high).toBeGreaterThanOrEqual(low);
    expect(high > low).toBe(
      winners.every((h) =>
        more.some((x) => x !== base && (h & x) === (h & base))
      )
    );
  },
  options
);

it.prop(
  "one extra coordinate flip discards exactly the disclosures omitting it",
  { original, first: family, index: int(2) },
  ({ original: base, first, index }) => {
    const site = 2 ** index;
    const rival = base ^ site;
    const old = rows(first, base).filter((x) => x !== rival);
    const more = [...old, rival];
    const { before, after, extra } = compare(old, more, base);
    expect(extra).toEqual([site]);
    expect(after.works).toEqual(before.works.filter((h) => h & site));
    expect(after.minimum).toBeLessThanOrEqual(before.minimum + 1);
    expect(() => compare(more, old, base)).toThrow();
    expect(() =>
      compare(
        old,
        more.filter((x) => x !== base),
        base
      )
    ).toThrow();
  },
  options
);
