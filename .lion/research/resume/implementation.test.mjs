import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { receipt, validate } from "./checks.mjs";
import { nest } from "./nested.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const upTo = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const tested = receipt();

it.prop(
  "a shallow generated nest reaches exactly the promised final value",
  {
    nesting: upTo(6),
    calls: upTo(8),
    value: Schema.Int,
  },
  ({ nesting, calls, value }) => {
    expect(evalLionSync(nest(nesting, calls, value))).toBe(value);
  },
  options
);

it.prop(
  "only a complete receipt for these two exact packages and these tests counts",
  {
    fault: upTo(8),
    position: upTo(63),
  },
  ({ fault, position }) => {
    const wrong = structuredClone(tested);
    const flip = (s) =>
      s.slice(0, position) +
      (s[position] === "a" ? "b" : "a") +
      s.slice(position + 1);
    const change = [
      () => {
        wrong.inputs.package.sha256 = flip(wrong.inputs.package.sha256);
      },
      () => {
        wrong.inputs.common.sha256 = flip(wrong.inputs.common.sha256);
      },
      () => {
        wrong.inputs.pin.sha256 = wrong.inputs.package.sha256;
      },
      () => {
        wrong.inputs.diff.splice(position % 5, 1);
      },
      () => {
        wrong.suite.tests--;
      },
      () => {
        wrong.typed = false;
      },
      () => {
        wrong.suite.names = flip(wrong.suite.names);
      },
      () => {
        wrong.inputs.support.sha256 = flip(wrong.inputs.support.sha256);
      },
      () => {
        wrong.suite = undefined;
      },
    ];
    change[fault]();
    expect(() => validate(tested.inputs, wrong)).toThrow();
    expect(validate(tested.inputs, tested)).toEqual(tested.suite);
  },
  options
);
