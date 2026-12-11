import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation";
import {
  applyProllyMutations,
  type BlockStore,
  buildProllyTree,
  LogicDatabase,
  MemoryBlockStore,
  MemoryObjectStore,
  openDistributedStore,
  type ProllyNode,
} from "@lionlang/core/logic";
import { safeStdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** Counting wrapper over a `BlockStore` verifying O(k log N) locality and lazy relation reads. */
class CountingBlockStore implements BlockStore {
  gets = 0;
  puts = 0;
  readonly fetchedHashes = new Set<string>();
  private readonly inner: BlockStore;

  constructor(inner: BlockStore) {
    this.inner = inner;
  }

  get(hash: string) {
    this.gets += 1;
    this.fetchedHashes.add(hash);
    return this.inner.get(hash);
  }

  put(hash: string, node: ProllyNode) {
    this.puts += 1;
    return this.inner.put(hash, node);
  }

  has(hash: string) {
    return this.inner.has(hash);
  }

  resetCounts(): void {
    this.gets = 0;
    this.puts = 0;
    this.fetchedHashes.clear();
  }
}

describe("Permanent DIS locality, lazy cold-open, bitemporal, and cooperative budget regression guards", () => {
  it.effect.prop(
    "Prolly single-key splice stays O(log N) in both block reads and writes",
    {
      n: intBetween(400, 900),
      targetIdx: intBetween(0, 399),
    },
    ({ n, targetIdx }) =>
      Effect.gen(function* () {
        const inner = new MemoryBlockStore();
        const store = new CountingBlockStore(inner);
        const entries = Array.from({ length: n }, (_, i) => ({
          key: `k${String(i).padStart(6, "0")}`,
          value: JSON.stringify([i, i * 10]),
        }));
        const root = yield* buildProllyTree(entries, store);
        expect(inner.size).toBeGreaterThanOrEqual(4);

        store.resetCounts();
        const targetKey = `k${String(targetIdx).padStart(6, "0")}`;
        const updated = yield* applyProllyMutations(
          root,
          [
            {
              key: targetKey,
              value: JSON.stringify([targetIdx, -1]),
            },
          ],
          store
        );
        expect(updated.count).toBe(n);
        // O(log N) locality guard: must never regress to O(N) full-tree rewrite!
        expect(store.puts).toBeLessThanOrEqual(8);
        expect(store.gets).toBeLessThanOrEqual(12);
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "lazy DistributedSnapshot cold-open touches only queried hot relation blocks and never fetches cold relations",
    {
      coldCount: intBetween(150, 300),
      hotVal: intBetween(1, 500),
    },
    ({ coldCount, hotVal }) =>
      Effect.gen(function* () {
        const objStore = new MemoryObjectStore();
        const dis = openDistributedStore(objStore, { fuseRoots: false });
        const db = new LogicDatabase();
        const coldFacts = Array.from({ length: coldCount }, (_, i) => [
          "cold_rel",
          i,
          `payload-${i}`,
        ]);
        yield* run(
          [
            "begin",
            ["relation", "hot_rel", ["k", "v"], { key: ["k"] }],
            ["relation", "cold_rel", ["id", "payload"], { key: ["id"] }],
            ["fact", ["hot_rel", "target", hotVal], ...coldFacts],
          ],
          safeStdlib,
          { database: db }
        );
        const committed = yield* dis.commit(db, { branch: "main" });
        const coldRootHash = committed.relationRoots.cold_rel?.hash;
        expect(coldRootHash).toBeDefined();

        // Open a fresh DistributedStore with zero L1 cache over the same ObjectStore
        const coldReader = openDistributedStore(objStore, {
          cacheMaxBlocks: 0,
        });
        const snap = yield* coldReader.openSnapshot("main", safeStdlib);
        const rows = yield* snap.query(["hot_rel", "target", "?v"]);
        expect(rows).toEqual([{ v: hotVal }]);
        // Cold relation must NOT have been hydrated into the snapshot!
        const hydrated = snap.hydratedRelationNames();
        expect(hydrated).toContain("hot_rel");
        expect(hydrated).not.toContain("cold_rel");
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "bitemporal valid-at + as-of back-correction and cooperative AbortSignal/maxSlots guards hold",
    {
      corrSal: intBetween(95_000, 120_000),
      origSal: intBetween(60_000, 90_000),
    },
    ({ corrSal, origSal }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        yield* run(
          ["relation", "salary", ["e", "s"], { history: true, key: ["e"] }],
          safeStdlib,
          { database: db }
        );
        const t1 = Date.parse("2024-01-01T00:00:00Z");
        const t2 = Date.parse("2024-07-01T00:00:00Z");

        db.pendingTxMeta = { validFrom: t1, validTo: t2 };
        yield* run(["fact", ["salary", "e1", origSal]], safeStdlib, {
          database: db,
        });
        const tx1 = db.lastTxReport?.tx ?? 1;

        db.pendingTxMeta = { validFrom: t1, validTo: t2 };
        yield* run(["fact", ["salary", "e1", corrSal]], safeStdlib, {
          database: db,
        });
        db.pendingTxMeta = undefined;

        const nowVal = yield* run(
          [
            "db/valid-at",
            "2024-03-01T00:00:00Z",
            ["lambda", [], ["query", ["salary", "e1", "?s"]]],
          ],
          safeStdlib,
          { database: db }
        );
        expect(nowVal).toEqual([{ s: corrSal }]);

        const pastBelief = yield* run(
          [
            "db/as-of",
            tx1,
            [
              "lambda",
              [],
              [
                "db/valid-at",
                "2024-03-01T00:00:00Z",
                ["lambda", [], ["query", ["salary", "e1", "?s"]]],
              ],
            ],
          ],
          safeStdlib,
          { database: db }
        );
        expect(pastBelief).toEqual([{ s: origSal }]);

        // Cooperative AbortSignal must cancel immediately before returning rows
        const ac = new AbortController();
        ac.abort();
        const aborted = yield* Effect.exit(
          run(["query", ["salary", "?e", "?s"]], safeStdlib, {
            database: db,
            limits: { signal: ac.signal },
          })
        );
        expect(aborted._tag).toBe("Failure");

        // Cooperative maxSlots budget must reject oversized query output
        const slotLimited = yield* Effect.exit(
          run(
            [
              "begin",
              ["relation", "nums", ["x"]],
              ["fact", ...Array.from({ length: 40 }, (_, i) => ["nums", i])],
              ["query", ["and", ["nums", "?a"], ["nums", "?b"]]],
            ],
            safeStdlib,
            { limits: { maxSlots: 10 } }
          )
        );
        expect(slotLimited._tag).toBe("Failure");
      }),
    { arbitrary: { runs: 6 } }
  );
});
