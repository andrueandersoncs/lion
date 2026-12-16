import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compare, problem } from "./compare.mjs";
import { obligations, reconstruct, walk } from "./language.mjs";
import { oracle } from "./oracle.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 90_000 };
const bit = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const n = bit(0, 65_535);
const row = (state) => ({ state, failed: state === "blocked" ? 0 : -1 });
const paths = new Map();
function number(path) {
  paths.set(path.join(","), paths.size);
  for (let i = 0; i < 4; i++) {
    if (!path.includes(i)) {
      number([...path, i]);
    }
  }
}
number([]);
if (paths.size !== 65) {
  throw new Error("Expected all ordered prefixes");
}
const cases = {
  verdicts: Schema.Tuple(Array.from(paths.keys(), () => bit(0, 4))),
  size: bit(0, 4),
  budget: bit(0, 18),
  offset: n,
};
function fixture({ size, budget, verdicts, offset }) {
  const costs = Array.from(
    { length: size },
    (_, i) => ((offset >> (2 * i)) % 4) + 1
  );
  const ask = (path) => {
    const key = paths.get(path.join(","));
    if (key === undefined) {
      throw new Error("Invalid prefix");
    }
    const pick = verdicts[key];
    return row(pick === 1 ? "goal" : pick === 2 ? "blocked" : "open");
  };
  return { costs, budget, ask, p: problem(costs, budget) };
}
it.prop(
  "the emitted search and stack agree with independent ordering and strict coverage",
  cases,
  (input) => {
    const { costs, budget, ask } = fixture(input);
    const { result, visits } = compare(costs, budget, ask);
    expect(visits).toHaveLength(result.visited);
  },
  options
);
it.prop(
  "a truncated, extra or stale trace cannot supply approval evidence",
  cases,
  (input) => {
    const { costs, budget, ask, p } = fixture(input);
    const { result, visits } = oracle(costs, budget, ask);
    const check = (xs) => reconstruct(null, p, { checkPrefix: ask }, xs);
    expect(check(visits)).toEqual(result);
    expect(() => check([...visits, { path: [], ...row("open") }])).toThrow();
    if (visits.length) {
      const i = input.offset % visits.length;
      expect(() => check(visits.slice(0, i))).toThrow();
      expect(() =>
        check(visits.with(i, { ...visits[i], failed: visits[i].failed + 1 }))
      ).toThrow();
      if (i) {
        expect(() => check(visits.toReversed())).toThrow();
      }
    }
  },
  options
);
it.prop(
  "interruption and exceptions preserve the exact assessment prefix",
  { a: n, b: n, at: bit(0, 4) },
  ({ a, b, at }) => {
    const p = problem([a + 1, b + 1], 5);
    const fault = new Error(String(a));
    const visits = [];
    const world = {
      checkPrefix: (path) => {
        if (visits.length === at) {
          throw fault;
        }
        visits.push({ path, ...row("open") });
        return row("open");
      },
    };
    const { visits: expected } = oracle([a + 1, b + 1], 5, () => row("open"));
    expect(() => reconstruct(null, p, world, expected)).toThrow(fault);
    expect(visits).toEqual(expected.slice(0, at));
    const seen = [];
    const short = walk({ ...p, budget: at }, (path) => {
      seen.push(path);
      return "open";
    });
    expect(short.cut).toBe(true);
    expect(seen).toEqual(visits.map((v) => v.path));
  },
  options
);
it.prop(
  "the final price removes equal children and keeps the root",
  { limit: bit(1, 65_535) },
  ({ limit }) => {
    const p = problem([limit, limit + 1], 5);
    const v = [
      { path: [], ...row("open") },
      { path: [0], ...row("goal") },
    ];
    expect(obligations(p, v, limit)).toEqual({
      required: ["root"],
      visited: ["root"],
    });
    expect(obligations(p, v, limit + 1)).toEqual({
      required: ["root", "root,0"],
      visited: ["root", "root,0"],
    });
  },
  options
);
