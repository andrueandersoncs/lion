import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { answer, covered, forms, link, slots } from "./connectives.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const atom = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 3 }));
const or = (a, b) => ["not", ["and", ["not", a], ["not", b]]];
const and = (a, b) => ["and", a, b];
const points = Array.from({ length: 16 }, (_, i) => i);
const bits = (x) => (i) => (x & (1 << i)) !== 0;
it.prop(
  "scheduling a source prevents every unlisted solution of an increasing question",
  {
    a: atom,
    b: atom,
    c: atom,
    d: atom,
    x: Schema.Boolean,
    y: Schema.Boolean,
    z: Schema.Boolean,
    s: atom,
    t: atom,
  },
  ({ a, b, c, d, x, y, z, s, t }) => {
    const term = (x ? and : or)((y ? and : or)(a, b), (z ? and : or)(c, d));
    const mask = 4 * s + t;
    const missed = points.filter((value) => {
      const p = bits(value);
      const i = y ? p(a) && p(b) : p(a) || p(b),
        j = z ? p(c) && p(d) : p(c) || p(d);
      const expected = x ? i && j : i || j;
      expect(answer(term, p)).toBe(expected);
      return expected && !(value & mask);
    });
    expect(covered(term, bits(mask))).toBe(missed.length === 0);
  },
  options
);
it.prop(
  "a supplied operand short circuits the other read and its cover has the dual stopping rule",
  { a: Schema.Boolean, b: Schema.Boolean, choice: Schema.Boolean, n: atom },
  ({ a, b, choice, n }) => {
    const name = choice ? "anyOf" : "allOf",
      term = forms[name];
    const trace = [],
      read = (i) => {
        trace.push(i);
        return i === 0 ? a : b;
      };
    expect(answer(term, read)).toBe(choice ? a || b : a && b);
    expect(trace).toEqual(a === choice ? [0] : [0, 1]);
    trace.length = 0;
    expect(covered(term, read)).toBe(choice ? a && b : a || b);
    expect(trace).toEqual(a === choice ? [0, 1] : [0]);
    const key = choice ? "allSources" : "oneSource";
    const prefix = " ".repeat(n);
    expect(link(`${prefix}case $witness("${key}"):`, slots())).toBe(
      `${prefix}case "schema/${name}":`
    );
  },
  options
);
