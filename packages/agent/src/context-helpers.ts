/**
 * Declarative contract refinement spec, reified tool catalog, env scrubbing, middle truncation with spill, context message enrichment, epoch memory snapshotting, checkpoint/return-schema evaluation, and outer agent/* Lion bindings for @lionlang/agent.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { safeStdlib } from "@lionlang/core/modules";
import { filterSafeSubprocessEnv } from "@lionlang/rex/host-security";
import { Effect } from "effect";
import {
  applyStructuralPatch,
  buildCompactAstOutline,
  type StructuralPatchRequest,
} from "../../cli/src/ast-patch-kernel.ts";
import type {
  AgentHost,
  AgentModelResponse,
  MiddleTruncateOptions,
  ShellEnvironmentPolicy,
  ShellExecResult,
  SubagentInvokeRequest,
  ToolCatalogEntry,
} from "./runtime.ts";
import { needsMiddleTruncation } from "./runtime-kernel.ts";

export interface AgentToolCall {
  readonly args: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly tool: string;
}

export interface AgentContextMessage {
  readonly blocked?: boolean;
  readonly content: string;
  readonly encryptedReasoning?: string;
  readonly role: string;
  readonly seq: number;
  readonly tokens: number;
  readonly toolCallId?: string;
  readonly toolCalls?: readonly AgentToolCall[];
  readonly toolName?: string;
}

export interface AgentMemoryDecision {
  readonly choice: string;
  readonly id: string;
  readonly topic: string;
}

export interface AgentMemoryNote {
  readonly content: string;
  readonly id: string;
  readonly topic: string;
}

export interface AgentMemorySnapshot {
  readonly decisions: readonly AgentMemoryDecision[];
  readonly notes: readonly AgentMemoryNote[];
}

export interface AgentL0Entry {
  readonly content: string;
  readonly expiresAfterSeq: number | null;
  readonly id: string;
  readonly lastUsedSeq: number;
  readonly sourceSeqs: readonly number[];
  readonly topic: string;
  readonly usageCount: number;
}

export interface ConsolidationCheckpoint {
  readonly expected?: unknown;
  readonly goal: unknown;
  readonly id: string;
}

export interface StoredToolRequestRow {
  readonly args: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly tool: string;
  readonly turn_seq: number;
}

export interface StoredToolResultRow {
  readonly call_id: string;
  readonly content: string;
  readonly seq: number;
  readonly status: string;
  readonly tool: string;
}

export interface StoredReasoningRow {
  readonly format: string;
  readonly trace: string;
  readonly turn_seq: number;
}

export interface FrozenMemoryEpoch {
  readonly cutoff: number;
  readonly decisionKeys: ReadonlyMap<string, string>;
  readonly noteKeys: ReadonlyMap<string, string>;
  readonly snapshot: AgentMemorySnapshot;
}

export interface ContextIndex {
  readonly encryptedByTurn: ReadonlyMap<number, string>;
  readonly repliedCallIds: ReadonlySet<string>;
  readonly reqsByTurn: ReadonlyMap<number, readonly StoredToolRequestRow[]>;
  readonly resultBySeq: ReadonlyMap<number, StoredToolResultRow>;
  readonly unsafeById: ReadonlyMap<string, string>;
}

export const DEFAULT_REIFIED_SYSTEM_PROMPT: string =
  "You run inside Lion's declarative reactive agent loop with an immutable append-only Lion journal, safe workspace/policy enforcement, lion-eval introspection, and isolated CoW subagent-invoke delegation.";

export const DEFAULT_TOOL_CATALOG: readonly ToolCatalogEntry[] = [
  {
    description:
      "Atomically commit structured Lion facts, channels, presence, acknowledgments, resolutions, or deductive rules to the shared agent messaging board database (host-only board/proof is forbidden).",
    name: "board-commit",
    parametersJson:
      '{"programJson":"string","expectedRevision":"int|null","idempotencyKey":"string|null"}',
    directionSchema: {
      outcomeKinds: ["ok", "conflict", "error"],
      properties: {
        error: { type: "string" },
        ok: { type: "boolean" },
        revision: { type: "integer" },
      },
      required: ["ok", "revision"],
      type: "object",
    },
  },
  {
    description:
      "Evaluate any read-only Lion Datalog query, why provenance, assuming counterfactual, db/search, proof/prove, proof/smt, proof/bounds, or TLA+ check over the live shared agent messaging board database.",
    name: "board-eval",
    parametersJson: '{"programJson":"string"}',
    directionSchema: {
      outcomeKinds: ["ok", "error"],
      properties: {
        ok: { type: "boolean" },
        revision: { type: "integer" },
        value: {},
      },
      required: ["ok"],
      type: "object",
    },
  },
  {
    description:
      "Post a message, reply, handoff, blocker, claim, decision, acknowledgment, or resolution to the shared Lion agent messaging board with optional host-verified proof/prove or proof/smt attachment.",
    name: "board-post",
    parametersJson:
      '{"body":"string","channel":"string|null","kind":"note|question|answer|handoff|claim|decision|blocker|proof|alert|resolution|null","mentions":"string[]|null","replyTo":"string|null","taskId":"string|null","path":"string|null","claimTopic":"string|null","supersedesId":"string|null","contradictsId":"string|null","proofProgramJson":"string|null","requireValidProof":"boolean|null","ackMessageId":"string|null","resolveMessageId":"string|null"}',
    directionSchema: {
      outcomeKinds: ["ok", "error"],
      properties: {
        messageId: { type: "string" },
        ok: { type: "boolean" },
        revision: { type: "integer" },
      },
      required: ["ok"],
      type: "object",
    },
  },
  {
    description:
      "Declaratively omit, replace, or restore message seqs in active context while preserving immutable L2 history.",
    name: "context-curate",
    parametersJson:
      '{"action":"omit|replace|restore","seqs":"int[]","reason":"string|null","summary":"string|null"}',
    directionSchema: {
      outcomeKinds: ["ok", "error"],
      properties: {
        action: { type: "string" },
        activeTokens: { type: "integer" },
        ok: { type: "boolean" },
        revision: { type: "integer" },
        seqs: { type: "array" },
      },
      required: ["ok", "action", "revision"],
      type: "object",
    },
  },
  {
    description:
      "Edit a workspace file by replacing exactly one matching string.",
    name: "edit-file",
    parametersJson:
      '{"path":"string","old-string":"string","new-string":"string"}',
    directionSchema: { outcomeKinds: ["edited", "error"], type: "string" },
  },
  {
    description:
      "Atomically apply multiple exact-match replacements to one workspace file (validates all edits before writing).",
    name: "multi-edit",
    parametersJson:
      '{"path":"string","edits":"{oldString:string,newString:string}[]"}',
    directionSchema: { outcomeKinds: ["edited", "error"], type: "string" },
  },
  {
    description:
      "Zero-echo structural JSON/Lion AST outline and patcher: set outline=true for compact symbol/UI-node RFC 6902 outline, or pass patchJson (removeUiIds, replaceUi, setUiProps, specSetFunctions, specRemoveFunctions, specSetConstants, specRemoveConstants, specAddTheorems, specAddImports, ops) to edit specs/*.lion.json, app.lion.json, or JSON without echoing old code.",
    name: "lion-patch",
    parametersJson:
      '{"path":"string","outline":"boolean|null","maxItems":"int|null","patchJson":"string|null","dryRun":"boolean|null"}',
    directionSchema: {
      outcomeKinds: ["outline", "edited", "error"],
      type: "object",
    },
  },
  {
    description:
      "Find files matching a glob pattern inside the confined workspace root.",
    name: "glob-files",
    parametersJson:
      '{"pattern":"string","path":"string|null","maxResults":"int|null"}',
    directionSchema: {
      items: { type: "string" },
      outcomeKinds: ["ok", "error"],
      type: "array",
    },
  },
  {
    description:
      "Search UTF-8 file contents inside the confined workspace root with a regex or substring pattern.",
    name: "grep-files",
    parametersJson:
      '{"pattern":"string","path":"string|null","maxMatches":"int|null"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "string" },
  },
  {
    description:
      "Create or overwrite a UTF-8 workspace file inside the confined workspace root.",
    name: "write-file",
    parametersJson: '{"path":"string","content":"string"}',
    directionSchema: { outcomeKinds: ["edited", "error"], type: "string" },
  },
  {
    description:
      "Statically analyze, lint, and suggest RFC 6902 patches for a Lion JSON program.",
    name: "lion-check",
    parametersJson: '{"programJson":"string","applyFixes":"boolean|null"}',
    directionSchema: {
      outcomeKinds: ["passed", "failed"],
      properties: {
        diagnostics: { type: "array" },
        ok: { type: "boolean" },
        patches: { type: "array" },
      },
      required: ["ok", "diagnostics"],
      type: "object",
    },
  },
  {
    description:
      "Inspect a workspace Lion JSON program at progressive disclosure levels (0=outline map with hashes/deps/holes, 1=interfaces, 2=source) or dependency slice.",
    name: "lion-view",
    parametersJson:
      '{"path":"string","level":"0|1|2|null","select":"string|null","proofs":"boolean|null"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "object" },
  },
  {
    description:
      "Atomically analyze, lint, and replace, add, or remove a top-level Lion definition in a workspace Lion JSON file (fail-closed: original file stays untouched on hard errors).",
    name: "lion-edit",
    parametersJson:
      '{"path":"string","formJson":"string|null","name":"string|null","remove":"string|null","proofs":"boolean|null","pending":"boolean|null"}',
    directionSchema: { outcomeKinds: ["edited", "error"], type: "object" },
  },
  {
    description:
      "Semantically rename a symbol in a workspace Lion JSON program respecting quotes and lexical lambda shadowing, validated with analyze before writing.",
    name: "lion-rename",
    parametersJson: '{"path":"string","oldName":"string","newName":"string"}',
    directionSchema: { outcomeKinds: ["edited", "error"], type: "object" },
  },
  {
    description:
      "Find all semantic definitions and references to a symbol across workspace Lion JSON files with hash-stamped AST locations.",
    name: "lion-refs",
    parametersJson:
      '{"name":"string","path":"string|null","paths":"string[]|null","pattern":"string|null"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "object" },
  },
  {
    description:
      "Semantically search top-level Lion definitions across workspace JSON files by substring or glob query and optional kind filter.",
    name: "lion-find",
    parametersJson:
      '{"query":"string","kind":"string|null","path":"string|null","paths":"string[]|null","pattern":"string|null"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "object" },
  },
  {
    description:
      "List all unfilled typed, pending-change, and merge-conflict func/hole expressions in a workspace Lion JSON file with optional live incomplete evaluation.",
    name: "lion-holes",
    parametersJson: '{"path":"string","live":"boolean|null"}',
    directionSchema: { outcomeKinds: ["passed", "failed"], type: "object" },
  },
  {
    description:
      "Atomically move a named top-level Lion definition from srcPath to dstPath after static analysis verification.",
    name: "lion-move",
    parametersJson: '{"srcPath":"string","dstPath":"string","name":"string"}',
    directionSchema: { outcomeKinds: ["edited", "error"], type: "object" },
  },
  {
    description:
      "Look up offline Lion documentation and measured stdlib Big-O Cost annotations (plus docs/llms-full.txt sections).",
    name: "lion-doc",
    parametersJson: '{"topic":"string|null"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "object" },
  },
  {
    description:
      "Evaluate a pure read-only Lion JSON program over the journal inside safeStdlib.",
    name: "lion-eval",
    parametersJson: '{"programJson":"string"}',
    directionSchema: {
      outcomeKinds: ["ok", "error"],
      properties: { ok: { type: "boolean" }, value: {} },
      required: ["ok"],
      type: "object",
    },
  },
  {
    description:
      "Inspect column shapes, row counts, and samples of journal relations.",
    name: "log-describe",
    parametersJson:
      '{"relation":"string|null","all":"boolean|null","limit":"int|null","cursor":"int|null","includeSamples":"boolean|null"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "object" },
  },
  {
    description:
      "Read a sequence window of immutable L2 messages from the current session.",
    name: "log-read",
    parametersJson:
      '{"fromSeq":"int|null","toSeq":"int|null","limit":"int|null"}',
    directionSchema: {
      outcomeKinds: ["ok", "error"],
      properties: {
        fromSeq: { type: "integer" },
        limit: { type: "integer" },
        messages: { type: "array" },
        toSeq: { type: "integer" },
      },
      required: ["messages"],
      type: "object",
    },
  },
  {
    description: "Run full-text BM25 search over journal relations.",
    name: "log-search",
    parametersJson:
      '{"query":"string","relation":"string|null","limit":"int|null"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "object" },
  },
  {
    description:
      "Commit structured Lion facts or rules to the journaled LogicDatabase.",
    name: "memory-commit",
    parametersJson: '{"programJson":"string"}',
    directionSchema: {
      outcomeKinds: ["ok", "error"],
      properties: { ok: { type: "boolean" }, revision: { type: "integer" } },
      required: ["ok", "revision"],
      type: "object",
    },
  },
  {
    description:
      "Preview counterfactual changes against journal memory using assuming.",
    name: "memory-preview",
    parametersJson: '{"changesJson":"string","goalJson":"string"}',
    directionSchema: {
      outcomeKinds: ["ok", "error"],
      properties: { ok: { type: "boolean" }, value: {} },
      required: ["ok"],
      type: "object",
    },
  },
  {
    description: "Run a read-only Lion query over the journaled LogicDatabase.",
    name: "memory-query",
    parametersJson: '{"programJson":"string"}',
    directionSchema: {
      outcomeKinds: ["ok", "error"],
      properties: { ok: { type: "boolean" }, value: {} },
      required: ["ok"],
      type: "object",
    },
  },
  {
    description: "List files in a workspace directory.",
    name: "read-directory",
    parametersJson: '{"path":"string"}',
    directionSchema: {
      items: { type: "string" },
      outcomeKinds: ["ok", "error"],
      type: "array",
    },
  },
  {
    description:
      "Read a UTF-8 workspace file with middle truncation and lossless spill.",
    name: "read-file",
    parametersJson: '{"path":"string"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "string" },
  },
  {
    description: "List archived prior agent sessions.",
    name: "sessions-list",
    parametersJson: '{"limit":"int|null"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "object" },
  },
  {
    description: "Read messages from an archived prior session.",
    name: "sessions-read",
    parametersJson:
      '{"sessionId":"string","fromSeq":"int|null","toSeq":"int|null","limit":"int|null"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "object" },
  },
  {
    description:
      "Search archived prior session messages via full-text retrieval.",
    name: "sessions-search",
    parametersJson: '{"query":"string","limit":"int|null"}',
    directionSchema: { outcomeKinds: ["ok", "error"], type: "object" },
  },
  {
    description:
      "Spawn an isolated recursive CoW subagent fork with shared BudgetPool, depth/concurrency caps, optional workspaceMode (inherit vs git worktree with WIP-safe cleanup), returnSchemaJson, and lossless trajectory capture.",
    name: "subagent-invoke",
    parametersJson:
      '{"task":"string","instructions":"string|null","inputsJson":"string|null","returnSchemaJson":"string|null","includeTrajectory":"boolean|null","maxSteps":"int|null","helperDefinitionsJson":"string|null","workspaceMode":"inherit|worktree|null"}',
    directionSchema: {
      outcomeKinds: ["ok", "error"],
      properties: {
        depth: { type: "integer" },
        ok: { type: "boolean" },
        summary: { type: "string" },
      },
      required: ["ok"],
      type: "object",
    },
  },
];

/** Lion proof/refines program proving that the 5-phase reactive harness refines the abstract ready <-> busy contract under stuttering. */
export const AGENT_CONTRACT_REFINEMENT_PROGRAM: readonly unknown[] = [
  "begin",
  [
    "define",
    "harness_step",
    [
      "lambda",
      ["s", "action"],
      [
        "cond",
        [
          [
            "boolean/and",
            ["=", "action", "receive_user_infer"],
            ["=", "s", "idle"],
          ],
          "inferring",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "receive_user_reflex"],
            ["=", "s", "idle"],
          ],
          "reflexing",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "receive_user_compact"],
            ["=", "s", "idle"],
          ],
          "compacting",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "finish_compact"],
            ["=", "s", "compacting"],
          ],
          "inferring",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "finish_compact_reflex"],
            ["=", "s", "compacting"],
          ],
          "reflexing",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "finish_reflex_infer"],
            ["=", "s", "reflexing"],
          ],
          "inferring",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "finish_reflex_compact"],
            ["=", "s", "reflexing"],
          ],
          "compacting",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "transient_retry"],
            ["=", "s", "inferring"],
          ],
          "inferring",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "request_tool"],
            ["=", "s", "inferring"],
          ],
          "tooling",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "finish_tool_infer"],
            ["=", "s", "tooling"],
          ],
          "inferring",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "finish_tool_compact"],
            ["=", "s", "tooling"],
          ],
          "compacting",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "finish_curate"],
            ["=", "s", "tooling"],
          ],
          "inferring",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "overflow_compact"],
            ["=", "s", "inferring"],
          ],
          "compacting",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "invoke_subagent"],
            ["=", "s", "tooling"],
          ],
          "tooling",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "return_schema_retry"],
            ["=", "s", "inferring"],
          ],
          "inferring",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "budget_abort"],
            ["=", "s", "inferring"],
          ],
          "idle",
        ],
        [
          [
            "boolean/and",
            ["=", "action", "finish_reply"],
            ["=", "s", "inferring"],
          ],
          "idle",
        ],
        ["else", null],
      ],
    ],
  ],
  [
    "define",
    "ref_proof",
    [
      "proof/refines",
      {
        abstract: {
          init: ["array/make", "ready"],
          step: [
            "lambda",
            ["a1", "a2"],
            [
              "or",
              ["and", ["=", "a1", "ready"], ["=", "a2", "busy"]],
              ["and", ["=", "a1", "busy"], ["=", "a2", "ready"]],
            ],
          ],
        },
        concrete: {
          actions: [
            "array/make",
            "receive_user_infer",
            "receive_user_reflex",
            "receive_user_compact",
            "finish_compact",
            "finish_compact_reflex",
            "finish_reflex_infer",
            "finish_reflex_compact",
            "transient_retry",
            "request_tool",
            "finish_tool_infer",
            "finish_tool_compact",
            "finish_curate",
            "overflow_compact",
            "invoke_subagent",
            "return_schema_retry",
            "budget_abort",
            "finish_reply",
          ],
          init: ["array/make", "idle"],
          step: "harness_step",
        },
        map: [
          "lambda",
          ["s"],
          ["cond", [["=", "s", "idle"], "ready"], ["else", "busy"]],
        ],
      },
    ],
  ],
  {
    refines: ["object/get", "ref_proof", "refines"],
    valid: ["proof/valid?", "ref_proof"],
  },
];

