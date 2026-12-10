/**
 * Prefix-stable AI SDK v7 prompt formatting, resource meter formatting, encrypted reasoning extraction, usage extraction, and transient SubQ retry/backoff helpers for @lionlang/agent.
 */

import type { ModelMessage } from "ai";
import { Effect } from "effect";
import type {
  AgentModelPrompt,
  AgentModelProvider,
  ToModelMessagesOptions,
} from "./models.ts";
import {
  type AgentContextMessage,
  type AgentMemorySnapshot,
  type AgentModelRequest,
  type AgentModelResponse,
  type AgentModelUsage,
  type AgentResourceMeter,
  type AgentToolCall,
  estimateTokens,
} from "./runtime.ts";

interface RetryableErrorShape {
  readonly cause?: unknown;
  readonly isRetryable?: boolean;
  readonly message?: string;
  readonly responseBody?: string;
  readonly statusCode?: number;
}

interface ReasoningPartInput {
  readonly providerMetadata?: Record<string, unknown> | undefined;
  readonly text?: string | undefined;
  readonly type?: string | undefined;
}

interface UsageInput {
  readonly inputTokenDetails?:
    | { readonly cacheReadTokens?: number | undefined }
    | undefined;
  readonly inputTokens?: number | undefined;
  readonly outputTokenDetails?:
    | { readonly reasoningTokens?: number | undefined }
    | undefined;
  readonly outputTokens?: number | undefined;
}

type AssistantPart =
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
    };

const ENCRYPTED_REASONING_RE: RegExp = /^rt1\.\d+\.[A-Za-z0-9+/=]+$/;

const RETRYABLE_STATUS_RE: RegExp = /\b(429|502|503|504|529)\b/;

const RETRYABLE_HTTP_STATUSES: ReadonlySet<number> = new Set([
  429, 502, 503, 504, 529,
]);

const RETRYABLE_ERROR_CODES: readonly string[] = [
  "rate_limit_exceeded",
  "model_rejected_request",
  "model_backend_unavailable",
  "model_backend_error",
  "upstream_error",
  "authorization_failed",
  "model_backend_timeout",
  "model_overloaded",
];

const AGY_ANCHORED_JSON_FENCE_RE: RegExp =
  /^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i;

const AGY_JSON_FENCE_RE: RegExp = /```(?:json)?\s*([\s\S]*?)```/i;

/** Formats a single concise, deterministic [harness] resource line for the prompt tail. */
export const formatResourceMeterLine = (meter: AgentResourceMeter): string => {
  const windowPart =
    meter.contextWindow === undefined
      ? ""
      : ` / ${meter.contextWindow.toLocaleString("en-US")}`;
  const costPart =
    meter.costUsd === undefined ? "" : ` | $${meter.costUsd.toFixed(4)}`;
  const elapsedMin = (meter.elapsedSeconds / 60).toFixed(1);
  return `[harness] turn ${meter.turn} | context ${meter.activeTokens.toLocaleString("en-US")}${windowPart} tokens | total in ${meter.totalPromptTokens.toLocaleString("en-US")} (cached ${meter.totalCachedTokens.toLocaleString("en-US")}, ${meter.cacheHitPercent.toFixed(1)}%) out ${meter.totalCompletionTokens.toLocaleString("en-US")}${costPart} | ${elapsedMin} min elapsed`;
};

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
    return { content: msg.content, role: "assistant" };
  }
  const parts = [] as AssistantPart[];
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
  return { content: parts, role: "assistant" };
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
  const sections = [] as string[];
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
  if (request.tailWarnings !== undefined && request.tailWarnings.length > 0) {
    for (const warning of request.tailWarnings) {
      if (warning.trim().length > 0) {
        sections.push(warning);
      }
    }
  }
  if (request.resourceMeter !== undefined) {
    sections.push(formatResourceMeterLine(request.resourceMeter));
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
  const tailMsg = { content, role: "user" } as ModelMessage;
  const last = messages.at(-1);
  if (last !== undefined && last.role === "user") {
    messages.splice(messages.length - 1, 0, tailMsg);
  } else {
    messages.push(tailMsg);
  }
};

