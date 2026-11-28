import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { openJournal, openReadReplica } from "@/logic/journal";
import {
  DurableObjectObjectStore,
  type DurableObjectStorageLike,
  MemoryObjectStore,
  ObjectStoreBlockStore,
  openObjectStoreJournal,
} from "@/logic/object-store";
import { buildProllyTree, readProllyEntries } from "@/logic/prolly";
import { sameValue } from "@/logic/terms";
import { safeStdlib } from "@/modules";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);

describe("ObjectStoreJournalStore (SlateDB manifest, fencing, GC, clones) and SWMR ReadReplica", () => {
  it.effect.prop(
    "persists WAL and checkpoints, fences zombie writers by writerEpoch, and syncs SWMR read replicas incrementally",
    {
      batchA: Arbitrary.array(smallInt, { maxLength: 4, minLength: 1 }),
      batchB: Arbitrary.array(smallInt, { maxLength: 4, minLength: 1 }),
      zombieVal: smallInt,
    },
    ({ batchA, batchB, zombieVal }) =>
      Effect.gen(function* () {
        const objectStore = new MemoryObjectStore();
        const writer1Store = yield* openObjectStoreJournal(
          objectStore,
          "tenant-a"
        );
        const writer1 = yield* openJournal(writer1Store, safeStdlib);

        yield* writer1.commit([
          "begin",
          ["relation", "item", ["idx", "val"], { key: ["idx"] }],
          ["relation", "doubled", ["idx", "val"]],
          [
            "rule",
            ["doubled", "?i", ["number/multiply", "?v", 2]],
            ["item", "?i", "?v"],
          ],
        ]);

        // Open an SWMR read replica before committing batchA.
        const replica = yield* openReadReplica(writer1Store, safeStdlib);
        expect(replica.revision).toBe(writer1.revision);

        for (const [i, v] of batchA.entries()) {
          yield* writer1.commit(["fact", ["item", i, ["number/divide", v, 3]]]);
        }

        // Read replica refuses mutations.
        const writeAttempt = yield* Effect.exit(
          replica.read(["fact", ["item", 999, 1]])
        );
        expect(Exit.isFailure(writeAttempt)).toBe(true);

        // Incremental SWMR sync catches replica up to writer1.
        const sync1 = yield* replica.sync();
        expect(sync1.appliedEntries).toBe(batchA.length);
        expect(replica.revision).toBe(writer1.revision);

        const q = ["query", ["doubled", "?i", "?v"], { order: "i" }];
        expect(sameValue(yield* replica.read(q), yield* writer1.read(q))).toBe(
          true
        );

        // A new writer claims the prefix, bumping writerEpoch and fencing writer1.
        const writer2Store = yield* openObjectStoreJournal(
          objectStore,
          "tenant-a"
        );
        expect(writer2Store.writerEpoch).toBeGreaterThan(
          writer1Store.writerEpoch
        );
        const writer2 = yield* openJournal(writer2Store, safeStdlib);

        const zombieExit = yield* Effect.exit(
          writer1.commit(["fact", ["item", 999, zombieVal]])
        );
        expect(Exit.isFailure(zombieExit)).toBe(true);
        expect(writer1Store.fenced).toBe(true);

        // Writer2 commits batchB cleanly and replica tails those WAL entries.
        for (const [i, v] of batchB.entries()) {
          yield* writer2.commit([
            "fact",
            ["item", batchA.length + i, ["number/divide", v, 3]],
          ]);
        }
        const sync2 = yield* replica.sync();
        expect(sync2.appliedEntries).toBe(batchB.length);
        expect(sameValue(yield* replica.read(q), yield* writer2.read(q))).toBe(
          true
        );
      })
  );

  it.effect.prop(
    "protects pinned snapshots during compaction GC and supports zero-copy prefix clones",
    {
      values: Arbitrary.array(smallInt, { maxLength: 5, minLength: 2 }),
      cloneVal: smallInt,
      sourceVal: smallInt,
    },
    ({ values, cloneVal, sourceVal }) =>
      Effect.gen(function* () {
        const objectStore = new MemoryObjectStore();
        const store = yield* openObjectStoreJournal(objectStore, "prod");
        const journal = yield* openJournal(store, safeStdlib);

        yield* journal.commit(["relation", "v", ["id", "n"], { key: ["id"] }]);
        for (const [i, v] of values.entries()) {
          yield* journal.commit(["fact", ["v", i, v]]);
        }

        // Pin snapshot before compaction & GC.
        const pin = yield* store.pinSnapshot("reader-1");
        yield* journal.compact();
        const gcPinned = yield* store.gc();
        // Pin keeps WALs needed to check out pinned revision intact.
        const pinnedDb = yield* journal.checkout(pin.revision);
        expect(pinnedDb.revision).toBeGreaterThan(0);

        // Zero-copy clone shares the compacted checkpoint without copying it.
        const objectsBeforeClone = objectStore.size;
        const cloneStore = yield* store.cloneToPrefix("staging");
        // Only the clone's manifest + updated source pin manifest are written.
        expect(objectStore.size - objectsBeforeClone).toBeLessThanOrEqual(2);

        const cloneJournal = yield* openJournal(cloneStore, safeStdlib);
        yield* cloneJournal.commit(["fact", ["v", 100, cloneVal]]);
        yield* journal.commit(["fact", ["v", 200, sourceVal]]);

        // Source and clone diverge independently.
        expect(yield* journal.read(["find", "?n", ["v", 100, "?n"]])).toEqual(
          []
        );
        expect(
          yield* cloneJournal.read(["find", "?n", ["v", 200, "?n"]])
        ).toEqual([]);
        expect(
          yield* cloneJournal.read(["find", "?n", ["v", 100, "?n"]])
        ).toEqual([cloneVal]);

        // Unpinning reader-1 allows subsequent GC after another compaction.
        yield* store.unpinSnapshot("reader-1");
        yield* store.unpinSnapshot("clone:staging");
        yield* journal.compact();
        const gcUnpinned = yield* store.gc();
        expect(
          gcUnpinned.deletedWalObjects + gcPinned.deletedWalObjects
        ).toBeGreaterThan(0);
      })
  );

  it.effect.prop(
    "supports DurableObjectObjectStore and ObjectStoreBlockStore with CAS fencing",
    {
      values: Arbitrary.array(smallInt, { maxLength: 5, minLength: 1 }),
    },
    ({ values }) =>
      Effect.gen(function* () {
        // In-memory mock matching Cloudflare Durable Objects `ctx.storage`.
        const kv = new Map<string, Uint8Array>();
        const doStorage: DurableObjectStorageLike = {
          delete: (k) => kv.delete(k),
          get: <T = Uint8Array>(k: string) => kv.get(k) as T | undefined,
          list: <T = Uint8Array>(opts?: { readonly prefix?: string }) => {
            const p = opts?.prefix ?? "";
            const out = new Map<string, T>();
            for (const [k, v] of kv) {
              if (k.startsWith(p)) {
                out.set(k, v as T);
              }
            }
            return out;
          },
          put: (k, v) => {
            kv.set(k, new Uint8Array(v));
          },
          transaction: (closure) => closure(doStorage),
        };

        const backing = new DurableObjectObjectStore(doStorage, "do:");
        // CAS putIfNotExists fails on duplicate.
        const key = "cas/test";
        yield* backing.putIfNotExists(key, new Uint8Array([1, 2, 3]));
        const dup = yield* Effect.exit(
          backing.putIfNotExists(key, new Uint8Array([4]))
        );
        expect(Exit.isFailure(dup)).toBe(true);

        // Full journal persistence + reload works over the adapter.
        const jStore = yield* openObjectStoreJournal(backing, "tenant-1");
        const journal = yield* openJournal(jStore, safeStdlib);
        yield* journal.commit(["relation", "n", ["i", "v"], { key: ["i"] }]);
        for (const [i, v] of values.entries()) {
          yield* journal.commit(["fact", ["n", i, v]]);
        }

        const reloadedStore = yield* openObjectStoreJournal(
          backing,
          "tenant-1"
        );
        const reloaded = yield* openJournal(reloadedStore, safeStdlib);
        expect(reloaded.revision).toBe(journal.revision);

        // ObjectStoreBlockStore persists Prolly trees through the same adapter.
        const blockStore = new ObjectStoreBlockStore(backing, "prolly/");
        const entries = values.map((v, i) => ({
          key: `k:${i}`,
          value: String(v),
        }));
        const root = yield* buildProllyTree(entries, blockStore, {
          minChunkEntries: 1,
          targetChunkEntries: 3,
        });
        const freshBlockStore = new ObjectStoreBlockStore(backing, "prolly/");
        expect(yield* readProllyEntries(root, freshBlockStore)).toEqual(
          entries
        );
      })
  );

  it.effect.prop(
    "stores incremental Prolly checkpoints and batches group commits into one WAL object",
    {
      batchValues: Arbitrary.array(smallInt, { maxLength: 6, minLength: 3 }),
      extraVal: smallInt,
    },
    ({ batchValues, extraVal }) =>
      Effect.gen(function* () {
        const objectStore = new MemoryObjectStore();
        const jStore = yield* openObjectStoreJournal(objectStore, "gc-test");
        const journal = yield* openJournal(jStore, safeStdlib);

        yield* journal.commit([
          "begin",
          ["relation", "item", ["id", "val"], { key: ["id"] }],
          ["invariant", ["item", 999, "?v"], { assert: "none" }],
        ]);

        // Group-commit valid items alongside one invariant-violating item in ONE WAL write.
        const walBefore = (yield* objectStore.list("gc-test/wal/")).length;
        const batchItems = [
          ...batchValues.map((v, i) => ({
            program: ["fact", ["item", i, ["number/divide", v, 3]]],
          })),
          // Violates invariant -> fails individually without aborting valid items.
          { program: ["fact", ["item", 999, -2000]] },
        ];
        const exits = yield* journal.commitBatch(batchItems);
        const walAfter = (yield* objectStore.list("gc-test/wal/")).length;

        expect(walAfter - walBefore).toBe(1);
        for (let i = 0; i < batchValues.length; i += 1) {
          const itemExit = exits[i];
          expect(itemExit !== undefined && Exit.isSuccess(itemExit)).toBe(true);
        }
        const failedExit = exits[batchValues.length];
        expect(failedExit !== undefined && Exit.isFailure(failedExit)).toBe(
          true
        );

        // Compact produces a tiny Prolly-root checkpoint backed by shared blocks/.
        const cp1 = yield* journal.compact();
        expect(cp1.prollyRoot).toBeDefined();
        expect(cp1.snapshot).toBeUndefined();
        const blocksAfterCp1 = (yield* objectStore.list("blocks/")).length;
        expect(blocksAfterCp1).toBeGreaterThan(0);

        // Adding one more fact + re-compacting reuses shared blocks and reloads cleanly.
        yield* journal.commit(["fact", ["item", 500, extraVal]]);
        const cp2 = yield* journal.compact();
        expect(cp2.prollyRoot?.hash).not.toBe(cp1.prollyRoot?.hash);

        const reloadedStore = yield* openObjectStoreJournal(
          objectStore,
          "gc-test"
        );
        const reloaded = yield* openJournal(reloadedStore, safeStdlib);
        const q = ["query", ["item", "?id", "?v"], { order: "id" }];
        expect(sameValue(yield* reloaded.read(q), yield* journal.read(q))).toBe(
          true
        );

        // Mark-and-sweep GC deletes obsolete checkpoints and unreachable Prolly blocks
        // while keeping live checkpoints and zero-copy clones intact.
        const cloneStore = yield* reloadedStore.cloneToPrefix("gc-clone");
        yield* reloaded.commit(["fact", ["item", 501, extraVal + 1]]);
        yield* reloaded.compact();
        const gcWhileCloned = yield* reloadedStore.gc();
        expect(gcWhileCloned.deletedCheckpoints).toBeGreaterThanOrEqual(1);

        // Clone still loads cleanly after source GC!
        const cloneJournal = yield* openJournal(cloneStore, safeStdlib);
        expect(
          yield* cloneJournal.read(["find", "?v", ["item", 500, "?v"]])
        ).toEqual([extraVal]);

        // Unpin clone, compact again, and verify unreferenced blocks are swept.
        yield* reloadedStore.unpinSnapshot("clone:gc-clone");
        yield* reloaded.commit(["fact", ["item", 502, extraVal + 2]]);
        yield* reloaded.compact();
        const gcFinal = yield* reloadedStore.gc();
        expect(gcFinal.deletedCheckpoints).toBeGreaterThanOrEqual(1);
        expect(gcFinal.deletedBlocks).toBeGreaterThanOrEqual(1);

        const afterGcStore = yield* openObjectStoreJournal(
          objectStore,
          "gc-test"
        );
        const afterGc = yield* openJournal(afterGcStore, safeStdlib);
        expect(sameValue(yield* afterGc.read(q), yield* reloaded.read(q))).toBe(
          true
        );
      })
  );
});
