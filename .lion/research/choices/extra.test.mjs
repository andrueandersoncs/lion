import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { extra } from "./extra.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const word = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 31 }));
const borders = [0, 1, 2, 3];
const bit = (mask, i) => (mask >> i) & 1;
let outputs;

beforeAll(() => {
  const cube = extra();
  outputs = cube.outputs;
  expect(cube.labels).toHaveLength(5);
  expect(outputs).toHaveLength(32);
  expect(new Set(outputs.map((r) => r.cost)).size).toBe(5);
  expect(outputs[1]).toEqual(outputs[3]);
  expect(outputs[1 ^ 1]).not.toEqual(outputs[3 ^ 1]);
}, 60_000);

it.prop(
  "the verified quote matches the least expensive feasible subset of four adapters",
  { depots: word },
  ({ depots }) => {
    let cost = Number.POSITIVE_INFINITY;
    for (let subset = 0; subset < 16; subset++) {
      const installed = borders.filter((i) => bit(subset, i));
      const feasible = borders.every(
        (i) => installed.includes(i) || bit(depots, i) === bit(depots, i + 1)
      );
      if (feasible) {
        cost = Math.min(cost, installed.length);
      }
    }
    expect(outputs[depots]).toEqual({ cost, verified: true });
  },
  options
);

it.prop(
  "flipping an initial segment reveals one border while exchanging both gauges everywhere preserves all prices",
  { depots: word, changes: word },
  ({ depots, changes }) => {
    const m = depots ^ changes;
    expect(outputs[m]).toEqual(outputs[m ^ 31]);
    for (const i of borders) {
      const prefix = (1 << (i + 1)) - 1;
      const difference = outputs[m ^ prefix].cost - outputs[m].cost;
      expect(difference).toBe(bit(m, i) === bit(m, i + 1) ? 1 : -1);
    }
  },
  options
);