/** Converts a Lion AgentModelRequest into a prefix-stable AI SDK v7 prompt. */
export const toModelPrompt = (
  request: AgentModelRequest,
  options: ToModelMessagesOptions = {}
): AgentModelPrompt => {
  const provider = options.provider ?? "subq";
  const prefixSections = [] as string[];
  const effectiveSystemPrompt = request.systemPrompt ?? options.systemPrompt;
  if (effectiveSystemPrompt !== undefined && effectiveSystemPrompt.length > 0) {
    prefixSections.push(effectiveSystemPrompt);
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
  const messages = [] as ModelMessage[];
  for (const msg of request.messages) {
    if (msg.role === "assistant") {
      messages.push(toAssistantMessage(msg, provider));
    } else if (msg.role === "tool") {
      messages.push(toToolMessage(msg));
    } else {
      messages.push({ content: msg.content, role: "user" });
    }
  }
  appendTailUpdate(messages, buildTailUpdateContent(request));
  const instructions =
    prefixSections.length > 0 ? prefixSections.join("\n\n") : undefined;
  return { ...(instructions === undefined ? {} : { instructions }), messages };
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
  const rec = error as RetryableErrorShape;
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

export const extractEncryptedReasoning = (
  reasoning: readonly ReasoningPartInput[]
): {
  readonly encryptedReasoning?: string;
  readonly reasoningText?: string;
} => {
  const plaintextParts = [] as string[];
  let encryptedReasoning = undefined as string | undefined;
  for (const part of reasoning) {
    const subqMeta = part.providerMetadata?.subquadratic as
      | { readonly encryptedContent?: unknown }
      | undefined;
    if (
      typeof subqMeta?.encryptedContent === "string" &&
      (subqMeta?.encryptedContent as string).length > 0
    ) {
      encryptedReasoning = subqMeta?.encryptedContent as string;
    } else if (typeof part.text === "string" && part.text.length > 0) {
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

export const extractUsage = (
  usage: UsageInput
): AgentModelUsage | undefined => {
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
      : { cachedTokens: usage.inputTokenDetails?.cacheReadTokens as number }),
    ...(usage.outputTokens === undefined
      ? {}
      : { completionTokens: usage.outputTokens }),
    ...(usage.inputTokens === undefined
      ? {}
      : { promptTokens: usage.inputTokens }),
    ...(usage.outputTokenDetails?.reasoningTokens === undefined
      ? {}
      : {
          reasoningTokens: usage.outputTokenDetails?.reasoningTokens as number,
        }),
  };
};

export const estimateMessagesTokens = (
  messages: readonly ModelMessage[]
): number => {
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

export const toAgentToolCall = (call: {
  readonly input?: unknown;
  readonly toolCallId: string;
  readonly toolName: string;
}): AgentToolCall => ({
  args: (call.input ?? {}) as Record<string, unknown>,
  id: call.toolCallId,
  tool: call.toolName,
});

export const normalizeMaxOutputTokens = (
  requested: number | undefined,
  minTokens: number
): number | undefined => {
  if (requested === undefined) {
    return undefined;
  }
  return Math.max(minTokens, Math.floor(requested));
};

export const toError = (err: unknown): Error =>
  err instanceof Error ? err : new Error(String(err));

export const runWithRetry = <A>(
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

/** Attempts to parse a single JSON object candidate as an AgentModelResponse (toolCalls or answer), returning undefined when invalid or missing both fields. */
const tryParseAgyTurnJson = (
  candidate: string
): AgentModelResponse | undefined => {
  try {
    const parsed = JSON.parse(candidate);
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      return undefined;
    }
    const obj = parsed as Record<string, unknown>;
    const rawCalls = obj.toolCalls;
    if (Array.isArray(rawCalls) && rawCalls.length > 0) {
      const calls = [] as AgentToolCall[];
      for (let ci = 0; ci < rawCalls.length; ci += 1) {
        const rc = rawCalls[ci] as Record<string, unknown>;
        const tName = String(rc.tool ?? rc.name ?? "");
        if (tName.length > 0) {
          calls.push({
            args: (rc.args !== null && typeof rc.args === "object"
              ? rc.args
              : {}) as Readonly<Record<string, unknown>>,
            id: String(rc.id ?? `agy-call-${ci}`),
            tool: tName,
          });
        }
      }
      if (calls.length > 0) {
        return {
          text: String(obj.thought ?? obj.text ?? ""),
          toolCalls: calls,
        };
      }
    }
    if (obj.answer !== undefined) {
      return { text: String(obj.answer) };
    }
  } catch (_jsonErr) {
    undefined;
  }
  return undefined;
};

/** Parses a stateless headless Antigravity (`agy`) JSON turn payload into an AgentModelResponse with either Lion toolCalls or final text, trying direct JSON and outer brace slices before fence extraction so embedded markdown fences inside write-file/edit-file payloads never drop toolCalls. */
export const parseAgyStructuredTurn = (
  rawResult: string
): AgentModelResponse => {
  const clean = rawResult.trim();
  const direct = tryParseAgyTurnJson(clean);
  if (direct !== undefined) {
    return direct;
  }
  const anchored = AGY_ANCHORED_JSON_FENCE_RE.exec(clean);
  if (anchored !== null && anchored[1] !== undefined) {
    const fromAnchored = tryParseAgyTurnJson(anchored[1].trim());
    if (fromAnchored !== undefined) {
      return fromAnchored;
    }
  }
  const firstBrace = clean.indexOf("{");
  const lastBrace = clean.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const fromBraces = tryParseAgyTurnJson(
      clean.slice(firstBrace, lastBrace + 1)
    );
    if (fromBraces !== undefined) {
      return fromBraces;
    }
  }
  const fenced = AGY_JSON_FENCE_RE.exec(clean);
  if (fenced !== null && fenced[1] !== undefined) {
    const fromFenced = tryParseAgyTurnJson(fenced[1].trim());
    if (fromFenced !== undefined) {
      return fromFenced;
    }
  }
  return { text: clean };
};

/** Clips oversized Agy CLI prompt strings to <= 180k chars preserving both prefix and tail. */
export const clipAgyPrompt = (raw: string): string =>
  raw.length > 180_000
    ? `${raw.slice(0, 12_000)}\n...[middle omitted]...\n${raw.slice(-160_000)}`
    : raw;

/** Formats incremental delta turns for a persistent Agy stream-json session, preserving toolName/toolCallId, memoryDelta, tailWarnings, and resourceMeter. */
export const formatAgyDeltaPromptBody = (
  req: AgentModelRequest,
  sentMsgCount: number
): string => {
  const deltaMsgs = req.messages.slice(sentMsgCount);
  const deltaLines = [] as string[];
  for (const m of deltaMsgs) {
    if (m.role === "tool") {
      deltaLines.push(
        `[tool:${m.toolName ?? "tool"} call=${m.toolCallId ?? String(m.seq)}] ${m.content}`
      );
    } else if (m.role !== "assistant") {
      deltaLines.push(`[${m.role}] ${m.content}`);
    }
  }
  if (
    req.memoryDelta !== undefined &&
    (req.memoryDelta.decisions.length > 0 || req.memoryDelta.notes.length > 0)
  ) {
    deltaLines.push(
      `SESSION MEMORY UPDATE:\n${JSON.stringify(req.memoryDelta)}`
    );
  }
  if (req.tailWarnings !== undefined && req.tailWarnings.length > 0) {
    deltaLines.push(`HARNESS WARNINGS:\n${req.tailWarnings.join("\n")}`);
  }
  if (req.resourceMeter !== undefined) {
    deltaLines.push(formatResourceMeterLine(req.resourceMeter));
  }
  if (deltaLines.length === 0) {
    deltaLines.push(
      "Continue with your next Lion toolCalls or final answer JSON."
    );
  }
  deltaLines.push(
    'Respond with ONE JSON object: {"thought":"...","toolCalls":[...]} to invoke Lion tools, or {"answer":"..."} when all work & verification have succeeded.'
  );
  return deltaLines.join("\n\n");
};