export const omitUndefined = <T extends Record<string, unknown>>(
  obj: T
): { [K in keyof T]?: Exclude<T[K], undefined> } => {
  const out = {} as Record<string, unknown>;
  for (const entry of Object.entries(obj)) {
    if (entry[1] !== undefined) {
      out[entry[0]] = entry[1];
    }
  }
  return out as { [K in keyof T]?: Exclude<T[K], undefined> };
};

export const parseJsonIfString = (input: unknown): unknown =>
  typeof input === "string" ? (JSON.parse(input) as unknown) : input;

export const tryParseJsonValue = (raw: string): unknown => {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return "";
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return raw;
  }
};

const normalizeMemoryPrefix = (prefix: string): string => {
  if (prefix === "." || prefix === "" || prefix === "/") {
    return "";
  }
  return prefix.endsWith("/") ? prefix : `${prefix}/`;
};

export const listMemoryEntries = (
  files: ReadonlyMap<string, string>,
  prefix: string
): readonly string[] => {
  const normalized = normalizeMemoryPrefix(prefix);
  const entries = new Set<string>();
  for (const key of files.keys()) {
    if (normalized === "" || key.startsWith(normalized)) {
      const first = key.slice(normalized.length).split("/")[0];
      if (first !== undefined && first !== "") {
        entries.add(first);
      }
    }
  }
  return [...entries].sort();
};

