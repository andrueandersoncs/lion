import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { intersection, native, repeated, scalar } from "./native.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const values = Arbitrary.array(Arbitrary.schema(Schema.Literals([1, 2, 3])), {
  maxLength: 5,
});
const arm = Arbitrary.array(Arbitrary.schema(Schema.Boolean), { maxLength: 4 });

beforeAll(() => {
  const result = native();
  expect(result.metrics).toEqual({
    overlap: true,
    disjoint: true,
    limit: true,
    finite: true,
  });
  expect(result.finite).toMatchObject({
    schemas: 128,
    tested: 2176,
    matched: 2176,
    unknown: 0,
    different: 0,
    missing: 0,
    first: {},
    routes: {
      query: 128,
      "schema/fits?": 512,
      "schema/problems": 512,
      "schema/includes?": 1024,
    },
  });
  expect(
    result.duplicate.map((x) => [
      x.occurrences,
      x.distinct,
      x.inclusion === true,
    ])
  ).toEqual([
    [65_535, 16, true],
    [131_071, 17, false],
    [17, 17, true],
  ]);
  expect(
    result.edge.map((x) => [x.occurrences, x.query.length ?? x.query.error])
  ).toEqual([
    [99_999, 5],
    [100_000, 6],
    [100_001, "LogicError"],
  ]);
  expect(result.controls.failures).toEqual([]);
  expect(result.controls.expectedRefusals).toBe(6);
  expect(native(() => undefined).finite.missing).toBe(2176);
  expect(
    native(() => {
      throw new Error("unavailable");
    }).finite.unknown
  ).toBe(2176);
  const wrong = native((form) =>
    form[0] === "query" ? [] : evalLionSync(form)
  );
  expect(wrong.metrics.overlap).toBe(false);
  expect(wrong.metrics.finite).toBe(false);
  // Nonempty unions number 8² - 1. Nonempty intersections number 8² - 3³
  // because disjoint sets can only put each element left, right or nowhere.
  expect(wrong.finite.different).toBe(63 + 37);
  expect(wrong.finite.unknown).toBe(0);
  expect(wrong.finite.missing).toBe(0);
  expect(wrong.finite.sha256).not.toBe(result.finite.sha256);
}, 120_000);

it.prop(
  "finite tests, listings, ordered diagnostics and inclusion respect scalar truth with shuffled and repeated alternatives",
  {
    left: values,
    right: values,
    all: Schema.Boolean,
    index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 16 })),
  },
  ({ left, right, all, index }) => {
    const [form, expected] = [...scalar(left, right, all)][index];
    expect(evalLionSync(form)).toEqual(expected);
  },
  options
);

it.prop(
  "inclusion checks the first complete cover in order and rejects extra candidates of an intersection",
  { left: arm, right: arm },
  ({ left, right }) => {
    const a = [...left.map((x) => (x ? 2 : 1)), 1, 2],
      b = [...right.map((x) => (x ? 2 : 3)), 2, 3];
    const result = intersection(["schema/anyOf", ...a], ["schema/anyOf", ...b]);
    expect(result.query).toEqual([{ v: 2 }]);
    expect(result.counterexample).toBe(false);
    expect(result.visits).toEqual([true, [...new Set(a)]]);
    expect(result.reverse).toEqual([true, [...new Set(b)]]);
  },
  options
);

it.prop(
  "bounded arrays of a repeated zero list every length once under the cap",
  {
    choices: Schema.Literals([1, 2, 3]),
    max: Schema.Literals([0, 1, 2, 3, 4]),
  },
  ({ choices, max }) => {
    const result = repeated(choices, max);
    expect(result.ok).toBe(true);
    expect(result.query.map((x) => x.v.length)).toEqual(
      Array.from({ length: max + 1 }, (_, n) => n)
    );
    expect(result.occurrences).toBe(
      choices === 1 ? max + 1 : (choices ** (max + 1) - 1) / (choices - 1)
    );
  },
  options
);
