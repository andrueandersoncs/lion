// Generated from specs/agent/models.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/agent/src/models.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { createFireworks } from "@ai-sdk/fireworks";
import { createSubquadratic } from "@ai-sdk/subquadratic";
import { generateText, type LanguageModel, type ModelMessage, tool, type ToolSet } from "ai";
import { Effect, Semaphore } from "effect";
import { z } from "zod";
import type { AtifTrajectoryExport } from "./governance.ts";
import { computeBackoffMs, estimateMessagesTokens, extractEncryptedReasoning, extractUsage, isRetryableSubqError, toModelPrompt } from "./model-helpers.ts";
import { type AtifTrajectoryDiff as AtifTrajectoryDiffSpec, type RecordedModelTurn as RecordedModelTurnSpec, type RecordingModelAdapter as RecordingModelAdapterSpec, ReplayDriftError as ReplayDriftErrorImpl, type ReplayModelAdapter as ReplayModelAdapterSpec, type ReplayModelAdapterOptions as ReplayModelAdapterOptionsSpec } from "./replay.ts";
import { type AgentAutoCompactMode, type AgentModelPricing, type AgentModelRequest, type AgentModelResponse, type AgentResourceMeter, type AgentToolCall, estimateTokens, type ModelAdapter } from "./runtime.ts";

export { computeBackoffMs, formatResourceMeterLine, isEncryptedReasoningTrace, isRetryableSubqError, toModelMessages, toModelPrompt } from "./model-helpers.ts";
export { atifToRecordedTurns, computeRequestFingerprint, createRecordingModelAdapter, createReplayModelAdapter, diffAtifTrajectories, extractRecordedTurnsFromJournal } from "./replay.ts";

export interface AgentTierProfile {
  readonly autoCompactMode: AgentAutoCompactMode;
  readonly compactThreshold: number;
  readonly contextLimit: number;
  readonly description: string;
  readonly tier: AgentHarnessTier;
}

export interface BuildAgentToolSchemasOptions {
  readonly enableShellExec?: boolean;
  readonly tier?: AgentHarnessTier;
}

export interface ToModelMessagesOptions {
  readonly provider?: AgentModelProvider;
  readonly systemPrompt?: string;
}

export interface AgentModelPrompt {
  readonly instructions?: string;
  readonly messages: ModelMessage[];
}

export interface SubqModelAdapterOptions {
  readonly apiKey?: string;
  readonly baseRetryDelayMs?: number;
  readonly baseURL?: string;
  readonly enableShellExec?: boolean;
  readonly fetch?: typeof fetch;
  readonly maxConcurrentInputTokens?: number;
  readonly maxConcurrentRequests?: number;
  readonly maxOutputTokens?: number;
  readonly maxRetries?: number;
  readonly maxRetryDelayMs?: number;
  readonly model?: LanguageModel;
  readonly modelId?: string;
  readonly random?: () => number;
  readonly reasoningEffort?: SubqReasoningEffort;
  readonly systemPrompt?: string;
  readonly tier?: AgentHarnessTier;
}

export interface FireworksModelAdapterOptions {
  readonly apiKey?: string;
  readonly enableShellExec?: boolean;
  readonly model?: LanguageModel;
  readonly modelId?: string;
  readonly systemPrompt?: string;
  readonly tier?: AgentHarnessTier;
}

export interface AgyCliModelAdapterOptions {
  readonly agyBin?: string;
  readonly cwd?: string;
  readonly effort?: string;
  readonly enableShellExec?: boolean;
  readonly modelId?: string;
  readonly onLogChunk?: (stream: "stderr" | "stdout", chunk: string) => void;
  readonly systemPrompt?: string;
  readonly tier?: AgentHarnessTier;
  readonly timeoutMs?: number;
}

export interface AgyCliJsonEnvelope {
  readonly conversationId: string;
  readonly durationMs: number;
  readonly result: string;
  readonly status: string;
  readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens: number };
}

export interface ClaudeCliModelAdapterOptions {
  readonly claudeBin?: string;
  readonly cwd?: string;
  readonly enableShellExec?: boolean;
  readonly modelId?: string;
  readonly onCost?: (costUsd: number) => void;
  readonly onLogChunk?: (stream: "stderr" | "stdout", chunk: string) => void;
  readonly systemPrompt?: string;
  readonly tier?: AgentHarnessTier;
  readonly timeoutMs?: number;
}

export interface ClaudeCliJsonEnvelope {
  readonly costUsd: number;
  readonly durationMs: number;
  readonly model: string;
  readonly result: string;
  readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number };
}

export interface ResolvedAgentModelConfig {
  readonly autoCompactMode: AgentAutoCompactMode;
  readonly compactThreshold: number;
  readonly contextLimit: number;
  readonly contextWindow?: number;
  readonly model: ModelAdapter;
  readonly modelId: string;
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly provider: AgentModelProvider;
  readonly systemPrompt: string;
  readonly tier: AgentHarnessTier;
}

export type SubqReasoningEffort = "high" | "low" | "max";

export type AgentModelProvider = "agy" | "claude" | "fireworks" | "subq";

export type AgentHarnessTier = "frontier-minimal" | "guided-scaffold";

export type AtifTrajectoryDiff = AtifTrajectoryDiffSpec;

export type RecordedModelTurn = RecordedModelTurnSpec;

export type RecordingModelAdapter = RecordingModelAdapterSpec;

export type ReplayModelAdapter = ReplayModelAdapterSpec;

export type ReplayModelAdapterOptions = ReplayModelAdapterOptionsSpec;

export const SUBQ_DEFAULT_MODEL_ID = "subq-savant-1.4" as const;

export const SUBQ_DEFAULT_COMPACT_THRESHOLD = 256_000;

export const SUBQ_DEFAULT_CONTEXT_LIMIT = 200;

export const SUBQ_DEFAULT_CONTEXT_WINDOW = 4_000_000;

export const SUBQ_DEFAULT_MAX_CONCURRENT_REQUESTS = 10;

export const SUBQ_DEFAULT_MAX_CONCURRENT_INPUT_TOKENS = 5_000_000;

export const SUBQ_MIN_RECOMMENDED_MAX_TOKENS = 16_000;

export const SUBQ_SAVANT_PRICING_PER_MILLION: AgentModelPricing = { "cachedInput": 0.01, "input": 0.1, "output": 0.5 };

export const FIREWORKS_DEFAULT_MODEL_ID = "accounts/fireworks/routers/kimi-k2p5-turbo" as const;

export const FIREWORKS_DEFAULT_COMPACT_THRESHOLD = 4000;

export const FIREWORKS_DEFAULT_CONTEXT_LIMIT = 40;

export const AGENT_TIER_PROFILES: Readonly<
  Record<AgentHarnessTier, AgentTierProfile>
