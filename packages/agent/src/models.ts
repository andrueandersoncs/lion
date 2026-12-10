import { existsSync } from "node:fs";
import { createFireworks } from "@ai-sdk/fireworks";
import { createSubquadratic } from "@ai-sdk/subquadratic";
import {
  type LionProgramJsonSchemaOptions,
  lionProgramJsonSchema,
} from "@lionlang/core/logic/json-schema";
import {
  generateText,
  type LanguageModel,
  type ModelMessage,
  type ToolSet,
  tool,
} from "ai";
import { Effect, Semaphore } from "effect";
import { z } from "zod";
import {
  normalizeAgyTurnTimeoutMs,
  selectAgyFormatRepairMode,
  selectAgySessionAction,
  shouldIncludeAgyJsonSchema,
} from "./agy-session-kernel.ts";
import { createAgySubprocessRunner } from "./agy-transport.ts";
import {
  buildClaudeCodeCliArgs,
  buildClaudeCodePersistentArgs,
  CLAUDE_CODE_DEFAULT_MODEL_ID,
  CLAUDE_CODE_PRICING_PER_MILLION,
  formatClaudeCodeStreamInputLine,
  normalizeClaudeCodeNdjson,
  normalizeClaudeCodeStreamEvent,
  resolveAgentProviderChoice,
  resolveClaudeCodeBinary,
} from "./claude-code.ts";
import {
  normalizeConstrainedSchemaDialect,
  providerSupportsConstrainedLionSchema,
  resolveConstrainedLionSchemaMode,
} from "./constrained-schema-kernel.ts";
import { DEFAULT_TOOL_CATALOG } from "./context-helpers.ts";
import {
  computeLmStudioCompactThreshold,
  createLmStudioModelAdapter,
  LMSTUDIO_DEFAULT_CONTEXT_LIMIT,
  LMSTUDIO_DEFAULT_CONTEXT_WINDOW,
  LMSTUDIO_PRICING_PER_MILLION,
  normalizeLmStudioModelId,
} from "./lmstudio.ts";
import {
  clipAgyPrompt,
  estimateMessagesTokens,
  extractEncryptedReasoning,
  extractUsage,
  formatAgyDeltaPromptBody,
  formatResourceMeterLine,
  normalizeMaxOutputTokens,
  parseAgyStructuredTurn,
  runWithRetry,
  toAgentToolCall,
  toError,
  toModelPrompt,
} from "./model-helpers.ts";
import {
  type AtifTrajectoryDiff as AtifTrajectoryDiffSpec,
  type RecordedModelTurn as RecordedModelTurnSpec,
  type RecordingModelAdapter as RecordingModelAdapterSpec,
  ReplayDriftError as ReplayDriftErrorImpl,
  type ReplayModelAdapterOptions as ReplayModelAdapterOptionsSpec,
  type ReplayModelAdapter as ReplayModelAdapterSpec,
} from "./replay.ts";
import {
  type AgentAutoCompactMode,
  type AgentModelPricing,
  type AgentModelRequest,
  type AgentModelResponse,
  type AgentToolCall,
  estimateTokens,
  type ModelAdapter,
} from "./runtime.ts";

export {
  computeAgyUsageDelta,
  normalizeAgyTurnTimeoutMs,
} from "./agy-session-kernel.ts";
export {
  CLAUDE_CODE_DEFAULT_MODEL_ID,
  CLAUDE_CODE_PRICING_PER_MILLION,
  isClaudeModelId,
  resolveAgentProviderChoice,
  resolveClaudeCodeModel,
} from "./claude-code.ts";
export {
  computeLmStudioCompactThreshold,
  computeLmStudioOutputBudget,
  createLmStudioModelAdapter,
  isLmStudioModelId,
  LMSTUDIO_DEFAULT_BASE_URL,
  LMSTUDIO_DEFAULT_CONTEXT_LIMIT,
  LMSTUDIO_DEFAULT_CONTEXT_WINDOW,
  LMSTUDIO_DEFAULT_MODEL_ID,
  LMSTUDIO_DEFAULT_PARALLEL,
  LMSTUDIO_PRICING_PER_MILLION,
  normalizeLmStudioModelId,
  normalizeLmStudioToolName,
  parseLmStudioXmlToolCalls,
  resolveLmStudioParallelism,
} from "./lmstudio.ts";
export {
  computeBackoffMs,
  formatResourceMeterLine,
  isEncryptedReasoningTrace,
  isRetryableSubqError,
  parseAgyStructuredTurn,
  toModelMessages,
  toModelPrompt,
} from "./model-helpers.ts";
export {
  atifToRecordedTurns,
  computeRequestFingerprint,
  createRecordingModelAdapter,
  createReplayModelAdapter,
  diffAtifTrajectories,
  extractRecordedTurnsFromJournal,
} from "./replay.ts";

export interface AgentTierProfile {
  readonly autoCompactMode: AgentAutoCompactMode;
  readonly compactThreshold: number;
  readonly contextLimit: number;
  readonly description: string;
  readonly tier: AgentHarnessTier;
}

export interface BuildAgentToolSchemasOptions {
  readonly allowedTools?: readonly string[];
  readonly blockedTools?: readonly string[];
  readonly enableShellExec?: boolean;
  readonly polynomialPositions?: readonly string[];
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
  readonly constrainedLionSchema?: boolean;
  readonly constrainedLionSchemaMode?: "full" | "query";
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
  readonly backend?: "agy" | "claude" | undefined;
  readonly constrainedLionSchema?: boolean | undefined;
  readonly constrainedLionSchemaMode?: "full" | "query" | undefined;
  readonly cwd?: string | undefined;
  readonly effort?: string | undefined;
  readonly enableShellExec?: boolean | undefined;
  readonly jsonSchema?: string | false | undefined;
  readonly modelId?: string | undefined;
  readonly onLogChunk?:
    | ((stream: "stderr" | "stdout", chunk: string) => void)
    | undefined;
  readonly persistent?: boolean | undefined;
  readonly systemPrompt?: string | undefined;
  readonly tier?: AgentHarnessTier | undefined;
  readonly timeoutMs?: number | undefined;
}

export interface ConstrainedLionProgramSchemaResult {
  readonly dialect: "full" | "query";
  readonly enabled: boolean;
  readonly mode:
    | "enabled"
    | "disabled-opt-out"
    | "disabled-provider-unsupported";
  readonly provider: AgentModelProvider;
  readonly schema?: Readonly<Record<string, unknown>> | undefined;
  readonly schemaJson?: string | undefined;
}

