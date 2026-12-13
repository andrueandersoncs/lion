import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { LogicError } from "@/errors/evaluation";
import { run, watch } from "@/evaluation/evaluate";
import {
  type JournalEntry,
  type JournalStore,
  MemoryJournalStore,
  openJournal,
  openReadReplica,
} from "@/logic/journal";
import {
  MemoryObjectStore,
  ObjectStoreJournalStore,
} from "@/logic/object-store";
import { safeStdlib } from "@/modules";

const value = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))
);
const declare = ["relation", "items", ["id"]];
const fact = (id: number) => ["fact", ["items", id]];
const select = ["find", "?id", ["items", "?id"]];
const open = (store: JournalStore) => openJournal(store, safeStdlib);
const stores = () => [
  new MemoryJournalStore(),
  new ObjectStoreJournalStore(new MemoryObjectStore(), "publication"),
];
const fault = () =>
  Effect.fail(new LogicError({ message: "uncertain append" }));
const runs = { arbitrary: { runs: 10 } };
describe("committed revision visibility and recovery", () => {
  it.effect.prop(
    "never exposes a pending append, across success, failure and unsubscription",
    { id: value },
    ({ id }) =>
      Effect.promise(async () => {
        const runEffect = Effect.runPromise;
        const inner = new MemoryJournalStore();
        let start = Promise.withResolvers<void>();
        let finish = Promise.withResolvers<void>();
        let fail = true;
        const delay = (entry: JournalEntry) =>
          Effect.gen(function* () {
            if (entry.revision === 2) {
              start.resolve();
              yield* Effect.promise(() => finish.promise);
              if (fail) {
                return yield* fault();
              }
            }
            yield* inner.append(entry);
          });
        const j = await runEffect(
          open({
            ...adapter(inner),
            append: delay,
            appendBatch: (entries) => delay(entries[0] as JournalEntry),
          })
        );
        await runEffect(j.commit(declare));
        const seen: unknown[] = [];
        const watched = await runEffect(
          watch(select, safeStdlib, j.database, (w) => seen.push(w.answers))
        );
        for (const group of [false, true]) {
          const payload = fact(id);
          const submitted = runEffect(
            Effect.exit(
              group
                ? Effect.asVoid(j.commitBatch([{ program: payload }]))
                : Effect.asVoid(j.commit(payload))
            )
          );
          await start.promise;
          const before = await runEffect(j.read(select));
          const direct = await runEffect(
            run(select, safeStdlib, { database: j.database })
          );
          const rev = j.revision;
          finish.resolve();
          const result = await submitted;
          expect([before, direct, rev]).toEqual([[], [], 1]);
          expect(Exit.isFailure(result)).toBe(fail);
          expect(seen).toEqual(fail ? [] : [[id]]);
          fail = false;
          start = Promise.withResolvers<void>();
          finish = Promise.withResolvers<void>();
        }
        watched.stop();
        await runEffect(j.commit(fact(id + 1)));
        expect(seen).toEqual([[id]]);
      }),
    runs
  );
  it.effect.prop(
    "retains read and no-op receipts after a later retraction and restart",
    { id: value },
    ({ id }) =>
      Effect.gen(function* () {
        for (const store of stores()) {
          const writer = yield* open(store);
          yield* writer.commit(["begin", declare, fact(id)]);
          const original = yield* writer.commit(fact(id), {
            idempotencyKey: "no-change",
          });
          expect(original.changed).toBe(false);
          const read = yield* writer.commit(select, { idempotencyKey: "read" });
          yield* writer.commit(["retract", ["items", id]]);
          for (const compact of [false, true]) {
            if (compact) {
              yield* writer.compact();
            }
            const reopened = yield* open(store);
            const retry = yield* reopened.commit(fact(id), {
              idempotencyKey: "no-change",
            });
            expect(retry.deduplicated).toBe(true);
            expect(retry.revision).toBe(original.revision);
            expect(yield* reopened.read(select)).toEqual([]);
            expect((yield* reopened.getReceipt("read"))?.value).toEqual(
              read.value
            );
            const replica = yield* openReadReplica(store, safeStdlib);
            expect((yield* replica.getReceipt("no-change"))?.revision).toBe(
              original.revision
            );
          }
        }
      }),
    runs
  );
  it.effect.prop(
    "refuses non-atomic multi-entry batches before the first append",
    { id: value },
    ({ id }) =>
      Effect.gen(function* () {
        const inner = new MemoryJournalStore();
        const store = adapter(inner);
        const j = yield* open(store);
        yield* j.commit(declare);
        const failed = yield* Effect.exit(
          j.commitBatch([{ program: fact(id) }, { program: fact(id + 1) }])
        );
        expect(Exit.isFailure(failed)).toBe(true);
        expect(yield* inner.readRange(1)).toEqual([]);
        yield* j.commit(fact(id + 2));
        expect(yield* (yield* open(store)).read(select)).toEqual([id + 2]);
      })
  );
  it.effect.prop(
    "does not overwrite an uncertain durable revision",
    { id: value },
    ({ id }) =>
      Effect.gen(function* () {
        const inner = new MemoryJournalStore();
        const store = {
          ...adapter(inner),
          append: (entry: JournalEntry) =>
            entry.revision === 2
              ? Effect.andThen(inner.append(entry), fault())
              : inner.append(entry),
        };
        const j = yield* open(store);
        yield* j.commit(declare);
        expect(Exit.isFailure(yield* Effect.exit(j.commit(fact(id))))).toBe(
          true
        );
        expect(Exit.isFailure(yield* Effect.exit(j.commit(fact(id + 1))))).toBe(
          true
        );
        expect(yield* (yield* open(store)).read(select)).toEqual([id]);
      })
  );
  it.effect.prop(
    "refuses a revision hole without contaminating last-known-good reads",
    { id: value },
    ({ id }) =>
      Effect.gen(function* () {
        const inner = new MemoryJournalStore();
        const writer = yield* open(inner);
        yield* writer.commit(declare);
        const store = {
          ...adapter(inner),
          readRange: (from: number, to?: number) =>
            Effect.map(inner.readRange(from, to), (entries) =>
              entries.filter((e) => e.revision !== 3)
            ),
        };
        const replica = yield* openReadReplica(store, safeStdlib);
        for (const n of [id, id + 1, id + 2]) {
          yield* writer.commit(fact(n));
        }
        expect(Exit.isFailure(yield* Effect.exit(open(store)))).toBe(true);
        const fallback = yield* replica.readWithConsistency(select, {
          consistency: "strong",
          allowFallback: true,
        });
        expect(fallback.consistencyFallback).toBe(true);
        expect(fallback.value).toEqual([]);
        expect(fallback.revision).toBe(1);
      })
  );
  it.effect.prop(
    "rebuilds a stale replica from a covering checkpoint and rejects unavailable checkout",
    {
      id: value,
      n: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5 }))
      ),
    },
    ({ id, n }) =>
      Effect.gen(function* () {
        const store = new ObjectStoreJournalStore(
          new MemoryObjectStore(),
          "lag"
        );
        const writer = yield* open(store);
        yield* writer.commit(declare);
        const replica = yield* openReadReplica(store, safeStdlib);
        for (let i = 0; i < n; i++) {
          yield* writer.commit(fact(id + i));
        }
        const before = yield* writer.checkout(1);
        expect(before.relations.has("items")).toBe(true);
        yield* writer.compact();
        yield* store.gc();
        yield* writer.commit(fact(id + n));
        const reopened = yield* open(store);
        for (let i = 0; i < 2; i++) {
          const observed = yield* replica.readWithConsistency(select, {
            consistency: "strong",
          });
          expect(observed.value).toEqual(yield* reopened.read(select));
          expect(observed.revision).toBe(writer.revision);
        }
        expect(Exit.isFailure(yield* Effect.exit(writer.checkout(1)))).toBe(
          true
        );
      }),
    runs
  );
  it.effect.prop(
    "removes excised values from reads, WAL, checkpoints, receipts and lagging replicas while retaining the audit",
    { id: value },
    ({ id }) =>
      Effect.gen(function* () {
        for (const store of stores()) {
          const j = yield* open(store);
          const token = `secret-${id}`;
          const add = ["fact", ["items", token]];
          yield* j.commit(declare);
          yield* j.commit(add, { idempotencyKey: "first" });
          yield* j.compact({ retainHistory: true });
          const replica = yield* openReadReplica(store, safeStdlib);
          const record = yield* j.excise(
            (d) => d.relation === "items",
            "test deletion"
          );
          expect(JSON.stringify(yield* store.readRange(0))).not.toContain(
            token
          );
          yield* j.commit(fact(id));
          const renewed = yield* open(store);
          expect(yield* renewed.read(["db/excisions"])).toEqual([record]);
          expect(
            Exit.isFailure(
              yield* Effect.exit(
                renewed.commit(add, { idempotencyKey: "first" })
              )
            )
          ).toBe(true);
          const read = yield* replica.readWithConsistency(select, {
            consistency: "strong",
          });
          expect(read.value).toEqual([id]);
          expect(yield* replica.getReceipt("first")).toBeUndefined();
          yield* renewed.compact();
          expect(yield* (yield* open(store)).read(["db/excisions"])).toEqual([
            record,
          ]);
          if (store instanceof ObjectStoreJournalStore) {
            for (const key of yield* store.objectStore.list("")) {
              expect(
                new TextDecoder().decode(yield* store.objectStore.get(key))
              ).not.toContain(token);
            }
          }
        }
      }),
    runs
  );
  it.effect.prop(
    "refuses unsupported or pinned physical erasure before changing live state",
    { id: value },
    ({ id }) =>
      Effect.gen(function* () {
        const pinned = new ObjectStoreJournalStore(
          new MemoryObjectStore(),
          "pinned"
        );
        for (const store of [adapter(new MemoryJournalStore()), pinned]) {
          const j = yield* open(store);
          yield* j.commit(["begin", declare, fact(id)]);
          if (store === pinned) {
            yield* pinned.pinSnapshot("reader");
          }
          expect(Exit.isFailure(yield* Effect.exit(j.excise(() => true)))).toBe(
            true
          );
          expect(j.revision).toBe(1);
          expect(yield* j.read(select)).toEqual([id]);
          expect(yield* (yield* open(store)).read(select)).toEqual([id]);
        }
      }),
    runs
  );
});
function adapter(inner: MemoryJournalStore): JournalStore {
  return {
    append: (entry) => inner.append(entry),
    latestCheckpoint: (cap) => inner.latestCheckpoint(cap),
    readRange: (start, end) => inner.readRange(start, end),
    saveCheckpoint: (cp) => inner.saveCheckpoint(cp),
  };
}

