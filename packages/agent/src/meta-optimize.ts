// Generated from specs/agent/meta-optimize.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Subagent trajectory capture, tool argument parsing, and BudgetPool/held-out regression-gated metaOptimize orchestrator for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { Branch, JournaledDatabase } from "@lionlang/core/logic/journal";
import { quoteData } from "@lionlang/core/logic/reconcile";
import { Effect } from "effect";
import { DEFAULT_REIFIED_SYSTEM_PROMPT, omitUndefined, parseJsonIfString, type StoredToolResultRow, tryParseJsonValue } from "./context-helpers.ts";
import { type BudgetPool, isFatalHarnessError, renderStructuredInput } from "./governance.ts";
import type { AgentContextMessage, AgentHost, MetaOptimizeCandidate, MetaOptimizeIterationScore, MetaOptimizeRequest, MetaOptimizeResult, MetaOptimizeTask, ModelAdapter, SubagentForkOptions, SubagentInvokeRequest, SubagentInvokeResult, SubagentTrajectorySlice } from "./runtime.ts";

export interface MetaOptimizeHostContext {
  readonly depth: number;
  readonly forkSubagent: (nameOrOptions?: string | SubagentForkOptions) => Promise<{ readonly branch: Branch; readonly host: AgentHost }>;
  readonly journal: JournaledDatabase;
  readonly maxDepth: number;
  readonly pricingKnown: boolean;
  readonly systemPrompt?: string;
  readonly tryPromoteWinner: (branch: Branch | undefined) => Promise<{ readonly promoted: boolean; readonly promotionError?: string }>;
}

interface FailedTrainTrajectory {
  readonly answer: string;
  readonly feedback?: string;
  readonly taskId: string;
  readonly trajectory?: SubagentTrajectorySlice;
}

export const readLatestSystemPromptEpoch = (db: JournaledDatabase): number => {
  const rows = Effect.runSync(db.read(["query", ["system_prompt", "?epoch", "?_content"], { "limit": 1, "order": "-epoch" }])) as readonly { readonly epoch?: number }[];
  return rows[0]?.epoch ?? -1;
};

/** Captures the child subagent's lossless message and tool_result trajectory slice after afterSeq. */
export const captureChildTrajectory = (childJournal: JournaledDatabase, afterSeq: number = 0): SubagentTrajectorySlice => {
  const messages = Effect.runSync(childJournal.read(["query", ["and", ["message", "?seq", "?role", "?content", "?tokens"], ["number/greaterThan", "?seq", afterSeq]], { "order": "seq" }])) as readonly AgentContextMessage[];
  const toolRows = Effect.runSync(childJournal.read(["query", ["and", ["tool_result", "?call_id", "?seq", "?tool", "?status", "?content"], ["number/greaterThan", "?seq", afterSeq]], { "order": "seq" }])) as readonly StoredToolResultRow[];
  return { messages, "toolResults": toolRows.map(((r) => ({ "callId": r.call_id, "content": r.content, "seq": r.seq, "status": r.status, "tool": r.tool }))) };
};

const parseOptionalJsonArg = (raw: unknown): unknown =>
  ((typeof raw) === "string") && ((raw.trim()).length > 0) ? (JSON.parse(raw) as unknown) : undefined;

/** Parses strict-mode JSON tool arguments for subagent-invoke into a typed SubagentInvokeRequest. */
export const parseSubagentInvokeArgs = (args: Readonly<Record<string, unknown>>): SubagentInvokeRequest => {
  const task = (String((args.task ?? ""))).trim();
  if (task.length === 0) {
    throw new Error("subagent-invoke requires a non-empty task.");
  }
  const maxSteps = ((typeof args.maxSteps) === "number") && Number.isFinite(args.maxSteps) ? Math.max(1, Math.min(32, Math.floor(args.maxSteps))) : undefined;
  const instructions = ((typeof args.instructions) === "string") && (args.instructions.length > 0) ? args.instructions : undefined;
  return { ...(omitUndefined({ "helperDefinitions": (parseOptionalJsonArg(args.helperDefinitionsJson) as readonly unknown[] | undefined), "inputs": (parseOptionalJsonArg(args.inputsJson) as Readonly<Record<string, unknown>> | undefined), instructions, maxSteps, "returnSchema": parseOptionalJsonArg(args.returnSchemaJson) })), "includeTrajectory": args.includeTrajectory === true, task };
};

