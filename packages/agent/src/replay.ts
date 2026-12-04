// Generated from specs/agent/replay.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Prefix-resumable SHA-256 drift-checking ModelAdapter replay and recording for @lionlang/agent.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { createHash } from "node:crypto";
import { steers } from "@lionlang/core/errors/evaluation";
import { Effect } from "effect";
import type { AgentModelRequest, AgentModelResponse, ModelAdapter } from "./runtime.ts";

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
  readonly turns: readonly RecordedModelTurn[];
}

export interface ReplayModelAdapter extends ModelAdapter {
  readonly getStats: () => {
    readonly driftedAtStep: number | null;
    readonly liveSteps: number;
    readonly replayedSteps: number;
  };
}

/** Raised when a replay prefix diverges from the recorded SHA-256 request fingerprint. Marked uncatchable via steers. */
export class ReplayDriftError extends Error {
  readonly actualHash: string;

  readonly expectedHash: string;

  readonly step: number;

  constructor(params: { readonly actualHash: string; readonly expectedHash: string; readonly step: number }) {
    super(`Replay drift detected at step ${params.step}: expected hash ${params.expectedHash.slice(0, 12)}, got ${params.actualHash.slice(0, 12)}.`);
    this.name = "ReplayDriftError";
    this.step = params.step;
    this.expectedHash = params.expectedHash;
    this.actualHash = params.actualHash;
    steers(this);
  }
}

const canonicalReplayJson = (value: unknown): string => {
  if ((value === null) || ((typeof value) !== "object")) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${(value.map(canonicalReplayJson)).join(",")}]`;
  }
  const entries = (Object.entries((value as Record<string, unknown>))).sort(((a: [string, unknown], b: [string, unknown]) => a[0].localeCompare(b[0])));
  return `{${(entries.map(((entry: [string, unknown]) => `${JSON.stringify(entry[0])}:${canonicalReplayJson(entry[1])}`))).join(",")}}`;
};

/** Computes a deterministic SHA-256 fingerprint over semantic prompt inputs of an AgentModelRequest. */
export const computeRequestFingerprint = (request: AgentModelRequest): string => {
  const payload = { "compactionSummary": (request.compactionSummary ?? null), "decisions": request.decisions, "messages": request.messages.map(((m) => ({ "content": m.content, "role": m.role, "seq": m.seq, "toolCallId": (m.toolCallId ?? null), "toolCalls": (m.toolCalls ?? null), "toolName": (m.toolName ?? null) }))), "notes": request.notes, "turnSeq": request.turnSeq };
  return ((createHash("sha256")).update(canonicalReplayJson(payload))).digest("hex");
};

/** Wraps a ModelAdapter to record every LLM response alongside its canonical SHA-256 request fingerprint. */
export const createRecordingModelAdapter = (inner: ModelAdapter): RecordingModelAdapter => {
  const turns = [] as RecordedModelTurn[];
  const summaries = [] as string[];
  return { "generate": ((request) => Effect.map(inner.generate(request), ((response) => {
  (turns).push({ "requestHash": computeRequestFingerprint(request), response, "step": turns.length });
  return response;
}))), "getRecordedSummaries": (() => [...(summaries)]), "getRecordedTurns": (() => [...(turns)]), "summarize": ((messages) => Effect.map(inner.summarize(messages), ((summary) => {
  (summaries).push(summary);
  return summary;
}))) };
};

/** Prefix-resumable ModelAdapter replaying recorded responses while SHA-256 request hashes match before handing off to liveFallback. */
export const createReplayModelAdapter = (options: ReplayModelAdapterOptions): ReplayModelAdapter => {
  const onDrift = options.onDrift ?? "error";
  const stopAtStep = options.stopAtStep === undefined ? options.turns.length : Math.max(0, Math.min(options.turns.length, Math.floor(options.stopAtStep)));
  let step = 0;
  let summaryStep = 0;
  let switchedToLive = false;
  let replayedSteps = 0;
  let liveSteps = 0;
  let driftedAtStep = null as number | null;
  const delegateLive = (request: AgentModelRequest) => {
  if (options.liveFallback === undefined) {
    return Effect.fail(new Error(`Replay prefix ended at step ${step} and no liveFallback ModelAdapter was configured.`));
  }
  liveSteps += 1;
  step += 1;
  return options.liveFallback.generate(request);
};
  return { "generate": ((request) => Effect.suspend((() => {
  if (switchedToLive || (step >= stopAtStep)) {
    switchedToLive = true;
    return delegateLive(request);
  }
  const recorded = options.turns[step];
  if (recorded === undefined) {
    switchedToLive = true;
    return delegateLive(request);
  }
  const actualHash = computeRequestFingerprint(request);
  if (actualHash !== recorded.requestHash) {
    driftedAtStep = step;
    if (onDrift === "switch-to-live") {
      switchedToLive = true;
      return delegateLive(request);
    }
    return Effect.fail(new ReplayDriftError({ actualHash, "expectedHash": recorded.requestHash, step }));
  }
  replayedSteps += 1;
  step += 1;
  return Effect.succeed(recorded.response);
}))), "getStats": (() => ({ driftedAtStep, liveSteps, replayedSteps })), "summarize": ((messages) => Effect.suspend((() => {
  const saved = options.recordedSummaries === undefined ? undefined : options.recordedSummaries[summaryStep];
  if (!(switchedToLive) && (saved !== undefined)) {
    summaryStep += 1;
    return Effect.succeed(saved);
  }
  if (options.liveFallback !== undefined) {
    return options.liveFallback.summarize(messages);
  }
  return Effect.succeed(`Replayed summary of ${messages.length} turns.`);
}))) };
};
