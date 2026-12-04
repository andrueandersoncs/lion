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
import {
  createOsc7501Reporter,
  createOsc7577Reporter,
} from "@lionlang/rex/osc";
import {
  createRexShellAdapter,
  type RexShellAdapter,
  type RexShellAdapterOptions,
} from "@lionlang/rex/shell-adapter";
import { Effect, Semaphore } from "effect";
import {
  computeEpochMemory,
  DEFAULT_REIFIED_SYSTEM_PROMPT,
  DEFAULT_TOOL_CATALOG,
  enrichContextMessages,
  type FrozenMemoryEpoch,
  formatShellCloseResult,
  isBlankReasoningReply,
  makeAgentBindings as makeAgentBindingsImpl,
  makeAgentModule as makeAgentModuleImpl,
  omitUndefined,
  parseJsonIfString,
  type StoredReasoningRow,
  type StoredToolRequestRow,
  type StoredToolResultRow,
  tryParseJsonValue,
  validateFinalReply,
} from "./context-helpers.ts";
import contractRefinementProgram from "./contract-refinement.json" with {
  type: "json",
};
import { buildDiagnosticBundle, type DiagnosticBundle } from "./diagnostics.ts";
import {
  type AgentHook,
  type AtifTrajectoryExport,
  type BudgetPool,
  type BudgetPoolSnapshot,
  type CurationProposal,
  computeUsageCostUsd,
  createWorkloadGovernanceFacade,
  exportAtifTrajectory,
  type HookContext,
  type HookEffect,
  isFatalHarnessError,
  type ProposalEnqueueDecision,
  type ProposalStatus,
  RecursionLimitError,
  ReturnValidationError,
  renderStructuredInput,
  runHooksForStage,
  type WorkloadBudgetStatus,
  type WorkloadDailyCapsUsd,
  type WorkloadKind,
} from "./governance.ts";
import {
  auditSentenceGrounding as auditSentenceGroundingImpl,
  DEFAULT_MIN_GROUNDING as DEFAULT_MIN_GROUNDING_IMPL,
  type GroundingAuditOptions,
  type GroundingAuditResult,
} from "./grounding.ts";
import harnessProgram from "./harness.json" with { type: "json" };
import {
  captureChildTrajectory,
  computeBlockedToolsForFork,
  listPersistedHelpers,
  type PersistedHelperInfo,
  parseSubagentInvokeArgs,
  readLatestSystemPromptEpoch,
  resolveActiveSystemPrompt,
  runMetaOptimize,
  runSubagentsParallel,
} from "./meta-optimize.ts";
import {
  buildCurationForms,
  computeL0Context,
  computeResourceMeter,
  computeUsageSummary,
  createAgentProtocol,
  runConsolidateMemory,
} from "./protocol-and-consolidation.ts";
import {
  extractRecordedTurnsFromJournal,
  type RecordedModelTurn,
} from "./replay.ts";
import {
  type AgentAutoCompactMode,
  type AgentCodeletFact,
  type AgentContextMessage,
  type AgentL0Entry,
  type AgentMemoryDecision,
  type AgentMemoryNote,
  type AgentModelPricing,
  type AgentModelRequest,
  type AgentModelResponse,
  type AgentResourceMeter,
  type AgentUsageSummary,
  type CodeletReflexRequest,
  type CodeletReflexResponse,
  type ConsolidationCheckpoint,
  type ConsolidationResult,
  type ConsolidationVariant,
  type ContextCurationRequest,
  type ContextCurationResult,
  DEFAULT_QUERY_LIMITS,
  filterShellEnv as filterShellEnvImpl,
  isJournalStore,
  listMemoryEntries,
  type ShellEnvironmentPolicy,
  type ShellExecResult,
  truncateMiddleWithSpill as truncateMiddleWithSpillImpl,
} from "./runtime-helpers.ts";
import {
  canSpawnSubagentDepth,
  estimateTokenCountFromLength,
  isToolStepLimitExceeded,
  shouldEmitContextWindowWarning,
} from "./runtime-kernel.ts";

/** Convenience factory constructing a typed `AgentHook` returning one or more `HookEffect`s. */
export const createAgentHook = (
  name: string,
  onEvent: (
    ctx: HookContext
  ) =>
    | Effect.Effect<readonly HookEffect[] | HookEffect | undefined, Error>
    | Promise<readonly HookEffect[] | HookEffect | undefined>
    | readonly HookEffect[]
    | HookEffect
    | undefined
): AgentHook => ({ name, onEvent });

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
export type {
  CurationProposal,
  ProposalEnqueueDecision,
  ProposalStatus,
  WorkloadBudgetStatus,
  WorkloadDailyCapsUsd,
  WorkloadKind,
} from "./governance.ts";
export type {
  GroundingAuditOptions,
  GroundingAuditResult,
  GroundingTag,
  SentenceGroundingRecord,
} from "./grounding.ts";
export type {
  AgentAutoCompactMode,
  AgentCodeletFact,
  AgentContextMessage,
  AgentL0Entry,
  AgentMemoryDecision,
  AgentMemoryNote,
  AgentMemorySnapshot,
  AgentModelPricing,
  AgentModelRequest,
  AgentModelResponse,
  AgentModelUsage,
  AgentResourceMeter,
  AgentToolCall,
  AgentUsageSummary,
  CodeletReflexRequest,
  CodeletReflexResponse,
  ConsolidationCheckpoint,
  ConsolidationResult,
  ConsolidationVariant,
  ConsolidationVariantScore,
  ContextCurationRequest,
  ContextCurationResult,
  MiddleTruncateOptions,
  ShellEnvironmentPolicy,
  ShellExecResult,
} from "./runtime-helpers.ts";

export const filterShellEnv = filterShellEnvImpl;
export const truncateMiddleWithSpill = truncateMiddleWithSpillImpl;

export const DEFAULT_MIN_GROUNDING: number = DEFAULT_MIN_GROUNDING_IMPL;

/**
 * Post-write sentence-level entailment grounding audit against `minGrounding`,
 * tagging ungrounded sentences explicitly with `[^unsupported]` or `[^unscored-*]`.
 */
