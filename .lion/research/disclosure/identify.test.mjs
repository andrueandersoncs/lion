import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { identify } from "./identify.mjs";
import { declarations } from "./measure.mjs";
import { variant } from "./worlds.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const binary = Arbitrary.array(Arbitrary.schema(Schema.Boolean), {
  minLength: 1,
  maxLength: 64,
});
const ids = (n) => Array.from({ length: n }, (_, i) => i);
const small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 6 }));
it.prop(
  "deciding reference membership costs exactly the fewest distinguishing calls even with duplicate classes and tests",
  { binary, axes: small, width: small },
  ({ binary, axes, width }) => {
    const rows = ids(axes + 1).map((i) =>
      ids(width).map((j) => binary[(i * width + j) % binary.length])
    );
    const choices = ids(2 ** width).map((mask) =>
      ids(width).filter((k) => mask & (1 << k))
    );
    const target = rows.map((row) => row.every((v, i) => v === rows[0][i]));
    const ok = choices.filter((cols) =>
      rows.every(
        (row, i) => target[i] || cols.some((k) => row[k] !== rows[0][k])
      )
    );
    const n = Math.min(...ok.map((x) => x.length));
    const found = identify(rows);
    expect(found.depth).toBe(n);
    expect(found.target).toBe(target.filter(Boolean).length);
    for (const [i, w] of found.omitted.entries()) {
      expect(
        rows[w]
          .map((_, k) => k)
          .filter((k) => found.tests.includes(k) && rows[w][k] !== rows[0][k])
      ).toEqual([found.tests[i]]);
    }
  },
  options
);
it.prop(
  "coupled choices force disclosures even when a single change is invisible",
  { a: small, b: small },
  ({ a, b }) => {
    const i = 1 << a,
      j = 1 << (a === b ? (b + 1) % 7 : b);
    const s = declarations(
      ids(128).map((w) => (w & i) !== 0 && (w & j) !== 0),
      7
    );
    expect(s.singles).toEqual([]);
    expect(s.critical).toEqual([i + j]);
    expect(s.minimal).toEqual([i, j].sort((x, y) => x - y));
    expect(s.needed).toBe(1);
  },
  options
);
it.prop(
  "a probe separating a reference can still conflate wrong programs",
  { x: Schema.Int, reverse: Schema.Boolean },
  ({ x, reverse }) => {
    const z = x === 0 ? 1 : 0;
    const mix = [
      [x, z],
      [x, x],
      [z, x],
    ];
    const rows = reverse ? mix.map((r) => r.toReversed()) : mix;
    const { tests } = identify(rows);
    expect(tests).toHaveLength(1);
    expect(rows[1][tests[0]]).toBe(rows[2][tests[0]]);
  },
  options
);
it.prop(
  "every intervention changes only the selected projection under a one-bit flip",
  {
    mask: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 511 })),
    axis: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 })),
  },
  ({ mask, axis }) => {
    const first = variant(mask),
      second = variant(mask ^ (1 << axis));
    const keys = [
      "counter",
      "conditional",
      "witness",
      "boolean",
      "conditional",
      "conditional",
      "simple",
      "all",
      "missing",
    ];
    expect(Object.keys(first).filter((k) => first[k] !== second[k])).toEqual([
      keys[axis],
    ]);
  },
  options
);
