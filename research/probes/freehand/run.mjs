import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect } from "effect";
import { selectAgySessionAction } from "../../../packages/agent/src/agy-session-kernel.ts";
import {
  CLAUDE_CODE_PRICING_PER_MILLION,
  normalizeClaudeCodeStreamEvent,
} from "../../../packages/agent/src/claude-code.ts";
import { DEFAULT_TOOL_CATALOG } from "../../../packages/agent/src/context-helpers.ts";
import {
  computeUsageCostUsd,
  createBudgetPool,
} from "../../../packages/agent/src/governance.ts";
import {
  AGENT_TIER_PROFILES,
  AGENT_TOOL_SCHEMAS,
  buildAgentToolSchemas,
  DEFAULT_AGENT_SYSTEM_PROMPT,
  SHELL_EXEC_TOOL_SCHEMA,
} from "../../../packages/agent/src/models.ts";
import { computeResourceMeter } from "../../../packages/agent/src/protocol-and-consolidation.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
  filterShellEnv,
} from "../../../packages/agent/src/runtime.ts";
import { resolveOsSandboxSpawnArgs } from "../../../packages/agent/src/runtime-helpers.ts";
import {
  evaluateTostEquivalence,
  hierarchicalClusterBootstrap,
  holmBonferroniAdjust,
  pairedInteractionDiD,
  pairedSignFlipPermutation,
  stratifiedCompare,
  wilcoxonSignedRank,
} from "../../../packages/metrics/src/harness-stats.ts";
import { emitOrSnapshot, probeHeader } from "../safe-runner.mjs";

const README_TOOLS_COUNT_RE =
  /all\s+(\d+)\s+always-available\s+in-memory\s+tools/i;