it.effect.prop(
  "repeated changes, collection and excision always converge to reopened reads",
  {
    id: value,
    steps: Arbitrary.array(
      Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4 }))
      ),
      { minLength: 3, maxLength: 12 }
    ),
  },
  ({ id, steps }) =>
    Effect.gen(function* () {
      const store = new ObjectStoreJournalStore(
        new MemoryObjectStore(),
        "schedule"
      );
      const writer = yield* open(store);
      yield* writer.commit(declare);
      const replica = yield* openReadReplica(store, safeStdlib);
      const expected = new Set<number>();
      for (const [offset, action] of [...steps, 4].entries()) {
        if (action === 1 || action === 2) {
          yield* writer.compact();
        }
        if (action === 2) {
          yield* store.gc();
        }
        if (action === 3) {
          yield* writer.excise((d) => d.relation === "items");
          expected.clear();
        }
        const n = id + offset;
        yield* writer.commit(fact(n), { idempotencyKey: `entry-${n}` });
        expected.add(n);
        if (action === 4) {
          const read = yield* replica.readWithConsistency(select, {
            consistency: "strong",
          });
          const fresh = yield* open(store);
          expect(new Set(read.value as number[])).toEqual(expected);
          expect(read.value).toEqual(yield* fresh.read(select));
          expect(read.revision).toBe(fresh.revision);
          expect(yield* replica.getReceipt(`entry-${n}`)).toEqual(
            yield* fresh.getReceipt(`entry-${n}`)
          );
          expect(yield* replica.read(["db/excisions"])).toEqual(
            yield* fresh.read(["db/excisions"])
          );
        }
      }
    }),
  { arbitrary: { runs: 30 } }
);

