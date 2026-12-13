import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { MemoryJournalStore, openJournal } from "@/logic/journal";
import {
  armFailpoint,
  clearFailpoints,
  MemoryObjectStore,
  ObjectStoreJournalStore,
} from "@/logic/object-store";
import { safeStdlib } from "@/modules";

const value = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 }))
);
const runs = { arbitrary: { runs: 10 } };
const declare = ["relation", "items", ["id"]];
const select = ["find", "?id", ["items", "?id"]];
const fact = (id: number) => ["fact", ["items", id]];
const edit = (payload: unknown, id: number) => {
  if (!Array.isArray(payload)) {
    throw new Error("missing data");
  }
  const row = payload.find(Array.isArray);
  if (!row) {
    throw new Error("missing row");
  }
  row[1] = id + 1;
};
describe("published journal records", { concurrent: false }, () => {
  it.effect.prop(
    "mutating an acknowledgement, range, checkpoint or receipt cannot rewrite live or recovered data",
    { id: value },
    ({ id }) =>
      Effect.gen(function* () {
        for (const store of [
          new MemoryJournalStore(),
          new ObjectStoreJournalStore(new MemoryObjectStore(), "ack"),
        ]) {
          const journal = yield* openJournal(store, safeStdlib);
          yield* journal.commit(declare);
          const meta = { payload: { id } };
          const committed = yield* journal.commit(fact(id), {
            idempotencyKey: "item",
            meta,
          });
          const check = () =>
            Effect.gen(function* () {
              const fresh = yield* openJournal(store, safeStdlib);
              for (const db of [journal, fresh]) {
                expect(yield* db.read(select)).toEqual([id]);
                expect((yield* db.getReceipt("item"))?.value).toEqual([
                  ["items", id],
                ]);
                expect(db.database.txLog.at(-1)?.meta).toEqual({
                  payload: { id },
                });
              }
            });
          edit(committed.entry?.program, id);
          edit(committed.entry?.result, id);
          edit((yield* journal.getReceipt("item"))?.value, id);
          meta.payload.id++;
          yield* check();
          const range = yield* store.readRange(1);
          edit(range[0]?.program, id);
          edit(range[0]?.result, id);
          yield* check();
          const saved = yield* journal.compact({ retainHistory: true });
          for (const cp of [saved, yield* store.latestCheckpoint()]) {
            edit(cp?.idempotency?.item?.result, id);
            if (!Array.isArray(cp?.txHistory)) {
              throw new Error("expected transaction history");
            }
            cp.txHistory.length = 0;
            yield* check();
          }
        }
      }),
    runs
  );
  it.effect.prop(
    "failed repeat compaction leaves published bytes, history and metadata intact, GC collects abandoned checkpoints",
    { id: value },
    ({ id }) =>
      Effect.gen(function* () {
        const backing = new MemoryObjectStore();
        const store = new ObjectStoreJournalStore(backing, "check");
        const journal = yield* openJournal(store, safeStdlib);
        yield* journal.commit(declare);
        yield* journal.commit(fact(id), { meta: { id } });
        const published = yield* journal.compact({ retainHistory: true });
        const manifest = yield* store.readLatestManifest();
        const original = manifest.checkpoints.at(-1)?.path;
        if (original === undefined) {
          throw new Error("missing checkpoint");
        }
        const bytes = yield* backing.get(original);
        armFailpoint("checkpoint.put.after_before_manifest");
        try {
          expect(Exit.isFailure(yield* Effect.exit(journal.compact()))).toBe(
            true
          );
        } finally {
          clearFailpoints();
        }
        expect(yield* store.readLatestManifest()).toEqual(manifest);
        expect(yield* backing.get(original)).toEqual(bytes);
        expect(yield* store.latestCheckpoint()).toEqual(published);
        expect(
          (yield* openJournal(store, safeStdlib)).database.txLog.at(-1)?.meta
        ).toEqual({ id });
        yield* store.gc({ dryRun: true });
        expect(yield* backing.get(original)).toEqual(bytes);
        yield* store.gc();
        expect(yield* backing.list("check/checkpoints/")).toEqual([original]);
        const clone = yield* store.cloneToPrefix("reader");
        yield* journal.compact();
        const replacement = (yield* store.readLatestManifest()).checkpoints.at(
          -1
        )?.path;
        expect(replacement).not.toEqual(original);
        yield* store.gc();
        expect(yield* backing.get(original)).toEqual(bytes);
        expect(
          (yield* openJournal(clone, safeStdlib)).database.txLog.at(-1)?.meta
        ).toEqual({ id });
        expect((yield* store.latestCheckpoint())?.txHistory).toBeUndefined();
        yield* store.unpinSnapshot("clone:reader");
        yield* store.gc();
        expect(yield* backing.list("check/checkpoints/")).toEqual([
          replacement,
        ]);
        expect(
          yield* (yield* openJournal(store, safeStdlib)).read(select)
        ).toEqual([id]);
      }),
    runs
  );
  it.effect.prop(
    "a replacement at the same revision consistently selects the newest publication",
    { id: value },
    ({ id }) =>
      Effect.gen(function* () {
        const store = new MemoryJournalStore();
        const j = yield* openJournal(store, safeStdlib);
        yield* j.commit(["begin", declare, fact(id)]);
        yield* j.compact();
        const newer = yield* j.compact({ retainHistory: true });
        expect(yield* store.latestCheckpoint()).toEqual(newer);
      }),
    runs
  );
});

