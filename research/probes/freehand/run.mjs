import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect } from "effect";
import {
  AGENT_TOOL_SCHEMAS,
  resolveAgentModelFromEnv,
  toModelPrompt,
} from "../../../packages/agent/src/models.ts";
import {
  AGENT_HARNESS_PROGRAM,
  createAgentHost,
  createMemoryWorkspace,
} from "../../../packages/agent/src/runtime.ts";

const SHELL_TOOL_RE = /bash|shell|exec|command/i;
const METER_TEXT_RE = /\[harness\]|cached|elapsed|tokens/i;

const root = resolve(import.meta.dirname, "../../..");
const runtimeSource = readFileSync(
  resolve(root, "packages/agent/src/runtime.ts"),
  "utf8"
);
const modelsSource = readFileSync(
  resolve(root, "packages/agent/src/models.ts"),
  "utf8"
);
const harnessSource = readFileSync(
  resolve(root, "packages/agent/src/harness.json"),
  "utf8"
);

// 1. Audit AGENT_TOOL_SCHEMAS vs runTool cases
const exposedSchemaTools = Object.keys(AGENT_TOOL_SCHEMAS).sort();
const runToolBlockMatch = runtimeSource.match(
  /const runTool = [\s\S]*?default:\s*return Effect\.fail/
);
const runToolBlock = runToolBlockMatch ? runToolBlockMatch[0] : "";
const implementedRunTools = Array.from(
  runToolBlock.matchAll(/case "([^"]+)":/g),
  (m) => m[1]
).sort();
const unexposedImplementedTools = implementedRunTools.filter(
  (t) => !exposedSchemaTools.includes(t)
);

const hasShellToolInSchemas = exposedSchemaTools.some((t) =>
  SHELL_TOOL_RE.test(t)
);
const hasShellToolInRuntime = implementedRunTools.some((t) =>
  SHELL_TOOL_RE.test(t)
);
const hasLionEvalTool = implementedRunTools.includes("lion-eval");
const hasTimeoutParamInSchemas = /timeout/i.test(
  modelsSource.slice(
    modelsSource.indexOf("export const AGENT_TOOL_SCHEMAS"),
    modelsSource.indexOf("export interface ToModelMessagesOptions")
  )
);

// 2. Audit default systemPrompt, compaction defaults, and meter visibility
const resolvedSubq = resolveAgentModelFromEnv({ SUBQ_API_KEY: "test-key" });
const resolvedFw = resolveAgentModelFromEnv({ FIREWORKS_API_KEY: "test-key" });
const defaultSystemPromptPassedByResolve = /systemPrompt\s*:/.test(
  modelsSource.slice(
    modelsSource.indexOf("export const resolveAgentModelFromEnv")
  )
);

// 3. Live AgentHost probe: meter visibility, threshold compaction, sandbox, truncation, refinement
const capturedRequests = [];
let callCount = 0;
const fakeModel = {
  generate: (req) => {
    callCount += 1;
    capturedRequests.push(req);
    const prompt = toModelPrompt(req, { provider: "subq" });
    const serialized = JSON.stringify(prompt);
    if (callCount === 1) {
      return Effect.succeed({
        finishReason: "tool-calls",
        model: "subq-savant-1.4",
        toolCalls: [
          {
            args: { path: "../secret.txt" },
            id: "call_blocked_1",
            tool: "read-file",
          },
          {
            args: { path: "big.log" },
            id: "call_ok_1",
            tool: "read-file",
          },
        ],
        usage: {
          cachedTokens: 0,
          completionTokens: 40,
          promptTokens: 1200,
          reasoningTokens: 20,
        },
      });
    }
    return Effect.succeed({
      finishReason: "stop",
      model: "subq-savant-1.4",
      text: `Done. saw_meter=${METER_TEXT_RE.test(serialized)}`,
      usage: {
        cachedTokens: 900,
        completionTokens: 25,
        promptTokens: 1500,
        reasoningTokens: 10,
      },
    });
  },
  summarize: () => Effect.succeed("Compacted summary."),
};