> = { "frontier-minimal": { "autoCompactMode": "overflow_only", "compactThreshold": SUBQ_DEFAULT_COMPACT_THRESHOLD, "contextLimit": SUBQ_DEFAULT_CONTEXT_LIMIT, "description": "Minimal frontier-model profile: overflow-only fallback compaction, declarative context curation, and lean high-leverage tools.", "tier": "frontier-minimal" }, "guided-scaffold": { "autoCompactMode": "threshold", "compactThreshold": FIREWORKS_DEFAULT_COMPACT_THRESHOLD, "contextLimit": FIREWORKS_DEFAULT_CONTEXT_LIMIT, "description": "Guided lower-tier profile: automatic threshold compaction and full explicit structured retrieval tool suite.", "tier": "guided-scaffold" } };

export const DEFAULT_AGENT_SYSTEM_PROMPT = (["You run inside Lion's declarative reactive agent loop: each turn sends the active conversation view, executes any safe tools you call, and records every message, tool result, and decision in a lossless append-only Lion journal.", "How you plan and solve the task is yours to decide. Static workspace, recursion depth, tool-step, and budget boundaries are enforced by the host.", "Use lion-eval to run read-only Lion queries, aggregations, or proofs directly over the journal (including system_prompt, tool_schema, turn_history, subagent_run, message, session_message, active_decision, and tool_output_spill). Use board-post, board-eval, and board-commit to communicate across agents, subagents, workers, and Mission Control on the shared Lion messaging board (board/*) with Datalog inbox/open-item/contradiction queries, why provenance, assuming counterfactuals, and host-verified proof/prove & proof/smt certificates. Use subagent-invoke to delegate isolated subtasks on copy-on-write forks with optional custom instructions, returnSchemaJson, or trajectory capture. When shell-exec is enabled, pass a workload-matched timeout_s instead of polling.", "Working memory is curated declaratively via context-curate (omit, replace, or restore message seqs) without deleting L2 history; omit completed tool-call/result pairs together so tool pairing stays valid. Curate mainly at large subtask boundaries because editing earlier turns rebuilds provider prompt caches.", "Each turn appends a [harness] status line with turn count, active context size, cumulative tokens and cache hit rate, optional cost, and elapsed time. Reply without calling a tool when the task is complete."]).join("\n\n");