it.effect.prop(
  "garbage collection cannot remove a checkpoint and let a concurrent upload publish its missing path",
  { id: value, dryRun: Arbitrary.schema(Schema.Boolean) },
  ({ id, dryRun }) =>
    Effect.promise(async () => {
      const backing = new MemoryObjectStore();
      const store = new ObjectStoreJournalStore(backing, "race");
      const journal = await Effect.runPromise(openJournal(store, safeStdlib));
      await Effect.runPromise(
        journal.commit(["begin", declare, fact(id)], { meta: { id } })
      );
      const old = await Effect.runPromise(
        journal.compact({ retainHistory: true })
      );
      const entered = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      const original = backing.putIfNotExists.bind(backing);
      backing.putIfNotExists = (path, data) =>
        Effect.gen(function* () {
          yield* original(path, data);
          if (path.startsWith("race/checkpoints/")) {
            entered.resolve();
            yield* Effect.promise(() => finish.promise);
          }
        });
      const saving = Effect.runPromiseExit(journal.compact());
      await entered.promise;
      try {
        await Effect.runPromise(store.gc({ dryRun }));
      } finally {
        finish.resolve();
      }
      const persisted = await saving;
      expect(Exit.isSuccess(persisted)).toBe(dryRun);
      const latest = await Effect.runPromise(store.latestCheckpoint());
      expect(latest).toEqual(Exit.isSuccess(persisted) ? persisted.value : old);
      const fresh = await Effect.runPromise(openJournal(store, safeStdlib));
      expect(await Effect.runPromise(fresh.read(select))).toEqual([id]);
      expect(fresh.revision).toBe(journal.revision);
    }),
  runs
);

it.effect.prop(
  "retained memory records are detached from append and replacement inputs",
  { id: value },
  ({ id }) =>
    Effect.gen(function* () {
      const store = new MemoryJournalStore();
      const entry = {
        baseRevision: 1,
        revision: 2,
        timestampMs: 0,
        program: fact(id),
      };
      yield* store.appendBatch([
        { baseRevision: 0, revision: 1, timestampMs: 0, program: declare },
        entry,
      ]);
      edit(entry.program, id);
      expect(
        yield* (yield* openJournal(store, safeStdlib)).read(select)
      ).toEqual([id]);
      const retained = {
        revision: 3,
        timestampMs: 0,
        snapshot: ["begin", declare, fact(id + 2)],
      };
      yield* store.replaceHistory(retained);
      retained.snapshot.length = 0;
      expect(
        yield* (yield* openJournal(store, safeStdlib)).read(select)
      ).toEqual([id + 2]);
    }),
  runs
);

it.effect.prop(
  "a pre-v2 clone pin retains its original checkpoint after a same-revision replacement",
  { id: value },
  ({ id }) =>
    Effect.gen(function* () {
      const backing = new MemoryObjectStore();
      const write = (path: string, x: unknown) =>
        backing.put(path, new TextEncoder().encode(JSON.stringify(x)));
      const first = "00000000000000000001.json";
      const second = "00000000000000000002.json";
      const path = `legacy/checkpoints/${first}`;
      const cp = {
        revision: 1,
        snapshot: ["begin", declare, fact(id)],
        timestampMs: 1,
      };
      const head = {
        checkpoints: [{ path, revision: 1, timestampMs: 1 }],
        lastCompactedRevision: 1,
        latestRevision: 1,
        manifestId: 1,
        pins: [],
        writerEpoch: 1,
      };
      yield* write(path, cp);
      yield* write(`legacy/manifest/${first}`, head);
      yield* write(`legacy/manifest/${second}`, {
        ...head,
        manifestId: 2,
        pins: [{ id: "clone:old", manifestId: 1, revision: 1 }],
      });
      yield* write(`old/manifest/${first}`, head);
      const store = new ObjectStoreJournalStore(backing, "legacy");
      const clone = new ObjectStoreJournalStore(backing, "old");
      const writer = yield* openJournal(store, safeStdlib);
      yield* writer.compact();
      yield* store.gc();
      expect(yield* clone.latestCheckpoint()).toEqual(cp);
      expect(
        yield* (yield* openJournal(clone, safeStdlib)).read(select)
      ).toEqual([id]);
    }),
  runs
);
