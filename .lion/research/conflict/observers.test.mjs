import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { compose, observers } from "./observers.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const n = Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }));
const i = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 }));
let sample;

beforeAll(() => {
  sample = observers();
  expect(sample.metrics.order).toBe(true);
  expect(sample.differences).toEqual([]);
  expect(sample.answers).toEqual(sample.predicted);
  expect(sample.detail).toEqual(sample.predictedDetail);
  expect(sample.worlds).toHaveLength(8);
  for (const parts of [
    ...Object.values(sample.answers),
    ...Object.values(sample.detail),
  ]) {
    expect(parts.flat().sort((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
  }
});

it.prop(
  "the first or final representation predicts the composed public observations with both key choices and either structural verdict",
  {
    n,
    kind: Schema.Literals(["fact", "assuming", "anyOf", "allOf"]),
    reverse: Schema.Boolean,
    match: Schema.Boolean,
    first: Schema.Boolean,
  },
  ({ n, kind, reverse, match, first }) => {
    const key = `k${n}`;
    const a = { [key]: n, other: 1 },
      b = { other: 1, [key]: n };
    const [x, y] = reverse ? [b, a] : [a, b];
    const ref = match ? a : { ...a, other: 2 };
    const { actual, expected } = compose(
      kind,
      x,
      y,
      ref,
      first ? key : "other"
    );
    expect(JSON.stringify(actual)).toBe(JSON.stringify(expected));
    expect(actual.equality).toEqual([match]);
    expect(actual.proof[1]).toBe(actual.higher[0]);
    expect(actual.why[0]).toBe(actual.higher[0]);
    expect(() => compose(kind, x, { ...x, other: 2 }, ref, key)).toThrow(
      "Expected equal fields"
    );
  },
  options
);

it.prop(
  "two worlds share an answer exactly when the requested output agrees, including record order",
  {
    i,
    j: i,
    aspect: Schema.Literals(["equality", "keys", "proof", "why", "higher"]),
  },
  ({ i, j, aspect }) => {
    const { answers, worlds } = sample;
    const together = answers[aspect].some(
      (group) => group.includes(i) && group.includes(j)
    );
    const read = (k) => JSON.stringify(worlds[k][aspect]);
    expect(together).toBe(read(i) === read(j));
    const twin = i ^ 1;
    // Structural equality alone misses the disagreement in every other view.
    expect(read(i) === read(twin)).toBe(aspect === "equality");
  },
  options
);
