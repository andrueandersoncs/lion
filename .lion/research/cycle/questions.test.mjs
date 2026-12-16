import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { lasso, verifies } from "./evidence.mjs";
import { check } from "./native.mjs";
import { answer, progress } from "./questions.mjs";

const options = {
  arbitrary: { runs: Number(process.env.LION_RUNS ?? 100), size: 24 },
};
const small = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }));
const action = Schema.Literals(["a", "b", "c"]);
const edges = Schema.Array(
  Schema.Struct({ from: small, to: small, action })
).check(Schema.isMaxLength(13));
const ids = Schema.Array(small).check(Schema.isMaxLength(6));
const names = Schema.Array(action).check(Schema.isMaxLength(4));
const graph = Schema.Struct({
  edges,
  initial: ids,
  pIndices: ids,
  qIndices: ids,
});
const settings = Schema.Struct({
  stuttering: Schema.Boolean,
  wf: names,
  sf: names,
});
const states = [0, 1, 2, 3, 4];

// Unroll only simple prefixes. A repeated pending state offers a way
// to run forever. On existential reachability dropping the loop suffices.
function oracle(s, x, all, stack = []) {
  if (s.qIndices.includes(x)) {
    return true;
  }
  if (stack.includes(x)) {
    return false;
  }
  const replies = s.edges.filter((e) => e.from === x);
  const visit = (e) => oracle(s, e.to, all, [...stack, x]);
  return (
    replies.length > 0 && (all ? replies.every(visit) : replies.some(visit))
  );
}
it.prop(
  "any and all paths agree with direct unrolling, including finite blockage",
  { graph },
  ({ graph: g }) => {
    const s = { ...g, states };
    const result = answer(s);
    for (const x of states) {
      expect(result.may.includes(x)).toBe(oracle(s, x, false));
      expect(result.must.includes(x)).toBe(oracle(s, x, true));
    }
  },
  options
);
it.prop(
  "the recurrent subset question and the installed kernel agree on every reported path",
  { graph, settings },
  ({ graph: g, settings: o }) => {
    const s = { ...g, states };
    const res = progress(s, o),
      native = check(s, o);
    expect(res.holds).toBe(native.holds);
    if (res.holds) {
      expect(verifies(s, o, native)).toBe(true);
      expect(verifies(s, o, { ...native, holds: false })).toBe(false);
      expect(verifies(s, { ...o, stuttering: !o.stuttering }, native)).toBe(
        false
      );
    } else {
      for (const trace of [res.counterexample, native.counterexample]) {
        expect(lasso(s, o, trace)).toBe(true);
        expect(lasso(s, o, { ...trace, prefix: [] })).toBe(false);
        expect(
          lasso(s, o, { ...trace, cycleActions: trace.cycleActions.slice(1) })
        ).toBe(false);
        expect(lasso(s, o, { ...trace, cycle: [] })).toBe(false);
        expect(
          lasso(s, o, {
            ...trace,
            cycleActions: ["bad", ...trace.cycleActions.slice(1)],
          })
        ).toBe(false);
        expect(lasso({ ...s, qIndices: [trace.cycle[0]] }, o, trace)).toBe(
          false
        );
      }
    }
  },
  options
);
it.prop(
  "a blocked question fails both observations, stuttering decides progress",
  { x: small },
  ({ x }) => {
    const s = { states, initial: [x], pIndices: [x], qIndices: [], edges: [] };
    const a = answer(s);
    expect(a.may).toEqual([]);
    expect(a.must).toEqual([]);
    expect(a.progress.holds).toBe(true);
    expect(progress(s, { stuttering: true, wf: [], sf: [] }).holds).toBe(false);
  },
  options
);
it.prop(
  "both changing actions may be required on one closed walk",
  { i: small },
  ({ i }) => {
    const j = (i + 1) % states.length,
      k = (j + 1) % states.length;
    const s = {
      states,
      initial: [i],
      pIndices: [i],
      qIndices: [],
      edges: [
        { from: i, to: j, action: "a" },
        { from: j, to: i, action: "c" },
        { from: i, to: k, action: "b" },
        { from: k, to: i, action: "c" },
      ],
    };
    const o = { stuttering: false, wf: [], sf: ["a", "b"] };
    const result = progress(s, o);
    expect(result.holds).toBe(false);
    const trace = result.counterexample;
    expect(lasso(s, o, trace)).toBe(true);
    expect(trace.cycle.filter((x) => x === i).length).toBeGreaterThan(1);
    const bad = {
      ...trace,
      prefix: [i],
      prefixActions: [],
      cycle: [i, j],
      cycleActions: ["a", "c"],
    };
    expect(lasso(s, o, bad)).toBe(false);
    expect(lasso(s, { ...o, sf: [] }, bad)).toBe(true);
  },
  options
);
it.prop(
  "unsupported inputs cannot silently delete an edge",
  { graph, settings },
  ({ graph: g, settings: o }) => {
    const s = { ...g, states };
    const invalid = [
      { ...s, states: [...states, states[0]] },
      { ...s, edges: [...s.edges, { from: 0, to: 5, action: "work" }] },
      { ...s, qIndices: [5] },
    ];
    for (const bad of invalid) {
      expect(() => progress(bad, o)).toThrow();
    }
    expect(() => progress(s, { ...o, stuttering: 1 })).toThrow();
    expect(() => progress(s, { ...o, sf: [1] })).toThrow();
  },
  options
);
