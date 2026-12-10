/**
 * Local LM Studio OpenAI-compatible ModelAdapter for @lionlang/agent supporting native OpenAI tool_calls, Qwen XML <tool_call> parsing, underscore-to-hyphen tool name normalization, reasoning_content capture, 32K context profile, and $0 local pricing.
 */

import { Effect } from "effect";
import { toError } from "./model-helpers.ts";
import type {
  AgentModelPricing,
  AgentModelRequest,
  AgentModelResponse,
  AgentToolCall,
  ModelAdapter,
} from "./runtime.ts";

export interface LmStudioModelAdapterOptions {
  readonly baseURL?: string | undefined;
  readonly contextWindow?: number | undefined;
  readonly enableShellExec?: boolean | undefined;
  readonly fetch?: typeof fetch | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly modelId?: string | undefined;
  readonly systemPrompt?: string | undefined;
  readonly temperature?: number | undefined;
}

export interface ParsedLmStudioToolTurn {
  readonly cleanText: string;
  readonly toolCalls: readonly AgentToolCall[];
}

export const LMSTUDIO_DEFAULT_BASE_URL: string = "http://127.0.0.1:1234/v1";

export const LMSTUDIO_DEFAULT_MODEL_ID: string = "qwen/qwen4-35b-a3b";

export const LMSTUDIO_DEFAULT_CONTEXT_WINDOW: number = 32_768;

export const LMSTUDIO_DEFAULT_CONTEXT_LIMIT: number = 40;

export const LMSTUDIO_PRICING_PER_MILLION: AgentModelPricing = {
  cachedInput: 0,
  input: 0,
  output: 0,
};

export const LMSTUDIO_DEFAULT_PARALLEL: number = 4;

/** Pure kernel computation of LM Studio auto-compaction threshold (55% of contextWindow, clamped to [4000, 256000]) so 32K local models compact cleanly before overflowing. */
export const computeLmStudioCompactThreshold = (
  contextWindow: number
): number => {
  if (contextWindow <= 7272) {
    return 4000;
  }
  if (contextWindow >= 465_455) {
    return 256_000;
  }
  return Math.floor((contextWindow * 55) / 100);
};

/** Pure kernel computation of the per-turn output token budget for an LM Studio context window: a quarter of the window clamped to [2048, 16384]. Reasoning models spend completion tokens on reasoning before any answer or tool call, so a fixed 2048 budget truncated turns (finish_reason=length, empty content); with the 55% compaction threshold the input plus this budget still fits the window (80% of it at most). */
export const computeLmStudioOutputBudget = (contextWindow: number): number =>
  Math.max(2048, Math.min(16_384, Math.floor(contextWindow / 4)));

/** Number of requests LM Studio serves at once for the loaded model: LMSTUDIO_PARALLEL when it is a positive integer, else LMSTUDIO_DEFAULT_PARALLEL (LM Studio's default of 4 parallel slots). */
export const resolveLmStudioParallelism = (raw: string | undefined): number => {
  const parsed = Number(raw ?? "");
  return Number.isInteger(parsed) && parsed > 0
    ? parsed
    : LMSTUDIO_DEFAULT_PARALLEL;
};

/** Returns true when a model id targets local LM Studio (starts with lmstudio: or qwen/). */
export const isLmStudioModelId = (modelId: string | undefined): boolean => {
  if (modelId === undefined) {
    return false;
  }
  const norm = modelId.trim().toLowerCase();
  return norm.startsWith("lmstudio:") || norm.startsWith("qwen/");
};

/** Strips an optional lmstudio: prefix from a model identifier and falls back to LMSTUDIO_DEFAULT_MODEL_ID when blank. */
export const normalizeLmStudioModelId = (
  modelId: string | undefined
): string => {
  const trimmed = (modelId ?? "").trim();
  if (trimmed.length === 0) {
    return LMSTUDIO_DEFAULT_MODEL_ID;
  }
  if (trimmed.toLowerCase().startsWith("lmstudio:")) {
    const rest = trimmed.slice(9).trim();
    return rest.length > 0 ? rest : LMSTUDIO_DEFAULT_MODEL_ID;
  }
  return trimmed;
};

