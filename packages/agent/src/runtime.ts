/**
 * Declarative reactive runtime for `@lionlang/agent`:
 * - Durable `JournaledDatabase` initialized with `harness.json` (append-only
 *   conversation log, compaction checkpoints, safety policy, and structured
 *   memory ontology: `agent_note`, `agent_decision`, `supersedes`, `active_decision`)
 * - Pure-to-effectful reconciliation loop (`reconcileUntilIdle`, `previewActs`)
 *   driven by Lion-derived `want_act` proposals (`compact`, `tool`, `infer`)
 * - Effect-native injectable `ModelAdapter` and `WorkspaceAdapter` (real `fs`
 *   or virtual in-memory workspace)
 * - Bounded sliding-window context projection (`order: "-seq", limit`)
 * - CoW subagent branching (`forkSubagent` / `mergeSubagent`)
 * - Formal `proof/refines` verification proving the reactive phase graph
 *   refines the external `ready <-> busy` agent contract
 */
import fs from "node:fs";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import {
  applyJsonPatches,
  type JsonPatchOp,
  suggestFixes,
} from "@lionlang/core/analysis/autofix";
import { lint } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import { relationBindings } from "@lionlang/core/logic/database";
import {
  type Branch,
  type JournaledDatabase,
  type JournalStore,
  MemoryJournalStore,
  openJournal,
} from "@lionlang/core/logic/journal";
import {
  type ActHandlers,
  type ActOutcome,
  type ActPreview,
  listProposedActs,
  type ProposedAct,
  previewActs,
  quoteData,
  reconcileUntilIdle,
} from "@lionlang/core/logic/reconcile";
import { watchQuery } from "@lionlang/core/logic/watch";
import { stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Effect } from "effect";
import harnessProgram from "./harness.json" with { type: "json" };

export const AGENT_HARNESS_PROGRAM: readonly unknown[] = harnessProgram;

const parseJsonIfString = (input: unknown): unknown =>
  typeof input === "string" ? (JSON.parse(input) as unknown) : input;

/** Rough deterministic token estimator (4 chars ≈ 1 token, minimum 1). */
export const estimateTokens = (text: string): number =>
  Math.max(1, Math.ceil(text.length / 4));

export interface WorkspaceAdapter {
  readonly editFile: (
    path: string,
    oldString: string,
    newString: string
  ) => Effect.Effect<string, Error>;
  readonly readDirectory: (
    path: string
  ) => Effect.Effect<readonly string[], Error>;
  readonly readFile: (path: string) => Effect.Effect<string, Error>;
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

export interface CodeletAdapter {
  readonly runReflex: (
    request: CodeletReflexRequest
  ) => Effect.Effect<CodeletReflexResponse, Error>;
}

export interface AgentModelRequest {
  readonly codelets?: readonly AgentCodeletFact[];
  readonly compactionSummary?: string;
  readonly decisions: readonly AgentMemoryDecision[];
  readonly frozenMemory?: AgentMemorySnapshot;
  readonly memoryDelta?: AgentMemorySnapshot;
  readonly messages: readonly AgentContextMessage[];
  readonly notes: readonly AgentMemoryNote[];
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

export interface ModelAdapter {
  readonly generate: (
    request: AgentModelRequest
  ) => Effect.Effect<AgentModelResponse, Error>;
  readonly summarize: (
    messages: readonly AgentContextMessage[]
  ) => Effect.Effect<string, Error>;
}

/** Real Node.js filesystem workspace adapter. */
export const createNodeWorkspace = (): WorkspaceAdapter => ({
  editFile: (path, oldString, newString) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => {
        const contents = fs.readFileSync(path, "utf8");
        const parts = contents.split(oldString);
        if (parts.length - 1 !== 1) {
          throw new Error(
            `Expected exactly one match for old-string in ${path}, found ${parts.length - 1}.`
          );
        }
        const updated = `${parts[0] ?? ""}${newString}${parts[1] ?? ""}`;
        fs.writeFileSync(path, updated);
        return updated;
      },
    }),
  readDirectory: (path) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => fs.readdirSync(path),
    }),
  readFile: (path) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => fs.readFileSync(path, "utf8"),
    }),
});

const normalizeMemoryPrefix = (prefix: string): string => {
  if (prefix === "." || prefix === "" || prefix === "/") {
    return "";
  }
  return prefix.endsWith("/") ? prefix : `${prefix}/`;
};

