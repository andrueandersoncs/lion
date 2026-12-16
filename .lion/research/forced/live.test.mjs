import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { sample } from "./live.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
// Reuse three independent core copies across the bounded input table.
const inputs = Array.from({ length: 17 }, (_, i) => i - 8);
const [original, reversed, falsy] = sample(inputs);
const index = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: inputs.length - 1 })
);

it.prop(
  "matching ascending arrays can conceal a skipped comparison with zero",
  { index },
  ({ index }) => {
    const n = inputs[index];
    const sorted = [n, 0].sort((x, y) => x - y);
    const a = original[index],
      b = reversed[index];
    expect(
      evalLionSync(["array/sort", ["quote", [n, 0]], "number/greaterThan"])
    ).toEqual(a.descending);
    expect(a.ascending).toEqual(sorted);
    expect(b.ascending).toEqual(sorted);
    expect(a.calls).toEqual([[0, n]]);
    expect(b.calls).toEqual([]);
    expect(a.descending).toEqual(sorted.toReversed());
    expect(b.descending).toEqual(sorted);
  },
  options
);

it.prop(
  "the falsity default loses the distinction between an omitted comparator and a supplied zero",
  { index },
  ({ index }) => {
    const a = original[index];
    expect(a.omitted).toEqual(a.ascending);
    expect(a.zero).toMatchObject({
      error: "LogicError",
      message: expect.stringContaining("0 is not a function"),
    });
    expect(reversed[index].omitted).toMatchObject({ error: "LogicError" });
    expect(reversed[index].zero).toEqual(a.omitted);
    expect(falsy[index]).toEqual({ ...a, zero: a.omitted });
  },
  options
);
