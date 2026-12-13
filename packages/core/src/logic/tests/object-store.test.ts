import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Effect, Exit, Schema } from "effect";
import { ConflictError, LogicError } from "@/errors/evaluation";
import { openJournal, openReadReplica } from "@/logic/journal";
import {
  DurableObjectObjectStore,
  type DurableObjectStorageLike,
  isObjectStoreFenceError,
  MemoryObjectStore,
  type ObjectStore,
  ObjectStoreBlockStore,
  openObjectStoreJournal,
  probeObjectStoreConditionalWrites,
  readObjectRange,
  sliceByteRange,
} from "@/logic/object-store";
import { buildProllyTree, readProllyEntries } from "@/logic/prolly";
import { sameValue } from "@/logic/terms";
import { safeStdlib } from "@/modules";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);
const UNRELATED_TOKEN_RE = /^[a-z]{3,10}$/;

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

  it.effect.prop(
    "negative offsets discard a nonempty prefix and preserve the entire requested suffix",
    {
      prefix: Arbitrary.array(smallInt, { minLength: 1, maxLength: 48 }),
      suffix: Arbitrary.array(smallInt, { minLength: 1, maxLength: 48 }),
    },
    ({ prefix, suffix }) =>
      Effect.gen(function* () {
        const bytes = Uint8Array.from([...prefix, ...suffix]);
        expect(yield* sliceByteRange(bytes, -suffix.length)).toEqual(
          Uint8Array.from(suffix)
        );
      })
  );

  it.effect.prop(
    "sliceByteRange, MemoryObjectStore.getRange, and readObjectRange (native + fallback) agree on all valid ranges and reject invalid ranges",
    {
      bytes: Arbitrary.array(
        Arbitrary.schema(
          Schema.Int.check(Schema.isBetween({ maximum: 255, minimum: 0 }))
        ),
        { maxLength: 256, minLength: 0 }
      ),
      endRaw: Arbitrary.schema(
        Schema.Union([
          Schema.Undefined,
          Schema.Int.check(Schema.isBetween({ maximum: 300, minimum: 0 })),
        ])
      ),
      start: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 300, minimum: -64 }))
      ),
    },
    ({ bytes, endRaw, start }) =>
      Effect.gen(function* () {
        const data = new Uint8Array(bytes);
        const store = new MemoryObjectStore();
        yield* store.put("blob/data", data);

        // Fallback wrapper intentionally omits `getRange` to test `readObjectRange` fallback.
        const fallbackStore: ObjectStore = {
          delete: (p) => store.delete(p),
          get: (p) => store.get(p),
          list: (p) => store.list(p),
          put: (p, d) => store.put(p, d),
          putIfNotExists: (p, d) => store.putIfNotExists(p, d),
        };

        const invalid =
          (start < 0 && endRaw !== undefined) ||
          (start >= 0 && endRaw !== undefined && endRaw < start);

        if (invalid) {
          expect(
            Exit.isFailure(
              yield* Effect.exit(sliceByteRange(data, start, endRaw))
            )
          ).toBe(true);
          expect(
            Exit.isFailure(
              yield* Effect.exit(store.getRange("blob/data", start, endRaw))
            )
          ).toBe(true);
          expect(
            Exit.isFailure(
              yield* Effect.exit(
                readObjectRange(fallbackStore, "blob/data", start, endRaw)
              )
            )
          ).toBe(true);
          return;
        }

        // Reference slice model.
        const expected =
          start < 0
            ? data.slice(Math.max(0, data.byteLength + start))
            : data.slice(
                Math.min(start, data.byteLength),
                endRaw === undefined
                  ? data.byteLength
                  : Math.min(endRaw, data.byteLength)
              );

        const direct = yield* sliceByteRange(data, start, endRaw);
        const nativeRange = yield* store.getRange("blob/data", start, endRaw);
        const viaNative = yield* readObjectRange(
          store,
          "blob/data",
          start,
          endRaw
        );
        const viaFallback = yield* readObjectRange(
          fallbackStore,
          "blob/data",
          start,
          endRaw
        );

        expect(direct).toEqual(expected);
        expect(nativeRange).toEqual(expected);
        expect(viaNative).toEqual(expected);
        expect(viaFallback).toEqual(expected);

        // Returned buffers are unaliased copies.
        if (nativeRange !== undefined && nativeRange.byteLength > 0) {
          nativeRange[0] = ((nativeRange[0] ?? 0) + 1) % 256;
          expect(yield* store.get("blob/data")).toEqual(data);
        }

        // Missing keys return undefined on both paths.
        expect(yield* store.getRange("blob/missing", start, endRaw)).toBe(
          undefined
        );
        expect(
          yield* readObjectRange(fallbackStore, "blob/missing", start, endRaw)
        ).toBe(undefined);
      }),
    { arbitrary: { runs: 60 } }
  );

  it.effect.prop(
    "probeObjectStoreConditionalWrites distinguishes CAS-enforcing stores from silent-overwrite stores and cleans up its probe key",
    {
      prefixId: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: 0 }))
      ),
    },
    ({ prefixId }) =>
      Effect.gen(function* () {
        const prefix = `tenant-${prefixId}`;
        const conforming = new MemoryObjectStore();
        const okRes = yield* probeObjectStoreConditionalWrites(
          conforming,
          prefix
        );
        expect(okRes.supported).toBe(true);
        expect(okRes.mode).toBe("multi_writer");
        expect(yield* conforming.list(`${prefix}/`)).toEqual([]);

        // Non-conforming store whose putIfNotExists silently overwrites.
        const brokenBacking = new MemoryObjectStore();
        const broken: ObjectStore = {
          delete: (p) => brokenBacking.delete(p),
          get: (p) => brokenBacking.get(p),
          list: (p) => brokenBacking.list(p),
          put: (p, d) => brokenBacking.put(p, d),
          putIfNotExists: (p, d) => brokenBacking.put(p, d),
        };
        const badRes = yield* probeObjectStoreConditionalWrites(broken, prefix);
        expect(badRes.supported).toBe(false);
        expect(badRes.mode).toBe("single_writer");
        expect(yield* brokenBacking.list(`${prefix}/`)).toEqual([]);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "isObjectStoreFenceError classifies live zombie-writer fences, ConflictError, and manifest CAS contention while rejecting unrelated errors",
    {
      epoch: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 999, minimum: 1 }))
      ),
      unrelated: Arbitrary.schema(
        Schema.String.check(Schema.isPattern(UNRELATED_TOKEN_RE))
      ),
    },
    ({ epoch, unrelated }) =>
      Effect.gen(function* () {
        const store = new MemoryObjectStore();
        const w1 = yield* openObjectStoreJournal(store, "fence-prop/");
        yield* openObjectStoreJournal(store, "fence-prop/");
        const exit = yield* Effect.exit(
          w1.append({
            baseRevision: 0,
            program: ["fact", ["k", epoch]],
            revision: 1,
            timestampMs: 1,
          })
        );
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) {
          expect(isObjectStoreFenceError(Cause.squash(exit.cause))).toBe(true);
        }
        expect(
          isObjectStoreFenceError(
            new ConflictError({
              actual: epoch + 1,
              expected: epoch,
              message: "CAS conflict",
            })
          )
        ).toBe(true);
        expect(
          isObjectStoreFenceError(
            new LogicError({
              message:
                "Object store error (manifest): CAS update failed after maximum retries.",
            })
          )
        ).toBe(true);
        expect(
          isObjectStoreFenceError(new Error(`unrelated:${unrelated}`))
        ).toBe(false);
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "GC clears stale block-store durability caches so re-creating a previously swept Prolly block persists cleanly across cold reopen",
    {
      altVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 1000, minimum: 501 }))
      ),
      baseVal: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ maximum: 500, minimum: 1 }))
      ),
    },
    ({ altVal, baseVal }) =>
      Effect.gen(function* () {
        const objectStore = new MemoryObjectStore();
        const store = yield* openObjectStoreJournal(
          objectStore,
          "gc-resurrect"
        );
        const journal = yield* openJournal(store, safeStdlib);

        // State S1 -> compact persists block H and populates store.blockStore.known.
        yield* journal.commit([
          "begin",
          ["relation", "kv", ["k", "v"]],
          ["fact", ["kv", "a", baseVal]],
        ]);
        yield* journal.compact();

        // State S2 -> retract baseVal, assert altVal -> compact + GC sweeps block H from objectStore.
        yield* journal.commit([
          "begin",
          ["retract", ["kv", "a", baseVal]],
          ["fact", ["kv", "a", altVal]],
        ]);
        yield* journal.compact();
        const gcRes = yield* store.gc({ graceMs: 0 });
        expect(gcRes.deletedBlocks).toBeGreaterThanOrEqual(1);

        // Revert to State S1 -> reproduces exact content-addressed block H!
        // Without GC cache invalidation, blockStore.has/put silently skipped persisting H.
        yield* journal.commit([
          "begin",
          ["retract", ["kv", "a", altVal]],
          ["fact", ["kv", "a", baseVal]],
        ]);
        yield* journal.compact();

        // Cold reopen with a fresh ObjectStoreJournalStore must load State S1 with 0 missing blocks.
        const coldStore = yield* openObjectStoreJournal(
          objectStore,
          "gc-resurrect"
        );
        const coldJournal = yield* openJournal(coldStore, safeStdlib);
        expect(
          yield* coldJournal.read(["find", "?v", ["kv", "a", "?v"]])
        ).toEqual([baseVal]);
      }),
    { arbitrary: { runs: 10 } }
  );
});
