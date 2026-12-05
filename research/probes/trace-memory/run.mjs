#!/usr/bin/env bun
/**
 * Live host audit for research run `agent-trace-memory`:
 * Audits `@lionlang/agent`, `@lionlang/cli`, `@lionlang/metrics`,
 * `@lionlang/typesafe-ai`, and `@lionlang/core` at HEAD to measure:
 *   1. Exact `exportAtifTrajectory` field coverage vs dropped journal relations.
 *   2. `createWorkloadGovernanceFacade().workloadBudget` UTC day-key rollover behavior.
 *   3. CLI subcommand and MCP tool inventory for trace-to-memory operations.
 *   4. `harness.json` relation inventory (lossless trace/memory vs distilled/PoEM/workflow).
 *   5. Existing building blocks outside `@lionlang/core` (citation-ingest, grounding,
 *      failure-analysis, ast-condense, bongard-induce, shadow-proxy, vector-ann, CoW fork).
 *
 * Run from repo root:
 *   bun research/probes/trace-memory/run.mjs [--snapshot research/sources/lion-host-tm-2026-12-05.txt]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import {
  createWorkloadGovernanceFacade,
  exportAtifTrajectory,
} from "../../../packages/agent/src/governance.ts";
import {
  AGENT_HARNESS_PROGRAM,
  createAgentHost,
  createMemoryWorkspace,
} from "../../../packages/agent/src/runtime.ts";
import {
  attachCodeQuotes,
  chunkPassages,
  evaluateDecisionFloors,
  segmentPassages,
} from "../../../packages/cli/src/citation-ingest.ts";
import {
  MemoryJournalStore,
  openJournal,
} from "../../../packages/core/src/logic/journal.ts";
import { stdlib } from "../../../packages/core/src/modules/index.ts";
import { emitOrSnapshot } from "../safe-runner.mjs";

const repoRoot = process.cwd();
const commit = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
  encoding: "utf8",
}).trim();
const corePkg = JSON.parse(
  readFileSync(join(repoRoot, "packages/core/package.json"), "utf8")
);
const cliPkg = JSON.parse(
  readFileSync(join(repoRoot, "packages/cli/package.json"), "utf8")
);
const day = new Date().toISOString().slice(0, 10);

// 1. Audit exportAtifTrajectory field retention vs dropped journal relations
const journal = await Effect.runPromise(
  openJournal(new MemoryJournalStore(), stdlib)
);
await Effect.runPromise(journal.commit(AGENT_HARNESS_PROGRAM));
await Effect.runPromise(
  journal.commit([
    "begin",
    ["fact", ["system_prompt", 1, ["quote", "You are Lion Agent."]]],
    ["fact", ["message", 1, "user", ["quote", "Run checks"], 4]],
    ["fact", ["message", 2, "assistant", ["quote", "Running checks now."], 5]],
    [
      "fact",
      ["reasoning_trace", 2, "text", ["quote", "Checking policy first"]],
    ],
    [
      "fact",
      [
        "tool_request",
        "call-1",
        2,
        "log-search",
        ["quote", { query: "policy" }],
      ],
    ],
    [
      "fact",
      [
        "tool_result",
        "call-1",
        3,
        "log-search",
        "ok",
        ["quote", "found 1 hit"],
      ],
    ],
    [
      "fact",
      [
        "tool_output_spill",
        "spill-1",
        "log-search",
        5000,
        ["quote", "full spilled payload"],
      ],
    ],
    ["fact", ["compaction", 1, 1, ["quote", "compacted turn 1"], 12]],
    ["fact", ["act_failed", "infer:9", ["quote", "rate limit 429"]]],
    [
      "fact",
      [
        "subagent_run",
        "sub-1",
        2,
        1,
        "ok",
        "haiku",
        ["quote", "child summary"],
        ["quote", '{"steps":[{"seq":1,"role":"assistant"}]}'],
      ],
    ],
    ["fact", ["usage_log", "infer:1", "haiku", 100, 40, 20, 5]],
  ])
);

const atif = exportAtifTrajectory(journal);
const atifJson = JSON.stringify(atif);
const atifAudit = {
  schemaVersion: atif.schemaVersion,
  exportedTopLevelKeys: Object.keys(atif).sort(),
  exportedStepCount: atif.steps.length,
  retainsReasoningTrace: atifJson.includes("Checking policy first"),
  retainsToolOutputSpill: atifJson.includes("full spilled payload"),
  retainsCompaction: atifJson.includes("compacted turn 1"),
  retainsActFailed: atifJson.includes("rate limit 429"),
  retainsSubagentTrajectoryJson: atifJson.includes('{"steps":'),
  droppedJournalRelationsCount: [
    !atifJson.includes("Checking policy first"),
    !atifJson.includes("full spilled payload"),
    !atifJson.includes("compacted turn 1"),
    !atifJson.includes("rate limit 429"),
    !atifJson.includes('{"steps":'),
  ].filter(Boolean).length,
};

// 2. Audit createWorkloadGovernanceFacade default dayKey UTC rollover
let mockNowMs = Date.parse("2026-12-04T12:00:00.000Z");
const govJournal = await Effect.runPromise(
  openJournal(new MemoryJournalStore(), stdlib)
);
const gov = createWorkloadGovernanceFacade(govJournal, () => mockNowMs, {
  extraction: 1.0,
  compilation: 2.0,
  evaluation: 3.0,
});
const day1Spend = await gov.workloadBudget.recordSpend(
  "extraction",
  0.6,
  "day1 batch"
);
mockNowMs = Date.parse("2026-12-05T12:00:00.000Z");
const day2Check = gov.workloadBudget.check("extraction", 0.6);
const workloadBudgetAudit = {
  day1RecordedDayKey: day1Spend.dayKey,
  day2ObservedDayKey: day2Check.dayKey,
  day1SpentUsd: day1Spend.spentUsd,
  day2SpentUsdWithoutExplicitDayKey: day2Check.spentUsd,
  day2AllowedAfterUtcMidnight: day2Check.allowed,
  literalCurrentDayKeyBugPresent: day1Spend.dayKey === "currentDayKey()",
};

// 3. Audit harness.json relations inventory
const harnessJson = JSON.parse(
  readFileSync(join(repoRoot, "packages/agent/src/harness.json"), "utf8")
);
const declaredRelations = harnessJson
  .filter((f) => Array.isArray(f) && f[0] === "relation")
  .map((f) => String(f[1]));
const expectedLosslessTraceRelations = [
  "message",
  "session",
  "session_message",
  "tool_request",
  "tool_result",
  "reasoning_trace",
  "subagent_run",
  "tool_output_spill",
  "compaction",
  "usage_log",
];
const expectedDistilledTraceMemoryRelations = [
  "trace_run",
  "trace_step",
  "procedural_memory",
  "failure_guardrail",
  "execution_attestation",
  "compiled_workflow",
  "stage1_trace_memory",
];
const harnessInventory = {
  totalDeclaredRelations: declaredRelations.length,
  losslessTraceRelationsPresent: expectedLosslessTraceRelations.filter((r) =>
    declaredRelations.includes(r)
  ).length,
  distilledTraceMemoryRelationsPresent:
    expectedDistilledTraceMemoryRelations.filter((r) =>
      declaredRelations.includes(r)
    ).length,
  hasL0EntryAndSupersedes:
    declaredRelations.includes("l0_entry") &&
    declaredRelations.includes("supersedes_l0"),
  hasAgentDecisionAndSupersedes:
    declaredRelations.includes("agent_decision") &&
    declaredRelations.includes("supersedes"),
};

// 4. Audit CLI subcommands and MCP tools for trace-to-memory commands
const cliIndexSrc = readFileSync(
  join(repoRoot, "packages/cli/src/index.ts"),
  "utf8"
);
const cliRuntimeSrc = readFileSync(
  join(repoRoot, "packages/cli/src/runtime-commands.ts"),
  "utf8"
);
const mcpSrc = readFileSync(join(repoRoot, "packages/cli/src/mcp.ts"), "utf8");
const mcpToolsJson = JSON.parse(
  readFileSync(join(repoRoot, "packages/cli/src/mcp-tools.json"), "utf8")
);
const mcpToolNames = [
  ...mcpToolsJson.map((t) => String(t.name)),
  ...(mcpSrc.includes("lion_facts_since_written") ||
  mcpSrc.includes("FACTS_SINCE_WRITTEN_TOOL")
    ? ["lion_facts_since_written"]
    : []),
];
const traceMemoryToolPatterns = [
  "trace_ingest",
  "memory_distill",
  "memory_consolidate",
  "workflow_compile",
  "execution_attestation",
];
const cliAndMcpAudit = {
  hasTraceCliSubcommand: /Command\.make\(\s*"trace"/.test(
    cliIndexSrc + cliRuntimeSrc
  ),
  hasMemoryCliSubcommand: /Command\.make\(\s*"memory"/.test(
    cliIndexSrc + cliRuntimeSrc
  ),
  mcpToolsTotal: new Set(mcpToolNames).size,
  mcpTraceMemoryToolsPresent: traceMemoryToolPatterns.filter((p) =>
    mcpToolNames.some((t) => t.includes(p))
  ).length,
  hasLionIngestCommand: /Command\.make\(\s*"ingest"/.test(cliRuntimeSrc),
  hasLionFactsSinceWrittenTool: mcpSrc.includes("lion_facts_since_written"),
};

// 5. Audit existing building blocks outside @lionlang/core + smoke checks
const buildingBlocks = {
  citationIngestExists: existsSync(
    join(repoRoot, "packages/cli/src/citation-ingest.ts")
  ),
  groundingAuditExists: existsSync(
    join(repoRoot, "packages/agent/src/grounding.ts")
  ),
  failureAnalysisExists: existsSync(
    join(repoRoot, "packages/metrics/src/failure-analysis.ts")
  ),
  astCondenseExists: existsSync(
    join(repoRoot, "packages/metrics/src/ast-condense.ts")
  ),
  bongardInduceExists: existsSync(
    join(repoRoot, "packages/metrics/src/bongard-induce.ts")
  ),
  shadowProxyExists: existsSync(
    join(repoRoot, "packages/typesafe-ai/src/shadow-proxy.ts")
  ),
  vectorAnnExists: existsSync(join(repoRoot, "packages/cli/src/vector-ann.ts")),
  gepaProcedureExists: existsSync(
    join(repoRoot, "packages/metrics/src/gepa-procedure.ts")
  ),
  replayAdapterExists: existsSync(
    join(repoRoot, "packages/agent/src/replay.ts")
  ),
  consolidateMemoryExists: existsSync(
    join(repoRoot, "packages/agent/src/protocol-and-consolidation.ts")
  ),
};

// Smoke test code-attached passage citations + DecisionFloors + AgentHost CoW fork
const passages = segmentPassages(
  "Alice [10:00]: Deploy branch moved to main.\n\nBob [10:01]: Confirmed.",
  400
);
const chunks = chunkPassages(passages, 2000, 100);
const hashes = new Map(passages.map((p) => [p.index, `hash_${p.index}`]));
const attached = attachCodeQuotes(
  { claim: "Deploy branch moved to main", passageIndices: [1] },
  chunks[0],
  "doc-1",
  "trace://r3",
  hashes,
  true
);
const floorsOk = evaluateDecisionFloors({
  grounded: 0.9,
  attribution: 0.9,
  selfContained: 0.85,
  atomic: 0.85,
  useful: 0.8,
  distinct: 0.75,
});

const host = await Effect.runPromise(
  createAgentHost({
    model: {
      generate: () => Effect.succeed({ text: "ok" }),
      summarize: () => Effect.succeed("summary"),
    },
    workspace: createMemoryWorkspace({}),
  })
);
const forked = await host.forkSubagent("probe-cow");
const smokeChecks = {
  codeAttachedQuoteCount: attached?.length ?? 0,
  decisionFloorsPassed: floorsOk.passed,
  agentHostCowForkSucceeded: forked.branch.name === "probe-cow",
  buildingBlocksPresentCount:
    Object.values(buildingBlocks).filter(Boolean).length,
  buildingBlocksTotal: Object.keys(buildingBlocks).length,
};

const report = {
  meta: {
    commit,
    coreVersion: corePkg.version,
    cliVersion: cliPkg.version,
    date: day,
  },
  atifAudit,
  workloadBudgetAudit,
  harnessInventory,
  cliAndMcpAudit,
  buildingBlocks,
  smokeChecks,
};

const output = [
  `Lion host audit for research run agent-trace-memory at commit ${commit} (core ${corePkg.version}, cli ${cliPkg.version}), ${day}.`,
  "",
  JSON.stringify(report, null, 2),
  "",
].join("\n");

emitOrSnapshot(
  repoRoot,
  "research/sources/lion-host-tm-2026-12-05.txt",
  output
);
