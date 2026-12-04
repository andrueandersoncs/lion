/**
 * Deterministic zero-LLM `ModelAdapter` double for `@lionlang/agent` CI tests.
 *
 * Supports scripted tool calls, multi-turn steering replies, simulated hangs
 * or delayed responses, and transient rate-limit / usage-limit errors without
 * making any network or provider API calls.
 */
import { Effect } from "effect";
import type {
  AgentContextMessage,
  AgentModelRequest,
  AgentModelResponse,
  ModelAdapter,
} from "../runtime.ts";

export interface ScriptedModelStep {
  readonly delayMs?: number;
  readonly error?: Error | string;
  readonly matchSteer?: string;
  readonly response?:
    | AgentModelResponse
    | ((request: AgentModelRequest, turnIndex: number) => AgentModelResponse);
}

export interface FakeLlmDoubleOptions {
  readonly defaultReply?: (
    request: AgentModelRequest,
    turnIndex: number
  ) => AgentModelResponse;
  readonly steps?: readonly ScriptedModelStep[];
  readonly summarize?: (messages: readonly AgentContextMessage[]) => string;
  readonly transientFailureMessage?: string;
  readonly transientFailures?: number;
}

export interface FakeLlmDouble extends ModelAdapter {
  readonly callCount: () => number;
  readonly requests: readonly AgentModelRequest[];
  readonly reset: () => void;
}

const lastUserMessageOf = (request: AgentModelRequest): string => {
  for (let i = request.messages.length - 1; i >= 0; i -= 1) {
    const msg = request.messages[i];
    if (msg?.role === "user") {
      return msg.content;
    }
  }
  return "";
};

const runWithDelay = <A>(
  delayMs: number | undefined,
  produce: () => A
): Effect.Effect<A, Error> => {
  if (delayMs === undefined || delayMs <= 0) {
    return Effect.try({
      catch: (err) => (err instanceof Error ? err : new Error(String(err))),
      try: produce,
    });
  }
  return Effect.tryPromise({
    catch: (err) => (err instanceof Error ? err : new Error(String(err))),
    try: () =>
      new Promise<A>((resolve, reject) => {
        setTimeout(() => {
          try {
            resolve(produce());
          } catch (err) {
            reject(err);
          }
        }, delayMs);
      }),
  });
};

/**
 * Creates a deterministic, zero-network `ModelAdapter` double recording every
 * `AgentModelRequest` and replaying scripted tool calls, steering reactions,
 * delays, or transient rate-limit failures.
 */
export const createFakeLlmDouble = (
  options: FakeLlmDoubleOptions = {}
): FakeLlmDouble => {
  const requests: AgentModelRequest[] = [];
  const steps = options.steps ?? [];
  let stepCursor = 0;
  let remainingTransient = Math.max(0, options.transientFailures ?? 0);

  const consumedSteps = new Set<number>();

  const pickStep = (
    request: AgentModelRequest
  ): ScriptedModelStep | undefined => {
    const lastUser = lastUserMessageOf(request);
    for (let i = 0; i < steps.length; i += 1) {
      if (consumedSteps.has(i)) {
        continue;
      }
      const candidate = steps[i];
      if (
        candidate?.matchSteer !== undefined &&
        lastUser.includes(candidate.matchSteer)
      ) {
        consumedSteps.add(i);
        return candidate;
      }
    }
    while (stepCursor < steps.length) {
      const idx = stepCursor;
      stepCursor += 1;
      if (consumedSteps.has(idx)) {
        continue;
      }
      const candidate = steps[idx];
      if (candidate !== undefined && candidate.matchSteer === undefined) {
        consumedSteps.add(idx);
        return candidate;
      }
    }
    return undefined;
  };

  return {
    callCount: () => requests.length,
    generate: (request) => {
      const turnIndex = requests.length;
      requests.push(request);
      if (remainingTransient > 0) {
        remainingTransient -= 1;
        return Effect.fail(
          new Error(
            options.transientFailureMessage ??
              "429 rate limit exceeded (simulated transient pause)"
          )
        );
      }
      const step = pickStep(request);
      if (step?.error !== undefined) {
        const err =
          step.error instanceof Error ? step.error : new Error(step.error);
        return runWithDelay(step.delayMs, () => {
          throw err;
        });
      }
      return runWithDelay(step?.delayMs, () => {
        if (step?.response !== undefined) {
          return typeof step.response === "function"
            ? step.response(request, turnIndex)
            : step.response;
        }
        if (options.defaultReply !== undefined) {
          return options.defaultReply(request, turnIndex);
        }
        return {
          model: "fake-llm-double",
          text: `ack:${lastUserMessageOf(request)}`,
        };
      });
    },
    requests,
    reset: () => {
      requests.length = 0;
      stepCursor = 0;
      consumedSteps.clear();
      remainingTransient = Math.max(0, options.transientFailures ?? 0);
    },
    summarize: (messages) =>
      Effect.succeed(
        options.summarize === undefined
          ? `Fake summary (${messages.length} msgs)`
          : options.summarize(messages)
      ),
  };
};
