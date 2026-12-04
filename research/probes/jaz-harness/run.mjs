import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { run } from "@lionlang/core/evaluation/evaluate";
import { MemoryJournalStore, openJournal } from "@lionlang/core/logic/journal";
import { safeStdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import { AGENT_TOOL_SCHEMAS } from "../../../packages/agent/src/models.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
} from "../../../packages/agent/src/runtime.ts";

const SUBAGENT_INVOKE_RE = /subagent|invoke/i;
const SYSTEM_PROMPT_REL_RE = /system_prompt|instructions|agent_input/i;
const TOOL_SCHEMA_REL_RE = /tool_schema|tool_catalog/i;
const SUBAGENT_RUN_REL_RE = /subagent_run|subagent_trajectory|invoke_run/i;
const MAX_TOOL_STEPS_RE = /max_tool_steps/g;
const BUDGET_POOL_RE = /BudgetPool|costBudget|callsBudget/i;
const RECURSION_DEPTH_RE = /maxDepth|recursionDepth|RecursionLimit/i;
const SCHEMA_RETURN_GUARD_RE =
  /returnSchema|validateReturn|schemaReturnGuard|ValidateReturn/i;
const REPLAY_MODEL_ADAPTER_RE =
  /ReplayModelAdapter|createReplayModelAdapter|TrajectoryReplay/i;
const LIFECYCLE_HOOK_EFFECTS_RE = /AgentHook|HookEffect|LLMQueryEnter/i;
const FORK_SUBAGENT_LINE_RE = /const forkSubagent = [^\n]+/;
const FORK_OVERRIDE_RE = /options|model|budget|depth/i;
const PERMISSION_DENIED_RE = /Permission denied/i;
const EXCEEDED_LIMIT_RE = /exceeded the limit/i;

const root = resolve(import.meta.dirname, "../../..");
const harnessSource = readFileSync(
  resolve(root, "packages/agent/src/harness.json"),
  "utf8"
);
const runtimeSource = readFileSync(
  resolve(root, "packages/agent/src/runtime.ts"),
  "utf8"
);
const modelsSource = readFileSync(
  resolve(root, "packages/agent/src/models.ts"),
  "utf8"
);

// 1. Audit tool schemas and runtime for subagent-invoke, lifecycle hooks, budget pool, replay adapter
const exposedTools = Object.keys(AGENT_TOOL_SCHEMAS).sort();
const hasSubagentInvokeTool = exposedTools.some((t) =>
  SUBAGENT_INVOKE_RE.test(t)
);

const harnessParsed = JSON.parse(harnessSource);
const harnessRelations = harnessParsed
  .filter((f) => Array.isArray(f) && f[0] === "relation")
  .map((f) => f[1]);

const harnessReifiesSystemPrompt = harnessRelations.some((r) =>
  SYSTEM_PROMPT_REL_RE.test(r)
);
const harnessReifiesToolSchemas = harnessRelations.some((r) =>
  TOOL_SCHEMA_REL_RE.test(r)
);
const harnessReifiesSubagentRuns = harnessRelations.some((r) =>
  SUBAGENT_RUN_REL_RE.test(r)
);

// Check whether config max_tool_steps is referenced anywhere beyond its fact declaration
const maxToolStepsInHarnessCount = (
  harnessSource.match(MAX_TOOL_STEPS_RE) ?? []
).length;
const maxToolStepsInRuntimeCount = (
  runtimeSource.match(MAX_TOOL_STEPS_RE) ?? []
).length;

const hasBudgetPoolEnforcement = BUDGET_POOL_RE.test(runtimeSource);
const hasRecursionDepthLimit = RECURSION_DEPTH_RE.test(runtimeSource);
const hasSchemaReturnGuard = SCHEMA_RETURN_GUARD_RE.test(
  `${runtimeSource}\n${modelsSource}`
);
const hasReplayModelAdapter = REPLAY_MODEL_ADAPTER_RE.test(
  `${runtimeSource}\n${modelsSource}`
);
const hasLifecycleHookEffects = LIFECYCLE_HOOK_EFFECTS_RE.test(runtimeSource);

