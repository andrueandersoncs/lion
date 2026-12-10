/**
 * Subagent trajectory capture, least-privilege tool-policy expansion, bounded parallel subagents, static helper pre-validation, persisted helper listing, and multi-round BudgetPool/held-out/cost-ratio-gated metaOptimize orchestrator for @lionlang/agent.
 */

import { analyze, flattenAnalysis } from "@lionlang/core/analysis/analyze";
import { lint } from "@lionlang/core/analysis/lint";
import {
  definitionBindings,
  relationBindings,
} from "@lionlang/core/logic/database";
import type { Branch, JournaledDatabase } from "@lionlang/core/logic/journal";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { stdlib } from "@lionlang/core/modules";
import type { LionExpressionType } from "@lionlang/core/schemas/lion-expression";
import { Effect } from "effect";
import {
  DEFAULT_REIFIED_SYSTEM_PROMPT,
  DEFAULT_TOOL_CATALOG,
  omitUndefined,
  parseJsonIfString,
  type StoredToolResultRow,
  tryParseJsonValue,
} from "./context-helpers.ts";
import {
  type BudgetPool,
  isFatalHarnessError,
  renderStructuredInput,
} from "./governance.ts";
import type {
  AgentContextMessage,
  AgentHost,
  MetaOptimizeCandidate,
  MetaOptimizeIterationScore,
  MetaOptimizeRequest,
  MetaOptimizeResult,
  MetaOptimizeTask,
  MetaOptimizeYardstickConfig,
  ModelAdapter,
  SubagentForkOptions,
  SubagentInvokeRequest,
  SubagentInvokeResult,
  SubagentTrajectorySlice,
} from "./runtime.ts";

export interface PersistedHelperInfo {
  readonly definition: unknown;
  readonly name: string;
}

export interface MetaOptimizeHostContext {
  readonly depth: number;
  readonly forkSubagent: (
    nameOrOptions?: string | SubagentForkOptions
  ) => Promise<{ readonly branch: Branch; readonly host: AgentHost }>;
  readonly journal: JournaledDatabase;
  readonly maxDepth: number;
  readonly pricingKnown: boolean;
  readonly systemPrompt?: string;
  readonly tryPromoteWinner: (branch: Branch | undefined) => Promise<{
    readonly promoted: boolean;
    readonly promotionError?: string;
  }>;
}

interface FailedTrainTrajectory {
  readonly answer: string;
  readonly feedback?: string;
  readonly taskId: string;
  readonly trajectory?: SubagentTrajectorySlice;
}

interface TaskSuiteEvalResult {
  readonly failed: readonly FailedTrainTrajectory[];
  readonly passed: number;
  readonly roundPassed: readonly number[];
  readonly totalRuns: number;
}

export const readLatestSystemPromptEpoch = (db: JournaledDatabase): number => {
  const rows = Effect.runSync(
    db.read([
      "query",
      ["system_prompt", "?epoch", "?_content"],
      { limit: 1, order: "-epoch" },
    ])
  ) as readonly { readonly epoch?: number }[];
  return rows[0]?.epoch ?? -1;
};

/** Returns the latest promoted/forked system_prompt (epoch > 0) from the journal, falling back to host options.systemPrompt. */
export const resolveActiveSystemPrompt = (
  db: JournaledDatabase,
  fallback: string | undefined
): string | undefined => {
  const rows = Effect.runSync(
    db.read([
      "query",
      ["system_prompt", "?epoch", "?content"],
      { limit: 1, order: "-epoch" },
    ])
  ) as readonly { readonly content?: string; readonly epoch?: number }[];
  const latest = rows[0];
  if (
    latest !== undefined &&
    (latest.epoch ?? 0) > 0 &&
    typeof latest.content === "string"
  ) {
    return latest.content;
  }
  return fallback;
};

/** Lists all persisted Lion define helpers committed to the journal database, sorted deterministically by name. */
export const listPersistedHelpers = (
  journal: JournaledDatabase
): readonly PersistedHelperInfo[] => {
  const out = [] as PersistedHelperInfo[];
  for (const entry of journal.database.definitions.entries()) {
    out.push({ definition: entry[1].definition, name: entry[0] });
  }
  out.sort((a: PersistedHelperInfo, b: PersistedHelperInfo) =>
    a.name.localeCompare(b.name)
  );
  return out;
};

