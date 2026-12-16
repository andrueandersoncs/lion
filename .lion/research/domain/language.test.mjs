import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { cases } from "./cases.mjs";
import {
  changes,
  contexts,
  minimum,
  names,
  pack,
  replay,
  unpack,
} from "./language.mjs";
import { read } from "./read.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const between = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const family = {
  k: between(-60, 60),
  g: between(2, 19),
  index: between(0, cases().length - 1),
  t: between(0, 127),
};
const sample = ({ k, g, index, t }) => cases(k, g, 1 + (t % (g - 1)))[index];

it.prop(
  "one removal per name recovers the fixed obligation including failure and a redundant declaration",
  family,
  (v) => {
    const { cert, needs } = sample(v);
    cert.sorts.unused = "integer";
    const key = names(cert);
    const test = replay(cert);
    let calls = 0;
    const result = minimum(key, (s) => {
      calls++;
      return test(s);
    });
    expect(calls).toBe(needs === null ? 1 : 1 + key.length);
    expect(result).toEqual(needs);
    expect(result).toEqual(read(cert));
  },
  options
);

it.prop(
  "missing permissions and single withdrawals account for every subset of a fixed proof",
  family,
  (v) => {
    const { cert } = sample(v);
    const keys = names(cert),
      accept = replay(cert);
    const answer = minimum(keys, accept);
    for (const ctx of contexts(keys)) {
      const { missing, withdrawals } = changes(answer, ctx);
      const success = accept(ctx);
      expect(missing?.length === 0).toBe(success);
      expect(withdrawals).toEqual(
        ctx.filter((x) => success && !accept(ctx.filter((y) => y !== x)))
      );
      if (missing !== null) {
        for (const add of contexts(keys.filter((x) => !ctx.includes(x)))) {
          expect(accept([...ctx, ...add])).toBe(
            missing.every((x) => add.includes(x))
          );
        }
      }
    }
  },
  options
);

it.prop(
  "wire omission preserves every field including absent and conflicting declarations",
  family,
  (v) => {
    const { cert } = sample(v);
    const copy = structuredClone(cert);
    const encoded = pack(cert);
    const next = unpack(JSON.parse(JSON.stringify(encoded)));
    expect(cert).toStrictEqual(copy);
    expect(next).toStrictEqual(copy);
    expect(read(next)).toEqual(read(copy));
    expect(() => unpack([encoded[0], [0]])).toThrow();
    expect(() => unpack([encoded[0], [...encoded[1], 100]])).toThrow();
  },
  options
);

it.prop(
  "deletion loses both possible witnesses when the proof may change",
  family,
  (v) => {
    const [left, right] = cases(v.k, v.g, 1 + (v.t % (v.g - 1)))
      .slice(6, 8)
      .map((row) => replay(row.cert));
    const accept = (s) => left(s) || right(s);
    const inferred = minimum(["x", "y"], accept);
    expect(inferred).toEqual([]);
    expect(accept(inferred)).toBe(false);
    expect([["x"], ["y"]].every(accept)).toBe(true);
  },
  options
);