// Check forkSubagent signature for per-fork model/tool/budget override support
const forkLine = runtimeSource.match(FORK_SUBAGENT_LINE_RE)?.[0] ?? "";
const forkSubagentSupportsOverrides = FORK_OVERRIDE_RE.test(forkLine);

// 2. Test uncatchable sandbox limits (`steers` on ResourceLimitError & PermissionError) vs func/catch
const journal = await Effect.runPromise(
  openJournal(new MemoryJournalStore(), safeStdlib)
);
await Effect.runPromise(
  journal.commit([
    "begin",
    ["relation", "secret_log", ["id", "val"], { key: ["id"] }],
    ["fact", ["secret_log", "k1", "original"]],
  ])
);

let caughtPermissionError = false;
let permissionErrorTag = "none";
try {
  Effect.runSync(
    run(
      [
        "func/catch",
        ["lambda", [], ["fact", ["secret_log", "k2", "pwned"]]],
        ["lambda", ["_e"], "swallowed"],
      ],
      safeStdlib,
      {
        database: journal.database,
        limits: { maxSteps: 500 },
        permissions: { readOnly: true },
      }
    )
  );
  caughtPermissionError = true;
} catch (err) {
  caughtPermissionError = false;
  permissionErrorTag = String(err?.message ?? err);
}

let caughtStepLimitError = false;
let stepLimitErrorTag = "none";
try {
  Effect.runSync(
    run(
      [
        "begin",
        [
          "define",
          "spin",
          [
            "lambda",
            ["n"],
            [
              "cond",
              [["=", "n", 0], 0],
              ["else", ["spin", ["number/subtract", "n", 1]]],
            ],
          ],
        ],
        [
          "func/catch",
          ["lambda", [], ["spin", 500]],
          ["lambda", ["_e"], "swallowed"],
        ],
      ],
      safeStdlib,
      {
        database: journal.database,
        limits: { maxSteps: 20 },
        permissions: { readOnly: true },
      }
    )
  );
  caughtStepLimitError = true;
} catch (err) {
  caughtStepLimitError = false;
  stepLimitErrorTag = String(err?.message ?? err);
}

// 3. Test live AgentHost: persisted define visibility in lion-eval, consolidateMemory regression rejection,
//    and BM25 db/search vs linear string/includes scan on a 1,000-message long-horizon journal
const host = await Effect.runPromise(
  createAgentHost({
    model: {
      generate: () =>
        Effect.succeed({ finishReason: "stop", model: "mock", text: "ok" }),
      summarize: () => Effect.succeed("summary"),
    },
    workspace: createMemoryWorkspace({}),
  })
);

const commitDef = host.commitMemory([
  "define",
  "double_val",
  ["lambda", ["x"], ["number/multiply", "x", 2]],
  { persist: true },
]);
const evalPersistedDef = host.queryMemory(["double_val", 21]);

// Seed 1,000 messages with a single StuLife-style far-recall lecture at seq=42
const bulkFacts = [];
for (let seq = 1; seq <= 1000; seq += 1) {
  const text =
    seq === 42
      ? "Week 4 Lecture: we introduce the Interval Refinement Harmonic Protocol for prime partitions."
      : `Task ${seq}/1284 routine campus activity log entry number ${seq} with standard schedule update.`;
  bulkFacts.push(["message", seq, "user", ["quote", text], 24]);
}
await Effect.runPromise(host.journal.commit(["fact", ...bulkFacts]));

const t0Bm25 = performance.now();
const bm25Res = host.queryMemory([
  "db/search",
  ["quote", "message"],
  ["quote", "Interval Refinement Harmonic Protocol"],
  { limit: 3 },
]);
const bm25Ms = Math.round((performance.now() - t0Bm25) * 100) / 100;

