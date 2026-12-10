/**
 * Governance, tree-wide BudgetPool, order-independent AgentHook/HookEffect lifecycle spans, secret-redacting renderStructuredInput, and lossless ATIF-v1.6 trajectory export for @lionlang/agent. Also includes per-workload daily USD spend caps and human-gated curation proposal queues.
 */

import { isCatchable, steers } from "@lionlang/core/errors/evaluation";
import type { JournaledDatabase } from "@lionlang/core/logic/journal";
import { Effect } from "effect";
import {
  dailyRemainingMicroUsd,
  proposalCanAutoApply,
  proposalCanRequeueAfterRejection,
  workloadWithinDailyCap,
} from "./governance-kernel.ts";
import type {
  AgentModelPricing,
  AgentModelRequest,
  AgentModelResponse,
  AgentModelUsage,
  SubagentInvokeResult,
} from "./runtime.ts";
import {
  hookEffectPrecedenceRank,
  isBudgetPoolExceeded,
} from "./runtime-kernel.ts";

export {
  auditBoardSelectionGame,
  auditEquilibriumWithReparametrization,
  auditSelectionEquilibrium,
  auditWorkflowOpticEquilibrium,
  buildBoardSelectionGameProgram,
  buildSelectionEquilibriumProgram,
  DEFAULT_EQUILIBRIUM_AUDIT_LIMITS,
  EQUILIBRIUM_AUDIT_SCOPE_LIMITATIONS,
  type EquilibriumProfile,
  type EquilibriumProofCertificate,
  type EquilibriumReparametrizationComparison,
  MATCHING_PENNIES_GAME,
  PRISONERS_DILEMMA_GAME,
  type SelectionEquilibriumAuditOptions,
  type SelectionEquilibriumAuditResult,
  type SelectionPayoffCell,
  type SelectionRelationGame,
  STAG_HUNT_GAME,
  type WorkflowOpticEquilibriumSpec,
} from "./equilibrium-auditor.ts";
export {
  clampAuditExecutionSteps,
  classifyEquilibriumAlignment,
  computeHicksWelfareGap,
  DEFAULT_EQUILIBRIUM_AUDIT_MAX_STEPS,
  type EquilibriumAlignmentStatus,
  HARD_EQUILIBRIUM_AUDIT_MAX_STEPS,
  isSelectionDomainWithinBound,
  isSelectionProfileCountWithinBound,
  MAX_SELECTION_ACTIONS_PER_AGENT,
  MAX_SELECTION_PROFILES,
  shouldBlockProtocolDeployment,
} from "./equilibrium-auditor-kernel.ts";

export interface BudgetPoolOptions {
  readonly maxCalls?: number;
  readonly maxCostUsd?: number;
  readonly warnCallsRemaining?: number;
  readonly warnCostRemainingUsd?: number;
  readonly warningText?: string;
}

export interface BudgetPoolSnapshot {
  readonly cachedTokens: number;
  readonly callsRemaining?: number;
  readonly completionTokens: number;
  readonly costRemainingUsd?: number;
  readonly maxCalls?: number;
  readonly maxCostUsd?: number;
  readonly promptTokens: number;
  readonly reasoningTokens: number;
  readonly usedCalls: number;
  readonly usedCostUsd: number;
}

export interface BudgetPool {
  readonly checkBeforeCall: (params: { readonly pricingKnown: boolean }) => {
    readonly warning?: string;
  };
  readonly getSnapshot: () => BudgetPoolSnapshot;
  readonly recordCall: (params: {
    readonly costUsd?: number;
    readonly usage?: AgentModelUsage;
  }) => BudgetPoolSnapshot;
}

export interface HookContext {
  readonly blackboard: ReadonlyMap<string, unknown>;
  readonly depth: number;
  readonly error?: Error;
  readonly llmRequest?: AgentModelRequest;
  readonly llmResponse?: AgentModelResponse;
  readonly stage: HookStage;
  readonly subagentInput?: Readonly<Record<string, unknown>>;
  readonly subagentResult?: SubagentInvokeResult;
  readonly toolArgs?: Readonly<Record<string, unknown>>;
  readonly toolName?: string;
  readonly toolResult?: unknown;
}

export interface AgentHook {
  readonly name: string;
  readonly onEvent: (
    ctx: HookContext
  ) =>
    | Effect.Effect<readonly HookEffect[] | HookEffect | undefined, Error>
    | Promise<readonly HookEffect[] | HookEffect | undefined>
    | readonly HookEffect[]
    | HookEffect
    | undefined;
}

export interface ComposedHookEffects {
  readonly abort?: { readonly fatal: boolean; readonly reason: string };
  readonly blackboardWrites: Readonly<Record<string, unknown>>;
  readonly llmResponsePatch?: Partial<AgentModelResponse>;
  readonly precedenceRank: number;
  readonly raise?: Error;
  readonly subagentResultPatch?: Partial<SubagentInvokeResult>;
  readonly suppliedLlmResponse?: AgentModelResponse;
  readonly suppliedSubagentResult?: SubagentInvokeResult;
  readonly suppliedToolResult?: { readonly value: unknown };
  readonly tailMessages: readonly string[];
  readonly toolResultOverride?: { readonly value: unknown };
}

interface PartitionedHookEffects {
  readonly aborts: { readonly fatal: boolean; readonly reason: string }[];
  readonly bbWrites: { readonly key: string; readonly value: unknown }[];
  readonly llmPatches: Partial<AgentModelResponse>[];
  readonly llmSupplies: AgentModelResponse[];
  readonly raises: Error[];
  readonly subPatches: Partial<SubagentInvokeResult>[];
  readonly subSupplies: SubagentInvokeResult[];
  readonly tailSet: Set<string>;
  readonly toolMods: unknown[];
  readonly toolSupplies: unknown[];
}

export interface RenderStructuredInputOptions {
  readonly maxChars?: number;
  readonly maxDepth?: number;
  readonly maxItems?: number;
  readonly redactSecrets?: boolean;
}

export interface AtifTrajectoryStep {
  readonly content: string;
  readonly role: string;
  readonly seq: number;
  readonly tokens: number;
  readonly toolCalls?: readonly {
    readonly args: Readonly<Record<string, unknown>>;
    readonly id: string;
    readonly tool: string;
  }[];
  readonly toolResult?: {
    readonly callId: string;
    readonly status: string;
    readonly tool: string;
  };
}