const listMemoryEntries = (
  files: ReadonlyMap<string, string>,
  prefix: string
): readonly string[] => {
  const normalized = normalizeMemoryPrefix(prefix);
  const entries = new Set<string>();
  for (const key of files.keys()) {
    if (normalized !== "" && !key.startsWith(normalized)) {
      continue;
    }
    const first = key.slice(normalized.length).split("/")[0];
    if (first !== undefined && first !== "") {
      entries.add(first);
    }
  }
  return [...entries].sort();
};

/** Virtual in-memory workspace adapter (for sandboxes, edge runtimes, and tests). */
export const createMemoryWorkspace = (
  initialFiles: Readonly<Record<string, string>> = {}
): WorkspaceAdapter & { readonly files: Map<string, string> } => {
  const files = new Map<string, string>(Object.entries(initialFiles));
  return {
    editFile: (path, oldString, newString) =>
      Effect.try({
        catch: (err) => (err instanceof Error ? err : new Error(String(err))),
        try: () => {
          const contents = files.get(path);
          if (contents === undefined) {
            throw new Error(`File not found: ${path}`);
          }
          const parts = contents.split(oldString);
          if (parts.length - 1 !== 1) {
            throw new Error(
              `Expected exactly one match for old-string in ${path}, found ${parts.length - 1}.`
            );
          }
          const updated = `${parts[0] ?? ""}${newString}${parts[1] ?? ""}`;
          files.set(path, updated);
          return updated;
        },
      }),
    files,
    readDirectory: (prefix) =>
      Effect.sync(() => listMemoryEntries(files, prefix)),
    readFile: (path) =>
      Effect.try({
        catch: (err) => (err instanceof Error ? err : new Error(String(err))),
        try: () => {
          const content = files.get(path);
          if (content === undefined) {
            throw new Error(`File not found: ${path}`);
          }
          return content;
        },
      }),
  };
};

const defaultModelAdapter: ModelAdapter = {
  generate: () =>
    Effect.fail(
      new Error(
        "No ModelAdapter configured on AgentHost; supply `model` in createAgentHost options."
      )
    ),
  summarize: (messages) =>
    Effect.succeed(
      `Summary of ${messages.length} turns: ${messages
        .slice(-3)
        .map((m) => `${m.role}: ${m.content.slice(0, 80)}`)
        .join(" | ")}`
    ),
};

export interface AgentCheckResult {
  readonly diagnostics: readonly {
    readonly at: string;
    readonly message: string;
    readonly source: "analyze" | "lint";
  }[];
  readonly ok: boolean;
  readonly patched?: unknown;
  readonly patches: readonly JsonPatchOp[];
}

export interface AgentStatus {
  readonly activeTokens: number;
  readonly compactionCutoff: number;
  readonly pendingActs: readonly ProposedAct[];
  readonly phase: string;
  readonly revision: number;
  readonly unsafeTools: readonly {
    readonly id: string;
    readonly reason: string;
  }[];
}

export interface AgentTurnResult {
  readonly assistantMessages: readonly AgentContextMessage[];
  readonly executedActs: readonly ActOutcome[];
  readonly phase: string;
  readonly revision: number;
  readonly status: "bounded" | "idle";
  readonly steps: number;
  readonly unsafeTools: readonly {
    readonly id: string;
    readonly reason: string;
  }[];
}

export interface AgentContractVerification {
  readonly refines: boolean;
  readonly valid: boolean;
}

export interface AgentHostOptions {
  readonly codelet?: CodeletAdapter;
  readonly compactThreshold?: number;
  readonly contextLimit?: number;
  readonly model?: ModelAdapter;
  readonly store?: JournalStore;
  readonly workspace?: WorkspaceAdapter;
}

export interface AgentHost {
  readonly checkLion: (
    programOrJson: unknown,
    applyFixes?: boolean
  ) => AgentCheckResult;
  readonly commitMemory: (
    programOrJson: unknown,
    idempotencyKey?: string
  ) => {
    readonly deduplicated?: boolean;
    readonly error?: string;
    readonly ok: boolean;
    readonly revision: number;
    readonly value?: unknown;
  };
  readonly forkSubagent: (name?: string) => Promise<{
    readonly branch: Branch;
    readonly host: AgentHost;
  }>;
  readonly getContext: (limit?: number) => {
    readonly compactionSummary?: string;
    readonly messages: readonly AgentContextMessage[];
  };
  readonly getStatus: () => AgentStatus;
  readonly getUsageSummary: () => AgentUsageSummary;
  readonly journal: JournaledDatabase;
  readonly mergeSubagent: (
    branch: Branch,
    options?: {
      readonly idempotencyKey?: string;
      readonly requireBaseRevision?: boolean;
    }
  ) => Promise<{
    readonly changed: boolean;
    readonly revision: number;
  }>;
  readonly previewAssuming: (
    changesOrJson: unknown,
    goalOrJson: unknown
  ) => {
    readonly error?: string;
    readonly ok: boolean;
    readonly revision: number;
    readonly value?: unknown;
  };
  readonly previewNextActs: (candidateProgram: unknown) => Promise<ActPreview>;
  readonly queryMemory: (programOrJson: unknown) => {
    readonly error?: string;
    readonly ok: boolean;
    readonly revision: number;
    readonly value?: unknown;
  };
  readonly submitUserMessage: (
    text: string,
    options?: { readonly idempotencyKey?: string; readonly maxSteps?: number }
  ) => Promise<AgentTurnResult>;
  readonly verifyContract: () => AgentContractVerification;
  readonly watchStatus: (onUpdate: (status: AgentStatus) => void) => {
    readonly status: AgentStatus;
    readonly stop: () => void;
  };
}