export interface AgyCliJsonEnvelope {
  readonly conversationId: string;
  readonly durationMs: number;
  readonly result: string;
  readonly status: string;
  readonly usage: {
    readonly cachedTokens: number;
    readonly completionTokens: number;
    readonly promptTokens: number;
    readonly reasoningTokens: number;
  };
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

export type AgentModelProvider =
  | "agy"
  | "claude"
  | "fireworks"
  | "lmstudio"
  | "subq";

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

export const SUBQ_SAVANT_PRICING_PER_MILLION: AgentModelPricing = {
  cachedInput: 0.01,
  input: 0.1,
  output: 0.5,
};

export const FIREWORKS_DEFAULT_MODEL_ID =
  "accounts/fireworks/routers/kimi-k2p5-turbo" as const;

export const FIREWORKS_DEFAULT_COMPACT_THRESHOLD = 4000;

export const FIREWORKS_DEFAULT_CONTEXT_LIMIT = 40;

export const AGENT_TIER_PROFILES: Readonly<
  Record<AgentHarnessTier, AgentTierProfile>
> = {
  "frontier-minimal": {
    autoCompactMode: "overflow_only",
    compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
    contextLimit: SUBQ_DEFAULT_CONTEXT_LIMIT,
    description:
      "Minimal frontier-model profile: overflow-only fallback compaction, declarative context curation, and lean high-leverage tools.",
    tier: "frontier-minimal",
  },
  "guided-scaffold": {
    autoCompactMode: "threshold",
    compactThreshold: FIREWORKS_DEFAULT_COMPACT_THRESHOLD,
    contextLimit: FIREWORKS_DEFAULT_CONTEXT_LIMIT,
    description:
      "Guided lower-tier profile: automatic threshold compaction and full explicit structured retrieval tool suite.",
    tier: "guided-scaffold",
  },
};

export const DEFAULT_AGENT_SYSTEM_PROMPT = [
  "You run inside Lion's declarative reactive agent loop: each turn sends the active conversation view, executes any safe tools you call, and records every message, tool result, and decision in a lossless append-only Lion journal.",
  "How you plan and solve the task is yours to decide. Static workspace, recursion depth, tool-step, and budget boundaries are enforced by the host.",
  "Use lion-view, lion-edit, lion-rename, lion-refs, lion-find, lion-holes, lion-move, and lion-doc for structural Lion JSON AST inspection, atomic checked refactoring, and offline stdlib docs while keeping edit-file/multi-edit for TypeScript and Markdown. Use lion-eval to run read-only Lion queries, aggregations, or proofs directly over the journal (including system_prompt, tool_schema, turn_history, subagent_run, message, session_message, active_decision, and tool_output_spill). Use board-post, board-eval, and board-commit to communicate across agents, subagents, workers, and Mission Control on the shared Lion messaging board (board/*) with Datalog inbox/open-item/contradiction queries, why provenance, assuming counterfactuals, and host-verified proof/prove & proof/smt certificates. Use subagent-invoke to delegate isolated subtasks on copy-on-write forks with optional custom instructions, returnSchemaJson, or trajectory capture. When shell-exec is enabled, pass a workload-matched timeout_s instead of polling.",
  "Working memory is curated declaratively via context-curate (omit, replace, or restore message seqs) without deleting L2 history; omit completed tool-call/result pairs together so tool pairing stays valid. Curate mainly at large subtask boundaries because editing earlier turns rebuilds provider prompt caches.",
  "Each turn appends a [harness] status line with turn count, active context size, cumulative tokens and cache hit rate, optional cost, and elapsed time. Reply without calling a tool when the task is complete.",
].join("\n\n");

const TOOL_CATALOG_DESCRIPTION_MAP: Readonly<Record<string, string>> =
  Object.fromEntries(
    DEFAULT_TOOL_CATALOG.map((entry) => [entry.name, entry.description])
  );

export const AGENT_TOOL_SCHEMAS = {
  "board-commit": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["board-commit"] ?? "board-commit",
    inputSchema: z.strictObject({
      expectedRevision: z
        .number()
        .int()
        .nullable()
        .describe("Optional OCC expected revision number, or null."),
      idempotencyKey: z
        .string()
        .nullable()
        .describe(
          "Optional idempotency key for deduplicating retries, or null."
        ),
      programJson: z
        .string()
        .describe(
          "Lion JSON mutation program targeting board/* relations or collaborative rules."
        ),
    }),
  }),
  "board-eval": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["board-eval"] ?? "board-eval",
    inputSchema: z.strictObject({
      programJson: z
        .string()
        .describe(
          "Read-only Lion JSON expression to evaluate over the shared messaging board database."
        ),
    }),
  }),
  "board-post": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["board-post"] ?? "board-post",
    inputSchema: z.strictObject({
      ackMessageId: z
        .string()
        .nullable()
        .describe(
          "Optional existing board/message ID to acknowledge, or null."
        ),
      body: z
        .string()
        .describe(
          "Message text (may be empty only when acknowledging or resolving via ackMessageId/resolveMessageId)."
        ),
      channel: z
        .string()
        .nullable()
        .describe(
          "Board channel (e.g. general, coordination, handoffs, proofs, blockers), or null for general."
        ),
      claimTopic: z
        .string()
        .nullable()
        .describe("Optional structured board/claim topic key, or null."),
      contradictsId: z
        .string()
        .nullable()
        .describe(
          "Optional existing board/claim ID that this claim contradicts, or null."
        ),
      kind: z
        .enum([
          "note",
          "question",
          "answer",
          "handoff",
          "claim",
          "decision",
          "blocker",
          "proof",
          "alert",
          "resolution",
        ])
        .nullable()
        .describe("Message kind, or null for note."),
      mentions: z
        .array(z.string())
        .nullable()
        .describe(
          'Optional target agent IDs (or ["all"] broadcast) to mention, or null.'
        ),
      path: z
        .string()
        .nullable()
        .describe(
          "Optional repository file path anchor surfaced in work/preflight, or null."
        ),
      proofProgramJson: z
        .string()
        .nullable()
        .describe(
          "Optional Lion proof/prove, proof/smt, proof/bounds, or TLA+ JSON program verified by the host kernel and attached as board/proof, or null."
        ),
      replyTo: z
        .string()
        .nullable()
        .describe("Optional parent board/message ID to reply to, or null."),
      requireValidProof: z
        .boolean()
        .nullable()
        .describe(
          "When true, fail closed and refuse to commit unless proofProgramJson holds and passes proof/valid?, or null/false."
        ),
      resolveMessageId: z
        .string()
        .nullable()
        .describe(
          "Optional open question/blocker/handoff message ID to mark resolved, or null."
        ),
      supersedesId: z
        .string()
        .nullable()
        .describe(
          "Optional earlier board/claim ID superseded by this claim, or null."
        ),
      taskId: z
        .string()
        .nullable()
        .describe("Optional work/task ID linked to this message, or null."),
    }),
  }),
  "context-curate": tool({
    description:
      TOOL_CATALOG_DESCRIPTION_MAP["context-curate"] ?? "context-curate",
    inputSchema: z.strictObject({
      action: z
        .enum(["omit", "replace", "restore"])
        .describe("Curation operation to apply."),
      reason: z
        .string()
        .nullable()
        .describe("Optional rationale for omit, or null."),
      seqs: z
        .array(z.number().int())
        .describe("Positive message sequence numbers to curate."),
      summary: z
        .string()
        .nullable()
        .describe(
          "Concise replacement summary when action is replace, or null."
        ),
    }),
  }),
  "edit-file": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["edit-file"] ?? "edit-file",
    inputSchema: z.strictObject({
      "new-string": z.string().describe("Replacement text."),
      "old-string": z.string().describe("Exact text to replace once."),
      path: z.string().describe("File path to edit."),
    }),
  }),
  "glob-files": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["glob-files"] ?? "glob-files",
    inputSchema: z.strictObject({
      maxResults: z
        .number()
        .int()
        .nullable()
        .describe(
          "Maximum matching paths to return, or null for default (100)."
        ),
      path: z
        .string()
        .nullable()
        .describe(
          "Relative directory root to search under, or null for workspace root."
        ),
      pattern: z
        .string()
        .describe("Glob pattern such as '**/*.ts' or '*.json'."),
    }),
  }),
  "grep-files": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["grep-files"] ?? "grep-files",
    inputSchema: z.strictObject({
      maxMatches: z
        .number()
        .int()
        .nullable()
        .describe(
          "Maximum matching lines to return, or null for default (50)."
        ),
      path: z
        .string()
        .nullable()
        .describe(
          "Relative directory or file path to search under, or null for workspace root."
        ),
      pattern: z
        .string()
        .describe("Regex or literal substring pattern to search for."),
    }),
  }),
  "write-file": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["write-file"] ?? "write-file",
    inputSchema: z.strictObject({
      content: z.string().describe("Full UTF-8 contents to write."),
      path: z
        .string()
        .describe("Relative workspace file path to create or overwrite."),
    }),
  }),
  "lion-check": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-check"] ?? "lion-check",
    inputSchema: z.strictObject({
      applyFixes: z
        .boolean()
        .nullable()
        .describe("Pass true to return patched program, or null/false."),
      programJson: z.string().describe("Lion JSON program as a string."),
    }),
  }),
  "lion-doc": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-doc"] ?? "lion-doc",
    inputSchema: z.strictObject({
      topic: z
        .string()
        .nullable()
        .describe(
          "Lion stdlib/proof topic (e.g. proof/prove, array/map), or null to list all."
        ),
    }),
  }),
  "lion-edit": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-edit"] ?? "lion-edit",
    inputSchema: z.strictObject({
      formJson: z
        .string()
        .nullable()
        .describe(
          "Replacement or new Lion JSON top-level form string, or null when removing."
        ),
      name: z
        .string()
        .nullable()
        .describe(
          "Target definition name to replace, or null to infer from formJson."
        ),
      path: z
        .string()
        .describe("Relative workspace path to a Lion JSON program file."),
      pending: z
        .boolean()
        .nullable()
        .describe(
          "Convert broken arity call sites to pending func/hole markers, or null/false."
        ),
      proofs: z
        .boolean()
        .nullable()
        .describe(
          "Allow replacing hidden proof/* forms explicitly, or null/false."
        ),
      remove: z
        .string()
        .nullable()
        .describe("Definition name to remove instead of editing, or null."),
    }),
  }),
  "lion-find": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-find"] ?? "lion-find",
    inputSchema: z.strictObject({
      kind: z
        .string()
        .nullable()
        .describe(
          "Optional definition kind filter (define|relation|schema|rule|invariant|fact), or null."
        ),
      path: z
        .string()
        .nullable()
        .describe("Optional single Lion JSON file path, or null."),
      paths: z
        .array(z.string())
        .nullable()
        .describe("Optional list of Lion JSON file paths, or null."),
      pattern: z
        .string()
        .nullable()
        .describe(
          "Optional workspace glob pattern when path/paths omitted, or null."
        ),
      query: z
        .string()
        .describe("Substring or glob query over definition names."),
    }),
  }),
  "lion-holes": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-holes"] ?? "lion-holes",
    inputSchema: z.strictObject({
      live: z
        .boolean()
        .nullable()
        .describe(
          "Pass true to evaluate live incomplete membranes via runIncomplete, or null/false."
        ),
      path: z
        .string()
        .describe("Relative workspace path to a Lion JSON program file."),
    }),
  }),
  "lion-move": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-move"] ?? "lion-move",
    inputSchema: z.strictObject({
      dstPath: z
        .string()
        .describe("Destination workspace Lion JSON file path."),
      name: z.string().describe("Top-level definition name to move."),
      srcPath: z.string().describe("Source workspace Lion JSON file path."),
    }),
  }),
  "lion-refs": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-refs"] ?? "lion-refs",
    inputSchema: z.strictObject({
      name: z
        .string()
        .describe("Symbol name to find definitions and references for."),
      path: z
        .string()
        .nullable()
        .describe("Optional single Lion JSON file path, or null."),
      paths: z
        .array(z.string())
        .nullable()
        .describe("Optional list of Lion JSON file paths, or null."),
      pattern: z
        .string()
        .nullable()
        .describe(
          "Optional workspace glob pattern when path/paths omitted, or null."
        ),
    }),
  }),
  "lion-rename": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-rename"] ?? "lion-rename",
    inputSchema: z.strictObject({
      newName: z.string().describe("Replacement symbol name."),
      oldName: z.string().describe("Existing symbol name to rename."),
      path: z
        .string()
        .describe("Relative workspace path to a Lion JSON program file."),
    }),
  }),
  "lion-view": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-view"] ?? "lion-view",
    inputSchema: z.strictObject({
      level: z
        .number()
        .int()
        .nullable()
        .describe(
          "Disclosure level: 0=outline map, 1=interfaces, 2=source (default 0), or null."
        ),
      path: z
        .string()
        .describe("Relative workspace path to a Lion JSON program file."),
      proofs: z
        .boolean()
        .nullable()
        .describe("Show proof/* forms in level 2 source view, or null/false."),
      select: z
        .string()
        .nullable()
        .describe(
          "Selector: name, prefix*, slice:Name, or comma-separated, or null."
        ),
    }),
  }),
  "lion-eval": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-eval"] ?? "lion-eval",
    inputSchema: z.strictObject({
      programJson: z.string().describe("Lion JSON expression as a string."),
    }),
  }),
  "log-describe": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["log-describe"] ?? "log-describe",
    inputSchema: z.strictObject({
      all: z
        .boolean()
        .nullable()
        .describe("Pass true to describe all relations, or null/false."),
      cursor: z
        .number()
        .int()
        .nullable()
        .describe("Pagination cursor offset, or null."),
      includeSamples: z
        .boolean()
        .nullable()
        .describe("Pass true to include bounded sample rows, or null/false."),
      limit: z
        .number()
        .int()
        .nullable()
        .describe("Maximum rows to inspect, or null."),
      relation: z
        .string()
        .nullable()
        .describe("Target relation name (defaults to message), or null."),
    }),
  }),
  "log-read": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["log-read"] ?? "log-read",
    inputSchema: z.strictObject({
      fromSeq: z
        .number()
        .int()
        .nullable()
        .describe("Starting message sequence number, or null."),
      limit: z
        .number()
        .int()
        .nullable()
        .describe("Maximum messages to return, or null."),
      toSeq: z
        .number()
        .int()
        .nullable()
        .describe("Ending message sequence number, or null."),
    }),
  }),
  "log-search": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["log-search"] ?? "log-search",
    inputSchema: z.strictObject({
      limit: z
        .number()
        .int()
        .nullable()
        .describe("Maximum matching rows, or null."),
      query: z.string().describe("Search terms."),
      relation: z
        .string()
        .nullable()
        .describe("Relation to search (defaults to message), or null."),
    }),
  }),
  "memory-commit": tool({
    description:
      TOOL_CATALOG_DESCRIPTION_MAP["memory-commit"] ?? "memory-commit",
    inputSchema: z.strictObject({
      programJson: z.string().describe("Lion JSON mutation program."),
    }),
  }),
  "memory-preview": tool({
    description:
      TOOL_CATALOG_DESCRIPTION_MAP["memory-preview"] ?? "memory-preview",
    inputSchema: z.strictObject({
      changesJson: z.string().describe("JSON array of Lion change forms."),
      goalJson: z.string().describe("Lion find/query goal expression."),
    }),
  }),
  "memory-query": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["memory-query"] ?? "memory-query",
    inputSchema: z.strictObject({
      programJson: z
        .string()
        .describe("Lion JSON query expression as a string."),
    }),
  }),
  "read-directory": tool({
    description:
      TOOL_CATALOG_DESCRIPTION_MAP["read-directory"] ?? "read-directory",
    inputSchema: z.strictObject({
      path: z.string().describe("Directory path to read."),
    }),
  }),
  "read-file": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["read-file"] ?? "read-file",
    inputSchema: z.strictObject({
      path: z.string().describe("File path to read."),
    }),
  }),
  "sessions-list": tool({
    description:
      TOOL_CATALOG_DESCRIPTION_MAP["sessions-list"] ?? "sessions-list",
    inputSchema: z.strictObject({
      limit: z
        .number()
        .int()
        .nullable()
        .describe("Maximum sessions to return, or null."),
    }),
  }),
  "sessions-read": tool({
    description:
      TOOL_CATALOG_DESCRIPTION_MAP["sessions-read"] ?? "sessions-read",
    inputSchema: z.strictObject({
      fromSeq: z
        .number()
        .int()
        .nullable()
        .describe("Starting sequence number, or null."),
      limit: z
        .number()
        .int()
        .nullable()
        .describe("Maximum messages to return, or null."),
      sessionId: z.string().describe("Archived session identifier."),
      toSeq: z
        .number()
        .int()
        .nullable()
        .describe("Ending sequence number, or null."),
    }),
  }),
  "sessions-search": tool({
    description:
      TOOL_CATALOG_DESCRIPTION_MAP["sessions-search"] ?? "sessions-search",
    inputSchema: z.strictObject({
      limit: z
        .number()
        .int()
        .nullable()
        .describe("Maximum matching rows, or null."),
      query: z.string().describe("Search terms."),
    }),
  }),
  "subagent-invoke": tool({
    description:
      TOOL_CATALOG_DESCRIPTION_MAP["subagent-invoke"] ?? "subagent-invoke",
    inputSchema: z.strictObject({
      allowedToolsJson: z
        .string()
        .nullable()
        .describe(
          "Optional JSON array of tool names permitted on the child fork (all other tools are declaratively blocked via policy_blocked_tool), or null."
        ),
      blockedToolsJson: z
        .string()
        .nullable()
        .describe(
          "Optional JSON array of tool names declaratively blocked on the child fork via policy_blocked_tool, or null."
        ),
      helperDefinitionsJson: z
        .string()
        .nullable()
        .describe(
          "Optional JSON array of persisted Lion define forms to seed into the child fork, or null."
        ),
      includeTrajectory: z
        .boolean()
        .nullable()
        .describe(
          "Pass true to include the lossless child trajectory slice in the result, or null/false."
        ),
      inputsJson: z
        .string()
        .nullable()
        .describe(
          "Optional JSON object of structured inputs rendered with bounded secret redaction, or null."
        ),
      instructions: z
        .string()
        .nullable()
        .describe(
          "Optional child system prompt override (e.g. verbatim from system_prompt relation), or null."
        ),
      maxSteps: z
        .number()
        .int()
        .nullable()
        .describe("Optional child reconciliation step cap, or null."),
      returnSchemaJson: z
        .string()
        .nullable()
        .describe(
          "Optional Lion schema JSON expression to validate the child's final return value, or null."
        ),
      task: z.string().describe("Prompt/task for the child subagent."),
    }),
  }),
  "lion-patch": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["lion-patch"] ?? "lion-patch",
    inputSchema: z.strictObject({
      dryRun: z
        .boolean()
        .nullable()
        .describe("Preview patch without writing, or null."),
      maxItems: z
        .number()
        .int()
        .nullable()
        .describe(
          "Maximum outline entries when outline=true (default 250), or null."
        ),
      outline: z
        .boolean()
        .nullable()
        .describe(
          "When true, return compact symbol/UI-node RFC 6902 outline without mutating file."
        ),
      patchJson: z
        .string()
        .nullable()
        .describe(
          "StructuralPatchRequest JSON string (removeUiIds, replaceUi, setUiProps, specSetFunctions, specRemoveFunctions, specSetConstants, specRemoveConstants, specAddTheorems, specAddImports, ops), or null."
        ),
      path: z
        .string()
        .describe("Relative path to the JSON or .lion.json file."),
    }),
  }),
  "multi-edit": tool({
    description: TOOL_CATALOG_DESCRIPTION_MAP["multi-edit"] ?? "multi-edit",
    inputSchema: z.strictObject({
      edits: z
        .array(
          z.strictObject({
            newString: z.string().describe("Replacement text."),
            oldString: z.string().describe("Exact unique text to replace."),
          })
        )
        .describe("Ordered list of atomic replacements to apply."),
      path: z.string().describe("Relative workspace file path to edit."),
    }),
  }),
};