it.effect.prop(
  "scrubs transaction metadata linked to excised rows without losing unaffected history",
  { id: value },
  ({ id }) =>
    Effect.gen(function* () {
      for (const store of stores()) {
        const writer = yield* open(store);
        const secret = `secret-${id}`;
        yield* writer.commit(declare);
        yield* writer.commit(fact(id), { meta: { detail: secret } });
        yield* writer.commit(fact(id + 1), { meta: { detail: "retained" } });
        yield* writer.compact({ retainHistory: true });
        yield* writer.excise((row) => row.tuple[0] === id);
        const cp = yield* store.latestCheckpoint();
        expect(JSON.stringify(cp)).not.toContain(secret);
        const tx = JSON.stringify((yield* open(store)).database.txLog);
        expect(tx).not.toContain(secret);
        expect(tx).toContain("retained");
      }
    }),
  runs
);

it.effect.prop(
  "does not expose a WAL batch before its manifest commits",
  { id: value },
  ({ id }) =>
    Effect.gen(function* () {
      const inner = new MemoryObjectStore();
      const store = new ObjectStoreJournalStore(inner, "batch");
      const writer = yield* open(store);
      yield* writer.commit(declare);
      const original = inner.putIfNotExists.bind(inner);
      let failed = false;
      inner.putIfNotExists = (path, data) => {
        if (path.startsWith("batch/manifest/") && !failed) {
          failed = true;
          return fault();
        }
        return original(path, data);
      };
      const batch = [
        { program: fact(id), options: { idempotencyKey: "key" } },
        { program: fact(id + 1) },
      ];
      expect(
        Exit.isFailure(yield* Effect.exit(writer.commitBatch(batch)))
      ).toBe(true);
      const before = yield* open(store);
      expect(before.revision).toBe(1);
      expect(yield* before.read(select)).toEqual([]);
      expect(yield* before.getReceipt("key")).toBeUndefined();
      yield* writer.commitBatch(batch);
      const after = yield* open(store);
      expect(yield* after.read(select)).toEqual([id, id + 1]);
      expect((yield* after.getReceipt("key"))?.revision).toBe(2);
    }),
  runs
);

