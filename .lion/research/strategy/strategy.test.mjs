import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { valid } from "./check.mjs";
import { analyze, grantGame } from "./grant.mjs";
import { direct } from "./oracle.mjs";
import { plan } from "./solve.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const int = (a, b) =>
  Schema.Int.check(Schema.isBetween({ minimum: a, maximum: b }));
const action = Arbitrary.array(
  Arbitrary.all([0, 1, 2].map(() => Arbitrary.schema(int(0, 2)))),
  { maxLength: 7 }
);
const args = {
  initial: int(1, 7),
  answers: Arbitrary.array(Arbitrary.schema(int(0, 7)), { maxLength: 3 }),
  commands: Arbitrary.array(action, { maxLength: 2 }),
};
const support = (m) => [0, 1, 2].filter((i) => m & (1 << i));
const make = ({ initial, commands, answers }) => ({
  states: 3,
  initial: support(initial),
  commands,
  answers: answers.map(support),
});
it.prop(
  "public plans have exactly the direct depth and tied first steps, unchanged by duplicate edges or permutation",
  args,
  (data) => {
    const g = make(data);
    const c = plan(g);
    const root = direct(g);
    expect(valid(g, c)).toBe(true);
    expect(c.rows[0]).toStrictEqual([g.initial, root.depth, root.best]);
    const altered = {
      ...g,
      commands: g.commands.map((edges) => [...edges.toReversed(), ...edges]),
    };
    const copy = plan(altered);
    expect(valid(altered, copy)).toBe(true);
    expect(copy.rows[0]).toStrictEqual(c.rows[0]);
  },
  options
);
it.prop(
  "reachability, exact rank and every decision are needed even away from the root",
  { ...args, pick: int(0, 8) },
  ({ pick, ...data }) => {
    const g = make(data),
      c = plan(g);
    const chosen = pick % c.rows.length;
    const [b, d, best] = c.rows[chosen];
    for (const row of [
      [b, d === null ? 0 : null, best],
      [b, d, best.length ? best.slice(1) : [0]],
      [[], d, best],
    ]) {
      const x = structuredClone(c);
      x.rows[chosen] = row;
      expect(valid(g, x)).toBe(false);
    }
    const changed = { ...g, answers: [...g.answers, []] };
    expect(valid(changed, c)).toBe(false);
    expect(
      valid(g, { ...c, rows: c.rows.filter((_, i) => i !== chosen) })
    ).toBe(false);
    expect(valid(g, { ...c, rows: [...c.rows, c.rows[chosen]] })).toBe(false);
  },
  options
);
it.prop(
  "a repeated report is one public choice but two observed executions",
  {
    source: Schema.Literals(["A", "B"]),
    report: Schema.Literals(["A", "B"]),
    allow: Schema.Boolean,
    n: int(2, 25),
  },
  ({ source, report, allow, n }) => {
    const w = { source, allow, reports: [report] };
    const a = analyze([w]);
    const b = analyze([{ ...w, reports: new Array(n).fill(report) }]);
    expect(a.must).toBe(allow && source === report);
    expect(b).toStrictEqual({ ...a, leaves: new Array(n).fill(a.leaves[0]) });
    const old = grantGame([w]);
    const c = plan(old);
    old.commands[0].length = 0;
    expect(valid(old, c)).toBe(false);
  },
  options
);
it.prop(
  "sparse, empty and ill-formed data cannot authorize a strategy",
  { ...args, bad: Schema.Literals([3, -1, 1.5, "0", null, false]) },
  ({ bad, ...data }) => {
    const g = make(data),
      c = plan(g);
    for (const extra of [
      { initial: [] },
      { initial: [bad] },
      { initial: new Array(1) },
      { answers: new Array(1) },
      { commands: [new Array(1)] },
      { commands: [[new Array(3)]] },
      { commands: [[[bad, 0, 0]]] },
      { cmd: 0 },
    ]) {
      const invalid = { ...g, ...extra };
      expect(() => plan(invalid)).toThrow();
      expect(valid(invalid, { ...c, basis: invalid })).toBe(false);
    }
  },
  options
);
