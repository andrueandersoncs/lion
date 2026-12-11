import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { SortedColumnIndex } from "@/logic/btree-index";
import {
  applyProllyMutations,
  type BlockStore,
  buildProllyTree,
  CachedBlockStore,
  countProllyRange,
  getProllyEntry,
  hashProllyNode,
  MemoryBlockStore,
  type ProllyEntry,
  type ProllyMutation,
  type ProllyNode,
  scanProllyRange,
  TieredBlockStore,
  warmProllyRoots,
  warmProllyTree,
} from "@/logic/prolly";

const RUNS = { arbitrary: { runs: 60 } };

class CountingBlockStore implements BlockStore {
  gets = 0;

  puts = 0;

  readonly inner: MemoryBlockStore;

  constructor(inner = new MemoryBlockStore()) {
    this.inner = inner;
  }

  get(hash: string) {
    this.gets += 1;
    return this.inner.get(hash);
  }

  has(hash: string) {
    return this.inner.has(hash);
  }

  put(hash: string, node: ProllyNode) {
    this.puts += 1;
    return this.inner.put(hash, node);
  }

  resetCounts() {
    this.gets = 0;
    this.puts = 0;
  }
}

const keyArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 300 }))
);
const valArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -1000, maximum: 1000 }))
);

const mutationArb = Arbitrary.all({
  del: Arbitrary.schema(Schema.Boolean),
  k: keyArb,
  v: valArb,
}).pipe(
  Arbitrary.map(
    ({ del, k, v }): ProllyMutation => ({
      key: `k:${String(k).padStart(4, "0")}`,
      value: del ? undefined : JSON.stringify(v),
    })
  )
);

