import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { lasso, verifies } from "../cycle/evidence.mjs";
import { check } from "../cycle/native.mjs";
import { progress } from "../cycle/questions.mjs";
import { ordered } from "./progress.mjs";
import { components, path, walk } from "./walk.mjs";

const runs = {
  arbitrary: { runs: Number(process.env.LION_RUNS ?? 100), size: 30 },
};
const vertex = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }));
const action = Schema.Literals([
  "stutter",
  "",
  "a",
  "b",
  "__proto__",
  "toString",
]);
const many = (t, n) => Schema.Array(t).check(Schema.isMaxLength(n));
const ids = many(vertex, 6);
const fairness = many(action, 8);
const graph = Schema.Struct({
  initial: ids,
  pIndices: ids,
  qIndices: ids,
  edges: many(Schema.Struct({ from: vertex, action, to: vertex }), 18),
});
const settings = Schema.Struct({
  stuttering: Schema.Boolean,
  wf: fairness,
  sf: fairness,
});
const states = [0, 1, 2, 3, 4, 5];
it.prop(
  "complete serialized reports agree including history, under duplicated edges, initial order and changes to the names of states",
  { graph, settings },
  ({ graph: g, settings: o }) => {
    const s = { states, ...g };
    const result = ordered(s, o);
    expect(JSON.stringify(result)).toBe(JSON.stringify(check(s, o)));
    expect(result.holds).toBe(progress(s, o).holds);
    if (result.holds) {
      expect(verifies(s, o, result)).toBe(true);
    } else {
      expect(lasso(s, o, result.counterexample)).toBe(true);
    }
    const named = { ...s, states: states.map((i) => ({ id: i + 1 })) };
    expect(ordered(named, o)).toStrictEqual(check(named, o));
    expect(ordered(s)).toStrictEqual(check(s));
  },
  runs
);
it.prop(
  "a tie in an initial path is resolved by the order of outgoing edges",
  { left: action, right: action, flip: Schema.Boolean },
  ({ left, right, flip }) => {
    const split = [
      { from: 0, action: left, to: 1 },
      { from: 0, action: right, to: 2 },
    ];
    if (flip) {
      split.reverse();
    }
    const edges = [
      ...split,
      ...[1, 2, 3].map((from) => ({ from, action: left, to: 3 })),
    ];
    const s = { states, edges, initial: [0], pIndices: [0], qIndices: [4] };
    const first = path(
      walk(s.initial, (i) => edges.filter((e) => e.from === i)),
      3
    );
    expect(first.edges[0]).toBe(split[0]);
    const o = { stuttering: false };
    const r = ordered(s, o);
    expect(r.counterexample.prefix).toStrictEqual([0, split[0].to, 3]);
    expect(r).toStrictEqual(check(s, o));
  },
  runs
);
it.prop(
  "stuttering and a two-cycle distinguish both orders even when truth is unchanged",
  { label: action },
  ({ label }) => {
    const s = {
      states,
      edges: [{ from: 0, to: 1, action: label }],
      initial: [0],
      pIndices: [0],
      qIndices: [2],
    };
    const flip = (...args) => components(...args).reverse();
    const swap = (...args) => components(...args).map((xs) => xs.reverse());
    const one = ordered(s);
    expect(one.counterexample.cycle).toStrictEqual([1]);
    expect(ordered(s, {}, flip).counterexample.cycle).toStrictEqual([0]);
    s.edges.push({ from: 1, to: 0, action: label });
    expect(ordered(s).counterexample.cycle).toStrictEqual([1, 0]);
    expect(ordered(s, {}, swap).counterexample.cycle).toStrictEqual([0, 1]);
  },
  runs
);

it.prop(
  "a successful report reads each original transition slot twice in either declaration order",
  { names: many(action, 16), reverse: Schema.Boolean },
  ({ names, reverse }) => {
    const values = names.map((label, i) => ({
      from: i,
      to: i + 1,
      action: label,
    }));
    if (reverse) {
      values.reverse();
    }
    const input = {
      states: Array.from({ length: names.length + 1 }, (_, i) => i),
      initial: [0],
      edges: values,
      pIndices: [0],
      qIndices: [Math.floor(names.length / 2)],
    };
    // Once the last value has been reached the graph is blocked. No stuttering.
    let visits = 0;
    const edges = new Proxy(values, {
      get(target, key) {
        if (typeof key === "string" && /^\d+$/.test(key)) {
          visits++;
        }
        return target[key];
      },
    });
    const out = ordered({ ...input, edges }, { stuttering: false });
    expect(out.proved).toBe(true);
    expect(visits).toBe(2 * values.length);
    expect(JSON.stringify(out)).toEqual(
      JSON.stringify(check(input, { stuttering: false }))
    );
  },
  runs
);
