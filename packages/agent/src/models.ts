import { createFireworks } from "@ai-sdk/fireworks";
import { createSubquadratic } from "@ai-sdk/subquadratic";
import { generateText, type LanguageModel, type ModelMessage, tool } from "ai";
import { Effect, Semaphore } from "effect";
import { z } from "zod";
import {
  type AgentContextMessage,
  type AgentMemorySnapshot,
  type AgentModelRequest,
  type AgentModelResponse,
  type AgentModelUsage,
  type AgentToolCall,
  estimateTokens,
  type ModelAdapter,
} from "./runtime.ts";

export const SUBQ_DEFAULT_MODEL_ID = "subq-savant-1.4" as const;
export const SUBQ_DEFAULT_COMPACT_THRESHOLD = 256_000;
export const SUBQ_DEFAULT_CONTEXT_LIMIT = 200;
export const SUBQ_DEFAULT_MAX_CONCURRENT_REQUESTS = 10;
export const SUBQ_DEFAULT_MAX_CONCURRENT_INPUT_TOKENS = 5_000_000;
export const SUBQ_MIN_RECOMMENDED_MAX_TOKENS = 16_000;

export const FIREWORKS_DEFAULT_MODEL_ID =
  "accounts/fireworks/routers/kimi-k2p5-turbo" as const;
export const FIREWORKS_DEFAULT_COMPACT_THRESHOLD = 4000;
export const FIREWORKS_DEFAULT_CONTEXT_LIMIT = 40;

export type SubqReasoningEffort = "high" | "low" | "max";
export type AgentModelProvider = "fireworks" | "subq";

const ENCRYPTED_REASONING_RE = /^rt1\.\d+\.[A-Za-z0-9+/=]+$/;
const RETRYABLE_STATUS_RE = /\b(429|502|503|504|529)\b/;

const RETRYABLE_HTTP_STATUSES = new Set([429, 502, 503, 504, 529]);
const RETRYABLE_ERROR_CODES = [
  "rate_limit_exceeded",
  "model_rejected_request",
  "model_backend_unavailable",
  "model_backend_error",
  "upstream_error",
  "authorization_failed",
  "model_backend_timeout",
  "model_overloaded",
] as const;

/**
 * Strict-mode-ready JSON Schema tool definitions for `@lionlang/agent`:
 * every property is listed in `required` (optional parameters are nullable)
 * and `z.strictObject` emits `additionalProperties: false`.
 */
export const AGENT_TOOL_SCHEMAS = {
  "edit-file": tool({
    description: "Edit a file by replacing exactly one matching string.",
    inputSchema: z.strictObject({
      "new-string": z.string().describe("Replacement text."),
      "old-string": z.string().describe("Exact text to replace once."),
      path: z.string().describe("File path to edit."),
    }),
  }),
  "lion-check": tool({
    description:
      "Statically analyze, lint, and generate RFC 6902 auto-fix patches for a Lion JSON program without running it.",
    inputSchema: z.strictObject({
      applyFixes: z
        .boolean()
        .nullable()
        .describe("Pass true to return patched program, or null/false."),
      programJson: z.string().describe("Lion JSON program as a string."),
    }),
  }),
  "memory-commit": tool({
    description:
      "Commit structured Lion facts or rules to the agent's journaled LogicDatabase (agent_note, agent_decision, supersedes).",
    inputSchema: z.strictObject({
      programJson: z.string().describe("Lion JSON mutation program."),
    }),
  }),
  "memory-preview": tool({
    description:
      "Preview counterfactual changes against the agent's journaled Lion memory using assuming without mutating state.",
    inputSchema: z.strictObject({
      changesJson: z.string().describe("JSON array of Lion change forms."),
      goalJson: z.string().describe("Lion find/query goal expression."),
    }),
  }),
  "read-directory": tool({
    description: "List files in a directory.",
    inputSchema: z.strictObject({
      path: z.string().describe("Directory path to read."),
    }),
  }),
  "read-file": tool({
    description: "Read a UTF-8 file from the workspace.",
    inputSchema: z.strictObject({
      path: z.string().describe("File path to read."),
    }),
  }),
};