const bigLog = `HEAD_MARKER_${"A".repeat(3000)}_MID_${"B".repeat(3000)}_TAIL_EXIT_CODE_42`;
const host = await Effect.runPromise(
  createAgentHost({
    compactThreshold: 256_000,
    maxToolOutputChars: 500,
    model: fakeModel,
    workspace: createMemoryWorkspace({
      "big.log": bigLog,
    }),
  })
);

const turn = await host.submitUserMessage(
  "Read big.log and check ../secret.txt"
);
const usageSummary = host.getUsageSummary();
const secondReqPrompt = toModelPrompt(capturedRequests[1], {
  provider: "subq",
});
const secondPromptJson = JSON.stringify(secondReqPrompt);
const meterInjectedIntoPrompt =
  secondPromptJson.includes("prompt_tokens") ||
  secondPromptJson.includes("cached_tokens") ||
  secondPromptJson.includes("1200") ||
  /\[harness\]/.test(secondPromptJson);

// Check whether capToolOutput preserves tail or does blunt prefix slicing
const capResult = host.queryMemory([
  "find",
  "?c",
  ["and", ["tool_result", "call_ok_1", "?_", "?_", "?_", "?c"]],
]);
const storedToolText =
  capResult.ok && Array.isArray(capResult.value)
    ? String(capResult.value[0] ?? "")
    : "";
const bigLogToolPreservesTail = storedToolText.includes("TAIL_EXIT_CODE_42");

// Check read-only sandbox on queryMemory
const rogueWrite = host.queryMemory([
  "fact",
  ["agent_note", "rogue-fh", "sec", "bypass"],
]);
const queryMemoryBlocksWrites = !rogueWrite.ok;

// Check declarative curation relations in harness.json
const harnessHasCurationRelations =
  harnessSource.includes("context_omit") ||
  harnessSource.includes("context_replace") ||
  harnessSource.includes("context_mask");
const harnessForcesThresholdCompactionBeforeInfer =
  harnessSource.includes('"needs_compaction"') &&
  harnessSource.includes('"assert": "none"');

// Check formal refinement contract
const contract = host.verifyContract();

// Check capToolOutput implementation directly for middle truncation
const capMatch = runtimeSource.match(
  /const capToolOutput = [\s\S]*?return[\s\S]*?;\s*\};/
);
const capToolOutputDoesMiddleTruncation = capMatch
  ? /tail|middle|slice\(-/i.test(capMatch[0])
  : false;
const readFileOutputUncapped = storedToolText.length > 500;

console.log(
  JSON.stringify(
    {
      bigLogToolPreservesTail,
      capToolOutputDoesMiddleTruncation,
      contractRefines: contract.refines,
      contractValid: contract.valid,
      defaultCompactThresholdFireworks: resolvedFw.compactThreshold,
      defaultCompactThresholdSubq: resolvedSubq.compactThreshold,
      defaultSystemPromptPassedByResolve,
      exposedSchemaToolCount: exposedSchemaTools.length,
      exposedSchemaTools,
      harnessForcesThresholdCompactionBeforeInfer,
      harnessHasCurationRelations,
      harnessProgramForms: AGENT_HARNESS_PROGRAM.length,
      hasLionEvalTool,
      hasShellToolInRuntime,
      hasShellToolInSchemas,
      hasTimeoutParamInSchemas,
      implementedRunToolCount: implementedRunTools.length,
      implementedRunTools,
      maxToolOutputCharsConfigured: 500,
      meterInjectedIntoPrompt,
      policyBlockedUnsafeCalls: turn.unsafeTools.map((u) => u.id),
      queryMemoryBlocksWrites,
      readFileOutputUncapped,
      storedToolTextLength: storedToolText.length,
      unexposedImplementedToolCount: unexposedImplementedTools.length,
      unexposedImplementedTools,
      usageSummary,
    },
    null,
    2
  )
);
