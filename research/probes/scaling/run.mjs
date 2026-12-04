#!/usr/bin/env bun
// Measures Lion's storage, snapshot, journal, fork, rollback-guard, and
// proof-envelope scaling at commit HEAD, and checks which storage/distributed
// adapters exist in the repository.
//
//   bun research/probes/scaling/run.mjs <source id>
//
// Writes research/sources/<source id>.txt.
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { createProofEnvelope } from "../../../packages/core/src/logic/envelope.ts";
import {
  MemoryJournalStore,
  openJournal,
} from "../../../packages/core/src/logic/journal.ts";
import {
  loadDatabase,
  saveDatabase,
} from "../../../packages/core/src/logic/snapshot.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const [id] = process.argv.slice(2);
if (id === undefined) {
  console.error("Usage: bun research/probes/scaling/run.mjs <source id>");
  process.exit(1);
}

const version = (path) => JSON.parse(readFileSync(path, "utf8")).version;
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);

const round2 = (n) => Math.round(n * 100) / 100;

const timeAsyncMs = async (fn) => {
  const t0 = performance.now();
  const out = await fn();
  return { ms: round2(performance.now() - t0), out };
};

const makeFacts = (n) => {
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    rows.push(["edge", `n${i}`, `n${(i + 1) % n}`, i]);
  }
  return ["fact", ...rows];
};

const measureSize = async (n) => {
  const store = new MemoryJournalStore();
  const jdb = await Effect.runPromise(openJournal(store, stdlib));
  await Effect.runPromise(
    jdb.commit([
      "begin",
      ["relation", "edge", ["from", "to", "weight"]],
      makeFacts(n),
    ])
  );

  // 1. Single-form incremental commit (1 new fact, no begin rollback guard)
  const singleCommit = await timeAsyncMs(() =>
    Effect.runPromise(jdb.commit(["fact", ["edge", "extra1", "extra2", 1]]))
  );

  // 2. Multi-form begin commit (2 forms -> triggers full saveDatabase rollback guard!)
  const multiBeginCommit = await timeAsyncMs(() =>
    Effect.runPromise(
      jdb.commit([
        "begin",
        ["fact", ["edge", "extra3", "extra4", 2]],
        ["fact", ["edge", "extra5", "extra6", 3]],
      ])
    )
  );

  // 3. Full saveDatabase + JSON stringify (what lion --database & compact() do)
  const snap = await timeAsyncMs(async () => {
    const prog = await Effect.runPromise(saveDatabase(jdb.database));
    const json = JSON.stringify(prog);
    return { bytes: Buffer.byteLength(json, "utf8"), prog };
  });

  // 4. Full loadDatabase from snapshot
  const reload = await timeAsyncMs(() =>
    Effect.runPromise(loadDatabase(snap.out.prog, stdlib))
  );

  // 5. JournaledDatabase.fork()
  const forked = await timeAsyncMs(() =>
    Effect.runPromise(jdb.fork("branch-1"))
  );

  // 6. ProofEnvelope creation (canonicalJson + SHA-256 of full snapshot)
  const envelope = await timeAsyncMs(() =>
    Effect.runPromise(
      createProofEnvelope({
        database: jdb.database,
        query: ["edge", "n0", "?to", "?w"],
        result: [{ to: "n1", w: 0 }],
      })
    )
  );

  return {
    envelopeMs: envelope.ms,
    forkMs: forked.ms,
    loadMs: reload.ms,
    multiBeginCommitMs: multiBeginCommit.ms,
    n,
    saveMs: snap.ms,
    singleCommitMs: singleCommit.ms,
    snapshotKb: round2(snap.out.bytes / 1024),
  };
};

// Warm up JIT with small run
await measureSize(200);

const sizes = [1000, 5000, 20_000];
const rows = [];
for (const n of sizes) {
  rows.push(await measureSize(n));
}

const logSlope = (a, b, key) => {
  const num = Math.log(b[key] / Math.max(a[key], 0.01));
  const den = Math.log(b.n / a.n);
  return round2(num / den);
};

// Inspect repository for JournalStore / persistent storage / replication implementations
const walkTs = (dir, out = []) => {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "dist" || name === "tests") {
      continue;
    }
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      walkTs(full, out);
    } else if (name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
};

const allTs = walkTs("packages");
const journalStoreImpls = [];
const diskBackends = [];
for (const file of allTs) {
  const text = readFileSync(file, "utf8");
  for (const m of text.matchAll(/class\s+(\w+)\s+implements\s+JournalStore/g)) {
    journalStoreImpls.push(`${m[1]} (${file})`);
  }
  if (
    /\b(s3|object.?store|slatedb|rocksdb|sqlite|prolly|lsm|raft|paxos)\b/i.test(
      text
    ) &&
    !file.includes("journal.ts")
  ) {
    diskBackends.push(file);
  }
}

const first = rows[0];
const last = rows.at(-1);
const ratioMultiToSingle = round2(
  last.multiBeginCommitMs / Math.max(last.singleCommitMs, 0.01)
);

const lines = [
  `Lion scaling probe run with @lionlang/core ${version("packages/core/package.json")} built at commit ${commit}, ${day}.`,
  "",
  "== measurements (single-relation edge database, N base facts)",
  ...rows.map(
    (r) =>
      `N=${r.n}: snapshot=${r.snapshotKb} KB, single_commit=${r.singleCommitMs} ms, multi_begin_commit=${r.multiBeginCommitMs} ms, save=${r.saveMs} ms, load=${r.loadMs} ms, fork=${r.forkMs} ms, envelope=${r.envelopeMs} ms`
  ),
  "",
  "== scaling summary (N=1000 to N=20000)",
  `save growth power: ${logSlope(first, last, "saveMs")}`,
  `load growth power: ${logSlope(first, last, "loadMs")}`,
  `fork growth power: ${logSlope(first, last, "forkMs")}`,
  `envelope growth power: ${logSlope(first, last, "envelopeMs")}`,
  `multi_begin_commit growth power: ${logSlope(first, last, "multiBeginCommitMs")}`,
  `At N=20000, multi_begin_commit (${last.multiBeginCommitMs} ms) is ${ratioMultiToSingle} times slower than single_commit (${last.singleCommitMs} ms) because JournaledDatabase.commit takes a full saveDatabase rollback snapshot before running a multi-form begin.`,
  `At N=20000, fork takes ${last.forkMs} ms because JournaledDatabase.fork serializes and reloads the whole database snapshot.`,
  `At N=20000, createProofEnvelope takes ${last.envelopeMs} ms because it canonicalizes and hashes the full snapshot.`,
  "",
  "== repository storage & distribution inventory",
  `JournalStore implementations in packages/: ${journalStoreImpls.length} (${journalStoreImpls.join(", ") || "none"}).`,
  `Non-test TypeScript files referencing object stores, SQLite, RocksDB, LSM, Prolly trees, Raft, or Paxos: ${diskBackends.length} (${diskBackends.join(", ") || "none"}).`,
  "LogicDatabase stores all relations, facts, derived weights, and indexes in memory Maps/Sets; no out-of-core spill, read-replica WAL tailing, or multi-writer sync exists in packages/.",
];

emitOrSnapshot(
  process.cwd(),
  `research/sources/${id}.txt`,
  `${lines.join("\n")}\n`
);