export interface ToModelMessagesOptions {
  readonly provider?: AgentModelProvider;
  readonly systemPrompt?: string;
}

const hasMemoryItems = (snapshot: AgentMemorySnapshot | undefined): boolean =>
  snapshot !== undefined &&
  (snapshot.decisions.length > 0 || snapshot.notes.length > 0);

const formatMemoryBlock = (snapshot: AgentMemorySnapshot): string =>
  JSON.stringify({
    active_decisions: snapshot.decisions,
    notes: snapshot.notes,
  });

const toAssistantMessage = (
  msg: AgentContextMessage,
  provider: AgentModelProvider
): ModelMessage => {
  const hasTools = (msg.toolCalls?.length ?? 0) > 0;
  const hasEncryptedReasoning =
    provider === "subq" &&
    typeof msg.encryptedReasoning === "string" &&
    msg.encryptedReasoning.length > 0;

  if (!(hasTools || hasEncryptedReasoning)) {
    return {
      content: msg.content,
      role: "assistant",
    };
  }

  const parts: (
    | {
        readonly providerOptions: {
          readonly subquadratic: { readonly encryptedContent: string };
        };
        readonly text: string;
        readonly type: "reasoning";
      }
    | { readonly text: string; readonly type: "text" }
    | {
        readonly input: unknown;
        readonly toolCallId: string;
        readonly toolName: string;
        readonly type: "tool-call";
      }
  )[] = [];

  if (hasEncryptedReasoning && msg.encryptedReasoning !== undefined) {
    parts.push({
      providerOptions: {
        subquadratic: { encryptedContent: msg.encryptedReasoning },
      },
      text: "",
      type: "reasoning",
    });
  }
  if (msg.content.length > 0) {
    parts.push({ text: msg.content, type: "text" });
  }
  for (const call of msg.toolCalls ?? []) {
    parts.push({
      input: call.args,
      toolCallId: call.id,
      toolName: call.tool,
      type: "tool-call",
    });
  }

  return {
    content: parts,
    role: "assistant",
  };
};

const toToolMessage = (msg: AgentContextMessage): ModelMessage => ({
  content: [
    {
      output: { type: "text", value: msg.content },
      toolCallId: msg.toolCallId ?? `tool-${msg.seq}`,
      toolName: msg.toolName ?? "tool",
      type: "tool-result",
    },
  ],
  role: "tool",
});

const buildTailUpdateContent = (
  request: AgentModelRequest
): string | undefined => {
  const sections: string[] = [];
  if (
    hasMemoryItems(request.memoryDelta) &&
    request.memoryDelta !== undefined
  ) {
    sections.push(
      `<session_memory_update>\n${formatMemoryBlock(request.memoryDelta)}\n</session_memory_update>`
    );
  }
  if (request.codelets !== undefined && request.codelets.length > 0) {
    sections.push(
      `<active_codelets>\n${JSON.stringify(request.codelets)}\n</active_codelets>`
    );
  }
  return sections.length > 0 ? sections.join("\n\n") : undefined;
};

const appendTailUpdate = (
  messages: ModelMessage[],
  content: string | undefined
): void => {
  if (content === undefined) {
    return;
  }
  const tailMsg: ModelMessage = { content, role: "user" };
  const last = messages.at(-1);
  if (last !== undefined && last.role === "user") {
    messages.splice(messages.length - 1, 0, tailMsg);
  } else {
    messages.push(tailMsg);
  }
};

export interface AgentModelPrompt {
  readonly instructions?: string;
  readonly messages: ModelMessage[];
}

