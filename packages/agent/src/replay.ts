/**
 * Prefix-resumable SHA-256 drift-checking ModelAdapter replay and recording for @lionlang/agent.
 */

import { createHash } from "node:crypto";
import { steers } from "@lionlang/core/errors/evaluation";
import type { JournaledDatabase } from "@lionlang/core/logic/journal";
import { Effect } from "effect";
import type { AtifTrajectoryExport } from "./governance.ts";
import type {
  AgentModelRequest,
  AgentModelResponse,
  AgentToolCall,
  ModelAdapter,
} from "./runtime.ts";

export interface RecordedModelTurn {
  readonly requestHash: string;
  readonly response: AgentModelResponse;
  readonly step: number;
}

export interface RecordingModelAdapter extends ModelAdapter {
  readonly getRecordedSummaries: () => readonly string[];
  readonly getRecordedTurns: () => readonly RecordedModelTurn[];
}

export interface ReplayModelAdapterOptions {
  readonly liveFallback?: ModelAdapter;
  readonly onDrift?: "error" | "switch-to-live";
  readonly recordedSummaries?: readonly string[];
  readonly stopAtStep?: number;
  readonly strictHashes?: boolean;
  readonly turns: readonly RecordedModelTurn[];
}

export interface ReplayModelAdapter extends ModelAdapter {
  readonly getStats: () => {
    readonly driftedAtStep: number | null;
    readonly liveSteps: number;
    readonly replayedSteps: number;
  };
}

export interface AtifTrajectoryDiff {
  readonly baselineSteps: number;
  readonly cachedTokensDelta: number;
  readonly candidateSteps: number;
  readonly completionTokensDelta: number;
  readonly firstDivergenceStep: number | null;
  readonly identical: boolean;
  readonly promptTokensDelta: number;
  readonly sharedPrefixLength: number;
  readonly toolCallCountDelta: number;
}

interface ActDoneRow {
  readonly id: string;
  readonly result: unknown;
}

/** Raised when a replay prefix diverges from the recorded SHA-256 request fingerprint. Marked uncatchable via steers. */
export class ReplayDriftError extends Error {
  readonly actualHash: string;

  readonly expectedHash: string;

  readonly step: number;

  constructor(params: {
    readonly actualHash: string;
    readonly expectedHash: string;
    readonly step: number;
  }) {
    super(
      `Replay drift detected at step ${params.step}: expected hash ${params.expectedHash.slice(0, 12)}, got ${params.actualHash.slice(0, 12)}.`
    );
    this.name = "ReplayDriftError";
    this.step = params.step;
    this.expectedHash = params.expectedHash;
    this.actualHash = params.actualHash;
    steers(this);
  }
}