it.effect.prop(
  "a stale writer cannot reintroduce pre-erasure checkpoints or WAL",
  { id: value },
  ({ id }) =>
    Effect.gen(function* () {
      for (const store of stores()) {
        const writer = yield* open(store);
        yield* writer.commit(["begin", declare, fact(id)]);
        const stale = yield* open(store);
        yield* writer.excise(() => true);
        expect(Exit.isFailure(yield* Effect.exit(stale.compact()))).toBe(true);
        expect(
          Exit.isFailure(yield* Effect.exit(stale.commit(fact(id + 1))))
        ).toBe(true);
        expect(yield* store.latestCheckpoint(1)).toBeUndefined();
        expect(yield* store.readRange(0)).toEqual([]);
        expect(yield* (yield* open(store)).read(select)).toEqual([]);
      }
    }),
  runs
);

it.effect.prop(
  "a fresh writer can abandon a prior epoch's uncommitted batch without exposing its payload",
  { id: value },
  ({ id }) =>
    Effect.gen(function* () {
      const inner = new MemoryObjectStore();
      const store = new ObjectStoreJournalStore(inner, "recovery");
      const writer = yield* open(store);
      yield* writer.commit(declare);
      const original = inner.putIfNotExists.bind(inner);
      let failed = false;
      inner.putIfNotExists = (path, data) => {
        if (path.startsWith("recovery/manifest/") && !failed) {
          failed = true;
          return fault();
        }
        return original(path, data);
      };
      expect(
        Exit.isFailure(
          yield* Effect.exit(
            writer.commit(fact(id), { idempotencyKey: "uncertain" })
          )
        )
      ).toBe(true);
      const recovered = yield* open(
        new ObjectStoreJournalStore(inner, "recovery")
      );
      expect(yield* recovered.read(select)).toEqual([]);
      yield* recovered.commit(fact(id + 1));
      const after = yield* open(store);
      expect(yield* after.read(select)).toEqual([id + 1]);
      expect(yield* after.getReceipt("uncertain")).toBeUndefined();
    }),
  runs
);

