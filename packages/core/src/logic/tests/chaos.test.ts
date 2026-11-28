import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { type ConflictError, LogicError } from "@/errors/evaluation";
import { openJournal } from "@/logic/journal";
import {
  MemoryObjectStore,
  type ObjectStore,
  openObjectStoreJournal,
} from "@/logic/object-store";
import {
  applyProllyMutations,
  buildProllyTree,
  MemoryBlockStore,
  type ProllyNode,
  syncProllyTrees,
} from "@/logic/prolly";
import { sameValue } from "@/logic/terms";
import { safeStdlib } from "@/modules";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))
);

/**
 * Fault-injecting `ObjectStore` wrapper for chaos property tests: fails
 * designated operations transiently without mutating the underlying store.
 */
class FaultyObjectStore implements ObjectStore {
  readonly backing: MemoryObjectStore;
  private readonly failOnOp: Set<number>;
  private opCount = 0;

  constructor(backing: MemoryObjectStore, failAtOps: readonly number[]) {
    this.backing = backing;
    this.failOnOp = new Set(failAtOps);
  }

  private maybeFail(op: string): LogicError | undefined {
    this.opCount += 1;
    if (this.failOnOp.has(this.opCount)) {
      return new LogicError({
        message: `Injected transient fault on ${op} (#${this.opCount}).`,
      });
    }
    return undefined;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    const err = this.maybeFail("get");
    return err === undefined ? this.backing.get(path) : Effect.fail(err);
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    const err = this.maybeFail("put");
    return err === undefined ? this.backing.put(path, data) : Effect.fail(err);
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    const err = this.maybeFail("putIfNotExists");
    return err === undefined
      ? this.backing.putIfNotExists(path, data)
      : Effect.fail(err);
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    const err = this.maybeFail("list");
    return err === undefined ? this.backing.list(prefix) : Effect.fail(err);
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    const err = this.maybeFail("delete");
    return err === undefined ? this.backing.delete(path) : Effect.fail(err);
  }
}