export const AGENT_TOOL_SCHEMAS = { "board-commit": tool({ "description": "Atomically commit structured Lion facts, channels, presence, acknowledgments, resolutions, or deductive rules to the shared agent messaging board database (host-only board/proof writes are forbidden and must use board-post proofProgramJson).", "inputSchema": z.strictObject({ "expectedRevision": (((z.number()).int()).nullable()).describe("Optional OCC expected revision number, or null."), "idempotencyKey": ((z.string()).nullable()).describe("Optional idempotency key for deduplicating retries, or null."), "programJson": (z.string()).describe("Lion JSON mutation program targeting board/* relations or collaborative rules.") }) }), "board-eval": tool({ "description": "Evaluate any read-only Lion Datalog query, why provenance, assuming counterfactual, db/search, proof/prove, proof/smt, proof/bounds, or TLA+ check directly against the live shared agent messaging board database.", "inputSchema": z.strictObject({ "programJson": (z.string()).describe("Read-only Lion JSON expression to evaluate over the shared messaging board database.") }) }), "board-post": tool({ "description": "Post a message, reply, handoff, blocker, claim, decision, acknowledgment, or resolution to the shared Lion agent messaging board, optionally attaching a Lion proof/prove, proof/smt, or TLA+ program verified by Lion's proof kernel.", "inputSchema": z.strictObject({ "ackMessageId": ((z.string()).nullable()).describe("Optional existing board/message ID to acknowledge, or null."), "body": (z.string()).describe("Message text (may be empty only when acknowledging or resolving via ackMessageId/resolveMessageId)."), "channel": ((z.string()).nullable()).describe("Board channel (e.g. general, coordination, handoffs, proofs, blockers), or null for general."), "claimTopic": ((z.string()).nullable()).describe("Optional structured board/claim topic key, or null."), "contradictsId": ((z.string()).nullable()).describe("Optional existing board/claim ID that this claim contradicts, or null."), "kind": ((z.enum(["note", "question", "answer", "handoff", "claim", "decision", "blocker", "proof", "alert", "resolution"])).nullable()).describe("Message kind, or null for note."), "mentions": ((z.array(z.string())).nullable()).describe("Optional target agent IDs (or [\"all\"] broadcast) to mention, or null."), "path": ((z.string()).nullable()).describe("Optional repository file path anchor surfaced in work/preflight, or null."), "proofProgramJson": ((z.string()).nullable()).describe("Optional Lion proof/prove, proof/smt, proof/bounds, or TLA+ JSON program verified by the host kernel and attached as board/proof, or null."), "replyTo": ((z.string()).nullable()).describe("Optional parent board/message ID to reply to, or null."), "requireValidProof": ((z.boolean()).nullable()).describe("When true, fail closed and refuse to commit unless proofProgramJson holds and passes proof/valid?, or null/false."), "resolveMessageId": ((z.string()).nullable()).describe("Optional open question/blocker/handoff message ID to mark resolved, or null."), "supersedesId": ((z.string()).nullable()).describe("Optional earlier board/claim ID superseded by this claim, or null."), "taskId": ((z.string()).nullable()).describe("Optional work/task ID linked to this message, or null.") }) }), "context-curate": tool({ "description": "Declaratively omit, replace, or restore message seqs in the active prompt view while keeping immutable L2 messages intact.", "inputSchema": z.strictObject({ "action": (z.enum(["omit", "replace", "restore"])).describe("Curation operation to apply."), "reason": ((z.string()).nullable()).describe("Optional rationale for omit, or null."), "seqs": (z.array((z.number()).int())).describe("Positive message sequence numbers to curate."), "summary": ((z.string()).nullable()).describe("Concise replacement summary when action is replace, or null.") }) }), "edit-file": tool({ "description": "Edit a file by replacing exactly one matching string.", "inputSchema": z.strictObject({ "new-string": (z.string()).describe("Replacement text."), "old-string": (z.string()).describe("Exact text to replace once."), "path": (z.string()).describe("File path to edit.") }) }), "glob-files": tool({ "description": "Find files matching a glob pattern inside the confined workspace root.", "inputSchema": z.strictObject({ "maxResults": (((z.number()).int()).nullable()).describe("Maximum matching paths to return, or null for default (100)."), "path": ((z.string()).nullable()).describe("Relative directory root to search under, or null for workspace root."), "pattern": (z.string()).describe("Glob pattern such as '**/*.ts' or '*.json'.") }) }), "grep-files": tool({ "description": "Search UTF-8 file contents inside the confined workspace root with a case-insensitive regex or substring pattern.", "inputSchema": z.strictObject({ "maxMatches": (((z.number()).int()).nullable()).describe("Maximum matching lines to return, or null for default (50)."), "path": ((z.string()).nullable()).describe("Relative directory or file path to search under, or null for workspace root."), "pattern": (z.string()).describe("Regex or literal substring pattern to search for.") }) }), "write-file": tool({ "description": "Create or overwrite a UTF-8 file inside the confined workspace root (creates parent directories automatically).", "inputSchema": z.strictObject({ "content": (z.string()).describe("Full UTF-8 contents to write."), "path": (z.string()).describe("Relative workspace file path to create or overwrite.") }) }), "lion-check": tool({ "description": "Statically analyze, lint, and generate RFC 6902 auto-fix patches for a Lion JSON program without running it.", "inputSchema": z.strictObject({ "applyFixes": ((z.boolean()).nullable()).describe("Pass true to return patched program, or null/false."), "programJson": (z.string()).describe("Lion JSON program as a string.") }) }), "lion-eval": tool({ "description": "Evaluate a pure, read-only Lion JSON program (queries, aggregations, proofs, or spill inspection) inside the safeStdlib sandbox.", "inputSchema": z.strictObject({ "programJson": (z.string()).describe("Lion JSON expression as a string.") }) }), "log-describe": tool({ "description": "Inspect observed column shapes, row counts, and optional samples of journal relations.", "inputSchema": z.strictObject({ "all": ((z.boolean()).nullable()).describe("Pass true to describe all relations, or null/false."), "cursor": (((z.number()).int()).nullable()).describe("Pagination cursor offset, or null."), "includeSamples": ((z.boolean()).nullable()).describe("Pass true to include bounded sample rows, or null/false."), "limit": (((z.number()).int()).nullable()).describe("Maximum rows to inspect, or null."), "relation": ((z.string()).nullable()).describe("Target relation name (defaults to message), or null.") }) }), "log-read": tool({ "description": "Read a sequence-range window of immutable L2 messages from the current session.", "inputSchema": z.strictObject({ "fromSeq": (((z.number()).int()).nullable()).describe("Starting message sequence number, or null."), "limit": (((z.number()).int()).nullable()).describe("Maximum messages to return, or null."), "toSeq": (((z.number()).int()).nullable()).describe("Ending message sequence number, or null.") }) }), "log-search": tool({ "description": "Run full-text BM25 search over journal relations such as message, agent_note, l0_entry, or tool_output_spill.", "inputSchema": z.strictObject({ "limit": (((z.number()).int()).nullable()).describe("Maximum matching rows, or null."), "query": (z.string()).describe("Search terms."), "relation": ((z.string()).nullable()).describe("Relation to search (defaults to message), or null.") }) }), "memory-commit": tool({ "description": "Commit structured Lion facts or rules to the agent's journaled LogicDatabase (agent_note, agent_decision, supersedes).", "inputSchema": z.strictObject({ "programJson": (z.string()).describe("Lion JSON mutation program.") }) }), "memory-preview": tool({ "description": "Preview counterfactual changes against the agent's journaled Lion memory using assuming without mutating state.", "inputSchema": z.strictObject({ "changesJson": (z.string()).describe("JSON array of Lion change forms."), "goalJson": (z.string()).describe("Lion find/query goal expression.") }) }), "memory-query": tool({ "description": "Run a read-only Lion query over the agent's journaled LogicDatabase inside the safeStdlib sandbox.", "inputSchema": z.strictObject({ "programJson": (z.string()).describe("Lion JSON query expression as a string.") }) }), "read-directory": tool({ "description": "List files in a directory.", "inputSchema": z.strictObject({ "path": (z.string()).describe("Directory path to read.") }) }), "read-file": tool({ "description": "Read a UTF-8 file from the workspace (middle-truncated with lossless spill when exceeding maxToolOutputChars).", "inputSchema": z.strictObject({ "path": (z.string()).describe("File path to read.") }) }), "sessions-list": tool({ "description": "List archived prior agent sessions in reverse chronological order.", "inputSchema": z.strictObject({ "limit": (((z.number()).int()).nullable()).describe("Maximum sessions to return, or null.") }) }), "sessions-read": tool({ "description": "Read a sequence window of immutable messages from an archived prior session.", "inputSchema": z.strictObject({ "fromSeq": (((z.number()).int()).nullable()).describe("Starting sequence number, or null."), "limit": (((z.number()).int()).nullable()).describe("Maximum messages to return, or null."), "sessionId": (z.string()).describe("Archived session identifier."), "toSeq": (((z.number()).int()).nullable()).describe("Ending sequence number, or null.") }) }), "sessions-search": tool({ "description": "Search archived prior session messages using Lion full-text retrieval.", "inputSchema": z.strictObject({ "limit": (((z.number()).int()).nullable()).describe("Maximum matching rows, or null."), "query": (z.string()).describe("Search terms.") }) }), "subagent-invoke": tool({ "description": "Spawn an isolated recursive CoW subagent fork sharing the host BudgetPool and depth/concurrency limits, with optional custom instructions, structured inputs, Lion returnSchemaJson, helper definitions, and lossless trajectory capture.", "inputSchema": z.strictObject({ "allowedToolsJson": ((z.string()).nullable()).describe("Optional JSON array of tool names permitted on the child fork (all other tools are declaratively blocked via policy_blocked_tool), or null."), "blockedToolsJson": ((z.string()).nullable()).describe("Optional JSON array of tool names declaratively blocked on the child fork via policy_blocked_tool, or null."), "helperDefinitionsJson": ((z.string()).nullable()).describe("Optional JSON array of persisted Lion define forms to seed into the child fork, or null."), "includeTrajectory": ((z.boolean()).nullable()).describe("Pass true to include the lossless child trajectory slice in the result, or null/false."), "inputsJson": ((z.string()).nullable()).describe("Optional JSON object of structured inputs rendered with bounded secret redaction, or null."), "instructions": ((z.string()).nullable()).describe("Optional child system prompt override (e.g. verbatim from system_prompt relation), or null."), "maxSteps": (((z.number()).int()).nullable()).describe("Optional child reconciliation step cap, or null."), "returnSchemaJson": ((z.string()).nullable()).describe("Optional Lion schema JSON expression to validate the child's final return value, or null."), "task": (z.string()).describe("Prompt/task for the child subagent.") }) }) };

export const SHELL_EXEC_TOOL_SCHEMA = { "shell-exec": tool({ "description": "Execute a shell command inside the configured policy-gated sandbox with a workload-matched timeout_s.", "inputSchema": z.strictObject({ "command": (z.string()).describe("Shell command to execute."), "timeout_s": (((z.number()).int()).nullable()).describe("Command timeout in seconds (bounded by host maxTimeoutS), or null for default.") }) }) };

