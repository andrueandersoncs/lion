#!/usr/bin/env bun
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isCatchable } from "@lionlang/core/errors/evaluation";
import { run } from "@lionlang/core/evaluation/evaluate";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";
import {
  BlackboardWriteConflictError,
  BudgetPoolExhaustedError,
  composeHookEffects,
  createBudgetPool,
  ModelPricingUnavailableError,
  RecursionLimitError,
  ReturnValueConflictError,
  renderStructuredInput,
} from "../../../packages/agent/src/governance.ts";
import {
  AGENT_TOOL_SCHEMAS,
  createRecordingModelAdapter,
  createReplayModelAdapter,
  ReplayDriftError,
} from "../../../packages/agent/src/models.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
  makeAgentBindings,
} from "../../../packages/agent/src/runtime.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const runtimeSrc = readFileSync(
  resolve(ROOT, "packages/agent/src/runtime.ts"),
  "utf8"
);
const harnessSrc = readFileSync(
  resolve(ROOT, "packages/agent/src/harness.json"),
  "utf8"
);
const MAX_TOOL_STEPS_RE = /max_tool_steps/g;

// 1. BudgetPool + fail-closed pricing + uncatchable steers
const unpricedPool = createBudgetPool({ maxCostUsd: 0.01 });
let failClosedUnknownPricing = false;
try {
  unpricedPool.checkBeforeCall({ pricingKnown: false });
} catch (err) {
  failClosedUnknownPricing =
    err instanceof ModelPricingUnavailableError && !isCatchable(err);
}

const sharedPool = createBudgetPool({ maxCalls: 1 });
sharedPool.recordCall({});
let budgetExhaustedUncatchable = false;
try {
  sharedPool.checkBeforeCall({ pricingKnown: true });
} catch (err) {
  budgetExhaustedUncatchable =
    err instanceof BudgetPoolExhaustedError && !isCatchable(err);
}

// 2. Composable order-independent hooks + conflict detection
const hFwd = composeHookEffects("LLMQueryEnter", [
  { content: "a", kind: "add-tail-message" },
  { fatal: true, kind: "abort", reason: "cap" },
]);
const hRev = composeHookEffects("LLMQueryEnter", [
  { fatal: true, kind: "abort", reason: "cap" },
  { content: "a", kind: "add-tail-message" },
]);
const hooksOrderIndependent = JSON.stringify(hFwd) === JSON.stringify(hRev);
let returnConflictCaught = false;
try {
  composeHookEffects("LLMQueryEnter", [
    { kind: "supply-llm-response", response: { text: "a" } },
    { kind: "supply-llm-response", response: { text: "b" } },
  ]);
} catch (err) {
  returnConflictCaught = err instanceof ReturnValueConflictError;
}
let blackboardConflictCaught = false;
try {
  composeHookEffects("LLMQueryEnter", [
    { key: "k", kind: "blackboard-write", value: 1 },
    { key: "k", kind: "blackboard-write", value: 2 },
  ]);
} catch (err) {
  blackboardConflictCaught = err instanceof BlackboardWriteConflictError;
}

// 3. Reified prompt/tool_schema/turn_history + redacted renderStructuredInput + active max_tool_steps
const rendered = renderStructuredInput({
  API_KEY: "super-secret-value",
  ok: "visible",
});
const structuredInputRedacted =
  rendered.includes("[REDACTED]") && !rendered.includes("super-secret-value");