const readSeedSystemPrompt = (ctx: MetaOptimizeHostContext, explicit: string | undefined): string => {
  if (explicit !== undefined) {
    return explicit;
  }
  const latestPrompts = Effect.runSync(ctx.journal.read(["query", ["system_prompt", "?epoch", "?content"], { "limit": 1, "order": "-epoch" }])) as readonly { readonly content?: string }[];
  return (latestPrompts[0]?.content ?? ctx.systemPrompt) ?? DEFAULT_REIFIED_SYSTEM_PROMPT;
};

const evaluateMetaTasksOnFork = async (ctx: MetaOptimizeHostContext, params: { readonly budgetPool: BudgetPool; readonly helperDefinitions: readonly unknown[]; readonly maxStepsPerTask?: number; readonly name: string; readonly prompt: string; readonly solverModel?: ModelAdapter; readonly tasks: readonly MetaOptimizeTask[] }): Promise<{ readonly failed: readonly FailedTrainTrajectory[]; readonly passed: number }> => {
  const failed = [] as FailedTrainTrajectory[];
  let passed = 0;
  for (const task of params.tasks) {
    const forked = await ctx.forkSubagent({ "budgetPool": params.budgetPool, "maxDepth": Math.max(ctx.maxDepth, (ctx.depth + 3)), ...(params.solverModel !== undefined ? { "model": params.solverModel } : {}), "name": `${params.name}:${task.id}`, "scopedDefinitions": params.helperDefinitions, "systemPrompt": params.prompt });
    const evalHost = forked.host;
    const promptText = task.inputs === undefined ? task.task : `${task.task}\n\n<structured_inputs>\n${renderStructuredInput(task.inputs, {  })}\n</structured_inputs>`;
    const turn = await evalHost.submitUserMessage(promptText, omitUndefined({ "maxSteps": params.maxStepsPerTask }));
    const answer = (turn.assistantMessages.at(-1))?.content ?? "";
    const trajectory = captureChildTrajectory(evalHost.journal, 0);
    const subResult = { answer, "depth": (ctx.depth + 1), "ok": true, "parsed": tryParseJsonValue(answer), "runId": `${params.name}:${task.id}`, "status": turn.status, trajectory, "usage": evalHost.getUsageSummary() };
    const grade = task.evaluate(subResult);
    if (grade.passed) {
      passed += 1;
    } else {
      (failed).push({ answer, ...(grade.feedback !== undefined ? { "feedback": grade.feedback } : {}), "taskId": task.id, trajectory });
    }
  }
  return { failed, passed };
};

const proposeViaMetaModel = async (ctx: MetaOptimizeHostContext, params: { readonly bestPrompt: string; readonly budgetPool: BudgetPool; readonly failedTrainTrajectories: readonly FailedTrainTrajectory[]; readonly iteration: number; readonly metaModel: ModelAdapter }): Promise<MetaOptimizeCandidate | null> => {
  const forked = await ctx.forkSubagent({ "budgetPool": params.budgetPool, "maxDepth": Math.max(ctx.maxDepth, (ctx.depth + 3)), "model": params.metaModel, "name": `meta-opt:${params.iteration}`, "returnSchema": ["schema/open", { "id": "value/string?", "prompt": "value/string?" }] });
  const metaPrompt = ([`Optimization iteration ${params.iteration}.`, `Current solver prompt:\n${params.bestPrompt}`, `Failed training trajectories:\n${renderStructuredInput(params.failedTrainTrajectories, { "maxChars": 4000 })}`, "Return JSON: {\"id\": \"<candidate-id>\", \"prompt\": \"<updated-prompt>\", \"helperDefinitions\": [...optional Lion define forms...]}"]).join("\n\n");
  const turn = await forked.host.submitUserMessage(metaPrompt, { "maxSteps": 6 });
  const raw = (turn.assistantMessages.at(-1))?.content ?? "";
  const parsed = tryParseJsonValue(raw) as Partial<MetaOptimizeCandidate>;
  if (((typeof parsed?.prompt) !== "string") || ((parsed.prompt.trim()).length === 0)) {
    return null;
  }
  return { ...(Array.isArray(parsed.helperDefinitions) ? { "helperDefinitions": parsed.helperDefinitions } : {}), "id": ((typeof parsed.id) === "string") && (parsed.id.length > 0) ? parsed.id : `iter-${params.iteration}`, "prompt": parsed.prompt };
};

