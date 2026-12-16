import { expect, it } from "@effect/vitest";
import { createSession } from "@lionlang/core";
import { Schema } from "effect";
import { approvals } from "../focus/approval.mjs";
import { focus } from "../focus/focus.mjs";
import { held } from "../focus/held.mjs";
import selection from "../focus/selection.json";
import { source } from "./compare.mjs";
import { grouping } from "./group.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 180_000 };
const code = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 143 }));
const cases = [...approvals()];
it.prop(
  "a checked provisional witness is returned without requesting replay",
  { code },
  ({ code }) => {
    const game = code % 2 ? source(held()) : structuredClone(selection);
    const impl = code % 2 ? grouping : focus;
    game.budget = 3;
    game.actions = game.actions.map((a) => ({
      ...a,
      cost: a.cost * (code + 1),
    }));
    const f = impl(createSession, game);
    const { proposal, after } = f.plan(code % 2 ? "single" : "absent");
    expect(proposal.status).toBe("incomplete");
    expect(proposal.witness).toBeTruthy();
    expect(proposal.cost).toBe(3 * (code + 1));
    expect(after).toBeUndefined();
  },
  options
);
it.prop(
  "one display rule sees positive and missing groups after edits, even with a reserved name taken",
  { code },
  ({ code }) => {
    const c = cases[code],
      input = source(c);
    input.program = [...input.program, ["relation", "display_count_0", ["n"]]];
    const f = grouping(createSession, input);
    const y = input.selected[input.column];
    expect(f.explainCount(y).valid).toBe(c.expected.before.includes(y));
    expect(f.explain(input.selected).valid).toBe(
      c.worlds[0].active.includes(c.selection)
    );
    const t = c.worlds[code % 16];
    expect(f.preview(t.indices).values).toEqual(t.values);
    expect(f.definitions[0][1]).not.toBe("display_count_0");
  },
  options
);
it.prop(
  "the display predicate retains the contribution of different tuples at the same key",
  { code },
  ({ code }) => {
    const c = cases[code],
      f = grouping(createSession, source(c));
    const k = ["remove", "absent", "single", "protect"][code % 4];
    const { proposal, after } = f.plan(k);
    expect(proposal.cost).toBe(c.expected[k]);
    expect(proposal.status).toBe("optimal");
    expect(after).toBeDefined();
    expect(f.check(f.goals[k], { ...proposal, cost: proposal.cost + 1 })).toBe(
      false
    );
  },
  options
);
