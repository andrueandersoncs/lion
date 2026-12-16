import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { trace } from "./reads.mjs";
import { search, verify } from "./solve.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const bit = Arbitrary.schema(Schema.Boolean);
const code = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))
);

// Both children are independently sampled. An index can recur along a path.
function tree(width, depth) {
  if (!(width && depth)) {
    return bit;
  }
  const child = tree(width, depth - 1);
  return Arbitrary.flatMap(code, (k) =>
    k < 2
      ? Arbitrary.Constant(k === 1)
      : Arbitrary.all([Arbitrary.Constant((k - 2) % width), child, child])
  );
}
const inputs = Arbitrary.flatMap(
  Arbitrary.array(bit, { maxLength: 4 }),
  (initial) =>
    Arbitrary.all({
      initial: Arbitrary.Constant(initial),
      program: tree(initial.length, 5),
    })
);

// Evaluate from scratch under every subset of initially true indices.
// A larger deletion can re-enable truth, so do not prune extensions.
const evaluate = (p, world) =>
  typeof p === "boolean" ? p : evaluate(p[world[p[0]] ? 1 : 2], world);
function minima({ initial, program }) {
  const possible = [...initial.keys()].filter((i) => initial[i]);
  const solutions = [];
  for (let mask = 0; mask < 2 ** possible.length; mask++) {
    const removed = possible.filter((_, i) => mask & (1 << i));
    const world = initial.map((on, i) => on && !removed.includes(i));
    if (!evaluate(program, world)) {
      solutions.push(removed);
    }
  }
  const cost = solutions.length
    ? Math.min(...solutions.map((xs) => xs.length))
    : null;
  return { cost, cuts: solutions.filter((xs) => xs.length === cost).sort() };
}
function check(problem, expected) {
  const receipt = search(problem);
  expect(receipt.complete).toBe(true);
  expect({ cost: receipt.cost, cuts: receipt.cuts }).toStrictEqual(expected);
  expect(verify(problem, JSON.parse(JSON.stringify(receipt)))).toBe(true);
  const cuts = receipt.cuts.length ? receipt.cuts.slice(1) : [[]];
  expect(verify(problem, { ...receipt, cuts })).toBe(false);
}

it.prop(
  "arbitrary decisions and both orders of redundant repeated reads have the exact same minimum cuts",
  { problem: inputs },
  ({ problem }) => {
    const expected = minima(problem);
    check(problem, expected);
    const { initial, program } = problem;
    const indices = [...initial.keys()];
    for (const order of [indices, indices.toReversed()]) {
      // Opposite replies at a repeated read would expose an inconsistent world.
      const wrapped = order.reduceRight(
        (p, i) => [i, [i, p, false], [i, true, p]],
        program
      );
      const { reads, value } = trace(wrapped, initial);
      expect(reads.slice(0, 2 * order.length)).toStrictEqual(
        order.flatMap((i) => [
          [i, initial[i]],
          [i, initial[i]],
        ])
      );
      expect(value).toBe(evaluate(program, initial));
      check({ program: wrapped, initial }, expected);
    }
  },
  options
);

it.prop(
  "a forged empty conflict can pass on the empty world and miss a successful intermediate deletion",
  { reverse: Schema.Boolean, extra: bit },
  ({ reverse, extra }) => {
    const [a, b] = reverse ? [1, 0] : [0, 1];
    const p = {
      initial: [true, true, false, extra],
      program: [2, false, [a, true, [b, false, true]]],
    };
    expect(evaluate(p.program, [false, false, false, false])).toBe(true);
    const receipt = search(p);
    expect(receipt.cuts).toStrictEqual([[a]]);
    expect(verify(p, receipt)).toBe(true);
    const forged = {
      ...receipt,
      visits: 1,
      cost: null,
      cuts: [],
      tree: { support: [], children: [] },
    };
    expect(verify(p, forged)).toBe(false);
  },
  options
);

it.prop(
  "sparse inputs and a missing sole cut cannot certify a Boolean decision",
  { first: code, second: code },
  ({ first, second }) => {
    const at = first % 4;
    const initial = Array.from({ length: 4 }, (_, i) =>
      Boolean(second & (1 << i))
    );
    const p = { initial, program: [at, true, false] };
    const receipt = search(p);
    expect(receipt.cuts).toHaveLength(1);
    expect(verify(p, { ...receipt, cuts: new Array(1) })).toBe(false);
    const sparse = new Array(initial.length);
    for (const i of initial.keys()) {
      if (i !== at) {
        sparse[i] = initial[i];
      }
    }
    const damaged = { ...p, initial: sparse };
    expect(() => search(damaged)).toThrow();
    expect(
      verify(damaged, { ...receipt, basis: JSON.stringify(damaged) })
    ).toBe(false);
    expect(verify(p, receipt)).toBe(true);
  },
  options
);
