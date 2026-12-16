import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { controls, probe } from "./controls.mjs";
import { compile } from "./goal.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const low = Number.MIN_SAFE_INTEGER,
  high = Number.MAX_SAFE_INTEGER;
beforeAll(() => {
  const checked = controls();
  expect(checked).toMatchObject({
    literal: true,
    negative: true,
    ground: { calls: [-1], failures: [] },
    old: { failures: [] },
    full: { failures: [[7]] },
  });
  expect(Object.keys(checked.rejected)).toHaveLength(9);
  expect(probe(high, false).full.failures).toEqual([[high]]);
});

it.prop(
  "a positive caller-only literal above one produces exactly one new counterexample",
  {
    n: Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: high })),
    forall: Schema.Boolean,
  },
  ({ n, forall }) => {
    const { old, full } = probe(n, forall);
    const expected = [low, 0, 1, n];
    if (n < high) {
      expected.push(n + 1);
    }
    expect(old.calls.sort((a, b) => a - b)).toEqual([low, 0, 1]);
    expect(old.failures).toEqual([]);
    expect(full.calls.sort((a, b) => a - b)).toEqual(expected);
    expect(full.failures).toEqual([[n]]);
  },
  options
);

it.prop(
  "a valid call cannot give credit to an unsupported conjunct at any position",
  {
    first: Schema.Boolean,
    n: Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 })),
    op: Schema.Literals(["number/add", "number/subtract", "number/multiply"]),
  },
  ({ first, n, op }) => {
    const term = {
      params: [["n", "number"]],
      returns: "number",
      expr: ["var", 0],
    };
    const fns = [{ name: "quantity", left: term, right: term }];
    const good = ["=", ["quantity", n], n];
    const bad = ["=", [op, ["quantity", n], 1], n];
    expect(compile(good, fns)).toHaveLength(1);
    const goal = first ? ["and", bad, good] : ["and", good, bad];
    expect(() => compile(goal, fns)).toThrow(RangeError);
  },
  options
);
