/**
 * Property-based tests for Stage 1A core concurrency and lazy Prolly paging:
 * - Per-journal async commit serialization (`commitMutex`) with zero self-fencing
 * - Store-failure rollback restoring in-memory DB & suppressing uncommitted watchers/listeners
 * - `JournaledDatabase.merge` idempotencyKey forwarding
 * - `loadDatabaseFromProlly` preserving `LazyProllySpine` under schemas & invariants
 */
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { LogicError } from "@/errors/evaluation";
import { run } from "@/evaluation/evaluate";
import { LogicDatabase } from "@/logic/database";
import {
  type JournalCheckpoint,
  type JournalEntry,
  type JournalStore,
  MemoryJournalStore,
  openJournal,
} from "@/logic/journal";
import {
  MemoryObjectStore,
  openObjectStoreJournal,
} from "@/logic/object-store";
import {
  loadDatabaseFromProlly,
  MemoryBlockStore,
  snapshotDatabaseToProlly,
} from "@/logic/prolly";
import { watchQuery } from "@/logic/watch";
import { safeStdlib } from "@/modules";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** Wraps a JournalStore to inject deterministic async latency and optional append failures. */
class FaultyAsyncJournalStore implements JournalStore {
  failNextAppend = false;
  failNextBatch = false;
  private readonly inner = new MemoryJournalStore();
  private readonly delayMs: number;

  constructor(delayMs = 2) {
    this.delayMs = delayMs;
  }

  append(entry: JournalEntry): Effect.Effect<void, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* Effect.promise(
        () => new Promise<void>((resolve) => setTimeout(resolve, self.delayMs))
      );
      if (self.failNextAppend) {
        self.failNextAppend = false;
        return yield* Effect.fail(
          new LogicError({ message: "Injected durable WAL append failure" })
        );
      }
      yield* self.inner.append(entry);
    });
  }

  appendBatch(
    entries: readonly JournalEntry[]
  ): Effect.Effect<void, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* Effect.promise(
        () => new Promise<void>((resolve) => setTimeout(resolve, self.delayMs))
      );
      if (self.failNextBatch) {
        self.failNextBatch = false;
        return yield* Effect.fail(
          new LogicError({ message: "Injected durable batch append failure" })
        );
      }
      for (const entry of entries) {
        yield* self.inner.append(entry);
      }
    });
  }

  latestCheckpoint(
    atOrBeforeRevision?: number
  ): Effect.Effect<JournalCheckpoint | undefined, LogicError> {
    return this.inner.latestCheckpoint(atOrBeforeRevision);
  }

  readRange(
    afterRevision: number,
    upToRevision?: number
  ): Effect.Effect<readonly JournalEntry[], LogicError> {
    return this.inner.readRange(afterRevision, upToRevision);
  }

  saveCheckpoint(
    checkpoint: JournalCheckpoint
  ): Effect.Effect<void, LogicError> {
    return this.inner.saveCheckpoint(checkpoint);
  }
}

