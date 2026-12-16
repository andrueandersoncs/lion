import { runInThisContext } from "node:vm";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compile, read } from "./language.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs <= 0) {
  throw new RangeError("LION_RUNS");
}
const options = { arbitrary: { runs, size: 24 } };
const index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }));
const links = [
  "===",
  "!==",
  ">=",
  "<=",
  "<",
  ">",
  "in",
  "instanceof",
  "??",
  "&&",
  "||",
];
it.prop(
  "explicit observations stay recoverable with nested branches, group changes and comments",
  { group: Schema.Array(index).check(Schema.isMaxLength(9)), n: index },
  ({ group, n }) => {
    const prefix = n % 2 ? "if(" : "const result=(";
    const suffix = n % 2 ? ") work();" : ");";
    const expr = group.reduce(
      (a, k, i) => `(${a} /*argument*/ ${links[k]} item${i})`,
      "start()"
    );
    const raw = prefix + expr + suffix;
    expect(compile(read(raw))).toBe(raw);
    expect(compile(raw)).toBe(raw);
    expect(() => read(`${raw}x == y;`)).toThrow(/Reserved/);
  },
  options
);

it.prop(
  "moving a neutral question across a binding can change whether the next operation runs",
  { answer: Schema.Boolean, n: index },
  ({ answer, n }) => {
    const term = `a${n}() == b${n}()`;
    const decide = (body) => {
      const calls = [];
      const result = runInThisContext(compile(`(a${n},b${n})=>{${body}}`))(
        () => {
          calls.push(1);
          return answer;
        },
        () => {
          calls.push(2);
          return !answer;
        }
      );
      return [result, calls];
    };
    const first = decide(`if(${term}) return true;return false;`);
    const second = decide(`const tmp=${term};return tmp;`);
    const fixed = decide(`const tmp=${term.replace("==", "&&")};return tmp;`);
    expect(first).toEqual(fixed);
    expect(first[1]).toEqual(answer ? [1, 2] : [1]);
    expect(second).toEqual([answer, [1]]);
  },
  options
);
