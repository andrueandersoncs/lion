import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import ts from "typescript";
import { compiler } from "../direction/lower.mjs";
import { slots } from "../forced/guards.mjs";
import { locate } from "./align.mjs";
import { candidates } from "./expand.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 40 }));
const parse = (s) =>
  ts.createSourceFile("test.ts", s, ts.ScriptTarget.Latest, true);
it.prop(
  "locate both slots through changes to binding modes and fail closed on missing or exchanged origins",
  { n: index, repeat: Schema.Boolean },
  ({ n, repeat }) => {
    const subject = `v${n}`;
    const s = `if ($binds(${subject})) {if (${subject} === null) return a?.b;}`;
    const lower = compiler(),
      out = lower(s);
    const rows = slots(parse(s));
    const result = locate(s, rows, {}, out);
    expect(result.map((r) => r.offset)).toEqual([
      out.indexOf(`${subject} === null`),
      out.indexOf("?."),
    ]);
    const corrupt = (t) =>
      lower(t).replace("/*origin:0*/", repeat ? "/*origin:1*/" : "");
    expect(() => locate(s, rows, {}, out, corrupt)).toThrow();
    const flip = (t) =>
      lower(t).replace(/origin:(\d)/g, (_, i) => `origin:${1 - Number(i)}`);
    expect(() => locate(s, rows, {}, out, flip)).toThrow();
  },
  options
);
it.prop(
  "truth and falsity reuse the whole left operand once at a test with a rejected reversal",
  {
    n: index,
    op: Schema.Literals(["===", "!=="]),
    rhs: Schema.Literals(["null", "undefined"]),
    cond: Schema.Boolean,
  },
  ({ n, op, rhs, cond }) => {
    const name = "packages/core/src/sample.ts";
    const left = `f${n}(x) ?? g(y)`;
    const test = `((${left}) ${op} ${rhs})`;
    const text = cond ? `const z=${test}?0:1;` : `if (${test}) log();`;
    const at = text.indexOf(test);
    const row = [
      cond ? "expression" : "statement",
      name,
      op,
      at,
      at,
      "rejected",
    ];
    const probes = candidates(name, text, [row]);
    expect(probes).toHaveLength(1);
    expect(probes[0].variants).toEqual([
      text,
      text.replace(test, `!(${test})`),
      text.replace(test, `((${left}))`),
      text.replace(test, `!((${left}))`),
    ]);
    row[5] = "accepted";
    expect(candidates(name, text, [row])).toEqual([]);
  },
  options
);
