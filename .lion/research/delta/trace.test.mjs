import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { pair, source } from "./examples.mjs";
import { compare, cycle, matrix } from "./oracle.mjs";
import { ask, bind, evaluate, give, replay } from "./trace.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs <= 0) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const mask = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65_535 }))
);
it.prop(
  "a dependent read accounts once for every changed derivation, including new absence",
  {
    a: mask,
    b: mask,
    c: mask,
    d: mask,
    reverse: Schema.Boolean,
    absence: Schema.Boolean,
  },
  ({ a, b, c, d, reverse, absence }) => {
    const after = matrix(4, c);
    if (reverse) {
      after.reverse();
    }
    const counts = compare(
      { edge: matrix(4, a), bar: matrix(4, b) },
      { edge: after, bar: matrix(4, d) },
      absence,
      true
    );
    expect(counts.overlap).toBeLessThanOrEqual(counts.witness);
  },
  options
);
it.prop(
  "ground support and simple derivations coincide on directed graphs",
  { a: mask, b: mask, c: mask, d: mask },
  ({ a, b, c, d }) => {
    const facts = (x, y) => ({
      edge: matrix(4, x),
      ground: [[0], [1], [2], [3]].filter(([i]) => y & (1 << i)),
    });
    const result = cycle(facts(a, b), facts(c, d));
    expect(result.proofs.every(({ answer }) => answer.length === 1)).toBe(true);
  },
  options
);
it.prop(
  "the response path and witnesses survive reassociation, but a new basis needs fresh validation",
  { n: mask, m: mask },
  ({ n, m }) => {
    const q = ask(["seed"]),
      f = ([x]) => ask(["edge", x]),
      g = ([y]) => give([y, n]);
    const a = bind(bind(q, f), g);
    const b = bind(q, (x) => bind(f(x), g));
    const read = ([name, x]) => [[name === "seed" ? n : m + x]];
    const before = evaluate(a, read);
    const after = evaluate(b, read);
    expect(before.proofs).toEqual(after.proofs);
    expect(replay(a, read, after.proofs[0])).toBe(true);
    expect(replay(a, () => [], after.proofs[0])).toBe(false);
    expect(() => evaluate(b, read, before)).toThrow(/program/);
  },
  options
);
it.prop(
  "duplicate or invalid reply identities cannot justify reuse",
  { i: mask },
  ({ i }) => {
    for (const bad of [
      [i, -0],
      [i, Number.NaN],
      [i, -1],
      [i, undefined],
    ]) {
      expect(() => evaluate(pair, source({ edge: [bad] }))).toThrow();
    }
    expect(() =>
      evaluate(
        pair,
        source({
          edge: [
            [i, i],
            [i, i],
          ],
        })
      )
    ).toThrow(/Ambiguous/);
  },
  options
);