export const SHELL_EXEC_TOOL_SCHEMA = {
  "shell-exec": tool({
    description:
      "Execute a shell command inside the configured policy-gated sandbox with a workload-matched timeout_s.",
    inputSchema: z.strictObject({
      command: z.string().describe("Shell command to execute."),
      timeout_s: z
        .number()
        .int()
        .nullable()
        .describe(
          "Command timeout in seconds (bounded by host maxTimeoutS), or null for default."
        ),
    }),
  }),
};

const FRONTIER_MINIMAL_TOOL_KEYS = [
  "board-commit",
  "board-eval",
  "board-post",
  "context-curate",
  "edit-file",
  "glob-files",
  "grep-files",
  "lion-check",
  "lion-doc",
  "lion-edit",
  "lion-eval",
  "lion-find",
  "lion-holes",
  "lion-move",
  "lion-refs",
  "lion-rename",
  "lion-view",
  "memory-commit",
  "read-directory",
  "read-file",
  "subagent-invoke",
  "write-file",
  "multi-edit",
  "lion-patch",
] as const;

export const AGY_CLI_DEFAULT_BIN: string =
  "/Applications/Gemini.app/Contents/Helpers/agy";

export const AGY_DEFAULT_MODEL_ID: string = "gemini-4-neon-medium";

