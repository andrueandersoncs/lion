import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { solve } from "./select.mjs";
import { oracle, tiny, verify } from "./tiny.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 90_000 };
const int = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

beforeAll(() => {
  const x = oracle(solve);
  expect(x).toMatchObject({
    tested: 480,
    single: 255,
    pairs: 225,
    segmentations: 12_772,
    strict: 46,
    profitable: 0,
    optima: [0],
    controls: 5,
    longer: {
      tested: 2047,
      segmentations: 695_467,
      strict: 1000,
      profitable: 474,
      optima: [0, 1000, 2000],
    },
  });
  expect(x.longer.installed).toBeGreaterThan(0);
  expect(x.extra.at(-1)).toMatchObject({
    optimum: 2000,
    gain: 2000,
    reference: { dictionary: ["a,b", "b,a"] },
  });
}, 60_000);

it.prop(
  "enumerating all gap cuts agrees with both price minima and bounds any installed gain",
  {
    n: int(0, 10),
    mask: int(0, 1023),
    split: int(0, 10),
    separate: Schema.Boolean,
  },
  ({ n, mask, split, separate }) => {
    const text = Array.from({ length: n }, (_, i) =>
      mask & (1 << i) ? "===" : "instanceof"
    );
    const words = separate ? [text.slice(0, split), text.slice(split)] : [text];
    const actual = solve(words);
    const exact = tiny(words);
    verify(exact, actual);
    // Independent counting recurrence for lists of parts no wider than eight.
    const count = [1];
    for (let i = 1; i <= n; i++) {
      count.push(count.slice(-8).reduce((a, b) => a + b, 0));
    }
    expect(exact.segmentations).toEqual(
      words.reduce((s, w) => s * count[w.length], 1)
    );
    const reversed = tiny(words.toReversed().map((w) => w.toReversed()));
    for (const key of ["free", "bound", "optimum", "optima", "attainable"]) {
      expect(exact[key]).toEqual(reversed[key]);
    }
  },
  options
);

it.prop(
  "a repeated two-token word pays its definition once and rounds each relaxed use down",
  {
    copies: int(1, 7),
    key: int(0, 100),
    same: Schema.Boolean,
  },
  ({ copies, key, same }) => {
    const a = String(key),
      b = same ? a : "b";
    const words = Array.from({ length: copies }, () => [a, b]);
    const exact = tiny(words);
    const gain = Math.max(0, copies - 3) * 1000;
    expect(exact).toMatchObject({
      free: copies * 1000,
      bound: copies * Math.max(0, 1000 - Math.floor(3000 / copies)),
      optimum: gain,
      optima: copies === 3 ? 2 : 1,
      segmentations: 2 ** copies,
    });
    const actual = solve(words);
    verify(exact, actual);
    expect(actual.gain).toBe(gain);
    expect(tiny(words.flatMap(([x, y]) => [[x], [y]])).free).toBe(0);
  },
  options
);

it.prop(
  "overlapping matches lower relaxed prices without justifying a spurious installed gain",
  {
    key: int(0, 1000),
  },
  ({ key }) => {
    const words = [new Array(5).fill(String(key))];
    // Length 2 has 4 starts, length 3 has 3. Buying both fractions costs
    // 1750 + 2333. Neither dictionary entry could repay its entire price.
    const exact = tiny(words);
    expect(exact).toMatchObject({ bound: 917, free: 4000, optimum: 0 });
    const answer = solve(words);
    verify(exact, answer);
    expect(() =>
      verify(exact, { ...answer, bound: answer.free, free: answer.bound })
    ).toThrow();
    expect(() => verify(exact, { ...answer, gain: answer.bound })).toThrow();
    expect(() => verify(exact, { ...answer, gain: undefined })).toThrow();
    expect(() => verify(exact, { ...answer, gain: -1 })).toThrow();
  },
  options
);
