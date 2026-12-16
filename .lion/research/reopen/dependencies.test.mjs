import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { createSession } from "../../../packages/core/src/index.ts";
import {
  dependencyEdges,
  isOpaque,
} from "../../../packages/core/src/logic/strata.ts";
import { readingOf } from "../../../packages/core/src/logic/weights.ts";
import {
  dependencies,
  example,
  experiment,
  influence,
  inspect,
  visibleReads,
} from "./dependencies.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const between = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const installed = dependencies();
const source = dependencies(createSession, (rules, bindings) => {
  const actual = [...dependencyEdges(rules).get("ok")].sort();
  expect(visibleReads(rules, bindings)).toEqual(actual);
  expect(rules.length).toBe(1);
  expect(rules[0].body.some(isOpaque)).toBe(false);
  const weighted = readingOf(rules[0]).uses.map((u) => u.relation);
  // A captured relation is visible to dependencyEdges even where it
  // contributes no separate positive tuple occurrence to readingOf.
  const explicit = rules[0].source.some((x) => x[0] === "grant");
  expect([...new Set(weighted)].sort()).toEqual(
    explicit ? ["grant", "issued"] : ["issued"]
  );
  return actual;
});
const cache = new Map();
const no = { argument: false, visible: false, fresh: false, invariant: false };
it.prop(
  "source and dist reproduce the same live checks, omissions, stale observations and refusals",
  {
    id: between(-2, 2),
    bound: Schema.Boolean,
    guarded: Schema.Boolean,
    explicit: Schema.Boolean,
  },
  (flags) => {
    const key = JSON.stringify(flags);
    if (!cache.has(key)) {
      const r = experiment(flags);
      expect(r).toEqual(experiment(flags, createSession));
      cache.set(key, r);
    }
    const r = cache.get(key);
    const captures = flags.bound && flags.guarded;
    const seen = captures || flags.explicit;
    const expected = {
      ...no,
      basis: true,
      visible: seen,
      invariant: seen,
      ground: captures,
      scan: seen,
      fresh: captures,
    };
    expect(inspect(r)).toEqual(expected);
    expect(r.reads.required).toEqual(["grant", "issued"]);
    expect(r.reads.skipped).toEqual(seen ? [] : ["grant"]);
    expect(r.ground.why.absent).toEqual(["ok", 1]);
    expect(r.ground.rows).toEqual([]);
    expect(r.ground.changed.row).toEqual(captures ? [] : [{}]);
    if (seen) {
      expect(r.all.why.absent).toEqual(["ok", 1]);
      expect(r.invariant.edit.error).toBe("LogicError");
    } else {
      expect(r.all.why).toEqual({ fact: ["ok", 1], given: true });
      expect(r.invariant.edit).toEqual([["grant", flags.id]]);
      expect(r.invariant.after.bound).toEqual([]);
    }
    expect(r.all.changed.row).toEqual(seen ? [] : [{ x: 1 }]);
    const i =
      Number(flags.guarded) +
      2 * Number(flags.bound) +
      4 * Number(flags.explicit);
    expect(installed.cases[i].checks).toEqual(expected);
    expect(source.cases[i].checks).toEqual(expected);
  },
  options
);

it.prop(
  "standalone witnesses match the installed traces including state after changing the evidence",
  { mode: Schema.Literals(["ground", "all", "invariant", "simple"]) },
  ({ mode }) => {
    expect(installed.unknown).toEqual([]);
    expect(source.unknown).toEqual([]);
    expect(installed.metrics).toEqual(no);
    expect(source.metrics).toEqual(no);
    expect(installed.known).toBe(8);
    const w = installed.witnesses[mode];
    expect(source.witnesses[mode]).toEqual(w);
    expect(w.live).toBe(false);
    expect(w.bound).toEqual([]);
    if (mode === "invariant") {
      expect(w.present).toEqual([]);
    } else {
      expect(w.before.length).toBe(1);
      expect(w.after).toEqual(mode === "simple" ? [] : w.before);
      expect(w.ground).toEqual(mode === "simple" ? [] : [{}]);
      expect(w.rows).toEqual(mode === "all" ? [{ x: 1 }] : []);
    }
  },
  options
);

it.prop(
  "omitted essential inputs coincide exactly with indistinguishable projections having opposite answers",
  { truth: between(0, 255), mask: between(0, 7) },
  ({ truth, mask }) => {
    const names = ["grant", "issued", "other"];
    const rows = Array.from({ length: 8 }, (_, i) => Boolean(truth & (1 << i)));
    const visible = names.filter((_, i) => mask & (1 << i));
    const r = influence(rows, visible);
    const collisions = [];
    const index = new Map();
    for (const [i, answer] of rows.entries()) {
      const key = i & mask;
      for (const item of index.get(key) ?? []) {
        if (item.answer !== answer) {
          collisions.push([item.i, i]);
        }
      }
      if (!index.has(key)) {
        index.set(key, []);
      }
      index.get(key).push({ i, answer });
    }
    expect(r.collision).toEqual(collisions);
    expect(r.skipped.length === 0).toBe(collisions.length === 0);
    expect(() => influence(rows.slice(0, mask), visible)).toThrow(TypeError);
  },
  options
);
it.prop(
  "a direct explicit grant obligation alone makes the same invariant refuse withdrawal",
  { id: between(0, 3) },
  ({ id }) => {
    if (!cache.has(id)) {
      const p = example("invariant", true);
      function vary(x) {
        if (Array.isArray(x)) {
          if (x[0] === "grant") {
            return ["grant", id];
          }
          return x.map(vary);
        }
        return x;
      }
      expect(() => evalLionSync(vary(p))).toThrow(/breaks an invariant/);
      cache.set(id, true);
    }
    expect(cache.get(id)).toBe(true);
  },
  options
);
