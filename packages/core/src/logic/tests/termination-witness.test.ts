import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { stdlib } from "@/modules";
import { attempt } from "./programs";

const stepArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 }))
);
describe("finite guard witnesses", () => {
  it.effect.prop(
    "numeric induction must reject a growing step even with a terminating base",
    { step: stepArb },
    ({ step }) =>
      Effect.gen(function* () {
        const actual = yield* attempt(
          [
            "begin",
            [
              "define",
              "bad",
              [
                "lambda",
                ["n"],
                [
                  "cond",
                  [["number/equals?", "n", 0], 0],
                  [
                    "else",
                    ["number/add", 1, ["bad", ["number/add", "n", step]]],
                  ],
                ],
              ],
            ],
            [
              "query",
              [
                "not",
                [
                  "exists",
                  ["?n"],
                  [
                    "and",
                    ["schema/fits?", "?n", "value/integer?"],
                    ["number/greaterThanOrEqualTo", "?n", 0],
                    ["number/lessThan", ["bad", "?n"], 0],
                  ],
                ],
              ],
            ],
          ],
          new LogicDatabase()
        );
        expect(actual).toMatchObject({
          ok: false,
          message: expect.stringContaining("does not strictly decrease"),
        });
      }),
    { arbitrary: { runs: 4 } }
  );
  it.effect.prop(
    "a finite chain respects depth even without a cycle",
    { length: stepArb },
    ({ length }) =>
      Effect.gen(function* () {
        const pulled = yield* run(
          [
            "begin",
            ["relation", "node", ["id", "name"], { key: "id" }],
            [
              "relation",
              "next_node",
              ["from_id", "to_id"],
              {
                references: { from_id: ["node", "id"], to_id: ["node", "id"] },
              },
            ],
            [
              "fact",
              ...Array.from({ length: length + 2 }, (_, i) => [
                "node",
                `n${i}`,
                `v${i}`,
              ]),
            ],
            [
              "fact",
              ...Array.from({ length: length + 1 }, (_, i) => [
                "next_node",
                `n${i}`,
                `n${i + 1}`,
              ]),
            ],
            [
              "db/pull",
              "node",
              "n0",
              ["quote", ["id", { ref: "next_node", depth: 2 }]],
            ],
          ],
          stdlib
        );
        expect(pulled).toMatchObject({
          id: "n0",
          next_node: [{ id: "n1", next_node: [] }],
        });
      }),
    { arbitrary: { runs: 4 } }
  );
});
