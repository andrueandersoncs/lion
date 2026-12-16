import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { observe } from "./client.mjs";
import { targets } from "./closure.mjs";
import { compiler } from "./compile.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 90_000 };
const n = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 65_535 }));
const programs = [["not", "and"], ["not", "or"], ["implies"], ["cond"]].map(
  compiler
);
it.prop(
  "nested witness expansion respects each fresh reply and failure point",
  { a: n, b: n, c: n, depth: n, seq: n, fail: n, index: n },
  ({ a, b, c, depth, seq, fail, index }) => {
    const base = index % 4;
    let term = targets[a % (base === 3 ? 6 : 5)];
    for (let i = 0; i < depth % 12; i++) {
      const op = targets[(b + i) % (base === 3 ? 6 : 5)];
      const next = targets[(c + i) % 5];
      term = [op[0], term, ...op.slice(2).map(() => next)];
    }
    const code = programs[base](term);
    const expected = observe(term, seq, fail % 15, false);
    expect(observe(code, seq, fail % 15, true)).toStrictEqual(expected);
    expect(observe(term, seq, fail % 15, true)).toStrictEqual(expected);
  },
  options
);
it.prop(
  "the absent conditional has no witness even inside a supported term",
  { i: n, j: n },
  ({ i, j }) => {
    expect(() => programs[i % 3](["and", targets[j % 5], targets[5]])).toThrow(
      "No ordered definition for cond"
    );
  },
  options
);
