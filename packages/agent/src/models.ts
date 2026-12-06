// Generated from specs/agent/models.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lifted from packages/agent/src/models.ts
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { type ChildProcess, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { createFireworks } from "@ai-sdk/fireworks";
import { createSubquadratic } from "@ai-sdk/subquadratic";
import { generateText, type LanguageModel, type ModelMessage, tool, type ToolSet } from "ai";
import { Effect, Semaphore } from "effect";
import { z } from "zod";
import { clipAgyPrompt, estimateMessagesTokens, extractEncryptedReasoning, extractUsage, formatAgyDeltaPromptBody, formatResourceMeterLine, normalizeMaxOutputTokens, parseAgyStructuredTurn, runWithRetry, toAgentToolCall, toError, toModelPrompt } from "./model-helpers.ts";
import { type AtifTrajectoryDiff as AtifTrajectoryDiffSpec, type RecordedModelTurn as RecordedModelTurnSpec, type RecordingModelAdapter as RecordingModelAdapterSpec, ReplayDriftError as ReplayDriftErrorImpl, type ReplayModelAdapter as ReplayModelAdapterSpec, type ReplayModelAdapterOptions as ReplayModelAdapterOptionsSpec } from "./replay.ts";
import { type AgentAutoCompactMode, type AgentModelPricing, type AgentModelRequest, type AgentModelResponse, type AgentToolCall, estimateTokens, type ModelAdapter } from "./runtime.ts";
import { computeAgyUsageDelta, selectAgyFormatRepairMode, selectAgySessionAction, shouldIncludeAgyJsonSchema } from "./agy-session-kernel.ts";

export { computeBackoffMs, formatResourceMeterLine, isEncryptedReasoningTrace, isRetryableSubqError, parseAgyStructuredTurn, toModelMessages, toModelPrompt } from "./model-helpers.ts";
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
  readonly agyBin?: string | undefined;
  readonly cwd?: string | undefined;
  readonly effort?: string | undefined;
  readonly enableShellExec?: boolean | undefined;
  readonly jsonSchema?: string | false | undefined;
  readonly modelId?: string | undefined;
  readonly onLogChunk?: ((stream: "stderr" | "stdout", chunk: string) => void) | undefined;
  readonly persistent?: boolean | undefined;
  readonly systemPrompt?: string | undefined;
  readonly tier?: AgentHarnessTier | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface AgyCliJsonEnvelope {
  readonly conversationId: string;
  readonly durationMs: number;
  readonly result: string;
  readonly status: string;
  readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens: number };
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

export type AgentModelProvider = "agy" | "fireworks" | "subq";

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

export const AGENT_TOOL_SCHEMAS = { "board-commit": tool({ "description": "Atomically commit structured Lion facts, channels, presence, acknowledgments, resolutions, or deductive rules to the shared agent messaging board database (host-only board/proof writes are forbidden and must use board-post proofProgramJson).", "inputSchema": z.strictObject({ "expectedRevision": (((z.number()).int()).nullable()).describe("Optional OCC expected revision number, or null."), "idempotencyKey": ((z.string()).nullable()).describe("Optional idempotency key for deduplicating retries, or null."), "programJson": (z.string()).describe("Lion JSON mutation program targeting board/* relations or collaborative rules.") }) }), "board-eval": tool({ "description": "Evaluate any read-only Lion Datalog query, why provenance, assuming counterfactual, db/search, proof/prove, proof/smt, proof/bounds, or TLA+ check directly against the live shared agent messaging board database.", "inputSchema": z.strictObject({ "programJson": (z.string()).describe("Read-only Lion JSON expression to evaluate over the shared messaging board database.") }) }), "board-post": tool({ "description": "Post a message, reply, handoff, blocker, claim, decision, acknowledgment, or resolution to the shared Lion agent messaging board, optionally attaching a Lion proof/prove, proof/smt, or TLA+ program verified by Lion's proof kernel.", "inputSchema": z.strictObject({ "ackMessageId": ((z.string()).nullable()).describe("Optional existing board/message ID to acknowledge, or null."), "body": (z.string()).describe("Message text (may be empty only when acknowledging or resolving via ackMessageId/resolveMessageId)."), "channel": ((z.string()).nullable()).describe("Board channel (e.g. general, coordination, handoffs, proofs, blockers), or null for general."), "claimTopic": ((z.string()).nullable()).describe("Optional structured board/claim topic key, or null."), "contradictsId": ((z.string()).nullable()).describe("Optional existing board/claim ID that this claim contradicts, or null."), "kind": ((z.enum(["note", "question", "answer", "handoff", "claim", "decision", "blocker", "proof", "alert", "resolution"])).nullable()).describe("Message kind, or null for note."), "mentions": ((z.array(z.string())).nullable()).describe("Optional target agent IDs (or [\"all\"] broadcast) to mention, or null."), "path": ((z.string()).nullable()).describe("Optional repository file path anchor surfaced in work/preflight, or null."), "proofProgramJson": ((z.string()).nullable()).describe("Optional Lion proof/prove, proof/smt, proof/bounds, or TLA+ JSON program verified by the host kernel and attached as board/proof, or null."), "replyTo": ((z.string()).nullable()).describe("Optional parent board/message ID to reply to, or null."), "requireValidProof": ((z.boolean()).nullable()).describe("When true, fail closed and refuse to commit unless proofProgramJson holds and passes proof/valid?, or null/false."), "resolveMessageId": ((z.string()).nullable()).describe("Optional open question/blocker/handoff message ID to mark resolved, or null."), "supersedesId": ((z.string()).nullable()).describe("Optional earlier board/claim ID superseded by this claim, or null."), "taskId": ((z.string()).nullable()).describe("Optional work/task ID linked to this message, or null.") }) }), "context-curate": tool({ "description": "Declaratively omit, replace, or restore message seqs in the active prompt view while keeping immutable L2 messages intact.", "inputSchema": z.strictObject({ "action": (z.enum(["omit", "replace", "restore"])).describe("Curation operation to apply."), "reason": ((z.string()).nullable()).describe("Optional rationale for omit, or null."), "seqs": (z.array((z.number()).int())).describe("Positive message sequence numbers to curate."), "summary": ((z.string()).nullable()).describe("Concise replacement summary when action is replace, or null.") }) }), "edit-file": tool({ "description": "Edit a file by replacing exactly one matching string.", "inputSchema": z.strictObject({ "new-string": (z.string()).describe("Replacement text."), "old-string": (z.string()).describe("Exact text to replace once."), "path": (z.string()).describe("File path to edit.") }) }), "glob-files": tool({ "description": "Find files matching a glob pattern inside the confined workspace root.", "inputSchema": z.strictObject({ "maxResults": (((z.number()).int()).nullable()).describe("Maximum matching paths to return, or null for default (100)."), "path": ((z.string()).nullable()).describe("Relative directory root to search under, or null for workspace root."), "pattern": (z.string()).describe("Glob pattern such as '**/*.ts' or '*.json'.") }) }), "grep-files": tool({ "description": "Search UTF-8 file contents inside the confined workspace root with a case-insensitive regex or substring pattern.", "inputSchema": z.strictObject({ "maxMatches": (((z.number()).int()).nullable()).describe("Maximum matching lines to return, or null for default (50)."), "path": ((z.string()).nullable()).describe("Relative directory or file path to search under, or null for workspace root."), "pattern": (z.string()).describe("Regex or literal substring pattern to search for.") }) }), "write-file": tool({ "description": "Create or overwrite a UTF-8 file inside the confined workspace root (creates parent directories automatically).", "inputSchema": z.strictObject({ "content": (z.string()).describe("Full UTF-8 contents to write."), "path": (z.string()).describe("Relative workspace file path to create or overwrite.") }) }), "lion-check": tool({ "description": "Statically analyze, lint, and generate RFC 6902 auto-fix patches for a Lion JSON program without running it.", "inputSchema": z.strictObject({ "applyFixes": ((z.boolean()).nullable()).describe("Pass true to return patched program, or null/false."), "programJson": (z.string()).describe("Lion JSON program as a string.") }) }), "lion-eval": tool({ "description": "Evaluate a pure, read-only Lion JSON program (queries, aggregations, proofs, or spill inspection) inside the safeStdlib sandbox.", "inputSchema": z.strictObject({ "programJson": (z.string()).describe("Lion JSON expression as a string.") }) }), "log-describe": tool({ "description": "Inspect observed column shapes, row counts, and optional samples of journal relations.", "inputSchema": z.strictObject({ "all": ((z.boolean()).nullable()).describe("Pass true to describe all relations, or null/false."), "cursor": (((z.number()).int()).nullable()).describe("Pagination cursor offset, or null."), "includeSamples": ((z.boolean()).nullable()).describe("Pass true to include bounded sample rows, or null/false."), "limit": (((z.number()).int()).nullable()).describe("Maximum rows to inspect, or null."), "relation": ((z.string()).nullable()).describe("Target relation name (defaults to message), or null.") }) }), "log-read": tool({ "description": "Read a sequence-range window of immutable L2 messages from the current session.", "inputSchema": z.strictObject({ "fromSeq": (((z.number()).int()).nullable()).describe("Starting message sequence number, or null."), "limit": (((z.number()).int()).nullable()).describe("Maximum messages to return, or null."), "toSeq": (((z.number()).int()).nullable()).describe("Ending message sequence number, or null.") }) }), "log-search": tool({ "description": "Run full-text BM25 search over journal relations such as message, agent_note, l0_entry, or tool_output_spill.", "inputSchema": z.strictObject({ "limit": (((z.number()).int()).nullable()).describe("Maximum matching rows, or null."), "query": (z.string()).describe("Search terms."), "relation": ((z.string()).nullable()).describe("Relation to search (defaults to message), or null.") }) }), "memory-commit": tool({ "description": "Commit structured Lion facts or rules to the agent's journaled LogicDatabase (agent_note, agent_decision, supersedes).", "inputSchema": z.strictObject({ "programJson": (z.string()).describe("Lion JSON mutation program.") }) }), "memory-preview": tool({ "description": "Preview counterfactual changes against the agent's journaled Lion memory using assuming without mutating state.", "inputSchema": z.strictObject({ "changesJson": (z.string()).describe("JSON array of Lion change forms."), "goalJson": (z.string()).describe("Lion find/query goal expression.") }) }), "memory-query": tool({ "description": "Run a read-only Lion query over the agent's journaled LogicDatabase inside the safeStdlib sandbox.", "inputSchema": z.strictObject({ "programJson": (z.string()).describe("Lion JSON query expression as a string.") }) }), "read-directory": tool({ "description": "List files in a directory.", "inputSchema": z.strictObject({ "path": (z.string()).describe("Directory path to read.") }) }), "read-file": tool({ "description": "Read a UTF-8 file from the workspace (middle-truncated with lossless spill when exceeding maxToolOutputChars).", "inputSchema": z.strictObject({ "path": (z.string()).describe("File path to read.") }) }), "sessions-list": tool({ "description": "List archived prior agent sessions in reverse chronological order.", "inputSchema": z.strictObject({ "limit": (((z.number()).int()).nullable()).describe("Maximum sessions to return, or null.") }) }), "sessions-read": tool({ "description": "Read a sequence window of immutable messages from an archived prior session.", "inputSchema": z.strictObject({ "fromSeq": (((z.number()).int()).nullable()).describe("Starting sequence number, or null."), "limit": (((z.number()).int()).nullable()).describe("Maximum messages to return, or null."), "sessionId": (z.string()).describe("Archived session identifier."), "toSeq": (((z.number()).int()).nullable()).describe("Ending sequence number, or null.") }) }), "sessions-search": tool({ "description": "Search archived prior session messages using Lion full-text retrieval.", "inputSchema": z.strictObject({ "limit": (((z.number()).int()).nullable()).describe("Maximum matching rows, or null."), "query": (z.string()).describe("Search terms.") }) }), "subagent-invoke": tool({ "description": "Spawn an isolated recursive CoW subagent fork sharing the host BudgetPool and depth/concurrency limits, with optional custom instructions, structured inputs, Lion returnSchemaJson, helper definitions, and lossless trajectory capture.", "inputSchema": z.strictObject({ "allowedToolsJson": ((z.string()).nullable()).describe("Optional JSON array of tool names permitted on the child fork (all other tools are declaratively blocked via policy_blocked_tool), or null."), "blockedToolsJson": ((z.string()).nullable()).describe("Optional JSON array of tool names declaratively blocked on the child fork via policy_blocked_tool, or null."), "helperDefinitionsJson": ((z.string()).nullable()).describe("Optional JSON array of persisted Lion define forms to seed into the child fork, or null."), "includeTrajectory": ((z.boolean()).nullable()).describe("Pass true to include the lossless child trajectory slice in the result, or null/false."), "inputsJson": ((z.string()).nullable()).describe("Optional JSON object of structured inputs rendered with bounded secret redaction, or null."), "instructions": ((z.string()).nullable()).describe("Optional child system prompt override (e.g. verbatim from system_prompt relation), or null."), "maxSteps": (((z.number()).int()).nullable()).describe("Optional child reconciliation step cap, or null."), "returnSchemaJson": ((z.string()).nullable()).describe("Optional Lion schema JSON expression to validate the child's final return value, or null."), "task": (z.string()).describe("Prompt/task for the child subagent.") }) }), "multi-edit": tool({ "description": "Atomically apply multiple exact-match replacements to one file (validates all edits uniquely before writing).", "inputSchema": z.strictObject({ "edits": (z.array(z.strictObject({ "newString": (z.string()).describe("Replacement text."), "oldString": (z.string()).describe("Exact unique text to replace.") }))).describe("Ordered list of atomic replacements to apply."), "path": (z.string()).describe("Relative workspace file path to edit.") }) }) };

export const SHELL_EXEC_TOOL_SCHEMA = { "shell-exec": tool({ "description": "Execute a shell command inside the configured policy-gated sandbox with a workload-matched timeout_s.", "inputSchema": z.strictObject({ "command": (z.string()).describe("Shell command to execute."), "timeout_s": (((z.number()).int()).nullable()).describe("Command timeout in seconds (bounded by host maxTimeoutS), or null for default.") }) }) };

const FRONTIER_MINIMAL_TOOL_KEYS = ["board-commit", "board-eval", "board-post", "context-curate", "edit-file", "glob-files", "grep-files", "lion-check", "lion-eval", "memory-commit", "read-directory", "read-file", "subagent-invoke", "write-file", "multi-edit"] as const;

export const AGY_CLI_DEFAULT_BIN: string = "/Applications/Gemini.app/Contents/Helpers/agy";

export const AGY_DEFAULT_MODEL_ID: string = "gemini-4-neon-medium";

export const AGY_DEFAULT_EFFORT: string = "medium";

const AGY_MODEL_EFFORT_SUFFIX_RE: RegExp = /-(?:low|medium|high|xhigh|max)$/i;

export const AGY_NEON_PRICING_PER_MILLION: AgentModelPricing = { "cachedInput": 0.15, "input": 1.25, "output": 5 };

export const ReplayDriftError = ReplayDriftErrorImpl;

export const AGY_LION_TURN_JSON_SCHEMA: string = "{\"type\":\"object\",\"properties\":{\"answer\":{\"type\":\"string\"},\"thought\":{\"type\":\"string\"},\"toolCalls\":{\"type\":\"array\",\"items\":{\"type\":\"object\",\"properties\":{\"args\":{\"additionalProperties\":true,\"type\":\"object\"},\"id\":{\"type\":\"string\"},\"tool\":{\"type\":\"string\"}},\"required\":[\"id\",\"tool\",\"args\"]}}}}";

export const buildAgentToolSchemas = (options: BuildAgentToolSchemasOptions = {  }): Record<string, unknown> => {
  const base = options.tier === "frontier-minimal" ? Object.fromEntries(FRONTIER_MINIMAL_TOOL_KEYS.map(((key) => [key, AGENT_TOOL_SCHEMAS[key]]))) : { ...(AGENT_TOOL_SCHEMAS) };
  if (options.enableShellExec === true) {
    {
      ((base as Record<string, unknown>))["shell-exec"] = SHELL_EXEC_TOOL_SCHEMA["shell-exec"];
    }
  }
  return base;
};

export const createSubqModelAdapter = (options: SubqModelAdapterOptions = {  }): ModelAdapter => {
  const modelId = options.modelId ?? SUBQ_DEFAULT_MODEL_ID;
  const reasoningEffort = options.reasoningEffort ?? "high";
  const maxConcurrentRequests = Math.max(1, (options.maxConcurrentRequests ?? SUBQ_DEFAULT_MAX_CONCURRENT_REQUESTS));
  const maxConcurrentInputTokens = Math.max(1, (options.maxConcurrentInputTokens ?? SUBQ_DEFAULT_MAX_CONCURRENT_INPUT_TOKENS));
  const maxRetries = Math.max(0, (options.maxRetries ?? 4));
  const baseRetryDelayMs = Math.max(0, (options.baseRetryDelayMs ?? 250));
  const maxRetryDelayMs = Math.max(baseRetryDelayMs, (options.maxRetryDelayMs ?? 8000));
  const random = options.random ?? Math.random;
  const clampedMaxOutputTokens = normalizeMaxOutputTokens(options.maxOutputTokens, SUBQ_MIN_RECOMMENDED_MAX_TOKENS);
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

/** Parses headless `agy --output-format stream-json` NDJSON event streams into a canonical AgyCliJsonEnvelope (falling back cleanly to single-JSON parseAgyCliJsonOutput when non-stream output is passed). */
export const parseAgyStreamJsonOutput = (rawStdout: string): AgyCliJsonEnvelope => {
  const trimmed = rawStdout.trim();
  if (trimmed.length === 0) {
    return parseAgyCliJsonOutput("");
  }
  const lines = trimmed.split(/\r?\n/);
  let sawEvent: boolean = false;
  let conversationId: string = "";
  let status: string = "SUCCESS";
  let durationMs: number = 0;
  let accumText: string = "";
  let finalResult: string = "";
  let hasFinalResult: boolean = false;
  let promptTokens: number = 0;
  let completionTokens: number = 0;
  let cachedTokens: number = 0;
  let reasoningTokens: number = 0;
  for (const rawLine of lines) {
    {
      const line = rawLine.trim();
      if ((line.length === 0) || !(line.startsWith("{"))) {
        continue;
      }
      try {
        {
          const ev = JSON.parse(line) as Record<string, unknown>;
          const evType = ev["event"];
          if ((typeof evType) !== "string") {
            continue;
          }
          sawEvent = true;
          if ((typeof ev.conversation_id) === "string") {
            conversationId = ev.conversation_id as string;
          }
          if (evType === "step_update") {
            {
              const su = (ev.step_update ?? {  }) as Record<string, unknown>;
              if ((typeof su.text_delta) === "string") {
                accumText = `${accumText}${su.text_delta as string}`;
              }
              if ((typeof su.duration_seconds) === "number") {
                durationMs = Math.round(((su.duration_seconds as number) * 1000));
              }
              if ((su.usage !== undefined) && (su.usage !== null)) {
                {
                  const u = su.usage as Record<string, unknown>;
                  promptTokens = Number((u.input_tokens ?? promptTokens));
                  completionTokens = Number((u.output_tokens ?? completionTokens));
                  cachedTokens = Number((u.cache_read_tokens ?? cachedTokens));
                  reasoningTokens = Number((u.thinking_tokens ?? reasoningTokens));
                }
              }
            }
          }
          if (evType === "result") {
            {
              const r = (ev.result ?? {  }) as Record<string, unknown>;
              if ((typeof r.conversation_id) === "string") {
                conversationId = r.conversation_id as string;
              }
              if ((typeof r.status) === "string") {
                status = r.status as string;
              }
              if ((typeof r.duration_seconds) === "number") {
                durationMs = Math.round(((r.duration_seconds as number) * 1000));
              }
              if ((typeof r.response) === "string") {
                {
                  finalResult = r.response as string;
                  hasFinalResult = true;
                }
              } else if (r.structured_output !== undefined) {
                {
                  finalResult = JSON.stringify(r.structured_output);
                  hasFinalResult = true;
                }
              }
              if ((r.usage !== undefined) && (r.usage !== null)) {
                {
                  const u = r.usage as Record<string, unknown>;
                  promptTokens = Number((u.input_tokens ?? promptTokens));
                  completionTokens = Number((u.output_tokens ?? completionTokens));
                  cachedTokens = Number((u.cache_read_tokens ?? cachedTokens));
                  reasoningTokens = Number((u.thinking_tokens ?? reasoningTokens));
                }
              }
            }
          }
        }
      } catch (_ndErr) {
        undefined;
      }
    }
  }
  if (!(sawEvent)) {
    return parseAgyCliJsonOutput(rawStdout);
  }
  return { conversationId, durationMs, "result": (hasFinalResult ? finalResult : accumText), status, "usage": { cachedTokens, completionTokens, promptTokens, reasoningTokens } };
};

/** Formats a Lion AgentModelRequest into a lossless CLI prompt preserving compactionSummary, session memory/L0 guardrails, assistant toolCalls, tool names/call IDs, memory deltas, codelets, harness warnings, and resource meter. */
export const formatCliModelPromptBody = (req: AgentModelRequest): string => {
  const sections = [] as string[];
  if ((req.compactionSummary !== undefined) && ((req.compactionSummary.trim()).length > 0)) {
    sections.push(`COMPACTED CONVERSATION SUMMARY:\n${req.compactionSummary}`);
  }
  const baseMemory = req.frozenMemory ?? { "decisions": req.decisions, "notes": req.notes };
  const l0Entries = req.l0Entries ?? [];
  if ((baseMemory.decisions.length > 0) || (baseMemory.notes.length > 0) || (l0Entries.length > 0)) {
    sections.push(`SESSION MEMORY:\n${JSON.stringify({ "active_decisions": baseMemory.decisions, "l0_entries": l0Entries, "notes": baseMemory.notes })}`);
  }
  const convLines = ["CONVERSATION:"] as string[];
  for (const m of req.messages) {
    if (m.role === "assistant") {
      {
        const toolSuffix = (m.toolCalls !== undefined) && (m.toolCalls.length > 0) ? `\nTool calls requested: ${JSON.stringify(m.toolCalls)}` : "";
        convLines.push(`[assistant (prior step)] ${m.content}${toolSuffix}`);
      }
    } else if (m.role === "tool") {
      convLines.push(`[tool:${m.toolName ?? "tool"} call=${m.toolCallId ?? String(m.seq)}] ${m.content}`);
    } else {
      convLines.push(`[${m.role}] ${m.content}`);
    }
  }
  sections.push(convLines.join("\n\n"));
  if ((req.memoryDelta !== undefined) && ((req.memoryDelta.decisions.length > 0) || (req.memoryDelta.notes.length > 0))) {
    sections.push(`SESSION MEMORY UPDATE:\n${JSON.stringify(req.memoryDelta)}`);
  }
  if ((req.codelets !== undefined) && (req.codelets.length > 0)) {
    sections.push(`ACTIVE CODELETS:\n${JSON.stringify(req.codelets)}`);
  }
  if ((req.tailWarnings !== undefined) && (req.tailWarnings.length > 0)) {
    {
      const warnLines = [] as string[];
      for (const w of req.tailWarnings) {
        if ((w.trim()).length > 0) {
          warnLines.push(w);
        }
      }
      if (warnLines.length > 0) {
        sections.push(`HARNESS WARNINGS:\n${warnLines.join("\n")}`);
      }
    }
  }
  if (req.resourceMeter !== undefined) {
    sections.push(formatResourceMeterLine(req.resourceMeter));
  }
  sections.push("NEXT RESPONSE (RAW JSON ONLY — NO PROSE OUTSIDE JSON): Output ONE raw JSON object. To invoke Lion tools: {\"thought\":\"brief plan\",\"toolCalls\":[{\"id\":\"c1\",\"tool\":\"<name>\",\"args\":{...}}]}. ONLY after all edits and verification commands have succeeded: {\"answer\":\"concise verified summary\"}.");
  return sections.join("\n\n");
};

/** Deterministic lossless-task fallback compaction digest preserving the first user prompt and recent message excerpts whenever CLI summarization is unavailable or empty. */
export const buildFallbackCompactionSummary = (msgs: readonly { readonly content: string; readonly role: string }[]): string => {
  const parts = [] as string[];
  let firstUser: string = "";
  for (const m of msgs) {
    if ((firstUser.length === 0) && (m.role === "user") && ((m.content.trim()).length > 0)) {
      firstUser = m.content.slice(0, 1600);
    }
  }
  if (firstUser.length > 0) {
    parts.push(`ORIGINAL TASK:\n${firstUser}`);
  }
  const recent = msgs.slice(-4);
  const recentLines = [] as string[];
  for (const r of recent) {
    if ((r.content.trim()).length > 0) {
      recentLines.push(`[${r.role}] ${r.content.slice(0, 400)}`);
    }
  }
  parts.push(`RECENT CONTEXT (${msgs.length} prior messages compacted):\n${recentLines.join("\n")}`);
  return parts.join("\n\n");
};

/** Formats one user turn payload as an NDJSON line for `agy --input-format stream-json --output-format stream-json`. */
export const formatAgyStreamInputLine = (content: string): string =>
  `${JSON.stringify({ "event": "user", "message": { content, "role": "user" } })}\n`;

/** Builds conflict-free one-shot headless `agy --output-format stream-json` CLI arguments, omitting `--effort` when `modelId` already embeds an effort suffix and optionally attaching `--json-schema`. */
export const buildAgyCliArgs = (modelId: string, effort: string | undefined, prompt: string, jsonSchema: string | undefined = undefined): readonly string[] => {
  const args = ["--model", modelId];
  const trimmedEffort = ((effort ?? "")).trim() ?? "";
  const hasEffortSuffix = AGY_MODEL_EFFORT_SUFFIX_RE.test(modelId);
  if ((trimmedEffort.length > 0) && !(hasEffortSuffix)) {
    args.push("--effort", trimmedEffort);
  }
  args.push("--output-format", "stream-json", "--disable-slash-commands");
  if (shouldIncludeAgyJsonSchema((jsonSchema !== undefined), ((jsonSchema ?? "")).length)) {
    args.push("--json-schema", (jsonSchema ?? ""));
  }
  args.push("-p", prompt);
  return args;
};

/** Builds conflict-free persistent bidirectional `agy --input-format stream-json --output-format stream-json` CLI arguments with optional `--resume <conversationId>` and `--json-schema`. */
export const buildAgyPersistentArgs = (modelId: string, effort: string | undefined, resumeConversationId: string | undefined = undefined, jsonSchema: string | undefined = undefined): readonly string[] => {
  const args = ["--model", modelId];
  const trimmedEffort = ((effort ?? "")).trim() ?? "";
  const hasEffortSuffix = AGY_MODEL_EFFORT_SUFFIX_RE.test(modelId);
  if ((trimmedEffort.length > 0) && !(hasEffortSuffix)) {
    args.push("--effort", trimmedEffort);
  }
  args.push("--input-format", "stream-json", "--output-format", "stream-json", "--disable-slash-commands");
  const trimmedResume = ((resumeConversationId ?? "")).trim() ?? "";
  if (trimmedResume.length > 0) {
    args.push("--resume", trimmedResume);
  }
  if (shouldIncludeAgyJsonSchema((jsonSchema !== undefined), ((jsonSchema ?? "")).length)) {
    args.push("--json-schema", (jsonSchema ?? ""));
  }
  return args;
};

/** Creates a zero-API-key @lionlang/agent ModelAdapter backed by local Antigravity (`agy`) and Gemini 4 Neon in isolated os.tmpdir() persistent bidirectional stream-json mode with --json-schema enforcement, --resume crash recovery, kernel-verified delta-usage accounting, and deterministic close() cleanup. */
export const createAgyModelAdapter = (options: AgyCliModelAdapterOptions = {  }): ModelAdapter => {
  const defaultBin = existsSync(AGY_CLI_DEFAULT_BIN) ? AGY_CLI_DEFAULT_BIN : "agy";
  const agyBin = (options.agyBin ?? process.env.LION_AGENT_BIN) ?? defaultBin;
  const modelId = options.modelId ?? AGY_DEFAULT_MODEL_ID;
  const effort = options.effort;
  const timeoutMs = Math.max(10_000, Math.floor((options.timeoutMs ?? 300_000)));
  const enableShell = options.enableShellExec !== false;
  const persistent = options.persistent !== false;
  const resolvedSchema = options.jsonSchema === false ? undefined : (options.jsonSchema ?? AGY_LION_TURN_JSON_SCHEMA);
  const toolProtocol = `LION AGENT TOOL PROTOCOL (STRICT JSON RESPONSE REQUIRED):\nYou are the reasoning brain inside @lionlang/agent. Do NOT call any built-in Antigravity tools — ONLY the Lion Agent tools below exist.\nReturn ONLY a JSON object with EITHER:\n1) {"thought": "brief plan", "toolCalls": [{"id": "c1", "tool": "<tool-name>", "args": {...}}]}\n2) {"answer": "final concise summary when the task is fully complete"}\nBatch independent reads cleanly and transition to editing specs/ and running verification early once the target files are identified.\n\nAVAILABLE LION TOOLS:\n- glob-files: {"pattern": "**/*.ts", "path": ".", "maxResults": 100}\n- grep-files: {"pattern": "regex-or-literal", "path": ".", "maxMatches": 50}\n- read-directory: {"path": "."}\n- read-file: {"path": "relative/path"}\n- edit-file: {"path": "relative/path", "old-string": "exact unique snippet", "new-string": "replacement"}\n- multi-edit: {"path": "relative/path", "edits": [{"oldString": "exact snippet 1", "newString": "replacement 1"}]}\n- write-file: {"path": "relative/path", "content": "full utf8 content"}\n- lion-check: {"programJson": "[...]", "applyFixes": false}\n- lion-eval: {"programJson": "[...]"}\n- memory-query: {"programJson": "[...]"}\n- memory-commit: {"programJson": "[...]"}\n- memory-preview: {"changesJson": "[...]", "goalJson": "[...]"}\n- context-curate: {"action": "omit|replace|restore", "seqs": [1], "reason": null, "summary": null}\n- log-search: {"query": "terms", "limit": 5, "relation": "message"}\n- log-read: {"fromSeq": 1, "toSeq": 10, "limit": 10}\n- board-post: {"body": "message", "channel": "coordination", "kind": "note", "mentions": null, "taskId": null}\n- board-eval: {"programJson": "[...]"}\n- board-commit: {"programJson": "[...]"}\n- subagent-invoke: {"task": "subtask prompt", "instructions": null, "maxSteps": 12}${enableShell ? "\n- shell-exec: {\"command\": \"shell command\", \"timeout_s\": 60}" : ""}`;
  let turnCounter: number = 0;
  let activeChild = null as ChildProcess | null;
  let conversationId: string = "";
  let sentMsgCount: number = 0;
  let lastSysPrompt: string = "";
  let prevPromptTok: number = 0;
  let prevCompTok: number = 0;
  let prevCacheTok: number = 0;
  let prevReasonTok: number = 0;
  let stdoutBuf: string = "";
  let errOut: string = "";
  let pendingTurn = null as { accumText: string; readonly reject: (e: Error) => void; readonly resolve: (v: { readonly result: string; readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens: number } }) => void; readonly timer: ReturnType<typeof setTimeout> } | null;
  const closeSession = (): void => {
  if (pendingTurn !== null) {
    {
      const pt = pendingTurn;
      pendingTurn = null;
      clearTimeout(pt.timer);
      pt.reject(new Error("Agy persistent stream-json session closed."));
    }
  }
  if (activeChild !== null) {
    {
      const ch = activeChild;
      activeChild = null;
      try {
        if ((ch.stdin !== null) && (ch.stdin !== undefined)) {
          ch.stdin.end();
        }
      } catch (_e1) {
        undefined;
      }
      try {
        if ((ch.exitCode === null) && !(ch.killed)) {
          ch.kill("SIGTERM");
        }
      } catch (_e2) {
        undefined;
      }
      try {
        ch.unref();
      } catch (_e3) {
        undefined;
      }
    }
  }
};
  const processNdjsonLine = (rawLine: string): void => {
  const line = rawLine.trim();
  if ((line.length === 0) || !(line.startsWith("{"))) {
    return;
  }
  try {
    {
      const ev = JSON.parse(line) as Record<string, unknown>;
      const evType = ev["event"];
      if ((typeof evType) !== "string") {
        return;
      }
      if ((typeof ev.conversation_id) === "string") {
        conversationId = ev.conversation_id as string;
      }
      if ((evType === "step_update") && (pendingTurn !== null)) {
        {
          const su = (ev.step_update ?? {  }) as Record<string, unknown>;
          if ((typeof su.text_delta) === "string") {
            pendingTurn.accumText = `${pendingTurn.accumText}${su.text_delta as string}`;
          }
        }
      }
      if ((evType === "result") && (pendingTurn !== null)) {
        {
          const pt = pendingTurn;
          pendingTurn = null;
          clearTimeout(pt.timer);
          if (activeChild !== null) {
            try {
              activeChild.unref();
            } catch (_uErr) {
              undefined;
            }
          }
          const r = (ev.result ?? {  }) as Record<string, unknown>;
          if ((typeof r.conversation_id) === "string") {
            conversationId = r.conversation_id as string;
          }
          const rStatus = (typeof r.status) === "string" ? (r.status as string) : "SUCCESS";
          const rErr = (typeof r.error) === "string" ? (r.error as string) : "";
          if ((rStatus === "ERROR") || (rErr.length > 0)) {
            {
              pt.reject(new Error(`agy stream-json turn error: ${rErr.length > 0 ? rErr : rStatus}`));
              return;
            }
          }
          const structured = r.structured_output;
          const resultText = (structured !== undefined) && (structured !== null) ? ((typeof structured) === "string" ? (structured as string) : JSON.stringify(structured)) : ((typeof r.response) === "string" ? (r.response as string) : pt.accumText);
          const u = (r.usage ?? {  }) as Record<string, unknown>;
          const currPrompt = Number((u.input_tokens ?? 0));
          const currComp = Number((u.output_tokens ?? 0));
          const currCache = Number((u.cache_read_tokens ?? 0));
          const currReason = Number((u.thinking_tokens ?? 0));
          const deltaPrompt = computeAgyUsageDelta(currPrompt, prevPromptTok);
          const deltaComp = computeAgyUsageDelta(currComp, prevCompTok);
          const deltaCache = computeAgyUsageDelta(currCache, prevCacheTok);
          const deltaReason = computeAgyUsageDelta(currReason, prevReasonTok);
          prevPromptTok = Math.max(prevPromptTok, currPrompt);
          prevCompTok = Math.max(prevCompTok, currComp);
          prevCacheTok = Math.max(prevCacheTok, currCache);
          prevReasonTok = Math.max(prevReasonTok, currReason);
          pt.resolve({ "result": resultText, "usage": { "cachedTokens": deltaCache, "completionTokens": deltaComp, "promptTokens": deltaPrompt, "reasoningTokens": deltaReason } });
        }
      }
    }
  } catch (_ndErr) {
    undefined;
  }
};
  const ensurePersistentChild = (resumeId: string | undefined): ChildProcess => {
  if ((activeChild !== null) && (activeChild.exitCode === null) && !(activeChild.killed)) {
    return activeChild;
  }
  const ch = spawn(agyBin, buildAgyPersistentArgs(modelId, effort, resumeId, resolvedSchema), { "cwd": tmpdir(), "stdio": ["pipe", "pipe", "pipe"] });
  activeChild = ch;
  stdoutBuf = "";
  errOut = "";
  if ((ch.stdout !== null) && (ch.stdout !== undefined)) {
    ch.stdout.on("data", ((chunk: Buffer) => {
  if (activeChild !== ch) {
    return;
  }
  const s = chunk.toString("utf8");
  if (options.onLogChunk !== undefined) {
    options.onLogChunk.call(undefined, "stdout", s);
  }
  stdoutBuf = `${stdoutBuf}${s}`;
  const parts = stdoutBuf.split("\n");
  stdoutBuf = parts.pop() ?? "";
  for (const part of parts) {
    processNdjsonLine(part);
  }
}));
  }
  if ((ch.stderr !== null) && (ch.stderr !== undefined)) {
    ch.stderr.on("data", ((chunk: Buffer) => {
  if (activeChild !== ch) {
    return;
  }
  const s = chunk.toString("utf8");
  errOut = (`${errOut}${s}`).slice(-4000);
  if (options.onLogChunk !== undefined) {
    options.onLogChunk.call(undefined, "stderr", s);
  }
}));
  }
  ch.on("error", ((e: Error) => {
  if (activeChild !== ch) {
    return;
  }
  if (activeChild === ch) {
    activeChild = null;
  }
  if (pendingTurn !== null) {
    {
      const pt = pendingTurn;
      pendingTurn = null;
      clearTimeout(pt.timer);
      pt.reject(e);
    }
  }
}));
  ch.on("close", ((code: number | null) => {
  if (activeChild !== ch) {
    return;
  }
  if (stdoutBuf.length > 0) {
    {
      processNdjsonLine(stdoutBuf);
      stdoutBuf = "";
    }
  }
  if (activeChild === ch) {
    activeChild = null;
  }
  if (pendingTurn !== null) {
    {
      const pt = pendingTurn;
      pendingTurn = null;
      clearTimeout(pt.timer);
      pt.reject(new Error(`agy persistent stream-json exited with code ${code ?? -1}: ${errOut.slice(0, 500)}`));
    }
  }
}));
  return ch;
};
  const sendPersistentTurn = (promptText: string, resumeId: string | undefined) => new Promise<{ readonly result: string; readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens: number } }>(((resolve: (v: { readonly result: string; readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens: number } }) => void, reject: (e: Error) => void) => {
  const ch = ensurePersistentChild(resumeId);
  try {
    ch.ref();
  } catch (_rErr) {
    undefined;
  }
  const timer = setTimeout((() => {
  if (pendingTurn !== null) {
    {
      const pt = pendingTurn;
      pendingTurn = null;
      closeSession();
      pt.reject(new Error(`agy persistent stream-json timed out after ${timeoutMs}ms`));
    }
  }
}), timeoutMs);
  pendingTurn = { "accumText": "", reject, resolve, timer };
  if (ch.stdin === null) {
    {
      closeSession();
      return;
    }
  }
  return ch.stdin.write(formatAgyStreamInputLine(promptText));
}));
  const sendOneShotTurn = (promptText: string, schemaOverride: string | undefined = resolvedSchema) => new Promise<{ readonly result: string; readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens: number } }>(((resolve: (v: { readonly result: string; readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens: number } }) => void, reject: (e: Error) => void) => {
  const child = spawn(agyBin, buildAgyCliArgs(modelId, effort, promptText, schemaOverride), { "cwd": tmpdir(), "stdio": ["pipe", "pipe", "pipe"] });
  child.stdin.end();
  let out: string = "";
  let oneErr: string = "";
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
  const s = chunk.toString("utf8");
  out = `${out}${s}`;
  if (options.onLogChunk !== undefined) {
    options.onLogChunk.call(undefined, "stdout", s);
  }
}));
  child.stderr.on("data", ((chunk: Buffer) => {
  const s = chunk.toString("utf8");
  oneErr = `${oneErr}${s}`;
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
        reject(new Error(`agy CLI exited with code ${code ?? -1}: ${oneErr.slice(0, 500)}`));
      } else {
        {
          const parsed = parseAgyStreamJsonOutput(out);
          resolve({ "result": parsed.result, "usage": parsed.usage });
        }
      }
    }
  }
}));
}));
  return { "close": closeSession, "generate": ((req: AgentModelRequest) => Effect.tryPromise({ "catch": toError, "try": (async () => {
  turnCounter += 1;
  const sys = (req.systemPrompt ?? options.systemPrompt) ?? DEFAULT_AGENT_SYSTEM_PROMPT;
  const fullSys = `${sys}\n\n${toolProtocol}`;
  let envRes = { "result": "", "usage": { "cachedTokens": 0, "completionTokens": 0, "promptTokens": 0, "reasoningTokens": 0 } } as { readonly result: string; readonly usage: { readonly cachedTokens: number; readonly completionTokens: number; readonly promptTokens: number; readonly reasoningTokens: number } };
  if (!(persistent)) {
    envRes = await sendOneShotTurn(clipAgyPrompt(`${fullSys}\n\n${formatCliModelPromptBody(req)}`));
  } else {
    {
      const isAlive = (activeChild !== null) && (activeChild.exitCode === null) && !(activeChild.killed);
      const action = selectAgySessionAction(isAlive, (conversationId.length > 0), req.messages.length, sentMsgCount, (fullSys === lastSysPrompt));
      if (action === "reset") {
        {
          closeSession();
          conversationId = "";
          sentMsgCount = 0;
          prevPromptTok = 0;
          prevCompTok = 0;
          prevCacheTok = 0;
          prevReasonTok = 0;
          lastSysPrompt = fullSys;
          envRes = await sendPersistentTurn(clipAgyPrompt(`${fullSys}\n\n${formatCliModelPromptBody(req)}`), undefined);
        }
      } else {
        envRes = await sendPersistentTurn(clipAgyPrompt(formatAgyDeltaPromptBody(req, sentMsgCount)), (action === "resume" ? conversationId : undefined));
      }
      sentMsgCount = req.messages.length;
    }
  }
  let turn: AgentModelResponse = parseAgyStructuredTurn(envRes.result);
  let usage = envRes.usage;
  if ((turn.toolCalls === undefined) && !(envRes.result.includes("\"answer\""))) {
    {
      const repairPrompt = `FORMAT CORRECTION: Your previous reply was not valid JSON with toolCalls or answer (got: ${envRes.result.slice(0, 200)}). Reply NOW with ONLY ONE JSON object containing {"thought":"...","toolCalls":[...]} or {"answer":"..."}.`;
      const retryAlive = (activeChild !== null) && (activeChild.exitCode === null) && !(activeChild.killed);
      const repairMode = selectAgyFormatRepairMode(persistent, retryAlive, (conversationId.length > 0));
      const fullRepairPrompt = clipAgyPrompt(`${fullSys}\n\n${formatCliModelPromptBody(req)}\n\n${repairPrompt}`);
      const retryRes = repairMode === "continue" ? (await sendPersistentTurn(repairPrompt, undefined)) : (repairMode === "resume" ? (await sendPersistentTurn(repairPrompt, conversationId)) : (persistent ? (await sendPersistentTurn(fullRepairPrompt, undefined)) : (await sendOneShotTurn(fullRepairPrompt))));
      usage = { "cachedTokens": (usage.cachedTokens + retryRes.usage.cachedTokens), "completionTokens": (usage.completionTokens + retryRes.usage.completionTokens), "promptTokens": (usage.promptTokens + retryRes.usage.promptTokens), "reasoningTokens": ((usage.reasoningTokens ?? 0) + (retryRes.usage.reasoningTokens ?? 0)) };
      turn = parseAgyStructuredTurn(retryRes.result);
    }
  }
  if ((turn.toolCalls !== undefined) && (turn.toolCalls.length > 0)) {
    turn = { ...(turn), "toolCalls": turn.toolCalls.map(((tc: AgentToolCall, idx: number) => ({ ...(tc), "id": `agy-t${turnCounter}-${idx}-${tc.id}` }))) };
  }
  return { ...(turn), usage };
}) })), "summarize": ((msgs: readonly { readonly content: string; readonly role: string }[]) => Effect.tryPromise({ "catch": toError, "try": (async () => {
  const fallback = buildFallbackCompactionSummary(msgs);
  const transcript = (msgs.map(((m) => `[${m.role}] ${m.content.slice(0, 2000)}`))).join("\n\n");
  try {
    {
      const sumRes = await sendOneShotTurn(clipAgyPrompt(`Summarize the agent conversation concisely as plain text. You MUST preserve: (1) the exact original user task, requirements, and target files, (2) files already read/edited and key findings, (3) verification status and remaining steps. Do NOT call tools.\n\nCONVERSATION TO COMPACT:\n\n${transcript.slice(0, 32_000)}`), undefined);
      const cleanSummary = sumRes.result.trim();
      if (cleanSummary.length > 20) {
        return cleanSummary;
      }
      return fallback;
    }
  } catch (_sumErr) {
    return fallback;
  }
}) })) };
};
