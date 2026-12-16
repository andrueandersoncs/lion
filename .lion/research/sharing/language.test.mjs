import { runInThisContext } from "node:vm";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compiler } from "./language.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs <= 0) {
  throw new RangeError("LION_RUNS");
}
const options = { arbitrary: { runs, size: 24 } };
const index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));
const compile = compiler({
  $askAny: "$0 === $1 || $0 === $2",
  $askAll: "$0 && $1",
  $askNot: "!$0",
});
it.prop(
  "caller reads are repeated on demand in either the guard or a named value",
  { x: index, y: index },
  ({ x, y }) => {
    const first = `$askAny(next(),${x},${y})`;
    const earlier = `(next)=>{if(${first}) return true;return false;}`;
    const later = `(next)=>{const found=${first};return found;}`;
    const expected = `next() === ${x} || next() === ${y}`;
    for (const raw of [earlier, later]) {
      const code = compile(raw);
      expect(code).toBe(raw.replace(first, expected));
      let i = 0;
      const result = runInThisContext(code)(() => i++);
      expect([result, i]).toEqual([x === 0 || y === 1, x === 0 ? 1 : 2]);
    }
  },
  options
);
it.prop(
  "reject an operator which rebinds the argument or crosses a use, preserve explicit parentheses",
  { n: index },
  ({ n }) => {
    const x = `x${n}`;
    expect(() => compile(`$askNot(${x} && y)`)).toThrow(/Changed scope/);
    expect(() => compile(`!$askAll(${x},y)`)).toThrow(/Changed scope/);
    expect(compile(`$askNot((${x} && y))`)).toBe(`!(${x} && y)`);
    expect(() => compile(`$askAny(${x},y)`)).toThrow(/Bad application/);
    expect(() => compile(`$askAll(${x},...items)`)).toThrow(/spread/);
    expect(() => compile(`$askAll(${x},$askAll(y,z))`)).toThrow(/Unexpanded/);
    expect(() => compiler({ $askBad: `$0 && ${x}` })).toThrow();
  },
  options
);
it.prop(
  "a definition cannot acquire a binder after validation",
  { n: index },
  ({ n }) => {
    const name = `x${n}`;
    const library = { $askPair: "$0 || $1" };
    const stable = compiler(library);
    library.$askPair = "(($0) => $1)($0)";
    expect(stable(`const answer=$askPair(${name},${name});`)).toBe(
      `const answer=${name} || ${name};`
    );
  },
  options
);
