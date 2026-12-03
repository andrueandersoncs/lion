// Times Lion's scaling subsystems at growing sizes (Prolly snapshots/splices/
// diffs, ObjectStoreJournalStore WAL group commit + checkpoint + GC, CALM
// monotonic delta sync, and paged LsmSpine bounded-memory LRU lookups).
//
//   bun run scaling
//   bun run scaling --sizes 1000,5000,20000
import { run } from "@lionlang/core/evaluation/evaluate";
import {
  analyzeCalm,
  extractMonotonicDelta,
  mergeMonotonicDelta,
} from "@lionlang/core/logic/calm";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { openJournal } from "@lionlang/core/logic/journal";
import {
  MemoryObjectStore,
  ObjectStoreJournalStore,
} from "@lionlang/core/logic/object-store";
import {
  applyProllyMutations,
  diffProllyTrees,
  MemoryBlockStore,
  type ProllyNode,
  snapshotDatabaseToProlly,
  syncProllyTrees,
} from "@lionlang/core/logic/prolly";
import { LsmSpine } from "@lionlang/core/logic/spine";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { assertKnownFlags, readArguments, table } from "./src/report.ts";

const args = readArguments(process.argv.slice(2), ["sizes"]);
assertKnownFlags("scaling", args, []);
const sizes = (args.option("sizes") ?? "1000,5000,20000")
  .split(",")
  .map(Number);

const fmtMs = (ms: number) =>
  ms < 10 ? `${ms.toFixed(2)} ms` : `${ms.toFixed(1)} ms`;

const benchProlly = (n: number) =>
  Effect.gen(function* () {
    const db = new LogicDatabase();
    const facts = Array.from({ length: n }, (_, i) => [
      "item",
      i,
      `v${i % 97}`,
    ]);
    yield* run(
      ["begin", ["relation", "item", ["id", "val"]], ["fact", ...facts]],
      stdlib,
      { database: db }
    );
    const store = new MemoryBlockStore();
    const tSnap = performance.now();
    const snap = yield* snapshotDatabaseToProlly(db, store);
    const snapMs = performance.now() - tSnap;

    const tMut = performance.now();
    const nextRoot = yield* applyProllyMutations(
      snap,
      Array.from({ length: 10 }, (_, j) => ({
        key: `fact\u0000item\u0000[${n + j},"added"]`,
        value: JSON.stringify([n + j, "added"]),
      })),
      store
    );
    const spliceMs = performance.now() - tMut;

    const tDiff = performance.now();
    const diff = yield* diffProllyTrees(snap, nextRoot, store);
    const diffMs = performance.now() - tDiff;

    const peer = new MemoryBlockStore();
    yield* snapshotDatabaseToProlly(db, peer);
    const tSync = performance.now();
    const syncRes = yield* syncProllyTrees(snap, nextRoot, peer, (hashes) =>
      Effect.gen(function* () {
        const blocks: Record<string, ProllyNode> = {};
        for (const h of hashes) {
          const node = yield* store.get(h);
          if (node !== undefined) {
            blocks[h] = node;
          }
        }
        return blocks;
      })
    );
    const syncMs = performance.now() - tSync;

    return {
      added: diff.added.length,
      blocks: syncRes.fetchedBlocks,
      diffMs,
      snapMs,
      spliceMs,
      syncMs,
    };
  });

const benchWalAndGc = (n: number) =>
  Effect.gen(function* () {
    const objStore = new MemoryObjectStore();
    const store = new ObjectStoreJournalStore(objStore, "");
    const journal = yield* openJournal(store, stdlib);
    yield* journal.commit(["relation", "k", ["id"]]);
    const commits = Math.min(30, Math.max(10, Math.floor(n / 100)));
    const t0 = performance.now();
    for (let i = 0; i < commits; i += 1) {
      yield* journal.commit(["fact", ["k", i]]);
    }
    const walMs = performance.now() - t0;
    const tGc = performance.now();
    const gc = yield* store.gc({ sweepBlocks: true });
    const gcMs = performance.now() - tGc;
    return { deleted: gc.deletedCheckpoints + gc.deletedBlocks, gcMs, walMs };
  });

const benchCalmSync = (n: number) =>
  Effect.gen(function* () {
    const setup = [
      "begin",
      [
        "relation",
        "score",
        ["k", "v"],
        { key: "k", merge: { v: "aggregate/max" } },
      ],
    ];
    const dbA = new LogicDatabase();
    const dbB = new LogicDatabase();
    yield* run(setup, stdlib, { database: dbA });
    yield* run(setup, stdlib, { database: dbB });

    const half = Math.floor(n / 2);
    yield* run(
      [
        "fact",
        ...Array.from({ length: half }, (_, i) => ["score", `k${i % 500}`, i]),
      ],
      stdlib,
      { database: dbA }
    );
    yield* run(
      [
        "fact",
        ...Array.from({ length: half }, (_, i) => [
          "score",
          `k${i % 500}`,
          i + 50,
        ]),
      ],
      stdlib,
      { database: dbB }
    );

    const calm = analyzeCalm(dbA);
    const t0 = performance.now();
    const deltaA = yield* extractMonotonicDelta(dbA);
    const deltaB = yield* extractMonotonicDelta(dbB);
    yield* mergeMonotonicDelta(dbA, deltaB, stdlib);
    yield* mergeMonotonicDelta(dbB, deltaA, stdlib);
    const syncMs = performance.now() - t0;
    return { coordinationFree: calm.coordinationFree, syncMs };
  });

const benchSpine = (n: number) =>
  Effect.gen(function* () {
    const spine = new LsmSpine(new MemoryBlockStore(), {
      compactionThreshold: 6,
      maxCachedBlocks: 32,
      memtableLimit: 256,
    });
    const tLoad = performance.now();
    for (let i = 0; i < n; i += 1) {
      yield* spine.add([i, `g${i % 100}`, i * 2]);
    }
    yield* spine.flush();
    const loadMs = performance.now() - tLoad;

    const tLookup = performance.now();
    let found = 0;
    for (let g = 0; g < 20; g++) {
      const rows = yield* spine.lookup([1], [`g${g}`]);
      found += rows.length;
    }
    const lookupMs = performance.now() - tLookup;
    const stats = spine.stats();
    return {
      cacheSize: stats.cache.size,
      found,
      loadMs,
      lookupMs,
      maxBlocks: stats.cache.maxBlocks,
    };
  });

const main = Effect.gen(function* () {
  const rows: string[][] = [
    [
      "N",
      "Prolly snap",
      "Prolly splice(10)",
      "Prolly diff",
      "Prolly sync",
      "WAL+GC",
      "CALM sync",
      "Spine load",
      "Spine 20 lookups (LRU)",
    ],
  ];
  for (const n of sizes) {
    const p = yield* benchProlly(n);
    const w = yield* benchWalAndGc(n);
    const c = yield* benchCalmSync(n);
    const s = yield* benchSpine(n);
    rows.push([
      n.toLocaleString("en-US"),
      fmtMs(p.snapMs),
      fmtMs(p.spliceMs),
      fmtMs(p.diffMs),
      fmtMs(p.syncMs),
      `${fmtMs(w.walMs)} / ${fmtMs(w.gcMs)}`,
      fmtMs(c.syncMs),
      fmtMs(s.loadMs),
      `${fmtMs(s.lookupMs)} (${s.cacheSize}/${s.maxBlocks})`,
    ]);
  }
  console.log(table(rows));
});

await Effect.runPromise(main);
