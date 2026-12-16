import invariant from "node:assert/strict";
import { expect, it } from "@effect/vitest";
import { createSession } from "@lionlang/core";
import { Schema } from "effect";
import { approvals } from "./approval.mjs";
import { focus, pullback, viewOf } from "./focus.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const code = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: 65_535 })
);
const cases = [...approvals()];
function holds(t, m) {
  if (t[0] === "and") {
    return t.slice(1).every((x) => holds(x, m));
  }
  if (t[0] === "or") {
    return t.slice(1).some((x) => holds(x, m));
  }
  if (t[0] === "not") {
    return !holds(t[1], m);
  }
  return (m & (1 << t[1])) !== 0;
}
it.prop(
  "every truth assignment realizes the requested postcondition on four match indicators",
  { code },
  ({ code }) => {
    const fn = (xs) =>
      (code & (1 << xs.reduce((m, i) => m | (1 << i), 0))) !== 0;
    const goal = pullback(
      [0, 1, 2, 3].map((i) => ["match", i]),
      fn
    );
    for (let mask = 0; mask < 16; mask++) {
      invariant.equal(holds(goal, mask), Boolean((code >> mask) & 1));
    }
  },
  options
);
it.prop(
  "every active match is bound to the selected tuple and projection under each ownership edit",
  { code },
  ({ code }) => {
    const c = cases[code % cases.length],
      s = createSession();
    s.evalSync(c.program);
    const v = viewOf(c.view, c.column);
    const at = c.worlds[(code >> 8) % 16];
    const result = v.read(
      (t) => s.evalSync(t),
      at.indices.map((i) => c.actions[i].edit)
    );
    expect(result.values).toEqual(at.values);
    expect(result.bindings.map((x) => JSON.stringify(x)).sort()).toEqual(
      at.active.map((i) => JSON.stringify(c.tuples[i])).sort()
    );
    const x = c.tuples[c.selection];
    const m = s.evalSync(["query", v.membership(x[c.column])]);
    expect(m.length > 0).toBe(c.expected.before.includes(x[c.column]));
    expect(() => viewOf([c.view[0], "?t", "?t"], 0)).toThrow();
  },
  options
);
it.prop(
  "the composed client checks the requested witness and returns a replay in the same basis",
  { index: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 143 })) },
  ({ index }) => {
    const c = cases[index];
    const f = focus(createSession, {
      ...c,
      selected: c.tuples[c.selection],
      budget: 128,
    });
    const row = f.why(c.tuples[c.selection]);
    expect(row.valid).toBe(c.worlds[0].active.includes(c.selection));
    const { proposal, after } = f.plan("remove");
    expect(proposal.cost).toEqual(c.expected.remove);
    invariant.ok(
      after.bindings.every(
        (t) => JSON.stringify(t) !== JSON.stringify(c.tuples[c.selection])
      )
    );
    expect(
      f.check(f.goals.remove, { ...proposal, cost: proposal.cost + 1 })
    ).toBe(false);
  },
  options
);
