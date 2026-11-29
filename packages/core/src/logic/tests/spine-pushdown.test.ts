/**
 * Property-based tests for out-of-core `RelationSpine` semi-join query pushdown:
 * - Verifies exact equivalence with in-memory Datalog across:
 *   1. In-memory base relation joined with a spilled relation
 *   2. Empty in-memory seed short-circuiting with zero hydration
 *   3. Equality (`=`) and membership (`in`) pushdown into a spilled relation
 *   4. Multi-hop semi-join across two spilled relations (`spilled_a -> spilled_b`)
 * - Confirms `database.hydratedSpines.size === 0` after all pushed-down queries!
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import { MemoryBlockStore } from "@/logic/prolly";
import { spillRelation } from "@/logic/spine";
import { stdlib } from "@/modules";

const keyArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }))
);

describe("out-of-core RelationSpine semi-join pushdown", () => {
  it.effect.prop(
    "matches in-memory answers for joins, equality/in pushdown, and 2-hop spilled joins without hydrating spines",
    { k1: keyArb, k2: keyArb },
    ({ k1, k2 }) =>
      Effect.gen(function* () {
        const memDb = new LogicDatabase();
        const spilledDb = new LogicDatabase();

        const edgeAFacts = Array.from({ length: 60 }, (_, i) => [
          "edge_a",
          i + 1,
          (i + 1) * 10,
        ]);
        const edgeBFacts = Array.from({ length: 60 }, (_, i) => [
          "edge_b",
          (i + 1) * 10,
          `v_${i + 1}`,
        ]);
        const setup = [
          "begin",
          ["relation", "seed", ["id"]],
          ["relation", "empty_seed", ["id"]],
          ["relation", "edge_a", ["src", "mid"]],
          ["relation", "edge_b", ["mid", "val"]],
          ["fact", ["seed", k1], ["seed", k2], ...edgeAFacts, ...edgeBFacts],
        ];

        yield* run(setup, stdlib, { database: memDb });
        yield* run(setup, stdlib, { database: spilledDb });

        const backing = new MemoryBlockStore();
        yield* spillRelation(spilledDb, "edge_a", backing, {
          memtableLimit: 8,
        });
        yield* spillRelation(spilledDb, "edge_b", backing, {
          memtableLimit: 8,
        });
        expect(spilledDb.hydratedSpines.size).toBe(0);

        const queries: unknown[] = [
          // 1. In-memory seed joined with spilled edge_a
          [
            "find",
            ["array/make", "?s", "?m"],
            ["and", ["seed", "?s"], ["edge_a", "?s", "?m"]],
          ],
          // 2. Empty seed short-circuit
          ["find", "?m", ["and", ["empty_seed", "?s"], ["edge_a", "?s", "?m"]]],
          // 3. Equality & in pushdown into spilled edge_a
          ["find", "?m", ["and", ["=", "?s", k1], ["edge_a", "?s", "?m"]]],
          [
            "find",
            "?m",
            ["and", ["in", "?s", ["quote", [k1, k2]]], ["edge_a", "?s", "?m"]],
          ],
          // 4. 2-hop spilled-to-spilled semi-join
          [
            "find",
            ["array/make", "?s", "?v"],
            [
              "and",
              ["seed", "?s"],
              ["edge_a", "?s", "?m"],
              ["edge_b", "?m", "?v"],
            ],
          ],
        ];

        for (const q of queries) {
          const expected = yield* run(q, stdlib, { database: memDb });
          const actual = yield* run(q, stdlib, { database: spilledDb });
          expect(actual).toEqual(expected);
        }

        // Neither spilled relation was ever hydrated into RAM!
        expect(spilledDb.hydratedSpines.size).toBe(0);
      }),
    { arbitrary: { runs: 10 } }
  );
});
