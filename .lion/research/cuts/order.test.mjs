import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { program, trial } from "./order.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
invariant.ok(Number.isSafeInteger(runs) && runs > 0);
const options = { arbitrary: { runs } };
const between = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const size = between(1, 6);
const bits = between(0, 127);
// Exhaust all worlds once. Repeated property draws reuse the corresponding
// live observations, with a new session per distinct program and removal.
const cases = Array.from({ length: 6 }, (_, i) => ({
  local: trial(i + 1, false),
  shared: trial(i + 1, true),
}));
const elements = (n, bits) =>
  Array.from({ length: n + 1 }, (_, i) => i).filter((i) => bits & (1 << i));

it.prop(
  "switching only the order of the intermediate rules preserves the answer and the unique cheapest withdrawal",
  { n: size, removed: bits },
  ({ n, removed }) => {
    const gone = elements(n, removed);
    const local = program(n, false, gone);
    const shared = program(n, true, gone);
    const at = local.findIndex((p) => p[0] === "rule");
    expect(at).toBeGreaterThan(0);
    expect(shared).not.toEqual(local);
    for (let i = at; i < at + 2 * n; i += 2) {
      [local[i], local[i + 1]] = [local[i + 1], local[i]];
    }
    expect(local).toEqual(shared);
    for (const t of Object.values(cases[n - 1])) {
      const world = t.worlds[removed % t.worlds.length];
      expect(world.removed).toEqual(gone);
      expect(world.answer).toBe(!gone.includes(0));
      expect(t.result.price).toBe(n + 1);
      expect(t.result.cuts).toEqual([[0]]);
      expect(world.sensitivity.minimalCuts).toEqual(
        world.answer ? [[["f", 0]]] : []
      );
    }
  },
  options
);

it.prop(
  "when the required fact remains, any nonempty set of cheap removals distinguishes prior proof validity and changes the selected facts",
  { n: size, bits, index: between(1, 6) },
  ({ n, bits, index }) => {
    const { local, shared } = cases[n - 1];
    const i = 1 + ((index - 1) % n);
    const mask = ((bits & ~1) | (1 << i)) % local.worlds.length;
    const a = local.worlds[mask];
    const b = shared.worlds[mask];
    expect(a.removed).toContain(i);
    expect(a.answer && b.answer).toBe(true);
    expect(a.oldValid).toBe(false);
    expect(b.oldValid).toBe(true);
    expect(b.facts).toEqual([0]);
    expect(a.facts).toEqual(elements(n, ~mask));
    expect(a.sensitivity.critical).toEqual(b.sensitivity.critical);
    expect(a.sensitivity.redundant).toEqual(
      a.facts.slice(1).map((j) => ["f", j])
    );
    expect(b.sensitivity.redundant).toEqual([]);
    expect(local.worlds[0].sensitivity.redundant).toContainEqual(["f", i]);
  },
  options
);

it.prop(
  "an explanation citing all retained inputs requires a separate call for every cheaper subset",
  { n: size, mask: bits },
  ({ n, mask }) => {
    const { local, shared } = cases[n - 1];
    const subset = elements(n, mask & ~1);
    const price = subset.reduce((sum, i) => sum + local.input.prices[i], 0);
    expect(price).toBeLessThan(local.result.price);
    const attempts = local.result.log.filter(
      ([p]) => p.length === subset.length && subset.every((i) => p.includes(i))
    );
    expect(attempts).toEqual([[subset, elements(n, ~(mask & ~1))]]);
    expect(local.result.log.length).toBe(2 ** n + 1);
    expect(local.result.log.at(-1)).toEqual([[0], null]);
    expect(shared.result.log).toEqual([
      [[], [0]],
      [[0], null],
    ]);
  },
  options
);
