import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { direct } from "./direct.mjs";
import { replay } from "./replay.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const op = Schema.Literals([
  "===",
  "!==",
  "<",
  ">",
  "<=",
  ">=",
  "in",
  "instanceof",
  "&&",
  "||",
  "??",
]);

it.prop(
  "nested decisions agree with JavaScript and fail at each observed read and hook",
  {
    left: op,
    right: op,
    join: op,
    invert: Schema.Boolean,
    side: Schema.Boolean,
  },
  ({ left, right, join, invert, side }) => {
    const x = `($0 ${left} $1)`;
    const y = `($1 ${right} $0)`;
    const test = `${invert ? "!" : ""}(${x} ${join} ${y})`;
    const source = `${test} ? ${side ? x : y} : ($2 ? $0 : $2)`;
    const result = replay({ varied: source, nested: "$0 && ($0 in $1)" });
    expect(result.definitions).toBe(2);
    expect(result.normal).toBeGreaterThan(0);
    expect(result.nativeTypeErrors).toBeGreaterThan(0);
    expect(result.injected).toBe(result.reads + result.hooks);
    expect(result.repeated).toBeGreaterThan(0);
    expect(result.skipped).toBeGreaterThan(0);
    expect(result.hooks).toBeGreaterThan(0);
    expect(result.controls).toEqual({ eager: true, memo: true, capture: true });
  },
  options
);

it.prop(
  "the caller can move a decision and change the second reply or fail at that exact read",
  {
    enter: Schema.Boolean,
    again: Schema.Boolean,
    faultAt: Schema.Literals([0, 1, 2, 3]),
    swap: Schema.Boolean,
  },
  ({ enter, again, faultAt, swap }) => {
    const run = direct(swap ? "$0 && (!$1 ? $2 : $0)" : "$0 && ($1 ? $0 : $2)");
    const trace = [];
    const token = {};
    const error = {};
    const path = enter ? [0, 1, again ? 0 : 2] : [0];
    const read = (i) => {
      trace.push(i);
      if (trace.length === faultAt) {
        throw error;
      }
      return [enter || -0, again, token][trace.length - 1];
    };
    if (faultAt && faultAt <= path.length) {
      let caught;
      try {
        run(read);
      } catch (e) {
        caught = e;
      }
      expect(caught).toBe(error);
      expect(trace).toEqual(path.slice(0, faultAt));
    } else {
      expect(run(read)).toBe(enter ? token : -0);
      expect(trace).toEqual(path);
    }
  },
  options
);

it.prop(
  "reject non-grammar syntax even in a delayed arm and require grouping across ??",
  {
    bad: Schema.Literals([
      "x",
      "$00",
      "$2",
      "$9007199254740992",
      "\\u00240",
      "$0()",
      "$0!",
      "$0++",
      "$0 => $0",
      "$0 == $0",
      "$0 = $0",
      "$0; $0",
      "$0\n$0",
      "$0 /* tag */",
      "$0 ? $0",
      "!()",
      "$0 as never",
      "true",
      "($0, $0)",
      "$0.toString",
      "($0)($0)",
    ]),
    connector: Schema.Literals(["||", "&&"]),
    index: Schema.Int,
  },
  ({ bad, connector, index }) => {
    const mixed = `$0 ${connector} $1`;
    for (const wrong of [
      `$0 ? $0 : (${bad})`,
      `${mixed} ?? $0`,
      `$0 ?? ${mixed}`,
    ]) {
      expect(() => direct(wrong)).toThrow(SyntaxError);
      expect(() => replay({ invalid: wrong })).toThrow(SyntaxError);
    }
    expect(direct(`(${mixed}) ?? $0`)(() => index)).toBe(index);
    expect(direct(`$0 ?? (${mixed})`)(() => index)).toBe(index);
  },
  options
);
