/**
 * TLA+ two-state action invariants (`[][A]_v`) via `["was", goal]`.
 *
 * Inside an `invariant`, normal goals read the post-change database state while
 * `["was", goal]` reads the pre-change state. When declared on a static state,
 * `was` sees the stuttering step (pre === post). Any `fact`, `retract`, `rule`,
 * `assuming`, or `journal.commit` transition that violates a two-state action
 * invariant fails and is atomically rolled back.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { MemoryJournalStore, openJournal } from "@/logic/journal";
import { loadDatabase, saveDatabase } from "@/logic/snapshot";
import { element } from "@/logic/tests/programs";
import { stdlib } from "@/modules";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("two-state action invariants (was)", () => {
  it.effect.prop(
    "enforces monotonic epoch [][epoch' >= epoch]_epoch and rolls back regressions atomically",
    { initial: int(0, 50), next: int(0, 50) },
    ({ initial, next }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "epoch", ["k", "n"], { key: "k" }],
            ["fact", ["epoch", "node-1", initial]],
            [
              "invariant",
              [
                "and",
                ["was", ["epoch", "?k", "?old"]],
                ["epoch", "?k", "?new"],
                ["number/lessThan", "?new", "?old"],
              ],
              { assert: "none" },
            ],
          ],
          stdlib,
          { database: db }
        );

        const attempt = yield* Effect.exit(
          run(["fact", ["epoch", "node-1", next]], stdlib, { database: db })
        );
        const current = yield* run(
          ["find", "?n", ["epoch", "node-1", "?n"]],
          stdlib,
          { database: db }
        );
        if (next < initial) {
          expect(attempt._tag).toBe("Failure");
          expect(current).toEqual([initial]);
        } else {
          expect(attempt._tag).toBe("Success");
          expect(current).toEqual([next]);
        }
      })
  );

  it.effect.prop(
    "enforces finite-state machine transitions [][draft -> open -> done] and blocks illegal jumps",
    {
      from: element(["draft", "open", "done"]),
      to: element(["draft", "open", "done"]),
    },
    ({ from, to }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "status", ["id", "state"], { key: "id" }],
            ["relation", "allowed", ["from", "to"]],
            [
              "fact",
              ["allowed", "draft", "draft"],
              ["allowed", "draft", "open"],
              ["allowed", "open", "open"],
              ["allowed", "open", "done"],
              ["allowed", "done", "done"],
              ["status", "job-1", from],
            ],
            [
              "invariant",
              [
                "and",
                ["was", ["status", "?id", "?old"]],
                ["status", "?id", "?new"],
                ["not", ["allowed", "?old", "?new"]],
              ],
              { assert: "none" },
            ],
          ],
          stdlib,
          { database: db }
        );

        const legal =
          from === to ||
          (from === "draft" && to === "open") ||
          (from === "open" && to === "done");
        const exit = yield* Effect.exit(
          run(["fact", ["status", "job-1", to]], stdlib, { database: db })
        );
        const observed = yield* run(
          ["find", "?s", ["status", "job-1", "?s"]],
          stdlib,
          { database: db }
        );
        if (legal) {
          expect(exit._tag).toBe("Success");
          expect(observed).toEqual([to]);
        } else {
          expect(exit._tag).toBe("Failure");
          expect(observed).toEqual([from]);
        }
      })
  );

  it.effect.prop(
    "enforces append-only ledger against retract, works in derived relations, assuming, journal, and snapshots",
    { a: int(1, 20), b: int(21, 40) },
    ({ a, b }) =>
      Effect.gen(function* () {
        const journal = yield* openJournal(new MemoryJournalStore(), stdlib);
        yield* journal.commit([
          "begin",
          ["relation", "entry", ["id", "amt"]],
          ["relation", "total", ["k", "sum"]],
          [
            "rule",
            ["total", "all", ["aggregate/sum", "?amt"]],
            ["entry", "?_", "?amt"],
          ],
          ["fact", ["entry", 1, a]],
          // Append-only on base facts AND non-decreasing derived total!
          [
            "invariant",
            [
              "and",
              ["was", ["entry", "?id", "?amt"]],
              ["not", ["entry", "?id", "?amt"]],
            ],
            { assert: "none" },
          ],
          [
            "invariant",
            [
              "and",
              ["was", ["total", "all", "?old"]],
              ["total", "all", "?new"],
              ["number/lessThan", "?new", "?old"],
            ],
            { assert: "none" },
          ],
        ]);

        // Retracting an existing entry breaks the append-only action invariant.
        const retracted = yield* Effect.exit(
          journal.commit(["retract", ["entry", 1, a]])
        );
        expect(retracted._tag).toBe("Failure");

        // Appending a positive entry passes both action invariants.
        const appended = yield* journal.commit(["fact", ["entry", 2, b]]);
        expect(appended.changed).toBe(true);

        // Counterfactual `assuming` with `was` observes pre- vs post-change state.
        const diff = yield* run(
          [
            "assuming",
            ["fact", ["entry", 3, 10]],
            [
              "find",
              ["array/make", "?old", "?new"],
              [
                "and",
                ["was", ["total", "all", "?old"]],
                ["total", "all", "?new"],
              ],
            ],
          ],
          stdlib,
          { database: journal.database }
        );
        expect(diff).toEqual([[a + b, a + b + 10]]);

        // Snapshot round-trip preserves `was` invariants and continues enforcing them.
        const saved = yield* saveDatabase(journal.database);
        const restored = yield* loadDatabase(saved, stdlib);
        const restoredRetract = yield* Effect.exit(
          run(["retract", ["entry", 2, b]], stdlib, { database: restored })
        );
        expect(restoredRetract._tag).toBe("Failure");
      })
  );
});