export interface AtifTrajectoryExport {
  readonly compactions: readonly {
    readonly coveredUpTo: number;
    readonly seq: number;
    readonly summary: string;
    readonly tokens: number;
  }[];
  readonly failedActs: readonly {
    readonly error: string;
    readonly id: string;
  }[];
  readonly reasoningTraces: readonly {
    readonly format: string;
    readonly trace: string;
    readonly turnSeq: number;
  }[];
  readonly schemaVersion: "ATIF-v1.6";
  readonly steps: readonly AtifTrajectoryStep[];
  readonly subagentRuns: readonly {
    readonly depth: number;
    readonly id: string;
    readonly model: string;
    readonly parentSeq: number;
    readonly status: string;
    readonly summary: string;
    readonly trajectoryJson: string;
  }[];
  readonly systemPrompts: readonly {
    readonly content: string;
    readonly epoch: number;
  }[];
  readonly toolOutputSpills: readonly {
    readonly content: string;
    readonly id: string;
    readonly tool: string;
    readonly totalChars: number;
  }[];
  readonly usage: readonly {
    readonly actId: string;
    readonly cachedTokens: number;
    readonly completionTokens: number;
    readonly model: string;
    readonly promptTokens: number;
    readonly reasoningTokens: number;
  }[];
}

export interface WorkloadDailyCapsUsd {
  readonly compilation?: number;
  readonly evaluation?: number;
  readonly extraction?: number;
}

export interface WorkloadBudgetStatus {
  readonly allowed: boolean;
  readonly dailyUsdCap: number;
  readonly dayKey: string;
  readonly remainingUsd: number;
  readonly requestedUsd: number;
  readonly spentUsd: number;
  readonly workload: WorkloadKind;
}

export interface CurationProposal {
  readonly allowAutoApply: boolean;
  readonly decidedAtTx?: number;
  readonly decisionNote?: string;
  readonly evidenceTx: number;
  readonly id: string;
  readonly kind: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly proposalKey: string;
  readonly status: ProposalStatus;
}

export interface ProposalEnqueueDecision {
  readonly allowed: boolean;
  readonly autoApply: boolean;
  readonly reason?: string;
  readonly status: ProposalStatus | "blocked";
}

export type HookStage =
  | "LLMQueryEnter"
  | "LLMQuerySend"
  | "LLMQueryComplete"
  | "LLMQueryExit"
  | "ToolExecEnter"
  | "ToolExecSend"
  | "ToolExecComplete"
  | "ToolExecExit"
  | "SubagentInvokeEnter"
  | "SubagentInvokeSend"
  | "SubagentInvokeComplete"
  | "SubagentInvokeExit";

export type HookEffect =
  | { readonly content: string; readonly kind: "add-tail-message" }
  | {
      readonly kind: "supply-llm-response";
      readonly response: AgentModelResponse;
    }
  | {
      readonly kind: "modify-llm-response";
      readonly patch: Partial<AgentModelResponse>;
    }
  | { readonly kind: "supply-tool-result"; readonly result: unknown }
  | { readonly kind: "modify-tool-result"; readonly result: unknown }
  | {
      readonly kind: "supply-subagent-result";
      readonly result: SubagentInvokeResult;
    }
  | {
      readonly kind: "modify-subagent-result";
      readonly patch: Partial<SubagentInvokeResult>;
    }
  | {
      readonly key: string;
      readonly kind: "blackboard-write";
      readonly value: unknown;
    }
  | {
      readonly fatal?: boolean;
      readonly kind: "abort";
      readonly reason: string;
    }
  | { readonly error: Error; readonly kind: "raise" };

export type WorkloadKind = "compilation" | "evaluation" | "extraction";

export type ProposalStatus = "approved" | "pending" | "rejected";

const SENSITIVE_RENDER_KEY_RE: RegExp =
  /(?:^|_)(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|PRIVATE)(?:$|_)/i;

const ALLOWED_EFFECTS_BY_STAGE: Readonly<
  Record<HookStage, ReadonlySet<HookEffect["kind"]>>
> = {
  LLMQueryComplete: new Set([
    "abort",
    "blackboard-write",
    "modify-llm-response",
    "raise",
  ]),
  LLMQueryEnter: new Set([
    "abort",
    "add-tail-message",
    "blackboard-write",
    "raise",
    "supply-llm-response",
  ]),
  LLMQueryExit: new Set(["abort", "blackboard-write", "raise"]),
  LLMQuerySend: new Set([
    "abort",
    "add-tail-message",
    "blackboard-write",
    "raise",
    "supply-llm-response",
  ]),
  SubagentInvokeComplete: new Set([
    "abort",
    "blackboard-write",
    "modify-subagent-result",
    "raise",
  ]),
  SubagentInvokeEnter: new Set([
    "abort",
    "blackboard-write",
    "raise",
    "supply-subagent-result",
  ]),
  SubagentInvokeExit: new Set(["abort", "blackboard-write", "raise"]),
  SubagentInvokeSend: new Set([
    "abort",
    "blackboard-write",
    "raise",
    "supply-subagent-result",
  ]),
  ToolExecComplete: new Set([
    "abort",
    "blackboard-write",
    "modify-tool-result",
    "raise",
  ]),
  ToolExecEnter: new Set([
    "abort",
    "blackboard-write",
    "raise",
    "supply-tool-result",
  ]),
  ToolExecExit: new Set(["abort", "blackboard-write", "raise"]),
  ToolExecSend: new Set([
    "abort",
    "blackboard-write",
    "raise",
    "supply-tool-result",
  ]),
};

export const DEFAULT_WORKLOAD_DAILY_CAPS_USD: Readonly<
  Record<WorkloadKind, number>
> = { compilation: 2, evaluation: 3, extraction: 5 };

export const WORKLOAD_KINDS: readonly WorkloadKind[] = [
  "extraction",
  "compilation",
  "evaluation",
];

export const GOVERNANCE_RELATIONS_PROGRAM: readonly unknown[] = [
  "begin",
  [
    "relation",
    "workload_budget_cap",
    ["workload", "daily_cap_micro_usd"],
    { key: ["workload"] },
  ],
  [
    "relation",
    "workload_spend",
    ["id", "workload", "day_key", "cost_micro_usd", "note"],
    { key: ["id"] },
  ],
  [
    "relation",
    "curation_proposal",
    [
      "id",
      "proposal_key",
      "kind",
      "payload",
      "evidence_tx",
      "status",
      "allow_auto_apply",
    ],
    { key: ["id"] },
  ],
  [
    "relation",
    "proposal_rejection",
    ["proposal_key", "rejected_at_tx", "reason"],
    { key: ["proposal_key"] },
  ],
];

/** Raised when a shared BudgetPool exhausts its cost or call limit. Uncatchable via steers. */
export class BudgetPoolExhaustedError extends Error {
  readonly dimension: "calls" | "cost";

  readonly limit: number;

  readonly used: number;

