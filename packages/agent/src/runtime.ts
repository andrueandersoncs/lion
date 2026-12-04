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
import { spawn } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import {
  applyJsonPatches,
  type JsonPatchOp,
  suggestFixes,
} from "@lionlang/core/analysis/autofix";
import { lint } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import {
  type LogicDatabase,
  listenDatabase,
  relationBindings,
} from "@lionlang/core/logic/database";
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
import { safeStdlib, stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Effect } from "effect";
import contractRefinementProgram from "./contract-refinement.json" with {
  type: "json",
};
import { buildDiagnosticBundle, type DiagnosticBundle } from "./diagnostics.ts";
import harnessProgram from "./harness.json" with { type: "json" };
import {
  filterShellEnv,
  listMemoryEntries,
  type ShellEnvironmentPolicy,
  truncateMiddleWithSpill,
} from "./runtime-helpers.ts";
import { estimateTokenCountFromLength } from "./runtime-kernel.ts";

// biome-ignore lint/performance/noBarrelFile: preserve backward-compatible runtime.ts re-exports for spec-extracted diagnostics
export {
  buildDiagnosticBundle,
  collectRedactionSecrets,
  DIAGNOSTIC_PRIVACY_WARNING,
  DIAGNOSTIC_REDACTED,
  type DiagnosticBundle,
  type DiagnosticBundleInput,
  redactDiagnosticText,
} from "./diagnostics.ts";
export {
  filterShellEnv,
  type MiddleTruncateOptions,
  type ShellEnvironmentPolicy,
  truncateMiddleWithSpill,
} from "./runtime-helpers.ts";

const SIGNED_STEER_RE = /^\[user-steer:([0-9a-f]+)\] ([\s\S]*)$/;

export const AGENT_HARNESS_PROGRAM: readonly unknown[] = harnessProgram;
export const AGENT_CONTRACT_REFINEMENT_PROGRAM: readonly unknown[] =
  contractRefinementProgram;

const parseJsonIfString = (input: unknown): unknown =>
  typeof input === "string" ? (JSON.parse(input) as unknown) : input;

/** Rough deterministic token estimator (4 chars ≈ 1 token, minimum 1). */
export const estimateTokens = (text: string): number =>
  estimateTokenCountFromLength(text.length);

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

export interface CodeletAdapter {
  readonly runReflex: (
    request: CodeletReflexRequest
  ) => Effect.Effect<CodeletReflexResponse, Error>;
}

export type AgentAutoCompactMode = "overflow_only" | "threshold";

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

export interface ShellExecResult {
  readonly durationMs: number;
  readonly exitCode: number;
  readonly killed: boolean;
  readonly output: string;
}

export interface ShellAdapter {
  readonly defaultTimeoutS: number;
  readonly exec: (
    command: string,
    timeoutS: number
  ) => Effect.Effect<ShellExecResult, Error>;
  readonly maxTimeoutS: number;
  readonly preExec?: (command: string) => string | undefined;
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

export interface ModelAdapter {
  readonly generate: (
    request: AgentModelRequest
  ) => Effect.Effect<AgentModelResponse, Error>;
  readonly summarize: (
    messages: readonly AgentContextMessage[]
  ) => Effect.Effect<string, Error>;
}

const resolveConfinedPath = (
  rootDir: string | undefined,
  targetPath: string
): string => {
  if (rootDir === undefined) {
    return targetPath;
  }
  const absRoot = resolve(rootDir);
  const absTarget = resolve(absRoot, targetPath);
  const rel = relative(absRoot, absTarget);
  if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) {
    throw new Error(
      `Workspace path "${targetPath}" escapes isolated root "${absRoot}".`
    );
  }
  return absTarget;
};

/** Real Node.js filesystem workspace adapter, optionally confined to an isolated worktree rootDir. */
export const createNodeWorkspace = (rootDir?: string): WorkspaceAdapter => ({
  editFile: (path, oldString, newString) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => {
        const resolved = resolveConfinedPath(rootDir, path);
        const contents = fs.readFileSync(resolved, "utf8");
        const parts = contents.split(oldString);
        if (parts.length - 1 !== 1) {
          throw new Error(
            `Expected exactly one match for old-string in ${path}, found ${parts.length - 1}.`
          );
        }
        const updated = `${parts[0] ?? ""}${newString}${parts[1] ?? ""}`;
        fs.writeFileSync(resolved, updated);
        return updated;
      },
    }),
  readDirectory: (path) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => fs.readdirSync(resolveConfinedPath(rootDir, path)),
    }),
  readFile: (path) =>
    Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => fs.readFileSync(resolveConfinedPath(rootDir, path), "utf8"),
    }),
});

export interface NodeShellAdapterOptions {
  readonly cwd?: string;
  readonly defaultTimeoutS?: number;
  readonly envPolicy?: ShellEnvironmentPolicy;
  readonly maxCaptureBytes?: number;
  readonly maxTimeoutS?: number;
  readonly preExec?: (command: string) => string | undefined;
  readonly shell?: string;
}

/**
 * Strictly opt-in Node.js POSIX shell adapter for `@lionlang/agent`:
 * - Scrubs sensitive `*KEY*`/`*SECRET*`/`*TOKEN*` environment variables by default
 * - Enforces an optional `preExec` policy hook before spawning
 * - Bounds every command's `timeout_s` to `[1, maxTimeoutS]` and kills the entire
 *   process group on timeout so no orphan background processes survive
 */
