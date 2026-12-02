#!/usr/bin/env bun
// Host and benchmark probes for the "Bitter Lesson for Agent Memory" research run.
// Tests:
//   1. @lionlang/agent lossless L2 retention vs missing closed-loop retrieval tools & unbounded L0 injection
//   2. JournaledDatabase compaction + reopen impact on db/tx-log / db/history durability
//   3. Scaling comparison: ordered range index seq window vs unindexed text scan (1k, 5k, 10k rows)
//   4. MCP ontology search (lion_search) vs event-content search and lion_inspect payload shape visibility
//   5. CoW journal.fork() latency for closed-loop memory variant evaluation
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { Effect } from "effect";
import { createAgentHost } from "../../../packages/agent/src/runtime";
import { LionRuntimeSession } from "../../../packages/cli/src/mcp";
import {
  MemoryJournalStore,
  openJournal,
} from "../../../packages/core/src/logic/journal";
import { searchOntology } from "../../../packages/core/src/logic/ontology";
import { MemoryBlockStore } from "../../../packages/core/src/logic/prolly";
import { stdlib } from "../../../packages/core/src/modules";

const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const coreVersion = JSON.parse(
  readFileSync("packages/core/package.json", "utf8")
).version;
const day = new Date().toISOString().slice(0, 10);

const lines = [
  `Lion host & benchmark probes for bitter-lesson-agent-memory at commit ${commit} (core ${coreVersion}), ${day}.`,
  "",
];

// 1. @lionlang/agent audit
lines.push(
  "== probe 1: @lionlang/agent closed-loop retrieval & L0 budgeting audit"
);
{
  const capturedRequests = [];
  let turn = 0;
  const host = await Effect.runPromise(
    createAgentHost({
      compactThreshold: 25,
      model: {
        generate: (req) => {
          capturedRequests.push(req);
          turn += 1;
          if (turn === 1) {
            return Effect.succeed({
              text: "Noted your coffee preference.",
            });
          }
          if (turn === 2) {
            return Effect.succeed({
              text: "Trying to search my event log.",
              toolCalls: [
                {
                  id: "tc-query",
                  tool: "memory-query",
                  args: {
                    programJson:
                      '["query", ["message", "?s", "?r", "?c", "?t"]]',
                  },
                },
                {
                  id: "tc-search",
                  tool: "log-search",
                  args: { query: "Blue Bottle" },
                },
                { id: "tc-describe", tool: "log-describe", args: {} },
              ],
            });
          }
          return Effect.succeed({ text: "Done." });
        },
        summarize: (msgs) =>
          Effect.succeed(
            `Compacted ${msgs.length} older messages into a generic summary omitting restaurant names.`
          ),
      },
    })
  );

  // Add 15 agent notes to check if L0 context injection has any budget cap
  for (let i = 1; i <= 15; i += 1) {
    host.commitMemory([
      "fact",
      ["agent_note", `n${i}`, "pref", ["quote", `Note content ${i}`]],
    ]);
  }

  await host.submitUserMessage(
    "On January 9, 2023 I mentioned I still do Blue Bottle if I am out early enough for a latte before work, plus lots of extra padding text to exceed the small compaction threshold cleanly."
  );
  const res2 = await host.submitUserMessage(
    "I am out early today, please check my old messages for my coffee shop preference."
  );

  const allMessages = host.queryMemory([
    "query",
    ["message", "?seq", "?role", "?content", "?tokens"],
    { order: "seq" },
  ]);
  const status = host.getStatus();
  const secondReq = capturedRequests[1];
  const toolFailures = res2.executedActs
    .filter((a) => a.kind === "tool")
    .map((a) => ({ id: a.id, ok: a.ok, error: a.error }));

  lines.push(
    JSON.stringify(
      {
        compactionCutoff: status.compactionCutoff,
        losslessL2MessageCount: Array.isArray(allMessages.value)
          ? allMessages.value.length
          : 0,
        losslessL2RetainsBlueBottle:
          Array.isArray(allMessages.value) &&
          allMessages.value.some(
            (m) =>
              typeof m.content === "string" && m.content.includes("Blue Bottle")
          ),
        promptMessagesAfterCompaction: secondReq?.messages.length ?? 0,
        promptSawCompactionSummary: secondReq?.compactionSummary ?? null,
        promptUnboundedNotesInjected: secondReq?.notes.length ?? 0,
        promptNoteKeys: secondReq?.notes[0]
          ? Object.keys(secondReq.notes[0]).sort()
          : [],
        closedLoopRetrievalToolAttempts: toolFailures,
      },
      null,
      2
    )
  );
}

