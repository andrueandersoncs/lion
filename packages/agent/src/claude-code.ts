/**
 * Claude Code (`claude -p`) CLI backend for @lionlang/agent: maps Mission Control model ids (claude-opus-high, claude-sonnet-medium, claude-opus-5-5, ...) onto `claude --model/--effort`, builds tool-free one-shot and persistent bidirectional stream-json arguments, and normalizes Claude Code stream-json events into the canonical agy envelope consumed by the shared CLI subprocess transport.
 */

import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isLmStudioModelId } from "./lmstudio.ts";

export interface ClaudeCodeModelSelection {
  readonly cliModel: string;
  readonly effort: string | undefined;
}

export type AgentModelProviderChoice =
  | "agy"
  | "claude"
  | "fireworks"
  | "lmstudio"
  | "subq";

export const CLAUDE_CODE_DEFAULT_MODEL_ID: string = "claude-opus-high";

export const CLAUDE_CODE_SYSTEM_PROMPT: string =
  "You are the reasoning model inside @lionlang/agent. You have no built-in tools; request Lion tools only through the JSON response protocol in the user message.";

export const CLAUDE_CODE_PRICING_PER_MILLION: {
  readonly cachedInput: number;
  readonly input: number;
  readonly output: number;
} = { cachedInput: 0.5, input: 5, output: 25 };

const CLAUDE_EFFORT_SUFFIX_RE: RegExp = /-(low|medium|high|xhigh|max)$/i;

/** Returns true when a model id targets Claude Code (any id whose lowercase form starts with "claude"). */
export const isClaudeModelId = (modelId: string | undefined): boolean =>
  modelId !== undefined && modelId.trim().toLowerCase().startsWith("claude");

/** Single provider-routing rule shared by every Lion agent entry point: an explicit provider wins, a claude* model id selects Claude Code, then SUBQ/Fireworks API keys, else local agy. */
export const resolveAgentProviderChoice = (
  explicit: string | undefined,
  modelId: string | undefined,
  hasSubqKey: boolean,
  hasFireworksKey: boolean
): AgentModelProviderChoice => {
  const norm = (explicit ?? "").trim().toLowerCase();
  if (
    norm === "agy" ||
    norm === "claude" ||
    norm === "fireworks" ||
    norm === "subq" ||
    norm === "lmstudio"
  ) {
    return norm;
  }
  if (norm === "subquadratic") {
    return "subq";
  }
  if (isClaudeModelId(modelId)) {
    return "claude";
  }
  if (isLmStudioModelId(modelId)) {
    return "lmstudio";
  }
  if (hasSubqKey) {
    return "subq";
  }
  if (hasFireworksKey) {
    return "fireworks";
  }
  return "agy";
};

/** Splits a Mission Control Claude model id into the `claude --model` value and an optional effort: claude-opus-high -> (opus, high); claude-sonnet -> (sonnet, explicit effort); full ids such as claude-opus-5-5 pass through verbatim. */
export const resolveClaudeCodeModel = (
  modelId: string,
  explicitEffort: string | undefined
): ClaudeCodeModelSelection => {
  const trimmed = modelId.trim();
  const match = CLAUDE_EFFORT_SUFFIX_RE.exec(trimmed);
  const suffixEffort =
    match === null ? undefined : (match[1] ?? "").toLowerCase();
  const withoutEffort =
    match === null
      ? trimmed
      : trimmed.slice(0, trimmed.length - (match[0] ?? "").length);
  const lower = withoutEffort.toLowerCase();
  const alias = lower.startsWith("claude-") ? lower.slice(7) : lower;
  const isAlias =
    alias === "opus" ||
    alias === "sonnet" ||
    alias === "haiku" ||
    alias === "opusplan";
  const cliModel = isAlias
    ? alias
    : withoutEffort.length > 0
      ? withoutEffort
      : "opus";
  const explicitTrim = (explicitEffort ?? "").trim().toLowerCase();
  const effort =
    suffixEffort ?? (explicitTrim.length > 0 ? explicitTrim : undefined);
  return { cliModel, effort };
};

/** Resolves the Claude Code executable: explicit bin > LION_CLAUDE_BIN > ~/.local/bin/claude > `claude` on PATH. */
export const resolveClaudeCodeBinary = (
  explicitBin: string | undefined,
  env: Readonly<Record<string, string | undefined>>
): string => {
  const explicitTrim = (explicitBin ?? "").trim();
  if (explicitTrim.length > 0) {
    return explicitTrim;
  }
  const envBin = (env.LION_CLAUDE_BIN ?? "").trim();
  if (envBin.length > 0) {
    return envBin;
  }
  const localBin = join(homedir(), ".local", "bin", "claude");
  return existsSync(localBin) ? localBin : "claude";
};

const claudeCommonArgs = (
  modelId: string,
  effort: string | undefined,
  jsonSchema: string | undefined
): string[] => {
  const sel = resolveClaudeCodeModel(modelId, effort);
  const args = ["--model", sel.cliModel];
  if (sel.effort !== undefined) {
    args.push("--effort", sel.effort);
  }
  args.push(
    "--output-format",
    "stream-json",
    "--verbose",
    "--tools",
    "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--setting-sources",
    "",
    "--system-prompt",
    CLAUDE_CODE_SYSTEM_PROMPT
  );
  if (jsonSchema !== undefined && jsonSchema.length > 0) {
    args.push("--json-schema", jsonSchema);
  }
  return args;
};

