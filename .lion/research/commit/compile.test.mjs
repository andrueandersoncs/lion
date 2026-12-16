import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { expand } from "./compile.mjs";
import { commit, render } from "./law.mjs";
import { migrate } from "./migrate.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const library = { $endNullEqual: { test: "===", exit: "null" } };
const tag = "    $endNullEqual";
const wrap = (text, param = "flag") =>
  `function check(${param}) {\n  if (flag) {\n${text}\n  }\n  return false;\n}`;
it.prop(
  "the first matching guard commits to null at an existing lexical depth",
  {
    size: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 9 })),
    literal: Schema.Literals([
      "flag",
      "null",
      "undefined",
      "true",
      "a === b",
      "get()",
      "'$&'",
      "'$$'",
    ]),
  },
  ({ size, literal }) => {
    const args = Array.from({ length: size }, (_, i) => [literal, String(i)]);
    const original = wrap(
      args
        .map(([x, y]) => `    if (${x} === ${y}) {\n      return null;\n    }`)
        .join("\n")
    );
    const source = wrap(`${tag}(${args.flat().join(", ")});`);
    expect(expand(source, library)).toBe(original);
    if (size > 2) {
      const { programs, definitions } = migrate({ "example.ts": original });
      expect(definitions).toEqual(library);
      expect(programs["example.ts"]).toBe(source);
    }
  },
  options
);
it.prop(
  "specialization refuses grouping changes, unknown roles, shadowed undefined and unaccounted arguments",
  {
    k: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 })),
    suffix: Schema.Literals([
      "...x",
      "x, y",
      "x || y",
      "a ? b : c",
      "x === y",
      "x,",
      "$endNullEqual(a, b)",
      "...args",
      "x /* dropped */",
    ]),
  },
  ({ k, suffix }) => {
    const line = (a) => wrap(`${tag}(${k}, ${a});`);
    expect(() => expand(line(suffix), library)).toThrow();
    expect(() => expand(line("flag"), {})).toThrow();
    expect(() =>
      expand(wrap(`${tag}(${k}, flag);`, "undefined"), library)
    ).toThrow();
    expect(expand(line("flag"), library)).toContain(`if (${k} === flag)`);
  },
  options
);

it.prop(
  "loop transfers have lexical targets and an omitted role cannot select undefined",
  {
    kind: Schema.Literals(["break", "continue"]),
    n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 99 })),
    role: Schema.Literals(["null", "missing", "false"]),
  },
  ({ kind, n, role }) => {
    const defs = { $endLoop: { test: "truth", exit: kind } };
    const call = `  $endLoop(${n});`;
    const outside = `function f() {\n${call}\n}`;
    const nested = `while (true) {\n${outside}\n}`;
    const inside = `while (true) {\n${call}\n}`;
    const selection = `switch (x) {case 1:{\n${call}\n}}`;
    expect(() => expand(outside, defs)).toThrow();
    expect(() => expand(nested, defs)).toThrow();
    expect(expand(inside, defs)).toContain(`${kind};`);
    if (kind === "break") {
      expect(expand(selection, defs)).toContain("break;");
    } else {
      expect(() => expand(selection, defs)).toThrow();
    }
    const absent =
      role === "missing"
        ? { test: "truth" }
        : { test: "truth", exit: JSON.parse(role) };
    let calls = 0;
    const take = () => ++calls;
    expect(() => commit(absent, take, 1, take)).toThrow();
    expect(() => render(absent, ["x"])).toThrow();
    expect(calls).toBe(0);
    expect(
      commit({ test: "truth", exit: "undefined" }, () => true, 1, take)
    ).toEqual({ kind: "return", value: undefined });
  },
  options
);
