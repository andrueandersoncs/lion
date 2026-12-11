import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { pullFromDatabase, pullManyFromDatabase } from "@/logic/pull";
import { safeStdlib } from "@/modules/index";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("Declarative pullFromDatabase / pullManyFromDatabase laziness, nullability, and cycle safety", () => {
  it.effect.prop(
    "defers database reads until Effect execution, returns null on missing keys, fails lazily on unknown relations, and breaks cycles",
    { id: intBetween(1, 500) },
    ({ id }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        // Construct Effects BEFORE declaring relations or asserting facts to verify true Effect laziness.
        const deferredOne = pullFromDatabase(db, "node", id, [
          "id",
          "label",
          { depth: "...", ref: "parent" },
        ]);
        const deferredMany = pullManyFromDatabase(
          db,
          "node",
          [id, id + 999],
          ["id", "label"]
        );
        const unknownRelOne = pullFromDatabase(db, "missing_rel", id, ["*"]);
        const unknownRelMany = pullManyFromDatabase(
          db,
          "missing_rel",
          [id],
          ["*"]
        );

        // Unknown relation fails lazily inside Effect, not synchronously at construction.
        expect(Exit.isFailure(yield* Effect.exit(unknownRelOne))).toBe(true);
        expect(Exit.isFailure(yield* Effect.exit(unknownRelMany))).toBe(true);

        // Declare relation with zero facts: missing keys return null.
        yield* run(
          [
            "relation",
            "node",
            ["id", "label", "parent"],
            { key: ["id"], references: { parent: ["node", "id"] } },
          ],
          safeStdlib,
          { database: db }
        );
        expect(yield* deferredOne).toBeNull();
        expect(yield* deferredMany).toEqual([null, null]);

        // Assert a 2-node cycle AFTER constructing the Effects: running them now observes the inserted data
        // and terminates cleanly without infinite recursion.
        yield* run(
          [
            "fact",
            ["node", id, `n-${id}`, id + 1],
            ["node", id + 1, `n-${id + 1}`, id],
          ],
          safeStdlib,
          { database: db }
        );
        const pulled = yield* deferredOne;
        expect(pulled).toEqual({
          id,
          label: `n-${id}`,
          parent: {
            id: id + 1,
            label: `n-${id + 1}`,
          },
        });
        const pulledMany = yield* deferredMany;
        expect(pulledMany).toEqual([{ id, label: `n-${id}` }, null]);
      }),
    { arbitrary: { runs: 15 } }
  );
});
