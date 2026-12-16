import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { evalLionSync as run } from "../../../packages/core/src/index.ts";
import { examples, native, trace, universal } from "./native.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const range = (n) => Array.from({ length: n }, (_, i) => i);

it.prop(
  "the predicate can fail on the second pass after a first answer in the same domain",
  { n: int(2, 7), fail: Schema.Boolean },
  ({ n, fail }) => {
    expect(trace(run, n, false, fail)).toEqual({ first: 0, visits: [0, 0] });
    const result = trace(run, n, true, fail);
    expect(result.visits).toEqual([...range(n), ...range(n)]);
    if (fail) {
      expect(result.failure).toEqual("late predicate failure");
    } else {
      expect(result.first).toEqual(0);
    }
  },
  options
);

it.prop(
  "duplicate domain values count once, an empty domain differs from a counterexample",
  { n: int(0, 8), bad: Schema.Boolean },
  ({ n, bad }) => {
    const values = range(n);
    if (bad) {
      values.push(-1);
    }
    const { result, valid } = run(universal([...values, ...values]));
    expect(valid).toEqual(n > 0 && !bad);
    expect(result.proved).toEqual(valid);
    expect(result.vacuous === true).toEqual(!bad && n === 0);
    if (bad) {
      expect(result.counterexample).toEqual({ "?x": -1 });
    }
    if (valid) {
      expect(result.proof.exhaustion.checkedCases).toEqual(n);
    }
  },
  options
);

it.prop(
  "two closed deferred schemas give one refuted branch per ordered pair, including an empty inner listing",
  { a: int(0, 3), b: int(0, 3), reverse: Schema.Boolean },
  ({ a, b, reverse }) => {
    const values = range(a);
    if (reverse) {
      values.reverse();
    }
    const p = examples(values, range(b));
    expect(run(p.all)).toEqual(values.map((x) => ({ x })));
    const { exhaustion, vacuous } = run(p.exhaustion).because[0].but;
    expect(vacuous === true).toEqual(a * b === 0);
    expect(exhaustion?.checkedCases ?? 0).toEqual(a * b);
  },
  options
);

// Run the costly complete boundary comparison once per test module.
const data = await native();
it.prop(
  "the public check for unfinished work runs on entry to the next branch",
  { n: int(2048, 2050), proof: int(0, 1) },
  ({ n, proof }) => {
    const plain = data.direct.find((item) => item.n === n);
    const nested = data.recursive.find((item) => item.a * item.b === n);
    expect(plain.proved).toBe(true);
    expect(plain.valid).toBe(n < 2050);
    expect(plain.assumptions).toBe(Number(n === 2050));
    expect(nested.checked).toBe(plain.checked);
    expect(plain.checked).toBe(n === 2050 ? null : n);
    expect(data.metrics).toEqual({
      drain: true,
      boundary: true,
      vacuity: true,
    });
    const line = data.proofs[proof];
    expect(line).toEqual(data.reversed.proofs[1 - proof]);
    expect(run(["proof/valid?", ["quote", line]])).toBe(true);
    expect(run(["proof/valid?", ["quote", { ...line, steps: [] }]])).toBe(
      false
    );
  },
  options
);