let loopCalls = 0;
const host = await Effect.runPromise(
  createAgentHost({
    maxDepth: 1,
    maxToolSteps: 1,
    model: {
      generate: (req) =>
        Effect.sync(() => {
          loopCalls += 1;
          const last = req.messages.at(-1);
          if (last?.role === "user" && last.content === "check-tools") {
            return {
              toolCalls: [
                { args: { path: "a.txt" }, id: "t1", tool: "read-file" },
              ],
            };
          }
          if (last?.role === "tool" && loopCalls === 2) {
            return {
              toolCalls: [
                { args: { path: "a.txt" }, id: "t2", tool: "read-file" },
              ],
            };
          }
          return { text: "ok" };
        }),
      summarize: () => Effect.succeed("sum"),
    },
    systemPrompt: "Verbatim prompt v0",
    workspace: createMemoryWorkspace({ "a.txt": "hello" }),
  })
);
const toolTurn = await host.submitUserMessage("check-tools");
const maxToolStepsEnforced = toolTurn.unsafeTools.some((u) =>
  u.reason.includes("max_tool_steps")
);
const reifiedPromptVisible =
  host.queryMemory(["find", "?c", ["system_prompt", 0, "?c"]]).value?.[0] ===
  "Verbatim prompt v0";
const reifiedToolSchemasCount =
  host.queryMemory(["find", "?n", ["tool_schema", "?n", "?_", "?_"]]).value
    ?.length ?? 0;
const turnHistoryCount =
  host.queryMemory(["query", ["turn_history", "?s", "?r", "?c", "?t", "?tc"]])
    .value?.length ?? 0;

// 4. Recursive subagent-invoke + outer agent/invoke + RecursionLimit + subagent_run
const outerSub = await Effect.runPromise(
  run(
    [
      "agent/invoke",
      {
        includeTrajectory: true,
        task: "child-ok",
      },
    ],
    { ...stdlib, ...makeAgentBindings(host) }
  )
);
const subagentRunRows =
  host.queryMemory([
    "query",
    ["subagent_run", "?id", "?p", "?d", "?st", "?m", "?sum", "?tr"],
  ]).value?.length ?? 0;
const { host: depth1 } = await host.forkSubagent({ maxDepth: 1, name: "d1" });
let recursionLimitUncatchable = false;
try {
  await depth1.invokeSubagent({ task: "too-deep" });
} catch (err) {
  recursionLimitUncatchable =
    err instanceof RecursionLimitError && !isCatchable(err);
}

// 5. Return schema validation + rejectFinishOnUnobservedOutput
let schemaCalls = 0;
const schemaHost = await Effect.runPromise(
  createAgentHost({
    maxReturnValidationRetries: 2,
    model: {
      generate: () => {
        schemaCalls += 1;
        return Effect.succeed({
          text: schemaCalls === 1 ? "bad" : JSON.stringify({ ok: true }),
        });
      },
      summarize: () => Effect.succeed("sum"),
    },
    rejectFinishOnUnobservedOutput: true,
    returnSchema: { ok: "value/boolean?" },
    workspace: createMemoryWorkspace(),
  })
);
const schemaTurn = await schemaHost.submitUserMessage("need json");
const schemaGuardRecovered =
  schemaCalls === 2 &&
  schemaTurn.assistantMessages.at(-1)?.content === '{"ok":true}';

