/**
 * Property-based durability, crash-failpoint, content-integrity, grace-windowed
 * GC, concurrency-interleaving, and corruption-fuzz tests.
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { LogicError } from "@/errors/evaluation";
import { sha256Hex } from "@/logic/envelope";
import { openJournal, openReadReplica } from "@/logic/journal";
import {
  armFailpoint,
  clearFailpoints,
  MemoryObjectStore,
  type ObjectStore,
  ObjectStoreBlockStore,
  ObjectStoreJournalStore,
  openObjectStoreJournal,
  verifyCommitMarker,
  writeCommitMarker,
} from "@/logic/object-store";
import type { ProllyNode } from "@/logic/prolly";
import { stdlib } from "@/modules";

const ALL_FAILPOINTS = [
  "wal.put.before",
  "wal.put.after_before_manifest",
  "checkpoint.put.before",
  "checkpoint.put.after_before_manifest",
  "gc.before_delete",
] as const;

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("durability failpoints, content integrity, grace GC, and corruption fuzz", {
  concurrent: false,
}, () => {
  it.effect.prop(
    "survives crashes at every named durability failpoint with zero acknowledged-write loss",
    {
      fpIdx: intBetween(0, ALL_FAILPOINTS.length - 1),
      values: Arbitrary.array(intBetween(1, 1000), {
        maxLength: 5,
        minLength: 2,
      }),
    },
    ({ fpIdx, values }) =>
      Effect.gen(function* () {
        clearFailpoints();
        try {
          const failpoint = ALL_FAILPOINTS[fpIdx] ?? "wal.put.before";
          const backing = new MemoryObjectStore();
          const store = yield* openObjectStoreJournal(backing, "fp-test");
          const journal = yield* openJournal(store, stdlib);
          yield* journal.commit(["relation", "v", ["k", "n"], { key: ["k"] }]);

          const acknowledged = new Map<string, number>();
          for (let i = 0; i < values.length; i++) {
            const val = values[i] ?? 0;
            const key = `k${i}`;
            if (
              i === Math.floor(values.length / 2) &&
              (failpoint === "wal.put.before" ||
                failpoint === "wal.put.after_before_manifest")
            ) {
              armFailpoint(failpoint, 1);
            }
            const exit = yield* Effect.exit(
              journal.commit(["fact", ["v", key, val]])
            );
            if (Exit.isSuccess(exit)) {
              acknowledged.set(key, val);
            }
            clearFailpoints();
          }

          if (
            failpoint === "checkpoint.put.before" ||
            failpoint === "checkpoint.put.after_before_manifest"
          ) {
            armFailpoint(failpoint, 1);
            const compactExit = yield* Effect.exit(journal.compact());
            expect(Exit.isFailure(compactExit)).toBe(true);
            clearFailpoints();
          } else if (failpoint === "gc.before_delete") {
            yield* journal.compact();
            armFailpoint("gc.before_delete", 1);
            yield* Effect.exit(store.gc({ graceMs: 0, orphanGraceMs: 0 }));
            clearFailpoints();
          }

          const reopenedStore = yield* openObjectStoreJournal(
            backing,
            "fp-test"
          );
          const reopened = yield* openJournal(reopenedStore, stdlib);
          const rows = (yield* reopened.read(["query", ["v", "?k", "?n"]])) as {
            readonly k: string;
            readonly n: number;
          }[];
          const recovered = new Map(rows.map((r) => [r.k, r.n]));
          for (const [k, v] of acknowledged) {
            expect(recovered.get(k)).toBe(v);
          }
        } finally {
          clearFailpoints();
        }
      }),
    { arbitrary: { runs: 20 } }
  );

  it.effect.prop(
    "detects single-byte Prolly block tampering via SHA-256 verification and enforces two-phase _COMMIT markers",
    {
      byteIndex: intBetween(0, 64),
      payloadVal: intBetween(0, 10_000),
    },
    ({ byteIndex, payloadVal }) =>
      Effect.gen(function* () {
        const backing = new MemoryObjectStore();
        const blockStore = new ObjectStoreBlockStore(backing, "integrity/");
        const node: ProllyNode = {
          entries: [
            { key: `k-${payloadVal}`, value: JSON.stringify([payloadVal]) },
          ],
          kind: "leaf",
        };
        const hash = yield* sha256Hex(JSON.stringify(node));
        yield* blockStore.put(hash, node);

        const loaded = yield* blockStore.get(hash);
        expect(loaded?.kind).toBe("leaf");

        const blockPath = `integrity/${hash}.json`;
        const raw = yield* backing.get(blockPath);
        expect(raw).toBeDefined();
        if (raw !== undefined && raw.byteLength > 0) {
          const corrupted = new Uint8Array(raw);
          const pos = byteIndex % corrupted.byteLength;
          corrupted[pos] = 255 - (corrupted[pos] ?? 0);
          yield* backing.put(blockPath, corrupted);
        }
        const corruptExit = yield* Effect.exit(blockStore.get(hash));
        expect(Exit.isFailure(corruptExit)).toBe(true);

        const missingExit = yield* Effect.exit(
          writeCommitMarker(backing, "commit-marker/", ["wal/missing.json"])
        );
        expect(Exit.isFailure(missingExit)).toBe(true);
        yield* backing.put(
          "commit-marker/wal/seg-1.json",
          new TextEncoder().encode(JSON.stringify(node))
        );
        expect(yield* verifyCommitMarker(backing, "commit-marker/")).toBe(
          false
        );
        yield* writeCommitMarker(backing, "commit-marker/", ["wal/seg-1.json"]);
        expect(yield* verifyCommitMarker(backing, "commit-marker/")).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "respects reader grace windows, orphan grace windows, and dryRun during GC",
    {
      graceMs: intBetween(1000, 60_000),
      orphanGraceMs: intBetween(5000, 120_000),
    },
    ({ graceMs, orphanGraceMs }) =>
      Effect.gen(function* () {
        const backing = new MemoryObjectStore();
        const store = yield* openObjectStoreJournal(backing, "gc-grace");
        const journal = yield* openJournal(store, stdlib);
        yield* journal.commit(["relation", "item", ["id"], { key: ["id"] }]);
        yield* journal.commit(["fact", ["item", "a"]]);
        yield* journal.compact();
        yield* journal.commit(["fact", ["item", "b"]]);
        yield* journal.compact();

        const orphanPath = "blocks/orphan-in-flight.json";
        yield* backing.put(orphanPath, new Uint8Array([123, 125]));

        const nowMs = Date.now();
        const dry = yield* store.gc({
          dryRun: true,
          graceMs: 0,
          nowMs: nowMs + orphanGraceMs + 1000,
          orphanGraceMs: 0,
        });
        expect(dry.dryRun).toBe(true);
        expect(yield* backing.get(orphanPath)).toBeDefined();

        const protectedRun = yield* store.gc({
          graceMs,
          nowMs: nowMs + Math.floor(Math.min(graceMs, orphanGraceMs) / 2),
          orphanGraceMs,
        });
        expect(protectedRun.deletedWalObjects).toBe(0);
        expect(protectedRun.skippedGrace).toBeGreaterThan(0);
        expect(yield* backing.get(orphanPath)).toBeDefined();

        const expiredRun = yield* store.gc({
          graceMs,
          nowMs: nowMs + Math.max(graceMs, orphanGraceMs) + 10_000,
          orphanGraceMs,
        });
        expect(
          expiredRun.deletedWalObjects + expiredRun.deletedCheckpoints
        ).toBeGreaterThan(0);
        expect(yield* backing.get(orphanPath)).toBeUndefined();
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "preserves linearizable strong reads and graceful fallback under randomized interleavings",
    {
      ops: Arbitrary.array(
        Arbitrary.schema(
          Schema.Literals(["commit", "compact", "strong", "eventual"])
        ),
        { maxLength: 10, minLength: 3 }
      ),
    },
    ({ ops }) =>
      Effect.gen(function* () {
        const backing = new MemoryObjectStore();
        const store = yield* openObjectStoreJournal(backing, "interleave");
        const writer = yield* openJournal(store, stdlib);
        yield* writer.commit(["relation", "c", ["id"], { key: ["id"] }]);
        const replica = yield* openReadReplica(store, stdlib);

        let committed = 0;
        for (const op of ops) {
          if (op === "commit") {
            committed += 1;
            yield* writer.commit(["fact", ["c", committed]]);
          } else if (op === "compact") {
            yield* writer.compact();
            yield* store.gc({ graceMs: 60_000, orphanGraceMs: 60_000 });
          } else if (op === "strong") {
            const res = yield* replica.readWithConsistency(
              ["find", "?id", ["c", "?id"]],
              { consistency: "strong" }
            );
            expect(res.consistencyFallback).toBe(false);
            expect((res.value as readonly unknown[]).length).toBe(committed);
          } else {
            const res = yield* replica.readWithConsistency(
              ["find", "?id", ["c", "?id"]],
              { consistency: "eventual" }
            );
            expect(res.consistency).toBe("eventual");
            expect(res.stalenessMs).toBeGreaterThanOrEqual(0);
            expect(
              (res.value as readonly unknown[]).length
            ).toBeLessThanOrEqual(committed);
          }
        }

        const futureRev = writer.revision + 50;
        const strictExit = yield* Effect.exit(
          replica.readWithConsistency(["find", "?id", ["c", "?id"]], {
            allowFallback: false,
            minRevision: futureRev,
          })
        );
        expect(Exit.isFailure(strictExit)).toBe(true);

        const fallbackRes = yield* replica.readWithConsistency(
          ["find", "?id", ["c", "?id"]],
          { allowFallback: true, minRevision: futureRev }
        );
        expect(fallbackRes.consistencyFallback).toBe(true);
        expect(fallbackRes.fallbackReason).toBe("min_revision_not_reached");
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "rejects truncated or mutated WAL/manifest bytes cleanly without returning corrupted state",
    {
      cutRatio: intBetween(1, 90),
    },
    ({ cutRatio }) =>
      Effect.gen(function* () {
        const backing = new MemoryObjectStore();
        const store = yield* openObjectStoreJournal(backing, "fuzz");
        const writer = yield* openJournal(store, stdlib);
        yield* writer.commit(["relation", "x", ["v"]]);
        yield* writer.commit(["fact", ["x", 42]]);

        const walKeys = yield* backing.list("fuzz/wal/");
        expect(walKeys.length).toBeGreaterThan(0);
        const firstWal = walKeys[0];
        if (firstWal !== undefined) {
          const orig = yield* backing.get(firstWal);
          if (orig !== undefined && orig.byteLength > 2) {
            const cutLen = Math.max(
              1,
              Math.floor((orig.byteLength * cutRatio) / 100)
            );
            yield* backing.put(firstWal, orig.slice(0, cutLen));
          }
        }
        const exit = yield* Effect.exit(openJournal(store, stdlib));
        expect(Exit.isFailure(exit)).toBe(true);
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "disambiguates ambiguous WAL timeout retries via writeId without fencing the live writer, while fencing split-brain or conflicting payloads",
    {
      batchVals: Arbitrary.array(intBetween(1, 500), {
        maxLength: 3,
        minLength: 2,
      }),
      initialVal: intBetween(1, 500),
      retryVal: intBetween(501, 1000),
      splitVal: intBetween(1001, 1500),
    },
    ({ batchVals, initialVal, retryVal, splitVal }) =>
      Effect.gen(function* () {
        const inner = new MemoryObjectStore();
        let dropNextWalPut = false;
        let droppedPath: string | undefined;

        const flakyStore: ObjectStore = {
          delete: (path) => inner.delete(path),
          get: (path) => inner.get(path),
          getRange: (path, start, end) => inner.getRange(path, start, end),
          list: (prefix) => inner.list(prefix),
          put: (path, data) => inner.put(path, data),
          putIfNotExists: (path, data) =>
            Effect.gen(function* () {
              yield* inner.putIfNotExists(path, data);
              if (dropNextWalPut && path.includes("/wal/")) {
                dropNextWalPut = false;
                droppedPath = path;
                return yield* Effect.fail(
                  new LogicError({
                    message: "Simulated ambiguous timeout after WAL commit.",
                  })
                );
              }
            }),
          stat: (path) => inner.stat(path),
        };

        const writer1Store = yield* openObjectStoreJournal(
          flakyStore,
          "retry-test"
        );
        const writer1 = yield* openJournal(writer1Store, stdlib);
        yield* writer1.commit([
          "begin",
          ["relation", "item", ["k", "v"], { key: ["k"] }],
          ["fact", ["item", "init", initialVal]],
        ]);

        // 1. Ambiguous timeout on single commit: WAL object lands, caller sees timeout.
        dropNextWalPut = true;
        const retryProg = ["fact", ["item", "retried", retryVal]];
        const firstAttempt = yield* Effect.exit(writer1.commit(retryProg));
        expect(Exit.isFailure(firstAttempt)).toBe(true);
        expect(droppedPath).toBeDefined();
        expect(writer1Store.fenced).toBe(false);
        // Dirty in-memory mutation was rolled back cleanly before the retry.
        expect(
          yield* writer1.read(["find", "?v", ["item", "retried", "?v"]])
        ).toEqual([]);

        // Retrying the same commit on the live writer matches writeId + writerEpoch (even with a new timestampMs) and does NOT fence.
        const secondAttempt = yield* writer1.commit(retryProg);
        expect(secondAttempt.changed).toBe(true);
        expect(writer1Store.fenced).toBe(false);
        expect(
          yield* writer1.read(["find", "?v", ["item", "retried", "?v"]])
        ).toEqual([retryVal]);

        // 2. Ambiguous timeout on commitBatch: retrying the same batch succeeds cleanly without fencing.
        dropNextWalPut = true;
        const batchItems = batchVals.map((v, i) => ({
          program: ["fact", ["item", `b${i}`, v]],
        }));
        const firstBatch = yield* Effect.exit(writer1.commitBatch(batchItems));
        expect(Exit.isFailure(firstBatch)).toBe(true);
        expect(writer1Store.fenced).toBe(false);

        const secondBatch = yield* writer1.commitBatch(batchItems);
        expect(secondBatch.every((e) => Exit.isSuccess(e))).toBe(true);
        expect(writer1Store.fenced).toBe(false);

        // 3. Conflicting payload on the SAME revision MUST still fence (even for the same writer instance).
        dropNextWalPut = true;
        const origProg = ["fact", ["item", "conflict", retryVal]];
        const failedOrig = yield* Effect.exit(writer1.commit(origProg));
        expect(Exit.isFailure(failedOrig)).toBe(true);
        const differentPayload = yield* Effect.exit(
          writer1.commit(["fact", ["item", "conflict", splitVal]])
        );
        expect(Exit.isFailure(differentPayload)).toBe(true);
        expect(writer1Store.fenced).toBe(true);

        // 4. Split-brain second writer instance claiming the SAME writerEpoch MUST still fence on WAL 412.
        const splitStore = new ObjectStoreJournalStore(
          inner,
          "retry-test",
          writer1Store.writerEpoch
        );
        const lastWalPath = (yield* inner.list("retry-test/wal/")).at(-1) ?? "";
        const lastWalFile = lastWalPath.slice(lastWalPath.lastIndexOf("/") + 1);
        const existingRev = Number.parseInt(
          lastWalFile.slice(0, lastWalFile.indexOf(".")),
          10
        );
        const splitExit = yield* Effect.exit(
          splitStore.append({
            baseRevision: existingRev - 1,
            program: origProg,
            revision: existingRev,
            timestampMs: Date.now(),
          })
        );
        expect(Exit.isFailure(splitExit)).toBe(true);
        expect(splitStore.fenced).toBe(true);

        // Reopen recovers all acknowledged writes cleanly.
        const reopenedStore = yield* openObjectStoreJournal(
          inner,
          "retry-test"
        );
        const reopened = yield* openJournal(reopenedStore, stdlib);
        expect(
          yield* reopened.read(["find", "?v", ["item", "retried", "?v"]])
        ).toEqual([retryVal]);
        for (const [i, v] of batchVals.entries()) {
          expect(
            yield* reopened.read(["find", "?v", ["item", `b${i}`, "?v"]])
          ).toEqual([v]);
        }
      }),
    { arbitrary: { runs: 12 } }
  );
});