const FRONTIER_MINIMAL_TOOL_KEYS = ["board-commit", "board-eval", "board-post", "context-curate", "edit-file", "glob-files", "grep-files", "lion-check", "lion-eval", "memory-commit", "read-directory", "read-file", "subagent-invoke", "write-file"] as const;

export const AGY_CLI_DEFAULT_BIN: string = "/Applications/Gemini.app/Contents/Helpers/agy";

export const AGY_DEFAULT_MODEL_ID: string = "gemini-4-neon-medium";

export const AGY_DEFAULT_EFFORT: string = "medium";

const AGY_MODEL_EFFORT_SUFFIX_RE: RegExp = /-(?:low|medium|high|xhigh|max)$/i;

export const AGY_NEON_PRICING_PER_MILLION: AgentModelPricing = { "cachedInput": 0.15, "input": 1.25, "output": 5 };

export const CLAUDE_CLI_DEFAULT_MODEL_ID: string = "haiku";

export const CLAUDE_CLI_DEFAULT_PRICING: AgentModelPricing = { "cachedInput": 0.1, "input": 1, "output": 5 };

const CLAUDE_JSON_FENCE_RE: RegExp = /```(?:json)?\s*([\s\S]*?)```/i;

export const ReplayDriftError = ReplayDriftErrorImpl;

export const buildAgentToolSchemas = (options: BuildAgentToolSchemasOptions = {  }): Record<string, unknown> => {
  const base = options.tier === "frontier-minimal" ? Object.fromEntries(FRONTIER_MINIMAL_TOOL_KEYS.map(((key) => [key, AGENT_TOOL_SCHEMAS[key]]))) : { ...(AGENT_TOOL_SCHEMAS) };
  if (options.enableShellExec === true) {
    {
      ((base as Record<string, unknown>))["shell-exec"] = SHELL_EXEC_TOOL_SCHEMA["shell-exec"];
    }
  }
  return base;
};

const toAgentToolCall = (call: {
  readonly input?: unknown;
  readonly toolCallId: string;
  readonly toolName: string;
}): AgentToolCall =>
  ({ "args": ((call.input ?? {  }) as Record<string, unknown>), "id": call.toolCallId, "tool": call.toolName });

const normalizeMaxOutputTokens = (requested: number | undefined): number | undefined => {
  if (requested === undefined) {
    {
      return undefined;
    }
  }
  return Math.max(SUBQ_MIN_RECOMMENDED_MAX_TOKENS, Math.floor(requested));
};

const toError = (err: unknown): Error =>
  err instanceof Error ? err : new Error(String(err));

const runWithRetry = <A>(operation: () => Effect.Effect<A, Error>, options: {
    readonly baseRetryDelayMs: number;
    readonly maxRetries: number;
    readonly maxRetryDelayMs: number;
    readonly random: () => number;
  }, attempt = 0): Effect.Effect<A, Error> =>
  Effect.catch(operation(), ((error) => {
  if ((attempt >= options.maxRetries) || !(isRetryableSubqError(error))) {
    {
      return Effect.fail(error);
    }
  }
  const delayMs = computeBackoffMs(attempt, options.baseRetryDelayMs, options.maxRetryDelayMs, options.random());
  const next = runWithRetry(operation, options, (attempt + 1));
  return delayMs > 0 ? Effect.flatMap(Effect.sleep(delayMs), (() => next)) : next;
}));

export const createSubqModelAdapter = (options: SubqModelAdapterOptions = {  }): ModelAdapter => {
  const modelId = options.modelId ?? SUBQ_DEFAULT_MODEL_ID;
  const reasoningEffort = options.reasoningEffort ?? "high";
  const maxConcurrentRequests = Math.max(1, (options.maxConcurrentRequests ?? SUBQ_DEFAULT_MAX_CONCURRENT_REQUESTS));
  const maxConcurrentInputTokens = Math.max(1, (options.maxConcurrentInputTokens ?? SUBQ_DEFAULT_MAX_CONCURRENT_INPUT_TOKENS));
  const maxRetries = Math.max(0, (options.maxRetries ?? 4));
  const baseRetryDelayMs = Math.max(0, (options.baseRetryDelayMs ?? 250));
  const maxRetryDelayMs = Math.max(baseRetryDelayMs, (options.maxRetryDelayMs ?? 8000));
  const random = options.random ?? Math.random;
  const clampedMaxOutputTokens = normalizeMaxOutputTokens(options.maxOutputTokens);
  const apiKey = (options.apiKey ?? process.env.SUBQ_API_KEY) ?? process.env.SUBQUADRATIC_API_KEY;
  const model = options.model ?? (createSubquadratic({ ...((apiKey === undefined ? {  } : { apiKey })), ...((options.baseURL === undefined ? {  } : { "baseURL": options.baseURL })), ...((options.fetch === undefined ? {  } : { "fetch": options.fetch })) }))(modelId);
  const requestSemaphore = Semaphore.makeUnsafe(maxConcurrentRequests);
  const tokenSemaphore = Semaphore.makeUnsafe(maxConcurrentInputTokens);
  const withConcurrencyGate = (estimatedTokens: number, effect: Effect.Effect<any, Error>) => {
  const tokenPermits = Math.min(maxConcurrentInputTokens, Math.max(1, estimatedTokens));
  return requestSemaphore.withPermit((tokenSemaphore.withPermits(tokenPermits))(effect));
};
  const activeTools = buildAgentToolSchemas({ ...((options.enableShellExec === undefined ? {  } : { "enableShellExec": options.enableShellExec })), ...((options.tier === undefined ? {  } : { "tier": options.tier })) });
  const invokeGenerate = (prompt: AgentModelPrompt, effort: SubqReasoningEffort, maxOutputTokens: number | undefined) => Effect.tryPromise({ "catch": toError, "try": (() => generateText({ ...((prompt.instructions === undefined ? {  } : { "instructions": prompt.instructions })), "maxRetries": 0, "messages": prompt.messages, model, "providerOptions": { "subquadratic": { "reasoningEffort": effort, "strictJsonSchema": true } }, "tools": (activeTools as unknown) as ToolSet, ...((maxOutputTokens === undefined ? {  } : { maxOutputTokens })) })) });
  const toAgentResponse = (res: {
    readonly finishReason?: string | undefined;
    readonly reasoning?: readonly {
      readonly providerMetadata?: Record<string, unknown> | undefined;
      readonly text?: string | undefined;
      readonly type?: string | undefined;
    }[];
    readonly text?: string | undefined;
    readonly toolCalls?: readonly {
      readonly input?: unknown;
      readonly toolCallId: string;
      readonly toolName: string;
    }[];
    readonly usage?: {
      readonly inputTokenDetails?:
        | { readonly cacheReadTokens?: number | undefined }
        | undefined;
      readonly inputTokens?: number | undefined;
      readonly outputTokenDetails?:
        | { readonly reasoningTokens?: number | undefined }
        | undefined;
      readonly outputTokens?: number | undefined;
    };
  }) => {
  const toolCalls = ((res.toolCalls ?? [])).map(toAgentToolCall);
  const reasoningInfo = extractEncryptedReasoning((res.reasoning ?? []));
  const usage = res.usage === undefined ? undefined : extractUsage(res.usage);
  return { ...((reasoningInfo.encryptedReasoning === undefined ? {  } : { "encryptedReasoning": reasoningInfo.encryptedReasoning })), ...((res.finishReason === undefined ? {  } : { "finishReason": res.finishReason })), "model": modelId, ...((reasoningInfo.reasoningText === undefined ? {  } : { "reasoning": reasoningInfo.reasoningText })), ...((res.text ? { "text": res.text } : {  })), ...((toolCalls.length > 0 ? { toolCalls } : {  })), ...((usage === undefined ? {  } : { usage })) };
};
  const resolvedSystemPrompt = options.systemPrompt === undefined ? DEFAULT_AGENT_SYSTEM_PROMPT : options.systemPrompt;
  return { "generate": ((request) => {
  const prompt = toModelPrompt(request, { "provider": "subq", ...((resolvedSystemPrompt.length > 0 ? { "systemPrompt": resolvedSystemPrompt } : {  })) });
  const estimatedInput = estimateMessagesTokens(prompt.messages) + (prompt.instructions === undefined ? 0 : estimateTokens(prompt.instructions));
  return withConcurrencyGate(estimatedInput, Effect.gen(function* () {
  const first = yield* runWithRetry((() => invokeGenerate(prompt, reasoningEffort, clampedMaxOutputTokens)), { baseRetryDelayMs, maxRetries, maxRetryDelayMs, random });
  const parsed = toAgentResponse(first);
  const isLengthBlank = ((parsed.finishReason === "length") && !((parsed.text && (parsed.text.length > 0)))) && ((parsed.toolCalls?.length ?? 0) === 0);
  if (!(isLengthBlank)) {
    {
      return parsed;
    }
  }
  const recovered = yield* runWithRetry((() => invokeGenerate(prompt, "low", undefined)), { baseRetryDelayMs, maxRetries, maxRetryDelayMs, random });
  const recoveredParsed = toAgentResponse(recovered);
  if (!((recoveredParsed.text && (recoveredParsed.text.length > 0))) && ((recoveredParsed.toolCalls?.length ?? 0) === 0)) {
    {
      return yield* Effect.fail(new Error("SubQ Savant exhausted output tokens on reasoning (finish_reason=length, empty content) even after low-effort recovery."));
    }
  }
  return recoveredParsed;
}));
}), "summarize": ((messages) => {
  const transcript = (messages.map(((m) => `[${m.role}] ${m.content}`))).join("\n");
  const prompt = `Summarize the key facts, decisions, and open work from this agent conversation concisely:\n\n${transcript}`;
  const estimatedInput = estimateTokens(prompt);
  return withConcurrencyGate(estimatedInput, runWithRetry((() => Effect.tryPromise({ "catch": toError, "try": (async () => {
  const res = await generateText({ "maxRetries": 0, model, prompt, "providerOptions": { "subquadratic": { "reasoningEffort": "low" } } });
  return res.text;
}) })), { baseRetryDelayMs, maxRetries, maxRetryDelayMs, random }));
}) };
};

