import { isDeepStrictEqual as same } from "node:util";
import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { groups } from "../breadth/groups.mjs";
import { cases, controls, oracle } from "./held.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const bits = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 63 }));
const prices = Schema.Tuple(
  Array.from({ length: 6 }, () => Schema.NullOr(Schema.Literals([0, 1, 2, 3])))
);
const masks = Array.from({ length: 64 }, (_, i) => i);
const ids = (m) => [0, 1, 2, 3, 4, 5].filter((i) => m & (1 << i));
const answers = [];
beforeAll(() => {
  const fixtures = cases();
  expect(fixtures.map(({ cost, best }) => [cost, best.length])).toEqual([
    [3, 2],
    [2, 3],
    [0, 16],
    [4, 1],
    [1, 1],
    [7, 1],
    [7, 1],
    [0, 1],
    [null, 0],
    [null, 0],
    [null, 0],
  ]);
  expect(controls(evalLionSync)).toMatchObject({
    hidden: true,
    coupled: true,
    prices: [4, 3],
    worlds: 64,
    mismatches: [],
  });
  const { answer } = groups(evalLionSync, fixtures[0].source);
  for (const m of masks) {
    answers[m] = answer(ids(m));
  }
});

it.prop(
  "every cheapest set agrees with shortest edit paths to the public display",
  { start: bits, target: bits, add: prices, drop: prices },
  ({ start, target, add, drop }) => {
    // Relax all permitted one-edit transitions. A repeated toggle pair can
    // always be erased, so a cheapest route takes at most six transitions.
    const distance = masks.map((m) =>
      m === start ? 0 : Number.POSITIVE_INFINITY
    );
    for (let step = 0; step < 6; step++) {
      const prev = distance.slice();
      for (const m of masks) {
        for (let i = 0; i < 6; i++) {
          const bit = 1 << i;
          const fee = m & bit ? drop[i] : add[i];
          if (fee !== null) {
            distance[m ^ bit] = Math.min(distance[m ^ bit], prev[m] + fee);
          }
        }
      }
    }
    const feasible = masks.filter(
      (m) => Number.isFinite(distance[m]) && same(answers[m], answers[target])
    );
    const price = Math.min(...feasible.map((m) => distance[m]));
    const result = oracle(ids(start), add, drop, answers[target]);
    expect(result.cost).toEqual(feasible.length ? price : null);
    expect(result.best).toEqual(
      feasible.filter((m) => distance[m] === price).map(ids)
    );
  },
  { arbitrary: { runs } }
);
