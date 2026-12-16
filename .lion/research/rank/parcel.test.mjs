import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { check } from "./check.mjs";
import { parcel } from "./parcel.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid runs");
}
const options = { arbitrary: { runs } };
const s = Schema.Literals(["clear", "silent", "missing"]),
  h = Schema.Literals(["clear", "active", "loop"]),
  power = Schema.Literals([0, 1, 2, 3]);
function expected(sensor, hold, mask) {
  if (!mask || sensor !== "clear" || hold === "active") {
    return -1;
  }
  return hold === "clear" ? 1 : 0;
}
function compare(sensor, hold, power) {
  const x = parcel(sensor, hold, power);
  expect(x.names).toHaveLength(x.p.length);
  expect(x.status).toBe(expected(sensor, hold, power));
  expect(x.validProof).toBe(true);
  expect(x.options).toEqual(
    sensor !== "clear" || hold !== "clear" ? [] : power ? [0] : [1, 2]
  );
  expect(x.plan).toEqual(
    x.status === 1
      ? {
          depth: 1,
          trees: [
            [
              0,
              [
                [0, [-1, []]],
                [1, [-2, []]],
              ],
            ],
          ],
        }
      : null
  );
}
beforeAll(() => {
  for (const sensor of ["clear", "silent", "missing"]) {
    for (const hold of ["clear", "active", "loop"]) {
      for (const p of [0, 1, 2, 3]) {
        compare(sensor, hold, p);
      }
    }
  }
});
it.prop(
  "an authorized route needs a public distinction and a settled hold",
  { s, h, power },
  ({ s, h, power }) => compare(s, h, power),
  options
);
it.prop(
  "a one-row lie never licenses a proposed action",
  { s, h, power },
  ({ s, h, power }) => {
    const x = parcel(s, h, power, true);
    expect(x.validProof).toBe(false);
    expect(x.plan).toBeNull();
  },
  options
);
it.prop(
  "a fact withdrawal invalidates the older proof even when another permit suffices",
  { s, h, power },
  ({ s, h, power }) => {
    const x = parcel(s, h, power),
      y = parcel(s, h, power ^ 1);
    expect(check(y.p, x.offered)).toBe(false);
  },
  options
);