export const createFireworksModelAdapter = (options: FireworksModelAdapterOptions = {  }): ModelAdapter => {
  const modelId = options.modelId ?? FIREWORKS_DEFAULT_MODEL_ID;
  const apiKey = options.apiKey ?? process.env.FIREWORKS_API_KEY;
  const model = options.model ?? (createFireworks({ ...((apiKey === undefined ? {  } : { apiKey })) }))(modelId);
  const activeTools = buildAgentToolSchemas({ ...((options.enableShellExec === undefined ? {  } : { "enableShellExec": options.enableShellExec })), ...((options.tier === undefined ? {  } : { "tier": options.tier })) });
  const resolvedSystemPrompt = options.systemPrompt === undefined ? DEFAULT_AGENT_SYSTEM_PROMPT : options.systemPrompt;
  return { "generate": ((request) => Effect.tryPromise({ "catch": toError, "try": (async () => {
  const prompt = toModelPrompt(request, { "provider": "fireworks", ...((resolvedSystemPrompt.length > 0 ? { "systemPrompt": resolvedSystemPrompt } : {  })) });
  const res = await generateText({ ...((prompt.instructions === undefined ? {  } : { "instructions": prompt.instructions })), "messages": prompt.messages, model, "tools": (activeTools as unknown) as ToolSet });
  const toolCalls = ((res.toolCalls ?? [])).map(toAgentToolCall);
  const usage = extractUsage(res.usage);
  return { "finishReason": res.finishReason, "model": modelId, ...((res.text ? { "text": res.text } : {  })), ...((toolCalls.length > 0 ? { toolCalls } : {  })), ...((usage === undefined ? {  } : { usage })) };
}) })), "summarize": ((messages) => Effect.tryPromise({ "catch": toError, "try": (async () => {
  const transcript = (messages.map(((m) => `[${m.role}] ${m.content}`))).join("\n");
  const res = await generateText({ model, "prompt": `Summarize the key facts, decisions, and open work from this agent conversation concisely:\n\n${transcript}` });
  return res.text;
}) })) };
};

const resolveExplicitTier = (raw: string | undefined, fallback: AgentHarnessTier): AgentHarnessTier => {
  const normalized = ((raw?.trim() ?? "")).toLowerCase();
  if ((normalized === "frontier-minimal") || (normalized === "guided-scaffold")) {
    {
      return normalized;
    }
  }
  return fallback;
};

