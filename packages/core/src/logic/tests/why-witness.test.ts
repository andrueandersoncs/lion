import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { stdlib } from "@/modules";

const number = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))
);
describe("finite explanation witnesses", () => {
  it.effect.prop(
    "a diamond expands a shared absence exactly once",
    { n: number },
    ({ n }) =>
      Effect.gen(function* () {
        const proof = yield* run(
          [
            "begin",
            ...["base", "x1", "x2", "goal", "missing"].map((s) => [
              "relation",
              s,
              ["x"],
            ]),
            ...["x1", "x2"].flatMap((name) => [
              ["rule", [name, "?x"], ["missing", "?x"]],
              ["rule", ["goal", "?x"], [name, "?x"]],
            ]),
            ["rule", ["missing", "?x"], ["base", "?x"]],
            ["why", ["goal", n]],
          ],
          stdlib
        );
        const nodes = (
          proof as { because: { but: { because: { but: unknown }[] } }[] }
        ).because.map((branch) => branch.but.because[0]?.but);
        expect(nodes).toHaveLength(2);
        expect(nodes).toContainEqual({ absent: ["missing", n] });
        expect(nodes).toContainEqual(
          expect.objectContaining({
            absent: ["missing", n],
            because: [
              expect.objectContaining({
                but: { absent: ["base", n], because: [] },
              }),
            ],
          })
        );
      }),
    { arbitrary: { runs: 8 } }
  );
  it.effect.prop(
    "a direct edge must win over a later derivation of the same path",
    { a: number },
    ({ a }) =>
      Effect.gen(function* () {
        const proof = yield* run(
          [
            "begin",
            ["relation", "edge", ["u", "v"]],
            ["relation", "path", ["u", "v"]],
            [
              "rule",
              ["path", "?x", "?z"],
              ["path", "?x", "?y"],
              ["edge", "?y", "?z"],
            ],
            ["rule", ["path", "?x", "?y"], ["edge", "?x", "?y"]],
            [
              "fact",
              ["edge", a, a + 1],
              ["edge", a, a + 2],
              ["edge", a + 1, a + 2],
            ],
            ["query", ["path", "?x", "?y"]],
            ["why", ["path", a, a + 2]],
          ],
          stdlib
        );
        expect(proof).toMatchObject({
          because: [{ fact: ["edge", a, a + 2], given: true }],
        });
      }),
    { arbitrary: { runs: 8 } }
  );
});
