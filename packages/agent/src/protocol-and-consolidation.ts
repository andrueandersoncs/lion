/**
 * Declarative ActOutcome protocol builders, context curation forms, usage/resource meter projections, and held-out CoW memory consolidation for @lionlang/agent.
 */

import type { ExecutionLimits } from "@lionlang/core/evaluation/sandbox";
import type { Branch, JournaledDatabase } from "@lionlang/core/logic/journal";
import { type ActOutcome, quoteData } from "@lionlang/core/logic/reconcile";
import { Effect } from "effect";
import {
  isBlankReasoningReply,
  parseJsonIfString,
  scoreCheckpoints,
} from "./context-helpers.ts";
import type { BudgetPool } from "./governance.ts";
import type {
  AgentL0Entry,
  AgentModelPricing,
  AgentModelResponse,
  AgentResourceMeter,
  AgentUsageSummary,
  CodeletReflexResponse,
  ConsolidationCheckpoint,
  ConsolidationResult,
  ConsolidationVariant,
  ConsolidationVariantScore,
  ContextCurationRequest,
} from "./runtime.ts";
import { estimateTokenCountFromLength } from "./runtime-kernel.ts";

export interface AgentProtocolDeps {
  readonly nextCompactionSeq: () => number;
  readonly nextMessageSeq: () => number;
}

export interface ConsolidationHostContext {
  readonly journal: JournaledDatabase;
  readonly pricingKnown: boolean;
  readonly queryLimits: ExecutionLimits;
  readonly tryPromoteWinner: (winnerBranch: Branch | undefined) => Promise<{
    readonly promoted: boolean;
    readonly promotionError?: string;
  }>;
}

interface UsageLogRow {
  readonly cached_tokens: number;
  readonly completion_tokens: number;
  readonly prompt_tokens: number;
  readonly reasoning_tokens: number;
}

interface CompactOutcomeResult {
  readonly coveredUpTo: number;
  readonly summary: string;
  readonly tokens: number;
}

interface RawL0Row {
  readonly content: string;
  readonly expires_after_seq: number | null;
  readonly id: string;
  readonly last_used_seq: number;
  readonly source_seqs: readonly number[];
  readonly topic: string;
  readonly usage_count: number;
}

export interface ProceduralAdjustmentRequest {
  readonly approveOnPass?: boolean;
  readonly avoidanceRule?: string;
  readonly budgetPool?: BudgetPool;
  readonly failureReason: string;
  readonly guardrailId?: string;
  readonly heldOutCheckpoints?: readonly ConsolidationCheckpoint[];
  readonly newId: string;
  readonly nowMs?: number;
  readonly olderId: string;
  readonly promote?: boolean;
  readonly revisedGuidance: string;
  readonly revisedKind?: "validated_strategy" | "workflow";
  readonly sourceRunId: string;
  readonly sourceSteps: readonly number[];
  readonly symptom?: string;
  readonly topic: string;
  readonly trainCheckpoints?: readonly ConsolidationCheckpoint[];
  readonly triggerPattern: string;
  readonly trustTier: "host_attested" | "untrusted" | "verified_user";
}

export interface ProceduralAdjustmentResult {
  readonly consolidation?: ConsolidationResult;
  readonly newId: string;
  readonly olderId: string;
  readonly program: readonly unknown[];
  readonly promoted: boolean;
  readonly rejectedRegression: boolean;
  readonly revision: number;
}

export type InferOutcomeResult = AgentModelResponse & {
  readonly __returnValidationRetryFeedback?: string;
};

export const computeL0Context = (
  journal: JournaledDatabase,
  l0MaxEntries: number,
  l0MaxChars: number
): {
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
  ) as readonly RawL0Row[];
  const ranked = rawRows
    .map(
      (row: RawL0Row) =>
        ({
          content: String(row.content),
          expiresAfterSeq:
            typeof row.expires_after_seq === "number"
              ? row.expires_after_seq
              : null,
          id: String(row.id),
          lastUsedSeq: Number(row.last_used_seq ?? 0),
          sourceSeqs: Array.isArray(row.source_seqs)
            ? row.source_seqs
                .filter((n) => typeof n === "number")
                .map((n) => n as number)
            : [],
          topic: String(row.topic),
          usageCount: Number(row.usage_count ?? 0),
        }) as AgentL0Entry
    )
    .sort((a: AgentL0Entry, b: AgentL0Entry) => {
      if (b.usageCount !== a.usageCount) {
        return b.usageCount - a.usageCount;
      }
      if (b.lastUsedSeq !== a.lastUsedSeq) {
        return b.lastUsedSeq - a.lastUsedSeq;
      }
      return a.id.localeCompare(b.id);
    });
  const selected = [] as AgentL0Entry[];
  let usedChars = 0;
  for (const entry of ranked) {
    if (selected.length >= l0MaxEntries) {
      break;
    }
    const entryChars = entry.topic.length + entry.content.length;
    if (usedChars + entryChars > l0MaxChars) {
      continue;
    }
    selected.push(entry);
    usedChars += entryChars;
  }
  selected.sort((a: AgentL0Entry, b: AgentL0Entry) => a.id.localeCompare(b.id));
  return { entries: selected, evictedCount: ranked.length - selected.length };
};

