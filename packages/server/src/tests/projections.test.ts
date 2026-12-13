import { describe, expect, it } from "@effect/vitest";
import {
  MemoryObjectStore,
  openJournal,
  openObjectStoreJournal,
  readJsonObject,
} from "@lionlang/core/logic";
import { safeStdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import { createProjectionManager } from "../projections.ts";
import {
  canAdvanceChunkKey,
  clampProjectionMaxAttempts,
  clampProjectionMaxEntities,
  clampProjectionQueueCap,
  computeProjectionBackoffMs,
  computeProjectionLag,
  effectiveSnapshotWatermark,
  isDeliveryGenerationCurrent,
  isWalEntryInWatermarkWindow,
  type ProjectionStatus,
  resolveExhaustedFailureStatus,
  shouldInspectWalChunk,
} from "../projections-kernel.ts";
import {
  type MaterializedEntityDocument,
  materializedEntityPath,
  type ProjectionDelivery,
} from "../projections-selectors.ts";
import { readWalWindowUpToWatermark } from "../projections-wal.ts";
import { startLionServer } from "../server.ts";

const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -2000, maximum: 20_000 }))
);
const smallPosArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 5000 }))
);
const attemptArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 25 }))
);
const statusArb = Arbitrary.schema(
  Schema.Literals(["running", "stopped", "error"])
);
const boolArb = Arbitrary.schema(Schema.Boolean);

const makeDeferred = <T = void>() => {
  let resolveFn!: (value: T | PromiseLike<T>) => void;
  let rejectFn!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolveFn = res;
    rejectFn = rej;
  });
  return { promise, reject: rejectFn, resolve: resolveFn };
};

describe("durable watermark projections verified kernel properties", () => {
  it.prop(
    "clamps batch/retry/queue caps into verified bounds and is idempotent",
    { n: intArb },
    ({ n }) => {
      const maxE = clampProjectionMaxEntities(n);
      expect(maxE).toBeGreaterThanOrEqual(1);
      expect(maxE).toBeLessThanOrEqual(1000);
      expect(clampProjectionMaxEntities(maxE)).toBe(maxE);

      const maxA = clampProjectionMaxAttempts(n);
      expect(maxA).toBeGreaterThanOrEqual(1);
      expect(maxA).toBeLessThanOrEqual(20);
      expect(clampProjectionMaxAttempts(maxA)).toBe(maxA);

      const qCap = clampProjectionQueueCap(n);
      expect(qCap).toBeGreaterThanOrEqual(1);
      expect(qCap).toBeLessThanOrEqual(10_000);
      expect(clampProjectionQueueCap(qCap)).toBe(qCap);
    }
  );

  it.prop(
    "computeProjectionBackoffMs stays within [init, max] and is monotone in attempt",
    { a1: attemptArb, a2: attemptArb, init: smallPosArb, extra: smallPosArb },
    ({ a1, a2, init, extra }) => {
      const max = init + extra;
      const lo = Math.min(a1, a2);
      const hi = Math.max(a1, a2);
      const b1 = computeProjectionBackoffMs(lo, init, max);
      const b2 = computeProjectionBackoffMs(hi, init, max);
      expect(b1).toBeGreaterThanOrEqual(init);
      expect(b1).toBeLessThanOrEqual(max);
      expect(b2).toBeGreaterThanOrEqual(b1);
      expect(b2).toBeLessThanOrEqual(max);
    }
  );

  it.prop(
    "chunk cursor, watermark window, snapshot freshness, lag, and dual delivery guards hold",
    {
      chunkMax: smallPosArb,
      curGen: smallPosArb,
      delivGen: smallPosArb,
      dlq: boolArb,
      lastSeq: smallPosArb,
      rev: smallPosArb,
      status: statusArb,
      wm: smallPosArb,
    },
    ({ chunkMax, curGen, delivGen, dlq, lastSeq, rev, status, wm }) => {
      const inWin = isWalEntryInWatermarkWindow(rev, lastSeq, wm);
      expect(inWin).toBe(rev > lastSeq && rev <= wm);

      expect(shouldInspectWalChunk(chunkMax, lastSeq, false)).toBe(false);
      expect(shouldInspectWalChunk(chunkMax, lastSeq, true)).toBe(
        chunkMax > lastSeq
      );
      expect(canAdvanceChunkKey(chunkMax, wm)).toBe(chunkMax <= wm);

      expect(isDeliveryGenerationCurrent(delivGen, curGen)).toBe(
        delivGen === curGen
      );
      const nextSt = resolveExhaustedFailureStatus(
        status as ProjectionStatus,
        delivGen,
        curGen,
        dlq
      );
      if (status === "stopped") {
        expect(nextSt).toBe("stopped");
      }
      if (delivGen !== curGen) {
        expect(nextSt).toBe(status);
      }
      if (dlq) {
        expect(nextSt).toBe(status);
      }

      const eff = effectiveSnapshotWatermark(rev, wm);
      expect(eff).toBeGreaterThanOrEqual(rev);
      expect(eff).toBeGreaterThanOrEqual(wm);

      const lag = computeProjectionLag(wm, lastSeq);
      expect(lag).toBeGreaterThanOrEqual(0);
      if (lastSeq >= wm) {
        expect(lag).toBe(0);
      }
    }
  );
});