describe("Prolly O(log N) locality, counted ranges, reverse scan, BFS warming, and B-tree index", () => {
  it.effect.prop(
    "applyProllyMutations matches fresh buildProllyTree bit-for-bit across inserts, deletes, shrinking, and growth",
    {
      baseCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 180 }))
      ),
      mutations: Arbitrary.array(mutationArb, { maxLength: 30, minLength: 1 }),
    },
    ({ baseCount, mutations }) =>
      Effect.gen(function* () {
        const store = new MemoryBlockStore();
        const model = new Map<string, string>();
        for (let i = 0; i < baseCount; i += 1) {
          model.set(`k:${String(i * 2).padStart(4, "0")}`, String(i));
        }
        const opts = { minChunkEntries: 2, targetChunkEntries: 5 };
        const before = yield* buildProllyTree(
          [...model.entries()].map(([key, value]) => ({ key, value })),
          store,
          opts
        );
        const after = yield* applyProllyMutations(
          before,
          mutations,
          store,
          opts
        );
        for (const m of mutations) {
          if (m.value === undefined) {
            model.delete(m.key);
          } else {
            model.set(m.key, m.value);
          }
        }
        const fresh = yield* buildProllyTree(
          [...model.entries()].map(([key, value]) => ({ key, value })),
          new MemoryBlockStore(),
          opts
        );
        expect(after.hash).toBe(fresh.hash);
        expect(after.count).toBe(fresh.count);
        expect(after.height).toBe(fresh.height);

        // Deleting every remaining key shrinks cleanly back to empty leaf (height 1).
        const deleteAll = [...model.keys()].map((key) => ({
          key,
          value: undefined,
        }));
        if (deleteAll.length > 0) {
          const emptied = yield* applyProllyMutations(
            after,
            deleteAll,
            store,
            opts
          );
          const emptyFresh = yield* buildProllyTree(
            [],
            new MemoryBlockStore(),
            opts
          );
          expect(emptied).toEqual(emptyFresh);
        }
      }),
    RUNS
  );

  it.effect.prop(
    "touches O(log N) blocks on single-key edits in large trees and O(log N) blocks on countProllyRange",
    {
      targetIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 499 }))
      ),
      loIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 499 }))
      ),
      hiIdx: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 499 }))
      ),
    },
    ({ hiIdx, loIdx, targetIdx }) =>
      Effect.gen(function* () {
        const counter = new CountingBlockStore();
        const entries: ProllyEntry[] = [];
        for (let i = 0; i < 500; i += 1) {
          entries.push({
            key: `k:${String(i).padStart(4, "0")}`,
            value: String(i),
          });
        }
        const opts = { minChunkEntries: 2, targetChunkEntries: 6 };
        const root = yield* buildProllyTree(entries, counter, opts);
        const totalBlocks = counter.inner.size;
        expect(root.height).toBeGreaterThanOrEqual(3);
        expect(totalBlocks).toBeGreaterThan(40);

        counter.resetCounts();
        const mutKey = `k:${String(targetIdx).padStart(4, "0")}`;
        const updated = yield* applyProllyMutations(
          root,
          [{ key: mutKey, value: "updated" }],
          counter,
          opts
        );
        expect(yield* getProllyEntry(updated, mutKey, counter)).toBe("updated");
        // True O(log N) locality: touched blocks are a small fraction of total tree blocks.
        expect(counter.gets).toBeLessThan(Math.floor(totalBlocks / 2));
        expect(counter.puts).toBeLessThan(Math.floor(totalBlocks / 2));

        const lo = Math.min(loIdx, hiIdx);
        const hi = Math.max(loIdx, hiIdx) + 1;
        const startKey = `k:${String(lo).padStart(4, "0")}`;
        const endKey = `k:${String(hi).padStart(4, "0")}`;
        counter.resetCounts();
        const counted = yield* countProllyRange(root, counter, {
          endKey,
          startKey,
        });
        const countReads = counter.gets;
        expect(counted).toBe(hi - lo);
        if (hi - lo > 250) {
          expect(countReads).toBeLessThan(Math.floor(totalBlocks / 2));
        }
      }),
    { arbitrary: { runs: 25 } }
  );

  it.effect.prop(
    "reverse scan matches reversed forward scan and BFS warming respects interior mode and 80% cache budget",
    {
      lo: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 120 }))
      ),
      hi: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 120 }))
      ),
      limit: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
      ),
    },
    ({ hi, limit, lo }) =>
      Effect.gen(function* () {
        const cold = new MemoryBlockStore();
        const warm = new MemoryBlockStore();
        const hot = new CachedBlockStore(warm, 10);
        const tiered = new TieredBlockStore({ cold, hot, warm });
        const entries: ProllyEntry[] = [];
        for (let i = 0; i < 120; i += 1) {
          entries.push({
            key: `k:${String(i).padStart(4, "0")}`,
            value: String(i),
          });
        }
        const root = yield* buildProllyTree(entries, cold, {
          minChunkEntries: 2,
          targetChunkEntries: 5,
        });
        // Read-through from cold populates warm & hot.
        expect(yield* getProllyEntry(root, "k:0042", tiered)).toBe("42");
        expect(yield* warm.has(root.hash)).toBe(true);

        const startKey = `k:${String(Math.min(lo, hi)).padStart(4, "0")}`;
        const endKey = `k:${String(Math.max(lo, hi) + 1).padStart(4, "0")}`;
        const fwd = yield* scanProllyRange(root, cold, { endKey, startKey });
        const rev = yield* scanProllyRange(root, cold, {
          endKey,
          limit,
          reverse: true,
          startKey,
        });
        expect(rev).toEqual([...fwd].reverse().slice(0, limit));

        // Canonical hash independence from JSON property order.
        const leafA: ProllyNode = {
          entries: [{ key: "a", value: "1" }],
          kind: "leaf",
        };
        const leafB = JSON.parse(
          '{"kind":"leaf","entries":[{"value":"1","key":"a"}]}'
        ) as ProllyNode;
        expect(hashProllyNode(leafA)).toBe(hashProllyNode(leafB));

        // BFS warming clamps to <= 80% of CachedBlockStore maxBlocks (10 -> 8).
        const cache = new CachedBlockStore(cold, 10);
        const report = yield* warmProllyTree(root, cache, {
          budget: 500,
          depth: "interior",
          width: 4,
        });
        expect(report.fetched).toBeLessThanOrEqual(8);
        const multi = yield* warmProllyRoots([root], cache, {
          budget: 500,
          depth: "with-leaves",
          width: 4,
        });
        expect(multi.fetched).toBeLessThanOrEqual(8);
      }),
    { arbitrary: { runs: 25 } }
  );

  it.prop(
    "chunked B-tree SortedColumnIndex matches sorted array reference across add, remove, countRange, and scanOrdered",
    {
      ops: Arbitrary.array(
        Arbitrary.all({
          add: Arbitrary.schema(Schema.Boolean),
          id: Arbitrary.schema(
            Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 200 }))
          ),
          val: Arbitrary.schema(
            Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
          ),
        }),
        { maxLength: 180, minLength: 20 }
      ),
      lo: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -60, maximum: 60 }))
      ),
      hi: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: -60, maximum: 60 }))
      ),
    },
    ({ hi, lo, ops }) => {
      const idx = new SortedColumnIndex(1, []);
      const model = new Map<
        string,
        { slot: number; tuple: readonly [number, number] }
      >();
      let slot = 0;
      for (const op of ops) {
        const key = `r:${op.id}`;
        if (op.add) {
          if (!model.has(key)) {
            const tuple: readonly [number, number] = [op.id, op.val];
            model.set(key, { slot, tuple });
            idx.add(key, tuple, slot);
            slot += 1;
          }
        } else {
          const prev = model.get(key);
          if (prev !== undefined) {
            model.delete(key);
            idx.remove(key, prev.tuple, prev.slot);
          }
        }
      }
      expect(idx.size).toBe(model.size);
      const low = Math.min(lo, hi);
      const high = Math.max(lo, hi);
      const bounds = {
        hasLower: true,
        hasUpper: true,
        kind: "number" as const,
        lower: low,
        lowerInclusive: true,
        position: 1,
        upper: high,
        upperInclusive: false,
      };
      const expected = [...model.values()]
        .filter((e) => e.tuple[1] >= low && e.tuple[1] < high)
        .sort((a, b) => a.tuple[1] - b.tuple[1] || a.tuple[0] - b.tuple[0]);
      expect(idx.countRange(bounds)).toBe(expected.length);
      const asc = idx.scanOrdered(bounds, false) ?? [];
      expect(asc.map((t) => t[1])).toEqual(expected.map((e) => e.tuple[1]));
      const desc = idx.scanOrdered(bounds, true, 5) ?? [];
      expect(desc.map((t) => t[1])).toEqual(
        [...expected]
          .reverse()
          .slice(0, 5)
          .map((e) => e.tuple[1])
      );
    },
    RUNS
  );

  it.effect.prop(
    "B5 canonical collapse: deleting everything after a small prefix in height>=3 Prolly trees matches buildProllyTree hash and height bit-for-bit",
    {
      keepCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8 }))
      ),
      totalCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 80, maximum: 140 }))
      ),
    },
    ({ keepCount, totalCount }) =>
      Effect.gen(function* () {
        const store = new MemoryBlockStore();
        const entries: ProllyEntry[] = [];
        for (let i = 0; i < totalCount; i += 1) {
          entries.push({
            key: `k:${String(i).padStart(4, "0")}`,
            value: `v:${i}`,
          });
        }
        const opts = { minChunkEntries: 2, targetChunkEntries: 4 };
        const initial = yield* buildProllyTree(entries, store, opts);
        expect(initial.height).toBeGreaterThanOrEqual(3);

        const deletes = entries
          .slice(keepCount)
          .map((e) => ({ key: e.key, value: undefined }));
        const spliced = yield* applyProllyMutations(
          initial,
          deletes,
          store,
          opts
        );
        const fresh = yield* buildProllyTree(
          entries.slice(0, keepCount),
          new MemoryBlockStore(),
          opts
        );
        expect(spliced.hash).toBe(fresh.hash);
        expect(spliced.height).toBe(fresh.height);
        expect(spliced.count).toBe(fresh.count);
      }),
    { arbitrary: { runs: 25 } }
  );
});
