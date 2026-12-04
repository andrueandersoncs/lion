#!/usr/bin/env bun
/**
 * Empirical host audit & latency benchmark for the `unified-project-db` research run.
 * Measures exact relation collisions, mcp-repo data loss, JournaledDatabase concurrency
 * & LazyProllySpine limits, friction counts, unwired eval libraries, and unified
 * namespaced DB load/query timing at HEAD.
 */
import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { Effect } from "effect";
import { run } from "../../../packages/core/src/evaluation/evaluate.ts";
import { analyzeCalm } from "../../../packages/core/src/logic/calm.ts";
import { LogicDatabase } from "../../../packages/core/src/logic/database.ts";
import { openJournal } from "../../../packages/core/src/logic/journal.ts";
import {
  MemoryObjectStore,
  openObjectStoreJournal,
} from "../../../packages/core/src/logic/object-store.ts";
import {
  loadDatabaseFromProlly,
  MemoryBlockStore,
  snapshotDatabaseToProlly,
} from "../../../packages/core/src/logic/prolly.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";
import { openRepoBrain } from "../../../packages/metrics/src/mcp-repo.ts";
import {
  DEFAULT_MERGE_RETRIES,
  MAX_MERGE_RETRIES,
} from "../../../packages/metrics/src/merge-main.ts";

const ROOT = resolve(import.meta.dirname, "../../..");

const commit = execSync("git rev-parse --short HEAD", { cwd: ROOT })
  .toString()
  .trim();
console.log(`built at commit ${commit}`);
console.log("=== UNIFIED PROJECT DATABASE EMPIRICAL AUDIT ===");

// 1. Relation collision audit across core Lion project models
const extractDeclaredRelations = (program, file) => {
  const out = new Map();
  const walk = (node) => {
    if (!Array.isArray(node)) {
      return;
    }
    if (
      node[0] === "relation" &&
      typeof node[1] === "string" &&
      Array.isArray(node[2])
    ) {
      out.set(node[1], { arity: node[2].length, file });
    }
    for (const child of node) {
      walk(child);
    }
  };
  walk(program);
  return out;
};

const modelFiles = [
  ["research-core", "research/steps/00-core.json"],
  ["research-frame", "research/steps/01-frame.src.json"],
  ["history-core", "history/core.json"],
  ["history-frame", "history/research/steps/01-frame.src.json"],
  ["plan-rules", "packages/history/src/plan-rules.json"],
  ["improvement-core", "improvement/steps/00-core.json"],
  ["policy-root", "policy/repo-invariants.json"],
  ["docs-schema", "docs-model/schema.json"],
  ["affected", "packages/metrics/src/affected.json"],
  ["message-rules", "packages/metrics/src/message-rules.json"],
  ["failure-analysis", "packages/metrics/src/failure-analysis.json"],
  ["agent-errors", "packages/metrics/src/agent-errors.json"],
];

const byRel = new Map();
let totalDeclaredRelations = 0;
for (const [silo, relPath] of modelFiles) {
  const prog = JSON.parse(readFileSync(join(ROOT, relPath), "utf8"));
  const rels = extractDeclaredRelations(prog, relPath);
  totalDeclaredRelations += rels.size;
  for (const [name, info] of rels) {
    const arr = byRel.get(name) ?? [];
    arr.push({ silo, arity: info.arity });
    byRel.set(name, arr);
  }
}

const crossSiloCollisions = [];
for (const [name, entries] of byRel) {
  const families = new Set(entries.map((e) => e.silo.split("-")[0]));
  if (families.size < 2) {
    continue;
  }
  const arities = [...new Set(entries.map((e) => e.arity))].sort(
    (a, b) => a - b
  );
  crossSiloCollisions.push({
    name,
    arities,
    silos: entries.map((e) => `${e.silo}/${e.arity}`),
    arityClash: arities.length > 1,
  });
}
crossSiloCollisions.sort((a, b) => a.name.localeCompare(b.name));
const arityClashes = crossSiloCollisions.filter((c) => c.arityClash);
const sameArityCollisions = crossSiloCollisions.filter((c) => !c.arityClash);