/** Filters environment variables for opt-in shell-exec subprocesses, stripping sensitive credential variables by default. */
export const filterShellEnv = (
  sourceEnv: Readonly<Record<string, string | undefined>>,
  policy: ShellEnvironmentPolicy = {}
): Record<string, string> =>
  filterSafeSubprocessEnv(sourceEnv, {
    ...(policy.allowEnvKeys === undefined
      ? {}
      : { allowEnvKeys: policy.allowEnvKeys }),
    ...(policy.extraEnv === undefined ? {} : { extraEnv: policy.extraEnv }),
    inherit: policy.inherit ?? "all",
  });

export const formatShellCloseResult = (params: {
  readonly chunks: readonly Buffer[];
  readonly clampedTimeoutS: number;
  readonly code: number | null;
  readonly durationMs: number;
  readonly killed: boolean;
  readonly maxCaptureBytes: number;
  readonly overflowed: boolean;
}): ShellExecResult => {
  const rawText = Buffer.concat(params.chunks).toString("utf8");
  const overflowNote = params.overflowed
    ? `\n[capture capped at ${params.maxCaptureBytes} bytes]`
    : "";
  const footer = params.killed
    ? `[killed after ${params.clampedTimeoutS}s timeout]`
    : `[exit ${params.code ?? 1}, ${(params.durationMs / 1000).toFixed(2)}s]`;
  const body = `${rawText}${overflowNote}`.trimEnd();
  return {
    durationMs: params.durationMs,
    exitCode: params.killed ? 124 : (params.code ?? 1),
    killed: params.killed,
    output: body.length > 0 ? `${body}\n${footer}` : footer,
  };
};