describe("core journal concurrency and invariant-aware lazy Prolly paging", () => {
  it.effect.prop(
    "serializes concurrent async commits on ObjectStoreJournalStore with zero self-fencing or lost facts",
    {
      values: Arbitrary.array(intBetween(1, 500), {
        maxLength: 6,
        minLength: 2,
      }),
    },
    ({ values }) =>
      Effect.gen(function* () {
        const unique = [...new Set(values)];
        const objStore = new MemoryObjectStore();
        const journalStore = yield* openObjectStoreJournal(objStore, "conc/");
        const journal = yield* openJournal(journalStore, { ...safeStdlib });
        yield* journal.commit(["relation", "item", ["id"], { key: ["id"] }]);

        // Fire all commits concurrently via Promise.all to stress async interleaving.
        const results = yield* Effect.promise(() =>
          Promise.all(
            unique.map((v) =>
              Effect.runPromise(journal.commit(["fact", ["item", v]]))
            )
          )
        );

        expect(results).toHaveLength(unique.length);
        expect(journal.revision).toBe(1 + unique.length);
        const stored = (yield* journal.read([
          "find",
          "?id",
          ["item", "?id"],
        ])) as readonly number[];
        expect([...stored].sort((a, b) => a - b)).toEqual(
          [...unique].sort((a, b) => a - b)
        );
      })
  );

  it.effect.prop(
    "rolls back in-memory state and suppresses uncommitted watchers/listeners when store.append or appendBatch fails",
    {
      a: intBetween(1, 100),
      b: intBetween(101, 200),
      c: intBetween(201, 300),
    },
    ({ a, b, c }) =>
      Effect.gen(function* () {
        const store = new FaultyAsyncJournalStore(1);
        const journal = yield* openJournal(store, { ...safeStdlib });
        yield* journal.commit(["relation", "v", ["x"], { key: ["x"] }]);

        const watcherEvents: unknown[][] = [];
        const listenerTxCount: number[] = [];
        const unsub = journal.listen((report) => {
          listenerTxCount.push(report.txData.length);
        });
        const watched = yield* watchQuery(
          journal.database,
          () => journal.read(["find", "?x", ["v", "?x"]]),
          (delta) => {
            watcherEvents.push([...delta.answers]);
          }
        );

        // First commit succeeds -> watcher & listener fire once.
        yield* journal.commit(["fact", ["v", a]]);
        expect(journal.revision).toBe(2);
        expect(watcherEvents).toHaveLength(1);
        expect(listenerTxCount).toHaveLength(1);

        // Inject durable append failure -> must roll back memory and NOT fire watcher/listener.
        store.failNextAppend = true;
        const failed = yield* Effect.exit(journal.commit(["fact", ["v", b]]));
        expect(Exit.isFailure(failed)).toBe(true);
        expect(journal.revision).toBe(2);
        expect(yield* journal.read(["find", "?x", ["v", "?x"]])).toEqual([a]);
        expect(watcherEvents).toHaveLength(1);
        expect(listenerTxCount).toHaveLength(1);

        // Inject durable appendBatch failure -> must roll back batch and NOT fire watcher/listener.
        store.failNextBatch = true;
        const failedBatch = yield* Effect.exit(
          journal.commitBatch([{ program: ["fact", ["v", b]] }])
        );
        expect(Exit.isFailure(failedBatch)).toBe(true);
        expect(journal.revision).toBe(2);
        expect(yield* journal.read(["find", "?x", ["v", "?x"]])).toEqual([a]);
        expect(watcherEvents).toHaveLength(1);
        expect(listenerTxCount).toHaveLength(1);

        // Subsequent commit succeeds -> transferred watcher & listener still receive updates!
        yield* journal.commit(["fact", ["v", c]]);
        expect(journal.revision).toBe(3);
        expect(watcherEvents).toHaveLength(2);
        expect(listenerTxCount).toHaveLength(2);
        const finalVals = (yield* journal.read([
          "find",
          "?x",
          ["v", "?x"],
        ])) as readonly number[];
        expect([...finalVals].sort((x, y) => x - y)).toEqual([a, c]);

        watched.stop();
        unsub();
      })
  );

  it.effect.prop(
    "forwards idempotencyKey through JournaledDatabase.merge to deduplicate retried merges",
    {
      val: intBetween(1, 500),
    },
    ({ val }) =>
      Effect.gen(function* () {
        const journal = yield* openJournal(new MemoryJournalStore(), {
          ...safeStdlib,
        });
        yield* journal.commit(["relation", "m", ["k", "v"], { key: ["k"] }]);
        const branch = yield* journal.fork("feat");
        yield* branch.journal.commit(["fact", ["m", "x", val]]);

        const first = yield* journal.merge(branch, {
          idempotencyKey: `merge-${val}`,
        });
        const retry = yield* journal.merge(branch, {
          idempotencyKey: `merge-${val}`,
        });
        expect(first.changed).toBe(true);
        expect(retry.deduplicated).toBe(true);
        expect(retry.revision).toBe(first.revision);
      })
  );

  it.effect.prop(
    "keeps LazyProllySpine active under relation schemas and invariants while enforcing invariants on writes",
    {
      rows: Arbitrary.array(
        Arbitrary.all({
          id: intBetween(1, 200),
          score: intBetween(1, 100),
        }),
        { maxLength: 20, minLength: 3 }
      ),
    },
    ({ rows }) =>
      Effect.gen(function* () {
        const byId = new Map<number, number>();
        for (const r of rows) {
          byId.set(r.id, r.score);
        }
        const entries = [...byId.entries()].map(([id, score]) => [
          "entry",
          `k-${id}`,
          score,
        ]);

        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "entry", ["k", "score"], { key: ["k"] }],
            ["fact", ...entries],
            [
              "invariant",
              ["and", ["entry", "?k", "?s"], ["number/lessThan", "?s", 1]],
              { assert: "none" },
            ],
            ["invariant", ["entry", "?k", "?s"], { assert: "some" }],
          ],
          safeStdlib,
          { database: db }
        );

        const blocks = new MemoryBlockStore();
        const root = yield* snapshotDatabaseToProlly(db, blocks);
        const reloaded = yield* loadDatabaseFromProlly(
          root,
          blocks,
          safeStdlib
        );

        // Must attach LazyProllySpine without eagerly hydrating facts even with invariants.
        expect(reloaded.spines.has("entry")).toBe(true);
        expect(reloaded.hydratedSpines.size).toBe(0);
        expect(reloaded.invariants.length).toBe(2);

        // Pushed-down point lookup answers cleanly without hydrating the entire spine.
        const [sampleId, sampleScore] = [...byId.entries()][0] as [
          number,
          number,
        ];
        const point = yield* run(
          ["find", "?s", ["entry", `k-${sampleId}`, "?s"]],
          safeStdlib,
          { database: reloaded }
        );
        expect(point).toEqual([sampleScore]);
        expect(reloaded.hydratedSpines.size).toBe(0);

        // Re-snapshotting unhydrated DB yields identical Merkle root.
        const reRoot = yield* snapshotDatabaseToProlly(reloaded, blocks);
        expect(reRoot.hash).toBe(root.hash);

        // Writing a fact that violates the restored invariant MUST fail and roll back!
        const badWrite = yield* Effect.exit(
          run(["fact", ["entry", "bad", 0]], safeStdlib, {
            database: reloaded,
          })
        );
        expect(Exit.isFailure(badWrite)).toBe(true);
      })
  );
});