export const createNodeShellAdapter = (
  options: NodeShellAdapterOptions = {}
): ShellAdapter => {
  const maxTimeoutS = Math.max(1, Math.floor(options.maxTimeoutS ?? 300));
  const defaultTimeoutS = Math.min(
    maxTimeoutS,
    Math.max(1, Math.floor(options.defaultTimeoutS ?? 120))
  );
  const maxCaptureBytes = Math.max(
    4096,
    Math.floor(options.maxCaptureBytes ?? 1_048_576)
  );
  const shellBin = options.shell ?? "/bin/bash";
  const cwd = options.cwd ?? process.cwd();

  return {
    defaultTimeoutS,
    exec: (command, timeoutS) =>
      Effect.tryPromise({
        catch: (err) => (err instanceof Error ? err : new Error(String(err))),
        try: () =>
          runSpawnedShellCommand({
            clampedTimeoutS: Math.min(
              maxTimeoutS,
              Math.max(1, Math.floor(timeoutS))
            ),
            command,
            cwd,
            env: filterShellEnv(process.env, options.envPolicy),
            maxCaptureBytes,
            shellBin,
          }),
      }),
    maxTimeoutS,
    ...(options.preExec === undefined ? {} : { preExec: options.preExec }),
  };
};

const killShellProcessGroup = (child: ReturnType<typeof spawn>): void => {
  try {
    if (child.pid !== undefined) {
      process.kill(-child.pid, "SIGKILL");
      return;
    }
  } catch {
    // Fall back to direct child kill.
  }
  try {
    child.kill("SIGKILL");
  } catch {
    // Process already exited.
  }
};

