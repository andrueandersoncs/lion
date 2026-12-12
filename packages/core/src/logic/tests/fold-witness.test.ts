import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { LogicDatabase } from "@/logic/database";
import { keptBy } from "@/logic/weights";
import { attempt } from "./programs";

const positive = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 }))
);
describe("incremental derivation witnesses", () => {
  it.effect.prop(
    "shared aggregate recomputes the remaining exact total after removing a distinct contributor",
    { a: positive, b: positive },
    ({ a, b }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const rows = ["find", "?total", ["amount", "?total"]];
        const first = ["sourceA", 1, a];
        const result = yield* attempt(
          [
            "begin",
            ["relation", "sourceA", ["id", "n"]],
            ["relation", "sourceB", ["id", "n"]],
            ["relation", "amount", ["total"]],
            ...["sourceA", "sourceB"].map((source) => [
              "rule",
              ["amount", ["aggregate/sum", ["number/multiply", "?n", 2]]],
              [source, "?id", "?n"],
            ]),
            ["fact", first, ["sourceB", 2, b]],
            rows,
          ],
          db
        );
        expect(result).toEqual({ ok: true, value: [2 * (a + b)] });
        expect(yield* attempt(["begin", ["retract", first], rows], db)).toEqual(
          { ok: true, value: [2 * b] }
        );
      }),
    { arbitrary: { runs: 12 } }
  );
  it.effect.prop(
    "a two-edge acyclic path needs one more derivation than a direct edge",
    { a: positive },
    ({ a }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        expect(
          yield* attempt(
            [
              "begin",
              ["relation", "edge", ["from", "to"]],
              ["relation", "path", ["from", "to"]],
              ["rule", ["path", "?x", "?y"], ["edge", "?x", "?y"]],
              [
                "rule",
                ["path", "?x", "?z"],
                ["path", "?x", "?y"],
                ["edge", "?y", "?z"],
              ],
              ["fact", ["edge", a, a + 1], ["edge", a + 1, a + 2]],
              ["find", "?x", ["path", "?x", a + 2]],
            ],
            db
          )
        ).toEqual({ ok: true, value: [a, a + 1] });
        yield* attempt(["query", ["path", "?x", "?y"]], db);
        const levels = db.model
          ? keptBy(db.model)
              .filter((row) => row.relation === "path")
              .map((row) => row.from)
              .sort()
          : [];
        expect(levels).toEqual([0, 0, 1]);
      }),
    { arbitrary: { runs: 8 } }
  );
});
