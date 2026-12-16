import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { cases } from "../requests/cases.mjs";
import { client, execute, stage } from "./native.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const corpus = [...cases()];
const row = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8191 }));
const json = JSON.stringify;

it.prop(
  "a shared native goal and delayed guard preserve ordered proof and answer records, including duplicate projections",
  { row },
  ({ row }) => {
    const c = corpus[row];
    const expected = evalLionSync(c.program);
    const actual = evalLionSync(client(c));
    expect(json(actual)).toBe(json(expected));
    expect(actual.preview.valid).toBe(!c.delayed);
    expect(actual.before && actual.after).toBe(true);
    if (c.nested) {
      expect(actual.preview.inner.valid).toBe(true);
      expect(actual.preview.restored).toBe(false);
    }
    const early = evalLionSync(client(c, true));
    expect(early.preview.valid).toBe(true);
    expect(json(early) === json(expected)).toBe(!c.delayed);
  },
  options
);

it.prop(
  "ordinary Lion can construct the exact original JSON before evaluation, including key order and fresh occurrences",
  { row },
  ({ row }) => {
    const c = corpus[row];
    const { text, value } = execute(stage(c));
    expect(text).toBe(json(c.program));
    expect(json(value)).toBe(json(evalLionSync(c.program)));
    const view = JSON.parse(text).at(-1).preview[2];
    expect(view.rows[1]).not.toBe(view.truth);
    expect(view.values[2]).not.toBe(view.rows[1]);
  },
  options
);

it.prop(
  "a single placement change must reach find even when every projected row is unchanged",
  {
    flags: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 15 })),
    cell: Schema.Literals([1, 2, 4, 8]),
  },
  ({ flags, cell }) => {
    const i = (cell << 9) | (cell << 5) | (flags << 1);
    const before = client(corpus[i]);
    const next = client(corpus[i + 1]);
    const old = evalLionSync(before).preview;
    before[6] = next[6];
    expect(json(before)).toBe(json(next));
    const changed = evalLionSync(before).preview;
    expect(changed.rows).toEqual(old.rows);
    expect(old.values).toEqual([...changed.values, ...changed.values]);
    expect(changed.values).toHaveLength(1);
  },
  options
);