  constructor(params: {
    readonly dimension: "calls" | "cost";
    readonly limit: number;
    readonly used: number;
  }) {
    super(
      params.dimension === "cost"
        ? `BudgetPool exhausted: spent $${params.used.toFixed(4)} >= limit $${params.limit.toFixed(4)}.`
        : `BudgetPool exhausted: used ${params.used} calls >= limit ${params.limit}.`
    );
    this.name = "BudgetPoolExhaustedError";
    this.dimension = params.dimension;
    this.used = params.used;
    this.limit = params.limit;
    steers(this);
  }
}

/** Raised fail-closed when a cost-capped BudgetPool encounters a model with unknown pricing. Uncatchable via steers. */
export class ModelPricingUnavailableError extends Error {
  constructor(
    message = "BudgetPool cost cap is active, but model pricingPerMillionTokens is unknown (fail-closed)."
  ) {
    super(message);
    this.name = "ModelPricingUnavailableError";
    steers(this);
  }
}

/** Raised fail-closed when recursive subagent spawning exceeds maxDepth. Uncatchable via steers. */
export class RecursionLimitError extends Error {
  readonly depth: number;

  readonly maxDepth: number;

  constructor(depth: number, maxDepth: number) {
    super(
      `Subagent recursion depth limit exceeded: attempted depth ${depth} >= maxDepth ${maxDepth}.`
    );
    this.name = "RecursionLimitError";
    this.depth = depth;
    this.maxDepth = maxDepth;
    steers(this);
  }
}

/** Raised when an AgentHook emits an abort effect. Marked uncatchable via steers when fatal is true. */
export class HookAbortError extends Error {
  readonly fatal: boolean;

  readonly reason: string;

  readonly stage: HookStage;

  constructor(stage: HookStage, reason: string, fatal = true) {
    super(`AgentHook aborted at ${stage}: ${reason}`);
    this.name = "HookAbortError";
    this.stage = stage;
    this.reason = reason;
    this.fatal = fatal;
    if (fatal) {
      steers(this);
    }
  }
}

/** Raised when a final reply fails returnSchema / validateReturn after exhausting retries. */
export class ReturnValidationError extends Error {
  readonly attempts: number;

  readonly lastError: string;

  readonly rawReply: string;

  constructor(params: {
    readonly attempts: number;
    readonly lastError: string;
    readonly rawReply: string;
  }) {
    super(
      `Final reply failed return schema validation after ${params.attempts} attempt(s): ${params.lastError}`
    );
    this.name = "ReturnValidationError";
    this.attempts = params.attempts;
    this.lastError = params.lastError;
    this.rawReply = params.rawReply;
  }
}

/** Raised when a hook emits a HookEffect not permitted at the current lifecycle stage. */
export class InvalidEffectError extends Error {
  readonly effectKind: HookEffect["kind"];

  readonly stage: HookStage;

  constructor(stage: HookStage, effectKind: HookEffect["kind"]) {
    super(`HookEffect "${effectKind}" is not valid at stage "${stage}".`);
    this.name = "InvalidEffectError";
    this.stage = stage;
    this.effectKind = effectKind;
    steers(this);
  }
}

/** Raised when two hooks supply divergent return/short-circuit values at the same stage. */
export class ReturnValueConflictError extends Error {
  readonly stage: HookStage;

  readonly values: readonly unknown[];

  constructor(stage: HookStage, values: readonly unknown[]) {
    super(`Conflicting hook return values supplied at stage "${stage}".`);
    this.name = "ReturnValueConflictError";
    this.stage = stage;
    this.values = values;
    steers(this);
  }
}

/** Raised when two hooks apply conflicting edits to the same response field. */
export class LLMResponseConflictError extends Error {
  readonly field: string;

  readonly stage: HookStage;

  constructor(stage: HookStage, field: string) {
    super(
      `Conflicting hook modifications to LLM response field "${field}" at stage "${stage}".`
    );
    this.name = "LLMResponseConflictError";
    this.stage = stage;
    this.field = field;
    steers(this);
  }
}

/** Raised when two hooks write divergent values to the same blackboard key. */
export class BlackboardWriteConflictError extends Error {
  readonly key: string;

  readonly stage: HookStage;

  constructor(stage: HookStage, key: string) {
    super(
      `Conflicting hook blackboard writes for key "${key}" at stage "${stage}".`
    );
    this.name = "BlackboardWriteConflictError";
    this.stage = stage;
    this.key = key;
    steers(this);
  }
}

/** Returns true iff error is an uncatchable steers-marked Error. */
export const isFatalHarnessError = (error: unknown): boolean =>
  error instanceof Error && !isCatchable(error);

const toMicros = (usd: number | undefined): number =>
  usd === undefined ? -1 : Math.round(usd * 1_000_000);

/** Computes exact USD cost for a single call given token usage and per-million-token pricing. */
export const computeUsageCostUsd = (
  usage: AgentModelUsage | undefined,
  pricing: AgentModelPricing | undefined
): number | undefined => {
  if (usage === undefined || pricing === undefined) {
    return undefined;
  }
  const promptTokens = usage.promptTokens ?? 0;
  const cachedTokens = usage.cachedTokens ?? 0;
  const completionTokens = usage.completionTokens ?? 0;
  const uncachedPrompt = Math.max(0, promptTokens - cachedTokens);
  return (
    (uncachedPrompt * pricing.input +
      cachedTokens * pricing.cachedInput +
      completionTokens * pricing.output) /
    1_000_000
  );
};

const buildBudgetWarning = (
  snap: BudgetPoolSnapshot,
  options: BudgetPoolOptions
): string | undefined => {
  const lowCost =
    options.warnCostRemainingUsd !== undefined &&
    snap.costRemainingUsd !== undefined &&
    snap.costRemainingUsd <= options.warnCostRemainingUsd;
  const lowCalls =
    options.warnCallsRemaining !== undefined &&
    snap.callsRemaining !== undefined &&
    snap.callsRemaining <= options.warnCallsRemaining;
  if (!(lowCost || lowCalls)) {
    return undefined;
  }
  const details = [] as string[];
  if (snap.costRemainingUsd !== undefined) {
    details.push(`$${snap.costRemainingUsd.toFixed(4)} remaining`);
  }
  if (snap.callsRemaining !== undefined) {
    details.push(`${snap.callsRemaining} call(s) remaining`);
  }
  const suffix =
    options.warningText === undefined ? "" : ` ${options.warningText}`;
  return `[budget-warning] BudgetPool low (${details.join(", ")}).${suffix}`;
};