/** Uniform head+tail middle truncation preserving leading context and trailing diagnostics with optional spill callback. */
export const truncateMiddleWithSpill = (
  value: unknown,
  options: MiddleTruncateOptions
): unknown => {
  const maxChars = Math.max(16, Math.floor(options.maxChars));
  const serialized =
    typeof value === "string" ? value : JSON.stringify(value ?? null);
  if (!needsMiddleTruncation(serialized.length, maxChars)) {
    return value;
  }
  const spillId = options.spillId;
  if (spillId !== undefined && options.onSpill !== undefined) {
    options.onSpill(spillId, serialized);
  }
  const spillRef =
    spillId === undefined
      ? ""
      : `; full output in tool_output_spill("${spillId}")`;
  const makeTextPreview = (keepBudget: number) => {
    const budget = Math.max(0, keepBudget);
    const headLen = Math.ceil(budget / 2);
    const tailLen = Math.floor(budget / 2);
    const removed = Math.max(0, serialized.length - headLen - tailLen);
    const marker = `\n…[${removed} chars truncated${spillRef}]…\n`;
    if (budget === 0) {
      return marker.slice(0, maxChars);
    }
    return `${serialized.slice(0, headLen)}${marker}${serialized.slice(serialized.length - tailLen)}`;
  };
  if (typeof value === "string") {
    let lo = 0;
    let hi = Math.max(0, maxChars);
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (makeTextPreview(mid).length <= maxChars) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return makeTextPreview(lo);
  }
  const makeEnvelope = (keepBudget: number) => ({
    maxChars,
    originalChars: serialized.length,
    preview: makeTextPreview(keepBudget),
    ...(spillId === undefined ? {} : { spillId }),
    truncated: true,
  });
  let hi = Math.max(0, maxChars);
  let lo = 0;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (JSON.stringify(makeEnvelope(mid)).length <= maxChars) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return makeEnvelope(lo);
};