export const AGY_DEFAULT_EFFORT: string = "medium";

const AGY_MODEL_EFFORT_SUFFIX_RE: RegExp = /-(?:low|medium|high|xhigh|max)$/i;

export const AGY_NEON_PRICING_PER_MILLION: AgentModelPricing = {
  cachedInput: 0.15,
  input: 1.25,
  output: 5,
};

export const ReplayDriftError = ReplayDriftErrorImpl;

export const AGY_LION_TURN_JSON_SCHEMA: string =
  '{"type":"object","properties":{"answer":{"type":"string"},"thought":{"type":"string"},"toolCalls":{"type":"array","items":{"type":"object","properties":{"args":{"additionalProperties":true,"type":"object"},"id":{"type":"string"},"tool":{"type":"string"}},"required":["id","tool","args"]}}}}';

export const buildAgentToolSchemas = (
  options: BuildAgentToolSchemasOptions = {}
): Record<string, unknown> => {
  const base =
    options.tier === "frontier-minimal"
      ? Object.fromEntries(
          FRONTIER_MINIMAL_TOOL_KEYS.map((key) => [
            key,
            AGENT_TOOL_SCHEMAS[key],
          ])
        )
      : { ...AGENT_TOOL_SCHEMAS };
  if (options.enableShellExec === true) {
    (base as Record<string, unknown>)["shell-exec"] =
      SHELL_EXEC_TOOL_SCHEMA["shell-exec"];
  }
  let entries = Object.entries(base);
  if (options.polynomialPositions !== undefined) {
    const polySet = new Set(options.polynomialPositions);
    entries = entries.filter((pair) => polySet.has(pair[0]));
  }
  if (options.allowedTools !== undefined) {
    const allowSet = new Set(options.allowedTools);
    entries = entries.filter((pair) => allowSet.has(pair[0]));
  }
  if (options.blockedTools !== undefined) {
    const blockSet = new Set(options.blockedTools);
    entries = entries.filter((pair) => !blockSet.has(pair[0]));
  }
  return Object.fromEntries(entries);
};

/** Opt-in Draft 2020-12 lionProgramJsonSchema builder gated by constrained-schema-kernel so constrained decoding is only enabled when explicitly requested on providers supporting tools+schema cleanly. */
export const buildConstrainedLionProgramSchema = (
  options: {
    readonly enabled?: boolean;
    readonly mode?: "full" | "query";
    readonly provider?: AgentModelProvider;
    readonly schemaOptions?: LionProgramJsonSchemaOptions;
  } = {}
): ConstrainedLionProgramSchemaResult => {
  const provider = options.provider ?? "agy";
  const dialect = normalizeConstrainedSchemaDialect(options.mode ?? "query");
  const mode = resolveConstrainedLionSchemaMode(
    options.enabled === true,
    provider
  );
  if (mode !== "enabled" || !providerSupportsConstrainedLionSchema(provider)) {
    return { dialect, enabled: false, mode, provider };
  }
  const schema = lionProgramJsonSchema({
    mode: dialect,
    strictCalls: true,
    ...(options.schemaOptions ?? {}),
  }) as Readonly<Record<string, unknown>>;
  return {
    dialect,
    enabled: true,
    mode,
    provider,
    schema,
    schemaJson: JSON.stringify(schema),
  };
};

export const createSubqModelAdapter = (
  options: SubqModelAdapterOptions = {}
): ModelAdapter => {
  const modelId = options.modelId ?? SUBQ_DEFAULT_MODEL_ID;
  const reasoningEffort = options.reasoningEffort ?? "high";
  const maxConcurrentRequests = Math.max(
    1,
    options.maxConcurrentRequests ?? SUBQ_DEFAULT_MAX_CONCURRENT_REQUESTS
  );
  const maxConcurrentInputTokens = Math.max(
    1,
    options.maxConcurrentInputTokens ?? SUBQ_DEFAULT_MAX_CONCURRENT_INPUT_TOKENS
  );
  const maxRetries = Math.max(0, options.maxRetries ?? 4);
  const baseRetryDelayMs = Math.max(0, options.baseRetryDelayMs ?? 250);
  const maxRetryDelayMs = Math.max(
    baseRetryDelayMs,
    options.maxRetryDelayMs ?? 8000
  );
  const random = options.random ?? Math.random;
  const clampedMaxOutputTokens = normalizeMaxOutputTokens(
    options.maxOutputTokens,
    SUBQ_MIN_RECOMMENDED_MAX_TOKENS
  );
  const apiKey =
    options.apiKey ??
    process.env.SUBQ_API_KEY ??
    process.env.SUBQUADRATIC_API_KEY;
  const model =
    options.model ??
    createSubquadratic({
      ...(apiKey === undefined ? {} : { apiKey }),
      ...(options.baseURL === undefined ? {} : { baseURL: options.baseURL }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    })(modelId);
  const requestSemaphore = Semaphore.makeUnsafe(maxConcurrentRequests);
  const tokenSemaphore = Semaphore.makeUnsafe(maxConcurrentInputTokens);
  const withConcurrencyGate = (
    estimatedTokens: number,
    effect: Effect.Effect<any, Error>
  ) => {
    const tokenPermits = Math.min(
      maxConcurrentInputTokens,
      Math.max(1, estimatedTokens)
    );
    return requestSemaphore.withPermit(
      tokenSemaphore.withPermits(tokenPermits)(effect)
    );
  };
  const activeTools = buildAgentToolSchemas({
    ...(options.enableShellExec === undefined
      ? {}
      : { enableShellExec: options.enableShellExec }),
    ...(options.tier === undefined ? {} : { tier: options.tier }),
  });
  const invokeGenerate = (
    prompt: AgentModelPrompt,
    effort: SubqReasoningEffort,
    maxOutputTokens: number | undefined
  ) =>
    Effect.tryPromise({
      catch: toError,
      try: () =>
        generateText({
          ...(prompt.instructions === undefined
            ? {}
            : { instructions: prompt.instructions }),
          maxRetries: 0,
          messages: prompt.messages,
          model,
          providerOptions: {
            subquadratic: { reasoningEffort: effort, strictJsonSchema: true },
          },
          tools: activeTools as unknown as ToolSet,
          ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
        }),
    });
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
    const toolCalls = (res.toolCalls ?? []).map(toAgentToolCall);
    const reasoningInfo = extractEncryptedReasoning(res.reasoning ?? []);
    const usage = res.usage === undefined ? undefined : extractUsage(res.usage);
    return {
      ...(reasoningInfo.encryptedReasoning === undefined
        ? {}
        : { encryptedReasoning: reasoningInfo.encryptedReasoning }),
      ...(res.finishReason === undefined
        ? {}
        : { finishReason: res.finishReason }),
      model: modelId,
      ...(reasoningInfo.reasoningText === undefined
        ? {}
        : { reasoning: reasoningInfo.reasoningText }),
      ...(res.text ? { text: res.text } : {}),
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
      ...(usage === undefined ? {} : { usage }),
    };
  };
  const resolvedSystemPrompt =
    options.systemPrompt === undefined
      ? DEFAULT_AGENT_SYSTEM_PROMPT
      : options.systemPrompt;
  return {
    generate: (request) => {
      const prompt = toModelPrompt(request, {
        provider: "subq",
        ...(resolvedSystemPrompt.length > 0
          ? { systemPrompt: resolvedSystemPrompt }
          : {}),
      });
      const estimatedInput =
        estimateMessagesTokens(prompt.messages) +
        (prompt.instructions === undefined
          ? 0
          : estimateTokens(prompt.instructions));
      return withConcurrencyGate(
        estimatedInput,
        Effect.gen(function* () {
          const first = yield* runWithRetry(
            () =>
              invokeGenerate(prompt, reasoningEffort, clampedMaxOutputTokens),
            { baseRetryDelayMs, maxRetries, maxRetryDelayMs, random }
          );
          const parsed = toAgentResponse(first);
          const isLengthBlank =
            parsed.finishReason === "length" &&
            !(parsed.text && parsed.text.length > 0) &&
            (parsed.toolCalls?.length ?? 0) === 0;
          if (!isLengthBlank) {
            return parsed;
          }
          const recovered = yield* runWithRetry(
            () => invokeGenerate(prompt, "low", undefined),
            { baseRetryDelayMs, maxRetries, maxRetryDelayMs, random }
          );
          const recoveredParsed = toAgentResponse(recovered);
          if (
            !(recoveredParsed.text && recoveredParsed.text.length > 0) &&
            (recoveredParsed.toolCalls?.length ?? 0) === 0
          ) {
            return yield* Effect.fail(
              new Error(
                "SubQ Savant exhausted output tokens on reasoning (finish_reason=length, empty content) even after low-effort recovery."
              )
            );
          }
          return recoveredParsed;
        })
      );
    },
    summarize: (messages) => {
      const transcript = messages
        .map((m) => `[${m.role}] ${m.content}`)
        .join("\n");
      const prompt = `Summarize the key facts, decisions, and open work from this agent conversation concisely:\n\n${transcript}`;
      const estimatedInput = estimateTokens(prompt);
      return withConcurrencyGate(
        estimatedInput,
        runWithRetry(
          () =>
            Effect.tryPromise({
              catch: toError,
              try: async () => {
                const res = await generateText({
                  maxRetries: 0,
                  model,
                  prompt,
                  providerOptions: { subquadratic: { reasoningEffort: "low" } },
                });
                return res.text;
              },
            }),
          { baseRetryDelayMs, maxRetries, maxRetryDelayMs, random }
        )
      );
    },
  };
};

