import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { stronglyConnected } from "../../../packages/core/src/logic/strata.ts";
import { isPartition } from "./graphs.mjs";
import { components } from "./walk.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs, size: 24 } };
const key = Schema.String.check(Schema.isMaxLength(12));
const index = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 8 }));
const ids = Schema.Array(index).check(Schema.isMaxLength(12));
const pairs = Schema.Array(Schema.Struct({ a: index, b: index })).check(
  Schema.isMaxLength(32)
);

// A one-shot iterator exposes work moved across the next seed request.
function observe(run, roots, targets) {
  const events = [];
  function* seeds() {
    try {
      for (const root of roots) {
        events.push(["seed", root]);
        yield root;
      }
    } finally {
      events.push(["closed"]);
    }
  }
  const groups = run(seeds(), (name) => {
    events.push(["read", name]);
    return targets(name);
  });
  return { events, groups };
}

it.prop(
  "arbitrary keys, repeated seeds and ordered edges preserve all visits and the exact component lists",
  { first: key, last: key, ids, pairs },
  ({ first, last, ids: starts, pairs: arcs }) => {
    const names = [
      "",
      "__proto__",
      "constructor",
      first,
      last,
      "1",
      "01",
      "a,b",
      "a",
    ];
    const seeds = starts.map((i) => names[i]);
    const edges = new Map(names.map((name) => [name, []]));
    for (const { a, b } of arcs) {
      edges.get(names[a]).push(names[b]);
    }
    const targets = (name) => Object.freeze(edges.get(name));
    const result = observe(components, seeds, targets);
    expect(result).toStrictEqual(observe(stronglyConnected, seeds, targets));
    expect(isPartition(seeds, edges, result.groups)).toBe(true);
    expect(isPartition(seeds, edges, [...result.groups, []])).toBe(false);
  },
  options
);

it.prop(
  "reversing first discovery of two non-seed vertices changes order while preserving the partition",
  { suffix: key, swap: Schema.Boolean },
  ({ suffix, swap }) => {
    const root = `root:${suffix}`;
    const [x, y] = swap ? ["", "__proto__"] : ["__proto__", ""];
    const roots = [root, root, "other"];
    const edges = new Map([
      [root, [x, x, y, y]],
      [x, [root]],
      [y, [root]],
      ["other", []],
    ]);
    const read = (name) => edges.get(name);
    const before = observe(components, roots, read);
    expect(before).toStrictEqual(observe(stronglyConnected, roots, read));
    expect(before.groups).toStrictEqual([[y, x, root], ["other"]]);
    edges.get(root).reverse();
    const after = observe(components, roots, read);
    expect(after).toStrictEqual(observe(stronglyConnected, roots, read));
    expect(after.groups).toStrictEqual([[x, y, root], ["other"]]);
    expect(isPartition(roots, edges, before.groups)).toBe(true);
    expect(isPartition(roots, edges, after.groups)).toBe(true);
    for (const bad of [
      [[x, y, root, "other"]],
      [[x], [y, root], ["other"]],
      [[x, y, root]],
      [
        [x, y, root],
        ["other", x],
      ],
    ]) {
      expect(isPartition(roots, edges, bad)).toBe(false);
    }
  },
  options
);

it.prop(
  "a child's callback can change the next unread edge of its parent",
  { suffix: key, swap: Schema.Boolean, repeat: index },
  ({ suffix, swap, repeat }) => {
    const root = `root:${suffix}`;
    const child = `child:${suffix}`;
    const [old, next] = swap ? ["", "__proto__"] : ["__proto__", ""];
    function trial(run) {
      const row = [...new Array(repeat + 1).fill(child), old];
      return observe(run, [root], (name) => {
        if (name === root) {
          return row;
        }
        if (name === child) {
          row[row.length - 1] = next;
          return [root];
        }
        return [];
      });
    }
    const expected = trial(stronglyConnected);
    expect(expected.groups).toStrictEqual([[next], [child, root]]);
    expect(trial(components)).toStrictEqual(expected);
  },
  options
);

it.prop(
  "a failing child closes the seed iterator without observing a later seed",
  { suffix: key, at: index },
  ({ suffix, at }) => {
    const chain = Array.from({ length: at + 1 }, (_, i) => `${i}:${suffix}`);
    const failure = new Error("failed target");
    for (const run of [stronglyConnected, components]) {
      const seen = [];
      function* roots() {
        try {
          yield chain[0];
          yield "extra";
        } finally {
          seen.push("closed");
        }
      }
      let error;
      try {
        run(roots(), (name) => {
          seen.push(name);
          if (name === chain[at]) {
            throw failure;
          }
          return [chain[seen.length]];
        });
      } catch (caught) {
        error = caught;
      }
      expect(error).toBe(failure);
      expect(seen).toStrictEqual([...chain, "closed"]);
    }
  },
  options
);