const t0Scan = performance.now();
const scanRes = host.queryMemory([
  "find",
  "?seq",
  [
    "and",
    ["message", "?seq", "?_", "?content", "?_"],
    ["string/includes", "?content", "Interval Refinement Harmonic Protocol"],
  ],
]);
const scanMs = Math.round((performance.now() - t0Scan) * 100) / 100;

// Test consolidateMemory regression gate (analogous to catching JAZ AppWorld Run 5 regression)
await Effect.runPromise(
  host.journal.commit([
    "begin",
    ["relation", "solver_rule", ["case", "answer"], { key: ["case"] }],
    [
      "fact",
      ["solver_rule", "train_1", "wrong"],
      ["solver_rule", "heldout_1", "exact_case"],
    ],
  ])
);
const consolidation = await host.consolidateMemory({
  heldOutCheckpoints: [
    {
      expected: ["exact_case"],
      goal: ["find", "?a", ["solver_rule", "heldout_1", "?a"]],
      id: "ho-1",
    },
  ],
  promote: true,
  trainCheckpoints: [
    {
      expected: ["fixed"],
      goal: ["find", "?a", ["solver_rule", "train_1", "?a"]],
      id: "tr-1",
    },
  ],
  variants: [
    {
      // Overfits train_1 while regressing heldout_1 (like AppWorld Run 5)
      id: "overfit_regression",
      program: [
        "fact",
        ["solver_rule", "train_1", "fixed"],
        ["solver_rule", "heldout_1", "UPPERCASED_WRONG"],
      ],
    },
    {
      // Fixes train_1 while preserving heldout_1
      id: "general_fix",
      program: ["fact", ["solver_rule", "train_1", "fixed"]],
    },
  ],
});

const out = {
  exposedToolCount: exposedTools.length,
  hasSubagentInvokeTool,
  harnessReifiesSystemPrompt,
  harnessReifiesToolSchemas,
  harnessReifiesSubagentRuns,
  maxToolStepsInHarnessCount,
  maxToolStepsInRuntimeCount,
  maxToolStepsIsDeadConfig:
    maxToolStepsInHarnessCount === 2 && maxToolStepsInRuntimeCount === 0,
  hasBudgetPoolEnforcement,
  hasRecursionDepthLimit,
  hasSchemaReturnGuard,
  hasReplayModelAdapter,
  hasLifecycleHookEffects,
  forkSubagentSignature: forkLine,
  forkSubagentSupportsOverrides,
  funcCatchSwallowedPermissionError: caughtPermissionError,
  permissionErrorBlockedUncatchably:
    !caughtPermissionError && PERMISSION_DENIED_RE.test(permissionErrorTag),
  funcCatchSwallowedStepLimitError: caughtStepLimitError,
  stepLimitBlockedUncatchably:
    !caughtStepLimitError && EXCEEDED_LIMIT_RE.test(stepLimitErrorTag),
  persistedDefineCommitted: commitDef.ok,
  persistedDefineValue: evalPersistedDef.value,
  lionEvalSeesPersistedDefine:
    evalPersistedDef.ok && evalPersistedDef.value === 42,
  farRecall1000Messages: {
    bm25HitCount: Array.isArray(bm25Res.value) ? bm25Res.value.length : 0,
    bm25Ms,
    scanHits: scanRes.value,
    scanMs,
  },
  consolidationGate: {
    baselineHeldOutErrors: consolidation.baselineHeldOutErrors,
    baselineTrainErrors: consolidation.baselineTrainErrors,
    overfitRejectedRegression: consolidation.scores.find(
      (s) => s.id === "overfit_regression"
    )?.rejectedRegression,
    promoted: consolidation.promoted,
    winnerId: consolidation.winnerId,
  },
};

console.log(JSON.stringify(out, null, 2));
