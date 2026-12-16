import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { evaluateCmp } from "../../../packages/core/src/logic/polynomial-ops.ts";
import {
  add,
  admits,
  deny,
  eq,
  flip,
  labels,
  lines,
  members,
  mul,
  needsNegation,
  orient,
  permitted,
  sign,
  weighted,
} from "./law.mjs";
import { exact } from "./oracle.mjs";
import { api, forms, projector } from "./project.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
const options = { arbitrary: { runs } };
const mask = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 7 }));
const operand = Schema.Int.check(
  Schema.isBetween({ minimum: -1e7, maximum: 1e7 })
);
const relations = Schema.Literals(lines);
const cmp = Schema.Literals(members);
const width = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 }));
it.prop(
  "The sign information includes every concrete sum and product",
  { a: mask, b: mask, x: operand, y: operand },
  ({ a, b, x, y }) => {
    if (admits(a, x) && admits(b, y)) {
      expect(admits(add(a, b), x + y)).toBe(true);
      expect(admits(mul(a, b), x * y)).toBe(true);
    }
    const values = [-5, -3, 0, 3, 5];
    expect(add(a, b)).toBe(exact(a, b, (s, t) => s + t, values));
    expect(mul(a, b)).toBe(exact(a, b, (s, t) => s * t, values));
  },
  options
);
it.prop(
  "Orientation negates the whole difference, denial also changes acceptance of equality",
  { m: cmp, x: operand, y: operand },
  ({ m, x, y }) => {
    const holds = evaluateCmp(labels[m], x - y);
    expect(admits(orient(m), needsNegation(m) ? y - x : x - y)).toBe(holds);
    expect(admits(flip(m), y - x)).toBe(holds);
    expect(admits(deny(m), x - y)).toBe(!holds);
    expect(admits(flip(m), 0)).not.toBe(admits(deny(m), 0));
  },
  options
);
it.prop(
  "A negative multiple of an equation is legal and a zero multiple contributes only zero",
  { m: relations, k: operand },
  ({ m, k }) => {
    const ok = k >= 0 || m === eq;
    expect(admits(permitted(m), k)).toBe(ok);
    if (ok) {
      expect(weighted([[m, k]])).toBe(mul(m, sign(k)));
    } else {
      expect(() => weighted([[m, k]])).toThrow(RangeError);
    }
    expect(weighted([[m, 0]])).toBe(eq);
  },
  options
);
const entries = Object.keys(forms());
const compiled = projector();
it.prop(
  "Every slot needs its specified outer language, even at a different indentation",
  { id: Schema.Literals(entries), pad: width },
  ({ id, pad }) => {
    const spaces = " ".repeat(pad);
    const name = `$signOf${id}`;
    const lion = Array.isArray(forms()[id]);
    const spell = (flag) => spaces + (flag ? JSON.stringify(name) : name);
    const expanded = compiled(spell(lion));
    expect(compiled(expanded)).toBe(expanded);
    expect(expanded).not.toContain("$signOf");
    expect(() => compiled(spell(!lion))).toThrow(TypeError);
    expect(() => compiled(`${spaces}$signOfConstructor`)).toThrow(TypeError);
    if (lion) {
      expect(
        Array.isArray(
          JSON.parse(id === "FalseWire" ? `[${expanded}]` : expanded)
        )
      ).toBe(true);
    }
  },
  options
);
it.prop(
  "Changing a public ordering changes both the public arithmetic and its symbolic route",
  {
    i: Schema.Literals(Object.keys(api).slice(1)),
    other: Schema.Literals([1, 3, 4, 6]),
  },
  ({ i, other }) => {
    const first = forms(),
      second = forms({ ...api, [i]: other });
    expect(
      entries.filter(
        (k) => JSON.stringify(first[k]) !== JSON.stringify(second[k])
      )
    ).toEqual(other === api[i] ? [] : ["Numeric", "Symbolic"]);
  },
  options
);
