import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { scalar } from "../signed/oracle.mjs";
import { check } from "./check.mjs";
import { naive } from "./exhaust.mjs";
import { answer, changes, observe, price } from "./observe.mjs";
import { solve } from "./rank.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid runs");
}
const options = { arbitrary: { runs }, timeout: 60_000 };
const number = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const raw = Arbitrary.array(
  Arbitrary.array(
    Arbitrary.array(Arbitrary.schema(number(-20, 20)), { maxLength: 5 }),
    { maxLength: 4 }
  ),
  { minLength: 1, maxLength: 7 }
);
const normalize = (xs) =>
  xs.map((row) =>
    row.map((b) =>
      b.map((x) => (x < 0 ? -1 - ((-1 - x) % xs.length) : x % xs.length))
    )
  );
it.prop(
  "well founded truth on independent multi-premise programs, with occurrence-preserving evidence",
  { raw },
  ({ raw }) => {
    const p = normalize(raw);
    const { evidence, answers } = answer(p);
    const rules = p.flatMap((rules, i) => rules.map((c) => [i, ...c]));
    const expected = scalar({ atoms: p.length, rules, inputs: [] }, 0);
    expect(answers.map((a) => a.sign)).toEqual(expected);
    expect(naive(p, evidence)).toBe(true);
    for (const [i, x] of answers.entries()) {
      const [v, f, h] = evidence[i];
      expect(Math.max(v, f)).toBe(p.length + 1);
      expect(h).toBeLessThanOrEqual(2 * p.length * (p.length + 1));
      if (x.sign === 1) {
        expect(x.supports).toEqual(
          p[i].flatMap((c, j) =>
            c.every((l) => price(evidence, l) < v) ? [j] : []
          )
        );
      } else if (x.sign === -1) {
        expect(x.blocked).toHaveLength(p[i].length);
        for (const [j, index] of x.blocked.entries()) {
          expect(price(evidence, -1 - p[i][j][index])).toBeLessThanOrEqual(f);
        }
      } else {
        expect(x).toEqual({ sign: 0 });
      }
    }
  },
  options
);
it.prop(
  "changing a price invalidates the table, changing a valid witness order by an increasing map does not",
  { raw, i: number(0, 9), negative: Schema.Boolean },
  ({ raw, i, negative }) => {
    const p = normalize(raw);
    const rows = solve(p);
    const scaled = rows.map(([x, y, z]) => [x, y, 7 * z + i]);
    expect(check(p, scaled)).toBe(true);
    const slot = i % p.length,
      side = Number(negative);
    const v = scaled[slot][side];
    scaled[slot][side] = v === p.length + 1 ? 1 : v + 1;
    expect(check(p, scaled)).toBe(false);
    expect(() => observe(p, scaled)).toThrow();
    expect(check(p, rows.slice(1))).toBe(false);
  },
  options
);
it.prop(
  "an unsupported denial cycle can fool equality alone at every size",
  { n: number(1, 16), label: number(0, 9) },
  ({ n, label }) => {
    const p = Array.from({ length: n }, (_, i) => [[(i + 1) % n]]);
    const falseUnknown = p.map(() => [n + 1, n + 1, label]);
    expect(naive(p, falseUnknown)).toBe(true);
    expect(check(p, falseUnknown)).toBe(false);
    expect(answer(p).answers.every((x) => x.sign === -1)).toBe(true);
    p[0][0][0] = -1 - p[0][0][0];
    expect(answer(p).answers.every((x) => x.sign === 0)).toBe(true);
  },
  options
);
it.prop(
  "a shorter counterproof can only cite equal-price blockers at a lower height",
  { n: number(2, 16), j: number(0, 16) },
  ({ n, j }) => {
    const p = Array.from({ length: n }, (_, i) => (i ? [[i - 1]] : [[]]));
    const rows = solve(p);
    expect(rows.map((x) => x[0])).toEqual(
      Array.from({ length: n }, (_, i) => i + 1)
    );
    const k = j % (n - 1);
    rows[k + 1][2] = rows[k][2];
    expect(check(p, rows)).toBe(false);
  },
  options
);
it.prop(
  "a changed basis must be checked, even with identical rule counts",
  { n: number(1, 16), neg: Schema.Boolean },
  ({ n, neg }) => {
    const p = Array.from({ length: n }, (_, i) => [[i]]);
    const rows = solve(p);
    p[0] = neg ? [[-1]] : [[]];
    expect(check(p, rows)).toBe(false);
    expect(() => observe(p, rows)).toThrow();
  },
  options
);
it.prop(
  "malformed clauses and forged costs never give a proof",
  { i: number(0, 8) },
  ({ i }) => {
    const bad = [
      null,
      false,
      -0,
      1.5,
      Number.POSITIVE_INFINITY,
      Number.NaN,
      -2,
      1,
      "0",
    ][i];
    const p = [[[bad]]];
    expect(() => solve(p)).toThrow();
    expect(check(p, [[2, 0, 0]])).toBe(false);
    expect(check([[[]]], [[bad === 1 ? 3 : bad, 2, 0]])).toBe(false);
    expect(() => changes([[[1, 2, 0]]], [], 0)).toThrow();
  },
  options
);