export const auditSentenceGrounding = (
  journal: JournaledDatabase,
  markdown: string,
  options?: GroundingAuditOptions
): Effect.Effect<GroundingAuditResult, Error> =>
  auditSentenceGroundingImpl(journal, markdown, options);

const SIGNED_STEER_RE = /^\[user-steer:([0-9a-f]+)\] ([\s\S]*)$/;

/** Creates a watchable, human-interruptible Rex ShellAdapter bound to `@lionlang/agent`. */
export const createAgentRexShellAdapter = (
  options?: RexShellAdapterOptions
): RexShellAdapter => createRexShellAdapter(options);

export const AGENT_HARNESS_PROGRAM: readonly unknown[] = harnessProgram;
export const AGENT_CONTRACT_REFINEMENT_PROGRAM: readonly unknown[] =
  contractRefinementProgram;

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

export interface CodeletAdapter {
  readonly runReflex: (
    request: CodeletReflexRequest
  ) => Effect.Effect<CodeletReflexResponse, Error>;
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

export interface ToolCatalogEntry {
  readonly description: string;
  readonly name: string;
  readonly parametersJson: string;
}

export interface SubagentForkOptions extends ForkSubagentOptions {
  readonly allowedTools?: readonly string[];
  readonly blockedTools?: readonly string[];
  readonly budgetPool?: BudgetPool;
  readonly hooks?: readonly AgentHook[];
  readonly inheritBudgetPool?: boolean;
  readonly maxDepth?: number;
  readonly maxReturnValidationRetries?: number;
  readonly maxToolSteps?: number;
  readonly model?: ModelAdapter;
  readonly name?: string;
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly rejectFinishOnUnobservedOutput?: boolean;
  readonly returnSchema?: unknown;
  readonly scopedDefinitions?: readonly unknown[];
  readonly systemPrompt?: string;
  readonly validateReturn?: (
    parsed: unknown,
    rawText: string
  ) => string | undefined;
}

export interface SubagentInvokeRequest {
  readonly allowedTools?: readonly string[];
  readonly blockedTools?: readonly string[];
  readonly helperDefinitions?: readonly unknown[];
  readonly includeTrajectory?: boolean;
  readonly inheritConversation?: boolean;
  readonly inputs?: Readonly<Record<string, unknown>>;
  readonly instructions?: string;
  readonly maxSteps?: number;
  readonly model?: ModelAdapter;
  readonly name?: string;
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly returnSchema?: unknown;
  readonly task: string;
  readonly validateReturn?: (
    parsed: unknown,
    rawText: string
  ) => string | undefined;
}

export interface SubagentTrajectorySlice {
  readonly messages: readonly AgentContextMessage[];
  readonly toolResults: readonly {
    readonly callId: string;
    readonly content: string;
    readonly seq: number;
    readonly status: string;
    readonly tool: string;
  }[];
}

export interface SubagentInvokeResult {
  readonly answer: string;
  readonly depth: number;
  readonly error?: string;
  readonly ok: boolean;
  readonly parsed?: unknown;
  readonly runId: string;
  readonly status: "bounded" | "error" | "idle";
  readonly trajectory?: SubagentTrajectorySlice;
  readonly usage: AgentUsageSummary;
}

export interface MetaOptimizeTask {
  readonly evaluate: (result: SubagentInvokeResult) => {
    readonly feedback?: string;
    readonly passed: boolean;
    readonly score?: number;
  };
  readonly id: string;
  readonly inputs?: Readonly<Record<string, unknown>>;
  readonly task: string;
}

export interface MetaOptimizeCandidate {
  readonly helperDefinitions?: readonly unknown[];
  readonly id: string;
  readonly prompt: string;
}

export interface MetaOptimizeIterationScore {
  readonly candidateId: string;
  readonly costUsd?: number;
  readonly error?: string;
  readonly heldOutPassed: number;
  readonly heldOutTotal: number;
  readonly prompt: string;
  readonly rejectedRegression: boolean;
  readonly rejectionReason?: string;
  readonly roundHeldOutPassed?: readonly number[];
  readonly trainPassed: number;
  readonly trainTotal: number;
}

export interface MetaOptimizeRequest {
  readonly budgetPool: BudgetPool;
  readonly heldOutTasks: readonly MetaOptimizeTask[];
  readonly maxCostRatio?: number;
  readonly maxIterations?: number;
  readonly maxStepsPerTask?: number;
  readonly metaModel?: ModelAdapter;
  readonly minHeldOutPassRate?: number;
  readonly promote?: boolean;
  readonly proposeCandidate?: (context: {
    readonly bestPrompt: string;
    readonly failedTrainTrajectories: readonly {
      readonly answer: string;
      readonly feedback?: string;
      readonly taskId: string;
      readonly trajectory?: SubagentTrajectorySlice;
    }[];
    readonly iteration: number;
  }) => Promise<MetaOptimizeCandidate | null> | MetaOptimizeCandidate | null;
  readonly requireNonRegressionPerSeed?: boolean;
  readonly roundsPerTask?: number;
  readonly seedHelperDefinitions?: readonly unknown[];
  readonly seedPrompt?: string;
  readonly solverModel?: ModelAdapter;
  readonly trainTasks: readonly MetaOptimizeTask[];
  readonly validateHelpers?: boolean;
}

export interface MetaOptimizeResult {
  readonly baselineHeldOutPassed: number;
  readonly baselineTrainPassed: number;
  readonly budgetSnapshot: BudgetPoolSnapshot;
  readonly iterations: readonly MetaOptimizeIterationScore[];
  readonly promoted: boolean;
  readonly promotionError?: string;
  readonly revision: number;
  readonly winningHelperDefinitions: readonly unknown[];
  readonly winningId: string | null;
  readonly winningPrompt: string;
}

export interface AgentHostOptions {
  readonly approvalMode?: AgentApprovalMode;
  readonly autoCompactMode?: AgentAutoCompactMode;
  readonly budgetPool?: BudgetPool;
  readonly codelet?: CodeletAdapter;
  readonly compactThreshold?: number;
  readonly contextLimit?: number;
  readonly contextWindow?: number;
  readonly contextWindowWarnFraction?: number;
  readonly contextWindowWarningText?: string;
  readonly dailyUsdCap?: WorkloadDailyCapsUsd;
  readonly depth?: number;
  readonly hooks?: readonly AgentHook[];
  readonly l0MaxChars?: number;
  readonly l0MaxEntries?: number;
  readonly maxConcurrency?: number;
  readonly maxDepth?: number;
  readonly maxRetrievalRows?: number;
  readonly maxReturnValidationRetries?: number;
  readonly maxSpillBytes?: number;
  readonly maxSpillEntries?: number;
  readonly maxToolOutputChars?: number;
  readonly maxToolSteps?: number;
  readonly model?: ModelAdapter;
  readonly nowMs?: () => number;
  readonly osc7501?: boolean;
  readonly osc7577Resume?: {
    readonly argv: readonly string[];
    readonly cwd?: string;
  };
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly queryLimits?: ExecutionLimits;
  readonly rejectFinishOnUnobservedOutput?: boolean;
  readonly returnSchema?: unknown;
  readonly shell?: ShellAdapter;
  readonly store?: JournalStore;
  readonly systemPrompt?: string;
  readonly toolCatalog?: readonly ToolCatalogEntry[];
  readonly validateReturn?: (
    parsed: unknown,
    rawText: string
  ) => string | undefined;
  readonly workspace?: WorkspaceAdapter;
}

export interface ForkSubagentOptions {
  readonly shell?: ShellAdapter;
  readonly workspace?: WorkspaceAdapter;
  readonly workspaceRoot?: string;
}

export interface AgentHost {
  readonly auditSentenceGrounding: (
    markdown: string,
    options?: GroundingAuditOptions
  ) => Promise<GroundingAuditResult>;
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
    readonly budgetPool?: BudgetPool;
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
  readonly exportAtif: () => AtifTrajectoryExport;
  readonly exportDiagnosticBundle: (
    options?: ExportDiagnosticBundleOptions
  ) => DiagnosticBundle;
  readonly exportReplayTurns: () => readonly RecordedModelTurn[];
  readonly forkSubagent: (
    nameOrOptions?: string | SubagentForkOptions,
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
  readonly invokeSubagent: (
    request: SubagentInvokeRequest
  ) => Promise<SubagentInvokeResult>;
  readonly invokeSubagentsParallel: (
    requests: readonly SubagentInvokeRequest[],
    options?: { readonly maxConcurrency?: number }
  ) => Promise<readonly SubagentInvokeResult[]>;
  readonly journal: JournaledDatabase;
  readonly listPersistedHelpers: () => readonly PersistedHelperInfo[];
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
  readonly metaOptimize: (
    request: MetaOptimizeRequest
  ) => Promise<MetaOptimizeResult>;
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
  readonly proposalQueue: {
    readonly approve: (
      id: string,
      reason?: string
    ) => Promise<{
      readonly ok: boolean;
      readonly proposal?: CurationProposal;
      readonly revision: number;
    }>;
    readonly enqueue: (request: {
      readonly allowAutoApply?: boolean;
      readonly evidenceTx?: number;
      readonly id: string;
      readonly kind: string;
      readonly payload: Readonly<Record<string, unknown>>;
      readonly proposalKey: string;
    }) => Promise<{
      readonly decision: ProposalEnqueueDecision;
      readonly proposal?: CurationProposal;
      readonly revision: number;
    }>;
    readonly list: (status?: ProposalStatus) => readonly CurationProposal[];
    readonly reject: (
      id: string,
      reason?: string
    ) => Promise<{
      readonly ok: boolean;
      readonly proposal?: CurationProposal;
      readonly revision: number;
    }>;
  };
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
  readonly workloadBudget: {
    readonly check: (
      workload: WorkloadKind,
      requestedUsd: number,
      dayKey?: string
    ) => WorkloadBudgetStatus;
    readonly recordSpend: (
      workload: WorkloadKind,
      costUsd: number,
      note?: string,
      dayKey?: string
    ) => Promise<WorkloadBudgetStatus>;
    readonly status: (
      workload: WorkloadKind,
      dayKey?: string
    ) => WorkloadBudgetStatus;
  };
}

interface ResolvedHostBuildOptions {
  readonly budgetPool?: BudgetPool;
  readonly codelet?: CodeletAdapter;
  readonly concurrencySemaphore: Semaphore.Semaphore;
  readonly contextLimit: number;
  readonly contextWindow?: number;
  readonly contextWindowWarnFraction?: number;
  readonly contextWindowWarningText?: string;
  readonly dailyUsdCap?: WorkloadDailyCapsUsd;
  readonly depth: number;
  readonly hooks: readonly AgentHook[];
  readonly l0MaxChars: number;
  readonly l0MaxEntries: number;
  readonly maxDepth: number;
  readonly maxRetrievalRows: number;
  readonly maxReturnValidationRetries: number;
  readonly maxSpillBytes: number;
  readonly maxSpillEntries: number;
  readonly maxToolOutputChars: number;
  readonly maxToolSteps?: number;
  readonly model: ModelAdapter;
  readonly nowMs: () => number;
  readonly osc7501?: boolean;
  readonly osc7577Resume?: {
    readonly argv: readonly string[];
    readonly cwd?: string;
  };
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly queryLimits: ExecutionLimits;
  readonly rejectFinishOnUnobservedOutput: boolean;
  readonly returnSchema?: unknown;
  readonly shell?: ShellAdapter;
  readonly systemPrompt?: string;
  readonly validateReturn?: (
    parsed: unknown,
    rawText: string
  ) => string | undefined;
  readonly workspace: WorkspaceAdapter;
}

interface InferHandlerResult extends AgentModelResponse {
  readonly __returnValidationRetryFeedback?: string;
}

const buildAgentHost = (
  journal: JournaledDatabase,
  options: ResolvedHostBuildOptions
): AgentHost => {
  const startedAtMs = options.nowMs();
  const hookBlackboard = new Map<string, unknown>();
  let pendingFatalError: Error | undefined;
  let returnValidationAttempts = 0;
  let subagentCounter = 0;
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
  } => computeL0Context(journal, options.l0MaxEntries, options.l0MaxChars);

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

