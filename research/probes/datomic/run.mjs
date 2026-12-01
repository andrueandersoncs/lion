#!/usr/bin/env bun
// Probes Lion's indexing, journal time-travel, transaction metadata visibility,
// SWMR read replicas, query profiling, and WAL retention after retract+compact
// against Datomic's architecture at commit HEAD.
//
//   bun research/probes/datomic/run.mjs <source id>
//
// Writes research/sources/<source id>.txt.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { run } from "../../../packages/core/src/evaluation/evaluate.ts";
import { profileRun } from "../../../packages/core/src/evaluation/profile.ts";
import { LogicDatabase } from "../../../packages/core/src/logic/database.ts";
import {
  MemoryJournalStore,
  openJournal,
  openReadReplica,
} from "../../../packages/core/src/logic/journal.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";

const [id] = process.argv.slice(2);
if (id === undefined) {
  console.error("Usage: bun research/probes/datomic/run.mjs <source id>");
  process.exit(1);
}

const version = (path) => JSON.parse(readFileSync(path, "utf8")).version;
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);

const round2 = (n) => Math.round(n * 100) / 100;

const timeMedianMs = async (fn, runs = 5) => {
  // Warm up once
  const warm = await fn();
  const times = [];
  for (let i = 0; i < runs; i += 1) {
    const t0 = performance.now();
    await fn();
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  return { ms: round2(times[Math.floor(times.length / 2)]), out: warm };
};

const measureRangeVsPoint = async (n) => {
  const db = new LogicDatabase();
  const rows = [];
  for (let i = 0; i < n; i += 1) {
    rows.push(["item", `k${i}`, i]);
  }
  await Effect.runPromise(
    run(
      [
        "begin",
        ["relation", "item", ["id", "price"], { key: "id" }],
        ["fact", ...rows],
      ],
      stdlib,
      {
        database: db,
      }
    )
  );

  // Build hash index on price once, then time equality lookup returning 1 row
  const eqQuery = ["find", "?id", ["item", "?id", n - 1]];
  const point = await timeMedianMs(() =>
    Effect.runPromise(run(eqQuery, stdlib, { database: db }))
  );

  // Selective range query returning the exact same 1 row
  const rangeQuery = [
    "find",
    "?id",
    ["and", ["item", "?id", "?p"], ["number/greaterThan", "?p", n - 2]],
  ];
  const range = await timeMedianMs(() =>
    Effect.runPromise(run(rangeQuery, stdlib, { database: db }))
  );

  const ratio = point.ms > 0 ? round2(range.ms / point.ms) : 0;
  return {
    n,
    pointMs: point.ms,
    pointCount: point.out.length,
    rangeMs: range.ms,
    rangeCount: range.out.length,
    ratio,
  };
};

const logSlope = (xs, ys) => {
  const lx = xs.map((x) => Math.log(x));
  const ly = ys.map((y) => Math.log(Math.max(y, 0.001)));
  const mx = lx.reduce((a, b) => a + b, 0) / lx.length;
  const my = ly.reduce((a, b) => a + b, 0) / ly.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < lx.length; i += 1) {
    num += (lx[i] - mx) * (ly[i] - my);
    den += (lx[i] - mx) * (lx[i] - mx);
  }
  return round2(num / den);
};

const lines = [
  `Lion Datomic-architecture probe run at commit ${commit} (@lionlang/core ${version("packages/core/package.json")}, @lionlang/cli ${version("packages/cli/package.json")}), ${day}.`,
  "",
  "== range query vs equality point lookup (1 matching row out of N facts in item(id, price))",
];

const sizes = [1000, 5000, 20_000];
const results = [];
for (const n of sizes) {
  const r = await measureRangeVsPoint(n);
  results.push(r);
  lines.push(
    `N=${r.n}: point_lookup=${r.pointMs} ms (${r.pointCount} row), range_gt=${r.rangeMs} ms (${r.rangeCount} row), range_over_point=${r.ratio}x`
  );
}
const rangeSlope = logSlope(
  results.map((r) => r.n),
  results.map((r) => r.rangeMs)
);
lines.push(
  `range_gt growth power (log-log slope over N=1000..20000): ${rangeSlope}`
);

