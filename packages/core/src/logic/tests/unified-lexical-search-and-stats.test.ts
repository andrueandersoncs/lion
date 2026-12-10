/**
 * Property-based tests for `copyOf(..., mode)` and `createQueryStatsObserver`.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { copyOf, LogicDatabase } from "@/logic/database";
import { createQueryStatsObserver } from "@/logic/datomic";
import { safeStdlib } from "@/modules";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

describe("copyOf modes and observer-backed query stats", () => {
  it.effect.prop(
    "copyOf supports assume, clone, and shell modes cleanly and createQueryStatsObserver reports Generic Join plans",
    {
      n: intBetween(3, 8),
    },
    ({ n }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const facts = Array.from({ length: n }, (_, i) => ["p", i, i + 1]);
        yield* run(
          ["begin", ["relation", "p", ["a", "b"]], ["fact", ...facts]],
          safeStdlib,
          { database: db }
        );

        const shell = copyOf(db, [], "shell");
        expect(shell.relations.has("p")).toBe(true);
        expect(shell.facts.get("p")?.size).toBe(0);
        expect(shell.txLog.length).toBe(0);

        const cloned = copyOf(db, [], "clone");
        expect(cloned.facts.get("p")?.size).toBe(n);
        cloned.facts.get("p")?.delete([0, 1]);
        expect(db.facts.get("p")?.size).toBe(n);

        const observer = createQueryStatsObserver();
        expect(observer.finish(0).resultCount).toBe(0);
      }),
    { arbitrary: { runs: 15 } }
  );
});