export const createFireworksModelAdapter = (
  options: FireworksModelAdapterOptions = {}
): ModelAdapter => {
  const modelId = options.modelId ?? FIREWORKS_DEFAULT_MODEL_ID;
  const apiKey = options.apiKey ?? process.env.FIREWORKS_API_KEY;
  const model =
    options.model ??
    createFireworks({ ...(apiKey === undefined ? {} : { apiKey }) })(modelId);
  const activeTools = buildAgentToolSchemas({
    ...(options.enableShellExec === undefined
      ? {}
      : { enableShellExec: options.enableShellExec }),
    ...(options.tier === undefined ? {} : { tier: options.tier }),
  });
  const resolvedSystemPrompt =
    options.systemPrompt === undefined
      ? DEFAULT_AGENT_SYSTEM_PROMPT
      : options.systemPrompt;
  return {
    generate: (request) =>
      Effect.tryPromise({
        catch: toError,
        try: async () => {
          const prompt = toModelPrompt(request, {
            provider: "fireworks",
            ...(resolvedSystemPrompt.length > 0
              ? { systemPrompt: resolvedSystemPrompt }
              : {}),
          });
          const res = await generateText({
            ...(prompt.instructions === undefined
              ? {}
              : { instructions: prompt.instructions }),
            messages: prompt.messages,
            model,
            tools: activeTools as unknown as ToolSet,
          });
          const toolCalls = (res.toolCalls ?? []).map(toAgentToolCall);
          const usage = extractUsage(res.usage);
          return {
            finishReason: res.finishReason,
            model: modelId,
            ...(res.text ? { text: res.text } : {}),
            ...(toolCalls.length > 0 ? { toolCalls } : {}),
            ...(usage === undefined ? {} : { usage }),
          };
        },
      }),
    summarize: (messages) =>
      Effect.tryPromise({
        catch: toError,
        try: async () => {
          const transcript = messages
            .map((m) => `[${m.role}] ${m.content}`)
            .join("\n");
          const res = await generateText({
            model,
            prompt: `Summarize the key facts, decisions, and open work from this agent conversation concisely:\n\n${transcript}`,
          });
          return res.text;
        },
      }),
  };
};

const resolveExplicitTier = (
  raw: string | undefined,
  fallback: AgentHarnessTier
): AgentHarnessTier => {
  const normalized = (raw?.trim() ?? "").toLowerCase();
  if (normalized === "frontier-minimal" || normalized === "guided-scaffold") {
    return normalized;
  }
  return fallback;
};

export const resolveAgentModelFromEnv = (
  env: Readonly<Record<string, string | undefined>> = process.env
): ResolvedAgentModelConfig => {
  const subqKey = env.SUBQ_API_KEY ?? env.SUBQUADRATIC_API_KEY;
  const systemPrompt =
    env.LION_AGENT_SYSTEM_PROMPT ?? DEFAULT_AGENT_SYSTEM_PROMPT;
  const fireworksKey = env.FIREWORKS_API_KEY;
  const choice = resolveAgentProviderChoice(
    env.LION_AGENT_PROVIDER,
    env.LION_AGENT_AGY_MODEL,
    Boolean(subqKey),
    Boolean(fireworksKey)
  );
  const useSubq = choice === "subq";
  if (choice === "claude") {
    const modelId = env.LION_AGENT_AGY_MODEL ?? CLAUDE_CODE_DEFAULT_MODEL_ID;
    const effort = env.LION_AGENT_EFFORT;
    const tier = resolveExplicitTier(env.LION_AGENT_TIER, "frontier-minimal");
    const profile = AGENT_TIER_PROFILES[tier];
    return {
      autoCompactMode: profile.autoCompactMode,
      compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
      contextLimit: SUBQ_DEFAULT_CONTEXT_LIMIT,
      model: createAgyModelAdapter({
        backend: "claude",
        effort,
        modelId,
        systemPrompt,
        tier,
      }),
      modelId,
      pricingPerMillionTokens: CLAUDE_CODE_PRICING_PER_MILLION,
      provider: "claude",
      systemPrompt,
      tier,
    };
  }
  if (choice === "lmstudio") {
    const modelId = normalizeLmStudioModelId(
      env.LMSTUDIO_MODEL ?? env.LION_AGENT_AGY_MODEL
    );
    const baseURL = env.LMSTUDIO_BASE_URL;
    const tier = resolveExplicitTier(env.LION_AGENT_TIER, "guided-scaffold");
    const profile = AGENT_TIER_PROFILES[tier];
    return {
      autoCompactMode: profile.autoCompactMode,
      compactThreshold: computeLmStudioCompactThreshold(
        LMSTUDIO_DEFAULT_CONTEXT_WINDOW
      ),
      contextLimit: LMSTUDIO_DEFAULT_CONTEXT_LIMIT,
      contextWindow: LMSTUDIO_DEFAULT_CONTEXT_WINDOW,
      model: createLmStudioModelAdapter({
        ...(baseURL === undefined ? {} : { baseURL }),
        modelId,
        systemPrompt,
      }),
      modelId,
      pricingPerMillionTokens: LMSTUDIO_PRICING_PER_MILLION,
      provider: "lmstudio",
      systemPrompt,
      tier,
    };
  }
  if (choice === "agy") {
    const modelId = env.LION_AGENT_AGY_MODEL ?? AGY_DEFAULT_MODEL_ID;
    const effort = env.LION_AGENT_EFFORT ?? AGY_DEFAULT_EFFORT;
    const tier = resolveExplicitTier(env.LION_AGENT_TIER, "frontier-minimal");
    const profile = AGENT_TIER_PROFILES[tier];
    return {
      autoCompactMode: profile.autoCompactMode,
      compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
      contextLimit: SUBQ_DEFAULT_CONTEXT_LIMIT,
      model: createAgyModelAdapter({ effort, modelId, systemPrompt, tier }),
      modelId,
      pricingPerMillionTokens: AGY_NEON_PRICING_PER_MILLION,
      provider: "agy",
      systemPrompt,
      tier,
    };
  }
  if (useSubq) {
    const modelId = env.SUBQ_MODEL_ID ?? SUBQ_DEFAULT_MODEL_ID;
    const rawEffort = env.SUBQ_REASONING_EFFORT?.toLowerCase();
    const reasoningEffort =
      rawEffort === "low" || rawEffort === "max" ? rawEffort : "high";
    const tier = resolveExplicitTier(env.LION_AGENT_TIER, "frontier-minimal");
    const profile = AGENT_TIER_PROFILES[tier];
    const pricing =
      modelId === SUBQ_DEFAULT_MODEL_ID
        ? SUBQ_SAVANT_PRICING_PER_MILLION
        : undefined;
    return {
      autoCompactMode: profile.autoCompactMode,
      compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
      contextLimit: SUBQ_DEFAULT_CONTEXT_LIMIT,
      contextWindow: SUBQ_DEFAULT_CONTEXT_WINDOW,
      model: createSubqModelAdapter({
        ...(subqKey === undefined ? {} : { apiKey: subqKey }),
        modelId,
        reasoningEffort,
        systemPrompt,
        tier,
      }),
      modelId,
      ...(pricing === undefined ? {} : { pricingPerMillionTokens: pricing }),
      provider: "subq",
      systemPrompt,
      tier,
    };
  }
  const modelId = env.FIREWORKS_MODEL_ID ?? FIREWORKS_DEFAULT_MODEL_ID;
  const tier = resolveExplicitTier(env.LION_AGENT_TIER, "guided-scaffold");
  const profile = AGENT_TIER_PROFILES[tier];
  return {
    autoCompactMode: profile.autoCompactMode,
    compactThreshold: FIREWORKS_DEFAULT_COMPACT_THRESHOLD,
    contextLimit: FIREWORKS_DEFAULT_CONTEXT_LIMIT,
    model: createFireworksModelAdapter({
      ...(fireworksKey === undefined ? {} : { apiKey: fireworksKey }),
      modelId,
      systemPrompt,
      tier,
    }),
    modelId,
    provider: "fireworks",
    systemPrompt,
    tier,
  };
};

