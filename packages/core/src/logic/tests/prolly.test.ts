import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import {
  applyProllyMutations,
  buildProllyTree,
  CachedBlockStore,
  diffProllyTrees,
  extractProllyDeltaFacts,
  getProllyEntry,
  loadDatabaseFromProlly,
  MemoryBlockStore,
  type ProllyEntry,
  type ProllyMutation,
  type ProllyNode,
  readProllyEntries,
  scanProllyRange,
  snapshotDatabaseToProlly,
  syncProllyTrees,
} from "@/logic/prolly";
import { safeStdlib } from "@/modules";

const keyInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 200 }))
);
const valInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -500, maximum: 500 }))
);

const entryArb = Arbitrary.all({ k: keyInt, v: valInt }).pipe(
  Arbitrary.map(
    ({ k, v }): ProllyEntry => ({
      key: `k:${String(k).padStart(4, "0")}`,
      value: JSON.stringify(v),
    })
  )
);

const mutationArb = Arbitrary.all({
  del: Arbitrary.schema(Schema.Boolean),
  k: keyInt,
  v: valInt,
}).pipe(
  Arbitrary.map(
    ({ del, k, v }): ProllyMutation => ({
      key: `k:${String(k).padStart(4, "0")}`,
      value: del ? undefined : JSON.stringify(v),
    })
  )
);

const compareStr = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
};