const IMAGE_SUPPORT_RE =
  /input_image|image_url|context_attach_media|type:\s*["']image["']/i;
const CACHE_WRITE_RE = /cacheWrite|cache_write/i;
const BREAKEVEN_RE = /breakeven|breakEven|cacheBreakEven/i;
const LEAVE_ONE_OUT_RE = /leaveOneOut|leave_one_out|leaveOneBenchmarkOut/i;
const STRONGEST_BASELINE_RE =
  /strongestBaseline|strongest_baseline|adversarialBaseline/i;
const NORMALIZED_RUNTIME_RE =
  /normalizeRuntime|normalizedRuntime|rhoApi|rhoExec|intervalUnion/i;
const LOCKSTEP_RUNNER_RE = /lockstep|runLockstep/i;
const SHELL_IMPORT_RE = /node:child_process|child_process/;
const CORE_IO_IMPORT_RE =
  /node:child_process|child_process|node:fs|node:net|node:http|node:https/;
const WHITESPACE_SPLIT_RE = /\s+/;
const ULTRA_MINIMAL_KEYS = new Set([
  "context-curate",
  "lion-eval",
  "subagent-invoke",
]);

const root = resolve(import.meta.dirname, "../../..");
const header = probeHeader(root, {
  day: "2026-12-09",
  title: "Freehand live Lion host audit",
});

const agentSrcDir = resolve(root, "packages/agent/src");
const agentReadme = readFileSync(
  resolve(root, "packages/agent/README.md"),
  "utf8"
);
const modelsSource = readFileSync(resolve(agentSrcDir, "models.ts"), "utf8");
const modelHelpersSource = readFileSync(
  resolve(agentSrcDir, "model-helpers.ts"),
  "utf8"
);
const runtimeSource = readFileSync(resolve(agentSrcDir, "runtime.ts"), "utf8");
const dogfoodRunnerSource = readFileSync(
  resolve(agentSrcDir, "dogfood-runner.ts"),
  "utf8"
);
const harnessSource = readFileSync(
  resolve(agentSrcDir, "harness.json"),
  "utf8"
);
const runtimeHelpersSource = readFileSync(
  resolve(agentSrcDir, "runtime-helpers.ts"),
  "utf8"
);
const protocolSource = readFileSync(
  resolve(agentSrcDir, "protocol-and-consolidation.ts"),
  "utf8"
);
const toolStatusSource = readFileSync(
  resolve(agentSrcDir, "tool-and-status-helpers.ts"),
  "utf8"
);
const metricsStatsSource = readFileSync(
  resolve(root, "packages/metrics/src/harness-stats.ts"),
  "utf8"
);
const corePkgJson = JSON.parse(
  readFileSync(resolve(root, "packages/core/package.json"), "utf8")
);

// 1. Tool surface, Agy tier-routing, & static prefix token audit
const exposedInMemoryToolCount = Object.keys(AGENT_TOOL_SCHEMAS).length;
const guidedWithShellToolCount = Object.keys(
  buildAgentToolSchemas({ enableShellExec: true, tier: "guided-scaffold" })
).length;
const frontierMinimalToolCount = Object.keys(
  buildAgentToolSchemas({ enableShellExec: false, tier: "frontier-minimal" })
).length;
const frontierMinimalWithShellToolCount = Object.keys(
  buildAgentToolSchemas({ enableShellExec: true, tier: "frontier-minimal" })
).length;

const readmeMatch = README_TOOLS_COUNT_RE.exec(agentReadme);
const readmeClaimedInMemoryToolCount = readmeMatch ? Number(readmeMatch[1]) : 0;
const readmeToolCountDrift =
  exposedInMemoryToolCount - readmeClaimedInMemoryToolCount;

const defaultSystemPromptWords =
  DEFAULT_AGENT_SYSTEM_PROMPT.trim().split(WHITESPACE_SPLIT_RE).length;
const defaultSystemPromptTokens = Math.ceil(
  DEFAULT_AGENT_SYSTEM_PROMPT.length / 4
);

const shellCatalogEntry = {
  description:
    "Execute a shell command inside the configured policy-gated sandbox with a workload-matched timeout_s.",
  name: "shell-exec",
  parametersJson: '{"command":"string","timeout_s":"int|null"}',
};
const fullCatalogJson = JSON.stringify([
  ...DEFAULT_TOOL_CATALOG,
  shellCatalogEntry,
]);
const frontierMinimalKeys = new Set(
  Object.keys(
    buildAgentToolSchemas({ enableShellExec: false, tier: "frontier-minimal" })
  )
);
const frontierCatalogJson = JSON.stringify([
  ...DEFAULT_TOOL_CATALOG.filter((e) => frontierMinimalKeys.has(e.name)),
  shellCatalogEntry,
]);
const ultraMinimalCatalogJson = JSON.stringify([
  ...DEFAULT_TOOL_CATALOG.filter((e) => ULTRA_MINIMAL_KEYS.has(e.name)),
  shellCatalogEntry,
]);

const guidedPrefixTokens =
  defaultSystemPromptTokens + Math.ceil(fullCatalogJson.length / 4);
const frontierMinimalPrefixTokens =
  defaultSystemPromptTokens + Math.ceil(frontierCatalogJson.length / 4);
const ultraMinimalPrefixTokens =
  defaultSystemPromptTokens + Math.ceil(ultraMinimalCatalogJson.length / 4);
const hasFrontierShellMinimalProfile = Object.hasOwn(
  AGENT_TIER_PROFILES,
  "frontier-shell-minimal"
);

const agyAdapterIdx = modelsSource.indexOf(
  "export const createAgyModelAdapter"
);
const agyAdapterBody =
  agyAdapterIdx >= 0 ? modelsSource.slice(agyAdapterIdx) : "";
const agyAdapterIgnoresTierOption =
  agyAdapterBody.length > 0 &&
  !agyAdapterBody.includes("options.tier") &&
  !agyAdapterBody.includes("buildAgentToolSchemas");
const agyAdapterIgnoresAllowedBlockedTools =
  agyAdapterBody.length > 0 &&
  !agyAdapterBody.includes("allowedTools") &&
  !agyAdapterBody.includes("blockedTools");
const persistentSessionIgnoresReplaceCuration =
  selectAgySessionAction(true, true, 10, 10, true) === "continue";

// 2. Live multi-provider cache-hit >100%, cost underbilling, & cache-write drop audit
const opusPricing = { cachedInput: 0.2, input: 4.0, output: 20.0 };
const exclusiveUsageSample = {
  cachedTokens: 782_916,
  calls: 7,
  completionTokens: 13_117,
  promptTokens: 203_618,
  reasoningTokens: 0,
};

let stepCount = 0;
const fakeModel = {
  generate: () => {
    stepCount += 1;
    if (stepCount === 1) {
      return Effect.succeed({
        finishReason: "tool-calls",
        model: "subq-savant-1.4",
        toolCalls: [
          {
            args: { path: "../secret.txt" },
            id: "call_blocked_1",
            tool: "read-file",
          },
          { args: { path: "big.log" }, id: "call_ok_1", tool: "read-file" },
        ],
        usage: {
          cachedTokens: 0,
          completionTokens: 30,
          promptTokens: 1200,
          reasoningTokens: 10,
        },
      });
    }
    return Effect.succeed({
      finishReason: "stop",
      model: "subq-savant-1.4",
      text: "Completed audit.",
      usage: {
        cachedTokens: 900,
        completionTokens: 20,
        promptTokens: 1400,
        reasoningTokens: 5,
      },
    });
  },
  summarize: () => Effect.succeed("Compacted."),
};

const bigLog = `HEAD_MARKER_${"A".repeat(3000)}_MID_${"B".repeat(3000)}_TAIL_EXIT_CODE_42`;
const host = await Effect.runPromise(
  createAgentHost({
    autoCompactMode: "overflow_only",
    compactThreshold: 256_000,
    contextWindow: 1_000_000,
    maxToolOutputChars: 500,
    model: fakeModel,
    workspace: createMemoryWorkspace({ "big.log": bigLog }),
  })
);
const turn = await host.submitUserMessage(
  "Read big.log and test ../secret.txt"
);

const meterUnderExclusiveUsage = computeResourceMeter({
  contextWindow: 1_000_000,
  journal: host.journal,
  nowMs: () => 180_000,
  pricingPerMillionTokens: opusPricing,
  startedAtMs: 0,
  usage: exclusiveUsageSample,
});

const budgetPool = createBudgetPool({ maxCostUsd: 10 });
const computedPoolCost = computeUsageCostUsd(
  {
    cachedTokens: exclusiveUsageSample.cachedTokens,
    completionTokens: exclusiveUsageSample.completionTokens,
    promptTokens: exclusiveUsageSample.promptTokens,
  },
  opusPricing
);
budgetPool.recordCall({
  costUsd: computedPoolCost,
  usage: {
    cachedTokens: exclusiveUsageSample.cachedTokens,
    completionTokens: exclusiveUsageSample.completionTokens,
    promptTokens: exclusiveUsageSample.promptTokens,
  },
});
const poolSnap = budgetPool.getSnapshot();

const expectedExclusiveCostUsd =
  Math.round(
    ((exclusiveUsageSample.promptTokens * opusPricing.input +
      exclusiveUsageSample.cachedTokens * opusPricing.cachedInput +
      exclusiveUsageSample.completionTokens * opusPricing.output) /
      1_000_000) *
      10_000
  ) / 10_000;
const reportedMeterCostUsd = meterUnderExclusiveUsage.costUsd ?? 0;
const reportedPoolCostUsd = Math.round(poolSnap.usedCostUsd * 10_000) / 10_000;
const underbilledCostUsd =
  Math.round((expectedExclusiveCostUsd - reportedMeterCostUsd) * 10_000) /
  10_000;
const underbilledPercent =
  Math.round((underbilledCostUsd / expectedExclusiveCostUsd) * 1000) / 10;

const claudeNorm = normalizeClaudeCodeStreamEvent({
  duration_ms: 1500,
  is_error: false,
  result: "ok",
  session_id: "sess-1",
  type: "result",
  usage: {
    cache_creation_input_tokens: 20_000,
    cache_read_input_tokens: 50_000,
    input_tokens: 1000,
    output_tokens: 500,
  },
});
const claudeNormUsage = claudeNorm?.result?.usage ?? {};
const claudeNormalizerDropsCacheWrite =
  claudeNormUsage.input_tokens === 71_000 &&
  !("cache_write_tokens" in claudeNormUsage) &&
  !("cache_creation_input_tokens" in claudeNormUsage);
const claudePricingHasCacheWrite = Object.hasOwn(
  CLAUDE_CODE_PRICING_PER_MILLION,
  "cacheWrite"
);
const extractUsageDropsCacheWrite = !CACHE_WRITE_RE.test(modelHelpersSource);
const dogfoodRunnerDoubleCountsInclusiveTokens = dogfoodRunnerSource.includes(
  "snap.promptTokens + snap.completionTokens + snap.cachedTokens"
);
const dogfoodCustomAdapterSilentlyUsesAgyPricing = dogfoodRunnerSource.includes(
  "options.pricingPerMillionTokens ?? AGY_NEON_PRICING_PER_MILLION"
);

const hasCacheWritePricingField =
  CACHE_WRITE_RE.test(runtimeHelpersSource) ||
  CACHE_WRITE_RE.test(protocolSource) ||
  claudePricingHasCacheWrite;
const hasCacheBreakevenAdvisoryInCurate =
  BREAKEVEN_RE.test(toolStatusSource) || BREAKEVEN_RE.test(protocolSource);

// 3. Multimodal image-block audit across packages/agent/src
const agentSourceFiles = readdirSync(agentSrcDir).filter(
  (f) => f.endsWith(".ts") || f.endsWith(".json")
);
let agentFilesWithMultimodalImageSupport = 0;
for (const file of agentSourceFiles) {
  const txt = readFileSync(resolve(agentSrcDir, file), "utf8");
  if (IMAGE_SUPPORT_RE.test(txt)) {
    agentFilesWithMultimodalImageSupport += 1;
  }
}
const hasDeclarativeMediaAttachRelation = harnessSource.includes(
  "context_attach_media"
);

// 4. @lionlang/metrics/src/harness-stats.ts audit
const shippedStatsPresentCount = [
  pairedSignFlipPermutation,
  hierarchicalClusterBootstrap,
  wilcoxonSignedRank,
  holmBonferroniAdjust,
  evaluateTostEquivalence,
  pairedInteractionDiD,
  stratifiedCompare,
].filter((fn) => typeof fn === "function").length;
const hasLeaveOneOutSensitivity = LEAVE_ONE_OUT_RE.test(metricsStatsSource);
const hasStrongestBaselineComparison =
  STRONGEST_BASELINE_RE.test(metricsStatsSource);
const hasNormalizedRuntimeAccounting =
  NORMALIZED_RUNTIME_RE.test(metricsStatsSource);
const hasLockstepBenchmarkRunner = LOCKSTEP_RUNNER_RE.test(metricsStatsSource);

// 5. Stage-1 security, truncation, curation, sandbox confinement, and core purity checks
const toolRows = host.queryMemory([
  "query",
  ["tool_result", "call_ok_1", "?seq", "read-file", "ok", "?content"],
]);
const rfRow =
  toolRows.ok && Array.isArray(toolRows.value) ? toolRows.value[0] : null;
const readFileCapped = (rfRow?.content.length ?? 9999) <= 500;
const readFilePreservesTail = Boolean(
  rfRow?.content.includes("TAIL_EXIT_CODE_42")
);
const readFileHasSpillHandle = Boolean(
  rfRow?.content.includes("tool_output_spill(")
);
const unpairedOmit = rfRow
  ? host.curateContext({
      action: "omit",
      reason: "test-unpaired",
      seqs: [rfRow.seq],
    })
  : { ok: true };

const scrubbedEnv = filterShellEnv({
  ANTHROPIC_API_KEY: "sk-ant-secret",
  AUTH_TOKEN: "tok-secret",
  OPENAI_API_KEY: "sk-openai-secret",
  PATH: "/usr/bin",
});
const hasAnySecretKey =
  "OPENAI_API_KEY" in scrubbedEnv ||
  "ANTHROPIC_API_KEY" in scrubbedEnv ||
  "AUTH_TOKEN" in scrubbedEnv;
const envSecretsScrubbed = !hasAnySecretKey && scrubbedEnv.PATH === "/usr/bin";

const defaultSandbox = resolveOsSandboxSpawnArgs(
  undefined,
  "darwin",
  "/bin/sh",
  "echo ok",
  "/tmp/ws"
);
const darwinSandbox = resolveOsSandboxSpawnArgs(
  "auto",
  "darwin",
  "/bin/sh",
  "echo ok",
  "/tmp/ws"
);
const linuxSandbox = resolveOsSandboxSpawnArgs(
  "auto",
  "linux",
  "/bin/sh",
  "echo ok",
  "/tmp/ws"
);
const unshareSandbox = resolveOsSandboxSpawnArgs(
  "unshare",
  "linux",
  "/bin/sh",
  "echo ok",
  "/tmp/ws"
);
const darwinSandboxDeniesHomeRead = darwinSandbox.args
  .join(" ")
  .includes("deny file-read*");
const linuxSandboxMountsRootReadOnly =
  linuxSandbox.args.includes("--ro-bind") && linuxSandbox.args.includes("/");
const linuxUnshareHasZeroFsIsolation =
  unshareSandbox.command === "unshare" &&
  !unshareSandbox.args.includes("--ro-bind") &&
  !unshareSandbox.args.includes("--mount");
const forkedShellOmitsOsSandbox = runtimeSource.includes(
  "createNodeShellAdapter({ cwd })"
);
const dogfoodRunnerOmitsOsSandbox = dogfoodRunnerSource.includes(
  'createNodeShellAdapter({ "cwd": options.cwd })'
);

const rogueWrite = host.queryMemory([
  "fact",
  ["agent_note", "rogue-fre", "sec", "bypass"],
]);
const contract = host.verifyContract();

const countImportsMatchingInDir = (dir, pattern) => {
  let count = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "tests" || entry.name === "dist") {
      continue;
    }
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      count += countImportsMatchingInDir(full, pattern);
    } else if (entry.name.endsWith(".ts")) {
      const text = readFileSync(full, "utf8");
      if (pattern.test(text)) {
        count += 1;
      }
    }
  }
  return count;
};
const coreShellImportCount = countImportsMatchingInDir(
  resolve(root, "packages/core/src"),
  SHELL_IMPORT_RE
);
const coreIoImportCount = countImportsMatchingInDir(
  resolve(root, "packages/core/src"),
  CORE_IO_IMPORT_RE
);
const coreZeroShellImports = coreShellImportCount === 0;
const coreZeroIoImports = coreIoImportCount === 0;

