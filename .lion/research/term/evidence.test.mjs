import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { evalLionSync as source } from "../../../packages/core/src/index.ts";
import { disequality, evidence, heads, probe } from "./evidence.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const truth = {
  not: [true, true, false, false],
  was: [false, false, true, true],
  and: [false, false, false, true],
  or: [false, true, true, true],
  implies: [true, true, false, true],
};
const rewritten = { not: "implies", and: "not", or: "implies", implies: "or" };
const built = evidence();
const fresh = evidence(source);

it.prop(
  "the actual existential proof tells equal-answer rewrites apart on open arguments",
  {
    name: Schema.Literals(heads),
    i: int(0, 1024),
    j: int(0, 1024),
    k: int(0, 1024),
  },
  ({ name, i, j, k }) => {
    const left = `left${i}`,
      right = `right${j}`,
      v = `?u${k}`;
    const row = probe(name, v, left, right);
    expect(row.native.head).toBe(name);
    expect(row.rewrite.head).toBe(rewritten[name] ?? left);
    expect(row.conditional.head).toBe(name === "or" ? right : null);
    const unary = name === "not" || name === "was";
    expect(row.native.value).toEqual([
      name,
      [left, v],
      ...(unary ? [] : [[right, v]]),
    ]);
    for (const side of [row.native, row.rewrite, row.conditional]) {
      expect(side.truth).toEqual(truth[name]);
      expect(side.query).toEqual(truth[name][0] ? [{}] : []);
    }
    expect(row.dataRejected).toBe(true);
    expect(built.cases[name]).toEqual(fresh.cases[name]);
    expect(built.metrics.heads).toBe(true);
  },
  options
);

it.prop(
  "disequality computes the explicit negated equality goal even though its quoted source differs",
  {
    n: int(-100_000, 100_000),
  },
  ({ n }) => {
    const { native, expansion, changed } = disequality(n);
    expect(native.syntax).not.toEqual(expansion.syntax);
    expect(native.observed).toEqual(expansion.observed);
    expect(native.observed.goal).toEqual(["not", ["=", "?x", n]]);
    expect(native.observed.proof).toMatchObject({
      proved: false,
      counterexample: { "?x": n },
    });
    expect(native.observed.query).toHaveLength(2);
    expect(native.observed.query).toEqual(
      expect.arrayContaining([{ x: n - 1 }, { x: n + 1 }])
    );
    expect(changed.observed.query).toEqual([{ x: n }]);
    expect(changed.observed.proof.proved).toBe(true);
    expect(built.positive).toEqual(fresh.positive);
  },
  options
);
