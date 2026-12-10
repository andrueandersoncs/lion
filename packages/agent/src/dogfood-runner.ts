/**
 * First-class autonomous worktree execution harness for dogfooding @lionlang/agent (bun run worker --runner lion & Mission Control) with confined Node workspace + shell, preloaded Lion trace-memory/L0 journal seeding, live tool-call log streaming, BudgetPool enforcement, and lossless ATIF-v1.6 trajectory export.
 */

import { existsSync } from "node:fs";
import { Effect } from "effect";
import type { AgentBoardAdapter } from "./board.ts";
import {
  createSqliteSharedBoard,
  resolveDefaultBoardDbPath,
} from "./board-sqlite.ts";
import { resolveAgentProviderChoice } from "./claude-code.ts";
import {
  type AgentHook,
  type AtifTrajectoryExport,
  type BudgetPoolSnapshot,
  createBudgetPool,
  type HookContext,
} from "./governance.ts";
import {
  computeLmStudioCompactThreshold,
  fetchLmStudioLoadedContextWindow,
} from "./lmstudio.ts";
import { computeBlockedToolsForFork } from "./meta-optimize.ts";
import {
  AGY_DEFAULT_MODEL_ID,
  AGY_NEON_PRICING_PER_MILLION,
  CLAUDE_CODE_PRICING_PER_MILLION,
  createAgyModelAdapter,
  createFireworksModelAdapter,
  createLmStudioModelAdapter,
  createSubqModelAdapter,
  DEFAULT_AGENT_SYSTEM_PROMPT,
  LMSTUDIO_PRICING_PER_MILLION,
  SUBQ_DEFAULT_COMPACT_THRESHOLD,
  SUBQ_DEFAULT_CONTEXT_LIMIT,
  SUBQ_SAVANT_PRICING_PER_MILLION,
} from "./models.ts";
import {
  type AgentAutoCompactMode,
  type AgentModelPricing,
  type AgentPhaseLatency,
  createAgentHost,
  createEmptyPhaseLatency,
  createNodeShellAdapter,
  createNodeWorkspace,
  type ModelAdapter,
  type ShellAdapter,
  type WorkspaceAdapter,
} from "./runtime.ts";

export interface LionAgentWorktreeTaskOptions {
  readonly agentId?: string | undefined;
  readonly agyBin?: string | undefined;
  readonly allowedTools?: readonly string[] | undefined;
  readonly autoCompactMode?: AgentAutoCompactMode | undefined;
  readonly blockedTools?: readonly string[] | undefined;
  readonly board?: AgentBoardAdapter | undefined;
  readonly boardStorePath?: string | undefined;
  readonly compactThreshold?: number | undefined;
  readonly contextLimit?: number | undefined;
  readonly contextWindow?: number | undefined;
  readonly cwd: string;
  readonly effort?: string | undefined;
  readonly enableShellExec?: boolean | undefined;
  readonly maxBudgetUsd?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly modelAdapter?: ModelAdapter | undefined;
  readonly modelId?: string | undefined;
  readonly onLogChunk?:
    | ((stream: "stderr" | "stdout", chunk: string) => void)
    | undefined;
  readonly pricingPerMillionTokens?: AgentModelPricing | undefined;
  readonly prompt: string;
  readonly provider?:
    | "agy"
    | "claude"
    | "fireworks"
    | "lmstudio"
    | "subq"
    | undefined;
  readonly quarantined?: boolean | undefined;
  readonly seedMemoryForms?: readonly unknown[] | undefined;
  readonly shell?: ShellAdapter | undefined;
  readonly systemPrompt?: string | undefined;
  readonly timeoutMs?: number | undefined;
  readonly workspace?: WorkspaceAdapter | undefined;
}

export interface LionAgentWorktreeTaskResult {
  readonly atif: AtifTrajectoryExport;
  readonly budgetSnapshot: BudgetPoolSnapshot;
  readonly costUsd: number;
  readonly error?: string | undefined;
  readonly finalText: string;
  readonly latency: AgentPhaseLatency;
  readonly ok: boolean;
  readonly tokens: number;
  readonly toolCalls: readonly string[];
  readonly turns: number;
}

/** Clamps autonomous @lionlang/agent worktree maxTurns into [1, 100]. */
export const clampDogfoodMaxTurns = (n: number): number =>
  Math.min(100, Math.max(1, n));