export const isBlankReasoningReply = (res: AgentModelResponse): boolean => {
  const hasText = typeof res.text === "string" && res.text.length > 0;
  const hasTools = (res.toolCalls?.length ?? 0) > 0;
  if (hasText || hasTools) {
    return false;
  }
  return (
    res.finishReason === "length" ||
    typeof res.reasoning === "string" ||
    typeof res.encryptedReasoning === "string"
  );
};

export const computeEpochMemory = (
  cutoff: number,
  decisions: readonly AgentMemoryDecision[],
  notes: readonly AgentMemoryNote[],
  existing: FrozenMemoryEpoch | undefined
): {
  readonly epoch: FrozenMemoryEpoch;
  readonly frozenMemory: AgentMemorySnapshot;
  readonly memoryDelta: AgentMemorySnapshot;
} => {
  if (existing === undefined || existing.cutoff !== cutoff) {
    const snapshot = { decisions, notes };
    const epoch = {
      cutoff,
      decisionKeys: new Map(
        decisions.map((d) => [d.id, `${d.topic}\u0000${d.choice}`])
      ),
      noteKeys: new Map(
        notes.map((n) => [n.id, `${n.topic}\u0000${n.content}`])
      ),
      snapshot,
    };
    return {
      epoch,
      frozenMemory: snapshot,
      memoryDelta: { decisions: [], notes: [] },
    };
  }
  const deltaDecisions = decisions.filter(
    (d) => existing.decisionKeys.get(d.id) !== `${d.topic}\u0000${d.choice}`
  );
  const deltaNotes = notes.filter(
    (n) => existing.noteKeys.get(n.id) !== `${n.topic}\u0000${n.content}`
  );
  return {
    epoch: existing,
    frozenMemory: existing.snapshot,
    memoryDelta: { decisions: deltaDecisions, notes: deltaNotes },
  };
};