const evaluateMetaCandidate = async (ctx: MetaOptimizeHostContext, params: { readonly baselineHeldOutPassed: number; readonly candidate: MetaOptimizeCandidate; readonly helperDefinitions: readonly unknown[]; readonly request: MetaOptimizeRequest }): Promise<{ readonly failedTrain: readonly FailedTrainTrajectory[]; readonly score: MetaOptimizeIterationScore }> => {
  const shared = omitUndefined({ "maxStepsPerTask": params.request.maxStepsPerTask, "solverModel": params.request.solverModel });
  try {
    {
      const trainEval = await evaluateMetaTasksOnFork(ctx, { ...(shared), "budgetPool": params.request.budgetPool, "helperDefinitions": params.helperDefinitions, "name": `meta-cand-train:${params.candidate.id}`, "prompt": params.candidate.prompt, "tasks": params.request.trainTasks });
      const heldOutEval = await evaluateMetaTasksOnFork(ctx, { ...(shared), "budgetPool": params.request.budgetPool, "helperDefinitions": params.helperDefinitions, "name": `meta-cand-heldout:${params.candidate.id}`, "prompt": params.candidate.prompt, "tasks": params.request.heldOutTasks });
      return { "failedTrain": trainEval.failed, "score": { "candidateId": params.candidate.id, "heldOutPassed": heldOutEval.passed, "heldOutTotal": params.request.heldOutTasks.length, "prompt": params.candidate.prompt, "rejectedRegression": (heldOutEval.passed < params.baselineHeldOutPassed), "trainPassed": trainEval.passed, "trainTotal": params.request.trainTasks.length } };
    }
  } catch (err) {
    {
      if (isFatalHarnessError(err)) {
        throw err;
      }
      return { "failedTrain": [], "score": { "candidateId": params.candidate.id, "error": (err instanceof Error ? err.message : String(err)), "heldOutPassed": 0, "heldOutTotal": params.request.heldOutTasks.length, "prompt": params.candidate.prompt, "rejectedRegression": true, "trainPassed": 0, "trainTotal": params.request.trainTasks.length } };
    }
  }
};

const promoteMetaWinner = async (ctx: MetaOptimizeHostContext, params: { readonly bestHelpers: readonly unknown[]; readonly bestPrompt: string; readonly winningId: string }): Promise<{ readonly promoted: boolean; readonly promotionError?: string }> => {
  const promoBranch = await Effect.runPromise(ctx.journal.fork(`meta-promote:${params.winningId}`));
  const nextEpoch = readLatestSystemPromptEpoch(promoBranch.journal) + 1;
  await Effect.runPromise(promoBranch.journal.commit(["fact", ["system_prompt", nextEpoch, quoteData(params.bestPrompt)]]));
  for (const defForm of params.bestHelpers) {
    await Effect.runPromise(promoBranch.journal.commit(parseJsonIfString(defForm)));
  }
  return ctx.tryPromoteWinner(promoBranch);
};

const isBetterMetaScore = (score: MetaOptimizeIterationScore, bestHeldOut: number, bestTrain: number): boolean =>
  !(score.rejectedRegression) && ((score.heldOutPassed > bestHeldOut) || ((score.heldOutPassed === bestHeldOut) && (score.trainPassed > bestTrain)));

