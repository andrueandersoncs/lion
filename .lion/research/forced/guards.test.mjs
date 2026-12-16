import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import ts from "typescript";
import { mapping, slots } from "./guards.mjs";
import { resolve } from "./screen.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const depth = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 }));
const parse = (text) =>
  ts.createSourceFile("test.ts", text, ts.ScriptTarget.Latest, true);
const library = { $askA: "$0 === $1 || $2 === $3" };
it.prop(
  "a predicate costs one independently of its expression and named arguments retain source identity",
  {
    n: depth,
    op: Schema.Literals(["===", "!==", "&&", "||", "instanceof", ">="]),
    key: Schema.Boolean,
  },
  ({ n, op, key }) => {
    const left = key ? "part?.[x]" : "part?.x";
    const test = `${"(".repeat(n)}$askA(${left}, a, data?.(0), b)${")".repeat(n)}`;
    const input = `if (${test}) { return (x ${op} y) ? (a ? b : c) : d }`;
    const root = parse(input);
    const { out, position } = mapping(root, library);
    const match = out.indexOf("if (") + 4;
    const got = slots(root).map(({ kind, at, op }) => [
      kind,
      position.get(at),
      op,
    ]);
    expect(got).toEqual([
      ["statement", match, "use"],
      [key ? "element" : "member", out.indexOf("?."), "QuestionDotToken"],
      ["call", out.lastIndexOf("?."), "QuestionDotToken"],
      ["expression", out.indexOf("(x "), op],
    ]);
    expect(out).toContain(`${left} === a || data?.(0) === b`);
  },
  options
);
it.prop(
  "an uncertain original, missing alignment and an accepted reversal have distinct consequences",
  { n: depth, first: Schema.Boolean, last: Schema.Boolean },
  ({ n, first, last }) => {
    const row = {
      file: "packages/core/src/sample.ts",
      kind: "statement",
      op: "!",
      at: n,
      offset: n,
    };
    const result = [
      "statement",
      "src/sample.ts",
      n,
      first ? [1] : [],
      last ? [2] : [],
    ];
    const { status } = resolve(
      [row, { ...row, at: n + 1, offset: null }],
      [result]
    );
    expect(status).toEqual({
      accepted: Number(!(first || last)),
      rejected: Number(!first && last),
      unknown: 1 + Number(first),
    });
    expect(() => resolve([row, row], [result])).toThrow();
    expect(() => resolve([row], [])).toThrow();
    expect(() => resolve([row], [result, result])).toThrow();
  },
  options
);
it.prop(
  "changed argument order and duplicate template reads fail closed",
  { n: depth, repeat: Schema.Boolean },
  ({ n, repeat }) => {
    const tree = parse(`if ($askA(x${n},a,b,c)) return 0`);
    const lib = {
      $askA: repeat ? "$0 === $1 || $0 === $3" : "$0 === $1 || $3 === $2",
    };
    expect(() => mapping(tree, lib)).toThrow();
  },
  options
);
