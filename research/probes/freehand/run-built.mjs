import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect } from "effect";
import {
  AGENT_TIER_PROFILES,
  AGENT_TOOL_SCHEMAS,
  buildAgentToolSchemas,
  DEFAULT_AGENT_SYSTEM_PROMPT,
  resolveAgentModelFromEnv,
  SHELL_EXEC_TOOL_SCHEMA,
  toModelPrompt,
} from "../../../packages/agent/src/models.ts";
import {
  createAgentHost,
  createMemoryWorkspace,
  filterShellEnv,
} from "../../../packages/agent/src/runtime.ts";
import {
  evaluateTostEquivalence,
  hierarchicalClusterBootstrap,
  holmBonferroniAdjust,
  pairedInteractionDiD,
  pairedSignFlipPermutation,
  stratifiedCompare,
  wilcoxonSignedRank,
} from "../../../packages/metrics/src/harness-stats.ts";

const root = resolve(import.meta.dirname, "../../..");
const runtimeSource = readFileSync(
  resolve(root, "packages/agent/src/runtime.ts"),
  "utf8"
);
const runToolBlock =
  runtimeSource.match(
    /const runTool = [\s\S]*?default:\s*return Effect\.fail/
  )?.[0] ?? "";
const implementedNonShellTools = Array.from(
  runToolBlock.matchAll(/case "([^"]+)":/g),
  (m) => m[1]
)
  .filter((name) => name !== "shell-exec")
  .sort();
const exposedSchemaTools = Object.keys(AGENT_TOOL_SCHEMAS).sort();
const unexposedNonShellTools = implementedNonShellTools.filter(
  (t) => !exposedSchemaTools.includes(t)
);

const capturedPrompts = [];
let step = 0;
const model = {
  generate: (req) => {
    step += 1;
    capturedPrompts.push(
      toModelPrompt(req, {
        provider: "subq",
        systemPrompt: DEFAULT_AGENT_SYSTEM_PROMPT,
      })
    );
    if (step === 1) {
      return Effect.succeed({
        model: "subq-savant-1.4",
        toolCalls: [
          { args: { path: "big.log" }, id: "rf_1", tool: "read-file" },
        ],
        usage: {
          cachedTokens: 0,
          completionTokens: 20,
          promptTokens: 1000,
          reasoningTokens: 5,
        },
      });
    }
    return Effect.succeed({
      model: "subq-savant-1.4",
      text: "done",
      usage: {
        cachedTokens: 850,
        completionTokens: 15,
        promptTokens: 1100,
        reasoningTokens: 4,
      },
    });
  },
  summarize: () => Effect.succeed("summary"),
};

const bigLog = `HEAD_${"A".repeat(2500)}_TAIL_EXIT_CODE_42`;
const host = await Effect.runPromise(
  createAgentHost({
    autoCompactMode: "overflow_only",
    compactThreshold: 50,
    contextWindow: 4_000_000,
    maxToolOutputChars: 500,
    model,
    workspace: createMemoryWorkspace({ "big.log": bigLog }),
  })
);
await host.submitUserMessage("Read big.log");

const toolRows = host.queryMemory([
  "query",
  ["tool_result", "rf_1", "?seq", "read-file", "ok", "?content"],
]);
const rfRow = toolRows.value[0];
const readFileCapped = rfRow.content.length <= 500;
const readFilePreservesTail = rfRow.content.includes("TAIL_EXIT_CODE_42");
const readFileHasSpillPointer = rfRow.content.includes("tool_output_spill(");

const badOmit = host.curateContext({
  action: "omit",
  reason: "unpaired",
  seqs: [rfRow.seq],
});
const tokensBefore = host.getStatus().activeTokens;
const replaced = host.curateContext({
  action: "replace",
  seqs: [rfRow.seq],
  summary: "condensed: TAIL_EXIT_CODE_42",
});
const l2Count = host.queryMemory([
  "find",
  "?s",
  ["message", "?s", "?_", "?_", "?_"],
]).value.length;
const contract = host.verifyContract();

const p2Tail = JSON.stringify(capturedPrompts[1]?.messages ?? []);
const meterInTail = p2Tail.includes("[harness] turn 2");
const prefixStable =
  capturedPrompts[0]?.instructions === capturedPrompts[1]?.instructions;

const resolvedSubq = resolveAgentModelFromEnv({ SUBQ_API_KEY: "test" });
const scrubbedEnv = filterShellEnv({ API_KEY: "secret", SAFE: "ok" });

const sampleTasks = Array.from({ length: 10 }, (_, i) => ({
  baselineRounds: [50],
  taskId: `t-${i}`,
  treatmentRounds: [60],
}));
const perm = pairedSignFlipPermutation(sampleTasks, { replicates: 200 });
const boot = hierarchicalClusterBootstrap(sampleTasks, { replicates: 200 });
const wilc = wilcoxonSignedRank(sampleTasks);
const holm = holmBonferroniAdjust([0.01, 0.04]);
const tost = evaluateTostEquivalence(sampleTasks, 3, { replicates: 100 });
const did = pairedInteractionDiD({
  frontierTasks: sampleTasks,
  lowerTasks: sampleTasks.map((t) => ({
    ...t,
    treatmentRounds: [40],
  })),
  replicates: 200,
});
const strat = stratifiedCompare([{ name: "s1", tasks: sampleTasks }], {
  replicates: 100,
});

console.log(
  JSON.stringify(
    {
      contractRefines: contract.refines,
      contractValid: contract.valid,
      curationReducesTokens:
        replaced.ok && replaced.activeTokens < tokensBefore,
      defaultPromptWords: DEFAULT_AGENT_SYSTEM_PROMPT.split(/\s+/).length,
      envScrubStripsKey:
        scrubbedEnv.API_KEY === undefined && scrubbedEnv.SAFE === "ok",
      exposedSchemaToolCount: exposedSchemaTools.length,
      frontierMinimalToolCount: Object.keys(
        buildAgentToolSchemas({ tier: "frontier-minimal" })
      ).length,
      l2LosslessMessageCount: l2Count,
      meterInTail,
      metricsStatsOperational:
        perm.delta === 10 &&
        boot.ci95.low <= boot.ci95.high &&
        wilc.pValue < 0.05 &&
        holm.length === 2 &&
        tost.equivalent === false &&
        did.did === 20 &&
        strat.macroDelta === 10,
      prefixStable,
      readFileCapped,
      readFileHasSpillPointer,
      readFilePreservesTail,
      resolvedSubqAutoCompactMode: resolvedSubq.autoCompactMode,
      resolvedSubqTier: resolvedSubq.tier,
      shellExecSchemaOptIn: Object.keys(SHELL_EXEC_TOOL_SCHEMA).includes(
        "shell-exec"
      ),
      tierProfileCount: Object.keys(AGENT_TIER_PROFILES).length,
      unexposedNonShellToolCount: unexposedNonShellTools.length,
      unpairedOmitRejected: !badOmit.ok,
    },
    null,
    2
  )
);
