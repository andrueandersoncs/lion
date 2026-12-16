import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { expected, held, observe } from "./held.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const bits = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }));
beforeAll(() => {
  const checked = held(evalLionSync);
  expect(checked).toMatchObject({
    join: true,
    independent: true,
    exclusions: true,
    positive: { minimum: 4, nonempty: 175 },
    constrained: { minimum: 5, legal: 192, nonempty: 129 },
    negative: { minimum: 5, legal: 256, nonempty: 193 },
  });
  expect(checked.negative.four.choice).toEqual([
    { cheap: "Reserve", large: "Reserve" },
  ]);
  expect(checked.witness).toHaveLength(4);
});

it.prop(
  "deleting arbitrary nonwinning facts from a positive join preserves the two selected carriers",
  { mask: bits, retain: bits, reverse: Schema.Boolean },
  ({ mask, retain, reverse }) => {
    const full = expected(mask, "positive");
    const [pair] = full.choice;
    const supports = { Arrow: 3, Bay: 12, Cove: 48, Dune: 192 };
    const needed = pair ? supports[pair.cheap] | supports[pair.large] : 0;
    expect(mask & needed).toBe(needed);
    const reduced = (mask & retain) | needed;
    const answer = observe(evalLionSync, reduced, "positive", reverse);
    expect(answer).toEqual(expected(reduced, "positive"));
    expect(answer.choice).toEqual(full.choice);
    expect(answer.bad).toEqual(full.bad);
  },
  { arbitrary: { runs } }
);

it.prop(
  "the quote check and the reserve rule each require a fifth fact to split the award",
  {
    mask: bits,
    reverse: Schema.Boolean,
    mode: Schema.Literals(["constrained", "negative"]),
  },
  ({ mask, reverse, mode }) => {
    const answer = observe(evalLionSync, mask, mode, reverse);
    expect(answer).toEqual(expected(mask, mode));
    expect(answer?.bad.length ?? 0).toBe(Number((mask & 31) === 31));
  },
  { arbitrary: { runs } }
);