export const computeUsageSummary = (
  journal: JournaledDatabase
): AgentUsageSummary => {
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
  ) as readonly UsageLogRow[];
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

export const computeResourceMeter = (params: {
  readonly contextWindow?: number;
  readonly journal: JournaledDatabase;
  readonly nowMs: () => number;
  readonly pricingPerMillionTokens?: AgentModelPricing;
  readonly startedAtMs: number;
  readonly usage: AgentUsageSummary;
}): AgentResourceMeter => {
  const tokens = Effect.runSync(
    params.journal.read(["find", "?t", ["active_tokens", "?t"]])
  ) as readonly number[];
  const activeTokens = tokens[0] ?? 0;
  const elapsedSeconds = Math.max(
    0,
    Math.round(((params.nowMs() - params.startedAtMs) / 1000) * 10) / 10
  );
  const usage = params.usage;
  const cacheHitPercent =
    usage.promptTokens > 0
      ? Math.round((usage.cachedTokens / usage.promptTokens) * 1000) / 10
      : 0;
  let costUsd = undefined as number | undefined;
  if (params.pricingPerMillionTokens !== undefined) {
    const pricing = params.pricingPerMillionTokens;
    const uncachedPrompt = Math.max(0, usage.promptTokens - usage.cachedTokens);
    const rawUsd =
      (uncachedPrompt * pricing.input +
        usage.cachedTokens * pricing.cachedInput +
        usage.completionTokens * pricing.output) /
      1_000_000;
    costUsd = Math.round(rawUsd * 10_000) / 10_000;
  }
  return {
    activeTokens,
    cacheHitPercent,
    ...(params.contextWindow === undefined
      ? {}
      : { contextWindow: params.contextWindow }),
    ...(costUsd === undefined ? {} : { costUsd }),
    elapsedSeconds,
    totalCachedTokens: usage.cachedTokens,
    totalCompletionTokens: usage.completionTokens,
    totalPromptTokens: usage.promptTokens,
    totalReasoningTokens: usage.reasoningTokens,
    turn: usage.calls + 1,
  };
};