const buildContextIndex = (
  toolRequests: readonly StoredToolRequestRow[],
  toolResults: readonly StoredToolResultRow[],
  unsafeTools: readonly { readonly id: string; readonly reason: string }[],
  reasoningRows: readonly StoredReasoningRow[]
): ContextIndex => {
  const resultBySeq = new Map<number, StoredToolResultRow>();
  const repliedCallIds = new Set<string>();
  for (const r of toolResults) {
    resultBySeq.set(r.seq, r);
    repliedCallIds.add(r.call_id);
  }
  const encryptedByTurn = new Map<number, string>();
  for (const r of reasoningRows) {
    if (r.format === "encrypted") {
      encryptedByTurn.set(r.turn_seq, r.trace);
    }
  }
  const reqsByTurn = new Map<number, StoredToolRequestRow[]>();
  for (const req of toolRequests) {
    const list = reqsByTurn.get(req.turn_seq) ?? [];
    list.push(req);
    reqsByTurn.set(req.turn_seq, list);
  }
  return {
    encryptedByTurn,
    repliedCallIds,
    reqsByTurn,
    resultBySeq,
    unsafeById: new Map(unsafeTools.map((u) => [u.id, u.reason])),
  };
};

const toAgentToolCalls = (
  reqs: readonly StoredToolRequestRow[]
): readonly AgentToolCall[] =>
  reqs.map((r) => ({ args: r.args, id: r.id, tool: r.tool }));

const collectBlockedReplies = (
  turnReqs: readonly StoredToolRequestRow[],
  repliedCallIds: ReadonlySet<string>,
  unsafeById: ReadonlyMap<string, string>
): AgentContextMessage[] => {
  const blocked = [] as AgentContextMessage[];
  for (const r of turnReqs) {
    const reason = unsafeById.get(r.id);
    if (!repliedCallIds.has(r.id) && reason !== undefined) {
      blocked.push({
        blocked: true,
        content: JSON.stringify({ blocked: true, ok: false, reason }),
        role: "tool",
        seq: r.turn_seq,
        tokens: 0,
        toolCallId: r.id,
        toolName: r.tool,
      });
    }
  }
  return blocked;
};

const queueBlockedForTurn = (
  turnSeq: number,
  reqs: readonly StoredToolRequestRow[],
  index: ContextIndex,
  pending: Map<number, AgentContextMessage[]>
): void => {
  const blocked = collectBlockedReplies(
    reqs,
    index.repliedCallIds,
    index.unsafeById
  );
  if (blocked.length > 0) {
    pending.set(turnSeq, blocked);
  }
};

const flushAllBlocked = (
  pending: Map<number, AgentContextMessage[]>,
  out: AgentContextMessage[]
): void => {
  for (const entry of [...pending.entries()]) {
    for (const b of entry[1]) {
      out.push(b);
    }
    pending.delete(entry[0]);
  }
};

const enrichNonToolMessage = (
  msg: AgentContextMessage,
  prevMsg: AgentContextMessage | undefined,
  nextMsg: AgentContextMessage | undefined,
  index: ContextIndex,
  emittedToolTurns: Set<number>,
  pendingBlocked: Map<number, AgentContextMessage[]>,
  out: AgentContextMessage[]
): void => {
  const prevTrace =
    msg.role === "assistant" && prevMsg !== undefined
      ? index.encryptedByTurn.get(prevMsg.seq)
      : undefined;
  const prevReqs =
    msg.role === "assistant" &&
    prevMsg !== undefined &&
    !emittedToolTurns.has(prevMsg.seq)
      ? index.reqsByTurn.get(prevMsg.seq)
      : undefined;
  if (prevReqs !== undefined && prevMsg !== undefined) {
    emittedToolTurns.add(prevMsg.seq);
    out.push({
      ...msg,
      ...(prevTrace === undefined ? {} : { encryptedReasoning: prevTrace }),
      toolCalls: toAgentToolCalls(prevReqs),
    });
    queueBlockedForTurn(prevMsg.seq, prevReqs, index, pendingBlocked);
    return;
  }
  out.push({
    ...msg,
    ...(prevTrace === undefined ? {} : { encryptedReasoning: prevTrace }),
  });
  const turnReqs = index.reqsByTurn.get(msg.seq);
  if (
    turnReqs !== undefined &&
    !emittedToolTurns.has(msg.seq) &&
    nextMsg?.role !== "assistant"
  ) {
    emittedToolTurns.add(msg.seq);
    const trace = index.encryptedByTurn.get(msg.seq);
    out.push({
      content: "",
      ...(trace === undefined ? {} : { encryptedReasoning: trace }),
      role: "assistant",
      seq: msg.seq,
      tokens: 0,
      toolCalls: toAgentToolCalls(turnReqs),
    });
    queueBlockedForTurn(msg.seq, turnReqs, index, pendingBlocked);
  }
};

