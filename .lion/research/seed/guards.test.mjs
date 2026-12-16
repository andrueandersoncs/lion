import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { compare, examples, guards } from "./guards.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
let samples;

beforeAll(() => {
  const { metrics, counts, sites, bypassed, synthetic } = guards();
  expect(metrics).toEqual({
    truth: true,
    trace: true,
    tree: true,
    concrete: true,
    rare: true,
  });
  expect(counts).toEqual({
    targets: 52,
    stages: 2,
    joins: 673,
    merged: 17,
    bypassed: 2,
    tests: 43,
    sourceNegated: 37,
    leadingNegations: 27,
    deMorganRuns: 5,
    assignments: 160,
    divergent: 1,
    truth: 14,
    trace: 16,
    traceOnly: 2,
    repairedDifferences: 0,
  });
  expect(new Set(sites.map((s) => `${s.target}:${s.line}`)).size).toBe(17);
  expect(sites.filter((s) => s.truth || s.trace).map((s) => s.fn)).toEqual([
    "checkArrayAxiomCertificate",
  ]);
  expect(bypassed.map((s) => s.fn)).toEqual([
    "isLatticeAggregateKind",
    "isFanoutSensitiveAggregateKind",
  ]);
  expect(synthetic.map((s) => [s.cases, s.different, s.trace])).toEqual([
    [8, 2, 4],
    [8, 0, 0],
    [27, 6, 9],
    [27, 0, 0],
  ]);
  samples = examples();
}, 60_000);

it.prop(
  "both generated modules preserve every ordered read after grouping, including the case with unchanged truth",
  { a: int(-100, 100), b: int(-100, 100), c: int(-100, 100) },
  ({ a, b, c }) => {
    const values = [a, b, c],
      bools = values.map((x) => x > 0);
    for (const { run, numeric, control } of samples) {
      const { expected, zero, one, zeroGrouped, oneGrouped } = run(
        numeric ? values : bools
      );
      const first = control ? a > 0 : a <= 0;
      const last = control ? a > 0 && b > 0 : a > 0 || b > 0;
      const trace = [0, ...(first ? [1] : []), ...(last ? [2] : [])];
      expect(expected).toEqual({ value: last && c > 0 ? 1 : null, trace });
      expect(zeroGrouped).toEqual(expected);
      expect(oneGrouped).toEqual(expected);
      expect(zero).toEqual(one);
      expect(zero.value !== expected.value).toBe(!control && a > 0 && c <= 0);
      expect(zero.trace.join() !== trace.join()).toBe(!control && a > 0);
    }
  },
  options
);

it.prop(
  "the checker separates changed grouping from lost, repeated and swapped questions",
  { n: int(2, 6), id: int(0, 10_000), fault: int(0, 2) },
  ({ n, id, fault }) => {
    const keys = Array.from({ length: n }, (_, i) => `q${id}_${i}`);
    const tests = [`!(${keys.join(" || ")})`, "!done"];
    const questions = [
      ["not", ["or", ...keys]],
      ["not", "done"],
    ];
    const total = 2 ** (n + 1);
    const good = compare(questions, tests, `!((${keys.join(" || ")}) && done)`);
    expect(good).toMatchObject({
      assignments: total,
      truth: 0,
      trace: 0,
      repairedDifferences: 0,
    });
    // Any true answer before the final disjunct can suppress the 'done'
    // observation. Exactly half of those suppressed answers change the result.
    const bad = compare(questions, tests, `!(${keys.join(" || ")} && done)`);
    expect(bad).toMatchObject({
      assignments: total,
      truth: total / 2 - 2,
      trace: total - 4,
      traceOnly: total / 2 - 2,
      repairedDifferences: 0,
    });
    const corrupt = [keys.slice(1), [keys[0], ...keys], keys.toReversed()][
      fault
    ];
    expect(() =>
      compare(questions, tests, `!((${corrupt.join(" || ")}) && done)`)
    ).toThrow();
  },
  options
);
