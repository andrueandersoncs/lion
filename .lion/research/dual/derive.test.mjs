import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { algebra, derive, questions } from "./derive.mjs";
import { combine } from "./law.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid runs");
}
const options = { arbitrary: { runs } };

it.prop(
  "the unit uniquely determines the operation, both symbolic answers and the two input identities",
  { u: Schema.Boolean, x: Schema.Boolean, y: Schema.Boolean },
  ({ u, x, y }) => {
    const p = algebra(u);
    expect(combine(u, u, x)).toBe(x);
    expect(combine(u, x, u)).toBe(x);
    expect(combine(u, x, x)).toBe(x);
    expect(combine(u, x, y)).toBe(u ? x && y : x || y);
    expect(p.op).toBe(u ? "and" : "or");
    expect(p.init).toBe(u ? "TRUE" : "FALSE");
    expect(p.shortResult).toBe(u ? "FALSE" : "TRUE");
  },
  options
);

it.prop(
  "changing one policy updates every consumer of that choice with all unrelated syntax unchanged",
  {
    a: Schema.Boolean,
    b: Schema.Boolean,
    f: Schema.Boolean,
    c: Schema.Boolean,
    mark: Schema.Literals(["𝄞", "↕", "$law"]),
  },
  ({ a, b, c, f, mark }) => {
    const source = `/*${mark}*/ const out={"array/some?":()=>quantified(a,b,c,d,$law),"array/every?":()=>quantified(a,b,c,d,$law),and:()=>shortCircuitBool(a,b,$law)};asking("array/some?",$law);asking("array/every?",$law);findMatching("array/find",x,y,$law);const r=form===$law;`;
    const units = {
      and: c,
      or: !c,
      "array/some?": a,
      "array/every?": b,
      "array/find": f,
    };
    const expected = [
      !a,
      !b,
      c,
      !a,
      !b,
      !f,
      JSON.stringify(c ? "or" : "and"),
    ].map(String);
    const { slots, code } = derive(source, units);
    expect(slots.map((x) => x.value)).toEqual(expected);
    let original = code;
    for (const { index, value } of slots.toReversed()) {
      expect(code.slice(index, index + value.length)).toBe(value);
      original = `${original.slice(0, index)}$law${original.slice(index + value.length)}`;
    }
    expect(original).toBe(source);
    expect(() => derive(source, { ...units, or: c })).toThrow();
    expect(() =>
      derive(source, { ...units, "array/every?": undefined })
    ).toThrow();
    expect(() => derive("unknown($law)", questions)).toThrow();
  },
  options
);