const nextMetaCandidate = (ctx: MetaOptimizeHostContext, params: { readonly bestPrompt: string; readonly failedTrainTrajectories: readonly FailedTrainTrajectory[]; readonly iteration: number; readonly request: MetaOptimizeRequest }): Promise<MetaOptimizeCandidate | null> | MetaOptimizeCandidate | null => {
  if (params.request.proposeCandidate !== undefined) {
    return params.request.proposeCandidate({ "bestPrompt": params.bestPrompt, "failedTrainTrajectories": params.failedTrainTrajectories, "iteration": params.iteration });
  }
  if (params.request.metaModel !== undefined) {
    return proposeViaMetaModel(ctx, { "bestPrompt": params.bestPrompt, "budgetPool": params.request.budgetPool, "failedTrainTrajectories": params.failedTrainTrajectories, "iteration": params.iteration, "metaModel": params.request.metaModel });
  }
  return null;
};

/** Runs BudgetPool-capped in-loop self-improvement over candidate prompts and persisted Lion helpers on CoW forks with strict held-out regression rejection. */
export const runMetaOptimize = async (ctx: MetaOptimizeHostContext, request: MetaOptimizeRequest): Promise<MetaOptimizeResult> => {
  if (request.budgetPool === undefined) {
    throw new Error("metaOptimize requires an explicit BudgetPool.");
  }
  request.budgetPool.checkBeforeCall({ "pricingKnown": ctx.pricingKnown });
  const seedPrompt = readSeedSystemPrompt(ctx, request.seedPrompt);
  const seedHelpers = request.seedHelperDefinitions ?? [];
  const sharedEval = omitUndefined({ "maxStepsPerTask": request.maxStepsPerTask, "solverModel": request.solverModel });
  const baselineTrain = await evaluateMetaTasksOnFork(ctx, { ...(sharedEval), "budgetPool": request.budgetPool, "helperDefinitions": seedHelpers, "name": "meta-baseline-train", "prompt": seedPrompt, "tasks": request.trainTasks });
  const baselineHeldOut = await evaluateMetaTasksOnFork(ctx, { ...(sharedEval), "budgetPool": request.budgetPool, "helperDefinitions": seedHelpers, "name": "meta-baseline-heldout", "prompt": seedPrompt, "tasks": request.heldOutTasks });
  let bestPrompt = seedPrompt;
  let bestHelpers = seedHelpers as readonly unknown[];
  let bestHeldOutPassed = baselineHeldOut.passed;
  let bestTrainPassed = baselineTrain.passed;
  let winningId = null as string | null;
  let currentFailed = baselineTrain.failed;
  const iterations = [] as MetaOptimizeIterationScore[];
  const maxIterations = Math.max(1, Math.floor((request.maxIterations ?? 3)));
  for (let iter = 1; iter < maxIterations + 1; iter += 1) {
    const candidate = await nextMetaCandidate(ctx, { bestPrompt, "failedTrainTrajectories": currentFailed, "iteration": iter, request });
    if (candidate === null) {
      break;
    }
    const candidateHelpers = candidate.helperDefinitions ?? bestHelpers;
    const evaluated = await evaluateMetaCandidate(ctx, { "baselineHeldOutPassed": baselineHeldOut.passed, candidate, "helperDefinitions": candidateHelpers, request });
    (iterations).push(evaluated.score);
    if (isBetterMetaScore(evaluated.score, bestHeldOutPassed, bestTrainPassed)) {
      {
        bestHeldOutPassed = evaluated.score.heldOutPassed;
        bestTrainPassed = evaluated.score.trainPassed;
        bestPrompt = candidate.prompt;
        bestHelpers = candidateHelpers;
        winningId = candidate.id;
        currentFailed = evaluated.failedTrain;
      }
    }
  }
  const promo = (request.promote === true) && (winningId !== null) ? (await promoteMetaWinner(ctx, { bestHelpers, bestPrompt, winningId })) : { "promoted": false };
  return { ...(omitUndefined({ "promotionError": promo.promotionError })), "baselineHeldOutPassed": baselineHeldOut.passed, "baselineTrainPassed": baselineTrain.passed, "budgetSnapshot": request.budgetPool.getSnapshot(), iterations, "promoted": promo.promoted, "revision": ctx.journal.revision, "winningHelperDefinitions": bestHelpers, winningId, "winningPrompt": bestPrompt };
};
