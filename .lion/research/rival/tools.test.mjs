import { execFileSync } from "node:child_process";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { select, summary } from "./tools.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const n = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 24 }));
const file = "declaration.ts";

beforeAll(() => {
  const r = JSON.parse(
    execFileSync("bun", [".lion/research/rival/tools.mjs"], {
      encoding: "utf8",
    })
  );
  expect(r).toMatchObject({
    files: 24,
    sites: 645,
    identical: true,
    same: true,
  });
  expect(Object.keys(r.dependencies)).toHaveLength(8);
  for (const x of [r, r.seed]) {
    expect(x).toMatchObject({
      serial: 1290,
      originalChecks: 645,
      originalPassed: 645,
      accepted: 435,
      rejected: 210,
      unknown: 0,
      digest:
        "82b4e4adcaee91c8fb1a2d96adc3b09e7603ee04d1a52bf5e071b9bd996e9214",
    });
    for (const table of [x.byOperator, x.byKind]) {
      for (const outcome of ["accepted", "rejected", "unknown"]) {
        expect(
          Object.values(table).reduce((s, j) => s + j[outcome], 0)
        ).toEqual(x[outcome]);
      }
    }
  }
}, 120_000);

it.prop(
  "a paired clone changes the selected access or test, leaving the other occurrences intact",
  {
    size: n,
    variant: Schema.Literals(["call", "member", "element"]),
  },
  ({ size, variant }) => {
    const [tail, required] = {
      element: ["?.[0]", "[0]"],
      call: ["?.()", "()"],
      member: ["?.field", ".field"],
    }[variant];
    const read = `x${tail}`;
    const test = `(${read} !== ${size})`;
    const text = `function f(x) { if (${test}) return ${test} ? ${read} : y; }`;
    const first = text.indexOf(test),
      last = text.lastIndexOf(test);
    const rows = [
      { file, kind: "statement", offset: first },
      { file, kind: "expression", offset: last },
      { file, kind: variant, offset: text.lastIndexOf(tail) },
    ];
    const groups = select(rows, { [file]: text });
    const replace = (offset, count, x) =>
      text.slice(0, offset) + x + text.slice(offset + count);
    expect(groups.map((g) => g.variants)).toEqual([
      [text, replace(first, test.length, `!(${test})`)],
      [text, replace(last, test.length, `!(${test})`)],
      [text, replace(text.lastIndexOf(tail), tail.length, required)],
    ]);
  },
  options
);

it.prop(
  "a repeated, redirected or suppressed probe cannot count as original evidence",
  {
    size: n,
    directive: Schema.Literals(["ignore", "expect-error", "nocheck"]),
  },
  ({ size, directive }) => {
    const text = `function f(x) { if (x === ${size}) return x; }`;
    const row = { file, kind: "statement", offset: text.indexOf("x ===") };
    const source = { [file]: text };
    expect(() => select([row, row], source)).toThrow();
    expect(() =>
      select([{ ...row, offset: row.offset + 1 }], source)
    ).toThrow();
    expect(() => select([{ ...row, kind: "expression" }], source)).toThrow();
    const marker = `// @ts-${directive}\n`;
    expect(() =>
      select([{ ...row, offset: row.offset + marker.length }], {
        [file]: marker + text,
      })
    ).toThrow();
  },
  options
);

it.prop(
  "a failed original stays unknown and missing diagnostic pairs fail closed",
  {
    pos: n,
    before: Schema.Boolean,
    after: Schema.Boolean,
  },
  ({ pos, before, after }) => {
    const row = {
      file,
      kind: "member",
      offset: pos,
      at: pos,
      op: "QuestionDotToken",
    };
    const pair = [before ? [18_048] : [], after ? [2532] : []];
    const out = summary([row], [pair]);
    const expected = {
      accepted: Number(!(before || after)),
      rejected: Number(!before && after),
      unknown: Number(before),
    };
    expect(out).toMatchObject(expected);
    expect(out.byOperator.QuestionDotToken).toEqual(expected);
    expect(out.originalPassed).toBe(Number(!before));
    expect(() => summary([row], [])).toThrow();
    expect(() => summary([row], [pair.slice(0, 1)])).toThrow();
    expect(() => summary([row], [[pair[0], undefined]])).toThrow();
  },
  options
);