console.log(`model files audited: ${modelFiles.length}`);
console.log(
  `total declared relations across audited model files: ${totalDeclaredRelations}`
);
console.log(
  `cross-silo relation name collisions: ${crossSiloCollisions.length}`
);
console.log(`cross-silo arity clashes: ${arityClashes.length}`);
console.log(
  `cross-silo same-arity name collisions: ${sameArityCollisions.length}`
);
console.log(
  `arity clash names: ${arityClashes.map((c) => `${c.name}(${c.arities.join(" vs ")})`).join(", ")}`
);

// 2. mcp-repo.ts lossy indexing audit
const notesDir = join(ROOT, "history/notes");
const noteFiles = readdirSync(notesDir).filter((f) => f.endsWith(".json"));
let totalHistoryClaims = 0;
let totalHistoryDecisions = 0;
let indexedHistoryDecisions = 0;
let nonDecisionNotes = 0;
for (const f of noteFiles) {
  const doc = JSON.parse(readFileSync(join(notesDir, f), "utf8"));
  const claims = doc.claims ?? [];
  totalHistoryClaims += claims.length;
  const decs = claims.filter((c) => typeof c.says?.decision === "string");
  totalHistoryDecisions += decs.length;
  if (decs.length > 0) {
    indexedHistoryDecisions += 1;
  } else {
    nonDecisionNotes += 1;
  }
}
const droppedHistoryDecisions = totalHistoryDecisions - indexedHistoryDecisions;
const droppedHistoryDecisionsPct =
  Math.round((droppedHistoryDecisions / totalHistoryDecisions) * 1000) / 10;
console.log(`history note files: ${noteFiles.length}`);
console.log(`history total claims: ${totalHistoryClaims}`);
console.log(`history total decision claims: ${totalHistoryDecisions}`);
console.log(
  `mcp-repo dropped history decisions: ${droppedHistoryDecisions} of ${totalHistoryDecisions} (${droppedHistoryDecisionsPct}%)`
);
console.log(`mcp-repo stubbed non-decision notes: ${nonDecisionNotes}`);

const researchModelPath = join(ROOT, "research/model.json");
let researchRelationsTotal = 0;
let researchClaimsTotal = 0;
let researchCandidatesTotal = 0;
if (existsSync(researchModelPath)) {
  const rm = JSON.parse(readFileSync(researchModelPath, "utf8"));
  const rels = new Set();
  for (const form of rm) {
    if (!Array.isArray(form)) {
      continue;
    }
    if (form[0] === "relation" && typeof form[1] === "string") {
      rels.add(form[1]);
    }
    if (form[0] === "fact") {
      for (const atom of form.slice(1)) {
        if (Array.isArray(atom) && atom[0] === "claim") {
          researchClaimsTotal++;
        }
        if (Array.isArray(atom) && atom[0] === "candidate") {
          researchCandidatesTotal++;
        }
      }
    }
  }
  researchRelationsTotal = rels.size;
}
const mcpIndexedResearchRelations = 3;
const mcpDroppedResearchRelations =
  researchRelationsTotal - mcpIndexedResearchRelations;
console.log(`research model total relations: ${researchRelationsTotal}`);
console.log(
  `mcp-repo dropped research relations: ${mcpDroppedResearchRelations} of ${researchRelationsTotal}`
);
console.log(`research model claims: ${researchClaimsTotal}`);
console.log(`research model candidates: ${researchCandidatesTotal}`);

