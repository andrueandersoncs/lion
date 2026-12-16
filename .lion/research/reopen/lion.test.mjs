import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Schema } from "effect";
import { interpret as suffix } from "../requests/lion.mjs";
import { interpret } from "./lion.mjs";
import { example } from "./matrix.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs }, timeout: 120_000 };
const upTo = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const cases = {
  current: Schema.Boolean,
  other: Schema.Boolean,
  id: upTo(1000),
  width: upTo(5),
  level: upTo(3),
  active: upTo(1000),
};

it.prop(
  "after a change the first rejected arm can win again only inside the same pending conditional",
  cases,
  (params) => {
    const p = { ...params, inactive: -1 };
    const same = example(p);
    expect(suffix(same)).toBe(-1);
    for (const kind of ["together", "eval", "split"]) {
      const program = example({ ...p, kind });
      const expected = kind === "split" ? -1 : params.active;
      expect(interpret(program)).toBe(expected);
      expect(evalLionSync(program)).toBe(expected);
    }
  },
  options
);

it.prop(
  "the location of the next question changes which failure can be reached",
  { ...cases, changed: Schema.Boolean },
  (p) => {
    for (const kind of ["earlier", "later", "recovered", "repeat"]) {
      const reached =
        kind === "recovered" ? !p.changed : kind !== "later" && p.changed;
      const program = example({ ...p, kind });
      for (const evaluate of [interpret, evalLionSync]) {
        if (reached) {
          expect(() => evaluate(program)).toThrow(
            expect.objectContaining({
              _tag: "ArithmeticError",
              message: "number/divide: 1 ÷ 0 has no finite result.",
            })
          );
        } else {
          expect(evaluate(program)).toBe(22);
        }
      }
    }
  },
  options
);

it.prop(
  "fields and already chosen leaves keep earlier values while guard consumers observe the destination",
  { ...cases, changed: Schema.Boolean },
  (p) => {
    const expected = p.current !== p.changed;
    const check = { wait: true, check: p.current };
    for (const [kind, value] of Object.entries({
      data: check,
      leaf: check,
      held: expected,
      match: expected,
      read: expected,
      lookup: p.other || expected,
    })) {
      const program = example({ ...p, kind });
      expect(interpret(program)).toEqual(value);
      expect(evalLionSync(program)).toEqual(value);
    }
  },
  options
);
