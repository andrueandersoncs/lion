import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import ts from "typescript";
import { elaborate } from "./infer/compile.mjs";
import { declarations, erase } from "./sites.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Expected positive run count");
}
const bool = Arbitrary.schema(Schema.Boolean);
const bits = Arbitrary.array(bool, { minLength: 1, maxLength: 18 });
const options = { arbitrary: { runs } };
const access = (i, use) =>
  [use ? "?.field" : ".field", use ? "?.[0]" : "[0]", use ? "?.()" : "()"][
    i % 3
  ];
it.prop(
  "erase every optional operation and recover on a single constraint vector",
  { use: bits, guess: bits },
  ({ use, guess }) => {
    const text = `const f = x${use.map((b, i) => access(i, b)).join("")};`;
    const erased = erase(text);
    let expected = "const f = x";
    const needed = [];
    const calls = use.map((b, i) => {
      const pos = expected.length,
        op = i % 3 === 0 ? "?" : "?.";
      expected += access(i, false);
      const absent = guess[i % guess.length];
      if (b !== absent) {
        needed.push(i);
      }
      if (b) {
        expect(erased.actual.get(pos)).toEqual(op);
      }
      return { pos, op, absent };
    });
    expect(erased.text).toEqual(`${expected};`);
    const sites = { f: { text: erased.text, calls } };
    expect(elaborate(sites, { f: needed }).f).toEqual(text);
    for (const i of needed) {
      expect(
        elaborate(sites, { f: needed.filter((j) => j !== i) }).f
      ).not.toEqual(text);
    }
    expect(() => elaborate(sites, { f: [0, 0] })).toThrow();
    expect(() => elaborate(sites, { f: [use.length] })).toThrow();
  },
  options
);
it.prop(
  "inversion keeps nested receivers, branch tests and continuations intact",
  { bits },
  ({ bits: values }) => {
    const call = `x${values.map((b, i) => access(i, b)).join("")}`;
    const expr = `if (${call} ? yes : no) run();`;
    const read = (s) =>
      ts.createSourceFile("p.ts", s, ts.ScriptTarget.Latest, true);
    const choices = declarations([read(expr)]);
    expect(choices.length).toEqual(values.filter(Boolean).length + 2);
    for (const {
      variants: [initial, changed],
    } of choices) {
      expect(initial).toEqual(expr);
      expect(read(changed).parseDiagnostics).toEqual([]);
      expect(changed).not.toEqual(initial);
    }
  },
  options
);