/** Parses headless `agy --output-format json` stdout into response text, conversation id, duration, status, and token usage. */
export const parseAgyCliJsonOutput = (
  rawStdout: string
): AgyCliJsonEnvelope => {
  const empty = {
    conversationId: "",
    durationMs: 0,
    result: "",
    status: "UNKNOWN",
    usage: {
      cachedTokens: 0,
      completionTokens: 0,
      promptTokens: 0,
      reasoningTokens: 0,
    },
  };
  const trimmed = rawStdout.trim();
  if (trimmed.length === 0) {
    return empty;
  }
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  const candidate =
    firstBrace >= 0 && lastBrace > firstBrace
      ? trimmed.slice(firstBrace, lastBrace + 1)
      : trimmed;
  try {
    const rec = JSON.parse(candidate) as Record<string, unknown>;
    const u = (rec.usage ?? {}) as Record<string, unknown>;
    const structured = rec.structured_output;
    const resultText =
      structured !== undefined && structured !== null
        ? typeof structured === "string"
          ? structured
          : JSON.stringify(structured)
        : String(rec.response ?? "");
    const durSec = Number(rec.duration_seconds ?? 0);
    return {
      conversationId: String(rec.conversation_id ?? ""),
      durationMs: Math.round(durSec * 1000),
      result: resultText,
      status: String(rec.status ?? "SUCCESS"),
      usage: {
        cachedTokens: Number(u.cache_read_tokens ?? 0),
        completionTokens: Number(u.output_tokens ?? 0),
        promptTokens: Number(u.input_tokens ?? 0),
        reasoningTokens: Number(u.thinking_tokens ?? 0),
      },
    };
  } catch (_parseErr) {
    return { ...empty, result: trimmed };
  }
};

/** Parses headless `agy --output-format stream-json` NDJSON event streams into a canonical AgyCliJsonEnvelope (falling back cleanly to single-JSON parseAgyCliJsonOutput when non-stream output is passed). */
export const parseAgyStreamJsonOutput = (
  rawStdout: string
): AgyCliJsonEnvelope => {
  const trimmed = rawStdout.trim();
  if (trimmed.length === 0) {
    return parseAgyCliJsonOutput("");
  }
  const lines = trimmed.split(/\r?\n/);
  let sawEvent = false;
  let conversationId = "";
  let status = "SUCCESS";
  let durationMs = 0;
  let accumText = "";
  let finalResult = "";
  let hasFinalResult = false;
  let promptTokens = 0;
  let completionTokens = 0;
  let cachedTokens = 0;
  let reasoningTokens = 0;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || !line.startsWith("{")) {
      continue;
    }
    try {
      const ev = JSON.parse(line) as Record<string, unknown>;
      const evType = ev["event"];
      if (typeof evType !== "string") {
        continue;
      }
      sawEvent = true;
      if (typeof ev.conversation_id === "string") {
        conversationId = ev.conversation_id as string;
      }
      if (evType === "step_update") {
        const su = (ev.step_update ?? {}) as Record<string, unknown>;
        if (typeof su.text_delta === "string") {
          accumText = `${accumText}${su.text_delta as string}`;
        }
        if (typeof su.duration_seconds === "number") {
          durationMs = Math.round((su.duration_seconds as number) * 1000);
        }
        if (su.usage !== undefined && su.usage !== null) {
          const u = su.usage as Record<string, unknown>;
          promptTokens = Number(u.input_tokens ?? promptTokens);
          completionTokens = Number(u.output_tokens ?? completionTokens);
          cachedTokens = Number(u.cache_read_tokens ?? cachedTokens);
          reasoningTokens = Number(u.thinking_tokens ?? reasoningTokens);
        }
      }
      if (evType === "result") {
        const r = (ev.result ?? {}) as Record<string, unknown>;
        if (typeof r.conversation_id === "string") {
          conversationId = r.conversation_id as string;
        }
        if (typeof r.status === "string") {
          status = r.status as string;
        }
        if (typeof r.duration_seconds === "number") {
          durationMs = Math.round((r.duration_seconds as number) * 1000);
        }
        if (typeof r.response === "string") {
          finalResult = r.response as string;
          hasFinalResult = true;
        } else if (r.structured_output !== undefined) {
          finalResult = JSON.stringify(r.structured_output);
          hasFinalResult = true;
        }
        if (r.usage !== undefined && r.usage !== null) {
          const u = r.usage as Record<string, unknown>;
          promptTokens = Number(u.input_tokens ?? promptTokens);
          completionTokens = Number(u.output_tokens ?? completionTokens);
          cachedTokens = Number(u.cache_read_tokens ?? cachedTokens);
          reasoningTokens = Number(u.thinking_tokens ?? reasoningTokens);
        }
      }
    } catch (_ndErr) {
      undefined;
    }
  }
  if (!sawEvent) {
    return parseAgyCliJsonOutput(rawStdout);
  }
  return {
    conversationId,
    durationMs,
    result: hasFinalResult ? finalResult : accumText,
    status,
    usage: { cachedTokens, completionTokens, promptTokens, reasoningTokens },
  };
};

