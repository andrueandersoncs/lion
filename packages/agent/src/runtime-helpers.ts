// Generated from specs/agent/runtime-helpers.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure zero-I/O data types, shell environment filtering, memory epoch snapshotting, context message enrichment, middle-truncation, and contract refinement program for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import type { JournalStore } from "@lionlang/core/logic/journal";
import { estimateTokenCountFromLength } from "./runtime-kernel.ts";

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

export interface AgentToolCall {
  readonly args: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly tool: string;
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

export interface ConsolidationVariant {
  readonly id: string;
  readonly program: unknown;
}

export interface ConsolidationVariantScore {
  readonly applied: boolean;
  readonly error?: string;
  readonly heldOutErrors: number;
  readonly heldOutPassed: number;
  readonly id: string;
  readonly rejectedRegression: boolean;
  readonly trainErrors: number;
  readonly trainPassed: number;
}

export interface ConsolidationResult {
  readonly baselineHeldOutErrors: number;
  readonly baselineTrainErrors: number;
  readonly promoted: boolean;
  readonly promotionError?: string;
  readonly revision: number;
  readonly scores: readonly ConsolidationVariantScore[];
  readonly winnerId: string | null;
}

export interface AgentCodeletFact {
  readonly codelet: string;
  readonly content: string;
  readonly priority: number;
  readonly topic: string;
  readonly turnSeq: number;
}

export interface CodeletReflexRequest {
  readonly kind: string;
  readonly priority: number;
  readonly prompt: string;
  readonly reflex: string;
  readonly turnSeq: number;
}

export interface CodeletReflexResponse {
  readonly content: string;
  readonly topic?: string;
}

export interface AgentModelPricing {
  readonly cachedInput: number;
  readonly input: number;
  readonly output: number;
}

export interface AgentResourceMeter {
  readonly activeTokens: number;
  readonly cacheHitPercent: number;
  readonly contextWindow?: number;
  readonly costUsd?: number;
  readonly elapsedSeconds: number;
  readonly totalCachedTokens: number;
  readonly totalCompletionTokens: number;
  readonly totalPromptTokens: number;
  readonly totalReasoningTokens: number;
  readonly turn: number;
}

export interface ShellEnvironmentPolicy {
  readonly allowEnvKeys?: readonly string[];
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly inherit?: "all" | "core" | "none";
}

export interface ShellExecResult {
  readonly durationMs: number;
  readonly exitCode: number;
  readonly killed: boolean;
  readonly output: string;
}

export interface ContextCurationRequest {
  readonly action: "omit" | "replace" | "restore";
  readonly reason?: string;
  readonly seqs: readonly number[];
  readonly summary?: string;
}

export interface ContextCurationResult {
  readonly action: "omit" | "replace" | "restore";
  readonly activeTokens: number;
  readonly error?: string;
  readonly ok: boolean;
  readonly revision: number;
  readonly seqs: readonly number[];
}

export interface AgentModelRequest {
  readonly codelets?: readonly AgentCodeletFact[];
  readonly compactionSummary?: string;
  readonly decisions: readonly AgentMemoryDecision[];
  readonly evictedL0Count?: number;
  readonly frozenMemory?: AgentMemorySnapshot;
  readonly l0Entries?: readonly AgentL0Entry[];
  readonly memoryDelta?: AgentMemorySnapshot;
  readonly messages: readonly AgentContextMessage[];
  readonly notes: readonly AgentMemoryNote[];
  readonly resourceMeter?: AgentResourceMeter;
  readonly turnSeq: number;
}

export interface AgentModelUsage {
  readonly cachedTokens?: number;
  readonly completionTokens?: number;
  readonly promptTokens?: number;
  readonly reasoningTokens?: number;
}

export interface AgentModelResponse {
  readonly encryptedReasoning?: string;
  readonly finishReason?: string;
  readonly model?: string;
  readonly reasoning?: string;
  readonly text?: string;
  readonly toolCalls?: readonly AgentToolCall[];
  readonly usage?: AgentModelUsage;
}

export interface AgentUsageSummary {
  readonly cachedTokens: number;
  readonly calls: number;
  readonly completionTokens: number;
  readonly promptTokens: number;
  readonly reasoningTokens: number;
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

export interface MiddleTruncateOptions {
  readonly maxChars: number;
  readonly onSpill?: (spillId: string, fullText: string) => void;
  readonly spillId?: string;
}

export type AgentAutoCompactMode = "overflow_only" | "threshold";

const SENSITIVE_ENV_KEY_RE: RegExp = /(?:^|_)(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|PRIVATE)(?:$|_)/i;

const CORE_SHELL_ENV_KEYS: ReadonlySet<string> = new Set(["HOME", "LANG", "LC_ALL", "PATH", "PWD", "SHELL", "TERM", "TMPDIR", "TZ", "USER"]);

export const DEFAULT_QUERY_LIMITS: ExecutionLimits = {"maxDurationMs":2000,"maxSteps":50000};

/** Lion `proof/refines` program proving that the concrete 5-phase reactive harness (`idle`, `compacting`, `tooling`, `reflexing`, `inferring`) refines the abstract 2-state external Agent Contract (`ready <-> busy`) under stuttering. */
export const AGENT_CONTRACT_REFINEMENT_PROGRAM: readonly unknown[] = ["begin",["define","harness_step",["lambda",["s","action"],["cond",[["boolean/and",["=","action","receive_user_infer"],["=","s","idle"]],"inferring"],[["boolean/and",["=","action","receive_user_reflex"],["=","s","idle"]],"reflexing"],[["boolean/and",["=","action","receive_user_compact"],["=","s","idle"]],"compacting"],[["boolean/and",["=","action","finish_compact"],["=","s","compacting"]],"inferring"],[["boolean/and",["=","action","finish_compact_reflex"],["=","s","compacting"]],"reflexing"],[["boolean/and",["=","action","finish_reflex_infer"],["=","s","reflexing"]],"inferring"],[["boolean/and",["=","action","finish_reflex_compact"],["=","s","reflexing"]],"compacting"],[["boolean/and",["=","action","transient_retry"],["=","s","inferring"]],"inferring"],[["boolean/and",["=","action","request_tool"],["=","s","inferring"]],"tooling"],[["boolean/and",["=","action","finish_tool_infer"],["=","s","tooling"]],"inferring"],[["boolean/and",["=","action","finish_tool_compact"],["=","s","tooling"]],"compacting"],[["boolean/and",["=","action","finish_curate"],["=","s","tooling"]],"inferring"],[["boolean/and",["=","action","overflow_compact"],["=","s","inferring"]],"compacting"],[["boolean/and",["=","action","finish_reply"],["=","s","inferring"]],"idle"],["else",null]]]],["define","ref_proof",["proof/refines",{"abstract":{"init":["array/make","ready"],"step":["lambda",["a1","a2"],["or",["and",["=","a1","ready"],["=","a2","busy"]],["and",["=","a1","busy"],["=","a2","ready"]]]]},"concrete":{"actions":["array/make","receive_user_infer","receive_user_reflex","receive_user_compact","finish_compact","finish_compact_reflex","finish_reflex_infer","finish_reflex_compact","transient_retry","request_tool","finish_tool_infer","finish_tool_compact","finish_curate","overflow_compact","finish_reply"],"init":["array/make","idle"],"step":"harness_step"},"map":["lambda",["s"],["cond",[["=","s","idle"],"ready"],["else","busy"]]]}]],{"refines":["object/get","ref_proof","refines"],"valid":["proof/valid?","ref_proof"]}];

/** Parses JSON strings into structured values while passing non-strings through unchanged. */
export const parseJsonIfString = (input: unknown): unknown =>
  typeof (input) === "string" ? (JSON.parse(input) as unknown) : input;

/** Rough deterministic token estimator (4 chars ~= 1 token, minimum 1). */
export const estimateTokens = (text: string): number =>
  estimateTokenCountFromLength(text.length);

/** Normalizes a virtual memory-workspace directory prefix. */
export const normalizeMemoryPrefix = (prefix: string): string => {
  if ((prefix === ".") || (prefix === "") || (prefix === "/")) {
    return "";
  }
  return prefix.endsWith("/") ? prefix : `${prefix}/`;
};

/** Lists sorted immediate child entries under a normalized prefix of an in-memory workspace map. */
export const listMemoryEntries = (files: ReadonlyMap<string, string>, prefix: string): readonly string[] => {
  const normalized = normalizeMemoryPrefix(prefix);
  const entries = new Set<string>();
  for (const key of files.keys()) {
    {
      if ((normalized !== "") && !(key.startsWith(normalized))) {
        continue;
      }
      const first = ((key.slice(normalized.length)).split("/"))[0];
      if ((first !== undefined) && (first !== "")) {
        entries.add(first);
      }
    }
  }
  return ([...(entries)]).sort();
};

/** Filters environment variables for opt-in `shell-exec` subprocesses, stripping sensitive credential variables by default. */
export const filterShellEnv = (sourceEnv: Readonly<Record<string, string | undefined>>, policy: ShellEnvironmentPolicy = {  }): Record<string, string> => {
  const inherit = policy.inherit ?? "all";
  const allow = new Set<string>((policy.allowEnvKeys ?? []));
  const out = {  } as Record<string, string>;
  if (inherit !== "none") {
    for (const [key, value] of Object.entries(sourceEnv)) {
      {
        if (value === undefined) {
          continue;
        }
        if ((inherit === "core") && !(CORE_SHELL_ENV_KEYS.has(key)) && !(allow.has(key))) {
          continue;
        }
        if (SENSITIVE_ENV_KEY_RE.test(key) && !(allow.has(key))) {
          continue;
        }
        out[key] = value;
      }
    }
  }
  if (policy.extraEnv !== undefined) {
    for (const [key, value] of Object.entries(policy.extraEnv)) {
      out[key] = value;
    }
  }
  return out;
};

/** Type guard detecting whether an argument is a JournalStore rather than AgentHostOptions. */
export const isJournalStore = (value: unknown): value is JournalStore =>
  ((typeof value) === "object") && (value !== null) && ("append" in value) && ("readRange" in value);

/** Returns true iff a model reply produced neither text nor tool calls while spending tokens on reasoning or hitting length limit. */
export const isBlankReasoningReply = (res: AgentModelResponse): boolean => {
  const hasText = (typeof (res.text) === "string") && (((res.text as string)).length > 0);
  const hasTools = (res.toolCalls?.length ?? 0) > 0;
  if (hasText || hasTools) {
    return false;
  }
  return (res.finishReason === "length") || (typeof (res.reasoning) === "string") || (typeof (res.encryptedReasoning) === "string");
};

/** Computes a prompt-cache-stable frozen memory snapshot and incremental delta relative to the active compaction epoch. */
export const computeEpochMemory = (cutoff: number, decisions: readonly AgentMemoryDecision[], notes: readonly AgentMemoryNote[], existing: FrozenMemoryEpoch | undefined): {
  readonly epoch: FrozenMemoryEpoch;
  readonly frozenMemory: AgentMemorySnapshot;
  readonly memoryDelta: AgentMemorySnapshot;
} => {
  if ((existing === undefined) || (existing.cutoff !== cutoff)) {
    const snapshot = { decisions, notes } as AgentMemorySnapshot;
    const decisionKeys = new Map<string, string>();
    for (const d of decisions) {
      decisionKeys.set(d.id, `${d.topic}\u0000${d.choice}`);
    }
    const noteKeys = new Map<string, string>();
    for (const n of notes) {
      noteKeys.set(n.id, `${n.topic}\u0000${n.content}`);
    }
    const epoch = { cutoff, decisionKeys, noteKeys, snapshot } as FrozenMemoryEpoch;
    return { epoch, "frozenMemory": snapshot, "memoryDelta": { "decisions": [], "notes": [] } };
  }
  const deltaDecisions = decisions.filter(((d) => existing.decisionKeys.get(d.id) !== `${d.topic}\u0000${d.choice}`));
  const deltaNotes = notes.filter(((n) => existing.noteKeys.get(n.id) !== `${n.topic}\u0000${n.content}`));
  return { "epoch": existing, "frozenMemory": existing.snapshot, "memoryDelta": { "decisions": deltaDecisions, "notes": deltaNotes } };
};

/** Indexes stored tool requests, tool results, policy blocks, and encrypted reasoning traces for context message enrichment. */
export const buildContextIndex = (toolRequests: readonly StoredToolRequestRow[], toolResults: readonly StoredToolResultRow[], unsafeTools: readonly { readonly id: string; readonly reason: string }[], reasoningRows: readonly StoredReasoningRow[]): ContextIndex => {
  const resultBySeq = new Map<number, StoredToolResultRow>();
  const repliedCallIds = new Set<string>();
  for (const r of toolResults) {
    {
      resultBySeq.set(r.seq, r);
      repliedCallIds.add(r.call_id);
    }
  }
  const encryptedByTurn = new Map<number, string>();
  for (const r of reasoningRows) {
    if (r.format === "encrypted") {
      encryptedByTurn.set(r.turn_seq, r.trace);
    }
  }
  const reqsByTurn = new Map<number, StoredToolRequestRow[]>();
  for (const req of toolRequests) {
    {
      const list = reqsByTurn.get(req.turn_seq) ?? ([] as StoredToolRequestRow[]);
      list.push(req);
      reqsByTurn.set(req.turn_seq, list);
    }
  }
  const unsafeById = new Map<string, string>();
  for (const u of unsafeTools) {
    unsafeById.set(u.id, u.reason);
  }
  return { encryptedByTurn, repliedCallIds, reqsByTurn, resultBySeq, unsafeById };
};

const toAgentToolCalls = (reqs: readonly StoredToolRequestRow[]): readonly AgentToolCall[] =>
  reqs.map(((r) => ({ "args": r.args, "id": r.id, "tool": r.tool })));

/** Synthesizes paired policy-blocked tool result messages for unsafe tool requests lacking a stored result. */
export const collectBlockedReplies = (turnReqs: readonly StoredToolRequestRow[], repliedCallIds: ReadonlySet<string>, unsafeById: ReadonlyMap<string, string>): AgentContextMessage[] => {
  const blocked = [] as AgentContextMessage[];
  for (const r of turnReqs) {
    {
      if (repliedCallIds.has(r.id)) {
        continue;
      }
      const reason = unsafeById.get(r.id);
      if (reason === undefined) {
        continue;
      }
      blocked.push({ "blocked": true, "content": JSON.stringify({ "blocked": true, "ok": false, reason }), "role": "tool", "seq": r.turn_seq, "tokens": 0, "toolCallId": r.id, "toolName": r.tool });
    }
  }
  return blocked;
};

const queueBlockedForTurn = (turnSeq: number, reqs: readonly StoredToolRequestRow[], index: ContextIndex, pending: Map<number, AgentContextMessage[]>): void => {
  const blocked = collectBlockedReplies(reqs, index.repliedCallIds, index.unsafeById);
  if (blocked.length > 0) {
    pending.set(turnSeq, blocked);
  }
};

const flushAllBlocked = (pending: Map<number, AgentContextMessage[]>, out: AgentContextMessage[]): void => {
  for (const [turnSeq, blocked] of [...(pending.entries())]) {
    {
      out.push(...(blocked));
      pending.delete(turnSeq);
    }
  }
};

const enrichNonToolMessage = (msg: AgentContextMessage, prevMsg: AgentContextMessage | undefined, nextMsg: AgentContextMessage | undefined, index: ContextIndex, emittedToolTurns: Set<number>, pendingBlocked: Map<number, AgentContextMessage[]>, out: AgentContextMessage[]): void => {
  const prevTrace = (msg.role === "assistant") && (prevMsg !== undefined) ? index.encryptedByTurn.get(prevMsg.seq) : undefined;
  const prevReqs = (msg.role === "assistant") && (prevMsg !== undefined) && !(emittedToolTurns.has(prevMsg.seq)) ? index.reqsByTurn.get(prevMsg.seq) : undefined;
  if ((prevReqs !== undefined) && (prevMsg !== undefined)) {
    emittedToolTurns.add(prevMsg.seq);
    out.push({ ...(msg), ...(prevTrace !== undefined ? { "encryptedReasoning": prevTrace } : {}), "toolCalls": toAgentToolCalls(prevReqs) });
    queueBlockedForTurn(prevMsg.seq, prevReqs, index, pendingBlocked);
    return;
  }
  out.push({ ...(msg), ...(prevTrace !== undefined ? { "encryptedReasoning": prevTrace } : {}) });
  const turnReqs = index.reqsByTurn.get(msg.seq);
  if ((turnReqs !== undefined) && !(emittedToolTurns.has(msg.seq)) && (nextMsg?.role !== "assistant")) {
    emittedToolTurns.add(msg.seq);
    const trace = index.encryptedByTurn.get(msg.seq);
    out.push({ "content": "", ...(trace !== undefined ? { "encryptedReasoning": trace } : {}), "role": "assistant", "seq": msg.seq, "tokens": 0, "toolCalls": toAgentToolCalls(turnReqs) });
    queueBlockedForTurn(msg.seq, turnReqs, index, pendingBlocked);
  }
};

/** Attaches paired tool_calls, tool_result metadata, synthetic policy denials, and encrypted reasoning traces to active context messages. */
export const enrichContextMessages = (rawMessages: readonly AgentContextMessage[], toolRequests: readonly StoredToolRequestRow[], toolResults: readonly StoredToolResultRow[], unsafeTools: readonly { readonly id: string; readonly reason: string }[], reasoningRows: readonly StoredReasoningRow[]): readonly AgentContextMessage[] => {
  const index = buildContextIndex(toolRequests, toolResults, unsafeTools, reasoningRows);
  const out = [] as AgentContextMessage[];
  const emittedToolTurns = new Set<number>();
  const pendingBlocked = new Map<number, AgentContextMessage[]>();
  for (let i = 0; i < rawMessages.length; i += 1) {
    {
      const msg = rawMessages[i];
      if (msg === undefined) {
        continue;
      }
      const nextMsg = rawMessages[(i + 1)];
      if (msg.role === "tool") {
        const tr = index.resultBySeq.get(msg.seq);
        out.push({ ...(msg), ...(tr !== undefined ? { "toolCallId": tr?.call_id } : {}), ...(tr !== undefined ? { "toolName": tr?.tool } : {}) });
        if ((nextMsg === undefined) || (nextMsg.role !== "tool")) {
          flushAllBlocked(pendingBlocked, out);
        }
        continue;
      }
      flushAllBlocked(pendingBlocked, out);
      enrichNonToolMessage(msg, rawMessages[(i - 1)], nextMsg, index, emittedToolTurns, pendingBlocked, out);
    }
  }
  flushAllBlocked(pendingBlocked, out);
  return out;
};

/** Uniform head+tail middle truncation preserving both leading context and trailing exit codes/diagnostics, with an optional lossless spill callback. */
export const truncateMiddleWithSpill = (value: unknown, options: MiddleTruncateOptions): unknown => {
  const maxChars = Math.max(16, Math.floor(options.maxChars));
  const serialized = typeof (value) === "string" ? value : JSON.stringify((value ?? null));
  if (serialized.length <= maxChars) {
    return value;
  }
  const spillId = options.spillId;
  if ((spillId !== undefined) && (options.onSpill !== undefined)) {
    options.onSpill(spillId, serialized);
  }
  const spillRef = spillId === undefined ? "" : `; full output in tool_output_spill("${spillId}")`;
  const makeTextPreview = (keepBudget: number): string => {
  const budget = Math.max(0, keepBudget);
  const headLen = Math.ceil((budget / 2));
  const tailLen = Math.floor((budget / 2));
  const removed = Math.max(0, ((serialized.length - headLen) - tailLen));
  const marker = `\n…[${removed} chars truncated${spillRef}]…\n`;
  if (budget === 0) {
    return marker.slice(0, maxChars);
  }
  return `${serialized.slice(0, headLen)}${marker}${serialized.slice((serialized.length - tailLen))}`;
};
  if (typeof (value) === "string") {
    let lo = 0;
    let hi = Math.max(0, maxChars);
    while (lo < hi) {
      {
        const mid = Math.ceil(((lo + hi) / 2));
        if ((makeTextPreview(mid)).length <= maxChars) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
    }
    return makeTextPreview(lo);
  }
  const makeEnvelope = (keepBudget: number) => ({ maxChars, "originalChars": serialized.length, "preview": makeTextPreview(keepBudget), ...(spillId !== undefined ? { spillId } : {}), "truncated": true });
  let hi = Math.max(0, maxChars);
  let lo = 0;
  while (lo < hi) {
    {
      const mid = Math.ceil(((lo + hi) / 2));
      if ((JSON.stringify(makeEnvelope(mid))).length <= maxChars) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
  }
  return makeEnvelope(lo);
};
