import { expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { compiler } from "../branch/language.mjs";
import { minimize } from "./machine.mjs";
import { cover, select } from "./select.mjs";
import { collect, compare, requests } from "./terms.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const trials = { arbitrary: { runs } };
const nat = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 20 }));
const interval = Schema.Tuple([nat, nat, nat, Schema.Boolean]);
it.prop(
  "free definitions give a tight disjoint-span bound even on overlapping candidates with the same endpoint",
  {
    items: Arbitrary.array(Arbitrary.schema(interval), { maxLength: 9 }),
    penalty: Schema.Boolean,
  },
  ({ items, penalty }) => {
    const rows = items.map(([start, length, n, guard]) => ({
      start,
      end: start + length + 1,
      weight: n + 1,
      guard,
    }));
    const score = (xs) =>
      xs.reduce((n, x) => n + x.weight - 1 - Number(penalty && x.guard), 0);
    const legal = (xs) =>
      xs.every((v, i) => i === 0 || xs[i - 1].end <= v.start);
    const { gain, sites } = cover(rows, Number(penalty));
    expect(legal(sites) && sites.every((x) => rows.includes(x))).toBe(true);
    expect(score(sites)).toBe(gain);
    let best = 0;
    const order = rows.toSorted((a, b) => a.start - b.start);
    for (let i = 0; i < 2 ** order.length; i++) {
      const xs = order.filter((_, j) => i & (1 << j));
      if (legal(xs)) {
        best = Math.max(best, score(xs));
      }
    }
    expect(gain).toBe(best);
  },
  trials
);
it.prop(
  "two occurrences of a getter keep their distinct requests and the exact spelling inside each scope",
  {
    index: nat,
    neg: Schema.Boolean,
    extra: Schema.Boolean,
    op: Schema.Literals(["===", "!==", "instanceof", "in", "<="]),
  },
  ({ index, neg, extra, op }) => {
    const body = `${neg ? "!" : ""}(x.y ${op} v${index} && x.y ${op} w)`;
    const source = Array.from(
      { length: 5 },
      (_, i) => `function f${i}(x){ if (${body}) return ${i}; }`
    ).join("\n");
    const files = collect({ "a.ts": source });
    const list = files[0].options;
    const read = (mode) => {
      const { rows, entries } = requests(list, mode);
      const q = minimize(rows);
      expect(compare(rows, q)).toBe(q.states.length);
      return entries.map((i) => q.classes[i]);
    };
    const guards = (mode) => read(mode).filter((_, i) => list[i].guard);
    expect(new Set(guards("fixed")).size).toBe(5);
    expect(new Set(guards("text")).size).toBe(5);
    expect(new Set(guards("slots")).size).toBe(1);
    const classes = read("slots");
    list.forEach((x, i) => {
      x.group = classes[i];
    });
    const { library, programs, plan } = select(files, Number(extra));
    expect(plan.uses).toBe(5);
    expect(plan.formal).toBe(4);
    expect(compiler(library)(programs["a.ts"])).toBe(source);
  },
  trials
);