export const buildCurationForms = (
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
    const summaryTokens = estimateTokenCountFromLength(summary.length);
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

const buildFailedOutcome = (
  deps: AgentProtocolDeps,
  outcome: ActOutcome
): unknown => {
  const errMsg = outcome.error ?? "Act failed";
  if (outcome.kind !== "tool") {
    return ["fact", ["act_failed", outcome.id, quoteData(errMsg)]];
  }
  const seq = deps.nextMessageSeq();
  const toolName = String(
    (outcome.payload as { readonly tool?: string }).tool ?? "tool"
  );
  const content = `Tool error (${outcome.id}): ${errMsg}`;
  return [
    "begin",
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
  res: InferOutcomeResult
): void => {
  if (res.usage === undefined) {
    return;
  }
  const u = res.usage;
  forms.push([
    "fact",
    [
      "usage_log",
      actId,
      quoteData(res.model ?? "unknown"),
      u.promptTokens ?? 0,
      u.cachedTokens ?? 0,
      u.completionTokens ?? 0,
      u.reasoningTokens ?? 0,
    ],
  ]);
};

const appendReasoningFact = (
  forms: unknown[],
  turnSeq: number,
  res: InferOutcomeResult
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

const buildInferOutcome = (
  deps: AgentProtocolDeps,
  outcome: ActOutcome,
  seenToolIds: Set<string>
): unknown => {
  const res = (outcome.result ?? {}) as InferOutcomeResult;
  const turnSeq = Number(
    (outcome.payload as { readonly turn_seq?: number }).turn_seq ?? 0
  );
  const forms = [] as unknown[];
  appendUsageFact(forms, outcome.id, res);
  if (isBlankReasoningReply(res)) {
    const reason =
      res.finishReason === "length"
        ? "Model exhausted output token budget during reasoning (finish_reason=length, empty content)."
        : "Model returned reasoning without visible content or tool calls.";
    forms.push(["fact", ["act_failed", outcome.id, quoteData(reason)]]);
    return ["begin", ...forms];
  }
  let seqCursor = deps.nextMessageSeq();
  if (typeof res.text === "string" && res.text.length > 0) {
    forms.push([
      "fact",
      [
        "message",
        seqCursor,
        "assistant",
        quoteData(res.text),
        estimateTokenCountFromLength(res.text.length),
      ],
    ]);
    seqCursor += 1;
  }
  if (typeof res.__returnValidationRetryFeedback === "string") {
    const feedback = res.__returnValidationRetryFeedback;
    forms.push([
      "fact",
      [
        "message",
        seqCursor,
        "user",
        quoteData(feedback),
        estimateTokenCountFromLength(feedback.length),
      ],
    ]);
  }
  appendReasoningFact(forms, turnSeq, res);
  let callIdx = 0;
  for (const call of res.toolCalls ?? []) {
    let cid: string = call.id;
    while (seenToolIds.has(cid)) {
      callIdx += 1;
      cid = `${call.id}#t${turnSeq}-${callIdx}`;
    }
    seenToolIds.add(cid);
    forms.push([
      "fact",
      ["tool_request", cid, turnSeq, call.tool, quoteData(call.args)],
    ]);
  }
  const cleanRes = {} as Record<string, unknown>;
  for (const entry of Object.entries(res)) {
    if (entry[0] !== "__returnValidationRetryFeedback") {
      cleanRes[entry[0]] = entry[1];
    }
  }
  forms.push(["fact", ["act_done", outcome.id, quoteData(cleanRes)]]);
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

export const createAgentProtocol = (
  deps: AgentProtocolDeps
): { readonly onResult: (outcome: ActOutcome) => unknown } => {
  const seenToolIds = new Set<string>();
  return {
    onResult: (outcome: ActOutcome) => {
      if (!outcome.ok) {
        return buildFailedOutcome(deps, outcome);
      }
      if (outcome.kind === "compact") {
        const res = outcome.result as CompactOutcomeResult;
        return [
          "begin",
          [
            "fact",
            [
              "compaction",
              deps.nextCompactionSeq(),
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
        const seq = deps.nextMessageSeq();
        const toolName = String(
          (outcome.payload as { readonly tool?: string }).tool ?? "tool"
        );
        return [
          "begin",
          [
            "fact",
            [
              "message",
              seq,
              "tool",
              quoteData(text),
              estimateTokenCountFromLength(text.length),
            ],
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
        return buildInferOutcome(deps, outcome, seenToolIds);
      }
      return [
        "fact",
        ["act_done", outcome.id, quoteData(outcome.result ?? null)],
      ];
    },
  };
};

const evaluateConsolidationVariant = async (
  ctx: ConsolidationHostContext,
  variant: ConsolidationVariant,
  trainCheckpoints: readonly ConsolidationCheckpoint[],
  heldOutCheckpoints: readonly ConsolidationCheckpoint[],
  baselineHeldOutErrors: number
): Promise<{
  readonly branch?: Branch;
  readonly score: ConsolidationVariantScore;
}> => {
  const branch = await Effect.runPromise(
    ctx.journal.fork(`consolidate:${variant.id}`)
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
    ctx.queryLimits
  );
  const heldOutScore = scoreCheckpoints(
    branch.journal.database,
    heldOutCheckpoints,
    ctx.queryLimits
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

const isBetterConsolidationScore = (
  score: ConsolidationVariantScore,
  bestHeldOut: number,
  bestTrain: number
): boolean =>
  !score.rejectedRegression &&
  (score.heldOutErrors < bestHeldOut ||
    (score.heldOutErrors === bestHeldOut && score.trainErrors < bestTrain));

export const runConsolidateMemory = async (
  ctx: ConsolidationHostContext,
  request: {
    readonly budgetPool?: BudgetPool;
    readonly heldOutCheckpoints: readonly ConsolidationCheckpoint[];
    readonly promote?: boolean;
    readonly trainCheckpoints: readonly ConsolidationCheckpoint[];
    readonly variants: readonly ConsolidationVariant[];
  }
): Promise<ConsolidationResult> => {
  if (request.budgetPool !== undefined) {
    request.budgetPool.checkBeforeCall({ pricingKnown: ctx.pricingKnown });
  }
  const baselineTrain = scoreCheckpoints(
    ctx.journal.database,
    request.trainCheckpoints,
    ctx.queryLimits
  );
  const baselineHeldOut = scoreCheckpoints(
    ctx.journal.database,
    request.heldOutCheckpoints,
    ctx.queryLimits
  );
  const scores = [] as ConsolidationVariantScore[];
  let winnerId = null as string | null;
  let winnerBranch = undefined as Branch | undefined;
  let bestHeldOutErrors = baselineHeldOut.errors;
  let bestTrainErrors = baselineTrain.errors;
  for (const variant of request.variants) {
    const evaluated = await evaluateConsolidationVariant(
      ctx,
      variant,
      request.trainCheckpoints,
      request.heldOutCheckpoints,
      baselineHeldOut.errors
    );
    scores.push(evaluated.score);
    if (
      evaluated.branch !== undefined &&
      isBetterConsolidationScore(
        evaluated.score,
        bestHeldOutErrors,
        bestTrainErrors
      )
    ) {
      bestHeldOutErrors = evaluated.score.heldOutErrors;
      bestTrainErrors = evaluated.score.trainErrors;
      winnerId = variant.id;
      winnerBranch = evaluated.branch;
    }
  }
  const promo =
    request.promote === true
      ? await ctx.tryPromoteWinner(winnerBranch)
      : ({ promoted: false } as {
          readonly promoted: boolean;
          readonly promotionError?: string;
        });
  return {
    baselineHeldOutErrors: baselineHeldOut.errors,
    baselineTrainErrors: baselineTrain.errors,
    promoted: promo.promoted,
    ...(promo.promotionError === undefined
      ? {}
      : { promotionError: promo.promotionError }),
    revision: ctx.journal.revision,
    scores,
    winnerId,
  };
};

/** Builds an additive Memp/ACE Lion program that writes a revised procedural_memory, optional failure_guardrail, and an explicit supersedes_memory edge retiring olderId without destructive overwrite. */
export const buildProceduralAdjustmentProgram = (
  request: ProceduralAdjustmentRequest
): readonly unknown[] => {
  const now = request.nowMs ?? Date.now();
  const kind = request.revisedKind ?? "validated_strategy";
  const forms = [] as unknown[];
  forms.push([
    "fact",
    [
      "procedural_memory",
      quoteData(request.newId),
      quoteData(request.topic),
      quoteData(kind),
      quoteData(request.triggerPattern),
      quoteData(request.revisedGuidance),
      quoteData(request.trustTier),
      now,
      null,
      0,
      now,
      quoteData(request.sourceRunId),
      quoteData(request.sourceSteps),
    ],
  ]);
  forms.push([
    "fact",
    [
      "supersedes_memory",
      quoteData(request.newId),
      quoteData(request.olderId),
      quoteData(request.failureReason),
    ],
  ]);
  if (
    !(request.guardrailId === undefined || request.avoidanceRule === undefined)
  ) {
    forms.push([
      "fact",
      [
        "failure_guardrail",
        quoteData(request.guardrailId),
        quoteData(request.topic),
        quoteData(request.symptom ?? request.failureReason),
        quoteData(request.avoidanceRule),
        quoteData(request.trustTier),
        now,
        null,
        0,
        now,
        quoteData(request.sourceRunId),
        quoteData(request.sourceSteps),
      ],
    ]);
  }
  if (request.approveOnPass === true) {
    forms.push([
      "fact",
      [
        "memory_approval",
        quoteData(request.newId),
        "approved",
        "held_out_verifier",
        now,
        quoteData(request.failureReason),
      ],
    ]);
  }
  return ["begin", ...forms];
};

/** Memp failure-triggered procedural adjustment: builds an additive supersedes_memory delta for a failing procedural_memory and gates promotion through held-out CoW fork validation when checkpoints are provided. */
export const adjustProceduralMemory = async (
  ctx: ConsolidationHostContext,
  request: ProceduralAdjustmentRequest
): Promise<ProceduralAdjustmentResult> => {
  const program = buildProceduralAdjustmentProgram(request);
  const train = request.trainCheckpoints ?? [];
  const heldOut = request.heldOutCheckpoints ?? [];
  const hasCheckpoints = train.length > 0 || heldOut.length > 0;
  if (hasCheckpoints) {
    const consolidation = await runConsolidateMemory(ctx, {
      ...(request.budgetPool === undefined
        ? {}
        : { budgetPool: request.budgetPool }),
      heldOutCheckpoints: heldOut,
      promote: request.promote !== false,
      trainCheckpoints: train,
      variants: [{ id: `adjust:${request.newId}`, program }],
    });
    const firstScore = consolidation.scores[0];
    const rejected =
      firstScore === undefined ? true : firstScore.rejectedRegression;
    return {
      consolidation,
      newId: request.newId,
      olderId: request.olderId,
      program,
      promoted: consolidation.promoted,
      rejectedRegression: rejected,
      revision: consolidation.revision,
    };
  }
  if (request.promote === false) {
    return {
      newId: request.newId,
      olderId: request.olderId,
      program,
      promoted: false,
      rejectedRegression: false,
      revision: ctx.journal.revision,
    };
  }
  await Effect.runPromise(ctx.journal.commit(program));
  return {
    newId: request.newId,
    olderId: request.olderId,
    program,
    promoted: true,
    rejectedRegression: false,
    revision: ctx.journal.revision,
  };
};
