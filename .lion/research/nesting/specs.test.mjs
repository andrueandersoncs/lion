import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { inventory } from "../implicit/inventory.mjs";
import { lion } from "../match/census.mjs";
import { audit, regions } from "./specs.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const files = inventory().specs;
const inputs = Object.entries(files);
const full = [false, true].map((strict) => regions(files, strict));
const verified = full.map((result) => audit(files, result));

it.prop(
  "both audited partitions agree with the earlier execution census in each file",
  { file: int(0, inputs.length - 1), strict: Schema.Boolean },
  ({ file, strict }) => {
    const [name, text] = inputs[file];
    const spec = JSON.parse(text);
    const code = [
      ...spec.functions.map((f) => f.body),
      ...(spec.constants ?? []).map((c) => c.value),
    ];
    const row = lion(["begin", ...code]);
    const local = regions({ [name]: text }, strict);
    expect(verified).toEqual([true, true]);
    expect(local.counts).toEqual({ ...row.control, ...row.relation });
    expect(local.held).toBe(row.control["cond cases"] ?? 0);
    const all = full[Number(strict)];
    const prefix = regions(Object.fromEntries(inputs.slice(0, file)), strict);
    for (const level of ["expression", "statement", "body"]) {
      expect(local[level].flat().length + local.held).toBe(row.total);
      const start = prefix[level].length;
      expect(all[level].slice(start, start + local[level].length)).toEqual(
        local[level]
      );
    }
  },
  options
);

const sample = (body, strict, constants = []) =>
  regions(
    {
      example: JSON.stringify({
        functions: [{ body }],
        constants,
        theorems: [{ goal: ["not", true] }],
      }),
    },
    strict
  );

it.prop(
  "a deferred operand starts its own group without splitting the outer operation",
  {
    op: Schema.Literals(["and", "or", "boolean/xor"]),
    get: Schema.Literals(["array/at", "object/get", "array/find"]),
    strict: Schema.Boolean,
    fallback: Schema.Boolean,
  },
  ({ op, get, strict, fallback }) => {
    const leaf = ["=", 0, 0];
    const test = ["if", leaf, ["not", false], ["quote", leaf]];
    const body = [
      op,
      [get, { key: test }, "key", ...(fallback ? [true] : [])],
      leaf,
    ];
    const outer = [`lion:${op}`, ...(fallback ? [`lion:${get} fallback`] : [])];
    const eq = "lion:=";
    const no = "lion:not";
    const inside = strict ? [[eq], [no]] : [["lion:if", eq, no]];
    const whole = [[...outer, ...inside.flat(), eq]];
    const row = lion(body);
    expect(sample(body, strict)).toEqual({
      expression: [[...outer, eq], ...inside],
      statement: whole,
      body: whole,
      held: Number(strict),
      counts: { ...row.control, ...row.relation },
    });
  },
  options
);

it.prop(
  "each definition, guard and arm has a separate statement even for identical tests",
  { size: int(1, 8), bind: Schema.Literals(["lambda", "forall", "exists"]) },
  ({ size, bind }) => {
    const check = ["not", ["=", "x", 0]];
    const arm = [bind, ["and", "or"], ["opaque", check, check]];
    const clauses = new Array(size).fill([check, arm]);
    const term = [
      "begin",
      ["define", "x", check],
      ["cond", ...clauses, ["else", check]],
    ];
    const word = ["lion:not", "lion:="];
    const statements = [
      word,
      ...clauses.flatMap(() => [word, [...word, ...word]]),
      word,
    ];
    const result = sample(term, false, [{ value: check }]);
    expect(result.held).toBe(size * (bind === "lambda" ? 1 : 2));
    expect(result.expression).toEqual(new Array(3 * size + 3).fill(word));
    expect(result.statement).toEqual([...statements, word]);
    expect(result.body).toEqual([statements.flat(), word]);
  },
  options
);
