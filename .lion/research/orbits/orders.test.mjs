import { expect, it } from "@effect/vitest";
import { evalLionSync } from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import { beforeAll } from "vitest";
import { allocation, allot, controls, representatives } from "./orders.mjs";

const runs = Number(process.env.LION_RUNS ?? 100);
if (!Number.isSafeInteger(runs) || runs < 1) {
  throw new RangeError("Invalid LION_RUNS");
}
const options = { arbitrary: { runs } };
const lo = Number.MIN_SAFE_INTEGER,
  hi = Number.MAX_SAFE_INTEGER;
const bit = Schema.Literals(["number", "boolean"]);
const int = Schema.Int.check(Schema.isBetween({ minimum: -2, maximum: 2 }));

// The reference independently takes a Cartesian product and records all
// pairwise comparisons plus the Boolean coordinates. Three spare values on
// each side suffice for up to three variables unless the true domain ends.
function check(types, constants, center) {
  const domain = Array.from({ length: 11 }, (_, i) =>
    Number(BigInt(center) + BigInt(i - 5))
  ).filter(Number.isSafeInteger);
  function signature(xs) {
    let code = "";
    const seen = [...constants];
    for (const x of xs) {
      if (typeof x === "boolean") {
        code += x ? "T" : "F";
      } else {
        for (const y of seen) {
          code += x === y ? "=" : x < y ? "<" : ">";
        }
        seen.push(x);
      }
    }
    return code;
  }
  const all = types.reduce(
    (rs, t) =>
      rs.flatMap((r) =>
        (t === "number" ? domain : [true, false]).map((v) => [...r, v])
      ),
    [[]]
  );
  const expected = new Set(all.map(signature));
  const got = [...representatives(types, constants)];
  expect(got.length).toEqual(expected.size);
  expect(new Set(got.map(signature))).toEqual(expected);
  expect([
    ...representatives(types, [...constants, ...constants].reverse()),
  ]).toEqual(got);
  // Every occupied rank starts at the lower boundary or follows its predecessor.
  expect(
    got.every(
      (row) =>
        row.length === types.length &&
        row.every(
          (x, i) =>
            typeof x === types[i] &&
            (typeof x === "boolean" ||
              (Number.isSafeInteger(x) &&
                !Object.is(x, -0) &&
                (x === lo ||
                  constants.includes(x) ||
                  constants.includes(x - 1) ||
                  row.includes(x - 1))))
        )
    )
  ).toBe(true);
}

beforeAll(() => {
  expect(controls()).toMatchObject({
    omission: true,
    chain: true,
    constant: true,
    held: true,
    orders: { total: 13, retained: 12, binary: 8 },
    constants: { extra: [7] },
    stock: { total: 106, changed: 11, misses: [] },
  });
  const triple = new Array(3).fill("number");
  for (const center of [lo + 2, 0, hi - 2]) {
    const anchors = [-2, -1, 0, 1, 2].map((i) => center + i);
    for (let mask = 0; mask < 32; mask++) {
      const chosen = anchors.filter((_, i) => mask & (1 << i));
      check(triple, chosen, center);
      check(["number", "boolean", "number"], chosen, center);
    }
  }
  expect([...representatives([], [])]).toEqual([[]]);
  expect([...representatives(new Array(5).fill("number"), [])]).toHaveLength(
    541
  );
  expect(() => representatives(["string"], [])).toThrow(TypeError);
  for (const invalid of [
    -0,
    1.1,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    hi + 1,
    lo - 1,
    0n,
    "4",
  ]) {
    expect(() => representatives(["number"], [invalid])).toThrow(TypeError);
  }
}, 120_000);

it.prop(
  "one representative for every realizable order, including discrete gaps and clipped boundaries",
  {
    types: Arbitrary.array(Arbitrary.schema(bit), { maxLength: 3 }),
    offsets: Arbitrary.array(Arbitrary.schema(int), { maxLength: 5 }),
    center: Schema.Literals([lo + 2, 0, hi - 2]),
  },
  ({ types, offsets, center }) =>
    check(
      types,
      offsets.map((x) => center + x),
      center
    ),
  options
);
it.prop(
  "a stock cap stated in Lion agrees with direct selection on arbitrary amounts",
  { frozen: Schema.Boolean, request: Schema.Int, stock: Schema.Int },
  ({ frozen, request, stock }) => {
    expect(evalLionSync([allot, frozen, request, stock])).toBe(
      allocation(frozen, request, stock)
    );
  },
  options
);