/** Normalizes underscore-delimited tool names emitted by local models (e.g. read_file, lion_eval) to Lion Agent's canonical hyphenated tool names (read-file, lion-eval). */
export const normalizeLmStudioToolName = (rawName: string): string =>
  rawName.trim().replaceAll("_", "-");

const parseLmStudioParamValue = (raw: string): unknown => {
  const v = raw.trim();
  if (
    v === "true" ||
    v === "false" ||
    v === "null" ||
    (v.startsWith("{") && v.endsWith("}")) ||
    (v.startsWith("[") && v.endsWith("]")) ||
    /^-?\d+(\.\d+)?$/.test(v)
  ) {
    try {
      return JSON.parse(v);
    } catch (_err) {
      return v;
    }
  }
  return v;
};

/** Parses Qwen XML (<tool_call><function=NAME><parameter=K>V</parameter></function></tool_call>) and JSON (<tool_call>{"name":...,"arguments":...}</tool_call>) blocks from LM Studio assistant content. */
export const parseLmStudioXmlToolCalls = (
  content: string,
  turn: number
): ParsedLmStudioToolTurn => {
  const toolCalls = [] as AgentToolCall[];
  const blockRe = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g;
  let idx = 0;
  let match = blockRe.exec(content) as RegExpExecArray | null;
  while (match !== null) {
    const inner = match.at(1) ?? "";
    const fnMatch = /<function=([^>\s]+)>([\s\S]*?)<\/function>/.exec(inner);
    if (fnMatch === null) {
      try {
        const parsed = JSON.parse(inner) as {
          readonly arguments?: Record<string, unknown>;
          readonly name?: string;
        };
        if (parsed.name !== undefined && parsed.name.length > 0) {
          toolCalls.push({
            args: parsed.arguments ?? {},
            id: `lmstudio-t${turn}-${idx}`,
            tool: normalizeLmStudioToolName(parsed.name),
          });
          idx += 1;
        }
      } catch (_jsonErr) {
        null;
      }
    } else {
      const toolName = normalizeLmStudioToolName(fnMatch.at(1) ?? "");
      const body = fnMatch.at(2) ?? "";
      const args = {} as Record<string, unknown>;
      const paramRe = /<parameter=([^>\s]+)>\s*([\s\S]*?)\s*<\/parameter>/g;
      let pm = paramRe.exec(body) as RegExpExecArray | null;
      while (pm !== null) {
        const pk = (pm.at(1) ?? "").trim();
        const pv = pm.at(2) ?? "";
        if (pk.length > 0) {
          args[pk] = parseLmStudioParamValue(pv);
        }
        pm = paramRe.exec(body);
      }
      toolCalls.push({ args, id: `lmstudio-t${turn}-${idx}`, tool: toolName });
      idx += 1;
    }
    match = blockRe.exec(content);
  }
  const cleanText = content
    .replace(/<tool_call>\s*[\s\S]*?\s*<\/tool_call>/g, "")
    .trim();
  return { cleanText, toolCalls };
};

