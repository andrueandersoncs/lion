import { expect, it } from "@effect/vitest";
import { createDatabase, evalLionSync, safeStdlib } from "@lionlang/core";
import { runWithMetrics } from "@lionlang/core/evaluation";
import { Effect, Schema } from "effect";
import { beforeAll } from "vitest";
import { controls } from "./cases.mjs";
import { fixture, publicLimit } from "./public.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
let f, calls;
beforeAll(async () => {
  const report = await publicLimit();
  expect(report.order).toEqual(["native", "candidate"]);
  expect(report.separated).toBe(true);
  expect(report.path).toEqual(["0", "1", "3"]);
  expect(report.cost).toBe(3);
  calls = report.calls;
  f = fixture({ createDatabase, evalLionSync }, controls().recursion);
  for (const [name, expr] of Object.entries(f.expressions)) {
    const { value, metrics } = Effect.runSync(
      runWithMetrics(expr, safeStdlib, { database: f.database })
    );
    const c = calls[name];
    expect(c.separated).toBe(true);
    expect(c.op).toBe(expr[0]);
    expect(c.steps[0]).toBe(metrics.steps);
    expect(value).toEqual(f.values[name]);
    expect(c.boundary).toHaveLength(4);
    for (const { cap, results } of c.boundary) {
      expect(results.map((x) => x.ok)).toEqual(c.steps.map((n) => cap >= n));
      if (results[0].ok) {
        expect(f.evaluate(expr, { maxSteps: cap })).toEqual(value);
      } else {
        expect(() => f.evaluate(expr, { maxSteps: cap })).toThrow(
          expect.objectContaining({
            _tag: "ResourceLimitError",
            limit: "steps",
            limitValue: cap,
            actual: results[0].actual,
          })
        );
      }
    }
  }
});

// The native command shares an outer counter with the preceding expressions.
// There are only 72 distinct (command, prefix, cap) tuples. Cache each exact
// result after executing the full installed planner once on the same database.
const seen = new Map();
it.prop(
  "one more ordinary call can exhaust the remaining planning budget",
  {
    name: Schema.Literals(["make", "verify", "replay"]),
    n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 })),
    slack: Schema.Literals([-1, 0, 1]),
  },
  ({ name, n, slack }) => {
    const expr = [
      "begin",
      ...Array.from({ length: n }, () => ["number/add", 1, 1]),
      f.expressions[name],
    ];
    const need = calls[name].steps[0] + n;
    const cap = need + slack;
    const key = JSON.stringify([name, n, cap]);
    if (!seen.has(key)) {
      try {
        seen.set(key, { value: f.evaluate(expr, { maxSteps: cap }) });
      } catch (e) {
        seen.set(key, { failure: e });
      }
    }
    if (slack < 0) {
      expect(seen.get(key).failure).toMatchObject({
        _tag: "ResourceLimitError",
        limit: "steps",
        limitValue: cap,
        actual: need,
      });
    } else {
      expect(seen.get(key).value).toEqual(f.values[name]);
    }
  },
  options
);