export const enrichContextMessages = (
  rawMessages: readonly AgentContextMessage[],
  toolRequests: readonly StoredToolRequestRow[],
  toolResults: readonly StoredToolResultRow[],
  unsafeTools: readonly { readonly id: string; readonly reason: string }[],
  reasoningRows: readonly StoredReasoningRow[]
): readonly AgentContextMessage[] => {
  const index = buildContextIndex(
    toolRequests,
    toolResults,
    unsafeTools,
    reasoningRows
  );
  const out = [] as AgentContextMessage[];
  const emittedToolTurns = new Set<number>();
  const pendingBlocked = new Map<number, AgentContextMessage[]>();
  for (let i = 0; i < rawMessages.length; i += 1) {
    const msg = rawMessages[i];
    if (msg !== undefined) {
      const nextMsg = rawMessages[i + 1];
      if (msg.role === "tool") {
        const tr = index.resultBySeq.get(msg.seq);
        out.push({
          ...msg,
          ...(tr === undefined ? {} : { toolCallId: tr.call_id }),
          ...(tr === undefined ? {} : { toolName: tr.tool }),
        });
        if (nextMsg === undefined || nextMsg.role !== "tool") {
          flushAllBlocked(pendingBlocked, out);
        }
      } else {
        flushAllBlocked(pendingBlocked, out);
        enrichNonToolMessage(
          msg,
          rawMessages[i - 1],
          nextMsg,
          index,
          emittedToolTurns,
          pendingBlocked,
          out
        );
      }
    }
  }
  flushAllBlocked(pendingBlocked, out);
  return out;
};

const evaluateCheckpoint = (
  database: LogicDatabase,
  checkpoint: ConsolidationCheckpoint,
  limits: ExecutionLimits
): boolean => {
  try {
    const val = Effect.runSync(
      run(parseJsonIfString(checkpoint.goal), safeStdlib, {
        database,
        limits,
        permissions: { readOnly: true },
      })
    );
    if (checkpoint.expected !== undefined) {
      return JSON.stringify(val) === JSON.stringify(checkpoint.expected);
    }
    if (typeof val === "boolean") {
      return val;
    }
    return Array.isArray(val) ? val.length > 0 : val !== null;
  } catch {
    return false;
  }
};

export const scoreCheckpoints = (
  database: LogicDatabase,
  checkpoints: readonly ConsolidationCheckpoint[],
  limits: ExecutionLimits
): { readonly errors: number; readonly passed: number } => {
  let passed = 0;
  for (const cp of checkpoints) {
    if (evaluateCheckpoint(database, cp, limits)) {
      passed += 1;
    }
  }
  return { errors: checkpoints.length - passed, passed };
};

export const validateFinalReply = (params: {
  readonly database: LogicDatabase;
  readonly limits: ExecutionLimits;
  readonly rawText: string;
  readonly returnSchema?: unknown;
  readonly validateReturn?: (
    parsed: unknown,
    rawText: string
  ) => string | undefined;
}): {
  readonly error?: string;
  readonly ok: boolean;
  readonly parsed: unknown;
} => {
  const parsed = tryParseJsonValue(params.rawText);
  if (params.returnSchema !== undefined) {
    try {
      const schemaExpr = parseJsonIfString(params.returnSchema);
      const fits = Effect.runSync(
        run(["schema/fits?", quoteData(parsed), schemaExpr], safeStdlib, {
          database: params.database,
          limits: params.limits,
          permissions: { readOnly: true },
        })
      );
      if (fits !== true) {
        let details = "";
        try {
          const problems = Effect.runSync(
            run(
              ["schema/problems", quoteData(parsed), schemaExpr],
              safeStdlib,
              {
                database: params.database,
                limits: params.limits,
                permissions: { readOnly: true },
              }
            )
          );
          if (Array.isArray(problems) && problems.length > 0) {
            details = ` Problems: ${JSON.stringify(problems)}`;
          }
        } catch {}
        return {
          error: `Reply did not satisfy returnSchema (${JSON.stringify(schemaExpr)}).${details}`,
          ok: false,
          parsed,
        };
      }
    } catch (err) {
      return {
        error: `returnSchema evaluation failed: ${err instanceof Error ? err.message : String(err)}`,
        ok: false,
        parsed,
      };
    }
  }
  if (params.validateReturn !== undefined) {
    const customErr = params.validateReturn(parsed, params.rawText);
    if (typeof customErr === "string" && customErr.length > 0) {
      return { error: customErr, ok: false, parsed };
    }
  }
  return { ok: true, parsed };
};