describe("ProjectionManager durable watermark projections", () => {
  it("gates on published checkpoint watermark off the commit hot path and resumes multi-entry WAL chunks without skipping", async () => {
    const store = new MemoryObjectStore();
    const osj = await Effect.runPromise(openObjectStoreJournal(store, "g1/"));
    const journal = await Effect.runPromise(
      openJournal(osj, { ...safeStdlib })
    );

    const delivered: ProjectionDelivery[] = [];
    const manager = await createProjectionManager({
      objectStore: store,
      projections: [
        {
          graph: "g1",
          name: "checkpoint-stream",
          select: { relations: ["item"] },
          sink: {
            handler: (batch) => {
              delivered.push(batch);
            },
            kind: "callback",
          },
          watermarkMode: "checkpoint",
        },
      ],
      source: {
        get database() {
          return journal.database;
        },
        environment: { ...safeStdlib },
        journalStore: osj,
        objectStoreJournal: osj,
        get revision() {
          return journal.revision;
        },
      },
    });

    // Group-commit 4 transactions into ONE WAL chunk (00000000000000000004.v2-1.json).
    await Effect.runPromise(
      journal.commitBatch([
        {
          program: [
            "begin",
            ["relation", "item", ["id", "val"], { key: ["id"] }],
            ["fact", ["item", "e1", 1]],
          ],
        },
        { program: ["fact", ["item", "e2", 2]] },
        { program: ["fact", ["item", "e3", 3]] },
        { program: ["fact", ["item", "e4", 4]] },
      ])
    );

    // No checkpoint published yet -> watermark is 0 -> zero deliveries.
    await manager.tick("checkpoint-stream");
    expect(delivered).toHaveLength(0);

    // Publish an intermediate checkpoint at revision 2 (mid-chunk inside 00000000000000000004.v2-1.json).
    await Effect.runPromise(
      osj.saveCheckpoint({
        revision: 2,
        snapshot: [
          "begin",
          ["relation", "item", ["id", "val"], { key: ["id"] }],
          ["fact", ["item", "e1", 1]],
          ["fact", ["item", "e2", 2]],
        ],
        timestampMs: Date.now(),
      })
    );
    await manager.tick("checkpoint-stream");
    expect(delivered).toHaveLength(1);
    expect(delivered[0]?.entities).toEqual(["e1", "e2"]);
    const midStatus = await manager.getProjectionStatus("checkpoint-stream");
    expect(midStatus.walCursor.lastSeq).toBe(2);
    // Chunk max rev is 4 > watermark 2, so lastChunkKey MUST NOT advance past chunk 4!
    expect(midStatus.walCursor.lastChunkKey).toBe("");

    // Now compact at revision 4 -> remaining entries e3, e4 in the SAME chunk are delivered.
    await Effect.runPromise(journal.compact());
    await manager.tick("checkpoint-stream");
    expect(delivered).toHaveLength(2);
    expect(delivered[1]?.entities).toEqual(["e3", "e4"]);
    const finalStatus = await manager.getProjectionStatus("checkpoint-stream");
    expect(finalStatus.walCursor.lastSeq).toBe(4);
    expect(finalStatus.walCursor.lastChunkKey).toContain(
      "00000000000000000004.v2-1.json"
    );
    expect(finalStatus.lag).toBe(0);
  });

  it("evaluates entityKind, fields, where Datalog selectors, retractions, and AND composition", async () => {
    const store = new MemoryObjectStore();
    const osj = await Effect.runPromise(openObjectStoreJournal(store, "sel/"));
    const journal = await Effect.runPromise(
      openJournal(osj, { ...safeStdlib })
    );

    const kindDeliveries: string[][] = [];
    const comboDeliveries: string[][] = [];
    const whereDeliveries: string[][] = [];

    const source = {
      get database() {
        return journal.database;
      },
      environment: { ...safeStdlib },
      journalStore: osj,
      objectStoreJournal: osj,
      get revision() {
        return journal.revision;
      },
    };

    const manager = await createProjectionManager({
      objectStore: store,
      projections: [
        {
          name: "by-kind",
          select: { entityKind: "crew" },
          sink: {
            handler: (b) => {
              kindDeliveries.push([...b.entities]);
            },
            kind: "callback",
          },
        },
        {
          name: "kind-and-field",
          select: { entityKind: "crew", fields: ["bounty"] },
          sink: {
            handler: (b) => {
              comboDeliveries.push([...b.entities]);
            },
            kind: "callback",
          },
        },
        {
          name: "by-where",
          select: {
            where: ["query", ["status", "?e", "active"]],
            whereRelations: ["status"],
          },
          sink: {
            handler: (b) => {
              whereDeliveries.push([...b.entities]);
            },
            kind: "callback",
          },
        },
      ],
      source,
    });

    await Effect.runPromise(
      journal.commit([
        "begin",
        ["relation", "entity_type", ["e", "kind"], { key: ["e"] }],
        ["relation", "attr", ["e", "field", "val"], { key: ["e", "field"] }],
        ["relation", "status", ["e", "st"], { key: ["e"] }],
        ["fact", ["entity_type", "luffy", "crew"]],
        ["fact", ["entity_type", "marine1", "navy"]],
        ["fact", ["attr", "luffy", "bounty", 300]],
        ["fact", ["attr", "marine1", "bounty", 0]],
        ["fact", ["status", "luffy", "active"]],
      ])
    );
    await manager.tick();
    expect(kindDeliveries).toEqual([["luffy"]]);
    expect(comboDeliveries).toEqual([["luffy"]]);
    expect(whereDeliveries).toEqual([["luffy"]]);

    // Update non-bounty field on luffy: by-kind and by-where fire (luffy is active crew), kind-and-field does NOT fire.
    await Effect.runPromise(
      journal.commit(["fact", ["attr", "luffy", "role", "captain"]])
    );
    await manager.tick();
    expect(kindDeliveries).toEqual([["luffy"], ["luffy"]]);
    expect(comboDeliveries).toEqual([["luffy"]]);
    expect(whereDeliveries).toEqual([["luffy"], ["luffy"]]);

    // Retract status and entity_type: entities LEAVING the selector are still notified!
    await Effect.runPromise(
      journal.commit([
        "begin",
        ["retract", ["status", "luffy", "active"]],
        ["retract", ["entity_type", "luffy", "crew"]],
      ])
    );
    await manager.tick();
    expect(kindDeliveries).toEqual([["luffy"], ["luffy"], ["luffy"]]);
    expect(whereDeliveries).toEqual([["luffy"], ["luffy"], ["luffy"]]);
  });

  it("writes materialized ObjectStore JSON snapshots, empty-facts tombstones, and prevents stale retry overwrites", async () => {
    const store = new MemoryObjectStore();
    const exportStore = new MemoryObjectStore();
    const osj = await Effect.runPromise(openObjectStoreJournal(store, "mat/"));
    const journal = await Effect.runPromise(
      openJournal(osj, { ...safeStdlib })
    );

    let clock = 1000;
    let failNext = true;
    const guardedExportStore: typeof exportStore = Object.assign(
      Object.create(Object.getPrototypeOf(exportStore)),
      exportStore,
      {
        delete: (p: string) => exportStore.delete(p),
        get: (p: string) => exportStore.get(p),
        list: (p: string) => exportStore.list(p),
        put: (p: string, data: Uint8Array) =>
          failNext
            ? Effect.suspend(() => {
                failNext = false;
                return Effect.die(new Error("transient object-store outage"));
              })
            : exportStore.put(p, data),
        putIfNotExists: (p: string, data: Uint8Array) =>
          exportStore.putIfNotExists(p, data),
      }
    );

    const manager = await createProjectionManager({
      now: () => clock,
      objectStore: store,
      projections: [
        {
          graph: "onepiece",
          name: "entities-json",
          retry: { initialBackoffMs: 100, maxAttempts: 3, maxBackoffMs: 500 },
          sink: {
            graph: "onepiece",
            kind: "object-store",
            objectStore: guardedExportStore,
            prefix: "entities/",
          },
        },
      ],
      source: {
        get database() {
          return journal.database;
        },
        environment: { ...safeStdlib },
        journalStore: osj,
        objectStoreJournal: osj,
        get revision() {
          return journal.revision;
        },
      },
    });

    // Rev 1: initial fact -> first sink write fails transiently.
    await Effect.runPromise(
      journal.commit([
        "begin",
        ["relation", "character", ["id", "title"], { key: ["id"] }],
        ["fact", ["character", "luffy", "rookie"]],
      ])
    );
    await manager.tick("entities-json");

    // Rev 2: update entity BEFORE rev-1 retry fires -> delayed rev-1 retry must read rev 2!
    await Effect.runPromise(
      journal.commit(["fact", ["character", "luffy", "emperor"]])
    );
    clock += 150;
    await manager.tick("entities-json");

    const entityPath = materializedEntityPath("entities/", "onepiece", "luffy");
    const doc = await Effect.runPromise(
      readJsonObject<MaterializedEntityDocument>(
        exportStore,
        entityPath,
        "entity"
      )
    );
    expect(doc).toBeDefined();
    expect(doc?.id).toBe("luffy");
    expect(doc?.graph).toBe("onepiece");
    expect(doc?.watermark).toBe(2);
    expect(doc?.tombstone).toBe(false);
    expect(doc?.facts).toEqual([
      { relation: "character", tuple: ["luffy", "emperor"] },
    ]);

    // Rev 3: retract all facts of luffy -> object MUST remain as empty-facts tombstone!
    await Effect.runPromise(
      journal.commit(["retract", ["character", "luffy", "emperor"]])
    );
    clock += 100;
    await manager.tick("entities-json");

    const tombstone = await Effect.runPromise(
      readJsonObject<MaterializedEntityDocument>(
        exportStore,
        entityPath,
        "tombstone"
      )
    );
    expect(tombstone).toBeDefined();
    expect(tombstone?.id).toBe("luffy");
    expect(tombstone?.facts).toEqual([]);
    expect(tombstone?.tombstone).toBe(true);
    expect(tombstone?.watermark).toBe(3);
  });

  it("enforces exponential backoff, bounded DLQ, replay/discard, error-mode recovery, and restart durability", async () => {
    const store = new MemoryObjectStore();
    const osj = await Effect.runPromise(openObjectStoreJournal(store, "dlq/"));
    const journal = await Effect.runPromise(
      openJournal(osj, { ...safeStdlib })
    );

    let clock = 1000;
    let shouldFail = true;
    const received: ProjectionDelivery[] = [];
    const source = {
      get database() {
        return journal.database;
      },
      environment: { ...safeStdlib },
      journalStore: osj,
      objectStoreJournal: osj,
      get revision() {
        return journal.revision;
      },
    };

    const manager = await createProjectionManager({
      now: () => clock,
      objectStore: store,
      projections: [
        {
          name: "with-dlq",
          retry: {
            deadLetter: true,
            initialBackoffMs: 100,
            maxAttempts: 3,
            maxBackoffMs: 300,
            maxDeadLetters: 2,
          },
          sink: {
            handler: (b) => {
              if (shouldFail) {
                throw new Error("sink down");
              }
              received.push(b);
            },
            kind: "callback",
          },
        },
        {
          name: "no-dlq",
          retry: {
            deadLetter: false,
            initialBackoffMs: 50,
            maxAttempts: 2,
            maxBackoffMs: 100,
          },
          sink: {
            handler: (b) => {
              if (shouldFail) {
                throw new Error("strict sink down");
              }
              received.push(b);
            },
            kind: "callback",
          },
        },
      ],
      source,
    });

    await Effect.runPromise(
      journal.commit([
        "begin",
        ["relation", "node", ["id"], { key: ["id"] }],
        ["fact", ["node", "n1"]],
      ])
    );

    // Attempt 1 fails at t=1000 -> next due at 1100 (with-dlq) and 1050 (no-dlq).
    await manager.tick();
    expect((await manager.getProjectionStatus("with-dlq")).pendingCount).toBe(
      1
    );
    expect(manager.listDeadLetters("with-dlq")).toHaveLength(0);

    // Too early at t=1040 -> no retries run.
    clock = 1040;
    const early = await manager.tick("with-dlq");
    expect(early[0]?.failedBatches).toBe(0);

    // Attempt 2 at t=1100 -> fails; no-dlq exhausts 2/2 and enters "error".
    clock = 1100;
    await manager.tick();
    expect((await manager.getProjectionStatus("no-dlq")).status).toBe("error");
    expect((await manager.getProjectionStatus("with-dlq")).status).toBe(
      "running"
    );

    // Attempt 3 for with-dlq after 200ms backoff (t=1300) -> moves to DLQ, stays running!
    clock = 1300;
    await manager.tick("with-dlq");
    expect(manager.listDeadLetters("with-dlq")).toHaveLength(1);
    expect((await manager.getProjectionStatus("with-dlq")).status).toBe(
      "running"
    );

    // Restart durability: re-open fresh ProjectionManager from the same ObjectStore!
    shouldFail = false;
    const reopened = await createProjectionManager({
      now: () => clock,
      objectStore: store,
      projections: [
        {
          name: "with-dlq",
          retry: {
            deadLetter: true,
            initialBackoffMs: 100,
            maxAttempts: 3,
            maxBackoffMs: 300,
          },
          sink: {
            handler: (b) => {
              received.push(b);
            },
            kind: "callback",
          },
        },
        {
          name: "no-dlq",
          retry: {
            deadLetter: false,
            initialBackoffMs: 50,
            maxAttempts: 2,
            maxBackoffMs: 100,
          },
          sink: {
            handler: (b) => {
              received.push(b);
            },
            kind: "callback",
          },
        },
      ],
      source,
    });
    expect(reopened.listDeadLetters("with-dlq")).toHaveLength(1);
    expect((await reopened.getProjectionStatus("no-dlq")).status).toBe("error");

    // Replay DLQ and recover error projection via start().
    const replayed = await reopened.replayDeadLetters("with-dlq");
    expect(replayed.replayed).toBe(1);
    await reopened.start("no-dlq");
    await reopened.tick();
    expect(
      received.some((b) => b.projection === "with-dlq" && b.reason === "replay")
    ).toBe(true);
    expect(received.some((b) => b.projection === "no-dlq")).toBe(true);
    expect(reopened.listDeadLetters("with-dlq")).toHaveLength(0);
    expect((await reopened.getProjectionStatus("no-dlq")).status).toBe(
      "running"
    );
  });

  it("fences in-flight pre-replay zombie deliveries (GUARD_DELIVERY_GENERATION) and preserves stopped status on failure (GUARD_STOP_ON_FAILURE)", async () => {
    const store = new MemoryObjectStore();
    const osj = await Effect.runPromise(openObjectStoreJournal(store, "race/"));
    const journal = await Effect.runPromise(
      openJournal(osj, { ...safeStdlib })
    );

    const zombieGate = makeDeferred<void>();
    const stopGate = makeDeferred<void>();
    let zombieStarted!: () => void;
    const zombieStartedP = new Promise<void>((r) => {
      zombieStarted = r;
    });
    let stopStarted!: () => void;
    const stopStartedP = new Promise<void>((r) => {
      stopStarted = r;
    });

    const source = {
      get database() {
        return journal.database;
      },
      environment: { ...safeStdlib },
      journalStore: osj,
      objectStoreJournal: osj,
      get revision() {
        return journal.revision;
      },
    };

    const manager = await createProjectionManager({
      objectStore: store,
      projections: [
        {
          name: "gen-fenced",
          retry: { deadLetter: true, maxAttempts: 1 },
          sink: {
            handler: async () => {
              zombieStarted();
              await zombieGate.promise;
            },
            kind: "callback",
          },
        },
        {
          name: "stop-guarded",
          retry: { deadLetter: false, maxAttempts: 1 },
          sink: {
            handler: async () => {
              stopStarted();
              await stopGate.promise;
            },
            kind: "callback",
          },
        },
      ],
      source,
    });

    await Effect.runPromise(
      journal.commit([
        "begin",
        ["relation", "evt", ["id"], { key: ["id"] }],
        ["fact", ["evt", "e1"]],
      ])
    );

    // 1. GUARD_DELIVERY_GENERATION: replayFromStart() interleaves during in-flight failing sink await.
    const genTick = manager.tick("gen-fenced");
    await zombieStartedP;
    await manager.replayFromStart("gen-fenced");
    zombieGate.reject(new Error("pre-replay failure"));
    await genTick;
    const genStatus = await manager.getProjectionStatus("gen-fenced");
    expect(genStatus.generation).toBe(2);
    expect(genStatus.deadLetterCount).toBe(0);
    expect(genStatus.stats.deliveredBatches).toBe(0);

    // 2. GUARD_STOP_ON_FAILURE: stop() interleaves during in-flight final-attempt failure.
    const stopTick = manager.tick("stop-guarded");
    await stopStartedP;
    await manager.stop("stop-guarded");
    stopGate.reject(new Error("failure after operator stop"));
    await stopTick;
    const stopStatus = await manager.getProjectionStatus("stop-guarded");
    expect(stopStatus.status).toBe("stopped");
  });

  it("runs paginated online backfill anchored at watermark alongside concurrent live writes", async () => {
    const store = new MemoryObjectStore();
    const osj = await Effect.runPromise(openObjectStoreJournal(store, "bf/"));
    const journal = await Effect.runPromise(
      openJournal(osj, { ...safeStdlib })
    );

    await Effect.runPromise(
      journal.commit([
        "begin",
        ["relation", "doc", ["id"], { key: ["id"] }],
        ["fact", ["doc", "a"]],
        ["fact", ["doc", "b"]],
        ["fact", ["doc", "c"]],
        ["fact", ["doc", "d"]],
        ["fact", ["doc", "e"]],
      ])
    );

    const seen: ProjectionDelivery[] = [];
    const manager = await createProjectionManager({
      objectStore: store,
      projections: [
        {
          autoStart: false,
          batch: { maxEntities: 2 },
          name: "paged-bf",
          select: { relations: ["doc"] },
          sink: {
            handler: (b) => {
              seen.push(b);
            },
            kind: "callback",
          },
        },
      ],
      source: {
        get database() {
          return journal.database;
        },
        environment: { ...safeStdlib },
        journalStore: osj,
        objectStoreJournal: osj,
        get revision() {
          return journal.revision;
        },
      },
    });

    await manager.backfill("paged-bf");
    await manager.start("paged-bf");

    // Page 1 of backfill (a, b)
    await manager.tick("paged-bf");
    // Concurrent live write while backfill is mid-flight!
    await Effect.runPromise(journal.commit(["fact", ["doc", "f"]]));
    // Page 2 (c, d) + live f, then page 3 (e) completes backfill.
    await manager.tick("paged-bf");
    await manager.tick("paged-bf");

    const status = await manager.getProjectionStatus("paged-bf");
    expect(status.backfill.status).toBe("completed");
    expect(status.backfill.processed).toBe(5);
    const backfillEntities = seen
      .filter((b) => b.reason === "backfill")
      .flatMap((b) => b.entities)
      .sort();
    const liveEntities = seen
      .filter((b) => b.reason === "live")
      .flatMap((b) => b.entities)
      .sort();
    expect(backfillEntities).toEqual(["a", "b", "c", "d", "e"]);
    expect(liveEntities).toEqual(["f"]);
  });
});

