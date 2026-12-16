import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import bids from "./bids.json";
import { ordered } from "./compare.mjs";
import { groups } from "./groups.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("Invalid LION_RUNS");
}
const opts = { arbitrary: { runs }, timeout: 240_000 };
const value = Schema.Int.check(Schema.isBetween({ minimum: -11, maximum: 11 }));
const column = Schema.Literals([
  "aggregate/min",
  "aggregate/max",
  "aggregate/argMin",
  "aggregate/argMax",
]);
const request = {
  prices: Schema.Array(value).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(6)
  ),
  names: Schema.Array(column).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(3)
  ),
  mask: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 63 })),
};
it.prop(
  "every observed tuple is available on a subinstance of the selected matches",
  request,
  ({ prices, names, mask }) => {
    const rows = prices.map((p, i) => [p, i]);
    const fields = names.map((op) => [
      op,
      op.includes("arg") ? ["array/make", "?price", "?vendor"] : "?price",
    ]);
    const source = {
      rows,
      rule: ["rule", ["winners", ...fields], bids.rule[2]],
    };
    const q = groups(evalLionSync, source),
      p = q.prove();
    const ids = prices.map((_, i) => i).filter((i) => mask & (1 << i));
    expect(p.width).toBe(new Set(names).size);
    if (!ids.length) {
      expect(q.answer(ids)).toBeNull();
      return;
    }
    const expected = ordered(source, ids);
    expect(q.answer(ids)).toEqual(expected);
    expect(
      p.instances
        .filter(
          (x) => x.ids.length <= p.width && x.ids.every((i) => ids.includes(i))
        )
        .map((x) => x.answer)
    ).toContainEqual(expected);
  },
  opts
);
it.prop(
  "checking is bound to the original question, including the exact rows and complete response",
  { a: value, b: value },
  ({ a, b }) => {
    const src = {
      rule: structuredClone(bids.rule),
      rows: [
        [a, 1],
        [b, 2],
      ],
    };
    const q = groups(evalLionSync, src);
    const proof = q.prove();
    expect(q.check(proof)).toBe(true);
    proof.rule[1][1][0] = "aggregate/argMax";
    expect(q.check(proof)).toBe(false);
    src.rows[0][0]++;
    const stale = groups(evalLionSync, src).prove();
    expect(q.check(stale)).toBe(false);
    const missing = q.prove();
    missing.instances.pop();
    expect(q.check(missing)).toBe(false);
    const wrong = q.prove();
    wrong.instances[0].answer[0]++;
    expect(q.check(wrong)).toBe(false);
  },
  opts
);
it.prop(
  "a nonselecting aggregate or an extra body literal cannot silently acquire the bound",
  {
    name: Schema.Literals([
      "sum",
      "mean",
      "count",
      "collect",
      "union",
      "unique",
      "median",
      "variance",
      "countUnique",
    ]),
    price: value,
  },
  ({ name, price }) => {
    const rule = structuredClone(bids.rule);
    const subject = { rows: [[price, 1]], rule };
    rule[1][1] = [`aggregate/${name}`, "?price"];
    expect(() => groups(evalLionSync, subject)).toThrow("Outside");
    rule[1][1] = ["aggregate/min", "?price"];
    rule.push(["number/lessThan", "?price", 2]);
    expect(() => groups(evalLionSync, subject)).toThrow("Outside");
  },
  opts
);
