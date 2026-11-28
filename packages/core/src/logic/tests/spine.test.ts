import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import {
  MemoryObjectStore,
  ObjectStoreBlockStore,
  sweepUnreferencedBlocks,
} from "@/logic/object-store";
import { MemoryBlockStore, snapshotDatabaseToProlly } from "@/logic/prolly";
import {
  evictSpilledRelations,
  hydrateRelationSlice,
  LsmSpine,
  loadSpineFromObjectStore,
  saveSpineToObjectStore,
  spillDatabaseRelation,
  spillRelation,
} from "@/logic/spine";
import { valueKey } from "@/logic/terms";
import { safeStdlib } from "@/modules";

const groupArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 5 }))
);
const itemArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 25 }))
);

const opArb = Arbitrary.all({
  group: groupArb,
  item: itemArb,
  remove: Arbitrary.schema(Schema.Boolean),
});

describe("out-of-core paged LSM relation spine", () => {
  it.effect.prop(
    "matches a Z-set Map model across flushes, compactions, point weights, and paged index lookups",
    {
      ops: Arbitrary.array(opArb, { maxLength: 60, minLength: 5 }),
      probeGroup: groupArb,
    },
    ({ ops, probeGroup }) =>
      Effect.gen(function* () {
        const backing = new MemoryBlockStore();
        const spine = new LsmSpine(backing, {
          compactionThreshold: 3,
          maxCachedBlocks: 4,
          memtableLimit: 6,
          prollyOptions: { minChunkEntries: 2, targetChunkEntries: 4 },
        });
        const model = new Map<
          string,
          { readonly tuple: readonly [string, number]; weight: number }
        >();

        for (const op of ops) {
          const tuple = [`g${op.group}`, op.item] as const;
          const key = valueKey(tuple);
          const cur = model.get(key);
          if (op.remove) {
            if (cur !== undefined && cur.weight > 0) {
              cur.weight -= 1;
              yield* spine.remove(tuple, 1);
            }
          } else {
            if (cur === undefined) {
              model.set(key, { tuple, weight: 1 });
            } else {
              cur.weight += 1;
            }
            yield* spine.add(tuple, 1);
          }
          expect(spine.stats().cache.size).toBeLessThanOrEqual(4);
        }

        // Verify point lookups, scans, and paged secondary index lookups BEFORE compaction.
        for (const row of model.values()) {
          expect(yield* spine.weightOf(row.tuple)).toBe(row.weight);
          expect(yield* spine.has(row.tuple)).toBe(row.weight > 0);
        }

        const expectedGroup = [...model.values()]
          .filter((r) => r.weight > 0 && r.tuple[0] === `g${probeGroup}`)
          .map((r) => r.tuple)
          .sort((a, b) => a[1] - b[1]);

        const lookupBefore = (yield* spine.lookup([0], [`g${probeGroup}`]))
          .map((t) => t as readonly [string, number])
          .sort((a, b) => a[1] - b[1]);
        expect(lookupBefore).toEqual(expectedGroup);

        // Flush + compact and verify identical results with <= 1 run.
        yield* spine.flush();
        yield* spine.compact();
        expect(spine.stats().runCount).toBeLessThanOrEqual(1);
        expect(spine.stats().cache.size).toBeLessThanOrEqual(4);

        const lookupAfter = (yield* spine.lookup([0], [`g${probeGroup}`]))
          .map((t) => t as readonly [string, number])
          .sort((a, b) => a[1] - b[1]);
        expect(lookupAfter).toEqual(expectedGroup);

        const materialized = yield* spine.toTupleSet();
        const expectedLiveCount = [...model.values()].filter(
          (r) => r.weight > 0
        ).length;
        expect(materialized.size).toBe(expectedLiveCount);
      })
  );

  it.effect.prop(
    "spills a LogicDatabase relation to an ObjectStoreBlockStore and hydrates selective query slices",
    {
      pairs: Arbitrary.array(Arbitrary.all({ g: groupArb, v: itemArb }), {
        maxLength: 30,
        minLength: 3,
      }),
      targetGroup: groupArb,
    },
    ({ pairs, targetGroup }) =>
      Effect.gen(function* () {
        const sourceDb = new LogicDatabase();
        const facts = pairs.map(({ g, v }) => [
          "measurement",
          `g${g}`,
          ["number/divide", v, 3],
        ]);
        yield* run(
          [
            "begin",
            ["relation", "measurement", ["group", "val"]],
            ["fact", ...facts],
          ],
          safeStdlib,
          { database: sourceDb }
        );

        const objStore = new MemoryObjectStore();
        const blockStore = new ObjectStoreBlockStore(objStore, "spines/");
        const spine = yield* spillDatabaseRelation(
          sourceDb,
          "measurement",
          blockStore,
          {
            maxCachedBlocks: 3,
            memtableLimit: 5,
            prollyOptions: { minChunkEntries: 2, targetChunkEntries: 4 },
          }
        );
        expect(spine.stats().memtableSize).toBe(0);
        expect(spine.stats().cache.size).toBeLessThanOrEqual(3);

        // Hydrate only the matching group into a fresh database and query it.
        const targetDb = new LogicDatabase();
        yield* run(["relation", "measurement", ["group", "val"]], safeStdlib, {
          database: targetDb,
        });
        yield* hydrateRelationSlice(spine, targetDb, "measurement", {
          positions: [0],
          values: [`g${targetGroup}`],
        });

        const q = ["find", "?v", ["measurement", `g${targetGroup}`, "?v"]];
        const expected = yield* run(q, safeStdlib, { database: sourceDb });
        const actual = yield* run(q, safeStdlib, { database: targetDb });
        expect(actual).toEqual(expected);
      })
  );

  it.effect.prop(
    "evaluates direct indexed queries without full hydration and matches in-memory databases on rules, mutations, and Merkle roots",
    {
      edges: Arbitrary.array(Arbitrary.all({ a: groupArb, b: groupArb }), {
        maxLength: 20,
        minLength: 3,
      }),
      extraTo: groupArb,
      probe: groupArb,
    },
    ({ edges, extraTo, probe }) =>
      Effect.gen(function* () {
        const memDb = new LogicDatabase();
        const spilledDb = new LogicDatabase();
        const setup = [
          "begin",
          ["relation", "edge", ["from", "to"]],
          ["relation", "reach", ["from", "to"]],
          ["rule", ["reach", "?x", "?y"], ["edge", "?x", "?y"]],
          [
            "rule",
            ["reach", "?x", "?z"],
            ["edge", "?x", "?y"],
            ["reach", "?y", "?z"],
          ],
          ["fact", ...edges.map(({ a, b }) => ["edge", `n${a}`, `n${b}`])],
        ];
        yield* run(setup, safeStdlib, { database: memDb });
        yield* run(setup, safeStdlib, { database: spilledDb });

        // Spill `edge` out of heap into an LSM spine.
        yield* spillRelation(spilledDb, "edge", new MemoryBlockStore(), {
          maxCachedBlocks: 4,
          memtableLimit: 4,
          prollyOptions: { minChunkEntries: 2, targetChunkEntries: 4 },
        });
        expect(spilledDb.facts.get("edge")?.size).toBe(0);
        expect(spilledDb.hydratedSpines.has("edge")).toBe(false);

        // 1. Direct indexed `query` AND `find` (including multi-atom joins) run WITHOUT full hydration.
        const directQ = [
          "query",
          ["edge", `n${probe}`, "?to"],
          { order: "to" },
        ];
        expect(
          yield* run(directQ, safeStdlib, { database: spilledDb })
        ).toEqual(yield* run(directQ, safeStdlib, { database: memDb }));
        const directFind = ["find", "?to", ["edge", `n${probe}`, "?to"]];
        expect(
          yield* run(directFind, safeStdlib, { database: spilledDb })
        ).toEqual(yield* run(directFind, safeStdlib, { database: memDb }));
        const multiAtomQ = [
          "query",
          [
            "and",
            ["edge", `n${probe}`, "?mid"],
            ["edge", `n${extraTo}`, "?end"],
          ],
          { order: ["mid", "end"] },
        ];
        expect(
          yield* run(multiAtomQ, safeStdlib, { database: spilledDb })
        ).toEqual(yield* run(multiAtomQ, safeStdlib, { database: memDb }));
        expect(spilledDb.hydratedSpines.has("edge")).toBe(false);
        expect(spilledDb.facts.get("edge")?.size).toBe(0);

        // 1b. Persistent SpineManifest round-trips across restarts and is protected by sweepUnreferencedBlocks.
        const persistObj = new MemoryObjectStore();
        const persistBlocks = new ObjectStoreBlockStore(persistObj, "blocks/");
        const persistedSpine = yield* spillDatabaseRelation(
          memDb,
          "edge",
          persistBlocks,
          { maxCachedBlocks: 4, memtableLimit: 4 }
        );
        yield* saveSpineToObjectStore(
          persistedSpine,
          persistObj,
          "spines/edge.json"
        );
        expect(yield* sweepUnreferencedBlocks(persistObj)).toBe(0);
        const restoredSpine = yield* loadSpineFromObjectStore(
          persistObj,
          "spines/edge.json",
          { maxCachedBlocks: 4 }
        );
        expect(restoredSpine).toBeDefined();
        if (restoredSpine !== undefined) {
          expect(yield* restoredSpine.lookup([0], [`n${probe}`])).toEqual(
            yield* persistedSpine.lookup([0], [`n${probe}`])
          );
        }

        // 2. Prolly Merkle root matches even while unhydrated.
        const store = new MemoryBlockStore();
        expect((yield* snapshotDatabaseToProlly(spilledDb, store)).hash).toBe(
          (yield* snapshotDatabaseToProlly(memDb, store)).hash
        );

        // 3. Transitive Datalog rules transparently hydrate and match in-memory results.
        const reachQ = [
          "query",
          ["reach", `n${probe}`, "?to"],
          { order: "to" },
        ];
        expect(yield* run(reachQ, safeStdlib, { database: spilledDb })).toEqual(
          yield* run(reachQ, safeStdlib, { database: memDb })
        );

        // 4. Subsequent fact mutations mirror cleanly into the attached spine, surviving eviction.
        const addForm = ["fact", ["edge", `n${probe}`, `n${extraTo}`]];
        yield* run(addForm, safeStdlib, { database: memDb });
        yield* run(addForm, safeStdlib, { database: spilledDb });
        expect(evictSpilledRelations(spilledDb)).toBe(1);
        expect(spilledDb.facts.get("edge")?.size).toBe(0);

        expect(yield* run(reachQ, safeStdlib, { database: spilledDb })).toEqual(
          yield* run(reachQ, safeStdlib, { database: memDb })
        );
      })
  );
});