describe("HTTP /v1/projections routes and bearer auth", () => {
  it("exposes list, status, dead-letters, tick, start/stop, backfill, replay, and discard over HTTP", async () => {
    const token = "proj-secret";
    let failSink = true;
    const delivered: ProjectionDelivery[] = [];
    const server = await startLionServer({
      authToken: token,
      port: 0,
      projections: [
        {
          name: "http-proj",
          retry: { deadLetter: true, initialBackoffMs: 1, maxAttempts: 1 },
          sink: {
            handler: (b) => {
              if (failSink) {
                throw new Error("http sink error");
              }
              delivered.push(b);
            },
            kind: "callback",
          },
        },
      ],
    });

    try {
      const req = (
        path: string,
        opts: { body?: unknown; method?: string; token?: string } = {}
      ) =>
        fetch(`${server.url}${path}`, {
          ...(opts.body === undefined
            ? {}
            : { body: JSON.stringify(opts.body) }),
          headers: {
            ...(opts.token === undefined
              ? {}
              : { authorization: `Bearer ${opts.token}` }),
            "content-type": "application/json",
          },
          method: opts.method ?? "GET",
        });

      const unauth = await req("/v1/projections");
      expect(unauth.status).toBe(401);

      const listRes = await req("/v1/projections", { token });
      expect(listRes.status).toBe(200);
      const listJson = (await listRes.json()) as {
        projections: { name: string }[];
      };
      expect(listJson.projections.map((p) => p.name)).toEqual(["http-proj"]);

      // Commit data and tick -> moves to dead-letters.
      const commitRes = await req("/v1/commit", {
        body: {
          program: [
            "begin",
            ["relation", "k", ["id"], { key: ["id"] }],
            ["fact", ["k", "x1"]],
          ],
        },
        method: "POST",
        token,
      });
      expect(commitRes.status).toBe(200);

      const tickRes = await req("/v1/projections/http-proj/tick", {
        method: "POST",
        token,
      });
      expect(tickRes.status).toBe(200);

      const dlRes = await req("/v1/projections/http-proj/dead-letters", {
        token,
      });
      expect(dlRes.status).toBe(200);
      const dlJson = (await dlRes.json()) as {
        deadLetters: { deliveryId: string }[];
      };
      expect(dlJson.deadLetters).toHaveLength(1);

      // Recover sink, replay dead-letters, tick -> delivered!
      failSink = false;
      const replayRes = await req("/v1/projections/http-proj/replay", {
        body: { mode: "dead-letters" },
        method: "POST",
        token,
      });
      expect(replayRes.status).toBe(200);
      await req("/v1/projections/http-proj/tick", {
        method: "POST",
        token,
      });
      expect(delivered).toHaveLength(1);
      expect(delivered[0]?.entities).toEqual(["x1"]);

      // Stop, start, replay from-start, backfill, and discard routes all respond 200.
      expect(
        (
          await req("/v1/projections/http-proj/stop", {
            method: "POST",
            token,
          })
        ).status
      ).toBe(200);
      expect(
        (
          await req("/v1/projections/http-proj/start", {
            method: "POST",
            token,
          })
        ).status
      ).toBe(200);
      expect(
        (
          await req("/v1/projections/http-proj/replay", {
            body: { mode: "from-start" },
            method: "POST",
            token,
          })
        ).status
      ).toBe(200);
      expect(
        (
          await req("/v1/projections/http-proj/backfill", {
            method: "POST",
            token,
          })
        ).status
      ).toBe(200);
      expect(
        (
          await req("/v1/projections/http-proj/dead-letters/discard", {
            body: {},
            method: "POST",
            token,
          })
        ).status
      ).toBe(200);
    } finally {
      await server.close();
    }
  });
});

