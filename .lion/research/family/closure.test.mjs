import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { Families } from "../../../packages/core/src/modules/planning/families.ts";
import { scalar } from "../signed/oracle.mjs";
import { derive } from "./closure.mjs";
import { interpret } from "./language.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const atom = Arbitrary.schema(int(0, 3));
const rules = Arbitrary.array(
  Arbitrary.schema(
    Schema.Tuple([
      int(0, 3),
      Schema.Array(int(-4, 3)).check(Schema.isMaxLength(4)),
    ])
  ),
  { maxLength: 10 }
);
it.prop(
  "every assignment projects to scalar truth and to identical ordered proof layers with repeated inputs and negative cycles",
  { inputs: Arbitrary.array(atom, { maxLength: 4 }), rows: rules },
  ({ inputs, rows }) => {
    const p = {
      atoms: 4,
      inputs,
      rules: rows.map(([h, body]) => [h, ...body]),
    };
    const d = new Families(() => {});
    d.zero = 0;
    d.one = 1;
    const base = new Array(p.atoms).fill(0);
    for (const [i, h] of inputs.entries()) {
      base[h] = d.or(base[h], d.branch(i, 0, 1));
    }
    const trace = [];
    const { lo, hi } = derive(p.rules, base, d, (a, b) => trace.push([a, b]));
    const bitmap = interpret(p);
    const projected = Array.from(
      { length: 2 ** inputs.length },
      (_, w) => new Set(inputs.flatMap((_, i) => (w & (1 << i) ? [i] : [])))
    );
    const record = (id) =>
      projected
        .reduce(
          (n, bits, i) => (d.contains(id, bits) ? n | (1n << BigInt(i)) : n),
          0n
        )
        .toString(16);
    expect(
      trace.map((pair) =>
        pair.map((layers) => layers.map((layer) => layer.map(record)))
      )
    ).toEqual(bitmap.evidence.trace);
    for (const [w, state] of projected.entries()) {
      const expected = scalar(p, w);
      const actual = lo.map(
        (x, i) =>
          Number(d.contains(x, state)) + Number(d.contains(hi[i], state)) - 1
      );
      expect(actual).toEqual(expected);
      expect(
        lo.every((x, i) => !d.contains(x, state) || d.contains(hi[i], state))
      ).toBe(true);
      expect(actual.map((_, i) => bitmap.truth(w, i))).toEqual(expected);
    }
  },
  options
);
it.prop(
  "invalid world references, out-of-range premises and malformed rule heads are rejected",
  { bad: int(4, 65_536), negative: Schema.Boolean },
  ({ bad, negative }) => {
    const p = {
      atoms: 4,
      inputs: [1, 1],
      rules: [
        [2, 1],
        [3, ~2],
      ],
    };
    expect(() => interpret(p).truth(bad, 3)).toThrow();
    expect(() =>
      interpret({ ...p, rules: [[1, negative ? ~bad : bad]] })
    ).toThrow();
    expect(() =>
      interpret({ ...p, rules: [[negative ? ~bad : bad]] })
    ).toThrow();
  },
  options
);