/**
 * Converts a Lion `AgentModelRequest` into a prefix-stable AI SDK v7 prompt:
 * - Places static system instructions, compaction summary, and epoch-frozen L0
 *   memory in `instructions` (serialized by Chat Completions as an immutable
 *   byte-0 `system` message, preserving SubQ's 10x cached-input discount).
 * - Emits paired `assistant` (`tool-call` + opaque `reasoning`) and `tool`
 *   (`tool-result` with `toolCallId`) messages instead of flattening tools to `user`.
 * - Appends any mid-epoch `memoryDelta` near the tail as a user memory update
 *   so AI SDK v7's `instructions`-only rule is respected and prior prefixes stay cached.
 */
export const toModelPrompt = (
  request: AgentModelRequest,
  options: ToModelMessagesOptions = {}
): AgentModelPrompt => {
  const provider = options.provider ?? "subq";
  const prefixSections: string[] = [];
  if (options.systemPrompt !== undefined && options.systemPrompt.length > 0) {
    prefixSections.push(options.systemPrompt);
  }
  if (request.compactionSummary !== undefined) {
    prefixSections.push(
      `Compacted conversation summary:\n${request.compactionSummary}`
    );
  }
  const baseMemory = request.frozenMemory ?? {
    decisions: request.decisions,
    notes: request.notes,
  };
  if (hasMemoryItems(baseMemory)) {
    prefixSections.push(`Session memory:\n${formatMemoryBlock(baseMemory)}`);
  }

  const messages: ModelMessage[] = [];
  for (const msg of request.messages) {
    if (msg.role === "assistant") {
      messages.push(toAssistantMessage(msg, provider));
    } else if (msg.role === "tool") {
      messages.push(toToolMessage(msg));
    } else {
      messages.push({
        content: msg.content,
        role: "user",
      });
    }
  }

  appendTailUpdate(messages, buildTailUpdateContent(request));

  const instructions =
    prefixSections.length > 0 ? prefixSections.join("\n\n") : undefined;

  return {
    ...(instructions === undefined ? {} : { instructions }),
    messages,
  };
};

export const toModelMessages = (
  request: AgentModelRequest,
  options: ToModelMessagesOptions = {}
): ModelMessage[] => toModelPrompt(request, options).messages;

export const isEncryptedReasoningTrace = (value: string): boolean =>
  ENCRYPTED_REASONING_RE.test(value);

export const isRetryableSubqError = (error: unknown): boolean => {
  if (error === null || error === undefined) {
    return false;
  }
  const rec = error as {
    readonly cause?: unknown;
    readonly isRetryable?: boolean;
    readonly message?: string;
    readonly responseBody?: string;
    readonly statusCode?: number;
  };
  if (
    typeof rec.statusCode === "number" &&
    RETRYABLE_HTTP_STATUSES.has(rec.statusCode)
  ) {
    return true;
  }
  const haystack =
    `${rec.message ?? ""} ${rec.responseBody ?? ""}`.toLowerCase();
  if (
    RETRYABLE_STATUS_RE.test(haystack) ||
    haystack.includes("econnreset") ||
    haystack.includes("etimedout") ||
    haystack.includes("socket hang up") ||
    haystack.includes("premature close")
  ) {
    return true;
  }
  for (const code of RETRYABLE_ERROR_CODES) {
    if (haystack.includes(code)) {
      return true;
    }
  }
  return rec.isRetryable === true;
};

export const computeBackoffMs = (
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  randomValue: number
): number => {
  if (baseDelayMs <= 0) {
    return 0;
  }
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  const clampedRandom = Math.min(1, Math.max(0, randomValue));
  return Math.round(exp * (0.5 + 0.5 * clampedRandom));
};