it.effect.prop(
  "watermark projections ignore unpublished chunks and reject collected history",
  { id: smallPosArb },
  ({ id }) =>
    Effect.promise(async () => {
      const store = new MemoryObjectStore();
      const osj = await Effect.runPromise(
        openObjectStoreJournal(store, "cursor")
      );
      const journal = await Effect.runPromise(
        openJournal(osj, { ...safeStdlib })
      );
      await Effect.runPromise(journal.commit(["relation", "item", ["id"]]));
      await Effect.runPromise(journal.commit(["fact", ["item", id]]));
      const cursor = { lastChunkKey: "", lastSeq: 1 };
      const committed = (await Effect.runPromise(store.list("cursor/wal/"))).at(
        -1
      );
      const orphan = "cursor/wal/00000000000000000002.v2-99.json";
      const payload = {
        entry: {
          baseRevision: 1,
          revision: 2,
          timestampMs: 1,
          program: ["fact", ["item", id + 1]],
        },
        writerEpoch: 99,
      };
      await Effect.runPromise(
        store.put(orphan, new TextEncoder().encode(JSON.stringify(payload)))
      );
      const window = await readWalWindowUpToWatermark(osj, osj, cursor, 2);
      expect(window.entries.map((item) => item.program)).toEqual([
        ["fact", ["item", id]],
      ]);
      expect(window.nextCursor.lastChunkKey).toBe(committed);
      await Effect.runPromise(journal.compact());
      await Effect.runPromise(osj.gc());
      await expect(
        readWalWindowUpToWatermark(osj, osj, cursor, 2)
      ).rejects.toThrow(/history/);
    }),
  { arbitrary: { runs: 10 } }
);

