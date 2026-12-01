import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { loadDatabase, saveDatabase } from "@/logic/snapshot";
import { stdlib } from "@/modules";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))
);

const shortId = Arbitrary.schema(
  Schema.String.check(Schema.isPattern(/^[a-z]{1,6}$/))
);

describe("additive relation evolution (backfill)", () => {
  it.effect.prop(
    "appending columns with typed backfill migrates all existing facts atomically and round-trips through snapshots",
    {
      defaultScore: smallInt,
      rows: Arbitrary.array(Arbitrary.all({ id: shortId, msg: shortId }), {
        minLength: 1,
        maxLength: 5,
      }),
    },
    ({ defaultScore, rows }) =>
      Effect.gen(function* () {
        const uniqueRows = [
          ...new Map(rows.map((r) => [r.id, r] as const)).values(),
        ];
        const program = [
          "begin",
          ["relation", "attempt", ["id", "msg"], { key: "id" }],
          ["fact", ...uniqueRows.map((r) => ["attempt", r.id, r.msg])],
          [
            "relation",
            "attempt",
            ["id", "msg", "score", "note"],
            {
              backfill: { score: defaultScore },
              key: "id",
            },
          ],
        ];
        const db = yield* loadDatabase(program, stdlib);
        const beforeSnap = yield* run(
          [
            "find",
            ["array/make", "?id", "?m", "?s", "?n"],
            ["attempt", "?id", "?m", "?s", "?n"],
          ],
          stdlib,
          { database: db }
        );
        const reloaded = yield* loadDatabase(yield* saveDatabase(db), stdlib);
        const afterSnap = yield* run(
          [
            "find",
            ["array/make", "?id", "?m", "?s", "?n"],
            ["attempt", "?id", "?m", "?s", "?n"],
          ],
          stdlib,
          { database: reloaded }
        );

        const expected = uniqueRows
          .map((r) => [r.id, r.msg, defaultScore, null])
          .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
        expect(beforeSnap).toEqual(expected);
        expect(afterSnap).toEqual(expected);
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "widening a relation key succeeds iff the newly added key column declares a non-null backfill, and rejects null/omitted backfills without mutating existing rows",
    {
      id: shortId,
      tenant: shortId,
      useNull: Arbitrary.schema(Schema.Boolean),
    },
    ({ id, tenant, useNull }) =>
      Effect.gen(function* () {
        const db = yield* loadDatabase(
          [
            "begin",
            ["relation", "rec", ["id", "val"], { key: "id" }],
            ["fact", ["rec", id, 42]],
          ],
          stdlib
        );
        const evolveForm = [
          "relation",
          "rec",
          ["id", "val", "tenant"],
          {
            backfill: { tenant: useNull ? null : tenant },
            key: ["id", "tenant"],
          },
        ];
        if (useNull) {
          const err = yield* Effect.flip(
            run(evolveForm, stdlib, { database: db })
          );
          expect(String(err)).toContain("non-null backfill");
          const intact = yield* run(
            ["find", ["array/make", "?i", "?v"], ["rec", "?i", "?v"]],
            stdlib,
            { database: db }
          );
          expect(intact).toEqual([[id, 42]]);
        } else {
          yield* run(evolveForm, stdlib, { database: db });
          const migrated = yield* run(
            [
              "find",
              ["array/make", "?i", "?v", "?t"],
              ["rec", "?i", "?v", "?t"],
            ],
            stdlib,
            { database: db }
          );
          expect(migrated).toEqual([[id, 42, tenant]]);
        }
      }),
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "rejects non-additive evolution (renamed/shrunk columns or unknown backfill columns) atomically",
    {
      badCol: shortId,
      id: shortId,
    },
    ({ badCol, id }) =>
      Effect.gen(function* () {
        const db = yield* loadDatabase(
          [
            "begin",
            ["relation", "item", ["id", "label"], { key: "id" }],
            ["fact", ["item", id, "v1"]],
          ],
          stdlib
        );
        const renameErr = yield* Effect.flip(
          run(
            [
              "relation",
              "item",
              ["id", "renamed", "extra"],
              { backfill: { extra: 0 }, key: "id" },
            ],
            stdlib,
            { database: db }
          )
        );
        expect(String(renameErr)).toContain("appending new columns");

        const unknownCol = `z_${badCol}`;
        const unknownErr = yield* Effect.flip(
          run(
            [
              "relation",
              "item",
              ["id", "label", "extra"],
              { backfill: { [unknownCol]: 1 }, key: "id" },
            ],
            stdlib,
            { database: db }
          )
        );
        expect(String(unknownErr)).toContain(
          "not among the newly added columns"
        );
      }),
    { arbitrary: { runs: 25 } }
  );
});
