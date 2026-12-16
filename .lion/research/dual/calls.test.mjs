import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { compare, forms } from "./calls.mjs";
import { ask } from "./law.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const length = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 }));
const item = Schema.NullOr(
  Schema.Literals([0, 1, -1, false, true, "zero", "one"])
);
const tuple = (schema) =>
  Schema.Tuple(Array.from({ length: 10 }, () => schema));
const reply = Schema.Literals([true, false, "bad", "throw"]);

it.prop(
  "the derived answer, exact failure and ordered effects agree with closed Lion calls",
  {
    name: Schema.Literals(forms),
    n: length,
    data: tuple(item),
    answers: tuple(reply),
    fallback: Schema.Literals(["absent", "given", "throw"]),
    value: item,
    lambda: Schema.Boolean,
  },
  ({ name, n, data, answers, fallback, value, lambda }) => {
    const items = data.slice(0, n);
    const replies = answers.slice(0, n);
    const { lion, derived } = compare({
      name,
      items,
      replies,
      fallback,
      value,
      lambda,
    });
    expect(lion).toEqual(derived);
    const supply = name === "array/find" && fallback !== "absent";
    // Independent expectations from the five public contracts. The
    // implementation under test uses the declarations in derive.mjs.
    const decisive = name !== "and" && name !== "array/every?";
    const last = replies.findIndex(
      (r) => typeof r !== "boolean" || r === decisive
    );
    const reads = supply && fallback === "throw" ? 0 : last < 0 ? n : last + 1;
    expect(lion.trace).toEqual([
      ...(supply ? ["fallback"] : []),
      ...items.slice(0, reads).map((x, i) => [i, x]),
    ]);
  },
  options
);

it.prop(
  "the first witness stays fixed under full inspection even when all payloads are equal",
  { n: length, arr: tuple(Schema.Boolean), unit: Schema.Boolean, data: item },
  ({ n, arr, unit, data }) => {
    const replies = arr.slice(0, n);
    const index = replies.indexOf(!unit);
    for (const all of [true, false]) {
      const trace = [];
      const result = ask(unit, all, new Array(n).fill(data), (x, i) => {
        trace.push([i, x]);
        return replies[i];
      });
      expect(result).toEqual({ truth: index < 0 ? unit : !unit, index });
      const reads = all || index < 0 ? n : index + 1;
      expect(trace).toEqual(Array.from({ length: reads }, (_, i) => [i, data]));
    }
  },
  options
);

it.prop(
  "an eager suffix changes a successful Lion result into a failure after the decisive reply",
  {
    name: Schema.Literals(forms),
    bad: Schema.Literals(["bad", "throw"]),
    value: item,
    lambda: Schema.Boolean,
  },
  ({ name, bad, value, lambda }) => {
    // Force a decisive first reply independently of the tested unit table.
    const hit = name !== "and" && name !== "array/every?";
    const { lion, all, switched } = compare({
      name,
      items: [value, value],
      replies: [hit, bad],
      fallback: "given",
      value,
      lambda,
    });
    expect(lion.answer).toBe(name === "array/find" ? value : hit);
    expect(all.error).toBe(bad === "bad" ? "LogicError" : "callback");
    expect(switched).toBe(true);
    expect(all.trace).toEqual([...lion.trace, [1, value]]);
  },
  options
);