const payload = {
  agentFilesWithMultimodalImageSupport,
  agyAdapterIgnoresAllowedBlockedTools,
  agyAdapterIgnoresTierOption,
  cacheHitExceeds100: meterUnderExclusiveUsage.cacheHitPercent > 100,
  claudeNormalizerDropsCacheWrite,
  claudePricingHasCacheWrite,
  contractRefines: contract.refines,
  contractValid: contract.valid,
  coreVersion: corePkgJson.version,
  coreZeroIoImports,
  coreZeroShellImports,
  darwinOsSandboxCommand: darwinSandbox.command,
  darwinSandboxDeniesHomeRead,
  defaultOsSandboxMode: defaultSandbox.sandbox,
  defaultSystemPromptTokens,
  defaultSystemPromptWords,
  dogfoodCustomAdapterSilentlyUsesAgyPricing,
  dogfoodRunnerDoubleCountsInclusiveTokens,
  dogfoodRunnerOmitsOsSandbox,
  envSecretsScrubbed,
  expectedExclusiveCostUsd,
  exposedInMemoryToolCount,
  extractUsageDropsCacheWrite,
  forkedShellOmitsOsSandbox,
  frontierMinimalPrefixTokens,
  frontierMinimalToolCount,
  frontierMinimalWithShellToolCount,
  guardrailUtilityKernelPresent: existsSync(
    resolve(agentSrcDir, "guardrail-utility-kernel.ts")
  ),
  guidedPrefixTokens,
  guidedWithShellToolCount,
  hasCacheBreakevenAdvisoryInCurate,
  hasCacheWritePricingField,
  hasDeclarativeMediaAttachRelation,
  hasFrontierShellMinimalProfile,
  hasLeaveOneOutSensitivity,
  hasLockstepBenchmarkRunner,
  hasNormalizedRuntimeAccounting,
  hasShellExecSchema: Object.hasOwn(SHELL_EXEC_TOOL_SCHEMA, "shell-exec"),
  hasStrongestBaselineComparison,
  linuxOsSandboxCommand: linuxSandbox.command,
  linuxSandboxMountsRootReadOnly,
  linuxUnshareHasZeroFsIsolation,
  persistentSessionIgnoresReplaceCuration,
  policyBlockedUnsafeCallsCount: turn.unsafeTools.length,
  queryMemoryBlocksWrites: !rogueWrite.ok,
  readFileCapped,
  readFileHasSpillHandle,
  readFilePreservesTail,
  readmeClaimedInMemoryToolCount,
  readmeToolCountDrift,
  reportedCacheHitPercent: meterUnderExclusiveUsage.cacheHitPercent,
  reportedMeterCostUsd,
  reportedPoolCostUsd,
  rexShellWiringPresent: existsSync(
    resolve(agentSrcDir, "rex-shell-wiring.ts")
  ),
  shippedStatsPresentCount,
  ultraMinimalPrefixTokens,
  ultraMinimalToolCount: ULTRA_MINIMAL_KEYS.size + 1,
  underbilledCostUsd,
  underbilledPercent,
  unpairedOmitRejected: !unpairedOmit.ok,
  usesModelsSourceBytes: modelsSource.length,
};

const output = `${header.line}\n== command: bun research/probes/freehand/run.mjs\n${JSON.stringify(payload, null, 2)}\n`;
emitOrSnapshot(root, "research/sources/lion-host-fre-20261209.txt", output);