// 3. Friction ledger counts
const countFriction = (path) => {
  const prog = JSON.parse(readFileSync(path, "utf8"));
  const rows = [];
  const walk = (n) => {
    if (!Array.isArray(n)) {
      return;
    }
    if (n[0] === "friction_lesson" && typeof n[2] === "string") {
      rows.push({ source: n[2], category: String(n[3] ?? "") });
    }
    for (const c of n) {
      walk(c);
    }
  };
  walk(prog);
  return rows;
};
const legacyFriction = countFriction(join(ROOT, "policy/friction.json"));
const topicFrictionFiles = readdirSync(join(ROOT, "policy/friction")).filter(
  (f) => f.endsWith(".json")
);
const topicFriction = topicFrictionFiles.flatMap((f) =>
  countFriction(join(ROOT, "policy/friction", f))
);
const allFriction = [...legacyFriction, ...topicFriction];
const agentFrictionCount = allFriction.filter(
  (r) => r.source === "agent"
).length;
const humanFrictionCount = allFriction.filter(
  (r) => r.source === "human"
).length;
console.log(`policy friction topic files: ${topicFrictionFiles.length}`);
console.log(
  `policy friction lessons total: ${allFriction.length} (agent: ${agentFrictionCount}, human: ${humanFrictionCount})`
);

// 4. Unwired eval libraries, doc/skill drift, and merge-main limits
const agentsLines =
  readFileSync(join(ROOT, "AGENTS.md"), "utf8").split("\n").length - 1;
const claudeLines =
  readFileSync(join(ROOT, "CLAUDE.md"), "utf8").split("\n").length - 1;
