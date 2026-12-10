/**
 * Declarative reactive runtime for `@lionlang/agent`: - Durable `JournaledDatabase` initialized with `harness.json` (append-only conversation log, compaction checkpoints, safety policy, and structured memory ontology: `agent_note`, `agent_decision`, `supersedes`, `active_decision`) - Pure-to-effectful reconciliation loop (`reconcileUntilIdle`, `previewActs`) driven by Lion-derived `want_act` proposals (`compact`, `tool`, `infer`) - Effect-native injectable `ModelAdapter` and `WorkspaceAdapter` (real `fs` or virtual in-memory workspace) - Bounded sliding-window context projection (`order: "-seq", limit`) - CoW subagent branching (`forkSubagent` / `mergeSubagent`) - Formal `proof/refines` verification proving the reactive phase graph refines the external `ready <-> busy` agent contract
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import {
  applyJsonPatches,
  suggestFixes,
} from "@lionlang/core/analysis/autofix";
import { lint } from "@lionlang/core/analysis/lint";
import { run } from "@lionlang/core/evaluation/evaluate";
import { runIncomplete } from "@lionlang/core/evaluation/incomplete";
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
  type ActHandler,
  type ActHandlers,
  type ActOutcome,
  type ActPreview,
  listProposedActs,
  previewActs,
  quoteData,
  reconcileOnce,
} from "@lionlang/core/logic/reconcile";
import { watchQuery } from "@lionlang/core/logic/watch";
import { safeStdlib, stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import {
  createOsc7501Reporter,
  createOsc7577Reporter,
} from "@lionlang/rex/osc";
import { Effect, type Exit, Semaphore } from "effect";
import {
  type AgentBoardAdapter,
  type BoardCommitResult,
  type BoardEvalResult,
  type BoardPostRequest,
  type BoardPostResult,
  type BoardSnapshot,
  type BoardSnapshotOptions,
  createSharedBoardSlot,
  runBoardCommitTool,
  runBoardEvalTool,
  runBoardPostTool,
  type SharedBoardSlot,
} from "./board.ts";
import {
  computeEpochMemory,
  enrichContextMessages,
  executeLionPatchWorkspaceTool,
  type FrozenMemoryEpoch,
  omitUndefined,
  parseJsonIfString,
  type StoredReasoningRow,
  type StoredToolRequestRow,
  type StoredToolResultRow,
  tryParseJsonValue,
} from "./context-helpers.ts";
import contractRefinementProgram from "./contract-refinement.json";
import type { DiagnosticBundle } from "./diagnostics.ts";
import {
  type AgentHook,
  type AtifTrajectoryExport,
  type BudgetPool,
  computeUsageCostUsd,
  createWorkloadGovernanceFacade,
  exportAtifTrajectory,
  type HookContext,
  type HookEffect,
  isFatalHarnessError,
  RecursionLimitError,
  ReturnValidationError,
  renderStructuredInput,
  runHooksForStage,
  type WorkloadDailyCapsUsd,
} from "./governance.ts";
import {
  auditSentenceGrounding,
  DEFAULT_MIN_GROUNDING as DEFAULT_MIN_GROUNDING_IMPL,
  type GroundingAuditOptions,
  type GroundingAuditResult,
} from "./grounding.ts";
import harnessProgram from "./harness.json";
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
  createPolynomialInterfaceFacade,
  type PolynomialInterfaceFacade,
  type PolynomialToolInterfaceTree,
} from "./polynomial-tool-interface.ts";
import {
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
import { resolveForkedChildShell } from "./rex-shell-wiring.ts";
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
  type ConsolidationCheckpoint,
  type ConsolidationResult,
  type ConsolidationVariant,
  type ContextCurationRequest,
  type ContextCurationResult,
  DEFAULT_QUERY_LIMITS,
  filterShellEnv as filterShellEnvImpl,
  isJournalStore,
  truncateMiddleWithSpill as truncateMiddleWithSpillImpl,
} from "./runtime-helpers.ts";
import {
  canSpawnSubagentDepth,
  estimateTokenCountFromLength,
  isToolStepLimitExceeded,
} from "./runtime-kernel.ts";
import {
  type AgentApprovalAction,
  type AgentApprovalMode,
  type AgentCheckResult,
  type AgentContractVerification,
  type AgentPhaseLatency,
  type AgentStatus,
  type AgentTurnResult,
  type ChildPendingApprovalEvent,
  type CodeletAdapter,
  createNodeShellAdapter,
  createNodeWorkspace,
  type ExportDiagnosticBundleOptions,
  type ForkSubagentOptions,
  formatGrepFilesOutput,
  type MetaOptimizeRequest,
  type MetaOptimizeResult,
  type ModelAdapter,
  type PermissionMatchMode,
  type PermissionRuleKind,
  type ShellAdapter,
  type SubagentForkOptions,
  type SubagentInvokeRequest,
  type SubagentInvokeResult,
  sliceReadFileContent,
  type ToolCatalogEntry,
  type WorkspaceAdapter,
} from "./runtime-tools.ts";
import { runStructuralAstTool } from "./structural-ast-tools.ts";
import {
  cleanupSubagentWorktree,
  createSubagentWorktree,
  type SubagentWorktreeHandle,
} from "./subagent-worktree.ts";
import {
  applyAgentReturnGuards,
  assembleAgentDiagnosticBundle,
  buildApprovalCommitForms,
  buildInitialAgentConfigFacts,
  collectAgentTailWarnings,
  readAgentContext,
  readAgentStatus,
  runBoundedLogRead,
  runBoundedSessionsRead,
  runContextCurateArgs,
  runCurateContext,
  runLogDescribeTool,
  runLogSearchTool,
  runOverflowCompaction,
  runSessionsListTool,
  runSessionsSearchTool,
  runShellExecArgs,
} from "./tool-and-status-helpers.ts";
import {
  canPrefetchReadOnlyBatch,
  clampToolBatchConcurrency,
  isReadOnlyParallelAct,
} from "./tool-batch-kernel.ts";
import {
  containsHostOnlyRelationWrite,
  createTraceMemoryFacade,
  HOST_ONLY_TRACE_RELATIONS,
  type TraceMemoryFacade,
} from "./trace-memory.ts";
import {
  type CompileWorkflowRequest,
  type CompileWorkflowResult,
  createHostWorkflowBridge,
  type DispatchWorkflowResult,
  type HostDispatchWorkflowRequest,
} from "./workflow-compiler.ts";

export {
  type AgentBoardAdapter,
  type BoardCommitResult,
  type BoardEvalResult,
  type BoardPostRequest,
  type BoardPostResult,
  type BoardSnapshot,
  type BoardSnapshotOptions,
  createSharedBoardSlot,
  runBoardCommitTool,
  runBoardEvalTool,
  runBoardPostTool,
  type SharedBoardSlot,
} from "./board.ts";
export { makeAgentBindings, makeAgentModule } from "./context-helpers.ts";
export {
  agentStep,
  canonicalizeParamRecord,
  checkWorkflowReturnSchema,
  composeReparametrizations,
  composeWorkflowOptics,
  DEFAULT_OPTIC_INLINE_RESIDUAL_MAX_CHARS,
  DEFAULT_OPTIC_MAX_COPLAY_DEPTH,
  DEFAULT_OPTIC_STAGE_COST_ESTIMATE,
  type DeclarativeWorkflowResult,
  identityReparametrization,
  makeWorkflowBindings,
  mergeParamRecords,
  parallel,
  parallelWorkflowOptics,
  phase,
  pipeline,
  recordOpticResidualRef,
  reparametrization2Cell,
  reparametrizeWorkflowOptic,
  resolveOpticResidualPayload,
  runDeclarativeWorkflow,
  runWorkflowOptic,
  runWorkflowOpticFeedbackLoop,
  type WorkflowAgentStepSpec,
  type WorkflowCoplayContext,
  type WorkflowCoplayHandler,
  type WorkflowCoplayOutput,
  type WorkflowCoplaySignal,
  type WorkflowOpticCoplayTraceEntry,
  type WorkflowOpticFeedbackLoopOptions,
  type WorkflowOpticFeedbackLoopResult,
  type WorkflowOpticLeafSpec,
  type WorkflowOpticNode,
  type WorkflowOpticParSpec,
  type WorkflowOpticResidualRef,
  type WorkflowOpticResult,
  type WorkflowOpticRunOptions,
  type WorkflowOpticSeqSpec,
  type WorkflowParallelStepSpec,
  type WorkflowParamRecord,
  type WorkflowPhaseStepSpec,
  type WorkflowPipelineStepSpec,
  type WorkflowReparametrization2Cell,
  type WorkflowStepSpec,
  workflowOptic,
} from "./declarative-workflow.ts";
export {
  buildDiagnosticBundle,
  collectRedactionSecrets,
  DIAGNOSTIC_PRIVACY_WARNING,
  DIAGNOSTIC_REDACTED,
  type DiagnosticBundle,
  type DiagnosticBundleInput,
  redactDiagnosticText,
  redactSessionNonce,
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
export { auditSentenceGrounding } from "./grounding.ts";
export {
  canNonHumanMutateHostRelation,
  isBoardPostCountWithinCap,
  isTaskStalledAt,
  resolvePermissionDecisionRank,
} from "./harness-permissions-kernel.ts";
export {
  approvePolynomialReshape,
  beginPolynomialTurn,
  buildPolynomialInterfaceFacts,
  buildPolynomialStateFactAtom,
  checkPolynomialEpochSafety,
  commitEpochGatedReshape,
  computePolynomialTokenSavings,
  createInitialPolynomialEpochState,
  createPolynomialInterfaceFacade,
  DEFAULT_AGENT_POLYNOMIAL_TREE,
  DEFAULT_TOKENS_PER_TOOL_SCHEMA,
  finishPolynomialTurn,
  getActivePolynomialPositions,
  getActivePolynomialToolNames,
  type PolynomialDirectionCheckResult,
  type PolynomialEpochRuntimeState,
  type PolynomialInterfaceFacade,
  type PolynomialInterfaceState,
  type PolynomialReshapeOutcome,
  type PolynomialTokenSavings,
  type PolynomialToolInterfaceTree,
  type PolynomialToolPosition,
  type PolynomialTreeValidationResult,
  stagePolynomialReshape,
  type ToolDirectionSchema,
  validatePolynomialInterfaceTree,
  validateToolOutputAgainstDirection,
} from "./polynomial-tool-interface.ts";
export {
  canCommitEpochReshape,
  computeEpochReshapeNextEpoch,
  estimateCatalogSchemaTokens,
  isActiveSchemaEpochSafe,
  isFiniteTreeDepthWithinBound,
} from "./polynomial-tool-interface-kernel.ts";
export {
  createAgentRexShellAdapter,
  isRexShellAdapter,
  type ResolveAgentRexShellOptions,
  resolveDefaultAgentShellAdapter,
} from "./rex-shell-wiring.ts";
export {
  type AgentAutoCompactMode,
  type AgentCodeletFact,
  type AgentContextMessage,
  type AgentL0Entry,
  type AgentMemoryDecision,
  type AgentMemoryNote,
  type AgentMemorySnapshot,
  type AgentModelPricing,
  type AgentModelRequest,
  type AgentModelResponse,
  type AgentModelUsage,
  type AgentResourceMeter,
  type AgentToolCall,
  type AgentUsageSummary,
  applyMultiEditOperations,
  type CodeletReflexRequest,
  type CodeletReflexResponse,
  type ConsolidationCheckpoint,
  type ConsolidationResult,
  type ConsolidationVariant,
  type ConsolidationVariantScore,
  type ContextCurationRequest,
  type ContextCurationResult,
  type MiddleTruncateOptions,
  type MultiEditOperation,
  type OsSandboxMode,
  resolveOsSandboxSpawnArgs,
  type ShellEnvironmentPolicy,
  type ShellExecResult,
} from "./runtime-helpers.ts";
export {
  type AgentApprovalAction,
  type AgentApprovalMode,
  type AgentCheckResult,
  type AgentContractVerification,
  type AgentHeldAction,
  type AgentPendingApproval,
  type AgentPhaseLatency,
  type AgentStatus,
  type AgentTurnResult,
  type ChildPendingApproval,
  type ChildPendingApprovalEvent,
  type CodeletAdapter,
  createEmptyPhaseLatency,
  createMemoryWorkspace,
  createNodeShellAdapter,
  createNodeWorkspace,
  type ExportDiagnosticBundleOptions,
  type ForkSubagentOptions,
  formatGrepFilesOutput,
  grepTextLinesWithContext,
  type MetaOptimizeCandidate,
  type MetaOptimizeIterationScore,
  type MetaOptimizeRequest,
  type MetaOptimizeResult,
  type MetaOptimizeTask,
  type MetaOptimizeYardstickConfig,
  type ModelAdapter,
  type NodeShellAdapterOptions,
  type PermissionMatchMode,
  type PermissionRuleKind,
  type ShellAdapter,
  type SubagentForkOptions,
  type SubagentInvokeRequest,
  type SubagentInvokeResult,
  type SubagentTrajectorySlice,
  sliceReadFileContent,
  type ToolCatalogEntry,
  type WorkspaceAdapter,
} from "./runtime-tools.ts";
export {
  cleanupSubagentWorktree,
  createSubagentWorktree,
  type SubagentWorktreeCleanupResult,
  type SubagentWorktreeHandle,
} from "./subagent-worktree.ts";
export {
  isReadOnlyParallelAct,
  isReadOnlyParallelTool,
  isReadOnlyShellCommand,
} from "./tool-batch-kernel.ts";

export interface AgentHostOptions {
  readonly agentId?: string;
  readonly approvalMode?: AgentApprovalMode;
  readonly attestationSecretKey?: Buffer;
  readonly autoCompactMode?: AgentAutoCompactMode;
  readonly board?: AgentBoardAdapter;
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
  readonly onPendingApproval?: (event: ChildPendingApprovalEvent) => void;
  readonly osc7501?: boolean;
  readonly osc7577Resume?: {
    readonly argv: readonly string[];
    readonly cwd?: string;
  };
  readonly polynomialInterfaceTree?: PolynomialToolInterfaceTree;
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
  readonly workspaceRoot?: string;
}

export interface AgentHost {
  readonly agentId: string;
  readonly auditSentenceGrounding: (
    markdown: string,
    options?: GroundingAuditOptions
  ) => Promise<GroundingAuditResult>;
  readonly checkLion: (
    programOrJson: unknown,
    applyFixes?: boolean
  ) => AgentCheckResult;
  readonly clearPermissionRule: (
    kind: PermissionRuleKind,
    tool: string,
    matchMode: PermissionMatchMode,
    pattern: string
  ) => {
    readonly ok: boolean;
    readonly revision: number;
  };
  readonly commitBoard: (
    programOrJson: unknown,
    options?: {
      readonly expectedRevision?: number;
      readonly idempotencyKey?: string;
    }
  ) => Promise<BoardCommitResult>;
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
  readonly compileTraceWorkflow: (
    req: CompileWorkflowRequest
  ) => Promise<CompileWorkflowResult>;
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
  readonly decideChildApproval: (
    childRunId: string,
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
  readonly dispatchCompiledWorkflow: (
    req: HostDispatchWorkflowRequest
  ) => Promise<DispatchWorkflowResult>;
  readonly evalBoard: (programOrJson: unknown) => Promise<BoardEvalResult>;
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
  readonly getBoard: () => Promise<AgentBoardAdapter>;
  readonly getBoardSnapshot: (
    options?: BoardSnapshotOptions
  ) => Promise<BoardSnapshot>;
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
  readonly polynomialInterface?: PolynomialInterfaceFacade | undefined;
  readonly postBoardMessage: (
    req: Omit<BoardPostRequest, "author"> & { readonly author?: string }
  ) => Promise<BoardPostResult>;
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
  readonly proposalQueue: ReturnType<
    typeof createWorkloadGovernanceFacade
  >["proposalQueue"];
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
  readonly setPermissionRule: (
    kind: PermissionRuleKind,
    tool: string,
    matchMode: PermissionMatchMode,
    pattern: string,
    reason?: string
  ) => {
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
  readonly traceMemory: TraceMemoryFacade;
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
  readonly workloadBudget: ReturnType<
    typeof createWorkloadGovernanceFacade
  >["workloadBudget"];
}

interface ResolvedHostBuildOptions {
  readonly agentId: string;
  readonly attestationSecretKey?: Buffer;
  readonly boardSlot: SharedBoardSlot;
  readonly bubbleApproval?: (event: ChildPendingApprovalEvent) => void;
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
  readonly onPendingApproval?: (event: ChildPendingApprovalEvent) => void;
  readonly osc7501?: boolean;
  readonly osc7577Resume?: {
    readonly argv: readonly string[];
    readonly cwd?: string;
  };
  readonly polynomialInterfaceTree?: PolynomialToolInterfaceTree;
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly queryLimits: ExecutionLimits;
  readonly rejectFinishOnUnobservedOutput: boolean;
  readonly returnSchema?: unknown;
  readonly shell?: ShellAdapter;
  readonly subagentRunId?: string;
  readonly systemPrompt?: string;
  readonly validateReturn?: (
    parsed: unknown,
    rawText: string
  ) => string | undefined;
  readonly workspace: WorkspaceAdapter;
  readonly workspaceRoot?: string;
}

interface InferHandlerResult extends AgentModelResponse {
  readonly __returnValidationRetryFeedback?: string;
}

export const filterShellEnv = filterShellEnvImpl;

export const truncateMiddleWithSpill = truncateMiddleWithSpillImpl;

export const DEFAULT_MIN_GROUNDING: number = DEFAULT_MIN_GROUNDING_IMPL;

const SIGNED_STEER_RE = /^\[user-steer:([0-9a-f]+)\] ([\s\S]*)$/;

export const WORKFLOW_COMBINATOR_BINDINGS: readonly string[] = [
  "workflow/agent",
  "workflow/phase",
  "workflow/parallel",
  "workflow/pipeline",
  "workflow/run",
  "workflow/optic",
  "workflow/composeOptics",
  "workflow/parallelOptics",
  "workflow/reparametrize",
  "workflow/runOptic",
  "workflow/runOpticLoop",
];

export const AGENT_HARNESS_PROGRAM: readonly unknown[] = harnessProgram;

export const AGENT_CONTRACT_REFINEMENT_PROGRAM: readonly unknown[] =
  contractRefinementProgram;

const defaultModelAdapter: ModelAdapter = {
  generate: () =>
    Effect.fail(
      new Error(
        "No ModelAdapter configured on AgentHost; supply `model` in createAgentHost options."
      )
    ),
  summarize: (messages) =>
    Effect.succeed(
      `Summary of ${messages.length} turns: ${(messages.slice(-3).map((m) => `${m.role}: ${m.content.slice(0, 80)}`)).join(" | ")}`
    ),
};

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

export const estimateTokens = (text: string): number =>
  estimateTokenCountFromLength(text.length);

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
  const spillOrder: { readonly bytes: number; readonly id: string }[] = [] as {
    readonly bytes: number;
    readonly id: string;
  }[];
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
    const forms: unknown[] = [] as unknown[];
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
    } catch (_err) {}
  };
  const capAndSpillOutput = (toolName: string, value: unknown): unknown => {
    spillCounter += 1;
    const spillId = `spill:${toolName}:${journal.revision}:${spillCounter}`;
    return truncateMiddleWithSpill(value, {
      maxChars: options.maxToolOutputChars,
      onSpill: (id, fullText) => {
        return recordToolSpill(toolName, id, fullText);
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
  const childHosts = new Map<string, AgentHost>();
  const hostCommit = (program: unknown) => {
    try {
      const committed = Effect.runSync(journal.commit(program));
      return { ok: true, revision: committed.revision, value: committed.value };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : String(err),
        ok: false,
        revision: journal.revision,
      };
    }
  };
  const polynomialInterface =
    options.polynomialInterfaceTree === undefined
      ? undefined
      : createPolynomialInterfaceFacade(
          options.polynomialInterfaceTree,
          (factAtom) => {
            hostCommit(["fact", factAtom]);
          },
          readLatestSystemPromptEpoch(journal)
        );
  const commitMemoryRestricted = (programOrJson: unknown) => {
    try {
      const program = parseJsonIfString(programOrJson);
      const forbiddenRelation = containsHostOnlyRelationWrite(program);
      if (forbiddenRelation !== undefined) {
        return {
          error: `Relation "${forbiddenRelation}" is host-only and cannot be mutated via memory-commit.`,
          ok: false,
          revision: journal.revision,
        };
      }
      const writableRelations = [...journal.database.relations.keys()].filter(
        (rel) => !HOST_ONLY_TRACE_RELATIONS.has(rel)
      );
      const committed = Effect.runSync(
        journal.commit(program, {
          permissions: {
            declareRelations: false,
            declareSchemas: false,
            mutateInvariants: false,
            mutateRules: false,
            persistDefinitions: false,
            writableRelations,
          },
        })
      );
      return { ok: true, revision: committed.revision, value: committed.value };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : String(err),
        ok: false,
        revision: journal.revision,
      };
    }
  };
  const bubbleApproval = (event: ChildPendingApprovalEvent): void => {
    hostCommit([
      "fact",
      [
        "child_pending_approval",
        quoteData(event.childRunId),
        quoteData(event.callId),
        quoteData(event.tool),
        quoteData(event.args),
        "pending",
      ],
    ]);
    if (options.onPendingApproval !== undefined) {
      options.onPendingApproval(event);
    }
    if (options.bubbleApproval !== undefined) {
      options.bubbleApproval(event);
    }
  };
  const emitPendingApprovalsToParent = (st: AgentStatus): void => {
    if (options.bubbleApproval === undefined) {
      return;
    }
    for (const p of st.pendingApprovals) {
      options.bubbleApproval({
        args: p.args,
        callId: p.id,
        childRunId: options.subagentRunId ?? "subagent",
        depth: options.depth,
        tool: p.tool,
        turnSeq: p.turnSeq,
      });
    }
  };
  const commitMemory = (programOrJson: unknown, idempotencyKey?: string) => {
    try {
      const program = parseJsonIfString(programOrJson);
      const forbiddenRelation = containsHostOnlyRelationWrite(program);
      if (forbiddenRelation !== undefined) {
        return {
          error: `Relation "${forbiddenRelation}" is host-only and cannot be mutated via commitMemory/memory-commit.`,
          ok: false,
          revision: journal.revision,
        };
      }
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
  const queryMemory = (programOrJson: unknown, incomplete = false) => {
    try {
      const program = parseJsonIfString(programOrJson);
      const value = Effect.runSync(
        incomplete
          ? runIncomplete(program, safeStdlib, {
              database: journal.database,
              limits: options.queryLimits,
              permissions: { readOnly: true },
            })
          : run(program, safeStdlib, {
              database: journal.database,
              limits: options.queryLimits,
              permissions: { readOnly: true },
            })
      );
      return { ok: true, revision: journal.revision, value };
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
      return { ok: true, revision: journal.revision, value };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : String(err),
        ok: false,
        revision: journal.revision,
      };
    }
  };
  const getContext = (limit = options.contextLimit) =>
    readAgentContext(journal, limit);
  let frozenEpoch: FrozenMemoryEpoch | undefined;
  const getUsageSummary = (): AgentUsageSummary => computeUsageSummary(journal);
  const getStatus = (): AgentStatus => readAgentStatus(journal);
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
  ): ContextCurationResult =>
    runCurateContext(
      journal,
      commitMemory,
      () => getStatus().activeTokens,
      request
    );
  const requestOverflowCompaction = (upTo?: number) =>
    runOverflowCompaction(journal, commitMemory, upTo);
  const buildChildHostOptions = (
    forkOpts: SubagentForkOptions,
    childRunId?: string
  ): ResolvedHostBuildOptions => {
    const inheritedBudget =
      forkOpts.budgetPool ??
      (forkOpts.inheritBudgetPool === false ? undefined : options.budgetPool);
    const isolatedWorkspace =
      forkOpts.workspace ??
      (forkOpts.workspaceRoot === undefined
        ? options.workspace
        : createNodeWorkspace(forkOpts.workspaceRoot));
    const isolatedShell = resolveForkedChildShell(
      forkOpts.shell,
      forkOpts.workspaceRoot,
      options.shell,
      (cwd) => createNodeShellAdapter({ cwd })
    );
    return {
      ...options,
      ...omitUndefined({
        budgetPool: inheritedBudget,
        bubbleApproval,
        maxToolSteps: forkOpts.maxToolSteps ?? options.maxToolSteps,
        onPendingApproval: forkOpts.onPendingApproval,
        pricingPerMillionTokens:
          forkOpts.pricingPerMillionTokens ?? options.pricingPerMillionTokens,
        returnSchema: forkOpts.returnSchema ?? options.returnSchema,
        shell: isolatedShell,
        subagentRunId: childRunId ?? forkOpts.name ?? "subagent",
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
      agentId: `${options.agentId}/${forkOpts.name ?? "subagent"}`,
      boardSlot:
        forkOpts.board === undefined
          ? options.boardSlot
          : createSharedBoardSlot(forkOpts.board),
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
    const childHost = buildAgentHost(
      branch.journal,
      buildChildHostOptions(forkOpts, branch.name)
    );
    childHosts.set(branch.name, childHost);
    return { branch, host: childHost };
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
    } catch (_err) {}
  };
  const executeSubagentFork = async (
    runId: string,
    parentSeq: number,
    request: SubagentInvokeRequest
  ): Promise<SubagentInvokeResult> => {
    const childDepth = options.depth + 1;
    const wtHandle: SubagentWorktreeHandle | undefined =
      request.workspaceMode === "worktree"
        ? createSubagentWorktree(
            request.workspaceRoot ?? options.workspaceRoot ?? process.cwd(),
            runId
          )
        : undefined;
    try {
      const __d0 = await forkSubagent({
        ...omitUndefined({
          allowedTools: request.allowedTools,
          blockedTools: request.blockedTools,
          model: request.model,
          pricingPerMillionTokens: request.pricingPerMillionTokens,
          returnSchema: request.returnSchema,
          scopedDefinitions: request.helperDefinitions,
          systemPrompt: request.instructions,
          validateReturn: request.validateReturn,
          workspaceRoot:
            wtHandle === undefined
              ? request.workspaceRoot
              : wtHandle.worktreeDir,
        }),
        name: request.name ?? runId,
      });
      const childHost = __d0.host;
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
        if (wtHandle !== undefined) {
          cleanupSubagentWorktree(wtHandle, {
            reason: "hook_short_circuit",
            saveWipOnDirty: true,
          });
        }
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
      const wtCleanup =
        wtHandle === undefined
          ? undefined
          : cleanupSubagentWorktree(wtHandle, {
              reason: "completed",
              saveWipOnDirty: true,
            });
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
        ...(wtCleanup === undefined
          ? {}
          : { wipSaved: wtCleanup.wipSaved, worktreeBranch: wtCleanup.branch }),
        usage: childHost.getUsageSummary(),
      };
    } catch (subErr) {
      if (wtHandle !== undefined) {
        cleanupSubagentWorktree(wtHandle, {
          reason: "failed_or_cancelled",
          saveWipOnDirty: true,
        });
      }
      throw subErr;
    }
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
          (content) =>
            capAndSpillOutput(
              "read-file",
              sliceReadFileContent(
                content,
                typeof args.startLine === "number" ? args.startLine : undefined,
                typeof args.endLine === "number" ? args.endLine : undefined
              )
            )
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
      case "multi-edit": {
        if (options.workspace.multiEdit === undefined) {
          return Effect.fail(
            new Error(
              "multi-edit is not supported by the configured WorkspaceAdapter."
            )
          );
        }
        const rawEdits = Array.isArray(args.edits)
          ? (args.edits as readonly Record<string, unknown>[])
          : ([] as readonly Record<string, unknown>[]);
        const ops = rawEdits.map((it: Record<string, unknown>) => ({
          newString: String(it.newString ?? it["new-string"] ?? ""),
          oldString: String(it.oldString ?? it["old-string"] ?? ""),
        }));
        return Effect.map(
          options.workspace.multiEdit(String(args.path ?? ""), ops),
          (updated: string) => capAndSpillOutput("multi-edit", updated)
        );
      }
      case "lion-patch":
        return executeLionPatchWorkspaceTool(
          options.workspace,
          args,
          capAndSpillOutput
        );
      case "write-file":
        return options.workspace.writeFile === undefined
          ? Effect.fail(
              new Error(
                "write-file is not supported by the configured WorkspaceAdapter."
              )
            )
          : Effect.map(
              options.workspace.writeFile(
                String(args.path ?? ""),
                String(args.content ?? "")
              ),
              (written) => capAndSpillOutput("write-file", written)
            );
      case "glob-files":
        return options.workspace.globFiles === undefined
          ? Effect.fail(
              new Error(
                "glob-files is not supported by the configured WorkspaceAdapter."
              )
            )
          : Effect.map(
              options.workspace.globFiles(
                String(args.pattern ?? "*"),
                args.path === undefined || args.path === null
                  ? "."
                  : String(args.path),
                typeof args.maxResults === "number" ? args.maxResults : 100
              ),
              (matched) => capAndSpillOutput("glob-files", matched)
            );
      case "grep-files":
        return options.workspace.grepFiles === undefined
          ? Effect.fail(
              new Error(
                "grep-files is not supported by the configured WorkspaceAdapter."
              )
            )
          : Effect.map(
              options.workspace.grepFiles(
                String(args.pattern ?? ""),
                args.path === undefined || args.path === null
                  ? "."
                  : String(args.path),
                typeof args.maxMatches === "number" ? args.maxMatches : 50,
                typeof args.contextLines === "number"
                  ? args.contextLines
                  : undefined,
                typeof args.maxBytes === "number" ? args.maxBytes : undefined
              ),
              (hits) =>
                capAndSpillOutput(
                  "grep-files",
                  formatGrepFilesOutput(
                    hits,
                    typeof args.maxBytes === "number"
                      ? args.maxBytes
                      : undefined
                  )
                )
            );
      case "lion-check":
        return Effect.succeed(
          capAndSpillOutput(
            "lion-check",
            checkLion(args.programJson, args.applyFixes === true)
          )
        );
      case "lion-view":
        return runStructuralAstTool(
          "lion-view",
          options.workspace,
          args,
          capAndSpillOutput
        );
      case "lion-edit":
        return runStructuralAstTool(
          "lion-edit",
          options.workspace,
          args,
          capAndSpillOutput
        );
      case "lion-rename":
        return runStructuralAstTool(
          "lion-rename",
          options.workspace,
          args,
          capAndSpillOutput
        );
      case "lion-refs":
        return runStructuralAstTool(
          "lion-refs",
          options.workspace,
          args,
          capAndSpillOutput
        );
      case "lion-find":
        return runStructuralAstTool(
          "lion-find",
          options.workspace,
          args,
          capAndSpillOutput
        );
      case "lion-holes":
        return runStructuralAstTool(
          "lion-holes",
          options.workspace,
          args,
          capAndSpillOutput
        );
      case "lion-move":
        return runStructuralAstTool(
          "lion-move",
          options.workspace,
          args,
          capAndSpillOutput
        );
      case "lion-doc":
        return runStructuralAstTool(
          "lion-doc",
          options.workspace,
          args,
          capAndSpillOutput
        );
      case "lion-eval":
        return Effect.succeed(
          capAndSpillOutput(
            "lion-eval",
            queryMemory(
              args.programJson ?? args.program,
              args.incomplete === true
            )
          )
        );
      case "board-post":
        return runBoardPostTool(
          options.boardSlot,
          options.agentId,
          args,
          capAndSpillOutput
        );
      case "board-eval":
        return runBoardEvalTool(options.boardSlot, args, capAndSpillOutput);
      case "board-commit":
        return runBoardCommitTool(options.boardSlot, args, capAndSpillOutput);
      case "context-curate":
        return Effect.succeed(
          runContextCurateArgs(
            args,
            journal.revision,
            () => getStatus().activeTokens,
            curateContext
          )
        );
      case "shell-exec":
        return runShellExecArgs(args, options.shell, capAndSpillOutput);
      case "memory-commit":
        return Effect.succeed(
          capAndSpillOutput(
            "memory-commit",
            commitMemoryRestricted(args.programJson)
          )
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
            queryMemory(
              args.programJson ?? args.program,
              args.incomplete === true
            )
          )
        );
      case "log-search":
        return Effect.succeed(
          runLogSearchTool(
            args,
            options.maxRetrievalRows,
            queryMemory,
            capAndSpillOutput
          )
        );
      case "log-read":
        return Effect.succeed(
          runBoundedLogRead(
            args,
            options.maxRetrievalRows,
            queryMemory,
            capAndSpillOutput
          )
        );
      case "log-describe":
        return Effect.succeed(
          runLogDescribeTool(
            args,
            options.maxRetrievalRows,
            queryMemory,
            capAndSpillOutput
          )
        );
      case "sessions-list":
        return Effect.succeed(
          runSessionsListTool(
            args,
            options.maxRetrievalRows,
            queryMemory,
            capAndSpillOutput
          )
        );
      case "sessions-search":
        return Effect.succeed(
          runSessionsSearchTool(
            args,
            options.maxRetrievalRows,
            queryMemory,
            capAndSpillOutput
          )
        );
      case "sessions-read":
        return Effect.succeed(
          runBoundedSessionsRead(
            args,
            options.maxRetrievalRows,
            queryMemory,
            capAndSpillOutput
          )
        );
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
      try: () =>
        collectAgentTailWarnings({
          ...omitUndefined({
            budgetPool: options.budgetPool,
            contextWindow: options.contextWindow,
            contextWindowWarnFraction: options.contextWindowWarnFraction,
            contextWindowWarningText: options.contextWindowWarningText,
            pricingPerMillionTokens: options.pricingPerMillionTokens,
          }),
          resourceMeter,
        }),
    });
  const applyReturnAndOutputGuards = (
    res: AgentModelResponse
  ): Effect.Effect<InferHandlerResult, Error> =>
    Effect.suspend(() => {
      const outcome = applyAgentReturnGuards({
        ...omitUndefined({
          returnSchema: options.returnSchema,
          validateReturn: options.validateReturn,
        }),
        attempts: returnValidationAttempts,
        database: journal.database,
        limits: options.queryLimits,
        maxReturnValidationRetries: options.maxReturnValidationRetries,
        rejectFinishOnUnobservedOutput: options.rejectFinishOnUnobservedOutput,
        res,
      });
      returnValidationAttempts = outcome.attempts;
      if (outcome.fatalError !== undefined) {
        pendingFatalError = outcome.fatalError;
        return Effect.fail(outcome.fatalError);
      }
      return Effect.succeed(outcome.result ?? res);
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
        return { coveredUpTo: upTo, summary, tokens: estimateTokens(summary) };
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
        const __d2 = computeEpochMemory(cutoff, decisions, notes, frozenEpoch);
        const epoch = __d2.epoch;
        const frozenMemory = __d2.frozenMemory;
        const memoryDelta = __d2.memoryDelta;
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
          ...(polynomialInterface === undefined
            ? {}
            : {
                activePolynomialState:
                  polynomialInterface.getState().activeState,
                activePolynomialTools: polynomialInterface.getActiveToolNames(),
                activeSchemaEpoch:
                  polynomialInterface.getState().activeSchemaEpoch,
              }),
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
  const protocol = createAgentProtocol({ nextCompactionSeq, nextMessageSeq });
  const reconcileWithParallelReads = (maxSteps: number) =>
    Effect.gen(function* () {
      const cap = Math.max(1, maxSteps);
      const executed = [] as ActOutcome[];
      const loopStartedMs = options.nowMs();
      let modelMs = 0;
      let toolMs = 0;
      let parallelReadWaves = 0;
      let parallelReadCalls = 0;
      let totalTurns = 0;
      const buildLatency = () => {
        const wallMs = Math.max(0, options.nowMs() - loopStartedMs);
        const reconcileMs = Math.max(0, wallMs - modelMs - toolMs);
        return {
          modelMs,
          parallelReadCalls,
          parallelReadWaves,
          reconcileMs,
          toolMs,
          totalTurns,
        } as AgentPhaseLatency;
      };
      for (let step = 0; step < cap; step += 1) {
        const proposals = yield* listProposedActs(journal, protocol);
        if (proposals.length === 0) {
          return {
            executed,
            latency: buildLatency(),
            revision: journal.revision,
            status: "idle" as const,
            steps: step,
          };
        }
        const allRead = proposals.every(
          (p) =>
            p.kind === "tool" &&
            isReadOnlyParallelAct(
              String(
                (
                  (p.payload ?? {}) as {
                    readonly args?: { readonly command?: unknown };
                    readonly tool?: string;
                  }
                ).tool ?? ""
              ),
              String(
                (
                  (p.payload ?? {}) as {
                    readonly args?: { readonly command?: unknown };
                    readonly tool?: string;
                  }
                ).args?.command ?? ""
              )
            )
        );
        const anyMut = proposals.some(
          (p) =>
            !(
              p.kind === "tool" &&
              isReadOnlyParallelAct(
                String(
                  (
                    (p.payload ?? {}) as {
                      readonly args?: { readonly command?: unknown };
                      readonly tool?: string;
                    }
                  ).tool ?? ""
                ),
                String(
                  (
                    (p.payload ?? {}) as {
                      readonly args?: { readonly command?: unknown };
                      readonly tool?: string;
                    }
                  ).args?.command ?? ""
                )
              )
            )
        );
        const wrapTimed = (
          fn: ActHandler | undefined,
          onDone: (ms: number) => void
        ) =>
          ((payload, act) =>
            Effect.gen(function* () {
              const t0 = options.nowMs();
              const ex = yield* Effect.exit(
                fn === undefined
                  ? Effect.fail(new Error("Missing act handler."))
                  : fn(payload, act)
              );
              onDone(Math.max(0, options.nowMs() - t0));
              return yield* ex;
            })) as ActHandler;
        const timedInfer = wrapTimed(handlers.infer, (ms) => {
          totalTurns += 1;
          modelMs += ms;
        });
        const timedTool = wrapTimed(handlers.tool, (ms) => {
          toolMs += ms;
        });
        let stepHandlers: ActHandlers = {
          ...handlers,
          infer: timedInfer,
          tool: timedTool,
        };
        if (canPrefetchReadOnlyBatch(proposals.length, allRead, anyMut)) {
          const concurrency = clampToolBatchConcurrency(proposals.length, 8);
          const prefetched = new Map<string, Exit.Exit<unknown, Error>>();
          const waveT0 = options.nowMs();
          const entries = yield* Effect.forEach(
            proposals,
            (p) =>
              Effect.gen(function* () {
                const ex = yield* Effect.exit(
                  executeGuardedTool(
                    String(
                      (
                        (p.payload ?? {}) as {
                          readonly args?: Record<string, unknown>;
                          readonly tool?: string;
                        }
                      ).tool ?? ""
                    ),
                    (
                      (p.payload ?? {}) as {
                        readonly args?: Record<string, unknown>;
                        readonly tool?: string;
                      }
                    ).args ?? {}
                  )
                );
                return { ex, id: p.id };
              }),
            { concurrency }
          );
          toolMs += Math.max(0, options.nowMs() - waveT0);
          parallelReadWaves += 1;
          parallelReadCalls += proposals.length;
          for (const entry of entries) {
            prefetched.set(entry.id, entry.ex);
          }
          stepHandlers = {
            ...handlers,
            infer: timedInfer,
            tool: (payload, act) => {
              const cached = prefetched.get(act.id);
              if (cached !== undefined) {
                return cached;
              }
              return timedTool(payload, act);
            },
          };
        }
        const res = yield* reconcileOnce(journal, stepHandlers, protocol);
        for (const item of res.executed) {
          executed.push(item);
        }
        if (res.executed.length === 0) {
          return {
            executed,
            latency: buildLatency(),
            revision: res.revision,
            status: "idle" as const,
            steps: step + 1,
          };
        }
      }
      return {
        executed,
        latency: buildLatency(),
        revision: journal.revision,
        status: "bounded" as const,
        steps: cap,
      };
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
    if (polynomialInterface !== undefined) {
      polynomialInterface.beginTurn();
    }
    let runResult: Effect.Success<
      ReturnType<typeof reconcileWithParallelReads>
    >;
    try {
      runResult = await Effect.runPromise(
        reconcileWithParallelReads(submitOptions.maxSteps ?? 16)
      );
    } catch (turnErr) {
      if (polynomialInterface !== undefined) {
        polynomialInterface.finishTurn();
      }
      throw turnErr;
    }
    if (polynomialInterface !== undefined) {
      polynomialInterface.finishTurn();
    }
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
    emitPendingApprovalsToParent(status);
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
      latency: runResult.latency,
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
    return { changed: res.changed, revision: res.revision };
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
          return onUpdate(getStatus());
        }
      )
    );
    return { status: getStatus(), stop: watched.stop };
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
    return { ok: res.ok, phase: getStatus().phase, revision: res.revision };
  };
  const auditSentenceGroundingMethod = (
    markdown: string,
    auditOptions?: GroundingAuditOptions
  ): Promise<GroundingAuditResult> =>
    Effect.runPromise(auditSentenceGrounding(journal, markdown, auditOptions));
  const __d3 = createWorkloadGovernanceFacade(
    journal,
    options.nowMs,
    options.dailyUsdCap
  );
  const proposalQueue = __d3.proposalQueue;
  const workloadBudget = __d3.workloadBudget;
  const traceMemory = createTraceMemoryFacade({
    ...omitUndefined({
      attestationSecretKey: options.attestationSecretKey,
      pricingPerMillionTokens: options.pricingPerMillionTokens,
    }),
    consolidationCtx: {
      journal,
      pricingKnown: options.pricingPerMillionTokens !== undefined,
      queryLimits: options.queryLimits,
      tryPromoteWinner,
    },
    journal,
    l0MaxChars: options.l0MaxChars,
    l0MaxEntries: options.l0MaxEntries,
    model: options.model,
    nowMs: options.nowMs,
    proposalQueue,
    workloadBudget,
  });
  const __d4 = createHostWorkflowBridge({
    executeTool: (tool, args) =>
      Effect.runPromise(executeGuardedTool(tool, args)),
    journal,
    submitFallback: submitUserMessage,
  });
  const compileTraceWorkflow = __d4.compileTraceWorkflow;
  const dispatchCompiledWorkflow = __d4.dispatchCompiledWorkflow;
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
        reconcileWithParallelReads(resumeOptions.maxSteps ?? 16)
      );
      steps = runResult.steps;
    }
    const status = getStatus();
    emitPendingApprovalsToParent(status);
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
    const res = hostCommit(["begin", ...forms]);
    return { mode, ok: res.ok, revision: res.revision };
  };
  const setPermissionRule = (
    kind: PermissionRuleKind,
    tool: string,
    matchMode: PermissionMatchMode,
    pattern: string,
    reason = "host_policy"
  ) => {
    const atom =
      kind === "deny"
        ? [
            "permission_deny",
            quoteData(tool),
            quoteData(matchMode),
            quoteData(pattern),
            quoteData(reason),
          ]
        : kind === "ask"
          ? [
              "permission_ask",
              quoteData(tool),
              quoteData(matchMode),
              quoteData(pattern),
              quoteData(reason),
            ]
          : [
              "permission_allow",
              quoteData(tool),
              quoteData(matchMode),
              quoteData(pattern),
            ];
    const res = hostCommit(["fact", atom]);
    return { ok: res.ok, revision: res.revision };
  };
  const clearPermissionRule = (
    kind: PermissionRuleKind,
    tool: string,
    matchMode: PermissionMatchMode,
    pattern: string
  ) => {
    const form =
      kind === "deny"
        ? [
            "retract",
            [
              "permission_deny",
              quoteData(tool),
              quoteData(matchMode),
              quoteData(pattern),
              "?r",
            ],
            {
              where: [
                "permission_deny",
                quoteData(tool),
                quoteData(matchMode),
                quoteData(pattern),
                "?r",
              ],
            },
          ]
        : kind === "ask"
          ? [
              "retract",
              [
                "permission_ask",
                quoteData(tool),
                quoteData(matchMode),
                quoteData(pattern),
                "?r",
              ],
              {
                where: [
                  "permission_ask",
                  quoteData(tool),
                  quoteData(matchMode),
                  quoteData(pattern),
                  "?r",
                ],
              },
            ]
          : [
              "retract",
              [
                "permission_allow",
                quoteData(tool),
                quoteData(matchMode),
                quoteData(pattern),
              ],
            ];
    const res = hostCommit(form);
    return { ok: res.ok, revision: res.revision };
  };
  const decideChildApproval = async (
    childRunId: string,
    callId: string,
    action: AgentApprovalAction,
    decideOptions: {
      readonly editedArgs?: Readonly<Record<string, unknown>>;
      readonly maxSteps?: number;
      readonly note?: string;
      readonly reconcile?: boolean;
    } = {}
  ) => {
    const resolvedStatus =
      action === "approve"
        ? "approved"
        : action === "edit"
          ? "edited"
          : "skipped";
    const directChild = childHosts.get(childRunId);
    let childRes:
      | {
          readonly error?: string;
          readonly ok: boolean;
          readonly phase: string;
          readonly revision: number;
          readonly steps: number;
        }
      | undefined;
    if (directChild === undefined) {
      for (const candidate of childHosts.values()) {
        const nested = await candidate.decideChildApproval(
          childRunId,
          callId,
          action,
          decideOptions
        );
        if (nested.ok) {
          childRes = nested;
          break;
        }
      }
    } else {
      childRes = await directChild.decideApproval(
        callId,
        action,
        decideOptions
      );
    }
    if (childRes === undefined) {
      const cur = getStatus();
      return {
        error: `No active child host found for "${childRunId}" (call "${callId}").`,
        ok: false,
        phase: cur.phase,
        revision: cur.revision,
        steps: 0,
      };
    }
    if (childRes.ok) {
      const row = getStatus().pendingChildApprovals.find(
        (c) => c.childRunId === childRunId && c.callId === callId
      );
      if (row !== undefined) {
        hostCommit([
          "fact",
          [
            "child_pending_approval",
            quoteData(childRunId),
            quoteData(callId),
            quoteData(row.tool),
            quoteData(row.args),
            quoteData(resolvedStatus),
          ],
        ]);
      }
    }
    return childRes;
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
      const bubbled = current.pendingChildApprovals.find(
        (c) => c.callId === callId
      );
      if (bubbled !== undefined) {
        return await decideChildApproval(
          bubbled.childRunId,
          callId,
          action,
          decideOptions
        );
      }
      return {
        error: `No pending approval found for call "${callId}".`,
        ok: false,
        phase: current.phase,
        revision: current.revision,
        steps: 0,
      };
    }
    const forms = buildApprovalCommitForms(
      pending,
      action,
      decideOptions.editedArgs,
      decideOptions.note ?? "",
      nextMessageSeq
    );
    const committed = hostCommit(["begin", ...forms]);
    let steps = 0;
    if (committed.ok && decideOptions.reconcile !== false) {
      const runResult = await Effect.runPromise(
        reconcileWithParallelReads(decideOptions.maxSteps ?? 16)
      );
      steps = runResult.steps;
    }
    const after = getStatus();
    emitPendingApprovalsToParent(after);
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
      let timer: ReturnType<typeof setTimeout> | undefined;
      const cleanup = () => {
        clearTimeout(timer);
        if (unlisten !== undefined) {
          unlisten();
          unlisten = undefined;
        }
      };
      timer = setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        return rejectPromise(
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
  ): DiagnosticBundle =>
    assembleAgentDiagnosticBundle({
      ...omitUndefined({ budgetPool: options.budgetPool }),
      exportOptions,
      getStatus,
      getUsageSummary,
      journal,
      listHelpers,
      steeringNonce,
    });
  const getBoard = (): Promise<AgentBoardAdapter> =>
    options.boardSlot.getBoard();
  const postBoardMessage = async (
    req: Omit<BoardPostRequest, "author"> & { readonly author?: string }
  ): Promise<BoardPostResult> => {
    const b = await getBoard();
    return await b.post({ ...req, author: req.author ?? options.agentId });
  };
  const evalBoard = async (
    programOrJson: unknown
  ): Promise<BoardEvalResult> => {
    const b = await getBoard();
    return await b.eval(programOrJson);
  };
  const commitBoard = async (
    programOrJson: unknown,
    commitOpts:
      | { readonly expectedRevision?: number; readonly idempotencyKey?: string }
      | undefined
  ): Promise<BoardCommitResult> => {
    const b = await getBoard();
    return await b.commit(programOrJson, commitOpts);
  };
  const getBoardSnapshot = async (
    snapOpts: BoardSnapshotOptions | undefined
  ): Promise<BoardSnapshot> => {
    const b = await getBoard();
    return await b.snapshot(snapOpts);
  };
  return {
    auditSentenceGrounding: auditSentenceGroundingMethod,
    checkLion,
    clearPermissionRule,
    commitMemory,
    compileTraceWorkflow,
    consolidateMemory,
    curateContext,
    decideApproval,
    decideChildApproval,
    dispatchCompiledWorkflow,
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
    polynomialInterface,
    previewAssuming,
    previewNextActs,
    proposalQueue,
    queryMemory,
    requestOverflowCompaction,
    resume,
    setApprovalMode,
    setPermissionRule,
    signUserSteer,
    steer,
    submitUserMessage,
    traceMemory,
    verifyContract,
    verifySignedSteer,
    waitForAgentEvent,
    watchStatus,
    workloadBudget,
    agentId: options.agentId,
    commitBoard,
    evalBoard,
    getBoard,
    getBoardSnapshot,
    postBoardMessage,
  };
};

const resolveHostBuildOptions = (
  opts: AgentHostOptions
): ResolvedHostBuildOptions => ({
  ...omitUndefined({
    attestationSecretKey: opts.attestationSecretKey,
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
    onPendingApproval: opts.onPendingApproval,
    osc7501: opts.osc7501,
    osc7577Resume: opts.osc7577Resume,
    polynomialInterfaceTree: opts.polynomialInterfaceTree,
    pricingPerMillionTokens: opts.pricingPerMillionTokens,
    returnSchema: opts.returnSchema,
    shell: opts.shell,
    systemPrompt: opts.systemPrompt,
    validateReturn: opts.validateReturn,
    workspaceRoot: opts.workspaceRoot,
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
  queryLimits: opts.queryLimits ?? DEFAULT_QUERY_LIMITS,
  rejectFinishOnUnobservedOutput: opts.rejectFinishOnUnobservedOutput === true,
  agentId: opts.agentId ?? "lion-agent",
  boardSlot: createSharedBoardSlot(opts.board),
  workspace: opts.workspace ?? createNodeWorkspace(),
});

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
      const configFacts = buildInitialAgentConfigFacts(opts);
      const bootstrapProgram =
        configFacts.length > 0
          ? ["begin", AGENT_HARNESS_PROGRAM, ["fact", ...configFacts]]
          : AGENT_HARNESS_PROGRAM;
      yield* journal.commit(bootstrapProgram);
    }
    return buildAgentHost(journal, resolveHostBuildOptions(opts));
  });