export const resolveAgentModelFromEnv = (env: Readonly<Record<string, string | undefined>> = process.env): ResolvedAgentModelConfig => {
  const explicit = env.LION_AGENT_PROVIDER?.toLowerCase();
  const subqKey = env.SUBQ_API_KEY ?? env.SUBQUADRATIC_API_KEY;
  const useSubq = ((explicit === "subq") || (explicit === "subquadratic")) || ((explicit !== "fireworks") && Boolean(subqKey));
  const systemPrompt = env.LION_AGENT_SYSTEM_PROMPT ?? DEFAULT_AGENT_SYSTEM_PROMPT;
  if (explicit === "agy") {
    {
      const modelId = env.LION_AGENT_AGY_MODEL ?? AGY_DEFAULT_MODEL_ID;
      const effort = env.LION_AGENT_EFFORT ?? AGY_DEFAULT_EFFORT;
      const tier = resolveExplicitTier(env.LION_AGENT_TIER, "frontier-minimal");
      const profile = AGENT_TIER_PROFILES[tier];
      return { "autoCompactMode": profile.autoCompactMode, "compactThreshold": SUBQ_DEFAULT_COMPACT_THRESHOLD, "contextLimit": SUBQ_DEFAULT_CONTEXT_LIMIT, "model": createAgyModelAdapter({ effort, modelId, systemPrompt, tier }), modelId, "pricingPerMillionTokens": AGY_NEON_PRICING_PER_MILLION, "provider": "agy", systemPrompt, tier };
    }
  }
  if (explicit === "claude") {
    {
      const modelId = env.LION_AGENT_CLAUDE_MODEL ?? CLAUDE_CLI_DEFAULT_MODEL_ID;
      const tier = resolveExplicitTier(env.LION_AGENT_TIER, "frontier-minimal");
      const profile = AGENT_TIER_PROFILES[tier];
      return { "autoCompactMode": profile.autoCompactMode, "compactThreshold": SUBQ_DEFAULT_COMPACT_THRESHOLD, "contextLimit": SUBQ_DEFAULT_CONTEXT_LIMIT, "model": createClaudeCliModelAdapter({ modelId, systemPrompt, tier }), modelId, "pricingPerMillionTokens": CLAUDE_CLI_DEFAULT_PRICING, "provider": "claude", systemPrompt, tier };
    }
  }
  if (useSubq) {
    {
      const modelId = env.SUBQ_MODEL_ID ?? SUBQ_DEFAULT_MODEL_ID;
      const rawEffort = env.SUBQ_REASONING_EFFORT?.toLowerCase();
      const reasoningEffort = (rawEffort === "low") || (rawEffort === "max") ? rawEffort : "high";
      const tier = resolveExplicitTier(env.LION_AGENT_TIER, "frontier-minimal");
      const profile = AGENT_TIER_PROFILES[tier];
      const pricing = modelId === SUBQ_DEFAULT_MODEL_ID ? SUBQ_SAVANT_PRICING_PER_MILLION : undefined;
      return { "autoCompactMode": profile.autoCompactMode, "compactThreshold": SUBQ_DEFAULT_COMPACT_THRESHOLD, "contextLimit": SUBQ_DEFAULT_CONTEXT_LIMIT, "contextWindow": SUBQ_DEFAULT_CONTEXT_WINDOW, "model": createSubqModelAdapter({ ...((subqKey === undefined ? {  } : { "apiKey": subqKey })), modelId, reasoningEffort, systemPrompt, tier }), modelId, ...((pricing === undefined ? {  } : { "pricingPerMillionTokens": pricing })), "provider": "subq", systemPrompt, tier };
    }
  }
  const modelId = env.FIREWORKS_MODEL_ID ?? FIREWORKS_DEFAULT_MODEL_ID;
  const fireworksKey = env.FIREWORKS_API_KEY;
  const tier = resolveExplicitTier(env.LION_AGENT_TIER, "guided-scaffold");
  const profile = AGENT_TIER_PROFILES[tier];
  return { "autoCompactMode": profile.autoCompactMode, "compactThreshold": FIREWORKS_DEFAULT_COMPACT_THRESHOLD, "contextLimit": FIREWORKS_DEFAULT_CONTEXT_LIMIT, "model": createFireworksModelAdapter({ ...((fireworksKey === undefined ? {  } : { "apiKey": fireworksKey })), modelId, systemPrompt, tier }), modelId, "provider": "fireworks", systemPrompt, tier };
};

/** Parses headless `claude -p --output-format json` stdout into result text, USD cost, model, duration, and token usage. */
export const parseClaudeCliJsonOutput = (rawStdout: string): ClaudeCliJsonEnvelope => {
  const empty = { "costUsd": 0, "durationMs": 0, "model": "unknown", "result": "", "usage": { "cachedTokens": 0, "completionTokens": 0, "promptTokens": 0 } };
  const trimmed = rawStdout.trim();
  if (trimmed.length === 0) {
    return empty;
  }
  try {
    {
      const parsed = JSON.parse(trimmed);
      const rec = (Array.isArray(parsed) ? (parsed.find(((it: unknown) => (it !== null) && ((typeof it) === "object") && (((it as Record<string, unknown>)).type === "result"))) ?? {  }) : parsed) as Record<string, unknown>;
      const u = (rec.usage ?? {  }) as Record<string, unknown>;
      const mu = (rec.modelUsage ?? {  }) as Record<string, Record<string, unknown>>;
      const muKeys = Object.keys(mu);
      const firstKey = muKeys[0];
      const canonical = firstKey !== undefined ? String((mu[firstKey]?.canonicalModel ?? firstKey)) : "claude";
      return { "costUsd": Number((rec.total_cost_usd ?? 0)), "durationMs": Number((rec.duration_ms ?? 0)), "model": canonical, "result": String((rec.result ?? "")), "usage": { "cachedTokens": Number((u.cache_read_input_tokens ?? 0)), "completionTokens": Number((u.output_tokens ?? 0)), "promptTokens": (Number((u.input_tokens ?? 0)) + Number((u.cache_creation_input_tokens ?? 0))) } };
    }
  } catch (parseErr) {
    return { ...(empty), "result": trimmed };
  }
};

/** Parses a stateless Claude CLI response into either Lion Agent toolCalls or final answer text. */
export const parseClaudeCliStructuredTurn = (rawResult: string): AgentModelResponse => {
  const clean = rawResult.trim();
  const fenced = CLAUDE_JSON_FENCE_RE.exec(clean);
  const body = (fenced !== null) && (fenced[1] !== undefined) ? fenced[1].trim() : clean;
  const firstBrace = body.indexOf("{");
  const lastBrace = body.lastIndexOf("}");
  const jsonSlice = (firstBrace >= 0) && (lastBrace > firstBrace) ? body.slice(firstBrace, (lastBrace + 1)) : body;
  try {
    {
      const obj = JSON.parse(jsonSlice) as Record<string, unknown>;
      const rawCalls = obj.toolCalls;
      if (Array.isArray(rawCalls) && (rawCalls.length > 0)) {
        {
          const calls = [] as AgentToolCall[];
          for (let ci = 0; ci < rawCalls.length; ci += 1) {
            {
              const rc = rawCalls[ci] as Record<string, unknown>;
              const tName = String(((rc.tool ?? rc.name) ?? ""));
              if (tName.length > 0) {
                calls.push({ "args": (((rc.args !== null) && ((typeof rc.args) === "object") ? rc.args : {  }) as Readonly<Record<string, unknown>>), "id": String((rc.id ?? `claude-call-${ci}`)), "tool": tName });
              }
            }
          }
          if (calls.length > 0) {
            return { "text": String(((obj.thought ?? obj.text) ?? "")), "toolCalls": calls };
          }
        }
      }
      if (obj.answer !== undefined) {
        return { "text": String(obj.answer) };
      }
    }
  } catch (jsonErr) {
    undefined;
  }
  return { "text": clean };
};

