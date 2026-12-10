/**
 * Extracted memory-workspace, journal context/status/curation, bounded retrieval tool, approval-form, tail-warning, return-guard, and diagnostic-bundle helpers for @lionlang/agent.
 */

import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import type { JournaledDatabase } from "@lionlang/core/logic/journal";
import { listProposedActs, quoteData } from "@lionlang/core/logic/reconcile";
import { Effect } from "effect";
import {
  DEFAULT_REIFIED_SYSTEM_PROMPT,
  DEFAULT_TOOL_CATALOG,
  isBlankReasoningReply,
  omitUndefined,
  validateFinalReply,
} from "./context-helpers.ts";
import { buildDiagnosticBundle, type DiagnosticBundle } from "./diagnostics.ts";
import { type BudgetPool, ReturnValidationError } from "./governance.ts";
import {
  type PersistedHelperInfo,
  readLatestSystemPromptEpoch,
} from "./meta-optimize.ts";
import {
  buildPolynomialInterfaceFacts,
  createInitialPolynomialEpochState,
  validatePolynomialInterfaceTree,
} from "./polynomial-tool-interface.ts";
import { buildCurationForms } from "./protocol-and-consolidation.ts";
import type {
  AgentApprovalAction,
  AgentContextMessage,
  AgentHostOptions,
  AgentModelPricing,
  AgentModelResponse,
  AgentPendingApproval,
  AgentResourceMeter,
  AgentStatus,
  AgentUsageSummary,
  ContextCurationRequest,
  ContextCurationResult,
  ExportDiagnosticBundleOptions,
  ShellAdapter,
  WorkspaceAdapter,
} from "./runtime.ts";
import {
  applyMultiEditOperations,
  globMemoryFiles,
  grepMemoryFiles,
  listMemoryEntries,
  type MultiEditOperation,
} from "./runtime-helpers.ts";
import {
  canRunShellTool,
  estimateTokenCountFromLength,
  shouldEmitContextWindowWarning,
} from "./runtime-kernel.ts";

export interface AgentCommitSummary {
  readonly error?: string;
  readonly ok: boolean;
  readonly revision: number;
}

export interface AgentQuerySummary {
  readonly error?: string;
  readonly ok: boolean;
  readonly value?: unknown;
}

export interface AssembleDiagnosticBundleParams {
  readonly budgetPool?: BudgetPool;
  readonly exportOptions: ExportDiagnosticBundleOptions;
  readonly getStatus: () => AgentStatus;
  readonly getUsageSummary: () => AgentUsageSummary;
  readonly journal: JournaledDatabase;
  readonly listHelpers: () => readonly PersistedHelperInfo[];
  readonly steeringNonce: string;
}

export interface CollectTailWarningsParams {
  readonly budgetPool?: BudgetPool;
  readonly contextWindow?: number;
  readonly contextWindowWarnFraction?: number;
  readonly contextWindowWarningText?: string;
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly resourceMeter: AgentResourceMeter;
}

export interface ApplyReturnGuardsParams {
  readonly attempts: number;
  readonly database: JournaledDatabase["database"];
  readonly limits: ExecutionLimits;
  readonly maxReturnValidationRetries: number;
  readonly rejectFinishOnUnobservedOutput: boolean;
  readonly res: AgentModelResponse;
  readonly returnSchema?: unknown;
  readonly validateReturn?: (
    parsed: unknown,
    rawText: string
  ) => string | undefined;
}

export interface ApplyReturnGuardsOutcome {
  readonly attempts: number;
  readonly fatalError?: Error;
  readonly result?: AgentModelResponse & {
    readonly __returnValidationRetryFeedback?: string;
  };
}