  const getUsageSummary = (): AgentUsageSummary => computeUsageSummary(journal);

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

  const getResourceMeter = (): AgentResourceMeter =>
    computeResourceMeter({
      ...omitUndefined({
        contextWindow: options.contextWindow,
        pricingPerMillionTokens: options.pricingPerMillionTokens,
      }),
      journal,
      nowMs: options.nowMs,
      startedAtMs,
      usage: getUsageSummary(),
    });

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

  const buildChildHostOptions = (
    forkOpts: SubagentForkOptions
  ): ResolvedHostBuildOptions => {
    const inheritedBudget =
      forkOpts.budgetPool ??
      (forkOpts.inheritBudgetPool === false ? undefined : options.budgetPool);
    const isolatedWorkspace =
      forkOpts.workspace ??
      (forkOpts.workspaceRoot === undefined
        ? options.workspace
        : createNodeWorkspace(forkOpts.workspaceRoot));
    const isolatedShell =
      forkOpts.shell ??
      (forkOpts.workspaceRoot !== undefined && options.shell !== undefined
        ? createNodeShellAdapter({ cwd: forkOpts.workspaceRoot })
        : options.shell);
    return {
      ...options,
      ...omitUndefined({
        budgetPool: inheritedBudget,
        maxToolSteps: forkOpts.maxToolSteps ?? options.maxToolSteps,
        pricingPerMillionTokens:
          forkOpts.pricingPerMillionTokens ?? options.pricingPerMillionTokens,
        returnSchema: forkOpts.returnSchema ?? options.returnSchema,
        shell: isolatedShell,
        systemPrompt: forkOpts.systemPrompt ?? options.systemPrompt,
        validateReturn: forkOpts.validateReturn ?? options.validateReturn,
      }),
      depth: options.depth + 1,
      hooks: forkOpts.hooks ?? options.hooks,
      maxDepth: forkOpts.maxDepth ?? options.maxDepth,
      maxReturnValidationRetries:
        forkOpts.maxReturnValidationRetries ??
        options.maxReturnValidationRetries,
      model: forkOpts.model ?? options.model,
      rejectFinishOnUnobservedOutput:
        forkOpts.rejectFinishOnUnobservedOutput ??
        options.rejectFinishOnUnobservedOutput,
      workspace: isolatedWorkspace,
    };
  };

