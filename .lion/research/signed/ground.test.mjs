import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { compileGround, ground } from "./ground.mjs";
import { native, programs } from "./native.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

let cases;
beforeAll(() => {
  const data = native();
  expect(data.issues).toEqual([]);
  cases = [...programs(data.rows)];
  expect(cases).toHaveLength(6144);
  expect(
    new Set(cases.map(({ program }) => JSON.stringify(program))).size
  ).toBe(6144);
  for (const { program, expected } of cases) {
    expect(ground(program)).toStrictEqual(expected);
  }
}, 60_000);

it.prop(
  "every witness query has the same verdict when the sole relation is renamed and its constants translated",
  {
    id: int(0, 6143),
    delta: int(-100, 100),
    name: Schema.Literals(["p", "renamed", "constructor", "toString"]),
  },
  ({ id, delta, name }) => {
    const { program, expected } = cases[id];
    const rename = (x) => {
      if (!Array.isArray(x)) {
        return x === "r" ? name : x;
      }
      if (x[0] === "r") {
        return [name, x[1] + delta];
      }
      return x.map(rename);
    };
    const changed = rename(program);
    expect(ground(changed)).toStrictEqual(expected);
    expect(evalLionSync(changed)).toStrictEqual(expected);
  },
  options
);

const clauses = Arbitrary.array(
  Arbitrary.all([
    Arbitrary.schema(int(0, 3)),
    Arbitrary.array(Arbitrary.schema(int(-4, 3)), {
      minLength: 1,
      maxLength: 3,
    }),
  ]),
  { maxLength: 6 }
);

it.prop(
  "mixed signed ground conjunctions on two predicates agree with the installed interpreter",
  {
    clauses,
    facts: int(0, 15),
    ask: int(-4, 3),
    either: Schema.Boolean,
    value: Schema.Literals([
      false,
      true,
      null,
      42.5,
      "a",
      "?v",
      "r",
      "array/map",
    ]),
  },
  ({ clauses, facts, ask, either, value }) => {
    const atom = (i) => [i % 2 ? "s" : "r", i >> 1, ["quote", value]];
    const literal = (i) => (i < 0 ? ["not", atom(~i)] : atom(i));
    const present = [0, 1, 2, 3].filter((i) => facts & (1 << i)).map(atom);
    const goal = either ? ["or", literal(ask), literal(~ask)] : literal(ask);
    const program = [
      "begin",
      ["relation", "r", ["id", "tag"]],
      ["relation", "s", ["id", "tag"]],
      ...(present.length ? [["fact", ...present]] : []),
      ...clauses.map(([i, body]) => ["rule", atom(i), ...body.map(literal)]),
      ["query", goal],
    ];
    expect(ground(program)).toStrictEqual(evalLionSync(program));
  },
  options
);

it.prop(
  "intern only mentioned tuples, irrespective of the number of fixed facts, and reject unsupported syntax before use",
  { i: int(33, 110), extra: Schema.Boolean },
  ({ i, extra }) => {
    const base = [
      "begin",
      ["relation", "r", ["x"]],
      ["fact", ...Array.from({ length: i }, (_, at) => ["r", at])],
    ];
    const a = ["r", extra ? i : 0];
    const program = [...base, ["query", a]];
    expect(compileGround(program).basis).toMatchObject({
      inputs: [],
      atoms: i + Number(extra),
    });
    expect(ground(program)).toStrictEqual(extra ? [] : [{}]);
    for (const bad of [
      ["query", ["r", "?x"]],
      ["query", ["r", {}]],
      ["query", ["r", ["f", 1]]],
      ["query", ["r", 1, 2]],
      ["query", ["missing", 1]],
      ["query", ["or", a, ["not", ["r", i + 1]]]],
      ["query", a, {}],
      ["why", a],
      ["query", ["not", a, a]],
    ]) {
      expect(() => ground([...base, bad])).toThrow(/Unsupported ground/);
    }
    for (const form of [
      ["rule", a],
      ["fact"],
      ["rule", a, ["not", a, a]],
      ["relation", "r", ["x"]],
    ]) {
      expect(() => ground([...base, form, ["query", a]])).toThrow(
        /Unsupported ground/
      );
    }
  },
  options
);
