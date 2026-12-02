#!/usr/bin/env bun
// Post-build host probe for Datomic & DataScript mechanisms at commit HEAD:
// 1. Relation-scoped watchQuery skipping unrelated commits + listen() TxReport deltas
// 2. Audit-preserving physical excision scrubbing live facts, txLog, WAL, and checkpoints
//
//   bun research/probes/datomic/run-built.mjs <source id>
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
import { watchQuery } from "../../../packages/core/src/logic/watch.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";

const [id] = process.argv.slice(2);
if (id === undefined) {
  console.error("Usage: bun research/probes/datomic/run-built.mjs <source id>");
  process.exit(1);
}

const version = (path) => JSON.parse(readFileSync(path, "utf8")).version;
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const day = new Date().toISOString().slice(0, 10);

const store = new MemoryJournalStore();
const jdb = await Effect.runPromise(openJournal(store, stdlib));
await Effect.runPromise(
  jdb.commit([
    "begin",
    ["relation", "item", ["id", "price"], { key: "id" }],
    ["relation", "audit", ["msg"]],
    ["relation", "user_pii", ["uid", "email"], { key: "uid" }],
    ["fact", ["item", "k1", 10], ["user_pii", "u42", "alice@example.com"]],
  ])
);

let scopedAskCalls = 0;
let scopedNotifies = 0;
const reports = [];
const unsub = jdb.listen((r) => reports.push(r));
const handle = await Effect.runPromise(
  watchQuery(
    jdb.database,
    () => {
      scopedAskCalls += 1;
      return run(["find", "?p", ["item", "k1", "?p"]], stdlib, {
        database: jdb.database,
      });
    },
    () => {
      scopedNotifies += 1;
    },
    { relations: ["item"] }
  )
);
await Effect.runPromise(jdb.commit(["fact", ["audit", "unrelated 1"]]));
await Effect.runPromise(jdb.commit(["fact", ["audit", "unrelated 2"]]));
const afterUnrelatedAsk = scopedAskCalls;
const afterUnrelatedNotifies = scopedNotifies;
handle.stop();
unsub();

const excision = await Effect.runPromise(
  jdb.excise(
    (d) => d.relation === "user_pii" && d.tuple[0] === "u42",
    "GDPR right to erasure"
  )
);
const walAfterExcise = JSON.stringify(
  await Effect.runPromise(store.readRange(0))
);
const piiStillInWal = walAfterExcise.includes("alice@example.com");
const excisionsAudit = await Effect.runPromise(jdb.read(["db/excisions"]));

const lines = [
  `Lion Datomic/DataScript post-build host probe at commit ${commit} (@lionlang/core ${version("packages/core/package.json")}, @lionlang/cli ${version("packages/cli/package.json")}), ${day}.`,
  "",
  "== relation-scoped watchQuery & listen() TxReport",
  `Scoped watchQuery({ relations: ["item"] }): after 2 unrelated audit commits, ask() calls=${afterUnrelatedAsk}, onChange notifications=${afterUnrelatedNotifies}, listen() TxReport count=${reports.length}`,
  "",
  "== audit-preserving physical excision",
  `jdb.excise(): excisedCount=${excision.excisedCount}, reason=${JSON.stringify(excision.reason)}, piiStillInWal=${piiStillInWal}, db/excisions count=${excisionsAudit.length}`,
];

const outPath = join("research", "sources", `${id}.txt`);
writeFileSync(outPath, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