it.effect.prop(
  "a v2 writer extends revision-only legacy WAL across writer takeovers and compaction",
  { id: value },
  ({ id }) =>
    Effect.gen(function* () {
      const inner = new MemoryObjectStore();
      const write = (path: string, payload: unknown) =>
        inner.put(
          `old/${path}`,
          new TextEncoder().encode(JSON.stringify(payload))
        );
      const first = "00000000000000000001.json";
      yield* write(`wal/${first}`, {
        entry: {
          baseRevision: 0,
          revision: 1,
          program: declare,
          timestampMs: 1,
        },
        writerEpoch: 1,
      });
      yield* write(`manifest/${first}`, {
        checkpoints: [],
        lastCompactedRevision: 0,
        latestRevision: 1,
        manifestId: 1,
        pins: [],
        writerEpoch: 1,
      });
      for (let i = 0; i < 3; i++) {
        const store = new ObjectStoreJournalStore(inner, "old");
        const writer = yield* open(store);
        expect(writer.revision).toBe(i + 1);
        yield* writer.commit(fact(id + i));
        expect(
          (yield* store.readRange(0)).map((entry) => entry.revision)
        ).toEqual(Array.from({ length: i + 2 }, (_, j) => j + 1));
        expect((yield* writer.checkout(1)).relations.has("items")).toBe(true);
        yield* writer.compact();
      }
      const renewed = yield* open(new ObjectStoreJournalStore(inner, "old"));
      expect(yield* renewed.read(select)).toEqual([id, id + 1, id + 2]);
    }),
  runs
);

it.effect.prop(
  "snapshot installation preserves permanent audit, monotonic transaction numbers and previously verified blocks",
  { id: value },
  ({ id }) =>
    Effect.gen(function* () {
      for (const store of stores()) {
        const j = yield* open(store);
        yield* j.commit(declare);
        yield* j.commit(fact(id));
        yield* j.commit(fact(id + 1));
        const record = yield* j.excise((row) => row.tuple[0] === id);
        const tx = j.database.nextTxId;
        const root = yield* j.merkleRoot();
        const blocks = yield* j.getProllyBlocks([root.hash]);
        yield* j.installProllySnapshot(root, blocks, j.revision + 1);
        for (const db of [j, yield* open(store)]) {
          expect(yield* db.read(["db/excisions"])).toEqual([record]);
          expect(db.database.nextTxId).toBeGreaterThanOrEqual(tx);
          expect(yield* db.read(select)).toEqual([id + 1]);
        }
        const node = blocks[root.hash];
        if (node === undefined) {
          throw new Error("expected a block");
        }
        const damaged = { ...node, entries: [] };
        const failed = yield* Effect.exit(
          j.installProllySnapshot(
            root,
            { [root.hash]: damaged },
            j.revision + 1
          )
        );
        expect(Exit.isFailure(failed)).toBe(true);
        expect((yield* j.getProllyBlocks([root.hash]))[root.hash]).toEqual(
          node
        );
      }
    }),
  runs
);

it.effect.prop(
  "snapshot and excision publication wait for successful checkpoint acknowledgement",
  { id: value },
  ({ id }) =>
    Effect.promise(async () => {
      const execute = Effect.runPromise;
      const source = await execute(open(new MemoryJournalStore()));
      await execute(source.commit(["begin", declare, fact(id + 1)]));
      const root = await execute(source.merkleRoot());
      const blocks = await execute(source.getProllyBlocks([root.hash]));
      for (const install of [true, false]) {
        const inner = new MemoryJournalStore();
        const started = Promise.withResolvers<void>();
        const finish = Promise.withResolvers<void>();
        const delayed = () =>
          Effect.gen(function* () {
            started.resolve();
            yield* Effect.promise(() => finish.promise);
            return yield* fault();
          });
        const j = await execute(
          open({
            ...adapter(inner),
            saveCheckpoint: delayed,
            replaceHistory: delayed,
          })
        );
        await execute(
          j.commit(["begin", declare, fact(id)], { idempotencyKey: "active" })
        );
        const job = execute(
          Effect.exit(
            install
              ? j.installProllySnapshot(root, blocks, 2)
              : Effect.asVoid(j.excise(() => true))
          )
        );
        await started.promise;
        const before = [
          j.revision,
          await execute(j.read(select)),
          (await execute(j.getReceipt("active")))?.revision,
        ];
        finish.resolve();
        expect(Exit.isFailure(await job)).toBe(true);
        expect(before).toEqual([1, [id], 1]);
        expect([
          j.revision,
          await execute(j.read(select)),
          (await execute(j.getReceipt("active")))?.revision,
        ]).toEqual(before);
      }
    }),
  runs
);