/** Creates a virtual in-memory WorkspaceAdapter backed by a mutable Map. */
export const buildMemoryWorkspace = (
  initialFiles: Readonly<Record<string, string>> = {}
): WorkspaceAdapter & { readonly files: Map<string, string> } => {
  const files = new Map<string, string>(Object.entries(initialFiles));
  return {
    editFile: (path: string, oldString: string, newString: string) =>
      Effect.try({
        catch: (err: unknown) =>
          err instanceof Error ? err : new Error(String(err)),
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
    globFiles: (pattern: string, prefix = ".", maxResults = 100) =>
      Effect.sync(() => globMemoryFiles(files, pattern, prefix, maxResults)),
    grepFiles: (pattern: string, prefix = ".", maxMatches = 50) =>
      Effect.sync(() => grepMemoryFiles(files, pattern, prefix, maxMatches)),
    multiEdit: (path: string, edits: readonly MultiEditOperation[]) =>
      Effect.try({
        catch: (err: unknown) =>
          err instanceof Error ? err : new Error(String(err)),
        try: () => {
          const contents = files.get(path);
          if (contents === undefined) {
            throw new Error(`File not found: ${path}`);
          }
          const updated = applyMultiEditOperations(contents, edits);
          files.set(path, updated);
          return `Applied ${edits.length} edit(s) to ${path}`;
        },
      }),
    readDirectory: (prefix: string) =>
      Effect.sync(() => listMemoryEntries(files, prefix)),
    readFile: (path: string) =>
      Effect.try({
        catch: (err: unknown) =>
          err instanceof Error ? err : new Error(String(err)),
        try: () => {
          const content = files.get(path);
          if (content === undefined) {
            throw new Error(`File not found: ${path}`);
          }
          return content;
        },
      }),
    writeFile: (path: string, content: string) =>
      Effect.sync(() => {
        files.set(path, content);
        return `Wrote ${content.length} bytes to ${path}`;
      }),
  };
};

/** Reads latest compaction summary and bounded ascending active_message rows from the journal. */
export const readAgentContext = (
  journal: JournaledDatabase,
  limit: number
): {
  readonly compactionSummary?: string;
  readonly messages: readonly AgentContextMessage[];
} => {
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

/** Projects derived phase, token count, cutoff, unsafe tools, approvals, held actions, and pending acts from the journal. */
export const readAgentStatus = (journal: JournaledDatabase): AgentStatus => {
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
  const pauseReasons = Effect.runSync(
    journal.read(["find", "?r", ["control_paused", "?r"]])
  ) as readonly string[];
  const rawApprovals = Effect.runSync(
    journal.read([
      "query",
      ["pending_approval", "?id", "?turn_seq", "?tool", "?args"],
      { order: ["turn_seq", "id"] },
    ])
  ) as readonly {
    readonly args: Readonly<Record<string, unknown>>;
    readonly id: string;
    readonly tool: string;
    readonly turn_seq: number;
  }[];
  const rawHeld = Effect.runSync(
    journal.read([
      "query",
      ["held_action", "?call_id", "?reason"],
      { order: "call_id" },
    ])
  ) as readonly { readonly call_id: string; readonly reason: string }[];
  const rawChildApprovals = Effect.runSync(
    journal.read([
      "query",
      [
        "child_pending_approval",
        "?child_run_id",
        "?call_id",
        "?tool",
        "?args",
        "pending",
      ],
      { order: ["child_run_id", "call_id"] },
    ])
  ) as readonly {
    readonly args: Readonly<Record<string, unknown>>;
    readonly call_id: string;
    readonly child_run_id: string;
    readonly tool: string;
  }[];
  const pendingActs = Effect.runSync(listProposedActs(journal));
  return {
    activeTokens: tokens[0] ?? 0,
    compactionCutoff: cutoffs[0] ?? 0,
    heldActions: rawHeld.map((row) => ({
      callId: row.call_id,
      reason: row.reason,
    })),
    paused: pauseReasons.length > 0,
    pauseReasons,
    pendingActs,
    pendingApprovals: rawApprovals.map((row) => ({
      args: row.args,
      id: row.id,
      tool: row.tool,
      turnSeq: row.turn_seq,
    })),
    pendingChildApprovals: rawChildApprovals.map((row) => ({
      args: row.args,
      callId: row.call_id,
      childRunId: row.child_run_id,
      status: "pending",
      tool: row.tool,
    })),
    phase: phases[0] ?? "idle",
    revision: journal.revision,
    unsafeTools,
  };
};

/** Validates seqs and commits context-curate omit/replace/restore facts. */
export const runCurateContext = (
  journal: JournaledDatabase,
  commitMemory: (program: unknown) => AgentCommitSummary,
  getActiveTokens: () => number,
  request: ContextCurationRequest
): ContextCurationResult => {
  const seqs = [...new Set(request.seqs)]
    .filter((s: number) => Number.isInteger(s) && s > 0)
    .sort((a: number, b: number) => a - b);
  if (seqs.length === 0) {
    return {
      action: request.action,
      activeTokens: getActiveTokens(),
      error: "context-curate requires at least one positive integer seq.",
      ok: false,
      revision: journal.revision,
      seqs,
    };
  }
  const built = buildCurationForms(request, seqs);
  if (built.error !== undefined) {
    return {
      action: request.action,
      activeTokens: getActiveTokens(),
      error: built.error,
      ok: false,
      revision: journal.revision,
      seqs,
    };
  }
  const committed = commitMemory(["begin", ...built.forms]);
  return {
    action: request.action,
    activeTokens: getActiveTokens(),
    ...(committed.error === undefined ? {} : { error: committed.error }),
    ok: committed.ok,
    revision: committed.revision,
    seqs,
  };
};

/** Requests overflow compaction up to latest_msg_seq or the supplied cutoff. */
export const runOverflowCompaction = (
  journal: JournaledDatabase,
  commitMemory: (program: unknown) => AgentCommitSummary,
  upTo: number | undefined
): {
  readonly ok: boolean;
  readonly revision: number;
  readonly upTo: number;
} => {
  const latestRows = Effect.runSync(
    journal.read(["find", "?s", ["latest_msg_seq", "?s"]])
  ) as readonly number[];
  const targetUpTo = upTo ?? latestRows[0] ?? 0;
  if (targetUpTo <= 0) {
    return { ok: false, revision: journal.revision, upTo: 0 };
  }
  const res = commitMemory([
    "fact",
    ["overflow_compaction_requested", targetUpTo],
  ]);
  return { ok: res.ok, revision: res.revision, upTo: targetUpTo };
};

export const computeBoundedLimit = (
  raw: unknown,
  maxRetrievalRows: number,
  fallback = 20
): number => {
  const parsed =
    typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
  return Math.max(1, Math.min(Math.floor(parsed), maxRetrievalRows));
};

export const runBoundedLogRead = (
  args: Readonly<Record<string, unknown>>,
  maxRetrievalRows: number,
  queryMemory: (program: unknown) => AgentQuerySummary,
  capAndSpillOutput: (toolName: string, value: unknown) => unknown
): unknown => {
  const limit = computeBoundedLimit(args.limit, maxRetrievalRows, 20);
  const fromSeq = Math.max(
    1,
    Math.floor(Number(args.fromSeq ?? args.from_seq ?? 1))
  );
  const toSeq = Math.max(
    fromSeq,
    Math.floor(Number(args.toSeq ?? args.to_seq ?? fromSeq + limit - 1))
  );
  const res = queryMemory([
    "query",
    [
      "and",
      ["message", "?seq", "?role", "?content", "?tokens"],
      ["number/greaterThanOrEqualTo", "?seq", fromSeq],
      ["number/lessThanOrEqualTo", "?seq", toSeq],
    ],
    { limit, order: "seq" },
  ]);
  return capAndSpillOutput(
    "log-read",
    res.ok ? { fromSeq, limit, messages: res.value, toSeq } : res
  );
};

export const runBoundedSessionsRead = (
  args: Readonly<Record<string, unknown>>,
  maxRetrievalRows: number,
  queryMemory: (program: unknown) => AgentQuerySummary,
  capAndSpillOutput: (toolName: string, value: unknown) => unknown
): unknown => {
  const sessionId = String(args.sessionId ?? args.session_id ?? "");
  const limit = computeBoundedLimit(args.limit, maxRetrievalRows, 20);
  const fromSeq = Math.max(
    1,
    Math.floor(Number(args.fromSeq ?? args.from_seq ?? 1))
  );
  const toSeq = Math.max(
    fromSeq,
    Math.floor(Number(args.toSeq ?? args.to_seq ?? fromSeq + limit - 1))
  );
  const res = queryMemory([
    "query",
    [
      "and",
      [
        "session_message",
        quoteData(sessionId),
        "?seq",
        "?role",
        "?content",
        "?tokens",
      ],
      ["number/greaterThanOrEqualTo", "?seq", fromSeq],
      ["number/lessThanOrEqualTo", "?seq", toSeq],
    ],
    { limit, order: "seq" },
  ]);
  return capAndSpillOutput(
    "sessions-read",
    res.ok ? { fromSeq, limit, messages: res.value, sessionId, toSeq } : res
  );
};

export const runShellExecArgs = (
  args: Readonly<Record<string, unknown>>,
  shell: ShellAdapter | undefined,
  capAndSpillOutput: (toolName: string, value: unknown) => unknown
): Effect.Effect<unknown, Error> => {
  const command = String(args.command ?? "");
  const shellAllowed = canRunShellTool(
    shell !== undefined,
    command.trim().length
  );
  if (shell === undefined) {
    return Effect.fail(
      new Error(
        "shell-exec is disabled: configure an explicit opt-in ShellAdapter on createAgentHost."
      )
    );
  }
  if (!shellAllowed) {
    return Effect.fail(new Error("shell-exec requires a non-empty command."));
  }
  const rawTimeout = args.timeout_s ?? args.timeoutS;
  let timeoutS = shell.defaultTimeoutS;
  if (rawTimeout !== undefined && rawTimeout !== null) {
    const parsed = Number(rawTimeout);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > shell.maxTimeoutS) {
      return Effect.fail(
        new Error(
          `shell-exec timeout_s must be between 1 and ${shell.maxTimeoutS} seconds (got ${String(rawTimeout)}).`
        )
      );
    }
    timeoutS = Math.floor(parsed);
  }
  if (shell.preExec !== undefined) {
    const blockedReason = shell.preExec(command);
    if (blockedReason !== undefined) {
      return Effect.fail(
        new Error(`shell-exec blocked by preExec policy: ${blockedReason}`)
      );
    }
  }
  return Effect.map(shell.exec(command, timeoutS), (res) =>
    capAndSpillOutput("shell-exec", res.output)
  );
};

export const runContextCurateArgs = (
  args: Readonly<Record<string, unknown>>,
  revision: number,
  getActiveTokens: () => number,
  curateContext: (req: ContextCurationRequest) => ContextCurationResult
): ContextCurationResult => {
  const rawAction = String(args.action ?? "");
  if (
    rawAction !== "omit" &&
    rawAction !== "replace" &&
    rawAction !== "restore"
  ) {
    return {
      action: "omit" as const,
      activeTokens: getActiveTokens(),
      error: `Unsupported context-curate action "${rawAction}". Expected "omit", "replace", or "restore".`,
      ok: false,
      revision,
      seqs: [] as readonly number[],
    };
  }
  const seqs = Array.isArray(args.seqs)
    ? args.seqs.map((n: unknown) => Number(n))
    : [];
  const summary = typeof args.summary === "string" ? args.summary : undefined;
  const reason = typeof args.reason === "string" ? args.reason : undefined;
  return curateContext({
    action: rawAction,
    seqs,
    ...omitUndefined({ reason, summary }),
  });
};

export const runLogSearchTool = (
  args: Readonly<Record<string, unknown>>,
  maxRetrievalRows: number,
  queryMemory: (program: unknown) => AgentQuerySummary,
  capAndSpillOutput: (toolName: string, value: unknown) => unknown
): unknown => {
  const relation = String(args.relation ?? "message");
  const query = String(args.query ?? "");
  const limit = computeBoundedLimit(args.limit, maxRetrievalRows, 20);
  return capAndSpillOutput(
    "log-search",
    queryMemory(["db/search", quoteData(relation), quoteData(query), { limit }])
  );
};

export const runLogDescribeTool = (
  args: Readonly<Record<string, unknown>>,
  maxRetrievalRows: number,
  queryMemory: (program: unknown) => AgentQuerySummary,
  capAndSpillOutput: (toolName: string, value: unknown) => unknown
): unknown => {
  const limit = computeBoundedLimit(args.limit, maxRetrievalRows, 100);
  const cursor = Math.max(0, Math.floor(Number(args.cursor ?? 0)));
  const opts = { cursor, includeSamples: args.includeSamples === true, limit };
  const program =
    args.all === true
      ? ["db/describe", opts]
      : ["db/describe", quoteData(String(args.relation ?? "message")), opts];
  return capAndSpillOutput("log-describe", queryMemory(program));
};

export const runSessionsListTool = (
  args: Readonly<Record<string, unknown>>,
  maxRetrievalRows: number,
  queryMemory: (program: unknown) => AgentQuerySummary,
  capAndSpillOutput: (toolName: string, value: unknown) => unknown
): unknown => {
  const limit = computeBoundedLimit(args.limit, maxRetrievalRows, 20);
  return capAndSpillOutput(
    "sessions-list",
    queryMemory([
      "query",
      ["session", "?id", "?started_at", "?ended_at", "?turn_count", "?summary"],
      { limit, order: "-started_at" },
    ])
  );
};

export const runSessionsSearchTool = (
  args: Readonly<Record<string, unknown>>,
  maxRetrievalRows: number,
  queryMemory: (program: unknown) => AgentQuerySummary,
  capAndSpillOutput: (toolName: string, value: unknown) => unknown
): unknown => {
  const query = String(args.query ?? "");
  const limit = computeBoundedLimit(args.limit, maxRetrievalRows, 20);
  return capAndSpillOutput(
    "sessions-search",
    queryMemory([
      "db/search",
      quoteData("session_message"),
      quoteData(query),
      { limit },
    ])
  );
};

/** Builds journal fact forms for skipped or held-without-editedArgs approval decisions. */
export const buildHeldApprovalFormsHelper = (
  callId: string,
  tool: string,
  action: "edit" | "skip",
  note: string,
  nextMessageSeq: () => number
): readonly unknown[] => {
  const seq = nextMessageSeq();
  const content = JSON.stringify({ action, callId, held: true, note, tool });
  const statusLabel = action === "skip" ? "skipped" : "edited";
  return [
    ["fact", ["approval_decision", callId, action, quoteData(note)]],
    ["fact", ["held_action", callId, quoteData(note || statusLabel)]],
    [
      "fact",
      [
        "message",
        seq,
        "tool",
        quoteData(content),
        estimateTokenCountFromLength(content.length),
      ],
    ],
    [
      "fact",
      [
        "tool_result",
        callId,
        seq,
        quoteData(tool),
        statusLabel,
        quoteData(content),
      ],
    ],
    ["fact", ["act_done", callId, quoteData({ action, held: true, note })]],
  ];
};

export const buildApprovalCommitForms = (
  pending: AgentPendingApproval,
  action: AgentApprovalAction,
  editedArgs: Readonly<Record<string, unknown>> | undefined,
  note: string,
  nextMessageSeq: () => number
): readonly unknown[] => {
  if (action === "approve") {
    return [
      ["fact", ["approval_decision", pending.id, "approve", quoteData(note)]],
    ];
  }
  if (action === "edit" && editedArgs !== undefined) {
    return [
      [
        "fact",
        [
          "tool_request",
          pending.id,
          pending.turnSeq,
          quoteData(pending.tool),
          quoteData(editedArgs),
        ],
      ],
      ["fact", ["approval_decision", pending.id, "approve", quoteData(note)]],
      ["fact", ["held_action", pending.id, quoteData(note || "edited_args")]],
    ];
  }
  return buildHeldApprovalFormsHelper(
    pending.id,
    pending.tool,
    action,
    note,
    nextMessageSeq
  );
};

/** Evaluates pre-call BudgetPool and ContextWindowWarning tail warnings. */
export const collectAgentTailWarnings = (
  params: CollectTailWarningsParams
): string[] => {
  const warnings = [] as string[];
  if (params.budgetPool !== undefined) {
    const check = params.budgetPool.checkBeforeCall({
      pricingKnown: params.pricingPerMillionTokens !== undefined,
    });
    if (check.warning !== undefined) {
      warnings.push(check.warning);
    }
  }
  if (
    params.contextWindow !== undefined &&
    params.contextWindowWarnFraction !== undefined
  ) {
    const warnPct = Math.round(params.contextWindowWarnFraction * 100);
    if (
      shouldEmitContextWindowWarning(
        params.resourceMeter.activeTokens,
        params.contextWindow,
        warnPct
      )
    ) {
      warnings.push(
        params.contextWindowWarningText ??
          `[context-warning] Active context reached ${warnPct}% of context window (${params.resourceMeter.activeTokens}/${params.contextWindow} tokens).`
      );
    }
  }
  return warnings;
};

/** Applies rejectFinishOnUnobservedOutput and Lion returnSchema/validateReturn bounded retry checks. */
export const applyAgentReturnGuards = (
  params: ApplyReturnGuardsParams
): ApplyReturnGuardsOutcome => {
  const res = params.res;
  const toolCount = res.toolCalls?.length ?? 0;
  if (
    toolCount > 0 &&
    params.rejectFinishOnUnobservedOutput &&
    typeof res.text === "string" &&
    res.text.trim().length > 0
  ) {
    const withoutText = Object.fromEntries(
      Object.entries(res).filter(
        (pair: readonly [string, unknown]) => pair[0] !== "text"
      )
    );
    return {
      attempts: params.attempts,
      result: withoutText as AgentModelResponse,
    };
  }
  const shouldValidate =
    toolCount === 0 &&
    !isBlankReasoningReply(res) &&
    (params.returnSchema !== undefined || params.validateReturn !== undefined);
  if (!shouldValidate) {
    return { attempts: params.attempts, result: res };
  }
  const checked = validateFinalReply({
    ...omitUndefined({
      returnSchema: params.returnSchema,
      validateReturn: params.validateReturn,
    }),
    database: params.database,
    limits: params.limits,
    rawText: res.text ?? "",
  });
  if (checked.ok) {
    return { attempts: params.attempts, result: res };
  }
  const nextAttempts = params.attempts + 1;
  const errDetail = checked.error ?? "Invalid return value.";
  if (nextAttempts > params.maxReturnValidationRetries) {
    return {
      attempts: nextAttempts,
      fatalError: new ReturnValidationError({
        attempts: nextAttempts,
        lastError: errDetail,
        rawReply: res.text ?? "",
      }),
    };
  }
  return {
    attempts: nextAttempts,
    result: {
      ...res,
      __returnValidationRetryFeedback: `[return-schema-error] Final reply failed validation (attempt ${nextAttempts}/${params.maxReturnValidationRetries}): ${errDetail} Please return a valid reply matching the required schema.`,
    },
  };
};

/** Collects journal transcripts and JAZ metadata and constructs a redacted local-only DiagnosticBundle. */
export const assembleAgentDiagnosticBundle = (
  params: AssembleDiagnosticBundleParams
): DiagnosticBundle => {
  const journal = params.journal;
  const exportOptions = params.exportOptions;
  const status = params.getStatus();
  const messages = Effect.runSync(
    journal.read([
      "query",
      ["message", "?seq", "?role", "?content", "?tokens"],
      { order: "seq" },
    ])
  ) as readonly AgentContextMessage[];
  const toolRequests = Effect.runSync(
    journal.read([
      "query",
      ["tool_request", "?id", "?turn_seq", "?tool", "?args"],
      { order: ["turn_seq", "id"] },
    ])
  );
  const toolResults = Effect.runSync(
    journal.read([
      "query",
      ["tool_result", "?call_id", "?seq", "?tool", "?status", "?content"],
      { order: "seq" },
    ])
  );
  const subagentRuns = Effect.runSync(
    journal.read([
      "query",
      [
        "subagent_run",
        "?run_id",
        "?parent_seq",
        "?depth",
        "?model",
        "?status",
        "?summary",
        "?_traj",
      ],
      { order: ["parent_seq", "run_id"] },
    ])
  );
  const toolSchemaRows = Effect.runSync(
    journal.read(["find", "?n", ["tool_schema", "?n", "?_", "?_"]])
  ) as readonly unknown[];
  return buildDiagnosticBundle({
    ...omitUndefined({
      env: exportOptions.env,
      homeDir: exportOptions.homeDir,
      outputPath: exportOptions.outputPath,
    }),
    extraSecrets: [params.steeringNonce, ...(exportOptions.extraSecrets ?? [])],
    metadata: {
      activeTokens: status.activeTokens,
      ...(params.budgetPool === undefined
        ? {}
        : { budgetSnapshot: params.budgetPool.getSnapshot() }),
      compactionCutoff: status.compactionCutoff,
      heldActions: status.heldActions,
      paused: status.paused,
      pauseReasons: status.pauseReasons,
      pendingApprovals: status.pendingApprovals.map((p) => ({
        id: p.id,
        tool: p.tool,
        turnSeq: p.turnSeq,
      })),
      persistedHelperCount: params.listHelpers().length,
      phase: status.phase,
      revision: status.revision,
      subagentRuns,
      systemPromptEpoch: readLatestSystemPromptEpoch(journal),
      toolSchemaCount: toolSchemaRows.length,
      unsafeTools: status.unsafeTools,
      usage: params.getUsageSummary(),
    },
    transcript: { messages, toolRequests, toolResults },
  });
};

/** Builds initial bootstrap config, system_prompt, tool_schema, tool_direction_schema, and optional polynomial tool-interface tree facts for a fresh AgentHost journal. */
export const buildInitialAgentConfigFacts = (
  opts: AgentHostOptions
): unknown[] => {
  const facts = [] as unknown[];
  if (opts.compactThreshold !== undefined) {
    facts.push(["config", "compact_threshold", opts.compactThreshold]);
  }
  if (opts.autoCompactMode !== undefined) {
    facts.push(["config", "auto_compact_mode", opts.autoCompactMode]);
  }
  if (opts.approvalMode !== undefined && opts.approvalMode !== "none") {
    facts.push(["approval_mode", opts.approvalMode]);
  }
  if (opts.maxToolSteps !== undefined) {
    facts.push(["config", "max_tool_steps", Math.floor(opts.maxToolSteps)]);
  }
  const initialPrompt = opts.systemPrompt ?? DEFAULT_REIFIED_SYSTEM_PROMPT;
  facts.push(["system_prompt", 0, quoteData(initialPrompt)]);
  const catalog = opts.toolCatalog ?? DEFAULT_TOOL_CATALOG;
  for (const entry of catalog) {
    facts.push([
      "tool_schema",
      quoteData(entry.name),
      quoteData(entry.description),
      quoteData(entry.parametersJson),
    ]);
    if (entry.directionSchema !== undefined) {
      facts.push([
        "tool_direction_schema",
        quoteData(entry.name),
        quoteData(JSON.stringify(entry.directionSchema)),
      ]);
    }
  }
  if (opts.polynomialInterfaceTree !== undefined) {
    const check = validatePolynomialInterfaceTree(opts.polynomialInterfaceTree);
    if (!check.ok) {
      throw new Error(
        `${"Invalid polynomialInterfaceTree: "}${check.errors.join("; ")}`
      );
    }
    const initialPolyState = createInitialPolynomialEpochState(
      opts.polynomialInterfaceTree,
      0
    );
    for (const polyFact of buildPolynomialInterfaceFacts(
      opts.polynomialInterfaceTree,
      initialPolyState
    )) {
      facts.push(polyFact);
    }
  }
  return facts;
};
