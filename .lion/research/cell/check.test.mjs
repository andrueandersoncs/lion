import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { close } from "../term/closure.mjs";
import { at, tests, trial } from "./check.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const n = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65_535 }));
const paths = [...close(["cond"], true).keys()];
it.prop(
  "nested scoped writes can return a non-Boolean payload and preserve its effects",
  { index: n, extra: n, a: n, word: n, fail: n },
  ({ index, extra, a, word, fail }) => {
    const tree = `z${paths[index % paths.length]}${paths[extra % paths.length]}`;
    const values = [null, { left: a, y: [a, 0] }];
    const evalCase = (k) => trial(at(tree, k, true), word, fail % 5, values);
    const baseline = evalCase("reference");
    for (const k of ["cell", "suspended"]) {
      expect(evalCase(k)).toStrictEqual(baseline);
    }
  },
  options
);
it.prop(
  "a repeated label can return a fresh result after a binding",
  { name: Schema.Literals(["x", "y", "z"]), positive: Schema.Boolean },
  ({ name, positive }) => {
    const tree = `${name + name + (positive ? "10" : "01")}0`;
    const run = (mode, remember) => trial(at(tree, mode), 1, 0, [], remember);
    for (const k of tests) {
      expect(run(k, false)).toStrictEqual({
        calls: [name, name],
        result: !positive,
      });
    }
    expect(run("reference", true)).toStrictEqual({
      calls: [name],
      result: positive,
    });
  },
  options
);
it.prop(
  "all Boolean choices preserve callback order and errors on a larger tree",
  { index: n, second: n, third: n, word: n, fail: n },
  ({ index, second, third, word, fail }) => {
    const tree = `x${paths[index % paths.length]}y${paths[second % paths.length]}${paths[third % paths.length]}`;
    const probe = (k) => trial(at(tree, k), word, fail % 5, []);
    const native = probe("reference");
    for (const mode of tests.slice(1)) {
      expect(probe(mode)).toStrictEqual(native);
    }
  },
  options
);