const buildLmStudioOpenAiTools = (
  enableShellExec: boolean
): readonly Record<string, unknown>[] => {
  const tools = [
    {
      function: {
        description:
          "Read a workspace file (optionally bounded by startLine/endLine).",
        name: "read-file",
        parameters: {
          properties: {
            endLine: { type: "integer" },
            path: { type: "string" },
            startLine: { type: "integer" },
          },
          required: ["path"],
          type: "object",
        },
      },
      type: "function",
    },
    {
      function: {
        description: "Replace one exact unique snippet in a workspace file.",
        name: "edit-file",
        parameters: {
          properties: {
            "new-string": { type: "string" },
            "old-string": { type: "string" },
            path: { type: "string" },
          },
          required: ["path", "old-string", "new-string"],
          type: "object",
        },
      },
      type: "function",
    },
    {
      function: {
        description: "Create or overwrite a workspace file with UTF-8 content.",
        name: "write-file",
        parameters: {
          properties: { content: { type: "string" }, path: { type: "string" } },
          required: ["path", "content"],
          type: "object",
        },
      },
      type: "function",
    },
    {
      function: {
        description: "Search workspace files for a regex or literal pattern.",
        name: "grep-files",
        parameters: {
          properties: {
            maxMatches: { type: "integer" },
            path: { type: "string" },
            pattern: { type: "string" },
          },
          required: ["pattern"],
          type: "object",
        },
      },
      type: "function",
    },
    {
      function: {
        description: "List workspace files matching a glob pattern.",
        name: "glob-files",
        parameters: {
          properties: {
            maxResults: { type: "integer" },
            path: { type: "string" },
            pattern: { type: "string" },
          },
          required: ["pattern"],
          type: "object",
        },
      },
      type: "function",
    },
    {
      function: {
        description: "List entries in a workspace directory.",
        name: "read-directory",
        parameters: {
          properties: { path: { type: "string" } },
          required: ["path"],
          type: "object",
        },
      },
      type: "function",
    },
    {
      function: {
        description:
          "Evaluate a read-only Lion JSON expression in the in-memory Lion LogicDatabase.",
        name: "lion-eval",
        parameters: {
          properties: { programJson: { type: "string" } },
          required: ["programJson"],
          type: "object",
        },
      },
      type: "function",
    },
    {
      function: {
        description:
          "Inspect a Lion JSON file structurally (level 0=outline, 1=interfaces, 2=source).",
        name: "lion-view",
        parameters: {
          properties: {
            level: { type: "integer" },
            path: { type: "string" },
            select: { type: "string" },
          },
          required: ["path"],
          type: "object",
        },
      },
      type: "function",
    },
    {
      function: {
        description:
          "Structurally inspect or patch a .lion.json / .json file without echoing large blocks.",
        name: "lion-patch",
        parameters: {
          properties: {
            dryRun: { type: "boolean" },
            outline: { type: "boolean" },
            patchJson: { type: "string" },
            path: { type: "string" },
          },
          required: ["path"],
          type: "object",
        },
      },
      type: "function",
    },
    {
      function: {
        description:
          "Post a message or coordination update to the shared Lion board.",
        name: "board-post",
        parameters: {
          properties: {
            body: { type: "string" },
            channel: { type: "string" },
            kind: { type: "string" },
            taskId: { type: "string" },
          },
          required: ["body"],
          type: "object",
        },
      },
      type: "function",
    },
  ] as Record<string, unknown>[];
  if (enableShellExec) {
    tools.push({
      function: {
        description:
          "Execute a shell command inside the policy-gated sandbox with a workload-matched timeout_s.",
        name: "shell-exec",
        parameters: {
          properties: {
            command: { type: "string" },
            timeout_s: { type: "integer" },
          },
          required: ["command"],
          type: "object",
        },
      },
      type: "function",
    });
  }
  return tools;
};