/** Formats a Lion AgentModelRequest into a lossless CLI prompt preserving compactionSummary, session memory/L0 guardrails, assistant toolCalls, tool names/call IDs, memory deltas, codelets, harness warnings, and resource meter. */
export const formatCliModelPromptBody = (req: AgentModelRequest): string => {
  const sections = [] as string[];
  if (
    req.compactionSummary !== undefined &&
    req.compactionSummary.trim().length > 0
  ) {
    sections.push(`COMPACTED CONVERSATION SUMMARY:\n${req.compactionSummary}`);
  }
  const baseMemory = req.frozenMemory ?? {
    decisions: req.decisions,
    notes: req.notes,
  };
  const l0Entries = req.l0Entries ?? [];
  if (
    baseMemory.decisions.length > 0 ||
    baseMemory.notes.length > 0 ||
    l0Entries.length > 0
  ) {
    sections.push(
      `SESSION MEMORY:\n${JSON.stringify({ active_decisions: baseMemory.decisions, l0_entries: l0Entries, notes: baseMemory.notes })}`
    );
  }
  const convLines = ["CONVERSATION:"] as string[];
  for (const m of req.messages) {
    if (m.role === "assistant") {
      const toolSuffix =
        m.toolCalls !== undefined && m.toolCalls.length > 0
          ? `\nTool calls requested: ${JSON.stringify(m.toolCalls)}`
          : "";
      convLines.push(`[assistant (prior step)] ${m.content}${toolSuffix}`);
    } else if (m.role === "tool") {
      convLines.push(
        `[tool:${m.toolName ?? "tool"} call=${m.toolCallId ?? String(m.seq)}] ${m.content}`
      );
    } else {
      convLines.push(`[${m.role}] ${m.content}`);
    }
  }
  sections.push(convLines.join("\n\n"));
  if (
    req.memoryDelta !== undefined &&
    (req.memoryDelta.decisions.length > 0 || req.memoryDelta.notes.length > 0)
  ) {
    sections.push(`SESSION MEMORY UPDATE:\n${JSON.stringify(req.memoryDelta)}`);
  }
  if (req.codelets !== undefined && req.codelets.length > 0) {
    sections.push(`ACTIVE CODELETS:\n${JSON.stringify(req.codelets)}`);
  }
  if (req.tailWarnings !== undefined && req.tailWarnings.length > 0) {
    const warnLines = [] as string[];
    for (const w of req.tailWarnings) {
      if (w.trim().length > 0) {
        warnLines.push(w);
      }
    }
    if (warnLines.length > 0) {
      sections.push(`HARNESS WARNINGS:\n${warnLines.join("\n")}`);
    }
  }
  if (req.resourceMeter !== undefined) {
    sections.push(formatResourceMeterLine(req.resourceMeter));
  }
  sections.push(
    'NEXT RESPONSE (RAW JSON ONLY — NO PROSE OUTSIDE JSON): Output ONE raw JSON object. To invoke Lion tools: {"thought":"brief plan","toolCalls":[{"id":"c1","tool":"<name>","args":{...}}]}. ONLY after all edits and verification commands have succeeded: {"answer":"concise verified summary"}.'
  );
  return sections.join("\n\n");
};

/** Deterministic lossless-task fallback compaction digest preserving the first user prompt and recent message excerpts whenever CLI summarization is unavailable or empty. */
export const buildFallbackCompactionSummary = (
  msgs: readonly { readonly content: string; readonly role: string }[]
): string => {
  const parts = [] as string[];
  let firstUser = "";
  for (const m of msgs) {
    if (
      firstUser.length === 0 &&
      m.role === "user" &&
      m.content.trim().length > 0
    ) {
      firstUser = m.content.slice(0, 1600);
    }
  }
  if (firstUser.length > 0) {
    parts.push(`ORIGINAL TASK:\n${firstUser}`);
  }
  const recent = msgs.slice(-4);
  const recentLines = [] as string[];
  for (const r of recent) {
    if (r.content.trim().length > 0) {
      recentLines.push(`[${r.role}] ${r.content.slice(0, 400)}`);
    }
  }
  parts.push(
    `RECENT CONTEXT (${msgs.length} prior messages compacted):\n${recentLines.join("\n")}`
  );
  return parts.join("\n\n");
};

/** Formats one user turn payload as an NDJSON line for `agy --input-format stream-json --output-format stream-json`. */
export const formatAgyStreamInputLine = (content: string): string =>
  `${JSON.stringify({ event: "user", message: { content, role: "user" } })}\n`;

/** Builds conflict-free one-shot headless `agy --output-format stream-json` CLI arguments, omitting `--effort` when `modelId` already embeds an effort suffix and optionally attaching `--json-schema`. */
export const buildAgyCliArgs = (
  modelId: string,
  effort: string | undefined,
  prompt: string,
  jsonSchema: string | undefined = undefined
): readonly string[] => {
  const args = ["--model", modelId];
  const trimmedEffort = (effort ?? "").trim() ?? "";
  const hasEffortSuffix = AGY_MODEL_EFFORT_SUFFIX_RE.test(modelId);
  if (trimmedEffort.length > 0 && !hasEffortSuffix) {
    args.push("--effort", trimmedEffort);
  }
  args.push("--output-format", "stream-json", "--disable-slash-commands");
  if (
    shouldIncludeAgyJsonSchema(
      jsonSchema !== undefined,
      (jsonSchema ?? "").length
    )
  ) {
    args.push("--json-schema", jsonSchema ?? "");
  }
  args.push("-p", prompt);
  return args;
};

/** Builds conflict-free persistent bidirectional `agy --input-format stream-json --output-format stream-json` CLI arguments with optional `--resume <conversationId>` and `--json-schema`. */
export const buildAgyPersistentArgs = (
  modelId: string,
  effort: string | undefined,
  resumeConversationId: string | undefined = undefined,
  jsonSchema: string | undefined = undefined
): readonly string[] => {
  const args = ["--model", modelId];
  const trimmedEffort = (effort ?? "").trim() ?? "";
  const hasEffortSuffix = AGY_MODEL_EFFORT_SUFFIX_RE.test(modelId);
  if (trimmedEffort.length > 0 && !hasEffortSuffix) {
    args.push("--effort", trimmedEffort);
  }
  args.push(
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--disable-slash-commands"
  );
  const trimmedResume = (resumeConversationId ?? "").trim() ?? "";
  if (trimmedResume.length > 0) {
    args.push("--resume", trimmedResume);
  }
  if (
    shouldIncludeAgyJsonSchema(
      jsonSchema !== undefined,
      (jsonSchema ?? "").length
    )
  ) {
    args.push("--json-schema", jsonSchema ?? "");
  }
  return args;
};

