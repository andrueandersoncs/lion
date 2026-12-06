// Generated from specs/agent/dogfood-runner.lion.json by `bun run extract`. Do not edit by hand.
/**
 * First-class autonomous worktree execution harness for dogfooding @lionlang/agent (bun run worker --runner lion & Mission Control) with confined Node workspace + shell, preloaded Lion trace-memory/L0 journal seeding, live tool-call log streaming, BudgetPool enforcement, and lossless ATIF-v1.6 trajectory export.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { Effect } from "effect";
import type { AgentBoardAdapter } from "./board.ts";
import { createSqliteSharedBoard } from "./board-sqlite.ts";
import { type AgentHook, type AtifTrajectoryExport, type BudgetPoolSnapshot, createBudgetPool, type HookContext } from "./governance.ts";
import { computeBlockedToolsForFork } from "./meta-optimize.ts";
import { AGY_DEFAULT_MODEL_ID, AGY_NEON_PRICING_PER_MILLION, CLAUDE_CLI_DEFAULT_MODEL_ID, CLAUDE_CLI_DEFAULT_PRICING, createAgyModelAdapter, createClaudeCliModelAdapter, createFireworksModelAdapter, createSubqModelAdapter, DEFAULT_AGENT_SYSTEM_PROMPT, SUBQ_SAVANT_PRICING_PER_MILLION } from "./models.ts";
import { type AgentModelPricing, createAgentHost, createNodeShellAdapter, createNodeWorkspace, type ModelAdapter, type ShellAdapter, type WorkspaceAdapter } from "./runtime.ts";

export interface LionAgentWorktreeTaskOptions {
  readonly agentId?: string | undefined;
  readonly agyBin?: string | undefined;
  readonly allowedTools?: readonly string[] | undefined;
  readonly blockedTools?: readonly string[] | undefined;
  readonly board?: AgentBoardAdapter | undefined;
  readonly boardStorePath?: string | undefined;
  readonly claudeBin?: string | undefined;
  readonly cwd: string;
  readonly effort?: string | undefined;
  readonly enableShellExec?: boolean | undefined;
  readonly maxBudgetUsd?: number | undefined;
  readonly maxTurns?: number | undefined;
  readonly modelAdapter?: ModelAdapter | undefined;
  readonly modelId?: string | undefined;
  readonly onLogChunk?: ((stream: "stderr" | "stdout", chunk: string) => void) | undefined;
  readonly pricingPerMillionTokens?: AgentModelPricing | undefined;
  readonly prompt: string;
  readonly provider?: "agy" | "claude" | "fireworks" | "subq" | undefined;
  readonly quarantined?: boolean | undefined;
  readonly seedMemoryForms?: readonly unknown[] | undefined;
  readonly shell?: ShellAdapter | undefined;
  readonly systemPrompt?: string | undefined;
  readonly workspace?: WorkspaceAdapter | undefined;
}

export interface LionAgentWorktreeTaskResult {
  readonly atif: AtifTrajectoryExport;
  readonly budgetSnapshot: BudgetPoolSnapshot;
  readonly costUsd: number;
  readonly error?: string | undefined;
  readonly finalText: string;
  readonly ok: boolean;
  readonly tokens: number;
  readonly toolCalls: readonly string[];
  readonly turns: number;
}

const resolveDogfoodModelAdapter = (options: LionAgentWorktreeTaskOptions, costTracker: { totalCostUsd: number }): { readonly model: ModelAdapter; readonly pricing: AgentModelPricing | undefined } => {
  if (options.modelAdapter !== undefined) {
    return { "model": options.modelAdapter, "pricing": (options.pricingPerMillionTokens ?? AGY_NEON_PRICING_PER_MILLION) };
  }
  const env = process.env;
  const prov = options.provider ?? (Boolean(env.SUBQ_API_KEY) ? "subq" : (Boolean(env.FIREWORKS_API_KEY) ? "fireworks" : "agy"));
  if (prov === "subq") {
    return { "model": createSubqModelAdapter({ "enableShellExec": options.enableShellExec !== false, ...(options.modelId !== undefined ? { "modelId": options.modelId } : {}), ...(options.systemPrompt !== undefined ? { "systemPrompt": options.systemPrompt } : {}) }), "pricing": (options.pricingPerMillionTokens ?? SUBQ_SAVANT_PRICING_PER_MILLION) };
  }
  if (prov === "fireworks") {
    return { "model": createFireworksModelAdapter({ "enableShellExec": options.enableShellExec !== false, ...(options.modelId !== undefined ? { "modelId": options.modelId } : {}), ...(options.systemPrompt !== undefined ? { "systemPrompt": options.systemPrompt } : {}) }), "pricing": options.pricingPerMillionTokens };
  }
  if (prov === "claude") {
    return { "model": createClaudeCliModelAdapter({ ...(options.claudeBin !== undefined ? { "claudeBin": options.claudeBin } : {}), "cwd": options.cwd, "enableShellExec": options.enableShellExec !== false, "modelId": options.modelId ?? CLAUDE_CLI_DEFAULT_MODEL_ID, "onCost": (usd: number) => {
  costTracker.totalCostUsd = costTracker.totalCostUsd + usd;
}, ...(options.onLogChunk !== undefined ? { "onLogChunk": options.onLogChunk } : {}), ...(options.systemPrompt !== undefined ? { "systemPrompt": options.systemPrompt } : {}) }), "pricing": (options.pricingPerMillionTokens ?? CLAUDE_CLI_DEFAULT_PRICING) };
  }
  return { "model": createAgyModelAdapter({ ...(options.agyBin !== undefined ? { "agyBin": options.agyBin } : {}), "cwd": options.cwd, ...(options.effort !== undefined ? { "effort": options.effort } : {}), "enableShellExec": options.enableShellExec !== false, "modelId": options.modelId ?? AGY_DEFAULT_MODEL_ID, ...(options.onLogChunk !== undefined ? { "onLogChunk": options.onLogChunk } : {}), ...(options.systemPrompt !== undefined ? { "systemPrompt": options.systemPrompt } : {}) }), "pricing": (options.pricingPerMillionTokens ?? AGY_NEON_PRICING_PER_MILLION) };
};

/** Executes an autonomous coding task using Lion's own @lionlang/agent inside an isolated git worktree, seeding preloaded Lion trace memories before turn 1, streaming live tool progress, and exporting a lossless ATIF-v1.6 trajectory. */
export const runLionAgentWorktreeTask = async (options: LionAgentWorktreeTaskOptions): Promise<LionAgentWorktreeTaskResult> => {
  const maxTurns = Math.max(1, Math.min(60, Math.floor((options.maxTurns ?? 20))));
  const maxBudgetUsd = Math.max(0.05, Math.min(25, (options.maxBudgetUsd ?? 2)));
  const budgetPool = createBudgetPool({ "maxCalls": (maxTurns * 2), "maxCostUsd": maxBudgetUsd });
  const costTracker = { "totalCostUsd": 0 };
  const resolved = resolveDogfoodModelAdapter(options, costTracker);
  const toolCalls = [] as string[];
  const emitLog = options.onLogChunk;
  const hooks = [{ "name": "dogfood-tool-telemetry", "onEvent": ((ctx: HookContext) => {
  if ((ctx.stage === "ToolExecComplete") && (ctx.toolName !== undefined)) {
    {
      toolCalls.push(ctx.toolName);
      if (emitLog !== undefined) {
        emitLog("stdout", `{"type":"tool_use","name":${JSON.stringify(ctx.toolName)},"ok":${ctx.error === undefined ? "true" : "false"}}\n`);
      }
    }
  }
  return undefined;
}) }] as readonly AgentHook[];
  const workspace = options.workspace ?? createNodeWorkspace(options.cwd);
  const shell = options.quarantined === true ? undefined : (options.shell !== undefined ? options.shell : (options.enableShellExec === false ? undefined : createNodeShellAdapter({ "cwd": options.cwd })));
  const sysPrompt = options.systemPrompt ?? DEFAULT_AGENT_SYSTEM_PROMPT;
  const resolvedBoard = options.board !== undefined ? options.board : (options.boardStorePath !== undefined ? createSqliteSharedBoard({ "storePath": options.boardStorePath }) : undefined);
  const host = await Effect.runPromise(createAgentHost({ ...(options.agentId !== undefined ? { "agentId": options.agentId } : {}), ...(resolvedBoard !== undefined ? { "board": resolvedBoard } : {}), budgetPool, hooks, "maxToolSteps": maxTurns, "model": resolved.model, ...(resolved.pricing !== undefined ? { "pricingPerMillionTokens": resolved.pricing } : {}), ...(shell !== undefined ? { shell } : {}), "systemPrompt": sysPrompt, workspace }));
  if (resolvedBoard !== undefined) {
    try {
      {
        await resolvedBoard.setPresence({ "agentId": (options.agentId ?? "lion-worker"), "channel": "coordination", "role": "worker", "status": "active" });
      }
    } catch (presErr) {
      undefined;
    }
  }
  const effectiveBlockedTools = options.quarantined === true ? computeBlockedToolsForFork([], options.blockedTools) : ((options.allowedTools !== undefined) || (options.blockedTools !== undefined) ? computeBlockedToolsForFork(options.allowedTools, options.blockedTools) : []);
  if (effectiveBlockedTools.length > 0) {
    host.commitMemory(["fact", ...(effectiveBlockedTools.map(((toolName) => ["policy_blocked_tool", ["quote", toolName]])))]);
  }
  if ((options.seedMemoryForms !== undefined) && (options.seedMemoryForms.length > 0)) {
    try {
      {
        host.commitMemory(["begin", ...(options.seedMemoryForms)]);
      }
    } catch (seedErr) {
      undefined;
    }
  }
  let finalText: string = "";
  let ok: boolean = true;
  let errMsg = undefined as string | undefined;
  try {
    {
      const turnRes = await host.submitUserMessage(options.prompt);
      const lastMsg = turnRes.assistantMessages.at(-1);
      finalText = lastMsg?.content ?? "";
      if (emitLog !== undefined) {
        emitLog("stdout", "{\"type\":\"result\",\"subtype\":\"success\"}\n");
      }
    }
  } catch (runErr) {
    {
      ok = false;
      errMsg = runErr instanceof Error ? runErr.message : String(runErr);
      if (emitLog !== undefined) {
        emitLog("stderr", `lion-agent error: ${errMsg}\n`);
      }
    }
  }
  const atif = host.exportAtif();
  if (ok && ((finalText.trim()).length === 0) && (atif.failedActs.length > 0)) {
    {
      const lastFail = atif.failedActs.at(-1);
      ok = false;
      errMsg = lastFail?.error ?? "Agent turn failed with no final assistant reply.";
      if (emitLog !== undefined) {
        emitLog("stderr", `lion-agent failed act: ${errMsg}\n`);
      }
    }
  }
  const snap = budgetPool.getSnapshot();
  const tokens = snap.promptTokens + snap.completionTokens + snap.cachedTokens;
  const costUsd = costTracker.totalCostUsd > 0 ? costTracker.totalCostUsd : snap.usedCostUsd;
  const turns = Math.max(1, snap.usedCalls);
  return { atif, "budgetSnapshot": snap, costUsd, ...(errMsg !== undefined ? { "error": errMsg } : {}), finalText, ok, tokens, toolCalls, turns };
};