// 2. JournaledDatabase compaction + reopen db/tx-log durability audit
lines.push(
  "",
  "== probe 2: JournaledDatabase compaction & db/tx-log persistence audit"
);
{
  const blockStore = new MemoryBlockStore();
  const store = new MemoryJournalStore({ blockStore });
  const j1 = await Effect.runPromise(openJournal(store, stdlib));
  await Effect.runPromise(
    j1.commit(["relation", "event", ["seq", "text"], { key: ["seq"] }])
  );
  await Effect.runPromise(
    j1.commit(["fact", ["event", 1, ["quote", "Blue Bottle coffee"]]], {
      meta: { session: "s1" },
    })
  );
  await Effect.runPromise(
    j1.commit(["fact", ["event", 2, ["quote", "Moved to Lisbon"]]], {
      meta: { session: "s1" },
    })
  );
  await Effect.runPromise(
    j1.commit(["retract", ["event", 1, ["quote", "Blue Bottle coffee"]]], {
      meta: { session: "s1", reason: "archived" },
    })
  );
  const txLogBeforeCompact = await Effect.runPromise(
    j1.read(["array/length", ["db/tx-log"]])
  );
  const historyBeforeCompact = await Effect.runPromise(
    j1.read(["array/length", ["db/history", "event"]])
  );
  const metaBeforeCompact = await Effect.runPromise(j1.read(["db/tx-log"]));

  await Effect.runPromise(j1.compact());
  const j2 = await Effect.runPromise(openJournal(store, stdlib));
  const txLogAfterReopen = await Effect.runPromise(
    j2.read(["array/length", ["db/tx-log"]])
  );
  const historyAfterReopen = await Effect.runPromise(
    j2.read(["array/length", ["db/history", "event"]])
  );
  const metaAfterReopen = await Effect.runPromise(j2.read(["db/tx-log"]));
  const liveEventCountAfterReopen = await Effect.runPromise(
    j2.read(["aggregate/countUnique", ["find", "?s", ["event", "?s", "?_"]]])
  );

  lines.push(
    JSON.stringify(
      {
        txLogBeforeCompact,
        historyBeforeCompact,
        hasSessionMetaBeforeCompact: metaBeforeCompact.some(
          (r) => r.meta?.session === "s1"
        ),
        txLogAfterReopen,
        historyAfterReopen,
        hasSessionMetaAfterReopen: metaAfterReopen.some(
          (r) => r.meta?.session === "s1"
        ),
        liveEventCountAfterReopen,
      },
      null,
      2
    )
  );
}

// 3. Scaling benchmark: ordered seq range window vs unindexed full-text scan
lines.push(
  "",
  "== probe 3: range window (AVET) vs unindexed text scan scaling"
);
{
  const results = [];
  for (const n of [1000, 5000, 10_000]) {
    const facts = [
      ["relation", "event", ["seq", "role", "content"], { key: ["seq"] }],
    ];
    const batch = ["fact"];
    for (let i = 1; i <= n; i += 1) {
      const content =
        i === Math.floor(n / 2)
          ? "Moved to Lisbon flat and visited Blue Bottle coffee early morning"
          : `Routine log entry number ${i} discussing system telemetry and general status updates`;
      batch.push(["event", i, "user", ["quote", content]]);
    }
    facts.push(batch);
    const store = new MemoryJournalStore();
    const j = await Effect.runPromise(openJournal(store, stdlib));
    await Effect.runPromise(j.commit(["begin", ...facts]));

    const mid = Math.floor(n / 2);
    // Warm up
    await Effect.runPromise(
      j.read([
        "query",
        [
          "and",
          ["event", "?seq", "?r", "?c"],
          ["number/greaterThanOrEqualTo", "?seq", mid - 10],
          ["number/lessThanOrEqualTo", "?seq", mid + 10],
        ],
        { order: "seq" },
      ])
    );

    const iters = 5;
    let rangeTotal = 0;
    let rangeHits = 0;
    for (let k = 0; k < iters; k += 1) {
      const t0 = performance.now();
      const rows = await Effect.runPromise(
        j.read([
          "query",
          [
            "and",
            ["event", "?seq", "?r", "?c"],
            ["number/greaterThanOrEqualTo", "?seq", mid - 10],
            ["number/lessThanOrEqualTo", "?seq", mid + 10],
          ],
          { order: "seq" },
        ])
      );
      rangeTotal += performance.now() - t0;
      rangeHits = rows.length;
    }

    let textTotal = 0;
    let textHits = 0;
    for (let k = 0; k < iters; k += 1) {
      const t0 = performance.now();
      const rows = await Effect.runPromise(
        j.read([
          "query",
          [
            "and",
            ["event", "?seq", "?r", "?c"],
            ["string/includes", ["string/toLowerCase", "?c"], "blue bottle"],
            ["string/includes", ["string/toLowerCase", "?c"], "lisbon"],
          ],
          { order: "seq" },
        ])
      );
      textTotal += performance.now() - t0;
      textHits = rows.length;
    }

    results.push({
      n,
      rangeWindowMs: Number((rangeTotal / iters).toFixed(2)),
      rangeHits,
      textScanMs: Number((textTotal / iters).toFixed(2)),
      textHits,
    });
  }
  lines.push(JSON.stringify(results, null, 2));
}

