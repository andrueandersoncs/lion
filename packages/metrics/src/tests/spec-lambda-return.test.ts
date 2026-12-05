import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { findLambdaIfMissingReturns } from "../policy/spec-lambda-return.ts";

const identArb = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{3,12}$/))
);

describe("spec-lambda-return modular policy invariant", () => {
  it.prop(
    "detects bare value-level 4-arg if inside lambda/ts/async-lambda and accepts explicit return or cond",
    {
      fallback: identArb,
      key: identArb,
    },
    ({ fallback, key }) => {
      const badSync = [
        "lambda",
        [["k", "string"]],
        ["if", ["=", "k", ["quote", key]], ["quote", key], ["quote", fallback]],
      ];
      expect(findLambdaIfMissingReturns(badSync).length).toBe(1);

      const badAsync = [
        "ts/async-lambda",
        [["k", "string"]],
        ["if", ["=", "k", ["quote", key]], ["quote", key], ["array/make"]],
      ];
      expect(findLambdaIfMissingReturns(badAsync).length).toBe(1);

      const goodBlock = [
        "lambda",
        [["k", "string"]],
        [
          "block",
          [
            "if",
            ["=", "k", ["quote", key]],
            ["return", ["quote", key]],
            ["return", ["quote", fallback]],
          ],
        ],
      ];
      expect(findLambdaIfMissingReturns(goodBlock).length).toBe(0);

      const goodCond = [
        "lambda",
        [["k", "string"]],
        [
          "cond",
          [
            ["=", "k", ["quote", key]],
            ["quote", key],
          ],
          ["else", ["quote", fallback]],
        ],
      ];
      expect(findLambdaIfMissingReturns(goodCond).length).toBe(0);
    },
    { arbitrary: { runs: 40 } }
  );
});