/** Creates a zero-API-key @lionlang/agent ModelAdapter backed by a local headless CLI (Antigravity `agy` with Gemini 4 Neon by default, or Claude Code `claude -p` when backend is "claude") in isolated os.tmpdir() persistent bidirectional stream-json mode with --json-schema enforcement, --resume crash recovery, kernel-verified delta-usage accounting, and deterministic close() cleanup. */
export const createAgyModelAdapter = (
  options: AgyCliModelAdapterOptions = {}
): ModelAdapter => {
  const isClaude = options.backend === "claude";
  const defaultBin = existsSync(AGY_CLI_DEFAULT_BIN)
    ? AGY_CLI_DEFAULT_BIN
    : "agy";
  const agyBin = isClaude
    ? resolveClaudeCodeBinary(options.agyBin, process.env)
    : (options.agyBin ?? process.env.LION_AGENT_BIN ?? defaultBin);
  const modelId =
    options.modelId ??
    (isClaude ? CLAUDE_CODE_DEFAULT_MODEL_ID : AGY_DEFAULT_MODEL_ID);
  const effort = options.effort;
  const rawTimeoutMs =
    options.timeoutMs !== undefined && Number.isFinite(options.timeoutMs)
      ? Math.floor(options.timeoutMs)
      : 0;
  const timeoutMs = normalizeAgyTurnTimeoutMs(rawTimeoutMs);
  const enableShell = options.enableShellExec !== false;
  const persistent = options.persistent !== false;
  const resolvedSchema =
    options.jsonSchema === false
      ? undefined
      : (options.jsonSchema ?? AGY_LION_TURN_JSON_SCHEMA);
  const toolProtocol = `LION AGENT TOOL PROTOCOL (STRICT JSON RESPONSE REQUIRED):\nYou are the reasoning brain inside @lionlang/agent. Do NOT call any built-in CLI tools — ONLY the Lion Agent tools below exist.\nReturn ONLY a JSON object with EITHER:\n1) {"thought": "brief plan", "toolCalls": [{"id": "c1", "tool": "<tool-name>", "args": {...}}]}\n2) {"answer": "final concise summary when the task is fully complete"}\nBatch independent reads (including read-file with startLine/endLine, grep-files, glob-files, lion-view, lion-refs, lion-find, lion-holes, lion-doc, and read-only shell-exec like git status/diff/log/wc/ls/rg) in one toolCalls turn so they prefetch in parallel; transition to editing specs/ and verification early; prefer lion-patch (for .lion.json specs/UI) and lion-view/lion-edit/lion-rename/lion-refs for Lion JSON ASTs while keeping edit-file/multi-edit for TypeScript and Markdown.\n\nAVAILABLE LION TOOLS:\n- glob-files: {"pattern": "**/*.ts", "path": ".", "maxResults": 100}\n- grep-files: {"pattern": "regex-or-literal", "path": ".", "maxMatches": 50, "contextLines": 2, "maxBytes": 16384}\n- read-directory: {"path": "."}\n- read-file: {"path": "relative/path", "startLine": 1, "endLine": 250} (use startLine/endLine to slice large files instead of reading whole files)\n- lion-patch: {"path": "relative/path.lion.json", "outline": true|null, "maxItems": 250|null, "patchJson": "{\\"removeUiIds\\":[...],\\"setUiProps\\":{...},\\"specSetFunctions\\":[...],\\"ops\\":[...]}"|null, "dryRun": false|null} (PREFER for all .lion.json / .json edits to avoid echoing target JSON!)\n- edit-file: {"path": "relative/path", "old-string": "exact unique snippet", "new-string": "replacement"}\n- multi-edit: {"path": "relative/path", "edits": [{"oldString": "exact snippet 1", "newString": "replacement 1"}]}\n- write-file: {"path": "relative/path", "content": "full utf8 content"}\n- lion-view: {"path": "relative/path.json", "level": 0, "select": null, "proofs": false}\n- lion-edit: {"path": "relative/path.json", "formJson": "[...]", "name": null, "remove": null, "proofs": false, "pending": false}\n- lion-rename: {"path": "relative/path.json", "oldName": "old", "newName": "new"}\n- lion-refs: {"name": "symbol", "path": "relative/path.json", "paths": null, "pattern": null}\n- lion-find: {"query": "pattern", "kind": null, "path": null, "paths": null, "pattern": "**/*.json"}\n- lion-holes: {"path": "relative/path.json", "live": false}\n- lion-move: {"srcPath": "src.json", "dstPath": "dst.json", "name": "defName"}\n- lion-doc: {"topic": "proof/prove"}\n- lion-check: {"programJson": "[...]", "applyFixes": false}\n- lion-eval: {"programJson": "[...]"}\n- memory-query: {"programJson": "[...]"}\n- memory-commit: {"programJson": "[...]"}\n- memory-preview: {"changesJson": "[...]", "goalJson": "[...]"}\n- context-curate: {"action": "omit|replace|restore", "seqs": [1], "reason": null, "summary": null}\n- log-search: {"query": "terms", "limit": 5, "relation": "message"}\n- log-read: {"fromSeq": 1, "toSeq": 10, "limit": 10}\n- board-post: {"body": "message", "channel": "coordination", "kind": "note", "mentions": null, "taskId": null}\n- board-eval: {"programJson": "[...]"}\n- board-commit: {"programJson": "[...]"}\n- subagent-invoke: {"task": "subtask prompt", "instructions": null, "maxSteps": 12}\n\nPERFORMANCE TIP: Batch independent read-only calls (read-file, read-directory, grep-files, glob-files, lion-view, lion-refs, lion-find, lion-holes, lion-doc, memory-query, lion-check) in a single toolCalls array — Lion executes them in parallel in one wave. Use lion-patch (outline=true then patchJson) for all .lion.json and .json files instead of edit-file.${enableShell ? '\n- shell-exec: {"command": "shell command", "timeout_s": 60}' : ""}`;
  let turnCounter = 0;
  let sentMsgCount = 0;
  let lastSysPrompt = "";
  const transport = isClaude
    ? createAgySubprocessRunner({
        agyBin,
        effort,
        modelId,
        onLogChunk: options.onLogChunk,
        resolvedSchema,
        timeoutMs,
        buildCliArgs: buildClaudeCodeCliArgs,
        buildPersistentArgs: buildClaudeCodePersistentArgs,
        cumulativeUsage: false,
        formatInputLine: formatClaudeCodeStreamInputLine,
        normalizeEvent: normalizeClaudeCodeStreamEvent,
        parseStreamOutput: (raw: string) =>
          parseAgyStreamJsonOutput(normalizeClaudeCodeNdjson(raw)),
      })
    : createAgySubprocessRunner({
        agyBin,
        effort,
        modelId,
        onLogChunk: options.onLogChunk,
        resolvedSchema,
        timeoutMs,
        buildCliArgs: buildAgyCliArgs,
        buildPersistentArgs: buildAgyPersistentArgs,
        formatInputLine: formatAgyStreamInputLine,
        parseStreamOutput: parseAgyStreamJsonOutput,
      });
  return {
    close: transport.closeSession,
    generate: (req: AgentModelRequest) =>
      Effect.tryPromise({
        catch: toError,
        try: async () => {
          turnCounter += 1;
          const sys =
            req.systemPrompt ??
            options.systemPrompt ??
            DEFAULT_AGENT_SYSTEM_PROMPT;
          const fullSys = `${sys}\n\n${toolProtocol}`;
          let envRes = {
            result: "",
            usage: {
              cachedTokens: 0,
              completionTokens: 0,
              promptTokens: 0,
              reasoningTokens: 0,
            },
          } as {
            readonly result: string;
            readonly usage: {
              readonly cachedTokens: number;
              readonly completionTokens: number;
              readonly promptTokens: number;
              readonly reasoningTokens: number;
            };
          };
          if (persistent) {
            const isAlive = transport.isAlive();
            const action = selectAgySessionAction(
              isAlive,
              transport.getConversationId().length > 0,
              req.messages.length,
              sentMsgCount,
              fullSys === lastSysPrompt
            );
            if (action === "reset") {
              transport.resetSession();
              sentMsgCount = 0;
              lastSysPrompt = fullSys;
              envRes = await transport.sendPersistentTurn(
                clipAgyPrompt(`${fullSys}\n\n${formatCliModelPromptBody(req)}`),
                undefined
              );
            } else {
              envRes = await transport.sendPersistentTurn(
                clipAgyPrompt(formatAgyDeltaPromptBody(req, sentMsgCount)),
                action === "resume" ? transport.getConversationId() : undefined
              );
            }
            sentMsgCount = req.messages.length;
          } else {
            envRes = await transport.sendOneShotTurn(
              clipAgyPrompt(`${fullSys}\n\n${formatCliModelPromptBody(req)}`)
            );
          }
          let turn: AgentModelResponse = parseAgyStructuredTurn(envRes.result);
          let usage = envRes.usage;
          if (
            turn.toolCalls === undefined &&
            !envRes.result.includes('"answer"')
          ) {
            const repairPrompt = `FORMAT CORRECTION: Your previous reply was not valid JSON with toolCalls or answer (got: ${envRes.result.slice(0, 200)}). Reply NOW with ONLY ONE JSON object containing {"thought":"...","toolCalls":[...]} or {"answer":"..."}.`;
            const retryAlive = transport.isAlive();
            const retryConvId = transport.getConversationId();
            const repairMode = selectAgyFormatRepairMode(
              persistent,
              retryAlive,
              retryConvId.length > 0
            );
            const fullRepairPrompt = clipAgyPrompt(
              `${fullSys}\n\n${formatCliModelPromptBody(req)}\n\n${repairPrompt}`
            );
            const retryRes =
              repairMode === "continue"
                ? await transport.sendPersistentTurn(repairPrompt, undefined)
                : repairMode === "resume"
                  ? await transport.sendPersistentTurn(
                      repairPrompt,
                      retryConvId
                    )
                  : persistent
                    ? await transport.sendPersistentTurn(
                        fullRepairPrompt,
                        undefined
                      )
                    : await transport.sendOneShotTurn(fullRepairPrompt);
            usage = {
              cachedTokens: usage.cachedTokens + retryRes.usage.cachedTokens,
              completionTokens:
                usage.completionTokens + retryRes.usage.completionTokens,
              promptTokens: usage.promptTokens + retryRes.usage.promptTokens,
              reasoningTokens:
                (usage.reasoningTokens ?? 0) +
                (retryRes.usage.reasoningTokens ?? 0),
            };
            turn = parseAgyStructuredTurn(retryRes.result);
          }
          if (turn.toolCalls !== undefined && turn.toolCalls.length > 0) {
            turn = {
              ...turn,
              toolCalls: turn.toolCalls.map(
                (tc: AgentToolCall, idx: number) => ({
                  ...tc,
                  id: `${isClaude ? "claude" : "agy"}-t${turnCounter}-${idx}-${tc.id}`,
                })
              ),
            };
          }
          return { ...turn, usage };
        },
      }),
    summarize: (
      msgs: readonly { readonly content: string; readonly role: string }[]
    ) =>
      Effect.tryPromise({
        catch: toError,
        try: async () => {
          const fallback = buildFallbackCompactionSummary(msgs);
          const transcript = msgs
            .map((m) => `[${m.role}] ${m.content.slice(0, 2000)}`)
            .join("\n\n");
          try {
            const sumRes = await transport.sendOneShotTurn(
              clipAgyPrompt(
                `Summarize the agent conversation concisely as plain text. You MUST preserve: (1) the exact original user task, requirements, and target files, (2) files already read/edited and key findings, (3) verification status and remaining steps. Do NOT call tools.\n\nCONVERSATION TO COMPACT:\n\n${transcript.slice(0, 32_000)}`
              ),
              undefined
            );
            const cleanSummary = sumRes.result.trim();
            if (cleanSummary.length > 20) {
              return cleanSummary;
            }
            return fallback;
          } catch (_sumErr) {
            return fallback;
          }
        },
      }),
  };
};