/** Creates a tree-wide shared BudgetPool tracking cumulative USD cost and LLM calls atomically across a parent host and all forked/spawned subagents. */
export const createBudgetPool = (
  options: BudgetPoolOptions = {}
): BudgetPool => {
  let usedCalls = 0;
  let usedCostMicros = 0;
  let promptTokens = 0;
  let cachedTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  const maxCostMicros = toMicros(options.maxCostUsd);
  const maxCalls =
    options.maxCalls === undefined ? -1 : Math.floor(options.maxCalls);
  const getSnapshot = () => {
    const usedCostUsd = Math.round(usedCostMicros / 100) / 10_000;
    const costRemainingUsd =
      options.maxCostUsd === undefined
        ? undefined
        : Math.max(
            0,
            Math.round((options.maxCostUsd - usedCostUsd) * 10_000) / 10_000
          );
    const callsRemaining =
      options.maxCalls === undefined
        ? undefined
        : Math.max(0, Math.floor(options.maxCalls) - usedCalls);
    return {
      cachedTokens,
      ...(callsRemaining === undefined ? {} : { callsRemaining }),
      completionTokens,
      ...(costRemainingUsd === undefined ? {} : { costRemainingUsd }),
      ...(options.maxCalls === undefined
        ? {}
        : { maxCalls: Math.floor(options.maxCalls) }),
      ...(options.maxCostUsd === undefined
        ? {}
        : { maxCostUsd: options.maxCostUsd }),
      promptTokens,
      reasoningTokens,
      usedCalls,
      usedCostUsd,
    };
  };
  const checkBeforeCall = (params: { readonly pricingKnown: boolean }) => {
    if (options.maxCostUsd !== undefined && !params.pricingKnown) {
      throw new ModelPricingUnavailableError();
    }
    if (
      isBudgetPoolExceeded(usedCostMicros, maxCostMicros, usedCalls, maxCalls)
    ) {
      if (maxCostMicros >= 0 && usedCostMicros >= maxCostMicros) {
        throw new BudgetPoolExhaustedError({
          dimension: "cost",
          limit: options.maxCostUsd ?? 0,
          used: usedCostMicros / 1_000_000,
        });
      }
      throw new BudgetPoolExhaustedError({
        dimension: "calls",
        limit: maxCalls,
        used: usedCalls,
      });
    }
    const warning = buildBudgetWarning(getSnapshot(), options);
    return warning === undefined ? {} : { warning };
  };
  const recordCall = (params: {
    readonly costUsd?: number;
    readonly usage?: AgentModelUsage;
  }) => {
    usedCalls += 1;
    if (
      params.costUsd !== undefined &&
      Number.isFinite(params.costUsd) &&
      params.costUsd > 0
    ) {
      usedCostMicros += Math.round(params.costUsd * 1_000_000);
    }
    if (params.usage !== undefined) {
      promptTokens += params.usage.promptTokens ?? 0;
      cachedTokens += params.usage.cachedTokens ?? 0;
      completionTokens += params.usage.completionTokens ?? 0;
      reasoningTokens += params.usage.reasoningTokens ?? 0;
    }
    return getSnapshot();
  };
  return { checkBeforeCall, getSnapshot, recordCall };
};

const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${(value.map(canonicalJson)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    (a: [string, unknown], b: [string, unknown]) => a[0].localeCompare(b[0])
  );
  return `{${(entries.map((entry: [string, unknown]) => `${JSON.stringify(entry[0])}:${canonicalJson(entry[1])}`)).join(",")}}`;
};

const mergeSingleValue = <T>(
  stage: HookStage,
  values: readonly T[],
  onConflict: (stage: HookStage, values: readonly T[]) => Error
): T | undefined => {
  if (values.length === 0) {
    return undefined;
  }
  const first = values[0];
  const firstKey = canonicalJson(first);
  for (let i = 1; i < values.length; i += 1) {
    if (canonicalJson(values[i]) !== firstKey) {
      throw onConflict(stage, values);
    }
  }
  return first;
};

const mergeDisjointPatches = <T extends object>(
  stage: HookStage,
  patches: readonly Partial<T>[]
): Partial<T> | undefined => {
  if (patches.length === 0) {
    return undefined;
  }
  const merged = {} as Record<string, unknown>;
  const seenKeyJson = new Map<string, string>();
  for (const patch of patches) {
    for (const entry of Object.entries(patch)) {
      const field = entry[0];
      const val = entry[1];
      if (val !== undefined) {
        const nextJson = canonicalJson(val);
        const prevJson = seenKeyJson.get(field);
        if (prevJson !== undefined && prevJson !== nextJson) {
          throw new LLMResponseConflictError(stage, field);
        }
        seenKeyJson.set(field, nextJson);
        merged[field] = val;
      }
    }
  }
  return merged as Partial<T>;
};

const mergeBlackboardWrites = (
  stage: HookStage,
  writes: readonly { readonly key: string; readonly value: unknown }[]
): Record<string, unknown> => {
  const out = {} as Record<string, unknown>;
  const seen = new Map<string, string>();
  for (const w of writes) {
    const nextJson = canonicalJson(w.value);
    const prevJson = seen.get(w.key);
    if (prevJson !== undefined && prevJson !== nextJson) {
      throw new BlackboardWriteConflictError(stage, w.key);
    }
    seen.set(w.key, nextJson);
    out[w.key] = w.value;
  }
  return out;
};

const partitionHookEffects = (
  stage: HookStage,
  effects: readonly HookEffect[]
): PartitionedHookEffects => {
  const allowed = ALLOWED_EFFECTS_BY_STAGE[stage];
  const buckets = {
    aborts: [],
    bbWrites: [],
    llmPatches: [],
    llmSupplies: [],
    raises: [],
    subPatches: [],
    subSupplies: [],
    tailSet: new Set<string>(),
    toolMods: [],
    toolSupplies: [],
  } as PartitionedHookEffects;
  for (const effect of effects) {
    if (!allowed.has(effect.kind)) {
      throw new InvalidEffectError(stage, effect.kind);
    }
    switch (effect.kind) {
      case "abort":
        buckets.aborts.push({
          fatal: effect.fatal !== false,
          reason: effect.reason,
        });
        break;
      case "raise":
        buckets.raises.push(effect.error);
        break;
      case "add-tail-message":
        if (effect.content.trim().length > 0) {
          buckets.tailSet.add(effect.content);
        }
        break;
      case "supply-llm-response":
        buckets.llmSupplies.push(effect.response);
        break;
      case "modify-llm-response":
        buckets.llmPatches.push(effect.patch);
        break;
      case "supply-tool-result":
        buckets.toolSupplies.push(effect.result);
        break;
      case "modify-tool-result":
        buckets.toolMods.push(effect.result);
        break;
      case "supply-subagent-result":
        buckets.subSupplies.push(effect.result);
        break;
      case "modify-subagent-result":
        buckets.subPatches.push(effect.patch);
        break;
      case "blackboard-write":
        buckets.bbWrites.push({ key: effect.key, value: effect.value });
        break;
      default:
        break;
    }
  }
  return buckets;
};

