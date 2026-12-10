/**
 * Closed-loop runtime trace conformance projector and verifier pairing live runtime event traces with formal Lion state-machine specifications via proof/trace and zero-solver proof/valid? kernel verification.
 */

import { run } from "@lionlang/core/evaluation/evaluate";
import { LogicDatabase } from "@lionlang/core/logic/database";
import { stdlib } from "@lionlang/core/modules";
import { Effect } from "effect";

export interface RuntimeTraceEntry<S = unknown> {
  readonly action?: string;
  readonly state: S;
}

export interface TraceConformanceModel {
  readonly actionProperty?: unknown;
  readonly actions?: Readonly<Record<string, unknown>>;
  readonly init: unknown;
  readonly invariant?: unknown;
  readonly map?: unknown;
  readonly next?: unknown;
  readonly stuttering?: boolean;
}

export interface TraceConformanceReport {
  readonly certificateValid: boolean;
  readonly failedAt?: number;
  readonly matchedActions: readonly string[];
  readonly modelName: string;
  readonly proved: boolean;
  readonly reason?: string;
  readonly steps: number;
  readonly stutteringSteps: number;
  readonly valid: boolean;
}

interface RawTraceEvalOutcome {
  readonly certificateValid?: boolean;
  readonly result?: {
    readonly failedAt?: number;
    readonly matchedActions?: readonly string[];
    readonly proved?: boolean;
    readonly reason?: string;
    readonly steps?: number;
    readonly stutteringSteps?: number;
    readonly valid?: boolean;
  };
}

/** Projects an initial abstract state and an ordered sequence of live runtime events into a concrete proof/trace entry array. */
export const projectRuntimeTrace = <E, S>(
  initialState: S,
  events: readonly E[],
  stepProjector: (prevState: S, event: E, index: number) => RuntimeTraceEntry<S>
): readonly RuntimeTraceEntry<S>[] => {
  const entries = [{ state: initialState }] as RuntimeTraceEntry<S>[];
  let current = initialState;
  let index = 0;
  for (const event of events) {
    const entry = stepProjector(current, event, index);
    entries.push(entry);
    current = entry.state;
    index += 1;
  }
  return entries;
};

/** Builds a self-contained Lion program executing proof/trace over concrete runtime trace entries and certifying the emitted trace certificate via proof/valid?. */
export const buildTraceConformanceProgram = (
  model: TraceConformanceModel,
  trace: readonly RuntimeTraceEntry<unknown>[]
): readonly unknown[] => {
  const specObj = { init: model.init, trace: ["quote", trace] } as Record<
    string,
    unknown
  >;
  if (model.actions !== undefined) {
    specObj.actions = model.actions;
  }
  if (model.next !== undefined) {
    specObj.next = model.next;
  }
  if (model.invariant !== undefined) {
    specObj.invariant = model.invariant;
  }
  if (model.actionProperty !== undefined) {
    specObj.actionProperty = model.actionProperty;
  }
  if (model.map !== undefined) {
    specObj.map = model.map;
  }
  if (model.stuttering !== undefined) {
    specObj.stuttering = model.stuttering;
  }
  return [
    "begin",
    ["define", "res", ["proof/trace", specObj]],
    {
      certificateValid: [
        "cond",
        [
          ["=", ["object/get", "res", "proved"], true],
          ["proof/valid?", ["object/get", "res", "proof"]],
        ],
        ["else", false],
      ],
      result: "res",
    },
  ];
};

const parseTraceConformanceReport = (
  modelName: string,
  raw: unknown
): TraceConformanceReport => {
  const outcome = raw as RawTraceEvalOutcome;
  const res = outcome.result;
  const proved = res?.proved === true;
  const valid = res?.valid === true;
  const certificateValid = outcome.certificateValid === true;
  const matchedActions = Array.isArray(res?.matchedActions)
    ? (res?.matchedActions as readonly string[])
    : ([] as readonly string[]);
  const steps = typeof res?.steps === "number" ? (res?.steps as number) : 0;
  const stutteringSteps =
    typeof res?.stutteringSteps === "number"
      ? (res?.stutteringSteps as number)
      : 0;
  const hasFailedAt = typeof res?.failedAt === "number";
  const hasReason = typeof res?.reason === "string";
  return {
    certificateValid,
    matchedActions,
    modelName,
    proved,
    steps,
    stutteringSteps,
    valid,
    ...(hasFailedAt ? { failedAt: res?.failedAt as number } : {}),
    ...(hasReason ? { reason: res?.reason as string } : {}),
  } as TraceConformanceReport;
};

/** Evaluates a concrete runtime execution trace against a formal Lion state-machine specification using proof/trace and verifies the emitted trace certificate with proof/valid?. */
export const verifyRuntimeTraceConformance = (
  modelName: string,
  model: TraceConformanceModel,
  trace: readonly RuntimeTraceEntry<unknown>[]
): Effect.Effect<TraceConformanceReport, unknown> => {
  const program = buildTraceConformanceProgram(model, trace);
  const db = new LogicDatabase();
  return Effect.map(run(program, stdlib, { database: db }), (raw) =>
    parseTraceConformanceReport(modelName, raw)
  );
};

/** Closed-loop negative bug-model check confirming that a mutated or buggy runtime execution trace is rejected by the formal Lion state-machine spec with a structured failure witness. */
export const verifyBugModelRejectsTrace = (
  modelName: string,
  model: TraceConformanceModel,
  buggyTrace: readonly RuntimeTraceEntry<unknown>[]
): Effect.Effect<boolean, unknown> => {
  return Effect.map(
    verifyRuntimeTraceConformance(modelName, model, buggyTrace),
    (report) =>
      report.proved === false &&
      report.valid === false &&
      report.certificateValid === false &&
      report.reason !== undefined
  );
};