// 6. Guarded metaOptimize rejecting held-out regression
const metaPool = createBudgetPool({ maxCalls: 20 });
const metaHost = await Effect.runPromise(
  createAgentHost({
    budgetPool: metaPool,
    model: {
      generate: () => Effect.succeed({ text: "ok" }),
      summarize: () => Effect.succeed("sum"),
    },
    systemPrompt: "BASE",
    workspace: createMemoryWorkspace(),
  })
);
const metaSolver = {
  generate: (req) =>
    Effect.sync(() => {
      const user =
        req.messages.filter((m) => m.role === "user").at(-1)?.content ?? "";
      const tool = req.messages.filter((m) => m.role === "tool").at(-1);
      if (tool === undefined) {
        return {
          toolCalls: [
            {
              args: {
                programJson: JSON.stringify([
                  "query",
                  ["system_prompt", "?e", "?c"],
                  { limit: 1, order: "-e" },
                ]),
              },
              id: "m1",
              tool: "lion-eval",
            },
          ],
        };
      }
      if (tool.content.includes("BAD")) {
        return { text: user.includes("TRAIN") ? "PASS" : "FAIL" };
      }
      if (tool.content.includes("GOOD")) {
        return { text: "PASS" };
      }
      return { text: user.includes("TRAIN") ? "FAIL" : "PASS" };
    }),
  summarize: () => Effect.succeed("sum"),
};
const metaRes = await metaHost.metaOptimize({
  budgetPool: metaPool,
  heldOutTasks: [
    {
      evaluate: (r) => ({ passed: r.answer === "PASS" }),
      id: "h1",
      task: "HELD",
    },
  ],
  maxIterations: 2,
  promote: true,
  proposeCandidate: ({ iteration }) =>
    iteration === 1
      ? { id: "bad-overfit", prompt: "BAD" }
      : { id: "good-gen", prompt: "GOOD" },
  solverModel: metaSolver,
  trainTasks: [
    {
      evaluate: (r) => ({ passed: r.answer === "PASS" }),
      id: "t1",
      task: "TRAIN",
    },
  ],
});
const metaRejectedOverfitAndPromoted =
  metaRes.iterations[0]?.rejectedRegression === true &&
  metaRes.winningId === "good-gen" &&
  metaRes.promoted === true;

// 7. Prefix-resumable replay adapter + drift detection + ATIF export
const rec = createRecordingModelAdapter({
  generate: () => Effect.succeed({ text: "recorded-reply" }),
  summarize: () => Effect.succeed("sum"),
});
const recHost = await Effect.runPromise(
  createAgentHost({ model: rec, workspace: createMemoryWorkspace() })
);
await recHost.submitUserMessage("hello");
const replay = createReplayModelAdapter({
  turns: rec.getRecordedTurns(),
});
const repHost = await Effect.runPromise(
  createAgentHost({ model: replay, workspace: createMemoryWorkspace() })
);
const repTurn = await repHost.submitUserMessage("hello");
const driftReplay = createReplayModelAdapter({
  onDrift: "error",
  turns: rec.getRecordedTurns(),
});
const driftHost = await Effect.runPromise(
  createAgentHost({ model: driftReplay, workspace: createMemoryWorkspace() })
);
let replayDriftDetected = false;
try {
  await driftHost.submitUserMessage("different-input");
} catch (err) {
  replayDriftDetected = err instanceof ReplayDriftError && !isCatchable(err);
}
const atifExport = recHost.exportAtif();

const result = {
  atifSchemaVersion: atifExport.schemaVersion,
  blackboardConflictCaught,
  budgetExhaustedUncatchable,
  contractVerified: host.verifyContract(),
  exposedToolCount: Object.keys(AGENT_TOOL_SCHEMAS).length,
  failClosedUnknownPricing,
  harnessHasReifiedRelations:
    harnessSrc.includes("system_prompt") &&
    harnessSrc.includes("tool_schema") &&
    harnessSrc.includes("subagent_run") &&
    harnessSrc.includes("turn_history"),
  hooksOrderIndependent,
  maxToolStepsEnforced,
  maxToolStepsInRuntimeCount: (runtimeSrc.match(MAX_TOOL_STEPS_RE) ?? [])
    .length,
  metaRejectedOverfitAndPromoted,
  outerAgentInvokeOk:
    outerSub.ok && (outerSub.trajectory?.messages.length ?? 0) > 0,
  recursionLimitUncatchable,
  reifiedPromptVisible,
  reifiedToolSchemasCount,
  replayDriftDetected,
  replayPrefixSucceeded:
    repTurn.assistantMessages[0]?.content === "recorded-reply" &&
    replay.getStats().replayedSteps === 1,
  returnConflictCaught,
  schemaGuardRecovered,
  structuredInputRedacted,
  subagentRunRows,
  turnHistoryCount,
};

console.log(JSON.stringify(result, null, 2));