/** Order-independent algebraic composition of HookEffects at stage with abort>raise>return>continue precedence and explicit conflict errors. */
export const composeHookEffects = (
  stage: HookStage,
  effects: readonly HookEffect[]
): ComposedHookEffects => {
  const b = partitionHookEffects(stage, effects);
  const blackboardWrites = mergeBlackboardWrites(stage, b.bbWrites);
  const tailMessages = [...b.tailSet].sort((a: string, c: string) =>
    a.localeCompare(c)
  );
  if (b.aborts.length > 0) {
    const winningAbort = [...b.aborts].sort(
      (
        a: { readonly fatal: boolean; readonly reason: string },
        c: { readonly fatal: boolean; readonly reason: string }
      ) => {
        if (a.fatal !== c.fatal) {
          return a.fatal ? -1 : 1;
        }
        return a.reason.localeCompare(c.reason);
      }
    )[0];
    return {
      ...(winningAbort === undefined ? {} : { abort: winningAbort }),
      blackboardWrites,
      precedenceRank: hookEffectPrecedenceRank("abort"),
      tailMessages,
    };
  }
  if (b.raises.length > 0) {
    const winningRaise = [...b.raises].sort((a: Error, c: Error) =>
      `${a.name}:${a.message}`.localeCompare(`${c.name}:${c.message}`)
    )[0];
    return {
      blackboardWrites,
      precedenceRank: hookEffectPrecedenceRank("raise"),
      ...(winningRaise === undefined ? {} : { raise: winningRaise }),
      tailMessages,
    };
  }
  const onConflict = (s: HookStage, vals: readonly unknown[]) =>
    new ReturnValueConflictError(s, vals);
  const suppliedLlmResponse = mergeSingleValue(
    stage,
    b.llmSupplies,
    onConflict
  );
  const suppliedTool =
    b.toolSupplies.length > 0
      ? { value: mergeSingleValue(stage, b.toolSupplies, onConflict) }
      : undefined;
  const suppliedSubagentResult = mergeSingleValue(
    stage,
    b.subSupplies,
    onConflict
  );
  const hasSupply =
    suppliedLlmResponse !== undefined ||
    suppliedTool !== undefined ||
    suppliedSubagentResult !== undefined;
  const llmResponsePatch = mergeDisjointPatches<AgentModelResponse>(
    stage,
    b.llmPatches
  );
  const toolResultOverride =
    b.toolMods.length > 0
      ? { value: mergeSingleValue(stage, b.toolMods, onConflict) }
      : undefined;
  const subagentResultPatch = mergeDisjointPatches<SubagentInvokeResult>(
    stage,
    b.subPatches
  );
  return {
    blackboardWrites,
    ...(llmResponsePatch === undefined ? {} : { llmResponsePatch }),
    precedenceRank: hookEffectPrecedenceRank(hasSupply ? "return" : "continue"),
    ...(subagentResultPatch === undefined ? {} : { subagentResultPatch }),
    ...(suppliedLlmResponse === undefined ? {} : { suppliedLlmResponse }),
    ...(suppliedSubagentResult === undefined ? {} : { suppliedSubagentResult }),
    ...(suppliedTool === undefined ? {} : { suppliedToolResult: suppliedTool }),
    tailMessages,
    ...(toolResultOverride === undefined ? {} : { toolResultOverride }),
  };
};

const normalizeHookReturn = (
  raw: readonly HookEffect[] | HookEffect | undefined
): readonly HookEffect[] => {
  if (raw === undefined) {
    return [];
  }
  return Array.isArray(raw) ? raw : [raw as HookEffect];
};

const evaluateSingleHook = (
  hook: AgentHook,
  ctx: HookContext
): Effect.Effect<readonly HookEffect[], Error> =>
  Effect.suspend(() => {
    try {
      const result = hook.onEvent(ctx);
      if (Effect.isEffect(result)) {
        return Effect.map(
          result as Effect.Effect<
            readonly HookEffect[] | HookEffect | undefined,
            Error
          >,
          normalizeHookReturn
        );
      }
      if (
        result !== null &&
        typeof result === "object" &&
        "then" in result &&
        typeof (result as PromiseLike<unknown>).then === "function"
      ) {
        return Effect.tryPromise({
          catch: (err) => (err instanceof Error ? err : new Error(String(err))),
          try: async () =>
            normalizeHookReturn(
              await (result as Promise<
                readonly HookEffect[] | HookEffect | undefined
              >)
            ),
        });
      }
      return Effect.succeed(
        normalizeHookReturn(
          result as readonly HookEffect[] | HookEffect | undefined
        )
      );
    } catch (err) {
      return Effect.fail(err instanceof Error ? err : new Error(String(err)));
    }
  });

/** Evaluates all registered AgentHooks for ctx.stage, applies blackboard writes atomically, and enforces abort/raise precedence. */
export const runHooksForStage = (
  hooks: readonly AgentHook[],
  ctx: HookContext,
  blackboard: Map<string, unknown>
): Effect.Effect<ComposedHookEffects, Error> => {
  if (hooks.length === 0) {
    return Effect.succeed({
      blackboardWrites: {},
      precedenceRank: hookEffectPrecedenceRank("continue"),
      tailMessages: [],
    });
  }
  return Effect.gen(function* () {
    const collected = [] as HookEffect[];
    for (const hook of hooks) {
      const effects = yield* evaluateSingleHook(hook, ctx);
      for (const eff of effects) {
        collected.push(eff);
      }
    }
    const composed = yield* Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: () => composeHookEffects(ctx.stage, collected),
    });
    for (const entry of Object.entries(composed.blackboardWrites)) {
      blackboard.set(entry[0], entry[1]);
    }
    if (composed.abort !== undefined) {
      return yield* Effect.fail(
        new HookAbortError(
          ctx.stage,
          composed.abort.reason,
          composed.abort.fatal
        )
      );
    }
    if (composed.raise !== undefined) {
      return yield* Effect.fail(composed.raise);
    }
    return composed;
  });
};

