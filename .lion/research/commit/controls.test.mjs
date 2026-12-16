import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { beforeAll } from "vitest";
import { compare, controls, rules, width } from "./controls.mjs";
import { commit, render } from "./law.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const index = (maximum) =>
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum }));
const values = [
  undefined,
  null,
  0,
  -0,
  1,
  -1,
  false,
  true,
  "",
  "0",
  "a",
  Number.NaN,
  [],
  {},
  Number.POSITIVE_INFINITY,
];
const ruleIndex = index(rules.length - 1);
beforeAll(() => {
  const result = controls();
  expect(result).toMatchObject({
    refuse: true,
    rules: 80,
    checks: 240,
    faults: 736,
    wrote: { trace: [0, 2, 3, "finally"] },
    repeated: { trace: [0, 2, 3, "finally"] },
    coercions: [0, 1, "coerce 0", "coerce 1", "finally"],
    first: { out: { kind: "throw", value: false } },
    retried: { out: { kind: "throw", value: 1 } },
  });
  expect(result.right.out).toEqual(result.disguised.out);
  expect(result.right.trace).not.toEqual(result.disguised.trace);
});

it.prop(
  "host, interpreter and printed exits observe the same prefix when a read or exhaustion throws",
  {
    rule: ruleIndex,
    rows: index(6),
    offset: index(18),
    ids: Schema.Tuple(
      Array.from({ length: 18 }, () => index(values.length - 1))
    ),
  },
  ({ rule, rows, offset, ids }) => {
    const op = rules[rule];
    const cells = ids.slice(0, rows * width(op)).map((i) => values[i]);
    const full = compare(op, cells);
    const seen = full.trace.slice(0, -1);
    expect(full.trace.at(-1)).toBe("finally");
    expect(seen.filter((x) => x === "next").length).toBe(
      Number(full.out.kind === "next")
    );
    const position = offset % seen.length;
    const point = seen[position] === "next" ? cells.length : seen[position];
    const interrupted = compare(op, cells, point);
    expect(interrupted).toEqual({
      out: { kind: "fault" },
      trace: [...seen.slice(0, position + 1), "finally"],
    });
    const skipped = cells.findIndex((_, i) => !seen.includes(i));
    if (skipped >= 0) {
      expect(compare(op, cells, skipped)).toEqual(full);
    }
  },
  options
);

it.prop(
  "unknown rules and incomplete inputs fail before either continuation can act",
  {
    rule: ruleIndex,
    rows: index(6),
    bad: Schema.Literals(["constructor", "absent", "<=>", "toString"]),
  },
  ({ rule, rows, bad }) => {
    const op = rules[rule];
    const size = rows * width(op);
    let attempts = 0;
    const effect = () => ++attempts;
    for (const invalid of [
      { ...op, test: bad },
      { ...op, exit: bad },
    ]) {
      expect(() => commit(invalid, effect, size, effect)).toThrow(RangeError);
      expect(() => render(invalid, new Array(size).fill("x"))).toThrow(
        RangeError
      );
    }
    if (width(op) > 1) {
      expect(() => commit(op, effect, size + 1, effect)).toThrow(RangeError);
      expect(() => render(op, new Array(size + 1).fill("x"))).toThrow(
        RangeError
      );
    }
    expect(() => commit(op, effect, -1, effect)).toThrow(RangeError);
    expect(attempts).toBe(0);
  },
  options
);
