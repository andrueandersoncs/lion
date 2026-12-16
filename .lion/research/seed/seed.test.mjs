import { expect, it } from "@effect/vitest";
import { Schema } from "effect";
import { interpret } from "./seed.mjs";

const options = { arbitrary: { runs: Number(process.env.LION_RUNS ?? 100) } };
const any = Schema.Literals([0, 1, false, true, null, "", "value"]);
const fn = (name, keys, body, nil = false) => ({
  name,
  params: keys.map((x) => [x, "unknown"]),
  body,
  nullAsUndefined: nil,
});
it.prop(
  "array reads preserve present null without a fallback and distinguish missing and false values",
  { x: any, y: any, absent: Schema.Boolean },
  ({ x, y, absent }) => {
    const a = interpret({
      functions: [
        fn(
          "test",
          ["xs", "default"],
          [
            "array/make",
            ["array/at", "xs", 0],
            ["array/at", "xs", 0, "default"],
            ["object/get", { key: "default" }, "key", 0],
          ]
        ),
      ],
    });
    const row = absent ? [] : [x];
    expect(a.test(row, y)).toEqual([row[0], row[0] ?? y, y]);
  },
  options
);
it.prop(
  "a function owns its null convention across tail transfers and closures",
  { one: Schema.Boolean, two: Schema.Boolean, x: any },
  ({ one, two, x }) => {
    const a = interpret({
      functions: [
        fn(
          "a",
          [],
          [
            "array/make",
            null,
            ["quote", null],
            ["b"],
            ["lambda", ["v"], ["array/make", "v", null]],
          ],
          one
        ),
        fn("b", [], null, two),
        fn("c", [], ["b"], one),
      ],
    });
    const [lit, q, b, k] = a.a();
    expect([lit, q, b, k(x), a.c()]).toEqual([
      one ? undefined : null,
      null,
      two ? undefined : null,
      [x, one ? undefined : null],
      two ? undefined : null,
    ]);
  },
  options
);
it.prop(
  "a selected branch runs with the bound value and leaves an unused error untouched",
  { x: any, left: Schema.Boolean, right: Schema.Boolean },
  ({ x, left, right }) => {
    const raise = ["func/raise", ["quote", "selected"]];
    const a = interpret({
      functions: [
        fn(
          "get",
          ["k", "l", "r"],
          [
            "begin",
            ["define", "v", "k"],
            [
              "cond",
              [["or", "l", ["and", "r", ["not", "l"]]], "v"],
              ["else", raise],
            ],
          ]
        ),
      ],
    });
    if (left || right) {
      expect(a.get(x, left, right)).toEqual(x);
    } else {
      expect(() => a.get(x, left, right)).toThrow("selected");
    }
  },
  options
);
it.prop(
  "a tail-recursive compiler loop runs through its end without growing the host stack",
  { n: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })) },
  ({ n }) => {
    const a = interpret({
      functions: [
        fn(
          "count",
          ["n", "s"],
          [
            "cond",
            [["=", "n", 0], "s"],
            [
              "else",
              ["count", ["number/subtract", "n", 1], ["number/add", "s", 2]],
            ],
          ]
        ),
      ],
    });
    const k = n === 0 ? 15_000 : n;
    expect(a.count(k, 1)).toEqual(2 * k + 1);
  },
  options
);