/** Asks LM Studio which context length the model is actually loaded with (GET <root>/api/v0/models/<id>, loaded_context_length), so budgets track the loaded window instead of a constant. Falls back to LMSTUDIO_DEFAULT_CONTEXT_WINDOW when LM Studio is unreachable or the model is not loaded. */
export const fetchLmStudioLoadedContextWindow = async (options: {
  readonly baseURL?: string | undefined;
  readonly fetch?: typeof fetch | undefined;
  readonly modelId?: string | undefined;
}): Promise<number> => {
  const rawBase =
    options.baseURL ??
    process.env.LMSTUDIO_BASE_URL ??
    LMSTUDIO_DEFAULT_BASE_URL;
  const root = rawBase.replace(/\/+$/, "").replace(/\/v1$/, "");
  const modelId = normalizeLmStudioModelId(
    options.modelId ?? process.env.LMSTUDIO_MODEL
  );
  const fetchImpl = options.fetch ?? fetch;
  try {
    const resp = await fetchImpl(`${root}/api/v0/models/${modelId}`);
    if (resp.ok) {
      const info = (await resp.json()) as {
        readonly loaded_context_length?: number;
      };
      const n = info.loaded_context_length ?? 0;
      if (Number.isInteger(n) && n > 0) {
        return n;
      }
    }
  } catch (_err) {
    undefined;
  }
  return LMSTUDIO_DEFAULT_CONTEXT_WINDOW;
};