/**
 * Lion `proof/refines` program proving that the concrete 5-phase reactive
 * harness (`idle`, `compacting`, `tooling`, `reflexing`, `inferring`) refines
 * the abstract 2-state external Agent Contract (`ready <-> busy`) under
 * stuttering.
 */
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

const isJournalStore = (
  value: JournalStore | AgentHostOptions | undefined
): value is JournalStore =>
  typeof value === "object" &&
  value !== null &&
  "append" in value &&
  "readRange" in value;

interface StoredToolRequestRow {
  readonly args: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly tool: string;
  readonly turn_seq: number;
}

interface StoredToolResultRow {
  readonly call_id: string;
  readonly content: string;
  readonly seq: number;
  readonly status: string;
  readonly tool: string;
}

interface StoredReasoningRow {
  readonly format: string;
  readonly trace: string;
  readonly turn_seq: number;
}

interface FrozenMemoryEpoch {
  readonly cutoff: number;
  readonly decisionKeys: ReadonlyMap<string, string>;
  readonly noteKeys: ReadonlyMap<string, string>;
  readonly snapshot: AgentMemorySnapshot;
}

const isBlankReasoningReply = (res: AgentModelResponse): boolean => {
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

const computeEpochMemory = (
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
    const snapshot: AgentMemorySnapshot = { decisions, notes };
    const epoch: FrozenMemoryEpoch = {
      cutoff,
      decisionKeys: new Map(
        decisions.map((d) => [d.id, `${d.topic}\0${d.choice}`])
      ),
      noteKeys: new Map(notes.map((n) => [n.id, `${n.topic}\0${n.content}`])),
      snapshot,
    };
    return {
      epoch,
      frozenMemory: snapshot,
      memoryDelta: { decisions: [], notes: [] },
    };
  }
  const deltaDecisions = decisions.filter(
    (d) => existing.decisionKeys.get(d.id) !== `${d.topic}\0${d.choice}`
  );
  const deltaNotes = notes.filter(
    (n) => existing.noteKeys.get(n.id) !== `${n.topic}\0${n.content}`
  );
  return {
    epoch: existing,
    frozenMemory: existing.snapshot,
    memoryDelta: { decisions: deltaDecisions, notes: deltaNotes },
  };
};

