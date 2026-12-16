import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { constants, evaluate, size, source } from "./language.mjs";
import { representatives } from "./orders.mjs";
import { compare } from "./pairs.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 240_000 };
const sample = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 100 }));
const term = (body) => ({
  params: [
    ["a", "number"],
    ["b", "number"],
  ],
  returns: "boolean",
  body,
});
it.prop(
  "preserve every distinction including literal tests and validate every branch of a program",
  { n: sample, m: sample },
  ({ n, m }) => {
    const input = ["number/lessThan", "a", "b"];
    const ordinary = source(term(input));
    const literal = source(term(["and", input, ["not", ["=", "a", n]]]));
    expect(constants(literal)).toEqual([n]);
    const result = compare(ordinary, literal);
    expect(result.first.args[0]).toBe(n);
    expect(evaluate(ordinary, [n, m])).toBe(n < m);
    expect(evaluate(literal, [n, m])).toBe(false);
    for (const dead of [
      ["number/add", "a", n],
      ["number/lessThan", true, "b"],
      ["not", "a"],
      ["number/lessThan", "a", "absent"],
      ["=", n, -0],
    ]) {
      expect(source(term(["cond", [true, input], ["else", dead]]))).toBe(null);
    }
  },
  options
);
it.prop(
  "the independent class count detects repeated, dropped and impossible rows",
  { n: sample },
  ({ n }) => {
    const formula = source(term(["number/greaterThan", "a", n]));
    const types = ["number", "number"];
    const rows = [...representatives(types, [n])];
    expect(BigInt(rows.length)).toBe(size(types, [n]));
    const duplicate = () => [...rows.slice(0, -1), rows[0]];
    expect(() => compare(formula, formula, duplicate)).toThrow(
      "Duplicate class"
    );
    expect(() => compare(formula, formula, () => rows.slice(1))).toThrow(
      "Incomplete enumeration"
    );
    expect(() =>
      compare(formula, formula, () => [[-0, n], ...rows.slice(1)])
    ).toThrow();
  },
  options
);
