import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { typescript } from "../match/census.mjs";
import { cover } from "../residual/select.mjs";
import { collect } from "../residual/terms.mjs";
import { confirm, regions } from "./regions.mjs";
import { audit, solve } from "./select.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid runs");
}
const config = { arbitrary: { runs }, timeout: 90_000 };
const n = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 }));
const op = Schema.Literals(["===", "!==", ">", "<=", "instanceof", "in"]);
it.prop(
  "a second comparison inside an opaque operand pays for a separate request even in an identical spelling",
  { a: op, b: op, repetitions: n },
  ({ a, b, repetitions }) => {
    const term = `!((x ${a} f(!(y ${b} z))))`;
    const files = { "nested.ts": `if (${term}) { return; }\n` };
    const profile = regions(files, false);
    const expected = ["ts:!", `ts:${a}`],
      inner = ["ts:!", `ts:${b}`];
    expect(profile.expression).toEqual([expected, inner]);
    expect(profile.statement).toEqual([[...expected, ...inner]]);
    expect(confirm(typescript(files), profile, "ts:")).toEqual([2, 1, 1]);
    const old = cover(collect(files)[0].options, 1);
    expect(old.gain).toBe(1);
    const repeated = regions({
      "ts.ts": files["nested.ts"].repeat(repetitions),
    });
    expect(repeated.expression.length).toBe(2 * repetitions);
    expect(repeated.body).toEqual([
      Array.from({ length: repetitions }, () => [...expected, ...inner]).flat(),
    ]);
  },
  config
);
it.prop(
  "holding ternaries separates the selector from its children but never loses an arm, chain or optional access",
  { a: op, b: op, c: op },
  ({ a, b, c }) => {
    const files = {
      "test.ts": `function f(){return (a?.x ${a} x && b && c) ? (x ${b} y) : (a ${c} b)}`,
    };
    const prior = typescript(files);
    const normal = regions(files),
      strong = regions(files, true);
    expect(confirm(prior, normal, "ts:")).toEqual([2, 1, 1]);
    expect(confirm(prior, strong, "ts:")).toEqual([4, 1, 1]);
    expect(strong.held).toBe(normal.held + 1);
    expect(strong.body[0]).toEqual(normal.body[0].slice(1));
    const fault = structuredClone(strong);
    fault.expression.pop();
    expect(() => confirm(prior, fault, "ts:")).toThrow();
  },
  config
);
it.prop(
  "the independent installed-cost reader rejects reuse of a covered occurrence and an invented label",
  { i: n, op },
  ({ i, op }) => {
    const words = Array.from({ length: i + 3 }, () => ["!", op]);
    const result = solve(words, true);
    expect(audit(words, result)).toBe(words.length + 3);
    const replay = structuredClone(result);
    replay.plan[0].push(...result.plan[0]);
    expect(() => audit(words, replay)).toThrow();
    const fault = structuredClone(words);
    fault[0][1] = "invalid";
    expect(() => audit(fault, result)).toThrow();
    expect(() =>
      audit(words, { ...result, gain: result.gain + 1000 })
    ).toThrow();
  },
  config
);
it.prop(
  "the application count includes nested functions, identical chains join only across direct children",
  { n, join: Schema.Literals(["&&", "||", "??"]) },
  ({ n, join }) => {
    const chain = ["a", "b", "c"].join(join);
    const files = {
      "nested.ts":
        `function f(){const h = () => ${chain}; return a ${join} (${chain});}\n`.repeat(
          n
        ),
    };
    const profile = regions(files);
    expect(confirm(typescript(files), profile, "ts:")).toEqual([
      2 * n,
      2 * n,
      2 * n,
    ]);
    expect(profile.expression.flat()).toHaveLength(3 * n);
  },
  config
);