  const applyForkBootstrapFacts = async (
    childJournal: JournaledDatabase,
    forkOpts: SubagentForkOptions
  ): Promise<void> => {
    if (forkOpts.systemPrompt !== undefined) {
      const nextEpoch = readLatestSystemPromptEpoch(childJournal) + 1;
      await Effect.runPromise(
        childJournal.commit([
          "fact",
          ["system_prompt", nextEpoch, quoteData(forkOpts.systemPrompt)],
        ])
      );
    }
    if (forkOpts.maxToolSteps !== undefined) {
      await Effect.runPromise(
        childJournal.commit([
          "fact",
          ["config", "max_tool_steps", forkOpts.maxToolSteps],
        ])
      );
    }
    const blockedTools = computeBlockedToolsForFork(
      forkOpts.allowedTools,
      forkOpts.blockedTools
    );
    if (blockedTools.length > 0) {
      await Effect.runPromise(
        childJournal.commit([
          "fact",
          ...blockedTools.map((toolName) => [
            "policy_blocked_tool",
            quoteData(toolName),
          ]),
        ])
      );
    }
    for (const defForm of forkOpts.scopedDefinitions ?? []) {
      await Effect.runPromise(childJournal.commit(parseJsonIfString(defForm)));
    }
  };

  const forkSubagent = async (
    nameOrOptions: string | SubagentForkOptions = "subagent",
    extraForkOptions?: ForkSubagentOptions
  ): Promise<{ readonly branch: Branch; readonly host: AgentHost }> => {
    const forkOpts: SubagentForkOptions =
      typeof nameOrOptions === "string"
        ? { ...extraForkOptions, name: nameOrOptions }
        : { ...extraForkOptions, ...nameOrOptions };
    const branch = await Effect.runPromise(
      journal.fork(forkOpts.name ?? "subagent")
    );
    osc7501.reportSubagent(branch.name, "inferring", `Subagent ${branch.name}`);
    await applyForkBootstrapFacts(branch.journal, forkOpts);
    return {
      branch,
      host: buildAgentHost(branch.journal, buildChildHostOptions(forkOpts)),
    };
  };

  const recordSubagentRunFact = (params: {
    readonly depth: number;
    readonly modelLabel: string;
    readonly parentSeq: number;
    readonly runId: string;
    readonly status: string;
    readonly summary: string;
    readonly trajectoryJson: string;
  }): void => {
    try {
      Effect.runSync(
        journal.commit([
          "fact",
          [
            "subagent_run",
            params.runId,
            params.parentSeq,
            params.depth,
            params.status,
            quoteData(params.modelLabel),
            quoteData(params.summary),
            quoteData(params.trajectoryJson),
          ],
        ])
      );
    } catch {
      // Best-effort durable audit record.
    }
  };