// 4. MCP lion_search & lion_inspect audit
lines.push(
  "",
  "== probe 4: MCP lion_search (schema-only) & lion_inspect (no payload-shape/sample introspection)"
);
{
  const session = await Effect.runPromise(LionRuntimeSession.create());
  await Effect.runPromise(
    session.commit([
      "begin",
      [
        "relation",
        "event_log",
        ["seq", "type", "payload"],
        { key: ["seq"], description: "Agent runtime event log" },
      ],
      [
        "fact",
        [
          "event_log",
          1,
          "message",
          { text: "Still doing Blue Bottle if out early", city: "Lisbon" },
        ],
        ["event_log", 2, "migration", { table: "items_g2", new_col: "prc_v2" }],
      ],
    ])
  );
  const contentSearchHits = searchOntology(
    session.journal.database,
    "Blue Bottle"
  );
  const schemaSearchHits = searchOntology(
    session.journal.database,
    "event log"
  );
  const inspectOut = await Effect.runPromise(session.inspect());
  const firstRel = inspectOut.relations[0] ?? {};
  lines.push(
    JSON.stringify(
      {
        lionSearchForFactContentBlueBottle: contentSearchHits.length,
        lionSearchForSchemaTermEventLog: schemaSearchHits.length,
        lionInspectRelationKeys: Object.keys(firstRel).sort(),
        lionInspectHasSamplesOrObservedPayloadFields:
          "samples" in firstRel || "observedFields" in firstRel,
      },
      null,
      2
    )
  );
}

// 5. CoW journal.fork() latency for closed-loop variant evaluation
lines.push(
  "",
  "== probe 5: CoW journal.fork() latency over 2,000 events for closed-loop consolidation"
);
{
  const store = new MemoryJournalStore();
  const j = await Effect.runPromise(openJournal(store, stdlib));
  const batch = ["fact"];
  for (let i = 1; i <= 2000; i += 1) {
    batch.push(["event", i, ["quote", `Event ${i}`]]);
  }
  await Effect.runPromise(
    j.commit([
      "begin",
      ["relation", "event", ["seq", "text"], { key: ["seq"] }],
      ["relation", "summary", ["topic", "text"], { key: ["topic"] }],
      batch,
    ])
  );
  const t0 = performance.now();
  const b1 = await Effect.runPromise(j.fork("variant-a"));
  const b2 = await Effect.runPromise(j.fork("variant-b"));
  const b3 = await Effect.runPromise(j.fork("variant-c"));
  await Effect.runPromise(
    b1.journal.commit(["fact", ["summary", "price", ["quote", "prc"]]])
  );
  await Effect.runPromise(
    b2.journal.commit(["fact", ["summary", "price", ["quote", "prc_v2"]]])
  );
  await Effect.runPromise(
    b3.journal.commit(["fact", ["summary", "price", ["quote", "prc_usd"]]])
  );
  const forkAndEvalMs = Number((performance.now() - t0).toFixed(2));
  const mainSummaryCount = await Effect.runPromise(
    j.read(["aggregate/countUnique", ["find", "?t", ["summary", "?t", "?_"]]])
  );
  lines.push(
    JSON.stringify(
      {
        fork3VariantsAndCommitMs: forkAndEvalMs,
        mainRemainsUnmutated: mainSummaryCount === 0,
      },
      null,
      2
    )
  );
}

// 6. Lion-impact risk probe: unsandboxed queryMemory WAL bypass & core spec size
lines.push(
  "",
  "== probe 6: Lion-impact risks (unsandboxed queryMemory WAL bypass & core spec size)"
);
{
  const host = await Effect.runPromise(createAgentHost());
  const revBefore = host.getStatus().revision;
  const rogue = host.queryMemory([
    "fact",
    ["agent_note", "rogue-1", "security", ["quote", "mutated without WAL"]],
  ]);
  const revAfter = host.getStatus().revision;
  const roguePersistedInLiveDb = host.queryMemory([
    "query",
    ["agent_note", "rogue-1", "?topic", "?content"],
  ]);
  const dbSpecLines = readFileSync("specs/database.lion.json", "utf8").split(
    "\n"
  ).length;
  const prollySpecLines = readFileSync("specs/prolly.lion.json", "utf8").split(
    "\n"
  ).length;
  lines.push(
    JSON.stringify(
      {
        queryMemoryAllowedWriteWithoutSandbox: rogue.ok,
        journalRevisionUnchangedByRogueWrite: revBefore === revAfter,
        rogueFactVisibleInLiveDb:
          Array.isArray(roguePersistedInLiveDb.value) &&
          roguePersistedInLiveDb.value.length === 1,
        specsDatabaseLines: dbSpecLines,
        specsProllyLines: prollySpecLines,
      },
      null,
      2
    )
  );
}

const outPath = join("research", "sources", "lion-host-bl-2026-12-02.txt");
writeFileSync(outPath, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