/** Builds tool-free one-shot `claude -p <prompt> --output-format stream-json` arguments (no session persistence, no settings/hooks/MCP/slash commands). */
export const buildClaudeCodeCliArgs = (
  modelId: string,
  effort: string | undefined,
  prompt: string,
  jsonSchema: string | undefined = undefined
): readonly string[] => {
  const args = claudeCommonArgs(modelId, effort, jsonSchema);
  args.push("--no-session-persistence", "-p", prompt);
  return args;
};

/** Builds tool-free persistent bidirectional `claude -p --input-format stream-json --output-format stream-json` arguments with optional `--resume <sessionId>`. */
export const buildClaudeCodePersistentArgs = (
  modelId: string,
  effort: string | undefined,
  resumeConversationId: string | undefined = undefined,
  jsonSchema: string | undefined = undefined
): readonly string[] => {
  const args = claudeCommonArgs(modelId, effort, jsonSchema);
  args.push("--input-format", "stream-json");
  const resume = (resumeConversationId ?? "").trim();
  if (resume.length > 0) {
    args.push("--resume", resume);
  }
  args.push("-p");
  return args;
};

/** Formats one user turn as a Claude Code stream-json input line. */
export const formatClaudeCodeStreamInputLine = (content: string): string =>
  `${JSON.stringify({ message: { content, role: "user" }, type: "user" })}\n`;

/** Normalizes one Claude Code stream-json event into the canonical agy envelope ({event: step_update|result|system, conversation_id, ...}); non-Claude events pass through unchanged. */
export const normalizeClaudeCodeStreamEvent = (
  ev: Readonly<Record<string, unknown>>
): Record<string, unknown> => {
  const evType = ev["type"];
  if (typeof evType !== "string") {
    return { ...ev };
  }
  const sid =
    typeof ev["session_id"] === "string" ? (ev["session_id"] as string) : "";
  if (evType === "assistant") {
    const msg = (ev["message"] ?? {}) as Record<string, unknown>;
    const content = Array.isArray(msg["content"])
      ? (msg["content"] as readonly unknown[])
      : [];
    let text = "";
    for (const part of content) {
      const p = (part ?? {}) as Record<string, unknown>;
      if (p["type"] === "text" && typeof p["text"] === "string") {
        text = `${text}${p["text"] as string}`;
      }
    }
    return {
      conversation_id: sid,
      event: "step_update",
      step_update: { text_delta: text },
    };
  }
  if (evType === "result") {
    const u = (ev["usage"] ?? {}) as Record<string, unknown>;
    const details = (u["output_tokens_details"] ?? {}) as Record<
      string,
      unknown
    >;
    const cacheRead = Number(u["cache_read_input_tokens"] ?? 0);
    const cacheCreate = Number(u["cache_creation_input_tokens"] ?? 0);
    const rawInput = Number(u["input_tokens"] ?? 0);
    const isError = ev["is_error"] === true;
    const resultText =
      typeof ev["result"] === "string" ? (ev["result"] as string) : "";
    const structured = ev["structured_output"];
    const durMs = Number(ev["duration_ms"] ?? 0);
    const res: Record<string, unknown> = {
      conversation_id: sid,
      duration_seconds: Number.isFinite(durMs) ? durMs / 1000 : 0,
      response:
        structured !== undefined && structured !== null
          ? typeof structured === "string"
            ? (structured as string)
            : JSON.stringify(structured)
          : resultText,
      status: isError ? "ERROR" : "SUCCESS",
      usage: {
        cache_read_tokens: cacheRead,
        input_tokens: rawInput + cacheRead + cacheCreate,
        output_tokens: Number(u["output_tokens"] ?? 0),
        thinking_tokens: Number(details["thinking_tokens"] ?? 0),
      },
    };
    if (structured !== undefined && structured !== null) {
      res["structured_output"] = structured;
    }
    if (isError) {
      res["error"] =
        resultText.length > 0 ? resultText : String(ev["subtype"] ?? "error");
    }
    return { conversation_id: sid, event: "result", result: res };
  }
  return { conversation_id: sid, event: evType };
};

/** Rewrites raw Claude Code stream-json (NDJSON or a single JSON array from `--output-format json`) into canonical agy NDJSON lines. */
export const normalizeClaudeCodeNdjson = (rawStdout: string): string => {
  const trimmed = rawStdout.trim();
  const out = [] as string[];
  const pushEv = (v: unknown): void => {
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      out.push(
        JSON.stringify(
          normalizeClaudeCodeStreamEvent(v as Record<string, unknown>)
        )
      );
    }
  };
  if (trimmed.startsWith("[")) {
    try {
      const arr = JSON.parse(trimmed) as unknown;
      if (Array.isArray(arr)) {
        for (const item of arr) {
          pushEv(item);
        }
        return out.join("\n");
      }
    } catch (_arrErr) {
      undefined;
    }
  }
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("{")) {
      continue;
    }
    try {
      pushEv(JSON.parse(line) as unknown);
    } catch (_lineErr) {
      undefined;
    }
  }
  return out.join("\n");
};