  const executeSubagentFork = async (
    runId: string,
    parentSeq: number,
    request: SubagentInvokeRequest
  ): Promise<SubagentInvokeResult> => {
    const childDepth = options.depth + 1;
    const { host: childHost } = await forkSubagent({
      ...omitUndefined({
        allowedTools: request.allowedTools,
        blockedTools: request.blockedTools,
        model: request.model,
        pricingPerMillionTokens: request.pricingPerMillionTokens,
        returnSchema: request.returnSchema,
        scopedDefinitions: request.helperDefinitions,
        systemPrompt: request.instructions,
        validateReturn: request.validateReturn,
      }),
      name: request.name ?? runId,
    });

    const promptText =
      request.inputs === undefined
        ? request.task
        : `${request.task}\n\n<structured_inputs>\n${renderStructuredInput(request.inputs)}\n</structured_inputs>`;

    const sendEffects = await Effect.runPromise(
      runHooksForStage(
        options.hooks,
        {
          blackboard: hookBlackboard,
          depth: childDepth,
          stage: "SubagentInvokeSend",
          subagentInput: { runId, task: request.task },
        },
        hookBlackboard
      )
    );
    if (sendEffects.suppliedSubagentResult !== undefined) {
      return sendEffects.suppliedSubagentResult;
    }

    if (parentSeq > 0 && request.inheritConversation !== true) {
      const compRows = Effect.runSync(
        childHost.journal.read([
          "query",
          ["compaction", "?seq", "?_u", "?_s", "?_t"],
          { limit: 1, order: "-seq" },
        ])
      ) as readonly { readonly seq?: number }[];
      const nextCompSeq = (compRows[0]?.seq ?? 0) + 1;
      await Effect.runPromise(
        childHost.journal.commit([
          "fact",
          [
            "compaction",
            nextCompSeq,
            parentSeq,
            quoteData(
              "Isolated subagent context boundary (parent L2 history remains queryable via lion-eval)."
            ),
            1,
          ],
        ])
      );
    }

    const turn = await childHost.submitUserMessage(
      promptText,
      omitUndefined({ maxSteps: request.maxSteps })
    );
    const finalReply = turn.assistantMessages.at(-1)?.content ?? "";
    const trajectory = captureChildTrajectory(
      childHost.journal,
      request.inheritConversation === true ? 0 : parentSeq
    );
    recordSubagentRunFact({
      depth: childDepth,
      modelLabel: request.name ?? "subagent",
      parentSeq,
      runId,
      status: turn.status,
      summary: finalReply.slice(0, 500),
      trajectoryJson: JSON.stringify(trajectory).slice(0, 16_000),
    });
    return {
      answer: finalReply,
      depth: childDepth,
      ok: true,
      parsed: tryParseJsonValue(finalReply),
      runId,
      status: turn.status,
      ...(request.includeTrajectory === true ? { trajectory } : {}),
      usage: childHost.getUsageSummary(),
    };
  };

  const invokeSubagent = async (
    request: SubagentInvokeRequest
  ): Promise<SubagentInvokeResult> => {
    if (!canSpawnSubagentDepth(options.depth, options.maxDepth)) {
      throw new RecursionLimitError(options.depth + 1, options.maxDepth);
    }
    subagentCounter += 1;
    const runId = `subagent:${options.depth + 1}:${journal.revision}:${subagentCounter}`;
    const parentSeq = Math.max(0, nextMessageSeq() - 1);
    const subagentInput = {
      includeTrajectory: request.includeTrajectory === true,
      runId,
      task: request.task,
    };

    const enterEffects = await Effect.runPromise(
      runHooksForStage(
        options.hooks,
        {
          blackboard: hookBlackboard,
          depth: options.depth + 1,
          stage: "SubagentInvokeEnter",
          subagentInput,
        },
        hookBlackboard
      )
    );

    let result: SubagentInvokeResult;
    try {
      if (enterEffects.suppliedSubagentResult === undefined) {
        result = await Effect.runPromise(
          options.concurrencySemaphore.withPermits(1)(
            Effect.tryPromise({
              catch: (err) =>
                err instanceof Error ? err : new Error(String(err)),
              try: () => executeSubagentFork(runId, parentSeq, request),
            })
          )
        );
      } else {
        result = enterEffects.suppliedSubagentResult;
      }

      const completeEffects = await Effect.runPromise(
        runHooksForStage(
          options.hooks,
          {
            blackboard: hookBlackboard,
            depth: options.depth + 1,
            stage: "SubagentInvokeComplete",
            subagentInput,
            subagentResult: result,
          },
          hookBlackboard
        )
      );
      if (completeEffects.subagentResultPatch !== undefined) {
        result = { ...result, ...completeEffects.subagentResultPatch };
      }

      await Effect.runPromise(
        runHooksForStage(
          options.hooks,
          {
            blackboard: hookBlackboard,
            depth: options.depth + 1,
            stage: "SubagentInvokeExit",
            subagentInput,
            subagentResult: result,
          },
          hookBlackboard
        )
      );
      return result;
    } catch (err) {
      const errorObj = err instanceof Error ? err : new Error(String(err));
      await Effect.runPromise(
        runHooksForStage(
          options.hooks,
          {
            blackboard: hookBlackboard,
            depth: options.depth + 1,
            error: errorObj,
            stage: "SubagentInvokeExit",
            subagentInput,
          },
          hookBlackboard
        )
      ).catch(() => undefined);
      throw errorObj;
    }
  };