/** Creates a local zero-cost OpenAI-compatible ModelAdapter backed by LM Studio (default http://127.0.0.1:1234/v1, qwen/qwen4-35b-a3b) supporting both native OpenAI tool_calls and Qwen XML <tool_call> blocks, underscore-to-hyphen tool normalization, reasoning_content capture, and summarize() compaction. */
export const createLmStudioModelAdapter = (
  options: LmStudioModelAdapterOptions = {}
): ModelAdapter => {
  const rawBase =
    options.baseURL ??
    process.env.LMSTUDIO_BASE_URL ??
    LMSTUDIO_DEFAULT_BASE_URL;
  const baseURL = rawBase.replace(/\/+$/, "");
  const modelId = normalizeLmStudioModelId(
    options.modelId ?? process.env.LMSTUDIO_MODEL
  );
  const fetchImpl = options.fetch ?? fetch;
  const temperature = options.temperature ?? 0.2;
  const maxOutputTokens =
    options.maxOutputTokens ??
    computeLmStudioOutputBudget(
      options.contextWindow ?? LMSTUDIO_DEFAULT_CONTEXT_WINDOW
    );
  const tools = buildLmStudioOpenAiTools(options.enableShellExec !== false);
  let turn = 0;
  return {
    generate: (req: AgentModelRequest) =>
      Effect.tryPromise({
        catch: toError,
        try: async () => {
          turn += 1;
          const sys =
            req.systemPrompt ??
            options.systemPrompt ??
            "You run inside Lion Agent on local LM Studio. Call tools concisely and reply without tool calls once the task is complete.";
          const messages = [{ content: sys, role: "system" }] as Record<
            string,
            unknown
          >[];
          for (const m of req.messages) {
            if (m.role === "user") {
              messages.push({ content: m.content, role: "user" });
            } else if (m.role === "assistant") {
              if (m.toolCalls !== undefined && m.toolCalls.length > 0) {
                messages.push({
                  content: m.content.length > 0 ? m.content : null,
                  role: "assistant",
                  tool_calls: m.toolCalls.map((tc: AgentToolCall) => ({
                    function: {
                      arguments: JSON.stringify(tc.args ?? {}),
                      name: tc.tool,
                    },
                    id: tc.id,
                    type: "function",
                  })),
                });
              } else {
                messages.push({ content: m.content, role: "assistant" });
              }
            } else if (m.role === "tool") {
              messages.push({
                content: m.content,
                role: "tool",
                tool_call_id: m.toolCallId ?? `call-${turn}`,
              });
            }
          }
          const resp = await fetchImpl(`${baseURL}/chat/completions`, {
            body: JSON.stringify({
              max_tokens: maxOutputTokens,
              messages,
              model: modelId,
              temperature,
              tool_choice: "auto",
              tools,
            }),
            headers: { "Content-Type": "application/json" },
            method: "POST",
            timeout: false,
          } as RequestInit & { readonly timeout?: boolean | number });
          if (!resp.ok) {
            throw new Error(
              `LM Studio HTTP ${resp.status}: ${await resp.text()}`
            );
          }
          const data = (await resp.json()) as {
            readonly choices?: readonly {
              readonly finish_reason?: string;
              readonly message?: {
                readonly content?: string | null;
                readonly reasoning_content?: string | null;
                readonly tool_calls?: readonly {
                  readonly function?: {
                    readonly arguments?: string;
                    readonly name?: string;
                  };
                  readonly id?: string;
                }[];
              };
            }[];
            readonly usage?: {
              readonly completion_tokens?: number;
              readonly completion_tokens_details?: {
                readonly reasoning_tokens?: number;
              };
              readonly prompt_tokens?: number;
            };
          };
          const choice = (data.choices ?? [])[0];
          const msg = choice?.message;
          const rawContent = msg?.content ?? "";
          const reasoning = msg?.reasoning_content ?? undefined;
          const nativeCalls = [] as AgentToolCall[];
          let nIdx = 0;
          for (const tc of msg?.tool_calls ?? []) {
            const fnName = tc.function?.name;
            if (fnName !== undefined && fnName.length > 0) {
              let parsedArgs = {} as Record<string, unknown>;
              try {
                parsedArgs = JSON.parse(
                  tc.function?.arguments ?? "{}"
                ) as Record<string, unknown>;
              } catch (_argErr) {
                parsedArgs = {};
              }
              nativeCalls.push({
                args: parsedArgs,
                id: tc.id ?? `lmstudio-t${turn}-${nIdx}`,
                tool: normalizeLmStudioToolName(fnName),
              });
              nIdx += 1;
            }
          }
          const parsedTurn =
            nativeCalls.length === 0 && rawContent.includes("<tool_call>")
              ? parseLmStudioXmlToolCalls(rawContent, turn)
              : { cleanText: rawContent, toolCalls: nativeCalls };
          const usage = {
            cachedTokens: 0,
            completionTokens: data.usage?.completion_tokens ?? 0,
            promptTokens: data.usage?.prompt_tokens ?? 0,
            reasoningTokens:
              data.usage?.completion_tokens_details?.reasoning_tokens ?? 0,
          };
          return {
            model: modelId,
            usage,
            ...(parsedTurn.cleanText.length > 0
              ? { text: parsedTurn.cleanText }
              : {}),
            ...(reasoning !== undefined && reasoning.length > 0
              ? { reasoning }
              : {}),
            ...(parsedTurn.toolCalls.length > 0
              ? { toolCalls: parsedTurn.toolCalls }
              : {}),
            ...(choice?.finish_reason === undefined
              ? {}
              : { finishReason: choice?.finish_reason }),
          } as AgentModelResponse;
        },
      }),
    summarize: (
      msgs: readonly { readonly content: string; readonly role: string }[]
    ) =>
      Effect.tryPromise({
        catch: toError,
        try: async () => {
          const transcript = msgs
            .map(
              (m: { readonly content: string; readonly role: string }) =>
                `[${m.role}] ${m.content.slice(0, 1500)}`
            )
            .join("\n\n");
          const resp = await fetchImpl(`${baseURL}/chat/completions`, {
            body: JSON.stringify({
              max_tokens: maxOutputTokens,
              messages: [
                {
                  content: `Summarize this agent conversation concisely, preserving task goals, edited files, and remaining steps:\n\n${transcript.slice(0, 16_000)}`,
                  role: "user",
                },
              ],
              model: modelId,
              temperature: 0.1,
            }),
            headers: { "Content-Type": "application/json" },
            method: "POST",
            timeout: false,
          } as RequestInit & { readonly timeout?: boolean | number });
          if (!resp.ok) {
            return transcript.slice(0, 2000);
          }
          const data = (await resp.json()) as {
            readonly choices?: readonly {
              readonly message?: { readonly content?: string | null };
            }[];
          };
          const summaryText = (
            (data.choices ?? [])[0]?.message?.content ?? ""
          ).trim();
          return summaryText.length > 0
            ? summaryText
            : transcript.slice(0, 2000);
        },
      }),
  };
};
