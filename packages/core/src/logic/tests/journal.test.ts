import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import {
  type JournalStore,
  MemoryJournalStore,
  openJournal,
  openReadReplica,
} from "@/logic/journal";
import { saveDatabase } from "@/logic/snapshot";
import { sameValue } from "@/logic/terms";
import { safeStdlib } from "@/modules";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);
const posInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 }))
);

describe("incremental WAL journal, compaction, OCC, time-travel, and branching", () => {
  it.effect.prop(
    "replays commits (including exact rationals) identically after reopen and compaction",
    {
      compactAt: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
      ),
      values: Arbitrary.array(smallInt, { maxLength: 6, minLength: 2 }),
    },
    ({ compactAt, values }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, safeStdlib);

        yield* journal.commit([
          "begin",
          ["relation", "item", ["idx", "val"], { key: ["idx"] }],
          ["relation", "ratio", ["idx", "q"], { key: ["idx"] }],
        ]);

        const snapshotsByRev: unknown[] = [];
        snapshotsByRev.push(yield* saveDatabase(journal.database));

        for (const [index, val] of values.entries()) {
          yield* journal.commit([
            "begin",
            ["fact", ["item", index, val]],
            ["fact", ["ratio", index, ["number/divide", val, 3]]],
          ]);
          snapshotsByRev.push(yield* saveDatabase(journal.database));
          if (index === compactAt) {
            yield* journal.compact();
          }
        }

        // Reopen from store (uses compacted checkpoint + tail WAL entries).
        const reopened = yield* openJournal(store, safeStdlib);
        expect(reopened.revision).toBe(journal.revision);

        // Cached Prolly Merkle roots match across live and reopened journals.
        const liveRoot = yield* journal.merkleRoot();
        const cachedRoot = yield* journal.merkleRoot();
        const reopenedRoot = yield* reopened.merkleRoot();
        expect(cachedRoot.hash).toBe(liveRoot.hash);
        expect(reopenedRoot.hash).toBe(liveRoot.hash);

        const q = ["query", ["ratio", "?i", "?q"], { order: "i" }];
        const liveRows = yield* journal.read(q);
        const reopenedRows = yield* reopened.read(q);
        expect(sameValue(liveRows, reopenedRows)).toBe(true);

        // Time-travel checkout matches every historical revision.
        for (let rev = 1; rev <= journal.revision; rev += 1) {
          const histDb = yield* reopened.checkout(rev);
          const histSnap = yield* saveDatabase(histDb);
          expect(sameValue(histSnap, snapshotsByRev[rev - 1])).toBe(true);
        }
      })
  );

  it.effect.prop(
    "rolls back multi-form transactions atomically when a later form fails",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, safeStdlib);
        yield* journal.commit([
          "begin",
          ["relation", "num", ["v"]],
          [
            "invariant",
            ["and", ["num", "?v"], ["number/lessThan", "?v", 0]],
            { assert: "none" },
          ],
        ]);
        const revBefore = journal.revision;

        // First fact is valid (>= 0), second fact breaks invariant (< 0).
        const exit = yield* Effect.exit(
          journal.commit([
            "begin",
            ["fact", ["num", Math.abs(a) + 1]],
            ["fact", ["num", -Math.abs(b) - 1]],
          ])
        );
        expect(Exit.isFailure(exit)).toBe(true);
        expect(journal.revision).toBe(revBefore);
        expect(yield* journal.read(["query", ["num", "?v"]])).toEqual([]);
      })
  );

  it.effect.prop(
    "enforces optimistic concurrency via expectedRevision",
    { a: smallInt, b: smallInt, staleDelta: posInt },
    ({ a, b, staleDelta }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, safeStdlib);
        yield* journal.commit(["relation", "x", ["v"]]);
        const currentRev = journal.revision;

        // Matching revision succeeds.
        const ok = yield* journal.commit(["fact", ["x", a]], {
          expectedRevision: currentRev,
        });
        expect(ok.changed).toBe(true);
        expect(ok.revision).toBe(currentRev + 1);

        // Stale revision fails with ConflictError and mutates nothing.
        const staleExit = yield* Effect.exit(
          journal.commit(["fact", ["x", b]], {
            expectedRevision: currentRev - staleDelta + 1,
          })
        );
        expect(Exit.isFailure(staleExit)).toBe(true);
        if (Exit.isFailure(staleExit)) {
          const reason = staleExit.cause.reasons[0];
          expect(reason?._tag).toBe("Fail");
          if (reason?._tag === "Fail") {
            expect((reason.error as { readonly _tag?: string })._tag).toBe(
              "ConflictError"
            );
          }
        }
        expect(yield* journal.read(["find", "?v", ["x", "?v"]])).toEqual([a]);
      })
  );

  it.effect.prop(
    "isolates forked branches and merges unconflicted commits back cleanly",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const main = yield* openJournal(store, safeStdlib);
        yield* main.commit([
          "begin",
          ["relation", "node", ["id"]],
          ["fact", ["node", a]],
        ]);

        const branch = yield* main.fork("experiment");
        yield* branch.journal.commit(["fact", ["node", b]]);

        // Main does not see branch changes before merge.
        expect(yield* main.read(["find", "?x", ["node", "?x"]])).toEqual([a]);

        // Merging branch into unadvanced main succeeds.
        yield* main.merge(branch);
        const expected = [...new Set([a, b])].sort((x, y) => x - y);
        expect(yield* main.read(["find", "?x", ["node", "?x"]])).toEqual(
          expected
        );

        // Fork another branch, advance main, verify strict merge rejects with ConflictError.
        const staleBranch = yield* main.fork("stale");
        yield* staleBranch.journal.commit(["fact", ["node", a + 100]]);
        yield* main.commit(["fact", ["node", b + 200]]);

        const conflict = yield* Effect.exit(main.merge(staleBranch));
        expect(Exit.isFailure(conflict)).toBe(true);

        // Verify direct run on main.database agrees with journal.read.
        expect(
          yield* run(["find", "?x", ["node", "?x"]], safeStdlib, {
            database: main.database,
          })
        ).toEqual(yield* main.read(["find", "?x", ["node", "?x"]]));
      })
  );

  it.effect.prop(
    "deduplicates commits by idempotencyKey across retries, compaction, reopen, and replicas, and rejects payload mismatches",
    {
      a: smallInt,
      b: smallInt,
      compactBeforeRetry: Schema.Boolean,
    },
    ({ a, b, compactBeforeRetry }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, safeStdlib);
        yield* journal.commit([
          "relation",
          "event",
          ["id", "val"],
          { key: ["id"] },
        ]);

        const program = [
          "begin",
          ["fact", ["event", "e1", a]],
          ["number/divide", a, 3],
        ];
        const first = yield* journal.commit(program, {
          idempotencyKey: "req-1",
        });
        expect(first.changed).toBe(true);
        expect(first.deduplicated).toBeUndefined();

        // Advance revision with a second commit, then retry req-1 with stale expectedRevision.
        yield* journal.commit(["fact", ["event", "e2", b]], {
          idempotencyKey: "req-2",
        });
        if (compactBeforeRetry) {
          yield* journal.compact();
        }

        // Reopen journal and verify idempotency survives compaction & reopen.
        const reopened = yield* openJournal(store, safeStdlib);
        const retry = yield* reopened.commit(program, {
          expectedRevision: 0,
          idempotencyKey: "req-1",
        });
        expect(retry.changed).toBe(false);
        expect(retry.deduplicated).toBe(true);
        expect(retry.revision).toBe(first.revision);
        expect(sameValue(retry.value, first.value)).toBe(true);

        // Receipt lookup agrees on both writer and SWMR read replica.
        const writerReceipt = yield* reopened.getReceipt("req-1");
        expect(writerReceipt?.revision).toBe(first.revision);
        expect(sameValue(writerReceipt?.value, first.value)).toBe(true);

        const replica = yield* openReadReplica(store, safeStdlib);
        const replicaReceipt = yield* replica.getReceipt("req-1");
        expect(replicaReceipt?.revision).toBe(first.revision);
        expect(sameValue(replicaReceipt?.value, first.value)).toBe(true);

        // Reusing an idempotencyKey with a different program fails with ConflictError.
        const mismatch = yield* Effect.exit(
          reopened.commit(["fact", ["event", "e1", a + 1]], {
            idempotencyKey: "req-1",
          })
        );
        expect(Exit.isFailure(mismatch)).toBe(true);
        if (Exit.isFailure(mismatch)) {
          const reason = mismatch.cause.reasons[0];
          expect(reason?._tag).toBe("Fail");
          if (reason?._tag === "Fail") {
            expect((reason.error as { readonly _tag?: string })._tag).toBe(
              "ConflictError"
            );
          }
        }
      })
  );

  it.effect.prop(
    "deduplicates identical idempotencyKeys within a single commitBatch",
    { a: smallInt },
    ({ a }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const journal = yield* openJournal(store, safeStdlib);
        yield* journal.commit(["relation", "item", ["v"]]);
        const revBefore = journal.revision;

        const prog = ["begin", ["fact", ["item", a]], a];
        const exits = yield* journal.commitBatch([
          { options: { idempotencyKey: "batch-k" }, program: prog },
          { options: { idempotencyKey: "batch-k" }, program: prog },
        ]);
        const [firstExit, secondExit] = exits;
        expect(firstExit).toBeDefined();
        expect(secondExit).toBeDefined();
        if (firstExit !== undefined && secondExit !== undefined) {
          expect(Exit.isSuccess(firstExit)).toBe(true);
          expect(Exit.isSuccess(secondExit)).toBe(true);
          if (Exit.isSuccess(firstExit) && Exit.isSuccess(secondExit)) {
            expect(firstExit.value.changed).toBe(true);
            expect(secondExit.value.changed).toBe(false);
            expect(secondExit.value.deduplicated).toBe(true);
            expect(secondExit.value.revision).toBe(firstExit.value.revision);
          }
        }
        expect(journal.revision).toBe(revBefore + 1);
      })
  );

  it.effect.prop(
    "restores in-memory snapshots on store.append failure with zero WAL readRange replays",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.gen(function* () {
        const inner = new MemoryJournalStore();
        let readRangeCalls = 0;
        let failAppend = false;
        const instrumentedStore: JournalStore = {
          append: (entry) =>
            failAppend
              ? Effect.fail(
                  new LogicError({
                    message: "fenced: simulated stale writer epoch conflict",
                  })
                )
              : inner.append(entry),
          latestCheckpoint: (upTo) => inner.latestCheckpoint(upTo),
          readRange: (fromRev, toRev) => {
            readRangeCalls += 1;
            return inner.readRange(fromRev, toRev);
          },
          saveCheckpoint: (cp) => inner.saveCheckpoint(cp),
        };

        const journal = yield* openJournal(instrumentedStore, safeStdlib);
        yield* journal.commit([
          "begin",
          ["relation", "kv", ["k", "v"], { key: ["k"] }],
          ["fact", ["kv", "init", a]],
        ]);
        const revBefore = journal.revision;
        readRangeCalls = 0;
        failAppend = true;

        const nextVal = b === a ? b + 1 : b;
        const failedExit = yield* Effect.exit(
          journal.commit(["fact", ["kv", "init", nextVal]])
        );
        expect(Exit.isFailure(failedExit)).toBe(true);
        // Rollback MUST use the in-memory snapshot — zero WAL readRange calls!
        expect(readRangeCalls).toBe(0);
        expect(journal.revision).toBe(revBefore);
        expect(
          yield* journal.read(["find", "?v", ["kv", "init", "?v"]])
        ).toEqual([a]);
      })
  );
});