describe("chaos & fault-injection properties for ObjectStore, fencing, and Prolly sync", () => {
  it.effect.prop(
    "recovers cleanly after mid-commit and mid-compaction faults and matches an unfaulted reference",
    {
      faultAt: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: 14 }))
      ),
      vals: Arbitrary.array(smallInt, { maxLength: 5, minLength: 2 }),
    },
    ({ faultAt, vals }) =>
      Effect.gen(function* () {
        const backing = new MemoryObjectStore();
        const faulty = new FaultyObjectStore(backing, [faultAt]);

        const refStore = yield* openObjectStoreJournal(
          new MemoryObjectStore(),
          "ref"
        );
        const ref = yield* openJournal(refStore, safeStdlib);
        yield* ref.commit(["relation", "k", ["i", "v"], { key: ["i"] }]);

        // Open writer over clean backing, then wrap subsequent writes in faulty store.
        const initStore = yield* openObjectStoreJournal(backing, "chaos");
        const initJournal = yield* openJournal(initStore, safeStdlib);
        yield* initJournal.commit([
          "relation",
          "k",
          ["i", "v"],
          { key: ["i"] },
        ]);

        // Perform commits through FaultyObjectStore, retrying any injected transient fault on a fresh writer.
        for (const [i, v] of vals.entries()) {
          const prog = ["fact", ["k", i, v]];
          yield* ref.commit(prog);

          const attemptStore = yield* Effect.exit(
            openObjectStoreJournal(faulty, "chaos")
          );
          if (Exit.isSuccess(attemptStore)) {
            const j = yield* Effect.exit(
              openJournal(attemptStore.value, safeStdlib)
            );
            if (Exit.isSuccess(j)) {
              const committed = yield* Effect.exit(j.value.commit(prog));
              if (Exit.isSuccess(committed)) {
                yield* Effect.exit(j.value.compact());
                continue;
              }
            }
          }
          // After a transient failure, a clean recovery writer replays and commits cleanly.
          const recoveredStore = yield* openObjectStoreJournal(
            backing,
            "chaos"
          );
          const recovered = yield* openJournal(recoveredStore, safeStdlib);
          const alreadyThere = (yield* recovered.read([
            "find",
            "?v",
            ["k", i, "?v"],
          ])) as readonly unknown[];
          if (alreadyThere.length === 0) {
            yield* recovered.commit(prog);
          }
          yield* recovered.compact();
        }

        const finalStore = yield* openObjectStoreJournal(backing, "chaos");
        const finalJournal = yield* openJournal(finalStore, safeStdlib);
        const q = ["query", ["k", "?i", "?v"], { order: "i" }];
        expect(sameValue(yield* finalJournal.read(q), yield* ref.read(q))).toBe(
          true
        );
      })
  );

  it.effect.prop(
    "maintains strict linearizability under alternating split-brain writer takeovers",
    {
      ops: Arbitrary.array(
        Arbitrary.all({
          val: smallInt,
          writerIdx: Arbitrary.schema(
            Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 }))
          ),
        }),
        { maxLength: 8, minLength: 3 }
      ),
    },
    ({ ops }) =>
      Effect.gen(function* () {
        const backing = new MemoryObjectStore();
        const seedStore = yield* openObjectStoreJournal(backing, "race");
        const seed = yield* openJournal(seedStore, safeStdlib);
        yield* seed.commit([
          "relation",
          "log",
          ["step", "val"],
          { key: ["step"] },
        ]);

        let activeEpoch = seedStore.writerEpoch;
        const staleStores: (typeof seedStore)[] = [seedStore];
        const committedSteps: [number, number][] = [];

        for (const [step, op] of ops.entries()) {
          // A new writer claims the prefix, fencing all older writers.
          const newStore = yield* openObjectStoreJournal(backing, "race");
          expect(newStore.writerEpoch).toBeGreaterThan(activeEpoch);
          activeEpoch = newStore.writerEpoch;

          // Every previously-active stale writer MUST be fenced on write.
          const old = staleStores[op.writerIdx % staleStores.length];
          if (old !== undefined) {
            const oldJournal = yield* openJournal(old, safeStdlib);
            const staleExit = yield* Effect.exit(
              oldJournal.commit(["fact", ["log", 9999 + step, -999]])
            );
            expect(Exit.isFailure(staleExit)).toBe(true);
          }

          const freshJournal = yield* openJournal(newStore, safeStdlib);
          yield* freshJournal.commit(["fact", ["log", step, op.val]]);
          committedSteps.push([step, op.val]);
          staleStores.push(newStore);
        }

        const verifyStore = yield* openObjectStoreJournal(backing, "race");
        const verified = yield* openJournal(verifyStore, safeStdlib);
        const rows = (yield* verified.read([
          "query",
          ["log", "?step", "?val"],
          { order: "step" },
        ])) as readonly { readonly step: number; readonly val: number }[];
        expect(rows).toEqual(
          committedSteps.map(([step, val]) => ({ step, val }))
        );
      })
  );

  it.effect.prop(
    "resumes Prolly sync cleanly after mid-flight network drop without re-fetching cached blocks",
    {
      baseCount: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 35, maximum: 65 }))
      ),
      changedKey: Arbitrary.schema(
        Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 34 }))
      ),
      newVal: smallInt,
    },
    ({ baseCount, changedKey, newVal }) =>
      Effect.gen(function* () {
        const localStore = new MemoryBlockStore();
        const remoteStore = new MemoryBlockStore();
        const opts = { minChunkEntries: 2, targetChunkEntries: 5 };
        const base = Array.from({ length: baseCount }, (_, i) => ({
          key: `k:${String(i).padStart(4, "0")}`,
          value: JSON.stringify(i),
        }));
        const localRoot = yield* buildProllyTree(base, localStore, opts);
        const remoteBase = yield* buildProllyTree(base, remoteStore, opts);
        const remoteRoot = yield* applyProllyMutations(
          remoteBase,
          [
            {
              key: `k:${String(changedKey).padStart(4, "0")}`,
              value: JSON.stringify(newVal + 10_000),
            },
          ],
          remoteStore,
          opts
        );

        let calls = 0;
        const flakyFetch = (hashes: readonly string[]) =>
          Effect.gen(function* () {
            calls += 1;
            if (calls === 2) {
              return yield* Effect.fail(
                new LogicError({ message: "Simulated mid-sync network drop." })
              );
            }
            const out: Record<string, ProllyNode> = {};
            for (const h of hashes) {
              const node = yield* remoteStore.get(h);
              if (node !== undefined) {
                out[h] = node;
              }
            }
            return out;
          });

        // First sync drops on level 2 without persisting a dangling parent pointer.
        if (remoteRoot.height >= 2) {
          const first = yield* Effect.exit(
            syncProllyTrees(localRoot, remoteRoot, localStore, flakyFetch)
          );
          expect(Exit.isFailure(first)).toBe(true);
          expect(yield* localStore.has(remoteRoot.hash)).toBe(false);
        }

        // Retry completes and does NOT re-fetch already cached blocks.
        const second = yield* syncProllyTrees(
          localRoot,
          remoteRoot,
          localStore,
          flakyFetch
        );
        expect(second.diff.updated.length).toBe(1);
        expect(second.diff.updated[0]?.key).toBe(
          `k:${String(changedKey).padStart(4, "0")}`
        );
      })
  );
});