/** Parses headless `agy --output-format json` stdout into response text, conversation id, duration, status, and token usage. */
export const parseAgyCliJsonOutput = (rawStdout: string): AgyCliJsonEnvelope => {
  const empty = { "conversationId": "", "durationMs": 0, "result": "", "status": "UNKNOWN", "usage": { "cachedTokens": 0, "completionTokens": 0, "promptTokens": 0, "reasoningTokens": 0 } };
  const trimmed = rawStdout.trim();
  if (trimmed.length === 0) {
    return empty;
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  const candidate = (firstBrace >= 0) && (lastBrace > firstBrace) ? trimmed.slice(firstBrace, (lastBrace + 1)) : trimmed;
  try {
    {
      const rec = JSON.parse(candidate) as Record<string, unknown>;
      const u = (rec.usage ?? {  }) as Record<string, unknown>;
      const structured = rec.structured_output;
      const resultText = (structured !== undefined) && (structured !== null) ? ((typeof structured) === "string" ? structured : JSON.stringify(structured)) : String((rec.response ?? ""));
      const durSec = Number((rec.duration_seconds ?? 0));
      return { "conversationId": String((rec.conversation_id ?? "")), "durationMs": Math.round((durSec * 1000)), "result": resultText, "status": String((rec.status ?? "SUCCESS")), "usage": { "cachedTokens": Number((u.cache_read_tokens ?? 0)), "completionTokens": Number((u.output_tokens ?? 0)), "promptTokens": Number((u.input_tokens ?? 0)), "reasoningTokens": Number((u.thinking_tokens ?? 0)) } };
    }
  } catch (_parseErr) {
    return { ...(empty), "result": trimmed };
  }
};

const buildCliBackedModelAdapter = (cfg: {
  readonly callIdPrefix: string;
  readonly enableShellExec: boolean;
  readonly hostLabel: string;
  readonly invokeOnce: (sysPromptText: string, promptText: string) => Promise<{ readonly costUsd: number; readonly result: string; readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens?: number } }>;
  readonly onCost?: ((costUsd: number) => void) | undefined;
  readonly systemPrompt?: string | undefined;
}): ModelAdapter => {
  const toolProtocol = `LION AGENT TOOL PROTOCOL (STRICT JSON RESPONSE REQUIRED):\nYou are the reasoning brain inside @lionlang/agent. Do NOT call any built-in ${cfg.hostLabel} tools — ONLY the Lion Agent tools below exist.\nReturn ONLY a JSON object with EITHER:\n1) {"thought": "brief plan", "toolCalls": [{"id": "c1", "tool": "<tool-name>", "args": {...}}]}\n2) {"answer": "final concise summary when the task is fully complete"}\n\nAVAILABLE LION TOOLS:\n- glob-files: {"pattern": "**/*.ts", "path": ".", "maxResults": 100}\n- grep-files: {"pattern": "regex-or-literal", "path": ".", "maxMatches": 50}\n- read-directory: {"path": "."}\n- read-file: {"path": "relative/path"}\n- edit-file: {"path": "relative/path", "old-string": "exact unique snippet", "new-string": "replacement"}\n- write-file: {"path": "relative/path", "content": "full utf8 content"}\n- lion-check: {"programJson": "[...]", "applyFixes": false}\n- lion-eval: {"programJson": "[...]"}\n- memory-query: {"programJson": "[...]"}\n- memory-commit: {"programJson": "[...]"}\n- log-search: {"query": "terms", "limit": 5, "relation": "message"}\n- log-read: {"fromSeq": 1, "toSeq": 10, "limit": 10}${cfg.enableShellExec ? "\n- shell-exec: {\"command\": \"shell command\", \"timeout_s\": 60}" : ""}`;
  let turnCounter: number = 0;
  return { "generate": ((req: AgentModelRequest) => Effect.tryPromise({ "catch": toError, "try": (async () => {
  turnCounter += 1;
  const sys = (req.systemPrompt ?? cfg.systemPrompt) ?? DEFAULT_AGENT_SYSTEM_PROMPT;
  const fullSys = `${sys}\n\n${toolProtocol}`;
  const lines = ["CONVERSATION:"] as string[];
  for (const m of req.messages) {
    lines.push(`[${m.role === "assistant" ? "assistant (prior step)" : m.role}] ${m.content}`);
  }
  lines.push("NEXT RESPONSE (RAW JSON ONLY — NO PROSE OUTSIDE JSON): Output ONE raw JSON object. To invoke Lion tools: {\"thought\":\"brief plan\",\"toolCalls\":[{\"id\":\"c1\",\"tool\":\"<name>\",\"args\":{...}}]}. ONLY after all edits and verification commands have succeeded: {\"answer\":\"concise verified summary\"}.");
  const promptBody = lines.join("\n\n");
  const envRes = await cfg.invokeOnce(fullSys, promptBody);
  let turn: AgentModelResponse = parseClaudeCliStructuredTurn(envRes.result);
  let totalCost: number = envRes.costUsd;
  let usage = envRes.usage;
  if ((turn.toolCalls === undefined) && !(envRes.result.includes("\"answer\""))) {
    {
      const repairPrompt = `${promptBody}\n\nFORMAT CORRECTION: Your previous reply was not valid JSON with \`toolCalls\` or \`answer\` (got: ${envRes.result.slice(0, 200)}). Reply NOW with ONLY a raw JSON object containing either {"thought":"...","toolCalls":[...]} to run your next Lion tool, or {"answer":"..."} if completely done.`;
      const retryRes = await cfg.invokeOnce(fullSys, repairPrompt);
      totalCost += retryRes.costUsd;
      usage = { "cachedTokens": (usage.cachedTokens + retryRes.usage.cachedTokens), "completionTokens": (usage.completionTokens + retryRes.usage.completionTokens), "promptTokens": (usage.promptTokens + retryRes.usage.promptTokens), "reasoningTokens": ((usage.reasoningTokens ?? 0) + (retryRes.usage.reasoningTokens ?? 0)) };
      turn = parseClaudeCliStructuredTurn(retryRes.result);
    }
  }
  if ((turn.toolCalls !== undefined) && (turn.toolCalls.length > 0)) {
    turn = { ...(turn), "toolCalls": turn.toolCalls.map(((tc: AgentToolCall, idx: number) => ({ ...(tc), "id": `${cfg.callIdPrefix}-t${turnCounter}-${idx}-${tc.id}` }))) };
  }
  if ((cfg.onCost !== undefined) && (totalCost > 0)) {
    cfg.onCost.call(undefined, totalCost);
  }
  return { ...(turn), usage };
}) })), "summarize": ((msgs: readonly { readonly content: string; readonly role: string }[]) => Effect.succeed(`Compacted ${msgs.length} prior messages.`)) };
};

