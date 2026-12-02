#!/usr/bin/env bun
// Probes Lion against DataScript's concrete implementation techniques at commit HEAD:
// 1. Counting BlockStore reads on openJournal/loadDatabaseFromProlly (vs DataScript d/restore = 0 reads)
// 2. Measuring snapshotDatabaseToProlly work after a 1-fact mutation (vs DataScript incremental d/store)
// 3. Checking CommitResult keys for structured TxReport deltas (tx-data) and watchQuery re-execution on unrelated writes
//
//   bun research/probes/datomic/run-datascript.mjs <source id>
//
// Writes research/sources/<source id>.txt.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { run } from "../../../packages/core/src/evaluation/evaluate.ts";
import {
  MemoryJournalStore,
  openJournal,
} from "../../../packages/core/src/logic/journal.ts";
import { MemoryBlockStore } from "../../../packages/core/src/logic/prolly.ts";
import { watchQuery } from "../../../packages/core/src/logic/watch.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";

const [id] = process.argv.slice(2);
if (id === undefined) {
  console.error(
    "Usage: bun research/probes/datomic/run-datascript.mjs <source id>"
  );
  process.exit(1);
}

const version = (path) => JSON.parse(readFileSync(path, "utf8")).version;
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);
const round2 = (n) => Math.round(n * 100) / 100;

class CountingBlockStore {
  inner = new MemoryBlockStore();
  gets = 0;
  puts = 0;
  hasCalls = 0;
  resetCounts() {
    this.gets = 0;
    this.puts = 0;
    this.hasCalls = 0;
  }
  get(hash) {
    this.gets += 1;
    return this.inner.get(hash);
  }
  has(hash) {
    this.hasCalls += 1;
    return this.inner.has(hash);
  }
  put(hash, node) {
    this.puts += 1;
    return this.inner.put(hash, node);
  }
}

class BlockBackedJournalStore extends MemoryJournalStore {
  constructor(blockStore) {
    super();
    this.blockStore = blockStore;
  }
}

const n = 5000;
const blockStore = new CountingBlockStore();
const store = new BlockBackedJournalStore(blockStore);
const jdb = await Effect.runPromise(openJournal(store, stdlib));

const rows = [];
for (let i = 0; i < n; i += 1) {
  rows.push(["item", `k${i}`, i]);
}
await Effect.runPromise(
  jdb.commit([
    "begin",
    ["relation", "item", ["id", "price"], { key: "id" }],
    ["relation", "audit", ["msg"]],
    ["fact", ...rows],
  ])
);

blockStore.resetCounts();
const t0 = performance.now();
const cp1 = await Effect.runPromise(jdb.compact());
const compact1Ms = round2(performance.now() - t0);
const compact1Puts = blockStore.puts;

// Mutate 1 single fact and compact again
const commit1 = await Effect.runPromise(
  jdb.commit(["fact", ["item", "k_new", 99_999]])
);
blockStore.resetCounts();
const t1 = performance.now();
const cp2 = await Effect.runPromise(jdb.compact());
const compact2Ms = round2(performance.now() - t1);
const compact2Puts = blockStore.puts;

// Reopen journal from Prolly checkpoint (before running ANY query!)
blockStore.resetCounts();
const t2 = performance.now();
const reopened = await Effect.runPromise(openJournal(store, stdlib));
const reopenMs = round2(performance.now() - t2);
const reopenGets = blockStore.gets;
const reopenedCount = (
  await Effect.runPromise(
    reopened.read(["find", "?id", ["item", "?id", 99_999]])
  )
).length;

// Check CommitResult keys and watchQuery behavior on unrelated relation write
const commitKeys = Object.keys(commit1).sort();
const hasTxData =
  "txData" in commit1 || "dbBefore" in commit1 || "dbAfter" in commit1;

let watchAskCalls = 0;
let watchNotifies = 0;
const watchHandle = await Effect.runPromise(
  watchQuery(
    jdb.database,
    () => {
      watchAskCalls += 1;
      return run(["find", "?id", ["item", "?id", 99_999]], stdlib, {
        database: jdb.database,
      });
    },
    () => {
      watchNotifies += 1;
    }
  )
);
const initialAskCalls = watchAskCalls;
await Effect.runPromise(jdb.commit(["fact", ["audit", "unrelated write 1"]]));
await Effect.runPromise(jdb.commit(["fact", ["audit", "unrelated write 2"]]));
const afterUnrelatedAskCalls = watchAskCalls;
const afterUnrelatedNotifies = watchNotifies;
watchHandle.stop();

const lines = [
  `Lion DataScript-internals probe run at commit ${commit} (@lionlang/core ${version("packages/core/package.json")}, @lionlang/cli ${version("packages/cli/package.json")}), ${day}.`,
  "",
  `== Prolly checkpoint restore & incremental store (N=${n} facts in item(id, price))`,
  `Initial compact() at N=${n}: time=${compact1Ms} ms, blockStore.put calls=${compact1Puts}, root height=${cp1.prollyRoot?.height}, entries=${cp1.prollyRoot?.count}`,
  `After 1 new fact, second compact(): time=${compact2Ms} ms, blockStore.put calls=${compact2Puts}, root height=${cp2.prollyRoot?.height}, entries=${cp2.prollyRoot?.count}`,
  `Reopen via openJournal() BEFORE any query: time=${reopenMs} ms, blockStore.get calls=${reopenGets} (DataScript d/restore target=0), point lookup matches=${reopenedCount}`,
  "",
  "== CommitResult TxReport delta & watchQuery inspection",
  `CommitResult keys: ${JSON.stringify(commitKeys)} (structured TxReport dbBefore/dbAfter/txData present: ${hasTxData})`,
  `watchQuery on item relation: initial ask() calls=${initialAskCalls}; after 2 commits to unrelated audit relation: total ask() calls=${afterUnrelatedAskCalls}, onChange notifications=${afterUnrelatedNotifies}`,
];

const outPath = join("research", "sources", `${id}.txt`);
writeFileSync(outPath, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