it.effect.prop(
  "each backfill page is due in the tick that reads it even when storage advances the clock",
  { id: smallPosArb },
  ({ id }) =>
    Effect.promise(async () => {
      const store = new MemoryObjectStore();
      const osj = await Effect.runPromise(
        openObjectStoreJournal(store, "timed")
      );
      const journal = await Effect.runPromise(
        openJournal(osj, { ...safeStdlib })
      );
      await Effect.runPromise(
        journal.commit([
          "begin",
          ["relation", "doc", ["id"], { key: ["id"] }],
          ["fact", ["doc", `id${id}`]],
        ])
      );
      const seen: ProjectionDelivery[] = [];
      let now = id;
      const manager = await createProjectionManager({
        now: () => ++now,
        objectStore: store,
        projections: [
          {
            autoStart: false,
            name: "timed",
            select: { relations: ["doc"] },
            sink: {
              handler: (b) => {
                seen.push(b);
              },
              kind: "callback",
            },
          },
        ],
        source: {
          database: journal.database,
          environment: { ...safeStdlib },
          journalStore: osj,
          objectStoreJournal: osj,
          revision: journal.revision,
        },
      });
      await manager.backfill("timed");
      await manager.start("timed");
      await manager.tick("timed");
      expect(seen.map((batch) => batch.entities)).toEqual([[`id${id}`]]);
    }),
  { arbitrary: { runs: 10 } }
);