  const runSubagentInvokeTool = (
    args: Readonly<Record<string, unknown>>
  ): Effect.Effect<unknown, Error> =>
    Effect.tryPromise({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: async () => {
        const res = await invokeSubagent(parseSubagentInvokeArgs(args));
        return capAndSpillOutput("subagent-invoke", res);
      },
    });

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
      case "subagent-invoke":
        return runSubagentInvokeTool(args);
      default:
        return Effect.fail(new Error(`Unknown tool "${tool}".`));
    }
  };

  const recordFatalIfUncatchable = (err: unknown): Error => {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    if (
      isFatalHarnessError(errorObj) ||
      errorObj instanceof ReturnValidationError
    ) {
      pendingFatalError = errorObj;
    }
    return errorObj;
  };

  const collectTailWarnings = (
    resourceMeter: AgentResourceMeter
  ): Effect.Effect<string[], Error> =>
    Effect.try({
      catch: recordFatalIfUncatchable,
      try: () => {
        const warnings: string[] = [];
        if (options.budgetPool !== undefined) {
          const check = options.budgetPool.checkBeforeCall({
            pricingKnown: options.pricingPerMillionTokens !== undefined,
          });
          if (check.warning !== undefined) {
            warnings.push(check.warning);
          }
        }
        if (
          options.contextWindow !== undefined &&
          options.contextWindowWarnFraction !== undefined
        ) {
          const warnPct = Math.round(options.contextWindowWarnFraction * 100);
          if (
            shouldEmitContextWindowWarning(
              resourceMeter.activeTokens,
              options.contextWindow,
              warnPct
            )
          ) {
            warnings.push(
              options.contextWindowWarningText ??
                `[context-warning] Active context reached ${warnPct}% of context window (${resourceMeter.activeTokens}/${options.contextWindow} tokens).`
            );
          }
        }
        return warnings;
      },
    });

  const shouldValidateFinalReply = (res: AgentModelResponse): boolean =>
    (res.toolCalls?.length ?? 0) === 0 &&
    !isBlankReasoningReply(res) &&
    (options.returnSchema !== undefined ||
      options.validateReturn !== undefined);

  const applyReturnAndOutputGuards = (
    res: AgentModelResponse
  ): Effect.Effect<InferHandlerResult, Error> =>
    Effect.suspend(() => {
      if (
        (res.toolCalls?.length ?? 0) > 0 &&
        options.rejectFinishOnUnobservedOutput &&
        typeof res.text === "string" &&
        res.text.trim().length > 0
      ) {
        const { text: _suppressed, ...rest } = res;
        return Effect.succeed(rest);
      }
      if (!shouldValidateFinalReply(res)) {
        return Effect.succeed(res);
      }
      const checked = validateFinalReply({
        ...omitUndefined({
          returnSchema: options.returnSchema,
          validateReturn: options.validateReturn,
        }),
        database: journal.database,
        limits: options.queryLimits,
        rawText: res.text ?? "",
      });
      if (checked.ok) {
        return Effect.succeed(res);
      }
      returnValidationAttempts += 1;
      const errDetail = checked.error ?? "Invalid return value.";
      if (returnValidationAttempts > options.maxReturnValidationRetries) {
        const err = new ReturnValidationError({
          attempts: returnValidationAttempts,
          lastError: errDetail,
          rawReply: res.text ?? "",
        });
        pendingFatalError = err;
        return Effect.fail(err);
      }
      return Effect.succeed({
        ...res,
        __returnValidationRetryFeedback: `[return-schema-error] Final reply failed validation (attempt ${returnValidationAttempts}/${options.maxReturnValidationRetries}): ${errDetail} Please return a valid reply matching the required schema.`,
      });
    });

  const dispatchModelWithBudget = (
    llmRequest: AgentModelRequest
  ): Effect.Effect<AgentModelResponse, Error> =>
    Effect.gen(function* () {
      const response = yield* options.model.generate(llmRequest).pipe(
        Effect.tapError((err) =>
          runHooksForStage(
            options.hooks,
            {
              blackboard: hookBlackboard,
              depth: options.depth,
              error: err,
              llmRequest,
              stage: "LLMQueryExit",
            },
            hookBlackboard
          ).pipe(Effect.ignore)
        ),
        Effect.mapError(recordFatalIfUncatchable)
      );
      if (options.budgetPool !== undefined) {
        const callCost = computeUsageCostUsd(
          response.usage,
          options.pricingPerMillionTokens
        );
        options.budgetPool.recordCall(
          omitUndefined({ costUsd: callCost, usage: response.usage })
        );
      }
      return response;
    });

  const executeGuardedInfer = (
    baseRequest: AgentModelRequest
  ): Effect.Effect<InferHandlerResult, Error> =>
    Effect.gen(function* () {
      const tailWarnings = yield* collectTailWarnings(
        baseRequest.resourceMeter ?? getResourceMeter()
      );
      const withTail = (): AgentModelRequest =>
        tailWarnings.length > 0
          ? { ...baseRequest, tailWarnings }
          : baseRequest;

      const enterEffects = yield* runHooksForStage(
        options.hooks,
        {
          blackboard: hookBlackboard,
          depth: options.depth,
          llmRequest: withTail(),
          stage: "LLMQueryEnter",
        },
        hookBlackboard
      ).pipe(Effect.mapError(recordFatalIfUncatchable));
      tailWarnings.push(...enterEffects.tailMessages);

      let response: AgentModelResponse;
      if (enterEffects.suppliedLlmResponse === undefined) {
        const sendEffects = yield* runHooksForStage(
          options.hooks,
          {
            blackboard: hookBlackboard,
            depth: options.depth,
            llmRequest: withTail(),
            stage: "LLMQuerySend",
          },
          hookBlackboard
        ).pipe(Effect.mapError(recordFatalIfUncatchable));
        tailWarnings.push(...sendEffects.tailMessages);
        response =
          sendEffects.suppliedLlmResponse ??
          (yield* dispatchModelWithBudget(withTail()));
      } else {
        response = enterEffects.suppliedLlmResponse;
      }

      const finalReq = withTail();
      const completeEffects = yield* runHooksForStage(
        options.hooks,
        {
          blackboard: hookBlackboard,
          depth: options.depth,
          llmRequest: finalReq,
          llmResponse: response,
          stage: "LLMQueryComplete",
        },
        hookBlackboard
      ).pipe(Effect.mapError(recordFatalIfUncatchable));
      if (completeEffects.llmResponsePatch !== undefined) {
        response = { ...response, ...completeEffects.llmResponsePatch };
      }

      yield* runHooksForStage(
        options.hooks,
        {
          blackboard: hookBlackboard,
          depth: options.depth,
          llmRequest: finalReq,
          llmResponse: response,
          stage: "LLMQueryExit",
        },
        hookBlackboard
      ).pipe(Effect.mapError(recordFatalIfUncatchable));

      return yield* applyReturnAndOutputGuards(response);
    });

  const executeGuardedTool = (
    toolName: string,
    toolArgs: Readonly<Record<string, unknown>>
  ): Effect.Effect<unknown, Error> =>
    Effect.gen(function* () {
      if (pendingFatalError !== undefined) {
        return yield* Effect.fail(pendingFatalError);
      }
      const stepRows = (yield* journal
        .read(["find", "?c", ["turn_tool_step_count", "?c"]])
        .pipe(
          Effect.mapError((e) => new Error(String(e)))
        )) as readonly number[];
      const maxRows = (yield* journal
        .read(["find", "?m", ["config", "max_tool_steps", "?m"]])
        .pipe(
          Effect.mapError((e) => new Error(String(e)))
        )) as readonly number[];
      const completedSteps = stepRows[0] ?? 0;
      const maxStepsCfg = maxRows[0] ?? 0;
      if (isToolStepLimitExceeded(completedSteps, maxStepsCfg)) {
        return yield* Effect.fail(
          new Error(`Tool step limit exceeded (max_tool_steps=${maxStepsCfg}).`)
        );
      }

      const enterEffects = yield* runHooksForStage(
        options.hooks,
        {
          blackboard: hookBlackboard,
          depth: options.depth,
          stage: "ToolExecEnter",
          toolArgs,
          toolName,
        },
        hookBlackboard
      ).pipe(Effect.mapError(recordFatalIfUncatchable));

      let result: unknown;
      if (enterEffects.suppliedToolResult === undefined) {
        const sendEffects = yield* runHooksForStage(
          options.hooks,
          {
            blackboard: hookBlackboard,
            depth: options.depth,
            stage: "ToolExecSend",
            toolArgs,
            toolName,
          },
          hookBlackboard
        ).pipe(Effect.mapError(recordFatalIfUncatchable));

        if (sendEffects.suppliedToolResult === undefined) {
          result = yield* runTool(toolName, toolArgs).pipe(
            Effect.tapError((err) =>
              runHooksForStage(
                options.hooks,
                {
                  blackboard: hookBlackboard,
                  depth: options.depth,
                  error: err,
                  stage: "ToolExecExit",
                  toolArgs,
                  toolName,
                },
                hookBlackboard
              ).pipe(Effect.ignore)
            ),
            Effect.mapError(recordFatalIfUncatchable)
          );
        } else {
          result = sendEffects.suppliedToolResult.value;
        }
      } else {
        result = enterEffects.suppliedToolResult.value;
      }

      const completeEffects = yield* runHooksForStage(
        options.hooks,
        {
          blackboard: hookBlackboard,
          depth: options.depth,
          stage: "ToolExecComplete",
          toolArgs,
          toolName,
          toolResult: result,
        },
        hookBlackboard
      ).pipe(Effect.mapError(recordFatalIfUncatchable));

      if (completeEffects.toolResultOverride !== undefined) {
        result = completeEffects.toolResultOverride.value;
      }

      yield* runHooksForStage(
        options.hooks,
        {
          blackboard: hookBlackboard,
          depth: options.depth,
          stage: "ToolExecExit",
          toolArgs,
          toolName,
          toolResult: result,
        },
        hookBlackboard
      ).pipe(Effect.mapError(recordFatalIfUncatchable));

      return result;
    });

  const handlers: ActHandlers = {
    codelet: (payload) => {
      if (pendingFatalError !== undefined) {
        return Effect.fail(pendingFatalError);
      }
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
        if (pendingFatalError !== undefined) {
          return yield* Effect.fail(pendingFatalError);
        }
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
        if (pendingFatalError !== undefined) {
          return yield* Effect.fail(pendingFatalError);
        }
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
        const activeSystemPrompt = resolveActiveSystemPrompt(
          journal,
          options.systemPrompt
        );
        const baseRequest: AgentModelRequest = {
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
          ...(activeSystemPrompt === undefined
            ? {}
            : { systemPrompt: activeSystemPrompt }),
          turnSeq,
        };
        return yield* executeGuardedInfer(baseRequest);
      }),
    tool: (payload) => {
      const rec = payload as {
        readonly args?: Record<string, unknown>;
        readonly tool?: string;
      };
      return executeGuardedTool(rec.tool ?? "", rec.args ?? {});
    },
  };

  const protocol = createAgentProtocol({
    nextCompactionSeq,
    nextMessageSeq,
  });

  const osc7501 = createOsc7501Reporter({
    app: "lion-agent",
    disabled: options.osc7501 === false,
  });
  const osc7577 = createOsc7577Reporter({
    env: process.env.OSC7577_TOKEN ? process.env : {},
  });

  const submitUserMessage = async (
    text: string,
    submitOptions: {
      readonly idempotencyKey?: string;
      readonly maxSteps?: number;
    } = {}
  ): Promise<AgentTurnResult> => {
    pendingFatalError = undefined;
    returnValidationAttempts = 0;
    osc7501.reportAgentPhase("inferring", "Running agent turn");
    if (options.osc7577Resume && process.env.OSC7577_TOKEN) {
      osc7577.reportResume(
        options.osc7577Resume.argv,
        options.osc7577Resume.cwd
      );
    }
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

    if (pendingFatalError !== undefined) {
      const fatal = pendingFatalError;
      pendingFatalError = undefined;
      throw fatal;
    }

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
    if (status.unsafeTools.length > 0) {
      osc7501.report({
        kind: "permission",
        msg: status.unsafeTools[0]?.reason ?? "Tool blocked by Lion policy",
        state: "blocked",
      });
    } else {
      osc7501.reportAgentPhase(status.phase);
    }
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

  const exportAtif = (): AtifTrajectoryExport => exportAtifTrajectory(journal);
  const exportReplayTurns = (): readonly RecordedModelTurn[] =>
    extractRecordedTurnsFromJournal(journal);
  const invokeSubagentsParallel = (
    requests: readonly SubagentInvokeRequest[],
    parallelOpts?: { readonly maxConcurrency?: number }
  ): Promise<readonly SubagentInvokeResult[]> =>
    runSubagentsParallel({
      ...omitUndefined({ maxConcurrency: parallelOpts?.maxConcurrency }),
      invokeOne: invokeSubagent,
      requests,
    });
  const listHelpers = (): readonly PersistedHelperInfo[] =>
    listPersistedHelpers(journal);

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
    osc7501.clearSubagent(branch.name);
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

  const consolidateMemory = (request: {
    readonly budgetPool?: BudgetPool;
    readonly heldOutCheckpoints: readonly ConsolidationCheckpoint[];
    readonly promote?: boolean;
    readonly trainCheckpoints: readonly ConsolidationCheckpoint[];
    readonly variants: readonly ConsolidationVariant[];
  }): Promise<ConsolidationResult> =>
    runConsolidateMemory(
      {
        journal,
        pricingKnown: options.pricingPerMillionTokens !== undefined,
        queryLimits: options.queryLimits,
        tryPromoteWinner,
      },
      request
    );

  const metaOptimize = (
    request: MetaOptimizeRequest
  ): Promise<MetaOptimizeResult> =>
    runMetaOptimize(
      {
        ...omitUndefined({ systemPrompt: options.systemPrompt }),
        depth: options.depth,
        forkSubagent,
        journal,
        maxDepth: options.maxDepth,
        pricingKnown: options.pricingPerMillionTokens !== undefined,
        tryPromoteWinner,
      },
      request
    );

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

  const auditSentenceGroundingMethod = (
    markdown: string,
    auditOptions?: GroundingAuditOptions
  ): Promise<GroundingAuditResult> =>
    Effect.runPromise(auditSentenceGrounding(journal, markdown, auditOptions));

  const { proposalQueue, workloadBudget } = createWorkloadGovernanceFacade(
    journal,
    options.nowMs,
    options.dailyUsdCap
  );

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
    const toolSchemaCount = (
      Effect.runSync(
        journal.read(["find", "?n", ["tool_schema", "?n", "?_", "?_"]])
      ) as readonly unknown[]
    ).length;
    return buildDiagnosticBundle({
      ...(exportOptions.env === undefined ? {} : { env: exportOptions.env }),
      extraSecrets: [steeringNonce, ...(exportOptions.extraSecrets ?? [])],
      ...(exportOptions.homeDir === undefined
        ? {}
        : { homeDir: exportOptions.homeDir }),
      metadata: {
        activeTokens: status.activeTokens,
        ...(options.budgetPool === undefined
          ? {}
          : { budgetSnapshot: options.budgetPool.getSnapshot() }),
        compactionCutoff: status.compactionCutoff,
        heldActions: status.heldActions,
        paused: status.paused,
        pauseReasons: status.pauseReasons,
        pendingApprovals: status.pendingApprovals.map((p) => ({
          id: p.id,
          tool: p.tool,
          turnSeq: p.turnSeq,
        })),
        persistedHelperCount: listHelpers().length,
        phase: status.phase,
        revision: status.revision,
        subagentRuns,
        systemPromptEpoch: readLatestSystemPromptEpoch(journal),
        toolSchemaCount,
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
    auditSentenceGrounding: auditSentenceGroundingMethod,
    checkLion,
    commitMemory,
    consolidateMemory,
    curateContext,
    decideApproval,
    exportAtif,
    exportDiagnosticBundle,
    exportReplayTurns,
    forkSubagent,
    getContext,
    getL0Context,
    getResourceMeter,
    getStatus,
    getUsageSummary,
    invokeSubagent,
    invokeSubagentsParallel,
    journal,
    listPersistedHelpers: listHelpers,
    mergeSubagent,
    metaOptimize,
    pause,
    previewAssuming,
    previewNextActs,
    proposalQueue,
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
    workloadBudget,
  };
};

/**
 * Outer-package Effect-returning Lion module for host-run Lion programs.
 * Never bound inside `@lionlang/core` or `safeStdlib` / `queryMemory`.
 */
export const makeAgentModule = (host: AgentHost) => makeAgentModuleImpl(host);

/**
 * Creates ready-to-spread outer-package Lion bindings under `agent/*`
 * (`agent/invoke`, `agent/query`, `agent/status`), mirroring
 * `@lionlang/typesafe-ai`'s `makeTypeSafeBindings`.
 */
export const makeAgentBindings = (
  host: AgentHost,
  namespace = "agent"
): Record<string, unknown> => makeAgentBindingsImpl(host, namespace);

const resolveHostBuildOptions = (
  opts: AgentHostOptions
): ResolvedHostBuildOptions => ({
  ...omitUndefined({
    budgetPool: opts.budgetPool,
    codelet: opts.codelet,
    contextWindow: opts.contextWindow,
    contextWindowWarnFraction: opts.contextWindowWarnFraction,
    contextWindowWarningText: opts.contextWindowWarningText,
    dailyUsdCap: opts.dailyUsdCap,
    maxToolSteps:
      opts.maxToolSteps === undefined
        ? undefined
        : Math.floor(opts.maxToolSteps),
    pricingPerMillionTokens: opts.pricingPerMillionTokens,
    returnSchema: opts.returnSchema,
    shell: opts.shell,
    systemPrompt: opts.systemPrompt,
    validateReturn: opts.validateReturn,
  }),
  concurrencySemaphore: Semaphore.makeUnsafe(
    Math.max(1, Math.floor(opts.maxConcurrency ?? 4))
  ),
  contextLimit: opts.contextLimit ?? 40,
  depth: Math.max(0, Math.floor(opts.depth ?? 0)),
  hooks: opts.hooks ?? [],
  l0MaxChars: opts.l0MaxChars ?? 25_000,
  l0MaxEntries: opts.l0MaxEntries ?? 20,
  maxDepth: Math.max(0, Math.floor(opts.maxDepth ?? 3)),
  maxRetrievalRows: opts.maxRetrievalRows ?? 25,
  maxReturnValidationRetries: Math.max(
    0,
    Math.floor(opts.maxReturnValidationRetries ?? 2)
  ),
  maxSpillBytes: opts.maxSpillBytes ?? 524_288,
  maxSpillEntries: opts.maxSpillEntries ?? 32,
  maxToolOutputChars: opts.maxToolOutputChars ?? 8000,
  model: opts.model ?? defaultModelAdapter,
  nowMs: opts.nowMs ?? Date.now,
  ...(opts.osc7501 === undefined ? {} : { osc7501: opts.osc7501 }),
  ...(opts.osc7577Resume === undefined
    ? {}
    : { osc7577Resume: opts.osc7577Resume }),
  ...(opts.pricingPerMillionTokens === undefined
    ? {}
    : { pricingPerMillionTokens: opts.pricingPerMillionTokens }),
  queryLimits: opts.queryLimits ?? DEFAULT_QUERY_LIMITS,
  rejectFinishOnUnobservedOutput: opts.rejectFinishOnUnobservedOutput === true,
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
      const configFacts = buildInitialConfigFacts(opts);
      const bootstrapProgram =
        configFacts.length > 0
          ? ["begin", AGENT_HARNESS_PROGRAM, ["fact", ...configFacts]]
          : AGENT_HARNESS_PROGRAM;
      yield* journal.commit(bootstrapProgram);
    }
    return buildAgentHost(journal, resolveHostBuildOptions(opts));
  });