lines.push(
  "",
  "== journal time-travel, reified tx metadata, SWMR read replica, and excision check"
);
const store = new MemoryJournalStore();
const jdb = await Effect.runPromise(openJournal(store, stdlib));
const tx1 = await Effect.runPromise(
  jdb.commit(
    [
      "begin",
      ["relation", "pokemon_type", ["pokemon", "type"]],
      ["relation", "user_pii", ["uid", "email"], { key: "uid" }],
      [
        "fact",
        ["pokemon_type", "clefairy", "Normal"],
        ["user_pii", "u42", "alice@example.com"],
      ],
    ],
    { meta: { generation: "Gen I", actor: "importer" } }
  )
);
const replica = await Effect.runPromise(openReadReplica(store, stdlib));
const repBefore = await Effect.runPromise(
  replica.read(["find", "?t", ["pokemon_type", "clefairy", "?t"]])
);

const tx2 = await Effect.runPromise(
  jdb.commit(
    [
      "begin",
      ["retract", ["pokemon_type", "clefairy", "Normal"]],
      ["fact", ["pokemon_type", "clefairy", "Fairy"]],
      ["retract", ["user_pii", "u42", "alice@example.com"]],
    ],
    { meta: { generation: "Gen VI", actor: "patcher" } }
  )
);
const syncRes = await Effect.runPromise(replica.sync());
const repAfter = await Effect.runPromise(
  replica.read(["find", "?t", ["pokemon_type", "clefairy", "?t"]])
);

const histDb = await Effect.runPromise(jdb.checkout(tx1.revision));
const histTypes = await Effect.runPromise(
  run(["find", "?t", ["pokemon_type", "clefairy", "?t"]], stdlib, {
    database: histDb,
  })
);
const liveRelations = [...jdb.database.relations.keys()].sort();
const hasTxRelation = liveRelations.some(
  (r) => r.includes("tx") || r.includes("journal")
);

await Effect.runPromise(jdb.compact());
const walEntries = await Effect.runPromise(store.readRange(0));
const walSerialized = JSON.stringify(walEntries);
const piiStillInWal = walSerialized.includes("alice@example.com");
const piiInLive = (
  await Effect.runPromise(jdb.read(["find", "?e", ["user_pii", "u42", "?e"]]))
).length;

lines.push(
  `tx1 revision=${tx1.revision} meta=${JSON.stringify(tx1.entry?.meta)}`,
  `tx2 revision=${tx2.revision} meta=${JSON.stringify(tx2.entry?.meta)}`,
  `SWMR ReadReplica before sync: ${JSON.stringify(repBefore)}; sync applied=${syncRes.appliedEntries} (rev ${syncRes.fromRevision}->${syncRes.toRevision}); after sync: ${JSON.stringify(repAfter)}`,
  `Host JournaledDatabase.checkout(1) types: ${JSON.stringify(histTypes)}`,
  `Live database relations visible to Datalog: ${JSON.stringify(liveRelations)} (system tx/journal relation exposed: ${hasTxRelation})`,
  `After retract + compact(): live user_pii rows=${piiInLive}, retracted PII still present in WAL readRange(0)=${piiStillInWal}`
);

lines.push(
  "",
  "== explainPlan and profileRun inspection vs Datomic query-stats"
);
const prof = await Effect.runPromise(
  profileRun(
    [
      "begin",
      ["relation", "a", ["x", "y"]],
      ["relation", "b", ["y", "z"]],
      ["fact", ["a", 1, 2], ["b", 2, 3]],
      ["query", ["and", ["a", "?x", "?y"], ["b", "?y", "?z"]]],
    ],
    stdlib
  )
);
const planKeys = Object.keys(prof.plan).sort();
const metricKeys = Object.keys(prof.metrics).sort();
const hasClauseStats =
  "clauses" in prof.plan ||
  "sched" in prof.plan ||
  "rowsIn" in prof.metrics ||
  "clauses" in prof.metrics;
lines.push(
  `explainPlan keys: ${JSON.stringify(planKeys)}`,
  `ExecutionMetrics keys: ${JSON.stringify(metricKeys)}`,
  `Per-clause query-stats (sched/rows-in/rows-out/binds-in/expansion/unbound-vars) present: ${hasClauseStats}`
);

const outPath = join("research", "sources", `${id}.txt`);
writeFileSync(outPath, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