const extractEncryptedReasoning = (
  reasoning: readonly {
    readonly providerMetadata?: Record<string, unknown>;
    readonly text?: string;
    readonly type?: string;
  }[]
): {
  readonly encryptedReasoning?: string;
  readonly reasoningText?: string;
} => {
  const plaintextParts: string[] = [];
  let encryptedReasoning: string | undefined;

  for (const part of reasoning) {
    const subqMeta = part.providerMetadata?.subquadratic as
      | { readonly encryptedContent?: unknown }
      | undefined;
    if (
      typeof subqMeta?.encryptedContent === "string" &&
      subqMeta.encryptedContent.length > 0
    ) {
      encryptedReasoning = subqMeta.encryptedContent;
      continue;
    }
    if (typeof part.text === "string" && part.text.length > 0) {
      if (isEncryptedReasoningTrace(part.text)) {
        encryptedReasoning = part.text;
      } else {
        plaintextParts.push(part.text);
      }
    }
  }

  return {
    ...(encryptedReasoning === undefined ? {} : { encryptedReasoning }),
    ...(plaintextParts.length > 0
      ? { reasoningText: plaintextParts.join("\n") }
      : {}),
  };
};

const extractUsage = (usage: {
  readonly inputTokenDetails?: { readonly cacheReadTokens?: number };
  readonly inputTokens?: number;
  readonly outputTokenDetails?: { readonly reasoningTokens?: number };
  readonly outputTokens?: number;
}): AgentModelUsage | undefined => {
  if (
    usage.inputTokens === undefined &&
    usage.outputTokens === undefined &&
    usage.inputTokenDetails?.cacheReadTokens === undefined &&
    usage.outputTokenDetails?.reasoningTokens === undefined
  ) {
    return undefined;
  }
  return {
    ...(usage.inputTokenDetails?.cacheReadTokens === undefined
      ? {}
      : { cachedTokens: usage.inputTokenDetails.cacheReadTokens }),
    ...(usage.outputTokens === undefined
      ? {}
      : { completionTokens: usage.outputTokens }),
    ...(usage.inputTokens === undefined
      ? {}
      : { promptTokens: usage.inputTokens }),
    ...(usage.outputTokenDetails?.reasoningTokens === undefined
      ? {}
      : { reasoningTokens: usage.outputTokenDetails.reasoningTokens }),
  };
};

const estimateMessagesTokens = (messages: readonly ModelMessage[]): number => {
  let total = 0;
  for (const msg of messages) {
    const text =
      typeof msg.content === "string"
        ? msg.content
        : JSON.stringify(msg.content);
    total += estimateTokens(text);
  }
  return Math.max(1, total);
};

export interface SubqModelAdapterOptions {
  readonly apiKey?: string;
  readonly baseRetryDelayMs?: number;
  readonly baseURL?: string;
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
}

const normalizeMaxOutputTokens = (
  requested: number | undefined
): number | undefined => {
  if (requested === undefined) {
    return undefined;
  }
  return Math.max(SUBQ_MIN_RECOMMENDED_MAX_TOKENS, Math.floor(requested));
};

const toError = (err: unknown): Error =>
  err instanceof Error ? err : new Error(String(err));

const runWithRetry = <A>(
  operation: () => Effect.Effect<A, Error>,
  options: {
    readonly baseRetryDelayMs: number;
    readonly maxRetries: number;
    readonly maxRetryDelayMs: number;
    readonly random: () => number;
  },
  attempt = 0
): Effect.Effect<A, Error> =>
  Effect.catch(operation(), (error) => {
    if (attempt >= options.maxRetries || !isRetryableSubqError(error)) {
      return Effect.fail(error);
    }
    const delayMs = computeBackoffMs(
      attempt,
      options.baseRetryDelayMs,
      options.maxRetryDelayMs,
      options.random()
    );
    const next = runWithRetry(operation, options, attempt + 1);
    return delayMs > 0
      ? Effect.flatMap(Effect.sleep(delayMs), () => next)
      : next;
  });