/** Expands least-privilege allowedTools and blockedTools lists into a deterministic sorted set of policy_blocked_tool names. */
export const computeBlockedToolsForFork = (
  allowedTools: readonly string[] | undefined,
  blockedTools: readonly string[] | undefined
): readonly string[] => {
  const blocked = new Set(blockedTools ?? []);
  if (allowedTools !== undefined) {
    const allowed = new Set(allowedTools);
    for (const entry of DEFAULT_TOOL_CATALOG) {
      if (!allowed.has(entry.name)) {
        blocked.add(entry.name);
      }
    }
    if (!allowed.has("shell-exec")) {
      blocked.add("shell-exec");
    }
  }
  return Array.from(blocked).sort((a: string, b: string) => a.localeCompare(b));
};

const runSubagentWorker = async (state: {
  fatalError: unknown;
  readonly invokeOne: (
    request: SubagentInvokeRequest
  ) => Promise<SubagentInvokeResult>;
  nextIdx: number;
  readonly requests: readonly SubagentInvokeRequest[];
  readonly results: SubagentInvokeResult[];
}): Promise<void> => {
  const total = state.requests.length;
  while (state.fatalError === undefined && state.nextIdx < total) {
    const idx = state.nextIdx;
    state["nextIdx"] = idx + 1;
    const req = state.requests[idx];
    if (req !== undefined) {
      try {
        const res = await state.invokeOne(req);
        state.results[idx] = res;
      } catch (err) {
        if (state.fatalError === undefined) {
          state["fatalError"] = err;
        }
        return;
      }
    }
  }
};

/** Runs multiple subagent requests with bounded concurrency, exact input-index result ordering, and fail-fast uncatchable steers error propagation. */
export const runSubagentsParallel = async (params: {
  readonly invokeOne: (
    request: SubagentInvokeRequest
  ) => Promise<SubagentInvokeResult>;
  readonly maxConcurrency?: number;
  readonly requests: readonly SubagentInvokeRequest[];
}): Promise<readonly SubagentInvokeResult[]> => {
  const total = params.requests.length;
  if (total === 0) {
    return [];
  }
  const limit = Math.max(
    1,
    Math.min(total, Math.floor(params.maxConcurrency ?? 4))
  );
  const results = Array.from({ length: total }) as SubagentInvokeResult[];
  const state = {
    fatalError: undefined as unknown,
    invokeOne: params.invokeOne,
    nextIdx: 0,
    requests: params.requests,
    results,
  };
  const workers = [] as Promise<void>[];
  for (let w = 0; w < limit; w += 1) {
    workers.push(runSubagentWorker(state));
  }
  await Promise.all(workers);
  if (state.fatalError !== undefined) {
    throw state.fatalError;
  }
  return results;
};

