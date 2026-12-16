import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import {
  buildWindowSegmentTree,
  queryWindowRange,
} from "../../../packages/core/src/logic/window-segment-tree.ts";
import original from "../../../specs/aggregate-kernel.lion.json";
import { interpret } from "../seed/seed.mjs";
import { reversed } from "./assemble.mjs";
import { derive } from "./order.mjs";
import { frame } from "./window.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new Error("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 300_000 };
const orders = [original, reversed(original)].map((s) => derive(s, interpret));
const bounded = (minimum, maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const small = bounded(-6, 6);
it.prop(
  "the chosen occurrence is exactly the one passing every rival test",
  {
    rows: Schema.Array(Schema.Tuple([small, small])).check(
      Schema.isMinLength(1),
      Schema.isMaxLength(30)
    ),
    greatest: Schema.Boolean,
    reverse: Schema.Boolean,
  },
  ({ rows, greatest, reverse }) => {
    const { prefer } = orders[Number(reverse)];
    const scan = rows.reduce((a, b) =>
      prefer(greatest, b[0] - a[0], b[1] - a[1]) ? b : a
    );
    const ranked = rows.toSorted((a, b) => (reverse ? -1 : 1) * (a[1] - b[1]));
    const winners = ranked.filter(([key], i) =>
      ranked.every(([other], j) => {
        const difference = greatest ? key - other : other - key;
        return j < i ? difference > 0 : difference >= 0;
      })
    );
    expect(winners).toHaveLength(1);
    expect(winners[0]).toBe(scan);
    if (!reverse) {
      const op = greatest ? "argMax" : "argMin";
      expect(evalLionSync([`aggregate/${op}`, ["quote", rows]])).toBe(scan[1]);
      expect(
        queryWindowRange(buildWindowSegmentTree(rows, op), 0, rows.length)
      ).toBe(scan[1]);
    }
  },
  options
);
it.prop(
  "a comparison agreeing only on the 18 sign representatives cannot enter the compiler",
  {
    boundary: bounded(2, 99_999),
    sign: Schema.Boolean,
  },
  ({ boundary, sign }) => {
    const s = structuredClone(original);
    const fn = s.functions.find((f) => f.name === "prefersByKey");
    const extra = ["=", "valueOrder", sign ? boundary : -boundary];
    fn.body = ["cond", [extra, sign], ["else", fn.body]];
    const probe = sign ? boundary : -boundary;
    expect(interpret(s).prefersByKey(false, 0, probe)).not.toBe(
      orders[0].prefer(false, 0, probe)
    );
    expect(() => derive(s, interpret)).toThrow("sign comparisons");
    fn.body = ["or", fn.body[2][1], ["=", "keyOrder", 0]];
    expect(() => derive(s, interpret)).toThrow("nonlexicographic preference");
  },
  options
);
it.prop(
  "a trailing partial block may change which equal record survives a window",
  {
    size: bounded(32, 70),
    end: bounded(16, 30),
    greatest: Schema.Boolean,
  },
  ({ size, end, greatest }) => {
    const op = greatest ? "argMax" : "argMin";
    const order = (n) =>
      Object.keys(evalLionSync(frame(n, op, 16, "record", end))[0]).join("");
    expect(order(31)).toBe("ab");
    expect(order(size)).toBe("ba");
  },
  options
);