/** Builds conflict-free headless `agy --output-format json` CLI arguments, omitting `--effort` when `modelId` already embeds an effort suffix (`-low`/`-medium`/`-high`/`-xhigh`/`-max`). */
export const buildAgyCliArgs = (modelId: string, effort: string | undefined, prompt: string): readonly string[] => {
  const args = ["--model", modelId];
  const trimmedEffort = effort?.trim() ?? "";
  const hasEffortSuffix = AGY_MODEL_EFFORT_SUFFIX_RE.test(modelId);
  if ((trimmedEffort.length > 0) && !(hasEffortSuffix)) {
    args.push("--effort", trimmedEffort);
  }
  args.push("--output-format", "json", "--disable-slash-commands", "-p", prompt);
  return args;
};

/** Creates a zero-API-key @lionlang/agent ModelAdapter backed by local Antigravity (`agy`) and Gemini 4 Neon in isolated stateless JSON mode so ONLY Lion Agent's confined workspace/shell tools and journal execute. */
export const createAgyModelAdapter = (options: AgyCliModelAdapterOptions = {  }): ModelAdapter => {
  const defaultBin = existsSync(AGY_CLI_DEFAULT_BIN) ? AGY_CLI_DEFAULT_BIN : "agy";
  const agyBin = options.agyBin ?? (process.env.LION_AGENT_BIN ?? defaultBin);
  const modelId = options.modelId ?? AGY_DEFAULT_MODEL_ID;
  const effort = options.effort;
  const timeoutMs = Math.max(10_000, Math.floor((options.timeoutMs ?? 180_000)));
  const enableShell = options.enableShellExec !== false;
  const invokeOnce = (sysPromptText: string, promptText: string) => new Promise<{ readonly costUsd: number; readonly result: string; readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens: number } }>(((resolve: (v: { readonly costUsd: number; readonly result: string; readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens: number } }) => void, reject: (e: Error) => void) => {
  const rawCombined = `${sysPromptText}\n\n${promptText}`;
  const combined = rawCombined.length > 180_000 ? `${rawCombined.slice(0, 12_000)}\n...[middle omitted]...\n${rawCombined.slice(-160_000)}` : rawCombined;
  const child = spawn(agyBin, buildAgyCliArgs(modelId, effort, combined), { "cwd": tmpdir(), "stdio": ["pipe", "pipe", "pipe"] });
  child.stdin.end();
  let out: string = "";
  let errOut: string = "";
  let settled: boolean = false;
  const timer = setTimeout((() => {
  if (!(settled)) {
    {
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`agy CLI timed out after ${timeoutMs}ms`));
    }
  }
}), timeoutMs);
  child.stdout.on("data", ((chunk: Buffer) => {
  out = `${out}${chunk.toString("utf8")}`;
}));
  child.stderr.on("data", ((chunk: Buffer) => {
  const s = chunk.toString("utf8");
  errOut = `${errOut}${s}`;
  if (options.onLogChunk !== undefined) {
    options.onLogChunk.call(undefined, "stderr", s);
  }
}));
  child.on("error", ((e: Error) => {
  if (!(settled)) {
    {
      settled = true;
      clearTimeout(timer);
      reject(e);
    }
  }
}));
  return child.on("close", ((code: number | null) => {
  if (!(settled)) {
    {
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`agy CLI exited with code ${code ?? -1}: ${errOut.slice(0, 500)}`));
      } else {
        {
          const parsed = parseAgyCliJsonOutput(out);
          resolve({ "costUsd": 0, "result": parsed.result, "usage": parsed.usage });
        }
      }
    }
  }
}));
}));
  return buildCliBackedModelAdapter({ "callIdPrefix": "agy", "enableShellExec": enableShell, "hostLabel": "Antigravity", invokeOnce, ...(options.systemPrompt !== undefined ? { "systemPrompt": options.systemPrompt } : {}) });
};

/** Creates a @lionlang/agent ModelAdapter backed by the local `claude` CLI in pure stateless JSON mode (`--tools "" --no-session-persistence`) so ONLY Lion Agent's own tools and journal execute. */
export const createClaudeCliModelAdapter = (options: ClaudeCliModelAdapterOptions = {  }): ModelAdapter => {
  const claudeBin = options.claudeBin ?? "claude";
  const modelId = options.modelId ?? CLAUDE_CLI_DEFAULT_MODEL_ID;
  const timeoutMs = Math.max(10_000, Math.floor((options.timeoutMs ?? 120_000)));
  const enableShell = options.enableShellExec !== false;
  const invokeOnce = (sysPromptText: string, promptText: string) => new Promise<ClaudeCliJsonEnvelope>(((resolve: (v: ClaudeCliJsonEnvelope) => void, reject: (e: Error) => void) => {
  const childEnv = { ...(process.env), "CLAUDECODE": undefined };
  const child = spawn(claudeBin, ["-p", "--output-format", "json", "--model", modelId, "--tools", "", "--strict-mcp-config", "--mcp-config", "{\"mcpServers\":{}}", "--disable-slash-commands", "--setting-sources", "", "--no-session-persistence", "--system-prompt", sysPromptText], { ...(options.cwd !== undefined ? { "cwd": options.cwd } : {}), "env": childEnv, "stdio": ["pipe", "pipe", "pipe"] });
  let out: string = "";
  let errOut: string = "";
  let settled: boolean = false;
  const timer = setTimeout((() => {
  if (!(settled)) {
    {
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`claude CLI timed out after ${timeoutMs}ms`));
    }
  }
}), timeoutMs);
  child.stdout.on("data", ((chunk: Buffer) => {
  out = `${out}${chunk.toString("utf8")}`;
}));
  child.stderr.on("data", ((chunk: Buffer) => {
  const s = chunk.toString("utf8");
  errOut = `${errOut}${s}`;
  if (options.onLogChunk !== undefined) {
    options.onLogChunk.call(undefined, "stderr", s);
  }
}));
  child.on("error", ((e: Error) => {
  if (!(settled)) {
    {
      settled = true;
      clearTimeout(timer);
      reject(e);
    }
  }
}));
  child.on("close", ((code: number | null) => {
  if (!(settled)) {
    {
      settled = true;
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(`claude CLI exited with code ${code ?? -1}: ${errOut.slice(0, 500)}`));
      } else {
        resolve(parseClaudeCliJsonOutput(out));
      }
    }
  }
}));
  child.stdin.write(promptText);
  return child.stdin.end();
}));
  return buildCliBackedModelAdapter({ "callIdPrefix": "claude", "enableShellExec": enableShell, "hostLabel": "Claude", invokeOnce, ...(options.onCost !== undefined ? { "onCost": options.onCost } : {}), ...(options.systemPrompt !== undefined ? { "systemPrompt": options.systemPrompt } : {}) });
};