/** Outer-package Effect-returning Lion module for host-run Lion programs. Never bound inside @lionlang/core or safeStdlib. */
export const makeAgentModule = (
  host: AgentHost
): {
  readonly invoke: (
    request: SubagentInvokeRequest
  ) => Effect.Effect<unknown, unknown>;
  readonly query: (programOrJson: unknown) => Effect.Effect<unknown, unknown>;
  readonly status: () => Effect.Effect<unknown, unknown>;
} => ({
  invoke: (request: SubagentInvokeRequest) =>
    Effect.tryPromise({
      catch: (cause) => cause,
      try: () => host.invokeSubagent(request),
    }),
  query: (programOrJson: unknown) =>
    Effect.try({
      catch: (cause) => cause,
      try: () => host.queryMemory(programOrJson),
    }),
  status: () =>
    Effect.try({ catch: (cause) => cause, try: () => host.getStatus() }),
});

/** Creates ready-to-spread outer-package Lion bindings under agent/* (agent/invoke, agent/query, agent/status). */
export const makeAgentBindings = (
  host: AgentHost,
  namespace = "agent"
): Record<string, unknown> => {
  const mod = makeAgentModule(host);
  return {
    [`${namespace}/invoke`]: mod.invoke,
    [`${namespace}/query`]: mod.query,
    [`${namespace}/status`]: mod.status,
  };
};

/** Executes the zero-echo `lion-patch` workspace tool (compact AST outline or atomic structural patch) against any WorkspaceAdapter. */
export const executeLionPatchWorkspaceTool = (
  workspace: {
    readonly readFile: (p: string) => Effect.Effect<string, Error>;
    readonly writeFile?:
      | ((p: string, c: string) => Effect.Effect<void, Error>)
      | undefined;
  },
  args: Readonly<Record<string, unknown>>,
  capAndSpillOutput: (tool: string, value: unknown) => unknown
): Effect.Effect<unknown, Error> => {
  const targetPath = String(args.path ?? "");
  return Effect.flatMap(
    workspace.readFile(targetPath),
    (rawContent: string) => {
      let doc: unknown;
      try {
        doc = JSON.parse(rawContent);
      } catch (parseErr) {
        return Effect.fail(
          new Error(
            `lion-patch invalid JSON in ${targetPath}: ${String(parseErr)}`
          )
        );
      }
      if (args.outline === true) {
        const limit = typeof args.maxItems === "number" ? args.maxItems : 250;
        const out = buildCompactAstOutline(doc, limit);
        return Effect.succeed(capAndSpillOutput("lion-patch", out.text));
      }
      const rawPatch = args.patchJson;
      if (typeof rawPatch !== "string" || rawPatch.trim().length === 0) {
        return Effect.fail(
          new Error(
            "lion-patch requires either outline=true or a non-empty patchJson string."
          )
        );
      }
      let req: StructuralPatchRequest;
      try {
        req = JSON.parse(rawPatch) as StructuralPatchRequest;
      } catch (reqErr) {
        return Effect.fail(
          new Error(`lion-patch invalid patchJson: ${String(reqErr)}`)
        );
      }
      const res = applyStructuralPatch(doc, req);
      if (!res.ok) {
        return Effect.fail(
          new Error(`lion-patch rejected: ${res.errors.join("; ")}`)
        );
      }
      const dryRun = args.dryRun === true;
      if (dryRun) {
        return Effect.succeed(
          capAndSpillOutput(
            "lion-patch",
            JSON.stringify({
              appliedOps: res.appliedOps,
              dryRun: true,
              ok: true,
              path: targetPath,
              summary: res.summary,
            })
          )
        );
      }
      if (workspace.writeFile === undefined) {
        return Effect.fail(
          new Error("lion-patch requires workspace.writeFile support.")
        );
      }
      const formatted = `${JSON.stringify(res.next, null, 2)}\n`;
      return Effect.map(workspace.writeFile(targetPath, formatted), () =>
        capAndSpillOutput(
          "lion-patch",
          JSON.stringify({
            appliedOps: res.appliedOps,
            dryRun: false,
            ok: true,
            path: targetPath,
            summary: res.summary,
          })
        )
      );
    }
  );
};

/** Looks up the typed output directionSchema p[i] for toolName in the provided catalog (defaults to DEFAULT_TOOL_CATALOG). */
export const getToolDirectionSchema = (
  toolName: string,
  catalog: readonly ToolCatalogEntry[] = DEFAULT_TOOL_CATALOG
): Readonly<Record<string, unknown>> | undefined => {
  const entry = catalog.find((item) => item.name === toolName);
  return entry === undefined ? undefined : entry.directionSchema;
};