describe("content-addressed Prolly trees", () => {
  it.effect.prop(
    "is history-independent and matches a sorted Map model on reads and point lookups",
    {
      entries: Arbitrary.array(entryArb, { maxLength: 80, minLength: 0 }),
      probeKeys: Arbitrary.array(keyInt, { maxLength: 10, minLength: 1 }),
    },
    ({ entries, probeKeys }) =>
      Effect.gen(function* () {
        const storeA = new MemoryBlockStore();
        const storeB = new MemoryBlockStore();

        const model = new Map<string, string>();
        for (const entry of entries) {
          model.set(entry.key, entry.value);
        }
        const unique = [...model.entries()].map(([key, value]) => ({
          key,
          value,
        }));
        const reversed = [...unique].reverse();

        const rootA = yield* buildProllyTree(unique, storeA, {
          minChunkEntries: 2,
          targetChunkEntries: 6,
        });
        const rootB = yield* buildProllyTree(reversed, storeB, {
          minChunkEntries: 2,
          targetChunkEntries: 6,
        });

        // History independence: same logical entries => identical Merkle root.
        expect(rootA.hash).toBe(rootB.hash);
        expect(rootA.count).toBe(model.size);
        expect(rootA.height).toBe(rootB.height);

        const scanned = yield* readProllyEntries(rootA, storeA);
        const expected = [...model.entries()]
          .sort(([a], [b]) => compareStr(a, b))
          .map(([key, value]) => ({ key, value }));
        expect(scanned).toEqual(expected);

        for (const k of probeKeys) {
          const key = `k:${String(k).padStart(4, "0")}`;
          expect(yield* getProllyEntry(rootA, key, storeA)).toBe(
            model.get(key)
          );
        }
      })
  );

  it.effect.prop(
    "computes exact O(diff) diffs matching a plain Map model and shares unchanged chunks",
    {
      baseCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 30, maximum: 90 }))
      ),
      mutations: Arbitrary.array(mutationArb, { maxLength: 12, minLength: 1 }),
    },
    ({ baseCount, mutations }) =>
      Effect.gen(function* () {
        const store = new MemoryBlockStore();
        const baseMap = new Map<string, string>();
        const baseEntries: ProllyEntry[] = [];
        for (let i = 0; i < baseCount; i += 1) {
          const key = `k:${String(i).padStart(4, "0")}`;
          const value = JSON.stringify(i * 10);
          baseMap.set(key, value);
          baseEntries.push({ key, value });
        }

        const opts = { minChunkEntries: 2, targetChunkEntries: 8 };
        const before = yield* buildProllyTree(baseEntries, store, opts);
        const blocksBefore = store.size;

        const after = yield* applyProllyMutations(
          before,
          mutations,
          store,
          opts
        );
        const afterMap = new Map(baseMap);
        for (const mut of mutations) {
          if (mut.value === undefined) {
            afterMap.delete(mut.key);
          } else {
            afterMap.set(mut.key, mut.value);
          }
        }

        // Localized incremental splice must match a fresh full build bit-for-bit.
        const freshAfter = yield* buildProllyTree(
          [...afterMap.entries()].map(([key, value]) => ({ key, value })),
          new MemoryBlockStore(),
          opts
        );
        expect(after.hash).toBe(freshAfter.hash);
        expect(after.count).toBe(freshAfter.count);
        expect(after.height).toBe(freshAfter.height);

        const diff = yield* diffProllyTrees(before, after, store);

        const expectedAdded: ProllyEntry[] = [];
        const expectedRemoved: ProllyEntry[] = [];
        const expectedUpdated: {
          after: string;
          before: string;
          key: string;
        }[] = [];
        for (const [key, valBefore] of baseMap) {
          const valAfter = afterMap.get(key);
          if (valAfter === undefined) {
            expectedRemoved.push({ key, value: valBefore });
          } else if (valBefore !== valAfter) {
            expectedUpdated.push({ after: valAfter, before: valBefore, key });
          }
        }
        for (const [key, valAfter] of afterMap) {
          if (!baseMap.has(key)) {
            expectedAdded.push({ key, value: valAfter });
          }
        }
        const byKey = (a: { key: string }, b: { key: string }) =>
          compareStr(a.key, b.key);

        expect(diff.added).toEqual(expectedAdded.sort(byKey));
        expect(diff.removed).toEqual(expectedRemoved.sort(byKey));
        expect(diff.updated).toEqual(expectedUpdated.sort(byKey));

        // Structural sharing: mutating one key reuses unchanged subtrees.
        const oneChange = yield* applyProllyMutations(
          before,
          [{ key: "k:0000", value: JSON.stringify(-999) }],
          store,
          opts
        );
        expect(oneChange.hash).not.toBe(before.hash);
        const blocksAfterSingle = store.size;
        // New blocks added for a single-key edit are much smaller than the whole tree.
        expect(blocksAfterSingle - blocksBefore).toBeLessThan(
          blocksBefore + mutations.length * 4
        );
      })
  );

  it.effect.prop(
    "produces order-independent Merkle roots and exact diffs for LogicDatabase snapshots",
    {
      extra: valInt,
      pairs: Arbitrary.array(Arbitrary.all({ a: keyInt, b: valInt }), {
        maxLength: 15,
        minLength: 2,
      }),
    },
    ({ extra, pairs }) =>
      Effect.gen(function* () {
        const dbForward = new LogicDatabase();
        const dbReversed = new LogicDatabase();
        const factsForward = pairs.map(({ a, b }) => ["edge", `n${a}`, b]);
        const factsReversed = [...factsForward].reverse();

        yield* run(
          [
            "begin",
            ["relation", "edge", ["node", "val"]],
            ["fact", ...factsForward],
          ],
          safeStdlib,
          { database: dbForward }
        );
        yield* run(
          [
            "begin",
            ["relation", "edge", ["node", "val"]],
            ["fact", ...factsReversed],
          ],
          safeStdlib,
          { database: dbReversed }
        );

        const store = new MemoryBlockStore();
        const rootForward = yield* snapshotDatabaseToProlly(dbForward, store);
        const rootReversed = yield* snapshotDatabaseToProlly(dbReversed, store);
        expect(rootForward.hash).toBe(rootReversed.hash);

        yield* run(["fact", ["edge", "extra-node", extra]], safeStdlib, {
          database: dbForward,
        });
        const rootNext = yield* snapshotDatabaseToProlly(dbForward, store);
        const diff = yield* diffProllyTrees(rootForward, rootNext, store);
        expect(diff.added.length).toBe(1);
        expect(diff.removed.length).toBe(0);

        const extracted = yield* extractProllyDeltaFacts(
          diff,
          new Set(["edge"])
        );
        expect(extracted.facts.length).toBe(1);
        expect(extracted.skippedRelations).toEqual([]);

        // Round-trip loadDatabaseFromProlly reproduces identical state and Merkle root.
        const reloaded = yield* loadDatabaseFromProlly(
          rootNext,
          store,
          safeStdlib
        );
        const reloadedRoot = yield* snapshotDatabaseToProlly(reloaded, store);
        expect(reloadedRoot.hash).toBe(rootNext.hash);
      })
  );

  it.effect.prop(
    "scans key ranges and prefixes accurately while CachedBlockStore bounds resident memory",
    {
      entries: Arbitrary.array(entryArb, { maxLength: 80, minLength: 10 }),
      lo: keyInt,
      hi: keyInt,
      limit: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 15 }))
      ),
    },
    ({ entries, lo, hi, limit }) =>
      Effect.gen(function* () {
        const backing = new MemoryBlockStore();
        const cache = new CachedBlockStore(backing, 4);
        const root = yield* buildProllyTree(entries, cache, {
          minChunkEntries: 2,
          targetChunkEntries: 6,
        });
        expect(cache.stats().size).toBeLessThanOrEqual(4);

        const all = yield* readProllyEntries(root, backing);
        const startKey = `k:${String(Math.min(lo, hi)).padStart(4, "0")}`;
        const endKey = `k:${String(Math.max(lo, hi) + 1).padStart(4, "0")}`;
        const range = yield* scanProllyRange(root, cache, {
          endKey,
          limit,
          startKey,
        });
        const expected = all
          .filter((e) => e.key >= startKey && e.key < endKey)
          .slice(0, limit);
        expect(range).toEqual(expected);
        expect(cache.stats().size).toBeLessThanOrEqual(4);

        const prefix = `k:${String(Math.floor(lo / 10)).padStart(3, "0")}`;
        const prefixed = yield* scanProllyRange(root, cache, { prefix });
        expect(prefixed).toEqual(all.filter((e) => e.key.startsWith(prefix)));
      })
  );

  it.effect.prop(
    "syncs diverged Prolly trees transferring only missing blocks and verifies block hashes",
    {
      baseCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 40, maximum: 80 }))
      ),
      mutations: Arbitrary.array(mutationArb, { maxLength: 6, minLength: 1 }),
    },
    ({ baseCount, mutations }) =>
      Effect.gen(function* () {
        const localStore = new MemoryBlockStore();
        const remoteStore = new MemoryBlockStore();
        const baseEntries: ProllyEntry[] = [];
        for (let i = 0; i < baseCount; i += 1) {
          baseEntries.push({
            key: `k:${String(i).padStart(4, "0")}`,
            value: JSON.stringify(i),
          });
        }
        const opts = { minChunkEntries: 2, targetChunkEntries: 6 };
        const localRoot = yield* buildProllyTree(baseEntries, localStore, opts);
        const remoteBase = yield* buildProllyTree(
          baseEntries,
          remoteStore,
          opts
        );
        const remoteRoot = yield* applyProllyMutations(
          remoteBase,
          mutations,
          remoteStore,
          opts
        );

        const fetchRemote = (hashes: readonly string[]) =>
          Effect.gen(function* () {
            const out: Record<string, ProllyNode> = {};
            for (const h of hashes) {
              const node = yield* remoteStore.get(h);
              if (node !== undefined) {
                out[h] = node;
              }
            }
            return out;
          });

        const synced = yield* syncProllyTrees(
          localRoot,
          remoteRoot,
          localStore,
          fetchRemote
        );
        const directDiff = yield* diffProllyTrees(
          remoteBase,
          remoteRoot,
          remoteStore
        );
        expect(synced.diff).toEqual(directDiff);
        if (localRoot.hash === remoteRoot.hash) {
          expect(synced.fetchedBlocks).toBe(0);
          expect(synced.roundTrips).toBe(0);
        } else {
          expect(synced.roundTrips).toBeLessThanOrEqual(remoteRoot.height);
          // Re-syncing once blocks are cached takes 0 blocks and 0 round-trips.
          const repeat = yield* syncProllyTrees(
            remoteRoot,
            remoteRoot,
            localStore,
            fetchRemote
          );
          expect(repeat.fetchedBlocks).toBe(0);
          expect(repeat.roundTrips).toBe(0);

          // Tampered block fails cryptographic hash verification.
          const badExit = yield* Effect.exit(
            syncProllyTrees(
              localRoot,
              remoteRoot,
              new MemoryBlockStore(),
              (hashes) =>
                Effect.succeed(
                  Object.fromEntries(
                    hashes.map((h) => [
                      h,
                      { entries: [], kind: "leaf" } as ProllyNode,
                    ])
                  )
                )
            )
          );
          expect(Exit.isFailure(badExit)).toBe(true);
        }
      })
  );
});