/**
 * Creates an Effect-native SubQ Savant `ModelAdapter` over `@ai-sdk/subquadratic@3`
 * (Chat Completions API) with:
 * - Separate-pool pinned `subq-savant-1.4` default (avoiding `subq-savant-latest` shared pool)
 * - Fixed session `reasoning_effort` for 98.95% KV prefix caching (`low` for compaction summarize)
 * - Encrypted `rt1.*` reasoning trace preservation without UI ciphertext leakage
 * - Automatic recovery on `finish_reason === "length"` blank reasoning-exhausted replies
 * - Effect `Semaphore` concurrency gating (`<= 10` requests & `<= 5M` concurrent input tokens)
 * - Jittered exponential backoff for `429`/`502`/`503`/`504`/`529` without `Retry-After` headers
 */
export const createSubqModelAdapter = (
  options: SubqModelAdapterOptions = {}
): ModelAdapter => {
  const modelId = options.modelId ?? SUBQ_DEFAULT_MODEL_ID;
  const reasoningEffort: SubqReasoningEffort =
    options.reasoningEffort ?? "high";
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
    options.maxOutputTokens
  );

  const apiKey =
    options.apiKey ??
    process.env.SUBQ_API_KEY ??
    process.env.SUBQUADRATIC_API_KEY;

  const model: LanguageModel =
    options.model ??
    createSubquadratic({
      ...(apiKey === undefined ? {} : { apiKey }),
      ...(options.baseURL === undefined ? {} : { baseURL: options.baseURL }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
    })(modelId);

  const requestSemaphore = Semaphore.makeUnsafe(maxConcurrentRequests);
  const tokenSemaphore = Semaphore.makeUnsafe(maxConcurrentInputTokens);

  const withConcurrencyGate = <A>(
    estimatedTokens: number,
    effect: Effect.Effect<A, Error>
  ): Effect.Effect<A, Error> => {
    const tokenPermits = Math.min(
      maxConcurrentInputTokens,
      Math.max(1, estimatedTokens)
    );
    return requestSemaphore.withPermit(
      tokenSemaphore.withPermits(tokenPermits)(effect)
    );
  };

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
            subquadratic: {
              reasoningEffort: effort,
              strictJsonSchema: true,
            },
          },
          tools: AGENT_TOOL_SCHEMAS,
          ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
        }),
    });

  const toAgentResponse = (res: {
    readonly finishReason?: string;
    readonly reasoning?: readonly {
      readonly providerMetadata?: Record<string, unknown>;
      readonly text?: string;
      readonly type?: string;
    }[];
    readonly text?: string;
    readonly toolCalls?: readonly {
      readonly input?: unknown;
      readonly toolCallId: string;
      readonly toolName: string;
    }[];
    readonly usage?: {
      readonly inputTokenDetails?: { readonly cacheReadTokens?: number };
      readonly inputTokens?: number;
      readonly outputTokenDetails?: { readonly reasoningTokens?: number };
      readonly outputTokens?: number;
    };
  }): AgentModelResponse => {
    const toolCalls: AgentToolCall[] = (res.toolCalls ?? []).map((call) => ({
      args: (call.input ?? {}) as Record<string, unknown>,
      id: call.toolCallId,
      tool: call.toolName,
    }));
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

  return {
    generate: (request) => {
      const prompt = toModelPrompt(request, {
        provider: "subq",
        ...(options.systemPrompt === undefined
          ? {}
          : { systemPrompt: options.systemPrompt }),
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

          // Recover once from finish_reason="length" reasoning exhaustion by
          // lifting maxOutputTokens and dropping to low reasoning effort.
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
                  providerOptions: {
                    subquadratic: { reasoningEffort: "low" },
                  },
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

export interface FireworksModelAdapterOptions {
  readonly apiKey?: string;
  readonly model?: LanguageModel;
  readonly modelId?: string;
  readonly systemPrompt?: string;
}

/** Creates an AI SDK v7 Fireworks `ModelAdapter` sharing `toModelMessages` and `AGENT_TOOL_SCHEMAS`. */
export const createFireworksModelAdapter = (
  options: FireworksModelAdapterOptions = {}
): ModelAdapter => {
  const modelId = options.modelId ?? FIREWORKS_DEFAULT_MODEL_ID;
  const apiKey = options.apiKey ?? process.env.FIREWORKS_API_KEY;
  const model: LanguageModel =
    options.model ??
    createFireworks({
      ...(apiKey === undefined ? {} : { apiKey }),
    })(modelId);

  return {
    generate: (request) =>
      Effect.tryPromise({
        catch: toError,
        try: async (): Promise<AgentModelResponse> => {
          const prompt = toModelPrompt(request, {
            provider: "fireworks",
            ...(options.systemPrompt === undefined
              ? {}
              : { systemPrompt: options.systemPrompt }),
          });
          const res = await generateText({
            ...(prompt.instructions === undefined
              ? {}
              : { instructions: prompt.instructions }),
            messages: prompt.messages,
            model,
            tools: AGENT_TOOL_SCHEMAS,
          });
          const toolCalls: AgentToolCall[] = (res.toolCalls ?? []).map(
            (call) => ({
              args: (call.input ?? {}) as Record<string, unknown>,
              id: call.toolCallId,
              tool: call.toolName,
            })
          );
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

export interface ResolvedAgentModelConfig {
  readonly compactThreshold: number;
  readonly contextLimit: number;
  readonly model: ModelAdapter;
  readonly modelId: string;
  readonly provider: AgentModelProvider;
}

/**
 * Resolves the active `@lionlang/agent` provider and calibrated context profile from env:
 * - Uses SubQ Savant (`subq-savant-1.4`, `compactThreshold: 256_000`, `contextLimit: 200`)
 *   when `LION_AGENT_PROVIDER=subq` or `SUBQ_API_KEY` / `SUBQUADRATIC_API_KEY` is set.
 * - Falls back to Fireworks (`kimi-k2p5-turbo`, `compactThreshold: 4000`, `contextLimit: 40`).
 */
export const resolveAgentModelFromEnv = (
  env: Readonly<Record<string, string | undefined>> = process.env
): ResolvedAgentModelConfig => {
  const explicit = env.LION_AGENT_PROVIDER?.toLowerCase();
  const subqKey = env.SUBQ_API_KEY ?? env.SUBQUADRATIC_API_KEY;
  const useSubq =
    explicit === "subq" ||
    explicit === "subquadratic" ||
    (explicit !== "fireworks" && Boolean(subqKey));

  if (useSubq) {
    const modelId = env.SUBQ_MODEL_ID ?? SUBQ_DEFAULT_MODEL_ID;
    const rawEffort = env.SUBQ_REASONING_EFFORT?.toLowerCase();
    const reasoningEffort: SubqReasoningEffort =
      rawEffort === "low" || rawEffort === "max" ? rawEffort : "high";
    return {
      compactThreshold: SUBQ_DEFAULT_COMPACT_THRESHOLD,
      contextLimit: SUBQ_DEFAULT_CONTEXT_LIMIT,
      model: createSubqModelAdapter({
        ...(subqKey === undefined ? {} : { apiKey: subqKey }),
        modelId,
        reasoningEffort,
      }),
      modelId,
      provider: "subq",
    };
  }

  const modelId = env.FIREWORKS_MODEL_ID ?? FIREWORKS_DEFAULT_MODEL_ID;
  const fireworksKey = env.FIREWORKS_API_KEY;
  return {
    compactThreshold: FIREWORKS_DEFAULT_COMPACT_THRESHOLD,
    contextLimit: FIREWORKS_DEFAULT_CONTEXT_LIMIT,
    model: createFireworksModelAdapter({
      ...(fireworksKey === undefined ? {} : { apiKey: fireworksKey }),
      modelId,
    }),
    modelId,
    provider: "fireworks",
  };
};
