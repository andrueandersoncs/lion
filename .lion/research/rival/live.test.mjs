import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { evalLionSync } from "../../../packages/core/src/index.ts";
import { sample } from "./live.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
// Run both isolated cores once over all bounded inputs. The test worker's
// unmodified evaluator independently checks the native copy.
const inputs = Array.from({ length: 33 }, (_, i) => i - 16);
const table = sample(
  inputs.map((n) => ({
    order: ["value/compare", 0, n],
    sorted: ["array/sort", ["quote", [0, n]]],
    number: ["value/compare", n, true],
    text: ["value/compare", ["quote", "a".repeat(Math.abs(n))], true],
  }))
);
const index = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: inputs.length - 1 })
);

it.prop(
  "a falsity check places zero before every negative integer in the table",
  { index },
  ({ index }) => {
    const n = inputs[index];
    const { native, rival, program } = table[index];
    expect(evalLionSync(program)).toEqual(native);
    expect(native.order).toBe(n === 0 ? 0 : -Math.sign(n));
    expect(native.sorted).toEqual([0, n].sort((x, y) => x - y));
    expect(rival.order).toBe(n === 0 ? 0 : -1);
    expect(rival.sorted).toEqual([0, n]);
  },
  options
);

it.prop(
  "only zero and the empty string reverse their order relative to true in these families",
  { index, key: Schema.Literals(["number", "text"]) },
  ({ index, key }) => {
    const { native, rival } = table[index];
    expect(native[key]).toBe(1);
    expect(rival[key]).toBe(inputs[index] === 0 ? -1 : 1);
  },
  options
);
