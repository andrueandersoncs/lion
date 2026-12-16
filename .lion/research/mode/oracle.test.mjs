import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { migrate } from "./migrate.mjs";
import { check, extract } from "./oracle.mjs";
import { generate, rules } from "./program/modes.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const frame = migrate();
const edge = rules[1];
const original = extract(generate(frame));
const reversed = extract(
  generate(
    frame,
    rules.with(1, {
      ...edge,
      given: edge.require,
      require: edge.given,
    })
  )
);
const size = Schema.Int.check(Schema.isBetween({ minimum: 3, maximum: 10 }));
const offset = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 119 }));
const ids = (n) => Array.from({ length: n }, (_, i) => i);
const complete = (n) => ids(n).flatMap((i) => ids(n).map((j) => [i, j]));
const states = (n) => ids(n).map((index) => ({ index }));
const rotate = (items, by) => items.slice(by).concat(items.slice(0, by));

it.prop(
  "dense graphs preserve every phase, optional safety and first witness in both directions",
  {
    size,
    offset,
    safety: Schema.Boolean,
    bits: Arbitrary.array(Arbitrary.schema(Schema.Boolean), {
      minLength: 130,
      maxLength: 130,
    }),
  },
  ({ size: n, bits, offset: rank, safety }) => {
    // Keep all diagonal and upper triangle edges. Rotate the schedule after
    // sampling the lower triangle, independently of the three masks.
    const edges = complete(n).filter(([i, j]) => i <= j || bits[10 * i + j]);
    const graph = {
      states: states(n),
      edges: rotate(edges, rank % edges.length),
      initIndices: ids(n).filter((i) => bits[100 + i]),
    };
    const inv = bits.slice(110, 110 + n);
    const prop = safety ? bits.slice(120, 120 + n) : undefined;
    for (const api of [original, reversed]) {
      const { result, checks } = check(api, graph, inv, prop, api === reversed);
      expect(result.proved).toBe(checks.every(Boolean));
    }
  },
  options
);

it.prop(
  "a one-way cut changes both search and replay, with the first offending edge in input order",
  { size, offset, transpose: Schema.Boolean },
  ({ size: n, offset: rank, transpose }) => {
    const pivot = rank % n;
    const inv = ids(n).map((i) => i === pivot);
    const edges = complete(n)
      .filter(([u, v]) => u === pivot || v !== pivot)
      .map(([u, v]) => (transpose ? [v, u] : [u, v]));
    const bad = transpose ? reversed : original;
    const good = transpose ? original : reversed;
    const failures = [edges, edges.toReversed()].map((schedule) => {
      const graph = {
        states: states(n),
        initIndices: [pivot],
        edges: schedule,
      };
      const denied = check(bad, graph, inv, inv, transpose);
      const allowed = check(good, graph, inv, inv, !transpose);
      expect(denied.checks).toEqual([true, false, true]);
      expect(allowed.checks).toEqual([true, true, true]);
      expect(denied.result.phase).toBe("consecution");
      return denied.result.counterexample;
    });
    expect(failures[0]).not.toEqual(failures[1]);
  },
  options
);

it.prop(
  "omitting a required collection invalidates a successful certificate",
  { size, offset },
  ({ size: n, offset: rank }) => {
    const edges = complete(n);
    const graph = {
      states: states(n),
      initIndices: [rank % n],
      edges: edges.concat([edges[rank % edges.length]]),
    };
    const all = ids(n).map(() => true);
    for (const api of [original, reversed]) {
      const { result } = check(api, graph, all, all, api === reversed);
      expect(result.proof.consecution.edges).toEqual(graph.edges);
      for (const [phase, key] of [
        ["initiation", "initIndices"],
        ["consecution", "edges"],
        ["safety", "propMask"],
      ]) {
        const part = result.proof[phase];
        expect(api.replay(part)).toBe(true);
        for (const field of [key, "invMask"]) {
          const { [field]: removed, ...damaged } = part;
          expect(removed).toBeDefined();
          expect(api.replay(damaged)).toBe(false);
        }
      }
    }
  },
  options
);