/** Statically analyzes and CoW-fork dry-runs candidate Lion helperDefinitions before metaOptimize spends any LLM tokens. */
export const validateCandidateHelpers = async (
  journal: JournaledDatabase,
  helperDefinitions: readonly unknown[]
): Promise<{ readonly errors: readonly string[]; readonly ok: boolean }> => {
  if (helperDefinitions.length === 0) {
    return { errors: [], ok: true };
  }
  const errors = [] as string[];
  const parsedForms = [] as unknown[];
  const declared = Array.from(journal.database.relations.keys());
  const env = {
    ...stdlib,
    ...relationBindings(journal.database),
    ...definitionBindings(journal.database),
  };
  for (let i = 0; i < helperDefinitions.length; i += 1) {
    const raw = helperDefinitions[i];
    try {
      const parsed = parseJsonIfString(raw);
      const diagNodes = flattenAnalysis(
        analyze(parsed as LionExpressionType, env)
      ).filter(
        (node) =>
          node.diagnostic !== undefined ||
          node.warning !== undefined ||
          node.meaning?.kind === "unbound"
      );
      const linted = Effect.runSync(lint(parsed, declared, journal.database));
      if (diagNodes.length > 0 || linted.length > 0) {
        for (const diag of diagNodes) {
          errors.push(
            `helper[${i}]: ${diag.meaning?.kind === "unbound" ? `unbound symbol ${diag.label}` : (diag.diagnostic ?? diag.warning ?? "analysis error")}`
          );
        }
        for (const w of linted) {
          errors.push(`helper[${i}]: ${w.warning}`);
        }
      } else {
        parsedForms.push(parsed);
      }
    } catch (err) {
      errors.push(
        `helper[${i}]: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  if (errors.length > 0) {
    return { errors, ok: false };
  }
  const dryBranch = await Effect.runPromise(
    journal.fork("meta-validate-helpers")
  );
  for (let i = 0; i < parsedForms.length; i += 1) {
    try {
      await Effect.runPromise(dryBranch.journal.commit(parsedForms[i]));
    } catch (err) {
      errors.push(
        `helper[${i}] commit failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  return { errors, ok: errors.length === 0 };
};

/** Captures the child subagent's lossless message and tool_result trajectory slice after afterSeq. */
export const captureChildTrajectory = (
  childJournal: JournaledDatabase,
  afterSeq = 0
): SubagentTrajectorySlice => {
  const messages = Effect.runSync(
    childJournal.read([
      "query",
      [
        "and",
        ["message", "?seq", "?role", "?content", "?tokens"],
        ["number/greaterThan", "?seq", afterSeq],
      ],
      { order: "seq" },
    ])
  ) as readonly AgentContextMessage[];
  const toolRows = Effect.runSync(
    childJournal.read([
      "query",
      [
        "and",
        ["tool_result", "?call_id", "?seq", "?tool", "?status", "?content"],
        ["number/greaterThan", "?seq", afterSeq],
      ],
      { order: "seq" },
    ])
  ) as readonly StoredToolResultRow[];
  return {
    messages,
    toolResults: toolRows.map((r) => ({
      callId: r.call_id,
      content: r.content,
      seq: r.seq,
      status: r.status,
      tool: r.tool,
    })),
  };
};

const parseOptionalJsonArg = (raw: unknown): unknown =>
  typeof raw === "string" && raw.trim().length > 0
    ? (JSON.parse(raw) as unknown)
    : undefined;

const parseStringArrayArg = (raw: unknown): readonly string[] | undefined => {
  const parsed = parseOptionalJsonArg(raw);
  if (!Array.isArray(parsed)) {
    return undefined;
  }
  return parsed.filter((v) => typeof v === "string").map((v) => v as string);
};

/** Parses strict-mode JSON tool arguments for subagent-invoke into a typed SubagentInvokeRequest. */
export const parseSubagentInvokeArgs = (
  args: Readonly<Record<string, unknown>>
): SubagentInvokeRequest => {
  const task = String(args.task ?? "").trim();
  if (task.length === 0) {
    throw new Error("subagent-invoke requires a non-empty task.");
  }
  const maxSteps =
    typeof args.maxSteps === "number" && Number.isFinite(args.maxSteps)
      ? Math.max(1, Math.min(32, Math.floor(args.maxSteps)))
      : undefined;
  const instructions =
    typeof args.instructions === "string" && args.instructions.length > 0
      ? args.instructions
      : undefined;
  const workspaceMode: "inherit" | "worktree" | undefined =
    args.workspaceMode === "worktree"
      ? "worktree"
      : args.workspaceMode === "inherit"
        ? "inherit"
        : undefined;
  return {
    ...omitUndefined({
      allowedTools: parseStringArrayArg(args.allowedToolsJson),
      blockedTools: parseStringArrayArg(args.blockedToolsJson),
      helperDefinitions: parseOptionalJsonArg(args.helperDefinitionsJson) as
        | readonly unknown[]
        | undefined,
      inputs: parseOptionalJsonArg(args.inputsJson) as
        | Readonly<Record<string, unknown>>
        | undefined,
      instructions,
      maxSteps,
      returnSchema: parseOptionalJsonArg(args.returnSchemaJson),
      workspaceMode,
    }),
    includeTrajectory: args.includeTrajectory === true,
    task,
  };
};

const readSeedSystemPrompt = (
  ctx: MetaOptimizeHostContext,
  explicit: string | undefined
): string => {
  if (explicit !== undefined) {
    return explicit;
  }
  const latestPrompts = Effect.runSync(
    ctx.journal.read([
      "query",
      ["system_prompt", "?epoch", "?content"],
      { limit: 1, order: "-epoch" },
    ])
  ) as readonly { readonly content?: string }[];
  return (
    latestPrompts[0]?.content ??
    ctx.systemPrompt ??
    DEFAULT_REIFIED_SYSTEM_PROMPT
  );
};

const evaluateMetaTasksOnFork = async (
  ctx: MetaOptimizeHostContext,
  params: {
    readonly budgetPool: BudgetPool;
    readonly helperDefinitions: readonly unknown[];
    readonly maxStepsPerTask?: number;
    readonly name: string;
    readonly prompt: string;
    readonly roundsPerTask: number;
    readonly solverModel?: ModelAdapter;
    readonly tasks: readonly MetaOptimizeTask[];
  }
): Promise<TaskSuiteEvalResult> => {
  const failed = [] as FailedTrainTrajectory[];
  const roundPassed = [] as number[];
  let passed = 0;
  for (let round = 0; round < params.roundsPerTask; round += 1) {
    let thisRoundPassed = 0;
    for (const task of params.tasks) {
      const forked = await ctx.forkSubagent({
        budgetPool: params.budgetPool,
        maxDepth: Math.max(ctx.maxDepth, ctx.depth + 3),
        ...(params.solverModel === undefined
          ? {}
          : { model: params.solverModel }),
        name: `${params.name}:r${round}:${task.id}`,
        scopedDefinitions: params.helperDefinitions,
        systemPrompt: params.prompt,
      });
      const evalHost = forked.host;
      const promptText =
        task.inputs === undefined
          ? task.task
          : `${task.task}\n\n<structured_inputs>\n${renderStructuredInput(task.inputs, {})}\n</structured_inputs>`;
      const turn = await evalHost.submitUserMessage(
        promptText,
        omitUndefined({ maxSteps: params.maxStepsPerTask })
      );
      const answer = turn.assistantMessages.at(-1)?.content ?? "";
      const trajectory = captureChildTrajectory(evalHost.journal, 0);
      const subResult = {
        answer,
        depth: ctx.depth + 1,
        ok: true,
        parsed: tryParseJsonValue(answer),
        runId: `${params.name}:r${round}:${task.id}`,
        status: turn.status,
        trajectory,
        usage: evalHost.getUsageSummary(),
      };
      const grade = task.evaluate(subResult);
      if (grade.passed) {
        passed += 1;
        thisRoundPassed += 1;
      } else {
        failed.push({
          answer,
          ...(grade.feedback === undefined ? {} : { feedback: grade.feedback }),
          taskId: task.id,
          trajectory,
        });
      }
    }
    roundPassed.push(thisRoundPassed);
  }
  return {
    failed,
    passed,
    roundPassed,
    totalRuns: params.tasks.length * params.roundsPerTask,
  };
};

const proposeViaMetaModel = async (
  ctx: MetaOptimizeHostContext,
  params: {
    readonly bestPrompt: string;
    readonly budgetPool: BudgetPool;
    readonly failedTrainTrajectories: readonly FailedTrainTrajectory[];
    readonly iteration: number;
    readonly metaModel: ModelAdapter;
  }
): Promise<MetaOptimizeCandidate | null> => {
  const forked = await ctx.forkSubagent({
    budgetPool: params.budgetPool,
    maxDepth: Math.max(ctx.maxDepth, ctx.depth + 3),
    model: params.metaModel,
    name: `meta-opt:${params.iteration}`,
    returnSchema: [
      "schema/open",
      { id: "value/string?", prompt: "value/string?" },
    ],
  });
  const metaPrompt = [
    `Optimization iteration ${params.iteration}.`,
    `Current solver prompt:\n${params.bestPrompt}`,
    `Failed training trajectories:\n${renderStructuredInput(params.failedTrainTrajectories, { maxChars: 4000 })}`,
    'Return JSON: {"id": "<candidate-id>", "prompt": "<updated-prompt>", "helperDefinitions": [...optional Lion define forms...]}',
  ].join("\n\n");
  const turn = await forked.host.submitUserMessage(metaPrompt, { maxSteps: 6 });
  const raw = turn.assistantMessages.at(-1)?.content ?? "";
  const parsed = tryParseJsonValue(raw) as Partial<MetaOptimizeCandidate>;
  if (
    typeof parsed?.prompt !== "string" ||
    (parsed.prompt as string).trim().length === 0
  ) {
    return null;
  }
  return {
    ...(Array.isArray(parsed.helperDefinitions)
      ? { helperDefinitions: parsed.helperDefinitions }
      : {}),
    id:
      typeof parsed.id === "string" && parsed.id.length > 0
        ? parsed.id
        : `iter-${params.iteration}`,
    prompt: parsed.prompt as string,
  };
};

const checkMetaRejectionReason = (params: {
  readonly baselineCostUsd: number;
  readonly baselineHeldOutPassed: number;
  readonly baselineRoundHeldOut: readonly number[];
  readonly candidateCostUsd: number;
  readonly heldOutPassed: number;
  readonly heldOutTotal: number;
  readonly maxCostRatio?: number;
  readonly minHeldOutPassRate?: number;
  readonly requireNonRegressionPerSeed: boolean;
  readonly roundHeldOut: readonly number[];
}): string | undefined => {
  if (params.heldOutPassed < params.baselineHeldOutPassed) {
    return "held-out pass count regressed below baseline";
  }
  if (params.requireNonRegressionPerSeed) {
    for (let r = 0; r < params.baselineRoundHeldOut.length; r += 1) {
      if (
        (params.roundHeldOut[r] ?? 0) < (params.baselineRoundHeldOut[r] ?? 0)
      ) {
        return `held-out round ${r} regressed below baseline`;
      }
    }
  }
  if (params.minHeldOutPassRate !== undefined) {
    const rate = params.heldOutPassed / Math.max(1, params.heldOutTotal);
    if (rate < params.minHeldOutPassRate) {
      return "held-out pass rate below minHeldOutPassRate floor";
    }
  }
  if (
    params.maxCostRatio !== undefined &&
    params.baselineCostUsd > 0 &&
    params.candidateCostUsd / params.baselineCostUsd > params.maxCostRatio
  ) {
    return "candidate evaluation cost ratio exceeded maxCostRatio";
  }
  return undefined;
};

/** DuoDiscover Stage 2B per-category multi-fidelity screening funnel for metaOptimize: runs a cheap 1-round CoW fork pass on yardstick.tasks only when fidelityStatus is validated and budget >= 8 true-eval equivalents, pruning weak candidates before expensive full train/held-out evaluation. */
export const yardstickScreenMetaCandidate = async (
  ctx: MetaOptimizeHostContext,
  params: {
    readonly budgetPool: BudgetPool;
    readonly candidate: MetaOptimizeCandidate;
    readonly helperDefinitions: readonly unknown[];
    readonly maxStepsPerTask?: number;
    readonly solverModel?: ModelAdapter;
    readonly yardstick: MetaOptimizeYardstickConfig;
  }
): Promise<{
  readonly bypassed: boolean;
  readonly passRate: number;
  readonly passed: boolean;
  readonly reason: string;
}> => {
  const y = params.yardstick;
  const budgetEq = y.budgetTrueEvalEquivalents ?? 20;
  if (
    budgetEq < 8 ||
    y.fidelityStatus !== "validated" ||
    y.tasks.length === 0
  ) {
    return {
      bypassed: true,
      passRate: 1,
      passed: true,
      reason: "yardstick_bypassed",
    };
  }
  const shared = omitUndefined({
    maxStepsPerTask: params.maxStepsPerTask,
    solverModel: params.solverModel,
  });
  const yEval = await evaluateMetaTasksOnFork(ctx, {
    ...shared,
    budgetPool: params.budgetPool,
    helperDefinitions: params.helperDefinitions,
    name: `meta-yardstick:${params.candidate.id}`,
    prompt: params.candidate.prompt,
    roundsPerTask: 1,
    tasks: y.tasks,
  });
  const passRate = yEval.passed / Math.max(1, yEval.totalRuns);
  const ok = passRate >= y.minPassRate;
  return {
    bypassed: false,
    passRate,
    passed: ok,
    reason: ok ? "yardstick_passed" : "pruned_by_validated_yardstick",
  };
};

const evaluateMetaCandidate = async (
  ctx: MetaOptimizeHostContext,
  params: {
    readonly baselineCostUsd: number;
    readonly baselineHeldOutPassed: number;
    readonly baselineRoundHeldOut: readonly number[];
    readonly candidate: MetaOptimizeCandidate;
    readonly helperDefinitions: readonly unknown[];
    readonly request: MetaOptimizeRequest;
    readonly roundsPerTask: number;
  }
): Promise<{
  readonly failedTrain: readonly FailedTrainTrajectory[];
  readonly score: MetaOptimizeIterationScore;
}> => {
  const trainTotal = params.request.trainTasks.length * params.roundsPerTask;
  const heldOutTotal =
    params.request.heldOutTasks.length * params.roundsPerTask;
  if (
    params.request.validateHelpers !== false &&
    params.helperDefinitions.length > 0
  ) {
    const check = await validateCandidateHelpers(
      ctx.journal,
      params.helperDefinitions
    );
    if (!check.ok) {
      return {
        failedTrain: [],
        score: {
          candidateId: params.candidate.id,
          costUsd: 0,
          error: `Helper validation failed: ${check.errors.join("; ")}`,
          heldOutPassed: 0,
          heldOutTotal,
          prompt: params.candidate.prompt,
          rejectedRegression: true,
          rejectionReason: "static helper pre-validation failed",
          roundHeldOutPassed: [],
          trainPassed: 0,
          trainTotal,
        },
      };
    }
  }
  const shared = omitUndefined({
    maxStepsPerTask: params.request.maxStepsPerTask,
    solverModel: params.request.solverModel,
  });
  const costBefore = params.request.budgetPool.getSnapshot().usedCostUsd;
  if (params.request.yardstick !== undefined) {
    const yRes = await yardstickScreenMetaCandidate(ctx, {
      ...shared,
      budgetPool: params.request.budgetPool,
      candidate: params.candidate,
      helperDefinitions: params.helperDefinitions,
      yardstick: params.request.yardstick,
    });
    if (!yRes.passed) {
      const yCostAfter = params.request.budgetPool.getSnapshot().usedCostUsd;
      return {
        failedTrain: [],
        score: {
          candidateId: params.candidate.id,
          costUsd: Math.max(0, yCostAfter - costBefore),
          heldOutPassed: 0,
          heldOutTotal,
          prompt: params.candidate.prompt,
          rejectedRegression: true,
          rejectionReason: "pruned by validated per-category yardstick",
          roundHeldOutPassed: [],
          trainPassed: 0,
          trainTotal,
          yardstickPruned: true,
        },
      };
    }
  }
  try {
    const trainEval = await evaluateMetaTasksOnFork(ctx, {
      ...shared,
      budgetPool: params.request.budgetPool,
      helperDefinitions: params.helperDefinitions,
      name: `meta-cand-train:${params.candidate.id}`,
      prompt: params.candidate.prompt,
      roundsPerTask: params.roundsPerTask,
      tasks: params.request.trainTasks,
    });
    const heldOutEval = await evaluateMetaTasksOnFork(ctx, {
      ...shared,
      budgetPool: params.request.budgetPool,
      helperDefinitions: params.helperDefinitions,
      name: `meta-cand-heldout:${params.candidate.id}`,
      prompt: params.candidate.prompt,
      roundsPerTask: params.roundsPerTask,
      tasks: params.request.heldOutTasks,
    });
    const costAfter = params.request.budgetPool.getSnapshot().usedCostUsd;
    const candidateCostUsd = Math.max(0, costAfter - costBefore);
    const rejectionReason = checkMetaRejectionReason({
      baselineCostUsd: params.baselineCostUsd,
      baselineHeldOutPassed: params.baselineHeldOutPassed,
      baselineRoundHeldOut: params.baselineRoundHeldOut,
      candidateCostUsd,
      heldOutPassed: heldOutEval.passed,
      heldOutTotal,
      ...(params.request.maxCostRatio === undefined
        ? {}
        : { maxCostRatio: params.request.maxCostRatio }),
      ...(params.request.minHeldOutPassRate === undefined
        ? {}
        : { minHeldOutPassRate: params.request.minHeldOutPassRate }),
      requireNonRegressionPerSeed:
        params.request.requireNonRegressionPerSeed === true,
      roundHeldOut: heldOutEval.roundPassed,
    });
    return {
      failedTrain: trainEval.failed,
      score: {
        candidateId: params.candidate.id,
        costUsd: candidateCostUsd,
        heldOutPassed: heldOutEval.passed,
        heldOutTotal,
        prompt: params.candidate.prompt,
        rejectedRegression: rejectionReason !== undefined,
        ...(rejectionReason === undefined ? {} : { rejectionReason }),
        roundHeldOutPassed: heldOutEval.roundPassed,
        trainPassed: trainEval.passed,
        trainTotal,
      },
    };
  } catch (err) {
    if (isFatalHarnessError(err)) {
      throw err;
    }
    return {
      failedTrain: [],
      score: {
        candidateId: params.candidate.id,
        error: err instanceof Error ? err.message : String(err),
        heldOutPassed: 0,
        heldOutTotal,
        prompt: params.candidate.prompt,
        rejectedRegression: true,
        trainPassed: 0,
        trainTotal,
      },
    };
  }
};

const promoteMetaWinner = async (
  ctx: MetaOptimizeHostContext,
  params: {
    readonly baselineHeldOutPassed: number;
    readonly bestHelpers: readonly unknown[];
    readonly bestPrompt: string;
    readonly costUsd: number;
    readonly winningHeldOutPassed: number;
    readonly winningId: string;
  }
): Promise<{
  readonly promoted: boolean;
  readonly promotionError?: string;
}> => {
  const promoBranch = await Effect.runPromise(
    ctx.journal.fork(`meta-promote:${params.winningId}`)
  );
  const nextEpoch = readLatestSystemPromptEpoch(promoBranch.journal) + 1;
  await Effect.runPromise(
    promoBranch.journal.commit([
      "fact",
      ["system_prompt", nextEpoch, quoteData(params.bestPrompt)],
    ])
  );
  for (const defForm of params.bestHelpers) {
    await Effect.runPromise(
      promoBranch.journal.commit(parseJsonIfString(defForm))
    );
  }
  const runId = `meta-run:${nextEpoch}:${params.winningId}`;
  await Effect.runPromise(
    promoBranch.journal.commit([
      "fact",
      [
        "meta_optimization_run",
        quoteData(runId),
        quoteData(params.winningId),
        params.baselineHeldOutPassed,
        params.winningHeldOutPassed,
        params.costUsd,
      ],
    ])
  );
  return ctx.tryPromoteWinner(promoBranch);
};

const isBetterMetaScore = (
  score: MetaOptimizeIterationScore,
  bestHeldOut: number,
  bestTrain: number
): boolean =>
  !score.rejectedRegression &&
  (score.heldOutPassed > bestHeldOut ||
    (score.heldOutPassed === bestHeldOut && score.trainPassed > bestTrain));

const nextMetaCandidate = (
  ctx: MetaOptimizeHostContext,
  params: {
    readonly bestPrompt: string;
    readonly failedTrainTrajectories: readonly FailedTrainTrajectory[];
    readonly iteration: number;
    readonly request: MetaOptimizeRequest;
  }
): Promise<MetaOptimizeCandidate | null> | MetaOptimizeCandidate | null => {
  if (params.request.proposeCandidate !== undefined) {
    return params.request.proposeCandidate({
      bestPrompt: params.bestPrompt,
      failedTrainTrajectories: params.failedTrainTrajectories,
      iteration: params.iteration,
    });
  }
  if (params.request.metaModel !== undefined) {
    return proposeViaMetaModel(ctx, {
      bestPrompt: params.bestPrompt,
      budgetPool: params.request.budgetPool,
      failedTrainTrajectories: params.failedTrainTrajectories,
      iteration: params.iteration,
      metaModel: params.request.metaModel,
    });
  }
  return null;
};

/** Runs BudgetPool-capped multi-round self-improvement over candidate prompts and statically pre-validated persisted Lion helpers on CoW forks with held-out, per-seed, and cost-ratio regression rejection. */
export const runMetaOptimize = async (
  ctx: MetaOptimizeHostContext,
  request: MetaOptimizeRequest
): Promise<MetaOptimizeResult> => {
  if (request.budgetPool === undefined) {
    throw new Error("metaOptimize requires an explicit BudgetPool.");
  }
  request.budgetPool.checkBeforeCall({ pricingKnown: ctx.pricingKnown });
  const seedPrompt = readSeedSystemPrompt(ctx, request.seedPrompt);
  const seedHelpers = request.seedHelperDefinitions ?? [];
  const roundsPerTask = Math.max(1, Math.floor(request.roundsPerTask ?? 1));
  const sharedEval = omitUndefined({
    maxStepsPerTask: request.maxStepsPerTask,
    solverModel: request.solverModel,
  });
  const baseCostBefore = request.budgetPool.getSnapshot().usedCostUsd;
  const baselineTrain = await evaluateMetaTasksOnFork(ctx, {
    ...sharedEval,
    budgetPool: request.budgetPool,
    helperDefinitions: seedHelpers,
    name: "meta-baseline-train",
    prompt: seedPrompt,
    roundsPerTask,
    tasks: request.trainTasks,
  });
  const baselineHeldOut = await evaluateMetaTasksOnFork(ctx, {
    ...sharedEval,
    budgetPool: request.budgetPool,
    helperDefinitions: seedHelpers,
    name: "meta-baseline-heldout",
    prompt: seedPrompt,
    roundsPerTask,
    tasks: request.heldOutTasks,
  });
  const baseCostAfter = request.budgetPool.getSnapshot().usedCostUsd;
  const baselineCostUsd = Math.max(0, baseCostAfter - baseCostBefore);
  let bestPrompt = seedPrompt;
  let bestHelpers = seedHelpers as readonly unknown[];
  let bestHeldOutPassed = baselineHeldOut.passed;
  let bestTrainPassed = baselineTrain.passed;
  let winningId = null as string | null;
  let currentFailed = baselineTrain.failed;
  const iterations = [] as MetaOptimizeIterationScore[];
  const maxIterations = Math.max(1, Math.floor(request.maxIterations ?? 3));
  for (let iter = 1; iter < maxIterations + 1; iter += 1) {
    const candidate = await nextMetaCandidate(ctx, {
      bestPrompt,
      failedTrainTrajectories: currentFailed,
      iteration: iter,
      request,
    });
    if (candidate === null) {
      break;
    }
    const candidateHelpers = candidate.helperDefinitions ?? bestHelpers;
    const evaluated = await evaluateMetaCandidate(ctx, {
      baselineCostUsd,
      baselineHeldOutPassed: baselineHeldOut.passed,
      baselineRoundHeldOut: baselineHeldOut.roundPassed,
      candidate,
      helperDefinitions: candidateHelpers,
      request,
      roundsPerTask,
    });
    iterations.push(evaluated.score);
    if (
      isBetterMetaScore(evaluated.score, bestHeldOutPassed, bestTrainPassed)
    ) {
      bestHeldOutPassed = evaluated.score.heldOutPassed;
      bestTrainPassed = evaluated.score.trainPassed;
      bestPrompt = candidate.prompt;
      bestHelpers = candidateHelpers;
      winningId = candidate.id;
      currentFailed = evaluated.failedTrain;
    }
  }
  const finalSnapshot = request.budgetPool.getSnapshot();
  const promo =
    request.promote === true && winningId !== null
      ? await promoteMetaWinner(ctx, {
          baselineHeldOutPassed: baselineHeldOut.passed,
          bestHelpers,
          bestPrompt,
          costUsd: finalSnapshot.usedCostUsd,
          winningHeldOutPassed: bestHeldOutPassed,
          winningId,
        })
      : ({ promoted: false } as {
          readonly promoted: boolean;
          readonly promotionError?: string;
        });
  return {
    ...omitUndefined({ promotionError: promo.promotionError }),
    baselineHeldOutPassed: baselineHeldOut.passed,
    baselineTrainPassed: baselineTrain.passed,
    budgetSnapshot: finalSnapshot,
    iterations,
    promoted: promo.promoted,
    revision: ctx.journal.revision,
    winningHelperDefinitions: bestHelpers,
    winningId,
    winningPrompt: bestPrompt,
  };
};