const canonicalReplayJson = (value: unknown): string => {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${(value.map(canonicalReplayJson)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(
    (a: [string, unknown], b: [string, unknown]) => a[0].localeCompare(b[0])
  );
  return `{${(entries.map((entry: [string, unknown]) => `${JSON.stringify(entry[0])}:${canonicalReplayJson(entry[1])}`)).join(",")}}`;
};

/** Computes a deterministic SHA-256 fingerprint over semantic prompt inputs of an AgentModelRequest. */
export const computeRequestFingerprint = (
  request: AgentModelRequest
): string => {
  const payload = {
    compactionSummary: request.compactionSummary ?? null,
    decisions: request.decisions,
    messages: request.messages.map((m) => ({
      content: m.content,
      role: m.role,
      seq: m.seq,
      toolCallId: m.toolCallId ?? null,
      toolCalls: m.toolCalls ?? null,
      toolName: m.toolName ?? null,
    })),
    notes: request.notes,
    turnSeq: request.turnSeq,
  };
  return createHash("sha256")
    .update(canonicalReplayJson(payload))
    .digest("hex");
};

/** Wraps a ModelAdapter to record every LLM response alongside its canonical SHA-256 request fingerprint. */
export const createRecordingModelAdapter = (
  inner: ModelAdapter
): RecordingModelAdapter => {
  const turns = [] as RecordedModelTurn[];
  const summaries = [] as string[];
  return {
    generate: (request) =>
      Effect.map(inner.generate(request), (response) => {
        turns.push({
          requestHash: computeRequestFingerprint(request),
          response,
          step: turns.length,
        });
        return response;
      }),
    getRecordedSummaries: () => [...summaries],
    getRecordedTurns: () => [...turns],
    summarize: (messages) =>
      Effect.map(inner.summarize(messages), (summary) => {
        summaries.push(summary);
        return summary;
      }),
  };
};

/** Prefix-resumable ModelAdapter replaying recorded responses while SHA-256 request hashes match before handing off to liveFallback. */
export const createReplayModelAdapter = (
  options: ReplayModelAdapterOptions
): ReplayModelAdapter => {
  const onDrift = options.onDrift ?? "error";
  const stopAtStep =
    options.stopAtStep === undefined
      ? options.turns.length
      : Math.max(
          0,
          Math.min(options.turns.length, Math.floor(options.stopAtStep))
        );
  let step = 0;
  let summaryStep = 0;
  let switchedToLive = false;
  let replayedSteps = 0;
  let liveSteps = 0;
  let driftedAtStep = null as number | null;
  const delegateLive = (request: AgentModelRequest) => {
    if (options.liveFallback === undefined) {
      return Effect.fail(
        new Error(
          `Replay prefix ended at step ${step} and no liveFallback ModelAdapter was configured.`
        )
      );
    }
    liveSteps += 1;
    step += 1;
    return options.liveFallback.generate(request);
  };
  return {
    generate: (request) =>
      Effect.suspend(() => {
        if (switchedToLive || step >= stopAtStep) {
          switchedToLive = true;
          return delegateLive(request);
        }
        const recorded = options.turns[step];
        if (recorded === undefined) {
          switchedToLive = true;
          return delegateLive(request);
        }
        const actualHash = computeRequestFingerprint(request);
        if (
          (options.strictHashes === true || recorded.requestHash !== "*") &&
          actualHash !== recorded.requestHash
        ) {
          driftedAtStep = step;
          if (onDrift === "switch-to-live") {
            switchedToLive = true;
            return delegateLive(request);
          }
          return Effect.fail(
            new ReplayDriftError({
              actualHash,
              expectedHash: recorded.requestHash,
              step,
            })
          );
        }
        replayedSteps += 1;
        step += 1;
        return Effect.succeed(recorded.response);
      }),
    getStats: () => ({ driftedAtStep, liveSteps, replayedSteps }),
    summarize: (messages) =>
      Effect.suspend(() => {
        const saved =
          options.recordedSummaries === undefined
            ? undefined
            : options.recordedSummaries[summaryStep];
        if (!switchedToLive && saved !== undefined) {
          summaryStep += 1;
          return Effect.succeed(saved);
        }
        if (options.liveFallback !== undefined) {
          return options.liveFallback.summarize(messages);
        }
        return Effect.succeed(`Replayed summary of ${messages.length} turns.`);
      }),
  };
};

const parseInferActOrder = (actId: string): number => {
  const raw = actId.slice(6);
  const n = Number(raw);
  return Number.isFinite(n) ? n : 0;
};

/** Extracts replayable RecordedModelTurn[] directly from durable infer act_done rows in a JournaledDatabase. */
export const extractRecordedTurnsFromJournal = (
  journal: JournaledDatabase
): readonly RecordedModelTurn[] => {
  const rows = Effect.runSync(
    journal.read(["query", ["act_done", "?id", "?result"]])
  ) as readonly ActDoneRow[];
  const inferRows = rows
    .filter((r: ActDoneRow) => r.id.startsWith("infer:"))
    .sort((a: ActDoneRow, b: ActDoneRow) => {
      const diff = parseInferActOrder(a.id) - parseInferActOrder(b.id);
      return diff === 0 ? a.id.localeCompare(b.id) : diff;
    });
  const turns = [] as RecordedModelTurn[];
  for (const row of inferRows) {
    if (row.result !== null && typeof row.result === "object") {
      turns.push({
        requestHash: "*",
        response: row.result as AgentModelResponse,
        step: turns.length,
      });
    }
  }
  return turns;
};

/** Converts assistant turns in an ATIF-v1.6 trajectory export into replayable RecordedModelTurn[] for createReplayModelAdapter. */
export const atifToRecordedTurns = (
  atif: AtifTrajectoryExport
): readonly RecordedModelTurn[] => {
  const turns = [] as RecordedModelTurn[];
  for (const s of atif.steps) {
    if (s.role === "assistant") {
      const toolCalls =
        s.toolCalls !== undefined && s.toolCalls.length > 0
          ? s.toolCalls.map(
              (tc) =>
                ({ args: tc.args, id: tc.id, tool: tc.tool }) as AgentToolCall
            )
          : undefined;
      const response = {
        ...(s.content.length > 0 ? { text: s.content } : {}),
        ...(toolCalls === undefined ? {} : { toolCalls }),
      } as AgentModelResponse;
      turns.push({ requestHash: "*", response, step: turns.length });
    }
  }
  return turns;
};

const countAtifToolCalls = (atif: AtifTrajectoryExport): number => {
  let count = 0;
  for (const s of atif.steps) {
    if (s.toolCalls !== undefined) {
      count += s.toolCalls.length;
    }
  }
  return count;
};

const sumAtifUsage = (
  atif: AtifTrajectoryExport
): {
  readonly cached: number;
  readonly completion: number;
  readonly prompt: number;
} => {
  let prompt = 0;
  let cached = 0;
  let completion = 0;
  for (const u of atif.usage) {
    prompt += u.promptTokens;
    cached += u.cachedTokens;
    completion += u.completionTokens;
  }
  return { cached, completion, prompt };
};

/** Diffs two ATIF-v1.6 trajectories to locate first divergence step, shared prefix length, and token/tool deltas. */
export const diffAtifTrajectories = (
  baseline: AtifTrajectoryExport,
  candidate: AtifTrajectoryExport
): AtifTrajectoryDiff => {
  const bSteps = baseline.steps;
  const cSteps = candidate.steps;
  const minLen = Math.min(bSteps.length, cSteps.length);
  let firstDivergence = null as number | null;
  let sharedPrefix = 0;
  for (let i = 0; i < minLen; i += 1) {
    const bs = bSteps[i];
    const cs = cSteps[i];
    const sameStep =
      bs !== undefined &&
      cs !== undefined &&
      bs.role === cs.role &&
      bs.content === cs.content &&
      canonicalReplayJson(bs.toolCalls ?? null) ===
        canonicalReplayJson(cs.toolCalls ?? null);
    if (sameStep) {
      sharedPrefix += 1;
    } else {
      firstDivergence = i;
      break;
    }
  }
  if (firstDivergence === null && bSteps.length !== cSteps.length) {
    firstDivergence = minLen;
  }
  const bUsage = sumAtifUsage(baseline);
  const cUsage = sumAtifUsage(candidate);
  return {
    baselineSteps: bSteps.length,
    cachedTokensDelta: cUsage.cached - bUsage.cached,
    candidateSteps: cSteps.length,
    completionTokensDelta: cUsage.completion - bUsage.completion,
    firstDivergenceStep: firstDivergence,
    identical: firstDivergence === null,
    promptTokensDelta: cUsage.prompt - bUsage.prompt,
    sharedPrefixLength: sharedPrefix,
    toolCallCountDelta:
      countAtifToolCalls(candidate) - countAtifToolCalls(baseline),
  };
};