const formatShellCloseResult = (params: {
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

const runSpawnedShellCommand = (params: {
  readonly clampedTimeoutS: number;
  readonly command: string;
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly maxCaptureBytes: number;
  readonly shellBin: string;
}): Promise<ShellExecResult> =>
  new Promise<ShellExecResult>((resolvePromise, rejectPromise) => {
    const startedAt = Date.now();
    const child = spawn(params.shellBin, ["-lc", params.command], {
      cwd: params.cwd,
      detached: true,
      env: params.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let overflowed = false;
    const collect = (chunk: Buffer) => {
      const remaining = params.maxCaptureBytes - totalBytes;
      if (remaining <= 0) {
        overflowed = true;
        return;
      }
      const slice =
        chunk.length <= remaining ? chunk : chunk.subarray(0, remaining);
      chunks.push(slice);
      totalBytes += slice.length;
      if (chunk.length > remaining) {
        overflowed = true;
      }
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);

    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      killShellProcessGroup(child);
    }, params.clampedTimeoutS * 1000);

    child.on("error", (err) => {
      clearTimeout(timer);
      rejectPromise(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise(
        formatShellCloseResult({
          chunks,
          clampedTimeoutS: params.clampedTimeoutS,
          code,
          durationMs: Math.max(0, Date.now() - startedAt),
          killed,
          maxCaptureBytes: params.maxCaptureBytes,
          overflowed,
        })
      );
    });
  });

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

export type AgentApprovalMode = "all" | "mutating" | "none";

export type AgentApprovalAction = "approve" | "edit" | "skip";

export interface AgentPendingApproval {
  readonly args: Readonly<Record<string, unknown>>;
  readonly id: string;
  readonly tool: string;
  readonly turnSeq: number;
}

export interface AgentHeldAction {
  readonly callId: string;
  readonly reason: string;
}

export interface ExportDiagnosticBundleOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly extraSecrets?: readonly string[];
  readonly homeDir?: string;
  readonly outputPath?: string;
}

export interface AgentStatus {
  readonly activeTokens: number;
  readonly compactionCutoff: number;
  readonly heldActions: readonly AgentHeldAction[];
  readonly paused: boolean;
  readonly pauseReasons: readonly string[];
  readonly pendingActs: readonly ProposedAct[];
  readonly pendingApprovals: readonly AgentPendingApproval[];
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
  readonly approvalMode?: AgentApprovalMode;
  readonly autoCompactMode?: AgentAutoCompactMode;
  readonly codelet?: CodeletAdapter;
  readonly compactThreshold?: number;
  readonly contextLimit?: number;
  readonly contextWindow?: number;
  readonly l0MaxChars?: number;
  readonly l0MaxEntries?: number;
  readonly maxRetrievalRows?: number;
  readonly maxSpillBytes?: number;
  readonly maxSpillEntries?: number;
  readonly maxToolOutputChars?: number;
  readonly model?: ModelAdapter;
  readonly nowMs?: () => number;
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly queryLimits?: ExecutionLimits;
  readonly shell?: ShellAdapter;
  readonly store?: JournalStore;
  readonly workspace?: WorkspaceAdapter;
}

export interface ForkSubagentOptions {
  readonly shell?: ShellAdapter;
  readonly workspace?: WorkspaceAdapter;
  readonly workspaceRoot?: string;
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
  readonly consolidateMemory: (request: {
    readonly heldOutCheckpoints: readonly ConsolidationCheckpoint[];
    readonly promote?: boolean;
    readonly trainCheckpoints: readonly ConsolidationCheckpoint[];
    readonly variants: readonly ConsolidationVariant[];
  }) => Promise<ConsolidationResult>;
  readonly curateContext: (
    request: ContextCurationRequest
  ) => ContextCurationResult;
  readonly decideApproval: (
    callId: string,
    action: AgentApprovalAction,
    options?: {
      readonly editedArgs?: Readonly<Record<string, unknown>>;
      readonly maxSteps?: number;
      readonly note?: string;
      readonly reconcile?: boolean;
    }
  ) => Promise<{
    readonly error?: string;
    readonly ok: boolean;
    readonly phase: string;
    readonly revision: number;
    readonly steps: number;
  }>;
  readonly exportDiagnosticBundle: (
    options?: ExportDiagnosticBundleOptions
  ) => DiagnosticBundle;
  readonly forkSubagent: (
    name?: string,
    forkOptions?: ForkSubagentOptions
  ) => Promise<{
    readonly branch: Branch;
    readonly host: AgentHost;
  }>;
  readonly getContext: (limit?: number) => {
    readonly compactionSummary?: string;
    readonly messages: readonly AgentContextMessage[];
  };
  readonly getL0Context: () => {
    readonly entries: readonly AgentL0Entry[];
    readonly evictedCount: number;
  };
  readonly getResourceMeter: () => AgentResourceMeter;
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
  readonly pause: (reason?: string) => {
    readonly ok: boolean;
    readonly phase: string;
    readonly revision: number;
  };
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
  readonly requestOverflowCompaction: (upTo?: number) => {
    readonly ok: boolean;
    readonly revision: number;
    readonly upTo: number;
  };
  readonly resume: (options?: {
    readonly maxSteps?: number;
    readonly reconcile?: boolean;
  }) => Promise<{
    readonly ok: boolean;
    readonly phase: string;
    readonly revision: number;
    readonly steps: number;
  }>;
  readonly setApprovalMode: (mode: AgentApprovalMode) => {
    readonly mode: AgentApprovalMode;
    readonly ok: boolean;
    readonly revision: number;
  };
  readonly signUserSteer: (text: string) => string;
  readonly steer: (
    text: string,
    options?: { readonly idempotencyKey?: string; readonly maxSteps?: number }
  ) => Promise<AgentTurnResult>;
  readonly submitUserMessage: (
    text: string,
    options?: { readonly idempotencyKey?: string; readonly maxSteps?: number }
  ) => Promise<AgentTurnResult>;
  readonly verifyContract: () => AgentContractVerification;
  readonly verifySignedSteer: (framedText: string) => {
    readonly ok: boolean;
    readonly text?: string;
  };
  readonly waitForAgentEvent: (
    predicate: (status: AgentStatus) => boolean,
    timeoutMs?: number
  ) => Promise<AgentStatus>;
  readonly watchStatus: (onUpdate: (status: AgentStatus) => void) => {
    readonly status: AgentStatus;
    readonly stop: () => void;
  };
}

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

const DEFAULT_QUERY_LIMITS: ExecutionLimits = {
  maxDurationMs: 2000,
  maxSteps: 50_000,
};

const evaluateCheckpoint = (
  database: LogicDatabase,
  checkpoint: ConsolidationCheckpoint,
  limits: ExecutionLimits
): boolean => {
  try {
    const value = Effect.runSync(
      run(parseJsonIfString(checkpoint.goal), safeStdlib, {
        database,
        limits,
        permissions: { readOnly: true },
      })
    );
    if (checkpoint.expected !== undefined) {
      return JSON.stringify(value) === JSON.stringify(checkpoint.expected);
    }
    if (typeof value === "boolean") {
      return value;
    }
    return Array.isArray(value) ? value.length > 0 : value !== null;
  } catch {
    return false;
  }
};

const scoreCheckpoints = (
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

const buildAgentHost = (
  journal: JournaledDatabase,
  options: {
    readonly codelet?: CodeletAdapter;
    readonly contextLimit: number;
    readonly contextWindow?: number;
    readonly l0MaxChars: number;
    readonly l0MaxEntries: number;
    readonly maxRetrievalRows: number;
    readonly maxSpillBytes: number;
    readonly maxSpillEntries: number;
    readonly maxToolOutputChars: number;
    readonly model: ModelAdapter;
    readonly nowMs: () => number;
    readonly pricingPerMillionTokens?: AgentModelPricing;
    readonly queryLimits: ExecutionLimits;
    readonly shell?: ShellAdapter;
    readonly workspace: WorkspaceAdapter;
  }
): AgentHost => {
  const startedAtMs = options.nowMs();
  const steeringNonce = randomBytes(8).toString("hex");
  const steeringPrefix = `[user-steer:${steeringNonce}] `;
  let spillCounter = 0;
  const spillOrder: { readonly bytes: number; readonly id: string }[] = [];
  let totalSpillBytes = 0;

  const recordToolSpill = (
    toolName: string,
    spillId: string,
    fullText: string
  ): void => {
    const clipped =
      fullText.length > options.maxSpillBytes
        ? fullText.slice(0, options.maxSpillBytes)
        : fullText;
    const forms: unknown[] = [];
    while (
      spillOrder.length >= options.maxSpillEntries ||
      (spillOrder.length > 0 &&
        totalSpillBytes + clipped.length > options.maxSpillBytes)
    ) {
      const oldest = spillOrder.shift();
      if (oldest === undefined) {
        break;
      }
      totalSpillBytes = Math.max(0, totalSpillBytes - oldest.bytes);
      forms.push([
        "retract",
        ["tool_output_spill", oldest.id, "?t", "?n", "?c"],
        { where: ["tool_output_spill", oldest.id, "?t", "?n", "?c"] },
      ]);
    }
    forms.push([
      "fact",
      [
        "tool_output_spill",
        spillId,
        quoteData(toolName),
        fullText.length,
        quoteData(clipped),
      ],
    ]);
    try {
      Effect.runSync(journal.commit(["begin", ...forms]));
      spillOrder.push({ bytes: clipped.length, id: spillId });
      totalSpillBytes += clipped.length;
    } catch {
      // Spill persistence is best-effort and must never fail the primary tool act.
    }
  };

  const capAndSpillOutput = (toolName: string, value: unknown): unknown => {
    spillCounter += 1;
    const spillId = `spill:${toolName}:${journal.revision}:${spillCounter}`;
    return truncateMiddleWithSpill(value, {
      maxChars: options.maxToolOutputChars,
      onSpill: (id, fullText) => {
        recordToolSpill(toolName, id, fullText);
      },
      spillId,
    });
  };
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
        run(program, safeStdlib, {
          database: journal.database,
          limits: options.queryLimits,
          permissions: { readOnly: true },
        })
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

  const getL0Context = (): {
    readonly entries: readonly AgentL0Entry[];
    readonly evictedCount: number;
  } => {
    const rawRows = Effect.runSync(
      journal.read([
        "query",
        [
          "active_l0_entry",
          "?id",
          "?topic",
          "?content",
          "?source_seqs",
          "?usage_count",
          "?last_used_seq",
          "?expires_after_seq",
        ],
      ])
    ) as readonly {
      readonly content: string;
      readonly expires_after_seq: number | null;
      readonly id: string;
      readonly last_used_seq: number;
      readonly source_seqs: readonly number[];
      readonly topic: string;
      readonly usage_count: number;
    }[];

    const ranked: AgentL0Entry[] = rawRows
      .map((row) => ({
        content: String(row.content),
        expiresAfterSeq:
          typeof row.expires_after_seq === "number"
            ? row.expires_after_seq
            : null,
        id: String(row.id),
        lastUsedSeq: Number(row.last_used_seq ?? 0),
        sourceSeqs: Array.isArray(row.source_seqs)
          ? row.source_seqs.filter((n): n is number => typeof n === "number")
          : [],
        topic: String(row.topic),
        usageCount: Number(row.usage_count ?? 0),
      }))
      .sort((a, b) => {
        if (b.usageCount !== a.usageCount) {
          return b.usageCount - a.usageCount;
        }
        if (b.lastUsedSeq !== a.lastUsedSeq) {
          return b.lastUsedSeq - a.lastUsedSeq;
        }
        return a.id.localeCompare(b.id);
      });

    const selected: AgentL0Entry[] = [];
    let usedChars = 0;
    for (const entry of ranked) {
      if (selected.length >= options.l0MaxEntries) {
        break;
      }
      const entryChars = entry.topic.length + entry.content.length;
      if (usedChars + entryChars > options.l0MaxChars) {
        continue;
      }
      selected.push(entry);
      usedChars += entryChars;
    }

    // Stable ascending ID order keeps LLM prompt-cache prefixes intact across turns.
    selected.sort((a, b) => a.id.localeCompare(b.id));
    return {
      entries: selected,
      evictedCount: ranked.length - selected.length,
    };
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
      phase: phases[0] ?? "idle",
      revision: journal.revision,
      unsafeTools,
    };
  };

  const getResourceMeter = (): AgentResourceMeter => {
    const usage = getUsageSummary();
    const tokens = Effect.runSync(
      journal.read(["find", "?t", ["active_tokens", "?t"]])
    ) as readonly number[];
    const activeTokens = tokens[0] ?? 0;
    const elapsedSeconds = Math.max(
      0,
      Math.round(((options.nowMs() - startedAtMs) / 1000) * 10) / 10
    );
    const cacheHitPercent =
      usage.promptTokens > 0
        ? Math.round((usage.cachedTokens / usage.promptTokens) * 1000) / 10
        : 0;
    let costUsd: number | undefined;
    if (options.pricingPerMillionTokens !== undefined) {
      const uncachedPrompt = Math.max(
        0,
        usage.promptTokens - usage.cachedTokens
      );
      const rawUsd =
        (uncachedPrompt * options.pricingPerMillionTokens.input +
          usage.cachedTokens * options.pricingPerMillionTokens.cachedInput +
          usage.completionTokens * options.pricingPerMillionTokens.output) /
        1_000_000;
      costUsd = Math.round(rawUsd * 10_000) / 10_000;
    }
    return {
      activeTokens,
      cacheHitPercent,
      ...(options.contextWindow === undefined
        ? {}
        : { contextWindow: options.contextWindow }),
      ...(costUsd === undefined ? {} : { costUsd }),
      elapsedSeconds,
      totalCachedTokens: usage.cachedTokens,
      totalCompletionTokens: usage.completionTokens,
      totalPromptTokens: usage.promptTokens,
      totalReasoningTokens: usage.reasoningTokens,
      turn: usage.calls + 1,
    };
  };

  const buildCurationForms = (
    request: ContextCurationRequest,
    seqs: readonly number[]
  ): { readonly error?: string; readonly forms: readonly unknown[] } => {
    if (request.action === "omit") {
      const reason = request.reason ?? "curated";
      return {
        forms: seqs.map((seq) => [
          "fact",
          ["context_omit", seq, quoteData(reason)],
        ]),
      };
    }
    if (request.action === "replace") {
      const summary = request.summary ?? "";
      if (summary.trim().length === 0) {
        return {
          error: "context-curate replace requires a non-empty summary.",
          forms: [],
        };
      }
      const summaryTokens = estimateTokens(summary);
      return {
        forms: seqs.flatMap((seq) => [
          [
            "retract",
            ["context_omit", seq, "?r"],
            { where: ["context_omit", seq, "?r"] },
          ],
          ["fact", ["context_replace", seq, quoteData(summary), summaryTokens]],
        ]),
      };
    }
    return {
      forms: seqs.flatMap((seq) => [
        [
          "retract",
          ["context_omit", seq, "?r"],
          { where: ["context_omit", seq, "?r"] },
        ],
        [
          "retract",
          ["context_replace", seq, "?s", "?t"],
          { where: ["context_replace", seq, "?s", "?t"] },
        ],
      ]),
    };
  };

  const curateContext = (
    request: ContextCurationRequest
  ): ContextCurationResult => {
    const seqs = [...new Set(request.seqs)]
      .filter((s) => Number.isInteger(s) && s > 0)
      .sort((a, b) => a - b);
    if (seqs.length === 0) {
      return {
        action: request.action,
        activeTokens: getStatus().activeTokens,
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
        activeTokens: getStatus().activeTokens,
        error: built.error,
        ok: false,
        revision: journal.revision,
        seqs,
      };
    }
    const committed = commitMemory(["begin", ...built.forms]);
    return {
      action: request.action,
      activeTokens: getStatus().activeTokens,
      ...(committed.error === undefined ? {} : { error: committed.error }),
      ok: committed.ok,
      revision: committed.revision,
      seqs,
    };
  };

  const requestOverflowCompaction = (upTo?: number) => {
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

  const boundedLimit = (raw: unknown, fallback = 20): number => {
    const parsed =
      typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
    return Math.max(1, Math.min(Math.floor(parsed), options.maxRetrievalRows));
  };

  const runLogRead = (args: Readonly<Record<string, unknown>>) => {
    const limit = boundedLimit(args.limit);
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

  const runSessionsRead = (args: Readonly<Record<string, unknown>>) => {
    const sessionId = String(args.sessionId ?? args.session_id ?? "");
    const limit = boundedLimit(args.limit);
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

  const runShellExec = (
    args: Readonly<Record<string, unknown>>
  ): Effect.Effect<unknown, Error> => {
    const shell = options.shell;
    if (shell === undefined) {
      return Effect.fail(
        new Error(
          "shell-exec is disabled: configure an explicit opt-in ShellAdapter on createAgentHost."
        )
      );
    }
    const command = String(args.command ?? "");
    if (command.trim().length === 0) {
      return Effect.fail(new Error("shell-exec requires a non-empty command."));
    }
    const rawTimeout = args.timeout_s ?? args.timeoutS;
    let timeoutS = shell.defaultTimeoutS;
    if (rawTimeout !== undefined && rawTimeout !== null) {
      const parsed = Number(rawTimeout);
      if (
        !Number.isFinite(parsed) ||
        parsed < 1 ||
        parsed > shell.maxTimeoutS
      ) {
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

  const runContextCurate = (args: Readonly<Record<string, unknown>>) => {
    const rawAction = String(args.action ?? "");
    if (
      rawAction !== "omit" &&
      rawAction !== "replace" &&
      rawAction !== "restore"
    ) {
      return {
        action: "omit" as const,
        activeTokens: getStatus().activeTokens,
        error: `Unsupported context-curate action "${rawAction}". Expected "omit", "replace", or "restore".`,
        ok: false,
        revision: journal.revision,
        seqs: [] as readonly number[],
      };
    }
    const seqs = Array.isArray(args.seqs)
      ? args.seqs.map((n) => Number(n))
      : [];
    const summary = typeof args.summary === "string" ? args.summary : undefined;
    const reason = typeof args.reason === "string" ? args.reason : undefined;
    return curateContext({
      action: rawAction,
      ...(reason === undefined ? {} : { reason }),
      seqs,
      ...(summary === undefined ? {} : { summary }),
    });
  };

  const runTool = (
    tool: string,
    args: Readonly<Record<string, unknown>>
  ): Effect.Effect<unknown, Error> => {
    switch (tool) {
      case "read-file":
        return Effect.map(
          options.workspace.readFile(String(args.path ?? "")),
          (content) => capAndSpillOutput("read-file", content)
        );
      case "read-directory":
        return Effect.map(
          options.workspace.readDirectory(String(args.path ?? ".")),
          (entries) => capAndSpillOutput("read-directory", entries)
        );
      case "edit-file":
        return Effect.map(
          options.workspace.editFile(
            String(args.path ?? ""),
            String(args["old-string"] ?? args.oldString ?? ""),
            String(args["new-string"] ?? args.newString ?? "")
          ),
          (updated) => capAndSpillOutput("edit-file", updated)
        );
      case "lion-check":
        return Effect.succeed(
          capAndSpillOutput(
            "lion-check",
            checkLion(args.programJson, args.applyFixes === true)
          )
        );
      case "lion-eval":
        return Effect.succeed(
          capAndSpillOutput(
            "lion-eval",
            queryMemory(args.programJson ?? args.program)
          )
        );
      case "context-curate":
        return Effect.succeed(runContextCurate(args));
      case "shell-exec":
        return runShellExec(args);
      case "memory-commit":
        return Effect.succeed(
          capAndSpillOutput("memory-commit", commitMemory(args.programJson))
        );
      case "memory-preview":
        return Effect.succeed(
          capAndSpillOutput(
            "memory-preview",
            previewAssuming(args.changesJson, args.goalJson)
          )
        );
      case "memory-query":
        return Effect.succeed(
          capAndSpillOutput(
            "memory-query",
            queryMemory(args.programJson ?? args.program)
          )
        );
      case "log-search": {
        const relation = String(args.relation ?? "message");
        const query = String(args.query ?? "");
        const limit = boundedLimit(args.limit);
        return Effect.succeed(
          capAndSpillOutput(
            "log-search",
            queryMemory([
              "db/search",
              quoteData(relation),
              quoteData(query),
              { limit },
            ])
          )
        );
      }
      case "log-read":
        return Effect.succeed(runLogRead(args));
      case "log-describe": {
        const limit = boundedLimit(args.limit, 100);
        const cursor = Math.max(0, Math.floor(Number(args.cursor ?? 0)));
        const opts = {
          cursor,
          includeSamples: args.includeSamples === true,
          limit,
        };
        const program =
          args.all === true
            ? ["db/describe", opts]
            : [
                "db/describe",
                quoteData(String(args.relation ?? "message")),
                opts,
              ];
        return Effect.succeed(
          capAndSpillOutput("log-describe", queryMemory(program))
        );
      }
      case "sessions-list": {
        const limit = boundedLimit(args.limit);
        return Effect.succeed(
          capAndSpillOutput(
            "sessions-list",
            queryMemory([
              "query",
              [
                "session",
                "?id",
                "?started_at",
                "?ended_at",
                "?turn_count",
                "?summary",
              ],
              { limit, order: "-started_at" },
            ])
          )
        );
      }
      case "sessions-search": {
        const query = String(args.query ?? "");
        const limit = boundedLimit(args.limit);
        return Effect.succeed(
          capAndSpillOutput(
            "sessions-search",
            queryMemory([
              "db/search",
              quoteData("session_message"),
              quoteData(query),
              { limit },
            ])
          )
        );
      }
      case "sessions-read":
        return Effect.succeed(runSessionsRead(args));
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
        const l0 = getL0Context();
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
        const resourceMeter = getResourceMeter();
        return yield* options.model.generate({
          ...(codelets.length === 0 ? {} : { codelets }),
          ...(ctx.compactionSummary === undefined
            ? {}
            : { compactionSummary: ctx.compactionSummary }),
          decisions,
          evictedL0Count: l0.evictedCount,
          frozenMemory,
          l0Entries: l0.entries,
          memoryDelta,
          messages,
          notes,
          resourceMeter,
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

  const forkSubagent = async (
    name = "subagent",
    forkOptions?: ForkSubagentOptions
  ) => {
    const branch = await Effect.runPromise(journal.fork(name));
    const isolatedWorkspace =
      forkOptions?.workspace ??
      (forkOptions?.workspaceRoot === undefined
        ? options.workspace
        : createNodeWorkspace(forkOptions.workspaceRoot));
    const isolatedShell =
      forkOptions?.shell ??
      (forkOptions?.workspaceRoot !== undefined && options.shell !== undefined
        ? createNodeShellAdapter({ cwd: forkOptions.workspaceRoot })
        : options.shell);
    return {
      branch,
      host: buildAgentHost(branch.journal, {
        ...options,
        ...(isolatedShell === undefined ? {} : { shell: isolatedShell }),
        workspace: isolatedWorkspace,
      }),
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
        ...(mergeOptions.idempotencyKey === undefined
          ? {}
          : { idempotencyKey: mergeOptions.idempotencyKey }),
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

  const evaluateConsolidationVariant = async (
    variant: ConsolidationVariant,
    trainCheckpoints: readonly ConsolidationCheckpoint[],
    heldOutCheckpoints: readonly ConsolidationCheckpoint[],
    baselineHeldOutErrors: number
  ): Promise<{
    readonly branch?: Branch;
    readonly score: ConsolidationVariantScore;
  }> => {
    const branch = await Effect.runPromise(
      journal.fork(`consolidate:${variant.id}`)
    );
    try {
      await Effect.runPromise(
        branch.journal.commit(parseJsonIfString(variant.program))
      );
    } catch (err) {
      return {
        score: {
          applied: false,
          error: err instanceof Error ? err.message : String(err),
          heldOutErrors: heldOutCheckpoints.length,
          heldOutPassed: 0,
          id: variant.id,
          rejectedRegression: true,
          trainErrors: trainCheckpoints.length,
          trainPassed: 0,
        },
      };
    }
    const trainScore = scoreCheckpoints(
      branch.journal.database,
      trainCheckpoints,
      options.queryLimits
    );
    const heldOutScore = scoreCheckpoints(
      branch.journal.database,
      heldOutCheckpoints,
      options.queryLimits
    );
    return {
      branch,
      score: {
        applied: true,
        heldOutErrors: heldOutScore.errors,
        heldOutPassed: heldOutScore.passed,
        id: variant.id,
        rejectedRegression: heldOutScore.errors > baselineHeldOutErrors,
        trainErrors: trainScore.errors,
        trainPassed: trainScore.passed,
      },
    };
  };

  const isBetterScore = (
    score: ConsolidationVariantScore,
    bestHeldOut: number,
    bestTrain: number
  ): boolean =>
    !score.rejectedRegression &&
    (score.heldOutErrors < bestHeldOut ||
      (score.heldOutErrors === bestHeldOut && score.trainErrors < bestTrain));

  const tryPromoteWinner = async (
    winnerBranch: Branch | undefined
  ): Promise<{
    readonly promoted: boolean;
    readonly promotionError?: string;
  }> => {
    if (winnerBranch === undefined) {
      return { promoted: false };
    }
    try {
      await Effect.runPromise(
        journal.merge(winnerBranch, { requireBaseRevision: true })
      );
      return { promoted: true };
    } catch (err) {
      return {
        promoted: false,
        promotionError: err instanceof Error ? err.message : String(err),
      };
    }
  };

  const consolidateMemory = async (request: {
    readonly heldOutCheckpoints: readonly ConsolidationCheckpoint[];
    readonly promote?: boolean;
    readonly trainCheckpoints: readonly ConsolidationCheckpoint[];
    readonly variants: readonly ConsolidationVariant[];
  }): Promise<ConsolidationResult> => {
    const baselineTrain = scoreCheckpoints(
      journal.database,
      request.trainCheckpoints,
      options.queryLimits
    );
    const baselineHeldOut = scoreCheckpoints(
      journal.database,
      request.heldOutCheckpoints,
      options.queryLimits
    );
    const scores: ConsolidationVariantScore[] = [];
    let winnerId: string | null = null;
    let winnerBranch: Branch | undefined;
    let bestHeldOutErrors = baselineHeldOut.errors;
    let bestTrainErrors = baselineTrain.errors;

    for (const variant of request.variants) {
      const evaluated = await evaluateConsolidationVariant(
        variant,
        request.trainCheckpoints,
        request.heldOutCheckpoints,
        baselineHeldOut.errors
      );
      scores.push(evaluated.score);
      if (
        evaluated.branch !== undefined &&
        isBetterScore(evaluated.score, bestHeldOutErrors, bestTrainErrors)
      ) {
        bestHeldOutErrors = evaluated.score.heldOutErrors;
        bestTrainErrors = evaluated.score.trainErrors;
        winnerId = variant.id;
        winnerBranch = evaluated.branch;
      }
    }

    const promo =
      request.promote === true
        ? await tryPromoteWinner(winnerBranch)
        : { promoted: false };

    return {
      baselineHeldOutErrors: baselineHeldOut.errors,
      baselineTrainErrors: baselineTrain.errors,
      promoted: promo.promoted,
      ...(promo.promotionError === undefined
        ? {}
        : { promotionError: promo.promotionError }),
      revision: journal.revision,
      scores,
      winnerId,
    };
  };

  const signUserSteer = (text: string): string => `${steeringPrefix}${text}`;

  const verifySignedSteer = (
    framedText: string
  ): { readonly ok: boolean; readonly text?: string } => {
    const match = SIGNED_STEER_RE.exec(framedText);
    if (match === null) {
      return { ok: false };
    }
    const candidateHex = match[1] ?? "";
    const body = match[2] ?? "";
    const expectedBuf = Buffer.from(steeringNonce, "utf8");
    const candidateBuf = Buffer.from(candidateHex, "utf8");
    if (
      expectedBuf.length !== candidateBuf.length ||
      !timingSafeEqual(expectedBuf, candidateBuf)
    ) {
      return { ok: false };
    }
    return { ok: true, text: body };
  };

  const pause = (reason = "user_paused") => {
    const res = commitMemory(["fact", ["control_paused", quoteData(reason)]]);
    return {
      ok: res.ok,
      phase: getStatus().phase,
      revision: res.revision,
    };
  };

  const resume = async (
    resumeOptions: {
      readonly maxSteps?: number;
      readonly reconcile?: boolean;
    } = {}
  ) => {
    const res = commitMemory([
      "retract",
      ["control_paused", "?r"],
      { where: ["control_paused", "?r"] },
    ]);
    let steps = 0;
    if (res.ok && resumeOptions.reconcile !== false) {
      const runResult = await Effect.runPromise(
        reconcileUntilIdle(journal, handlers, {
          maxSteps: resumeOptions.maxSteps ?? 16,
          protocol,
        })
      );
      steps = runResult.steps;
    }
    const status = getStatus();
    return {
      ok: res.ok,
      phase: status.phase,
      revision: status.revision,
      steps,
    };
  };

  const setApprovalMode = (mode: AgentApprovalMode) => {
    const forms: unknown[] = [
      ["retract", ["approval_mode", "?m"], { where: ["approval_mode", "?m"] }],
    ];
    if (mode !== "none") {
      forms.push(["fact", ["approval_mode", quoteData(mode)]]);
    }
    const res = commitMemory(["begin", ...forms]);
    return {
      mode,
      ok: res.ok,
      revision: res.revision,
    };
  };

  const buildHeldApprovalForms = (
    callId: string,
    tool: string,
    action: "edit" | "skip",
    note: string
  ): readonly unknown[] => {
    const seq = nextMessageSeq();
    const content = JSON.stringify({
      action,
      callId,
      held: true,
      note,
      tool,
    });
    const statusLabel = action === "skip" ? "skipped" : "edited";
    return [
      ["fact", ["approval_decision", callId, action, quoteData(note)]],
      ["fact", ["held_action", callId, quoteData(note || statusLabel)]],
      [
        "fact",
        ["message", seq, "tool", quoteData(content), estimateTokens(content)],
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

  const decideApproval = async (
    callId: string,
    action: AgentApprovalAction,
    decideOptions: {
      readonly editedArgs?: Readonly<Record<string, unknown>>;
      readonly maxSteps?: number;
      readonly note?: string;
      readonly reconcile?: boolean;
    } = {}
  ) => {
    const pending = getStatus().pendingApprovals.find((p) => p.id === callId);
    if (pending === undefined) {
      const current = getStatus();
      return {
        error: `No pending approval found for call "${callId}".`,
        ok: false,
        phase: current.phase,
        revision: current.revision,
        steps: 0,
      };
    }
    const note = decideOptions.note ?? "";
    let forms: readonly unknown[];
    if (action === "approve") {
      forms = [
        ["fact", ["approval_decision", callId, "approve", quoteData(note)]],
      ];
    } else if (action === "edit" && decideOptions.editedArgs !== undefined) {
      forms = [
        [
          "fact",
          [
            "tool_request",
            callId,
            pending.turnSeq,
            quoteData(pending.tool),
            quoteData(decideOptions.editedArgs),
          ],
        ],
        ["fact", ["approval_decision", callId, "approve", quoteData(note)]],
        ["fact", ["held_action", callId, quoteData(note || "edited_args")]],
      ];
    } else {
      forms = buildHeldApprovalForms(callId, pending.tool, action, note);
    }
    const committed = commitMemory(["begin", ...forms]);
    let steps = 0;
    if (committed.ok && decideOptions.reconcile !== false) {
      const runResult = await Effect.runPromise(
        reconcileUntilIdle(journal, handlers, {
          maxSteps: decideOptions.maxSteps ?? 16,
          protocol,
        })
      );
      steps = runResult.steps;
    }
    const after = getStatus();
    return {
      ...(committed.error === undefined ? {} : { error: committed.error }),
      ok: committed.ok,
      phase: after.phase,
      revision: after.revision,
      steps,
    };
  };

  const steer = (
    text: string,
    steerOptions: {
      readonly idempotencyKey?: string;
      readonly maxSteps?: number;
    } = {}
  ): Promise<AgentTurnResult> => {
    const signed = signUserSteer(text);
    const verified = verifySignedSteer(signed);
    const payload = verified.ok ? (verified.text ?? text) : text;
    return submitUserMessage(`[verified-user-steer] ${payload}`, steerOptions);
  };

  const waitForAgentEvent = (
    predicate: (status: AgentStatus) => boolean,
    timeoutMs = 5000
  ): Promise<AgentStatus> => {
    const current = getStatus();
    if (predicate(current)) {
      return Promise.resolve(current);
    }
    const boundedTimeoutMs = Math.max(1, Math.floor(timeoutMs));
    return new Promise<AgentStatus>((resolvePromise, rejectPromise) => {
      let settled = false;
      let unlisten: (() => void) | undefined;
      const cleanup = () => {
        clearTimeout(timer);
        if (unlisten !== undefined) {
          unlisten();
          unlisten = undefined;
        }
      };
      const timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        rejectPromise(
          new Error(
            `waitForAgentEvent timed out after ${boundedTimeoutMs}ms (phase=${getStatus().phase}, revision=${journal.revision}).`
          )
        );
      }, boundedTimeoutMs);
      unlisten = listenDatabase(journal.database, () => {
        if (settled) {
          return;
        }
        const nextStatus = getStatus();
        if (predicate(nextStatus)) {
          settled = true;
          cleanup();
          resolvePromise(nextStatus);
        }
      });
    });
  };

  const exportDiagnosticBundle = (
    exportOptions: ExportDiagnosticBundleOptions = {}
  ): DiagnosticBundle => {
    const status = getStatus();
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
    return buildDiagnosticBundle({
      ...(exportOptions.env === undefined ? {} : { env: exportOptions.env }),
      extraSecrets: [steeringNonce, ...(exportOptions.extraSecrets ?? [])],
      ...(exportOptions.homeDir === undefined
        ? {}
        : { homeDir: exportOptions.homeDir }),
      metadata: {
        activeTokens: status.activeTokens,
        compactionCutoff: status.compactionCutoff,
        heldActions: status.heldActions,
        paused: status.paused,
        pauseReasons: status.pauseReasons,
        pendingApprovals: status.pendingApprovals.map((p) => ({
          id: p.id,
          tool: p.tool,
          turnSeq: p.turnSeq,
        })),
        phase: status.phase,
        revision: status.revision,
        unsafeTools: status.unsafeTools,
        usage: getUsageSummary(),
      },
      ...(exportOptions.outputPath === undefined
        ? {}
        : { outputPath: exportOptions.outputPath }),
      transcript: {
        messages,
        toolRequests,
        toolResults,
      },
    });
  };

  return {
    checkLion,
    commitMemory,
    consolidateMemory,
    curateContext,
    decideApproval,
    exportDiagnosticBundle,
    forkSubagent,
    getContext,
    getL0Context,
    getResourceMeter,
    getStatus,
    getUsageSummary,
    journal,
    mergeSubagent,
    pause,
    previewAssuming,
    previewNextActs,
    queryMemory,
    requestOverflowCompaction,
    resume,
    setApprovalMode,
    signUserSteer,
    steer,
    submitUserMessage,
    verifyContract,
    verifySignedSteer,
    waitForAgentEvent,
    watchStatus,
  };
};

const resolveHostBuildOptions = (opts: AgentHostOptions) => ({
  ...(opts.codelet === undefined ? {} : { codelet: opts.codelet }),
  contextLimit: opts.contextLimit ?? 40,
  ...(opts.contextWindow === undefined
    ? {}
    : { contextWindow: opts.contextWindow }),
  l0MaxChars: opts.l0MaxChars ?? 25_000,
  l0MaxEntries: opts.l0MaxEntries ?? 20,
  maxRetrievalRows: opts.maxRetrievalRows ?? 25,
  maxSpillBytes: opts.maxSpillBytes ?? 524_288,
  maxSpillEntries: opts.maxSpillEntries ?? 32,
  maxToolOutputChars: opts.maxToolOutputChars ?? 8000,
  model: opts.model ?? defaultModelAdapter,
  nowMs: opts.nowMs ?? Date.now,
  ...(opts.pricingPerMillionTokens === undefined
    ? {}
    : { pricingPerMillionTokens: opts.pricingPerMillionTokens }),
  queryLimits: opts.queryLimits ?? DEFAULT_QUERY_LIMITS,
  ...(opts.shell === undefined ? {} : { shell: opts.shell }),
  workspace: opts.workspace ?? createNodeWorkspace(),
});

const buildInitialConfigFacts = (opts: AgentHostOptions): unknown[] => {
  const facts: unknown[] = [];
  if (opts.compactThreshold !== undefined) {
    facts.push(["config", "compact_threshold", opts.compactThreshold]);
  }
  if (opts.autoCompactMode !== undefined) {
    facts.push(["config", "auto_compact_mode", opts.autoCompactMode]);
  }
  if (opts.approvalMode !== undefined && opts.approvalMode !== "none") {
    facts.push(["approval_mode", opts.approvalMode]);
  }
  return facts;
};

/** Creates a declarative, journaled Lion `AgentHost`. */
export const createAgentHost = (
  storeOrOptions?: JournalStore | AgentHostOptions
): Effect.Effect<AgentHost, unknown> =>
  Effect.gen(function* () {
    const opts: AgentHostOptions = isJournalStore(storeOrOptions)
      ? { store: storeOrOptions }
      : (storeOrOptions ?? {});
    const journal = yield* openJournal(
      opts.store ?? new MemoryJournalStore(),
      stdlib
    );
    if (journal.revision === 0) {
      yield* journal.commit(AGENT_HARNESS_PROGRAM);
      const configFacts = buildInitialConfigFacts(opts);
      if (configFacts.length > 0) {
        yield* journal.commit(["fact", ...configFacts]);
      }
    }
    return buildAgentHost(journal, resolveHostBuildOptions(opts));
  });