interface ContextIndex {
  readonly encryptedByTurn: ReadonlyMap<number, string>;
  readonly repliedCallIds: ReadonlySet<string>;
  readonly reqsByTurn: ReadonlyMap<number, readonly StoredToolRequestRow[]>;
  readonly resultBySeq: ReadonlyMap<number, StoredToolResultRow>;
  readonly unsafeById: ReadonlyMap<string, string>;
}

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
  for (const [turnSeq, blocked] of [...pending.entries()]) {
    out.push(...blocked);
    pending.delete(turnSeq);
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

const enrichContextMessages = (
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
  const out: AgentContextMessage[] = [];
  const emittedToolTurns = new Set<number>();
  const pendingBlocked = new Map<number, AgentContextMessage[]>();

  for (let i = 0; i < rawMessages.length; i += 1) {
    const msg = rawMessages[i];
    if (msg === undefined) {
      continue;
    }
    const nextMsg = rawMessages[i + 1];
    if (msg.role === "tool") {
      const tr = index.resultBySeq.get(msg.seq);
      out.push({
        ...msg,
        ...(tr === undefined
          ? {}
          : { toolCallId: tr.call_id, toolName: tr.tool }),
      });
      if (nextMsg === undefined || nextMsg.role !== "tool") {
        flushAllBlocked(pendingBlocked, out);
      }
      continue;
    }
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

  flushAllBlocked(pendingBlocked, out);
  return out;
};

const collectBlockedReplies = (
  turnReqs: readonly StoredToolRequestRow[],
  repliedCallIds: ReadonlySet<string>,
  unsafeById: ReadonlyMap<string, string>
): AgentContextMessage[] => {
  const blocked: AgentContextMessage[] = [];
  for (const r of turnReqs) {
    if (repliedCallIds.has(r.id)) {
      continue;
    }
    const reason = unsafeById.get(r.id);
    if (reason === undefined) {
      continue;
    }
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
  return blocked;
};

const buildAgentHost = (
  journal: JournaledDatabase,
  options: {
    readonly codelet?: CodeletAdapter;
    readonly contextLimit: number;
    readonly model: ModelAdapter;
    readonly workspace: WorkspaceAdapter;
  }
): AgentHost => {
  const nextMessageSeq = (): number => {
    const rows = Effect.runSync(
      journal.read(["find", "?s", ["latest_msg_seq", "?s"]])
    ) as readonly number[];
    return (rows[0] ?? 0) + 1;
  };

  const nextCompactionSeq = (): number => {
    const rows = Effect.runSync(
      journal.read([
        "query",
        ["compaction", "?seq", "?_u", "?_s", "?_t"],
        { limit: 1, order: "-seq" },
      ])
    ) as readonly { readonly seq?: number }[];
    return (rows[0]?.seq ?? 0) + 1;
  };

  const checkLion = (
    programOrJson: unknown,
    applyFixes = false
  ): AgentCheckResult => {
    const program = parseJsonIfString(programOrJson);
    const declared = [...journal.database.relations.keys()];
    const env = { ...stdlib, ...relationBindings(journal.database) };
    const analyzed = flattenAnalysis(
      analyze(program as LionExpressionType, env)
    ).filter(
      (node) => node.diagnostic !== undefined || node.warning !== undefined
    );
    const linted = Effect.runSync(lint(program, declared, journal.database));
    const diagnostics = [
      ...analyzed.map((d) => ({
        at: d.pointer,
        message: d.diagnostic ?? d.warning ?? "Analysis diagnostic",
        source: "analyze" as const,
      })),
      ...linted.map((w) => ({
        at: w.at,
        message: w.warning,
        source: "lint" as const,
      })),
    ];
    const fixes = Effect.runSync(
      suggestFixes(program, { declared, environment: env })
    );
    const patches = fixes.flatMap((fix) => fix.patch);
    return {
      diagnostics,
      ok: diagnostics.length === 0,
      ...(applyFixes && patches.length > 0
        ? { patched: applyJsonPatches(program, patches) }
        : {}),
      patches,
    };
  };

  const commitMemory = (programOrJson: unknown, idempotencyKey?: string) => {
    try {
      const program = parseJsonIfString(programOrJson);
      const committed = Effect.runSync(
        journal.commit(program, {
          ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        })
      );
      return {
        ...(committed.deduplicated === true ? { deduplicated: true } : {}),
        ok: true,
        revision: committed.revision,
        value: committed.value,
      };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : String(err),
        ok: false,
        revision: journal.revision,
      };
    }
  };

  const queryMemory = (programOrJson: unknown) => {
    try {
      const program = parseJsonIfString(programOrJson);
      const value = Effect.runSync(
        run(program, stdlib, { database: journal.database })
      );
      return {
        ok: true,
        revision: journal.revision,
        value,
      };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : String(err),
        ok: false,
        revision: journal.revision,
      };
    }
  };

  const previewAssuming = (changesOrJson: unknown, goalOrJson: unknown) => {
    try {
      const rawChanges = parseJsonIfString(changesOrJson);
      const changes = Array.isArray(rawChanges) ? rawChanges : [rawChanges];
      const goal = parseJsonIfString(goalOrJson);
      const value = Effect.runSync(
        journal.read(["assuming", ...changes, goal])
      );
      return {
        ok: true,
        revision: journal.revision,
        value,
      };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : String(err),
        ok: false,
        revision: journal.revision,
      };
    }
  };

  const getContext = (limit = options.contextLimit) => {
    const latestComp = Effect.runSync(
      journal.read([
        "query",
        ["compaction", "?seq", "?up_to", "?summary", "?tokens"],
        { limit: 1, order: "-seq" },
      ])
    ) as readonly { readonly summary?: string }[];
    const rows = Effect.runSync(
      journal.read([
        "query",
        ["active_message", "?seq", "?role", "?content", "?tokens"],
        { limit, order: "-seq" },
      ])
    ) as readonly AgentContextMessage[];
    const messages = [...rows].reverse();
    const summary = latestComp[0]?.summary;
    return {
      ...(summary === undefined ? {} : { compactionSummary: summary }),
      messages,
    };
  };

  let frozenEpoch: FrozenMemoryEpoch | undefined;

  const getUsageSummary = (): AgentUsageSummary => {
    const rows = Effect.runSync(
      journal.read([
        "query",
        [
          "usage_log",
          "?act_id",
          "?model",
          "?prompt_tokens",
          "?cached_tokens",
          "?completion_tokens",
          "?reasoning_tokens",
        ],
        { order: "act_id" },
      ])
    ) as readonly {
      readonly cached_tokens: number;
      readonly completion_tokens: number;
      readonly prompt_tokens: number;
      readonly reasoning_tokens: number;
    }[];
    let promptTokens = 0;
    let cachedTokens = 0;
    let completionTokens = 0;
    let reasoningTokens = 0;
    for (const row of rows) {
      promptTokens += row.prompt_tokens;
      cachedTokens += row.cached_tokens;
      completionTokens += row.completion_tokens;
      reasoningTokens += row.reasoning_tokens;
    }
    return {
      cachedTokens,
      calls: rows.length,
      completionTokens,
      promptTokens,
      reasoningTokens,
    };
  };

  const getStatus = (): AgentStatus => {
    const phases = Effect.runSync(
      journal.read(["find", "?p", ["agent_phase", "?p"]])
    ) as readonly string[];
    const tokens = Effect.runSync(
      journal.read(["find", "?t", ["active_tokens", "?t"]])
    ) as readonly number[];
    const cutoffs = Effect.runSync(
      journal.read(["find", "?c", ["compaction_cutoff", "?c"]])
    ) as readonly number[];
    const unsafeTools = Effect.runSync(
      journal.read([
        "query",
        ["unsafe_tool_request", "?id", "?reason"],
        { order: "id" },
      ])
    ) as readonly { readonly id: string; readonly reason: string }[];
    const pendingActs = Effect.runSync(listProposedActs(journal));
    return {
      activeTokens: tokens[0] ?? 0,
      compactionCutoff: cutoffs[0] ?? 0,
      pendingActs,
      phase: phases[0] ?? "idle",
      revision: journal.revision,
      unsafeTools,
    };
  };

  const runTool = (
    tool: string,
    args: Readonly<Record<string, unknown>>
  ): Effect.Effect<unknown, Error> => {
    switch (tool) {
      case "read-file":
        return options.workspace.readFile(String(args.path ?? ""));
      case "read-directory":
        return options.workspace.readDirectory(String(args.path ?? "."));
      case "edit-file":
        return options.workspace.editFile(
          String(args.path ?? ""),
          String(args["old-string"] ?? args.oldString ?? ""),
          String(args["new-string"] ?? args.newString ?? "")
        );
      case "lion-check":
        return Effect.succeed(
          checkLion(args.programJson, args.applyFixes === true)
        );
      case "memory-commit":
        return Effect.succeed(commitMemory(args.programJson));
      case "memory-preview":
        return Effect.succeed(previewAssuming(args.changesJson, args.goalJson));
      default:
        return Effect.fail(new Error(`Unknown tool "${tool}".`));
    }
  };

  const handlers: ActHandlers = {
    codelet: (payload) => {
      const rec = payload as {
        readonly kind?: string;
        readonly priority?: number;
        readonly prompt?: string;
        readonly reflex?: string;
        readonly turn_seq?: number;
      };
      if (options.codelet === undefined) {
        return Effect.fail(
          new Error(
            `No CodeletAdapter configured for reflex "${rec.reflex ?? "unknown"}".`
          )
        );
      }
      return options.codelet.runReflex({
        kind: rec.kind ?? "reflex",
        priority: Number(rec.priority ?? 0),
        prompt: rec.prompt ?? "",
        reflex: rec.reflex ?? "unknown",
        turnSeq: Number(rec.turn_seq ?? 0),
      });
    },
    compact: (payload) =>
      Effect.gen(function* () {
        const upTo = Number(
          (payload as { readonly up_to?: number }).up_to ?? 0
        );
        const rows = (yield* journal.read([
          "query",
          ["active_message", "?seq", "?role", "?content", "?tokens"],
          { order: "seq" },
        ])) as readonly AgentContextMessage[];
        const covered = rows.filter((m) => m.seq <= upTo);
        const summary = yield* options.model.summarize(covered);
        return {
          coveredUpTo: upTo,
          summary,
          tokens: estimateTokens(summary),
        };
      }),
    infer: (payload) =>
      Effect.gen(function* () {
        const turnSeq = Number(
          (payload as { readonly turn_seq?: number }).turn_seq ?? 0
        );
        const ctx = getContext();
        const cutoffs = (yield* journal.read([
          "find",
          "?c",
          ["compaction_cutoff", "?c"],
        ])) as readonly number[];
        const cutoff = cutoffs[0] ?? 0;
        const decisions = (yield* journal.read([
          "query",
          ["active_decision", "?id", "?topic", "?choice"],
          { order: "id" },
        ])) as readonly AgentMemoryDecision[];
        const notes = (yield* journal.read([
          "query",
          ["agent_note", "?id", "?topic", "?content"],
          { order: "id" },
        ])) as readonly AgentMemoryNote[];
        const codeletRows = (yield* journal.read([
          "query",
          [
            "codelet_fact",
            turnSeq,
            "?codelet",
            "?priority",
            "?topic",
            "?content",
          ],
          { order: ["-priority", "codelet", "topic"] },
        ])) as readonly {
          readonly codelet: string;
          readonly content: string;
          readonly priority: number;
          readonly topic: string;
        }[];
        const codelets: AgentCodeletFact[] = codeletRows.map((row) => ({
          codelet: row.codelet,
          content: row.content,
          priority: row.priority,
          topic: row.topic,
          turnSeq,
        }));
        const toolRequests = (yield* journal.read([
          "query",
          [
            "and",
            ["tool_request", "?id", "?turn_seq", "?tool", "?args"],
            ["number/greaterThan", "?turn_seq", cutoff],
          ],
          { order: ["turn_seq", "id"] },
        ])) as readonly StoredToolRequestRow[];
        const toolResults = (yield* journal.read([
          "query",
          [
            "and",
            ["tool_result", "?call_id", "?seq", "?tool", "?status", "?content"],
            ["number/greaterThan", "?seq", cutoff],
          ],
          { order: "seq" },
        ])) as readonly StoredToolResultRow[];
        const unsafeTools = (yield* journal.read([
          "query",
          ["unsafe_tool_request", "?id", "?reason"],
          { order: "id" },
        ])) as readonly { readonly id: string; readonly reason: string }[];
        const reasoningRows = (yield* journal.read([
          "query",
          ["active_reasoning_trace", "?turn_seq", "?format", "?trace"],
          { order: "turn_seq" },
        ])) as readonly StoredReasoningRow[];

        const messages = enrichContextMessages(
          ctx.messages,
          toolRequests,
          toolResults,
          unsafeTools,
          reasoningRows
        );
        const { epoch, frozenMemory, memoryDelta } = computeEpochMemory(
          cutoff,
          decisions,
          notes,
          frozenEpoch
        );
        frozenEpoch = epoch;
        return yield* options.model.generate({
          ...(codelets.length === 0 ? {} : { codelets }),
          ...(ctx.compactionSummary === undefined
            ? {}
            : { compactionSummary: ctx.compactionSummary }),
          decisions,
          frozenMemory,
          memoryDelta,
          messages,
          notes,
          turnSeq,
        });
      }),
    tool: (payload) => {
      const rec = payload as {
        readonly args?: Record<string, unknown>;
        readonly tool?: string;
      };
      return runTool(rec.tool ?? "", rec.args ?? {});
    },
  };

  const buildFailedOutcome = (outcome: ActOutcome): unknown => {
    const errMsg = outcome.error ?? "Act failed";
    if (outcome.kind !== "tool") {
      return ["fact", ["act_failed", outcome.id, quoteData(errMsg)]];
    }
    const seq = nextMessageSeq();
    const toolName = String(
      (outcome.payload as { readonly tool?: string }).tool ?? "tool"
    );
    const content = `Tool error (${outcome.id}): ${errMsg}`;
    return [
      "begin",
      [
        "fact",
        ["message", seq, "tool", quoteData(content), estimateTokens(content)],
      ],
      [
        "fact",
        [
          "tool_result",
          outcome.id,
          seq,
          quoteData(toolName),
          "error",
          quoteData(content),
        ],
      ],
      ["fact", ["act_failed", outcome.id, quoteData(errMsg)]],
    ];
  };

  const appendUsageFact = (
    forms: unknown[],
    actId: string,
    res: AgentModelResponse
  ): void => {
    if (res.usage === undefined) {
      return;
    }
    forms.push([
      "fact",
      [
        "usage_log",
        actId,
        quoteData(res.model ?? "unknown"),
        res.usage.promptTokens ?? 0,
        res.usage.cachedTokens ?? 0,
        res.usage.completionTokens ?? 0,
        res.usage.reasoningTokens ?? 0,
      ],
    ]);
  };

  const appendReasoningFact = (
    forms: unknown[],
    turnSeq: number,
    res: AgentModelResponse
  ): void => {
    if (
      typeof res.encryptedReasoning === "string" &&
      res.encryptedReasoning.length > 0
    ) {
      forms.push([
        "fact",
        [
          "reasoning_trace",
          turnSeq,
          "encrypted",
          quoteData(res.encryptedReasoning),
        ],
      ]);
      return;
    }
    if (typeof res.reasoning === "string" && res.reasoning.length > 0) {
      forms.push([
        "fact",
        ["reasoning_trace", turnSeq, "text", quoteData(res.reasoning)],
      ]);
    }
  };

  const buildInferOutcome = (outcome: ActOutcome): unknown => {
    const res = (outcome.result ?? {}) as AgentModelResponse;
    const turnSeq = Number(
      (outcome.payload as { readonly turn_seq?: number }).turn_seq ?? 0
    );
    const forms: unknown[] = [];
    appendUsageFact(forms, outcome.id, res);
    if (isBlankReasoningReply(res)) {
      const reason =
        res.finishReason === "length"
          ? "Model exhausted output token budget during reasoning (finish_reason=length, empty content)."
          : "Model returned reasoning without visible content or tool calls.";
      forms.push(["fact", ["act_failed", outcome.id, quoteData(reason)]]);
      return ["begin", ...forms];
    }
    if (typeof res.text === "string" && res.text.length > 0) {
      forms.push([
        "fact",
        [
          "message",
          nextMessageSeq(),
          "assistant",
          quoteData(res.text),
          estimateTokens(res.text),
        ],
      ]);
    }
    appendReasoningFact(forms, turnSeq, res);
    for (const call of res.toolCalls ?? []) {
      forms.push([
        "fact",
        ["tool_request", call.id, turnSeq, call.tool, quoteData(call.args)],
      ]);
    }
    forms.push(["fact", ["act_done", outcome.id, quoteData(res)]]);
    return ["begin", ...forms];
  };

  const buildCodeletOutcome = (outcome: ActOutcome): unknown => {
    const res = (outcome.result ?? {}) as CodeletReflexResponse;
    const reflex = String(
      (outcome.payload as { readonly reflex?: string }).reflex ?? "reflex"
    );
    const topic = res.topic ?? `codelet:${reflex}`;
    const content =
      typeof res.content === "string"
        ? res.content
        : JSON.stringify(outcome.result ?? null);
    return [
      "begin",
      [
        "fact",
        [
          "agent_note",
          `note:${outcome.id}`,
          quoteData(topic),
          quoteData(content),
        ],
      ],
      ["fact", ["act_done", outcome.id, quoteData(outcome.result ?? null)]],
    ];
  };

  const protocol = {
    onResult: (outcome: ActOutcome): unknown => {
      if (!outcome.ok) {
        return buildFailedOutcome(outcome);
      }
      if (outcome.kind === "compact") {
        const res = outcome.result as {
          readonly coveredUpTo: number;
          readonly summary: string;
          readonly tokens: number;
        };
        return [
          "begin",
          [
            "fact",
            [
              "compaction",
              nextCompactionSeq(),
              res.coveredUpTo,
              quoteData(res.summary),
              res.tokens,
            ],
          ],
          ["fact", ["act_done", outcome.id, quoteData(res)]],
        ];
      }
      if (outcome.kind === "tool") {
        const text =
          typeof outcome.result === "string"
            ? outcome.result
            : JSON.stringify(outcome.result ?? null);
        const seq = nextMessageSeq();
        const toolName = String(
          (outcome.payload as { readonly tool?: string }).tool ?? "tool"
        );
        return [
          "begin",
          [
            "fact",
            ["message", seq, "tool", quoteData(text), estimateTokens(text)],
          ],
          [
            "fact",
            [
              "tool_result",
              outcome.id,
              seq,
              quoteData(toolName),
              "ok",
              quoteData(text),
            ],
          ],
          ["fact", ["act_done", outcome.id, quoteData(outcome.result ?? null)]],
        ];
      }
      if (outcome.kind === "codelet") {
        return buildCodeletOutcome(outcome);
      }
      if (outcome.kind === "infer") {
        return buildInferOutcome(outcome);
      }
      return [
        "fact",
        ["act_done", outcome.id, quoteData(outcome.result ?? null)],
      ];
    },
  };

  const submitUserMessage = async (
    text: string,
    submitOptions: {
      readonly idempotencyKey?: string;
      readonly maxSteps?: number;
    } = {}
  ): Promise<AgentTurnResult> => {
    const beforeSeq = nextMessageSeq() - 1;
    const existingReceipt =
      submitOptions.idempotencyKey === undefined
        ? undefined
        : await Effect.runPromise(
            journal.getReceipt(submitOptions.idempotencyKey)
          );

    if (existingReceipt === undefined) {
      const userSeq = beforeSeq + 1;
      const tokens = estimateTokens(text);
      await Effect.runPromise(
        journal.commit(
          ["fact", ["message", userSeq, "user", quoteData(text), tokens]],
          {
            ...(submitOptions.idempotencyKey === undefined
              ? {}
              : { idempotencyKey: submitOptions.idempotencyKey }),
          }
        )
      );
    }

    const runResult = await Effect.runPromise(
      reconcileUntilIdle(journal, handlers, {
        maxSteps: submitOptions.maxSteps ?? 16,
        protocol,
      })
    );

    const allAfter = (await Effect.runPromise(
      journal.read([
        "query",
        ["message", "?seq", "assistant", "?content", "?tokens"],
        { order: "seq" },
      ])
    )) as readonly {
      readonly content: string;
      readonly seq: number;
      readonly tokens: number;
    }[];
    const assistantMessages = allAfter
      .filter((m) => m.seq > beforeSeq)
      .map((m) => ({
        content: m.content,
        role: "assistant",
        seq: m.seq,
        tokens: m.tokens,
      }));
    const status = getStatus();
    return {
      assistantMessages,
      executedActs: runResult.executed,
      phase: status.phase,
      revision: runResult.revision,
      status: runResult.status,
      steps: runResult.steps,
      unsafeTools: status.unsafeTools,
    };
  };

  const previewNextActs = (candidateProgram: unknown): Promise<ActPreview> =>
    Effect.runPromise(previewActs(journal, candidateProgram));

  const forkSubagent = async (name = "subagent") => {
    const branch = await Effect.runPromise(journal.fork(name));
    return {
      branch,
      host: buildAgentHost(branch.journal, options),
    };
  };

  const mergeSubagent = async (
    branch: Branch,
    mergeOptions: {
      readonly idempotencyKey?: string;
      readonly requireBaseRevision?: boolean;
    } = {}
  ) => {
    const res = await Effect.runPromise(
      journal.merge(branch, {
        ...(mergeOptions.requireBaseRevision === undefined
          ? {}
          : { requireBaseRevision: mergeOptions.requireBaseRevision }),
      })
    );
    return {
      changed: res.changed,
      revision: res.revision,
    };
  };

  const verifyContract = (): AgentContractVerification =>
    Effect.runSync(
      run(AGENT_CONTRACT_REFINEMENT_PROGRAM, stdlib)
    ) as AgentContractVerification;

  const watchStatus = (onUpdate: (status: AgentStatus) => void) => {
    const watched = Effect.runSync(
      watchQuery(
        journal.database,
        () =>
          journal.read([
            "query",
            ["agent_phase", "?phase"],
            { order: "phase" },
          ]),
        () => {
          onUpdate(getStatus());
        }
      )
    );
    return {
      status: getStatus(),
      stop: watched.stop,
    };
  };

  return {
    checkLion,
    commitMemory,
    forkSubagent,
    getContext,
    getStatus,
    getUsageSummary,
    journal,
    mergeSubagent,
    previewAssuming,
    previewNextActs,
    queryMemory,
    submitUserMessage,
    verifyContract,
    watchStatus,
  };
};

/** Creates a declarative, journaled Lion `AgentHost`. */
export const createAgentHost = (
  storeOrOptions?: JournalStore | AgentHostOptions
): Effect.Effect<AgentHost, unknown> =>
  Effect.gen(function* () {
    const opts: AgentHostOptions = isJournalStore(storeOrOptions)
      ? { store: storeOrOptions }
      : (storeOrOptions ?? {});
    const store = opts.store ?? new MemoryJournalStore();
    const journal = yield* openJournal(store, stdlib);
    if (journal.revision === 0) {
      yield* journal.commit(AGENT_HARNESS_PROGRAM);
      if (opts.compactThreshold !== undefined) {
        yield* journal.commit([
          "fact",
          ["config", "compact_threshold", opts.compactThreshold],
        ]);
      }
    }
    return buildAgentHost(journal, {
      ...(opts.codelet === undefined ? {} : { codelet: opts.codelet }),
      contextLimit: opts.contextLimit ?? 40,
      model: opts.model ?? defaultModelAdapter,
      workspace: opts.workspace ?? createNodeWorkspace(),
    });
  });