/** Clamps autonomous @lionlang/agent worktree USD budget in cents into [5, 5000] ($0.05..$50.00). */
export const clampDogfoodBudgetCents = (cents: number): number =>
  Math.min(5000, Math.max(5, cents));

/** Computes reconcileUntilIdle maxSteps from maxTurns so multi-turn infer + parallel tool waves never prematurely terminate at the default 16-step cap. */
export const computeDogfoodReconcileMaxSteps = (maxTurns: number): number => {
  const clamped = clampDogfoodMaxTurns(maxTurns);
  const scaled = clamped * 4;
  if (scaled < 16) {
    return 16;
  }
  return scaled;
};

/** Computes per-turn individual tool-call step budget from maxTurns (8x maxTurns, floor 64, ceiling 800) so parallel 5-8 tool waves never starve mid-task. */
export const computeDogfoodMaxToolSteps = (maxTurns: number): number => {
  const clamped = clampDogfoodMaxTurns(maxTurns);
  const scaled = clamped * 8;
  if (scaled < 64) {
    return 64;
  }
  return scaled;
};

/** Returns true once individual tool-call usage reaches 75% of maxSteps (4*usedSteps >= 3*maxSteps) so the agent receives a proactive harness warning before hitting max_tool_steps. */
export const shouldWarnDogfoodToolStepBudget = (
  usedSteps: number,
  maxSteps: number
): boolean => maxSteps > 0 && usedSteps > 0 && usedSteps * 4 >= maxSteps * 3;

/** Resolves the worker's model adapter together with the context budgets that fit it: LM Studio reports the window the model is actually loaded with, and the compaction threshold and output budget are derived from it; hosted providers keep their large-window defaults. */
const resolveDogfoodModelAdapter = async (
  options: LionAgentWorktreeTaskOptions
): Promise<{
  readonly compactThreshold: number;
  readonly contextLimit: number;
  readonly contextWindow: number;
  readonly model: ModelAdapter;
  readonly pricing: AgentModelPricing | undefined;
}> => {
  if (options.modelAdapter !== undefined) {
    return {
      model: options.modelAdapter,
      pricing: options.pricingPerMillionTokens ?? AGY_NEON_PRICING_PER_MILLION,
      compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
      contextLimit: SUBQ_DEFAULT_CONTEXT_LIMIT,
      contextWindow: 1_000_000,
    };
  }
  const env = process.env;
  const prov = resolveAgentProviderChoice(
    options.provider,
    options.modelId,
    Boolean(env.SUBQ_API_KEY),
    Boolean(env.FIREWORKS_API_KEY)
  );
  if (prov === "subq") {
    return {
      model: createSubqModelAdapter({
        enableShellExec: options.enableShellExec !== false,
        ...(options.modelId === undefined ? {} : { modelId: options.modelId }),
        ...(options.systemPrompt === undefined
          ? {}
          : { systemPrompt: options.systemPrompt }),
      }),
      pricing:
        options.pricingPerMillionTokens ?? SUBQ_SAVANT_PRICING_PER_MILLION,
      compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
      contextLimit: SUBQ_DEFAULT_CONTEXT_LIMIT,
      contextWindow: 1_000_000,
    };
  }
  if (prov === "fireworks") {
    return {
      model: createFireworksModelAdapter({
        enableShellExec: options.enableShellExec !== false,
        ...(options.modelId === undefined ? {} : { modelId: options.modelId }),
        ...(options.systemPrompt === undefined
          ? {}
          : { systemPrompt: options.systemPrompt }),
      }),
      pricing: options.pricingPerMillionTokens,
      compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
      contextLimit: SUBQ_DEFAULT_CONTEXT_LIMIT,
      contextWindow: 1_000_000,
    };
  }
  if (prov === "lmstudio") {
    const lmWindow = await fetchLmStudioLoadedContextWindow({
      ...(options.modelId === undefined ? {} : { modelId: options.modelId }),
    });
    return {
      model: createLmStudioModelAdapter({
        enableShellExec: options.enableShellExec !== false,
        ...(options.modelId === undefined ? {} : { modelId: options.modelId }),
        ...(options.systemPrompt === undefined
          ? {}
          : { systemPrompt: options.systemPrompt }),
        contextWindow: lmWindow,
      }),
      pricing: options.pricingPerMillionTokens ?? LMSTUDIO_PRICING_PER_MILLION,
      compactThreshold: computeLmStudioCompactThreshold(lmWindow),
      contextLimit: SUBQ_DEFAULT_CONTEXT_LIMIT,
      contextWindow: lmWindow,
    };
  }
  const isClaude = prov === "claude";
  return {
    model: createAgyModelAdapter({
      ...(options.agyBin === undefined ? {} : { agyBin: options.agyBin }),
      ...(isClaude ? { backend: "claude" } : {}),
      cwd: options.cwd,
      ...(options.effort === undefined ? {} : { effort: options.effort }),
      enableShellExec: options.enableShellExec !== false,
      modelId: options.modelId ?? AGY_DEFAULT_MODEL_ID,
      ...(options.onLogChunk === undefined
        ? {}
        : { onLogChunk: options.onLogChunk }),
      ...(options.systemPrompt === undefined
        ? {}
        : { systemPrompt: options.systemPrompt }),
      timeoutMs: options.timeoutMs ?? 0,
    }),
    pricing:
      options.pricingPerMillionTokens ??
      (isClaude
        ? CLAUDE_CODE_PRICING_PER_MILLION
        : AGY_NEON_PRICING_PER_MILLION),
    compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
    contextLimit: SUBQ_DEFAULT_CONTEXT_LIMIT,
    contextWindow: 1_000_000,
  };
};