const renderNode = (
  value: unknown,
  depth: number,
  maxDepth: number,
  maxItems: number,
  redactSecrets: boolean,
  seen: WeakSet<object>
): string => {
  if (value === null) {
    return "null";
  }
  if (value === undefined) {
    return "undefined";
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return String(value);
  }
  if (typeof value === "string") {
    if (value.length > 240) {
      return `${JSON.stringify(value.slice(0, 100))}…(${value.length} chars)…${JSON.stringify(value.slice(-60))}`;
    }
    return JSON.stringify(value);
  }
  if (typeof value === "function") {
    const fnName = (value as { readonly name?: string }).name || "anonymous";
    return `<function ${fnName}>`;
  }
  if (typeof value !== "object") {
    return String(value);
  }
  if (seen.has(value)) {
    return "<circular>";
  }
  if (depth >= maxDepth) {
    return Array.isArray(value)
      ? `<array len=${value.length}>`
      : `<object keys=${Object.keys(value).length}>`;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    const shown = value
      .slice(0, maxItems)
      .map((item) =>
        renderNode(item, depth + 1, maxDepth, maxItems, redactSecrets, seen)
      );
    const tail =
      value.length > maxItems ? `, …+${value.length - maxItems} more` : "";
    return `[${shown.join(", ")}${tail}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  const shown = entries.slice(0, maxItems).map((entry: [string, unknown]) => {
    const k = entry[0];
    const v = entry[1];
    const rendered =
      redactSecrets && SENSITIVE_RENDER_KEY_RE.test(k)
        ? '"[REDACTED]"'
        : renderNode(v, depth + 1, maxDepth, maxItems, redactSecrets, seen);
    return `${JSON.stringify(k)}: ${rendered}`;
  });
  const tail =
    entries.length > maxItems ? `, …+${entries.length - maxItems} keys` : "";
  return `{${shown.join(", ")}${tail}}`;
};

/** Renders structured inputs for subagent prompts with bounded depth/length and automatic redaction of sensitive keys. */
export const renderStructuredInput = (
  value: unknown,
  options: RenderStructuredInputOptions = {}
): string => {
  const maxChars = Math.max(64, Math.floor(options.maxChars ?? 2000));
  const maxDepth = Math.max(1, Math.floor(options.maxDepth ?? 4));
  const maxItems = Math.max(1, Math.floor(options.maxItems ?? 25));
  const redactSecrets = options.redactSecrets !== false;
  const rendered = renderNode(
    value,
    0,
    maxDepth,
    maxItems,
    redactSecrets,
    new WeakSet<object>()
  );
  if (rendered.length <= maxChars) {
    return rendered;
  }
  const headLen = Math.ceil((maxChars - 32) / 2);
  const tailLen = Math.floor((maxChars - 32) / 2);
  const removed = Math.max(0, rendered.length - headLen - tailLen);
  return `${rendered.slice(0, headLen)}…[${removed} chars]…${rendered.slice(rendered.length - tailLen)}`;
};

/** Exports a lossless ATIF-v1.6-compatible JSON trajectory directly from a JournaledDatabase. */
export const exportAtifTrajectory = (
  journal: JournaledDatabase
): AtifTrajectoryExport => {
  const messages = Effect.runSync(
    journal.read([
      "query",
      ["message", "?seq", "?role", "?content", "?tokens"],
      { order: "seq" },
    ])
  ) as readonly {
    readonly content: string;
    readonly role: string;
    readonly seq: number;
    readonly tokens: number;
  }[];
  const toolRequests = Effect.runSync(
    journal.read([
      "query",
      ["tool_request", "?id", "?turn_seq", "?tool", "?args"],
      { order: ["turn_seq", "id"] },
    ])
  ) as readonly {
    readonly args: Readonly<Record<string, unknown>>;
    readonly id: string;
    readonly tool: string;
    readonly turn_seq: number;
  }[];
  const toolResults = Effect.runSync(
    journal.read([
      "query",
      ["tool_result", "?call_id", "?seq", "?tool", "?status", "?content"],
      { order: "seq" },
    ])
  ) as readonly {
    readonly call_id: string;
    readonly content: string;
    readonly seq: number;
    readonly status: string;
    readonly tool: string;
  }[];
  const systemPrompts = Effect.runSync(
    journal.read([
      "query",
      ["system_prompt", "?epoch", "?content"],
      { order: "epoch" },
    ])
  ) as readonly { readonly content: string; readonly epoch: number }[];
  const subagentRuns = Effect.runSync(
    journal.read([
      "query",
      [
        "subagent_run",
        "?id",
        "?parent_seq",
        "?depth",
        "?status",
        "?model",
        "?summary",
        "?trajectory_json",
      ],
      { order: "id" },
    ])
  ) as readonly {
    readonly depth: number;
    readonly id: string;
    readonly model: string;
    readonly parent_seq: number;
    readonly status: string;
    readonly summary: string;
    readonly trajectory_json: string;
  }[];
  const reasoningRows = journal.database.relations.has("reasoning_trace")
    ? (Effect.runSync(
        journal.read([
          "query",
          ["reasoning_trace", "?turn_seq", "?format", "?trace"],
          { order: "turn_seq" },
        ])
      ) as readonly {
        readonly format: string;
        readonly trace: string;
        readonly turn_seq: number;
      }[])
    : ([] as readonly {
        readonly format: string;
        readonly trace: string;
        readonly turn_seq: number;
      }[]);
  const spillRows = journal.database.relations.has("tool_output_spill")
    ? (Effect.runSync(
        journal.read([
          "query",
          ["tool_output_spill", "?id", "?tool", "?total_chars", "?content"],
          { order: "id" },
        ])
      ) as readonly {
        readonly content: string;
        readonly id: string;
        readonly tool: string;
        readonly total_chars: number;
      }[])
    : ([] as readonly {
        readonly content: string;
        readonly id: string;
        readonly tool: string;
        readonly total_chars: number;
      }[]);
  const compactionRows = journal.database.relations.has("compaction")
    ? (Effect.runSync(
        journal.read([
          "query",
          ["compaction", "?seq", "?covered_up_to", "?summary", "?tokens"],
          { order: "seq" },
        ])
      ) as readonly {
        readonly covered_up_to: number;
        readonly seq: number;
        readonly summary: string;
        readonly tokens: number;
      }[])
    : ([] as readonly {
        readonly covered_up_to: number;
        readonly seq: number;
        readonly summary: string;
        readonly tokens: number;
      }[]);
  const failedActRows = journal.database.relations.has("act_failed")
    ? (Effect.runSync(
        journal.read([
          "query",
          ["act_failed", "?id", "?error"],
          { order: "id" },
        ])
      ) as readonly { readonly error: string; readonly id: string }[])
    : ([] as readonly { readonly error: string; readonly id: string }[]);
  const usageRows = Effect.runSync(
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
    readonly act_id: string;
    readonly cached_tokens: number;
    readonly completion_tokens: number;
    readonly model: string;
    readonly prompt_tokens: number;
    readonly reasoning_tokens: number;
  }[];
  const reqsByTurn = new Map<
    number,
    {
      readonly args: Readonly<Record<string, unknown>>;
      readonly id: string;
      readonly tool: string;
    }[]
  >();
  for (const r of toolRequests) {
    const list = reqsByTurn.get(r.turn_seq) ?? [];
    list.push({ args: r.args, id: r.id, tool: r.tool });
    reqsByTurn.set(r.turn_seq, list);
  }
  const resultBySeq = new Map(toolResults.map((r) => [r.seq, r]));
  const steps = [] as AtifTrajectoryStep[];
  const emittedTurns = new Set<number>();
  for (let i = 0; i < messages.length; i += 1) {
    const m = messages[i];
    if (m === undefined) {
      continue;
    }
    const prev = i > 0 ? messages[i - 1] : undefined;
    const next = messages[i + 1];
    const res = resultBySeq.get(m.seq);
    if (m.role === "assistant") {
      const attachedReqs =
        prev !== undefined && !emittedTurns.has(prev.seq)
          ? reqsByTurn.get(prev.seq)
          : undefined;
      if (attachedReqs !== undefined && prev !== undefined) {
        emittedTurns.add(prev.seq);
      }
      steps.push({
        content: m.content,
        role: m.role,
        seq: m.seq,
        tokens: m.tokens,
        ...(attachedReqs === undefined ? {} : { toolCalls: attachedReqs }),
      });
    } else {
      steps.push({
        content: m.content,
        role: m.role,
        seq: m.seq,
        tokens: m.tokens,
        ...(res === undefined
          ? {}
          : {
              toolResult: {
                callId: res.call_id,
                status: res.status,
                tool: res.tool,
              },
            }),
      });
      const ownReqs = reqsByTurn.get(m.seq);
      if (
        ownReqs !== undefined &&
        !emittedTurns.has(m.seq) &&
        next?.role !== "assistant"
      ) {
        emittedTurns.add(m.seq);
        steps.push({
          content: "",
          role: "assistant",
          seq: m.seq,
          tokens: 0,
          toolCalls: ownReqs,
        });
      }
    }
  }
  return {
    compactions: compactionRows.map((c) => ({
      coveredUpTo: c.covered_up_to,
      seq: c.seq,
      summary: c.summary,
      tokens: c.tokens,
    })),
    failedActs: failedActRows.map((f) => ({ error: f.error, id: f.id })),
    reasoningTraces: reasoningRows.map((r) => ({
      format: r.format,
      trace: r.trace,
      turnSeq: r.turn_seq,
    })),
    schemaVersion: "ATIF-v1.6",
    steps,
    subagentRuns: subagentRuns.map((s) => ({
      depth: s.depth,
      id: s.id,
      model: s.model,
      parentSeq: s.parent_seq,
      status: s.status,
      summary: s.summary,
      trajectoryJson: s.trajectory_json,
    })),
    systemPrompts: systemPrompts.map((p) => ({
      content: p.content,
      epoch: p.epoch,
    })),
    toolOutputSpills: spillRows.map((sp) => ({
      content: sp.content,
      id: sp.id,
      tool: sp.tool,
      totalChars: sp.total_chars,
    })),
    usage: usageRows.map((u) => ({
      actId: u.act_id,
      cachedTokens: u.cached_tokens,
      completionTokens: u.completion_tokens,
      model: u.model,
      promptTokens: u.prompt_tokens,
      reasoningTokens: u.reasoning_tokens,
    })),
  };
};

/** Converts a USD amount to exact integer micro-USD (1 USD = 1_000_000 micro-USD). */
export const usdToMicroUsd = (usd: number): number =>
  Number.isFinite(usd) ? Math.round(usd * 1_000_000) : 0;

/** Converts integer micro-USD back to USD. */
export const microUsdToUsd = (microUsd: number): number => microUsd / 1_000_000;

/** Resolves the configured daily USD spend cap for a workload, defaulting to DEFAULT_WORKLOAD_DAILY_CAPS_USD. */
export const resolveWorkloadDailyCapUsd = (
  workload: WorkloadKind,
  caps?: WorkloadDailyCapsUsd
): number => {
  const configured = caps === undefined ? undefined : caps[workload];
  if (typeof configured === "number" && Number.isFinite(configured)) {
    return configured;
  }
  return DEFAULT_WORKLOAD_DAILY_CAPS_USD[workload];
};

/** Evaluates whether a requested USD spend fits within a workload's verified daily micro-USD cap. */
export const evaluateWorkloadBudget = (
  workload: WorkloadKind,
  dayKey: string,
  spentMicroUsd: number,
  requestedUsd: number,
  caps?: WorkloadDailyCapsUsd
): WorkloadBudgetStatus => {
  const capUsd = resolveWorkloadDailyCapUsd(workload, caps);
  const capMicro = usdToMicroUsd(capUsd);
  const reqMicro = usdToMicroUsd(requestedUsd);
  const allowed = workloadWithinDailyCap(spentMicroUsd, reqMicro, capMicro);
  const remMicro = dailyRemainingMicroUsd(spentMicroUsd, capMicro);
  return {
    allowed,
    dailyUsdCap: capUsd,
    dayKey,
    remainingUsd: microUsdToUsd(remMicro),
    requestedUsd,
    spentUsd: microUsdToUsd(spentMicroUsd),
    workload,
  };
};

/** Evaluates whether a candidate curation proposal may be enqueued or auto-applied, enforcing default authority=false and blocking re-proposal after human rejection until newer evidence arrives. */
export const evaluateProposalEnqueue = (
  rejectedAtTx: number | undefined,
  evidenceTx: number,
  allowAutoApply = false
): ProposalEnqueueDecision => {
  if (
    rejectedAtTx !== undefined &&
    !proposalCanRequeueAfterRejection(rejectedAtTx, evidenceTx)
  ) {
    return {
      allowed: false,
      autoApply: false,
      reason: "rejected_awaiting_new_evidence",
      status: "blocked",
    };
  }
  const autoApply = proposalCanAutoApply(allowAutoApply, false);
  return {
    allowed: true,
    autoApply,
    status: autoApply ? "approved" : "pending",
  };
};

/** Builds a Lion journal commit program recording a workload spend fact in exact micro-USD. */
export const buildRecordWorkloadSpendProgram = (
  id: string,
  workload: WorkloadKind,
  dayKey: string,
  costMicroUsd: number,
  note: string
): readonly unknown[] => [
  "fact",
  [
    "workload_spend",
    ["quote", id],
    ["quote", workload],
    ["quote", dayKey],
    costMicroUsd,
    ["quote", note],
  ],
];

/** Builds a Lion journal commit program persisting a curation proposal row. */
export const buildEnqueueProposalProgram = (
  proposal: CurationProposal
): readonly unknown[] => [
  "fact",
  [
    "curation_proposal",
    ["quote", proposal.id],
    ["quote", proposal.proposalKey],
    ["quote", proposal.kind],
    ["quote", proposal.payload],
    proposal.evidenceTx,
    ["quote", proposal.status],
    proposal.allowAutoApply,
  ],
];

/** Builds a Lion journal commit program recording a human approval or rejection (persisting proposal_rejection when rejected). */
export const buildDecideProposalProgram = (
  proposal: CurationProposal,
  decision: "approved" | "rejected",
  decidedAtTx: number,
  reason: string
): readonly unknown[] => {
  const updated = [
    "fact",
    [
      "curation_proposal",
      ["quote", proposal.id],
      ["quote", proposal.proposalKey],
      ["quote", proposal.kind],
      ["quote", proposal.payload],
      proposal.evidenceTx,
      ["quote", decision],
      proposal.allowAutoApply,
    ],
  ];
  if (decision === "approved") {
    return updated;
  }
  return [
    "begin",
    updated,
    [
      "fact",
      [
        "proposal_rejection",
        ["quote", proposal.proposalKey],
        decidedAtTx,
        ["quote", reason],
      ],
    ],
  ];
};

/** Creates journal-backed per-workload daily USD spend cap controller and human-gated curation proposal queue. */
export const createWorkloadGovernanceFacade = (
  journal: JournaledDatabase,
  nowMs: () => number,
  dailyUsdCap: WorkloadDailyCapsUsd | undefined
): {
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
} => {
  const ensureGovernanceRelations = () =>
    Effect.gen(function* () {
      if (!journal.database.relations.has("workload_spend")) {
        yield* journal.commit(GOVERNANCE_RELATIONS_PROGRAM);
      }
    });
  const currentDayKey = (): string =>
    new Date(nowMs()).toISOString().slice(0, 10);
  const spentMicroUsdForDay = (
    workload: WorkloadKind,
    dayKey: string
  ): number => {
    let total = 0;
    const rel = journal.database.facts.get("workload_spend");
    if (rel !== undefined) {
      for (const row of rel.values()) {
        if (
          row[1] === workload &&
          row[2] === dayKey &&
          typeof row[3] === "number"
        ) {
          total += row[3] as number;
        }
      }
    }
    return total;
  };
  const capsUsd = dailyUsdCap ?? DEFAULT_WORKLOAD_DAILY_CAPS_USD;
  const workloadBudget = {
    check: (
      workload: WorkloadKind,
      requestedUsd: number,
      dayKey: string = currentDayKey()
    ): WorkloadBudgetStatus =>
      evaluateWorkloadBudget(
        workload,
        dayKey,
        spentMicroUsdForDay(workload, dayKey),
        requestedUsd,
        capsUsd
      ),
    recordSpend: (
      workload: WorkloadKind,
      costUsd: number,
      note = "",
      dayKey: string = currentDayKey()
    ): Promise<WorkloadBudgetStatus> =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* ensureGovernanceRelations();
          const before = evaluateWorkloadBudget(
            workload,
            dayKey,
            spentMicroUsdForDay(workload, dayKey),
            costUsd,
            capsUsd
          );
          if (!before.allowed) {
            return before;
          }
          const spendId = `${workload}:${dayKey}:${journal.revision + 1}`;
          yield* journal.commit(
            buildRecordWorkloadSpendProgram(
              spendId,
              workload,
              dayKey,
              usdToMicroUsd(costUsd),
              note
            )
          );
          return evaluateWorkloadBudget(
            workload,
            dayKey,
            spentMicroUsdForDay(workload, dayKey),
            0,
            capsUsd
          );
        })
      ),
    status: (
      workload: WorkloadKind,
      dayKey: string = currentDayKey()
    ): WorkloadBudgetStatus =>
      evaluateWorkloadBudget(
        workload,
        dayKey,
        spentMicroUsdForDay(workload, dayKey),
        0,
        capsUsd
      ),
  };
  const listProposals = (
    status: ProposalStatus | undefined
  ): readonly CurationProposal[] => {
    const out = [] as CurationProposal[];
    const rel = journal.database.facts.get("curation_proposal");
    if (rel !== undefined) {
      for (const row of rel.values()) {
        const pStatus = String(row[5]) as ProposalStatus;
        if (status !== undefined && pStatus !== status) {
          continue;
        }
        out.push({
          allowAutoApply: Boolean(row[6]),
          evidenceTx: Number(row[4] ?? 0),
          id: String(row[0]),
          kind: String(row[2]),
          payload:
            typeof row[3] === "object" && row[3] !== null
              ? (row[3] as Readonly<Record<string, unknown>>)
              : {},
          proposalKey: String(row[1]),
          status: pStatus,
        });
      }
    }
    return out;
  };
  const findRejectedTx = (proposalKey: string): number | undefined => {
    const rel = journal.database.facts.get("proposal_rejection");
    if (rel !== undefined) {
      for (const row of rel.values()) {
        if (row[0] === proposalKey && typeof row[1] === "number") {
          return row[1] as number;
        }
      }
    }
    return undefined;
  };
  const decideProposal = (
    id: string,
    decision: "approved" | "rejected",
    reason = ""
  ) =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* ensureGovernanceRelations();
        const existing = listProposals(undefined).find(
          (p: CurationProposal) => p.id === id
        );
        if (existing === undefined) {
          return { ok: false, revision: journal.revision };
        }
        const tx = journal.revision + 1;
        yield* journal.commit(
          buildDecideProposalProgram(existing, decision, tx, reason)
        );
        return {
          ok: true,
          proposal: { ...existing, decidedAtTx: tx, status: decision },
          revision: journal.revision,
        };
      })
    );
  const proposalQueue = {
    approve: (id: string, reason = "") =>
      decideProposal(id, "approved", reason),
    enqueue: (request: {
      readonly allowAutoApply?: boolean;
      readonly evidenceTx?: number;
      readonly id: string;
      readonly kind: string;
      readonly payload: Readonly<Record<string, unknown>>;
      readonly proposalKey: string;
    }) =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* ensureGovernanceRelations();
          const evidenceTx = request.evidenceTx ?? journal.revision;
          const decision = evaluateProposalEnqueue(
            findRejectedTx(request.proposalKey),
            evidenceTx,
            request.allowAutoApply === true
          );
          if (!decision.allowed) {
            return { decision, revision: journal.revision };
          }
          const proposal = {
            allowAutoApply: decision.autoApply,
            evidenceTx,
            id: request.id,
            kind: request.kind,
            payload: request.payload,
            proposalKey: request.proposalKey,
            status: decision.status === "approved" ? "approved" : "pending",
          } as CurationProposal;
          yield* journal.commit(buildEnqueueProposalProgram(proposal));
          return { decision, proposal, revision: journal.revision };
        })
      ),
    list: (status: ProposalStatus | undefined) => listProposals(status),
    reject: (id: string, reason = "") => decideProposal(id, "rejected", reason),
  };
  return { proposalQueue, workloadBudget };
};