const recordSrc = readFileSync(
  join(ROOT, "packages/history/src/record.ts"),
  "utf8"
);
const guidelinesMatch = /const GUIDELINES\s*=\s*\[([\s\S]*?)\]/m.exec(
  recordSrc
);
const historyGuidelinesCount = guidelinesMatch
  ? (guidelinesMatch[1]?.match(/"[^"]+"/g)?.length ?? 0)
  : 0;
const docsGuidelines = JSON.parse(
  readFileSync(join(ROOT, "docs-model/repo/guidelines.json"), "utf8")
);
let docsGuidelinesCount = 0;
const countGuidelineFacts = (n) => {
  if (!Array.isArray(n)) {
    return;
  }
  if (n[0] === "guideline") {
    docsGuidelinesCount++;
  }
  for (const c of n) {
    countGuidelineFacts(c);
  }
};
countGuidelineFacts(docsGuidelines);

const metricsCliFiles = readdirSync(join(ROOT, "packages/metrics")).filter(
  (f) => f.endsWith(".ts")
);
const harnessStatsCliCallers = metricsCliFiles.filter((f) =>
  readFileSync(join(ROOT, "packages/metrics", f), "utf8").includes(
    "harness-stats"
  )
).length;
const failureAnalysisCliCallers = metricsCliFiles.filter((f) =>
  readFileSync(join(ROOT, "packages/metrics", f), "utf8").includes(
    "failure-analysis"
  )
).length;

const piSkills = readdirSync(join(ROOT, ".pi/skills"));
const agentsMdText = readFileSync(join(ROOT, "AGENTS.md"), "utf8");
const agentsMentionsMcpRepo =
  agentsMdText.includes("mcp:repo") || agentsMdText.includes("lion-workspace");
const agentsStale132of142 = agentsMdText.includes("132 of its 142");

console.log(`AGENTS.md lines: ${agentsLines}`);
console.log(`CLAUDE.md lines: ${claudeLines}`);
console.log(
  `AGENTS.md mentions mcp:repo or lion-workspace: ${agentsMentionsMcpRepo}`
);
console.log(
  `AGENTS.md contains stale 132 of 142 spec count: ${agentsStale132of142}`
);
console.log(
  `history GUIDELINES count vs docs-model guidelines: ${historyGuidelinesCount} vs ${docsGuidelinesCount}`
);
console.log(`harness-stats.ts CLI callers: ${harnessStatsCliCallers}`);
console.log(`failure-analysis.ts CLI callers: ${failureAnalysisCliCallers}`);
console.log(
  `.pi/skills linked count: ${piSkills.length} (${piSkills.join(", ")})`
);
console.log(`merge-main DEFAULT_MERGE_RETRIES: ${DEFAULT_MERGE_RETRIES}`);
console.log(`merge-main MAX_MERGE_RETRIES: ${MAX_MERGE_RETRIES}`);

// 5. Empirical reproduction: LazyProllySpine disabled when any invariant exists
const blockStore = new MemoryBlockStore();
const dbNoInv = new LogicDatabase();
Effect.runSync(
  run(
    [
      "begin",
      ["relation", "item", ["id", "val"], { key: ["id"] }],
      ["fact", ["item", "a", 1], ["item", "b", 2]],
    ],
    stdlib,
    { database: dbNoInv }
  )
);
const rootNoInv = await Effect.runPromise(
  snapshotDatabaseToProlly(dbNoInv, blockStore)
);
const loadedNoInv = await Effect.runPromise(
  loadDatabaseFromProlly(rootNoInv, blockStore, stdlib)
);

const dbWithInv = new LogicDatabase();
Effect.runSync(
  run(
    [
      "begin",
      ["relation", "item", ["id", "val"], { key: ["id"] }],
      [
        "invariant",
        ["and", ["item", "?_", "?v"], ["number/lessThan", "?v", 0]],
        { assert: "none" },
      ],
      ["fact", ["item", "a", 1], ["item", "b", 2]],
    ],
    stdlib,
    { database: dbWithInv }
  )
);
const rootWithInv = await Effect.runPromise(
  snapshotDatabaseToProlly(dbWithInv, blockStore)
);
const loadedWithInv = await Effect.runPromise(
  loadDatabaseFromProlly(rootWithInv, blockStore, stdlib)
);

console.log(
  `LazyProllySpine attached with 0 invariants: ${loadedNoInv.spines.size > 0}`
);
console.log(
  `LazyProllySpine attached with 1 invariant: ${loadedWithInv.spines.size > 0}`
);

// 6. Empirical reproduction: concurrent JournaledDatabase.commit race on async ObjectStore
const asyncMem = new MemoryObjectStore();
const delayedStore = {
  get: (k) =>
    Effect.sleep("5 millis").pipe(Effect.andThen(() => asyncMem.get(k))),
  put: (k, v) =>
    Effect.sleep("5 millis").pipe(Effect.andThen(() => asyncMem.put(k, v))),
  putIfNotExists: (k, v) =>
    Effect.sleep("10 millis").pipe(
      Effect.andThen(() => asyncMem.putIfNotExists(k, v))
    ),
  list: (p) => asyncMem.list(p),
  delete: (k) => asyncMem.delete(k),
};
const journalStore = await Effect.runPromise(
  openObjectStoreJournal(delayedStore, "race-test/")
);
const jdb = await Effect.runPromise(openJournal(journalStore, stdlib));
await Effect.runPromise(
  jdb.commit(["begin", ["relation", "k", ["id", "v"], { key: ["id"] }]])
);
const raceResults = await Promise.allSettled([
  Effect.runPromise(jdb.commit(["fact", ["k", "a", 1]])),
  Effect.runPromise(jdb.commit(["fact", ["k", "b", 2]])),
]);
const raceRejected = raceResults.filter((r) => r.status === "rejected").length;
const raceFactCount = await Effect.runPromise(
  run(["find", "?id", ["k", "?id", "?_"]], stdlib, { database: jdb.database })
);
const postRaceRev = jdb.revision;
console.log(
  `concurrent async JournaledDatabase.commit rejected: ${raceRejected} of 2 (in-memory facts=${raceFactCount.length}, revision=${postRaceRev})`
);

// 7. Empirical reproduction: openRepoBrain cold boot timing & CALM split
const t0 = performance.now();
const brain = await Effect.runPromise(
  openRepoBrain({ repoRoot: ROOT, includePolicyFacts: true })
);
const brainBootMs = Math.round((performance.now() - t0) * 10) / 10;
const calmBrain = analyzeCalm(brain.database);
console.log(`current openRepoBrain cold seed ms: ${brainBootMs}`);
console.log(
  `current openRepoBrain CALM confluent relations: ${calmBrain.confluentRelations.length}, coordinated: ${calmBrain.coordinatedRelations.length}`
);

// 8. Benchmark loading a unified namespaced snapshot (decisions + friction + work)
const tUni0 = performance.now();
const uniDb = new LogicDatabase();
Effect.runSync(
  run(
    [
      "begin",
      [
        "relation",
        "hist/decision",
        ["id", "topic", "area", "chose"],
        { key: ["id"] },
      ],
      [
        "relation",
        "pol/friction",
        ["id", "source", "category", "surface"],
        { key: ["id"] },
      ],
      ["relation", "work/task", ["id", "title", "status"], { key: ["id"] }],
      [
        "relation",
        "work/lease",
        ["task_id", "agent_id", "epoch"],
        { key: ["task_id"] },
      ],
      [
        "relation",
        "work/scope_lock",
        ["scope", "task_id", "agent_id"],
        { key: ["scope"] },
      ],
      [
        "relation",
        "work/preflight_friction",
        ["task_id", "friction_id", "source", "surface"],
      ],
      [
        "rule",
        ["work/preflight_friction", "?t", "?fid", "?src", "?surf"],
        ["work/scope_lock", "?scope", "?t", "?_"],
        ["pol/friction", "?fid", "?src", "?_", "?surf"],
        ["string/includes", "?surf", "?scope"],
      ],
    ],
    stdlib,
    { database: uniDb }
  )
);
const uniFacts = [];
for (const f of noteFiles) {
  const doc = JSON.parse(readFileSync(join(notesDir, f), "utf8"));
  let idx = 0;
  for (const c of doc.claims ?? []) {
    if (typeof c.says?.decision === "string") {
      idx++;
      uniFacts.push([
        "hist/decision",
        ["quote", `${f.slice(0, -5)}#${idx}`],
        ["quote", c.says.decision],
        ["quote", String(c.says.area ?? "general")],
        ["quote", String(c.says.chose ?? "")],
      ]);
    }
  }
}
for (let i = 0; i < allFriction.length; i++) {
  const row = allFriction[i];
  uniFacts.push([
    "pol/friction",
    ["quote", `f-${i}`],
    ["quote", row.source],
    ["quote", row.category],
    [
      "quote",
      row.category === "merge"
        ? "packages/metrics/src/merge-main.ts"
        : row.category,
    ],
  ]);
}
uniFacts.push(
  [
    "work/task",
    ["quote", "t-merge-queue"],
    ["quote", "Add merge queue"],
    ["quote", "in_progress"],
  ],
  ["work/lease", ["quote", "t-merge-queue"], ["quote", "agent-1"], 1],
  [
    "work/scope_lock",
    ["quote", "merge-main.ts"],
    ["quote", "t-merge-queue"],
    ["quote", "agent-1"],
  ]
);
Effect.runSync(run(["fact", ...uniFacts], stdlib, { database: uniDb }));
const tUniLoadMs = Math.round((performance.now() - tUni0) * 10) / 10;
const tQ0 = performance.now();
const preflightHits = Effect.runSync(
  run(
    [
      "query",
      ["work/preflight_friction", "t-merge-queue", "?fid", "?src", "?surf"],
    ],
    stdlib,
    { database: uniDb }
  )
);
const tUniQueryMs = Math.round((performance.now() - tQ0) * 100) / 100;
console.log(
  `unified namespaced prototype load (${uniFacts.length} facts) ms: ${tUniLoadMs}`
);
console.log(
  `unified namespaced preflight join query ms: ${tUniQueryMs} (hits: ${preflightHits.length})`
);