/** Executes an autonomous coding task using Lion's own @lionlang/agent inside an isolated git worktree, seeding preloaded Lion trace memories before turn 1, streaming live tool progress, and exporting a lossless ATIF-v1.6 trajectory. */
export const runLionAgentWorktreeTask = async (
  options: LionAgentWorktreeTaskOptions
): Promise<LionAgentWorktreeTaskResult> => {
  const maxTurns = clampDogfoodMaxTurns(Math.floor(options.maxTurns ?? 30));
  const rawBudgetUsd = options.maxBudgetUsd;
  const maxBudgetUsd =
    rawBudgetUsd !== undefined &&
    Number.isFinite(rawBudgetUsd) &&
    rawBudgetUsd > 0
      ? clampDogfoodBudgetCents(Math.round(rawBudgetUsd * 100)) / 100
      : undefined;
  const reconcileMaxSteps = computeDogfoodReconcileMaxSteps(maxTurns);
  const maxToolSteps = computeDogfoodMaxToolSteps(maxTurns);
  const budgetPool = createBudgetPool({
    maxCalls: Math.max(maxTurns * 2, maxTurns + 16),
    ...(maxBudgetUsd === undefined ? {} : { maxCostUsd: maxBudgetUsd }),
  });
  const resolved = await resolveDogfoodModelAdapter(options);
  const toolCalls = [] as string[];
  const emitLog = options.onLogChunk;
  const hooks = [
    {
      name: "dogfood-tool-telemetry",
      onEvent: (ctx: HookContext) => {
        if (ctx.stage === "ToolExecComplete" && ctx.toolName !== undefined) {
          toolCalls.push(ctx.toolName);
          if (emitLog !== undefined) {
            emitLog(
              "stdout",
              `{"type":"tool_use","name":${JSON.stringify(ctx.toolName)},"ok":${ctx.error === undefined ? "true" : "false"}}\n`
            );
          }
        }
        if (
          ctx.stage === "LLMQueryEnter" &&
          shouldWarnDogfoodToolStepBudget(toolCalls.length, maxToolSteps)
        ) {
          return {
            content: `[harness warning] Tool step budget: ${toolCalls.length}/${maxToolSteps} tool calls used (${Math.max(0, maxToolSteps - toolCalls.length)} remaining). Stop broad exploration and immediately apply the required spec/code edits and run verification now.`,
            kind: "add-tail-message",
          };
        }
        return undefined;
      },
    },
  ] as readonly AgentHook[];
  const workspace = options.workspace ?? createNodeWorkspace(options.cwd);
  const shell =
    options.quarantined === true
      ? undefined
      : options.shell === undefined
        ? options.enableShellExec === false
          ? undefined
          : createNodeShellAdapter({ cwd: options.cwd })
        : options.shell;
  const sysPrompt = options.systemPrompt ?? DEFAULT_AGENT_SYSTEM_PROMPT;
  const resolvedBoard =
    options.board === undefined
      ? options.boardStorePath === undefined
        ? options.workspace === undefined &&
          options.quarantined !== true &&
          process.env.LION_BOARD_EPHEMERAL !== "1" &&
          existsSync(resolveDefaultBoardDbPath(options.cwd))
          ? createSqliteSharedBoard({
              storePath: resolveDefaultBoardDbPath(options.cwd),
            })
          : undefined
        : createSqliteSharedBoard({ storePath: options.boardStorePath })
      : options.board;
  const host = await Effect.runPromise(
    createAgentHost({
      ...(options.agentId === undefined ? {} : { agentId: options.agentId }),
      autoCompactMode: options.autoCompactMode ?? "overflow_only",
      ...(resolvedBoard === undefined ? {} : { board: resolvedBoard }),
      budgetPool,
      compactThreshold: options.compactThreshold ?? resolved.compactThreshold,
      contextLimit: options.contextLimit ?? resolved.contextLimit,
      contextWindow: options.contextWindow ?? resolved.contextWindow,
      hooks,
      maxToolOutputChars: 24_000,
      maxToolSteps,
      model: resolved.model,
      ...(resolved.pricing === undefined
        ? {}
        : { pricingPerMillionTokens: resolved.pricing }),
      ...(shell === undefined ? {} : { shell }),
      systemPrompt: sysPrompt,
      workspace,
    })
  );
  if (resolvedBoard !== undefined) {
    try {
      await resolvedBoard.setPresence({
        agentId: options.agentId ?? "lion-worker",
        channel: "coordination",
        role: "worker",
        status: "active",
      });
    } catch (_presErr) {
      undefined;
    }
  }
  const effectiveBlockedTools =
    options.quarantined === true
      ? computeBlockedToolsForFork([], options.blockedTools)
      : options.allowedTools !== undefined || options.blockedTools !== undefined
        ? computeBlockedToolsForFork(options.allowedTools, options.blockedTools)
        : [];
  if (effectiveBlockedTools.length > 0) {
    host.commitMemory([
      "fact",
      ...effectiveBlockedTools.map((toolName) => [
        "policy_blocked_tool",
        ["quote", toolName],
      ]),
    ]);
  }
  if (
    options.seedMemoryForms !== undefined &&
    options.seedMemoryForms.length > 0
  ) {
    try {
      host.commitMemory(["begin", ...options.seedMemoryForms]);
    } catch (_seedErr) {
      undefined;
    }
  }
  let finalText = "";
  let ok = true;
  let errMsg = undefined as string | undefined;
  let latency: AgentPhaseLatency = createEmptyPhaseLatency();
  try {
    const turnRes = await host.submitUserMessage(options.prompt, {
      maxSteps: reconcileMaxSteps,
    });
    latency = turnRes.latency ?? createEmptyPhaseLatency();
    const lastMsg = turnRes.assistantMessages.at(-1);
    finalText = lastMsg?.content ?? "";
    if (emitLog !== undefined) {
      emitLog(
        "stdout",
        `${JSON.stringify({ latency: { modelMs: latency.modelMs, parallelReadCalls: latency.parallelReadCalls, parallelReadWaves: latency.parallelReadWaves, reconcileMs: latency.reconcileMs, toolMs: latency.toolMs, totalTurns: latency.totalTurns }, subtype: "success", type: "result" })}\n`
      );
    }
  } catch (runErr) {
    ok = false;
    errMsg = runErr instanceof Error ? runErr.message : String(runErr);
    if (emitLog !== undefined) {
      emitLog("stderr", `lion-agent error: ${errMsg}\n`);
    }
  } finally {
    if (
      options.modelAdapter === undefined &&
      resolved.model.close !== undefined
    ) {
      resolved.model.close.call(undefined);
    }
  }
  const atif = host.exportAtif();
  if (ok && finalText.trim().length === 0 && atif.failedActs.length > 0) {
    const lastFail = atif.failedActs.at(-1);
    ok = false;
    errMsg =
      lastFail?.error ?? "Agent turn failed with no final assistant reply.";
    if (emitLog !== undefined) {
      emitLog("stderr", `lion-agent failed act: ${errMsg}\n`);
    }
  }
  const snap = budgetPool.getSnapshot();
  const tokens = snap.promptTokens + snap.completionTokens + snap.cachedTokens;
  const costUsd = snap.usedCostUsd;
  const turns = Math.max(1, snap.usedCalls);
  return {
    atif,
    budgetSnapshot: snap,
    costUsd,
    ...(errMsg === undefined ? {} : { error: errMsg }),
    finalText,
    latency,
    ok,
    tokens,
    toolCalls,
    turns,
  };
};
