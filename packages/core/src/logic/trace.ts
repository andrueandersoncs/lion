/**
 * Runtime & WAL trace conformance validation (`proof/trace`).
 *
 * Checks whether a concrete execution trace (an array of states or
 * `{ state, action? }` events, such as snapshots extracted from Lion's
 * `JournaledDatabase` or Raft `quorum` WAL) is a valid behavior of a TLA+-style
 * specification `{ init, next | actions, invariant?, actionProperty?, map?, stuttering? }`.
 *
 * Reconstructs the firing action at every transition and emits a
 * kernel-checkable `trace` certificate on success or exact failure attribution.
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { call } from "@/evaluation/special-forms/function";
import { isPlainObject, sameValue, show } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export interface TraceStepRecord {
  readonly action: string;
  readonly index: number;
  readonly stuttering: boolean;
}

export interface TraceCertificate {
  readonly abstractSteps: number;
  readonly kind: "trace";
  readonly length: number;
  readonly matchedActions: readonly string[];
  readonly proved: true;
  readonly stutteringSteps: number;
}

export type TraceResult =
  | {
      readonly matchedActions: readonly string[];
      readonly proof: TraceCertificate;
      readonly proved: true;
      readonly steps: number;
      readonly stutteringSteps: number;
      readonly valid: true;
    }
  | {
      readonly failedAt: number;
      readonly nextState?: unknown;
      readonly proved: false;
      readonly reason: "action-property" | "init" | "invariant" | "step";
      readonly state: unknown;
      readonly valid: false;
    };

const evalBoolFn = (
  fn: unknown,
  args: readonly unknown[],
  label: string
): Effect.Effect<boolean, EvaluationError> =>
  Effect.gen(function* () {
    const out = yield* call(fn, ...args);
    if (typeof out !== "boolean") {
      return yield* logicError(
        `${label} must return a boolean, but returned ${show(out)}.`
      );
    }
    return out;
  });

const normalizeTraceEntries = (
  raw: unknown
): Effect.Effect<
  readonly { readonly action?: string; readonly state: unknown }[],
  EvaluationError
> => {
  if (!Array.isArray(raw) || raw.length === 0) {
    return logicError(
      `proof/trace expects "trace" to be a non-empty list of states, but found ${show(raw)}.`
    );
  }
  return Effect.succeed(
    raw.map((entry) =>
      isPlainObject(entry) && "state" in entry
        ? {
            ...(typeof entry.action === "string"
              ? { action: entry.action }
              : {}),
            state: entry.state,
          }
        : { state: entry }
    )
  );
};

const parseActionsMap = (
  raw: unknown
): Effect.Effect<
  Readonly<Record<string, unknown>> | undefined,
  EvaluationError
> => {
  if (raw === undefined) {
    return Effect.succeed(undefined);
  }
  if (!isPlainObject(raw) || Object.keys(raw).length === 0) {
    return logicError(
      `proof/trace expects "actions" to be a non-empty record of transition predicates, but found ${show(raw)}.`
    );
  }
  for (const fn of Object.values(raw)) {
    if (typeof fn !== "function") {
      return logicError(
        `proof/trace expects "actions" to be a non-empty record of transition predicates, but found ${show(fn)}.`
      );
    }
  }
  return Effect.succeed(raw);
};

const matchNamedActions = (
  prev: unknown,
  cur: unknown,
  hintAction: string | undefined,
  actions: Readonly<Record<string, unknown>>
): Effect.Effect<string | undefined, EvaluationError> =>
  Effect.gen(function* () {
    if (hintAction !== undefined && Object.hasOwn(actions, hintAction)) {
      const ok = yield* evalBoolFn(
        actions[hintAction],
        [prev, cur],
        `proof/trace actions.${hintAction}`
      );
      if (ok) {
        return hintAction;
      }
    }
    for (const [name, fn] of Object.entries(actions)) {
      if (yield* evalBoolFn(fn, [prev, cur], `proof/trace actions.${name}`)) {
        return name;
      }
    }
    return undefined;
  });

const matchStep = (
  prev: unknown,
  cur: unknown,
  hintAction: string | undefined,
  nextFn: unknown | undefined,
  actions: Readonly<Record<string, unknown>> | undefined,
  stuttering: boolean
): Effect.Effect<
  {
    readonly action: string;
    readonly matched: boolean;
    readonly stutter: boolean;
  },
  EvaluationError
> =>
  Effect.gen(function* () {
    if (actions !== undefined) {
      const hit = yield* matchNamedActions(prev, cur, hintAction, actions);
      if (hit !== undefined) {
        return { action: hit, matched: true, stutter: false };
      }
    } else if (
      nextFn !== undefined &&
      (yield* evalBoolFn(nextFn, [prev, cur], "proof/trace next"))
    ) {
      return { action: hintAction ?? "step", matched: true, stutter: false };
    }
    if (stuttering && sameValue(prev, cur)) {
      return { action: "stutter", matched: true, stutter: true };
    }
    return { action: "", matched: false, stutter: false };
  });

interface ParsedTraceSpec {
  readonly actionPropFn: unknown | undefined;
  readonly actions: Readonly<Record<string, unknown>> | undefined;
  readonly entries: readonly {
    readonly action?: string;
    readonly state: unknown;
  }[];
  readonly initFn: unknown;
  readonly invFn: unknown | undefined;
  readonly mapFn: unknown | undefined;
  readonly nextFn: unknown | undefined;
  readonly stuttering: boolean;
}

const parseTraceSpec = (
  spec: unknown
): Effect.Effect<ParsedTraceSpec, EvaluationError> =>
  Effect.gen(function* () {
    if (!isPlainObject(spec)) {
      return yield* logicError(
        `proof/trace expects an options object, but found ${show(spec)}.`
      );
    }
    const entries = yield* normalizeTraceEntries(spec.trace);
    const initFn = spec.init;
    if (typeof initFn !== "function") {
      return yield* logicError(
        `proof/trace expects "init" to be a function, but found ${show(initFn)}.`
      );
    }
    const actions = yield* parseActionsMap(spec.actions);
    const nextFn = spec.next;
    if (actions === undefined && typeof nextFn !== "function") {
      return yield* logicError(
        'proof/trace expects either "next" or "actions" transition predicates.'
      );
    }
    return {
      actionPropFn:
        typeof spec.actionProperty === "function"
          ? spec.actionProperty
          : undefined,
      actions,
      entries,
      initFn,
      invFn: typeof spec.invariant === "function" ? spec.invariant : undefined,
      mapFn: typeof spec.map === "function" ? spec.map : undefined,
      nextFn,
      stuttering: typeof spec.stuttering === "boolean" ? spec.stuttering : true,
    };
  });

const checkTraceTransition = (
  parsed: ParsedTraceSpec,
  prev: unknown,
  cur: unknown,
  hintAction: string | undefined,
  index: number
): Effect.Effect<
  | { readonly action: string; readonly ok: true; readonly stutter: boolean }
  | { readonly failure: TraceResult; readonly ok: false },
  EvaluationError
> =>
  Effect.gen(function* () {
    const stepRes = yield* matchStep(
      prev,
      cur,
      hintAction,
      parsed.nextFn,
      parsed.actions,
      parsed.stuttering
    );
    if (!stepRes.matched) {
      return {
        failure: {
          failedAt: index,
          nextState: cur,
          proved: false,
          reason: "step" as const,
          state: prev,
          valid: false,
        },
        ok: false,
      };
    }
    if (
      parsed.actionPropFn !== undefined &&
      !(yield* evalBoolFn(
        parsed.actionPropFn,
        [prev, cur],
        "proof/trace actionProperty"
      ))
    ) {
      return {
        failure: {
          failedAt: index,
          nextState: cur,
          proved: false,
          reason: "action-property" as const,
          state: prev,
          valid: false,
        },
        ok: false,
      };
    }
    if (
      parsed.invFn !== undefined &&
      !(yield* evalBoolFn(parsed.invFn, [cur], "proof/trace invariant"))
    ) {
      return {
        failure: {
          failedAt: index,
          proved: false,
          reason: "invariant" as const,
          state: cur,
          valid: false,
        },
        ok: false,
      };
    }
    return { action: stepRes.action, ok: true, stutter: stepRes.stutter };
  });

/**
 * Validates a concrete execution trace against a Lion transition spec.
 */
export const validateTrace = (
  spec: unknown
): Effect.Effect<TraceResult, EvaluationError> =>
  Effect.gen(function* () {
    const parsed = yield* parseTraceSpec(spec);
    const states: unknown[] = [];
    for (const entry of parsed.entries) {
      states.push(
        parsed.mapFn === undefined
          ? entry.state
          : yield* call(parsed.mapFn, entry.state)
      );
    }

    if (!(yield* evalBoolFn(parsed.initFn, [states[0]], "proof/trace init"))) {
      return {
        failedAt: 0,
        proved: false,
        reason: "init",
        state: states[0],
        valid: false,
      };
    }
    if (
      parsed.invFn !== undefined &&
      !(yield* evalBoolFn(parsed.invFn, [states[0]], "proof/trace invariant"))
    ) {
      return {
        failedAt: 0,
        proved: false,
        reason: "invariant",
        state: states[0],
        valid: false,
      };
    }

    const matchedActions: string[] = [];
    let stutteringSteps = 0;
    let abstractSteps = 0;

    for (let i = 1; i < states.length; i += 1) {
      const checked = yield* checkTraceTransition(
        parsed,
        states[i - 1],
        states[i],
        parsed.entries[i]?.action,
        i
      );
      if (!checked.ok) {
        return checked.failure;
      }
      matchedActions.push(checked.action);
      if (checked.stutter) {
        stutteringSteps += 1;
      } else {
        abstractSteps += 1;
      }
    }

    const proof: TraceCertificate = {
      abstractSteps,
      kind: "trace",
      length: states.length,
      matchedActions,
      proved: true,
      stutteringSteps,
    };
    return {
      matchedActions,
      proof,
      proved: true,
      steps: states.length - 1,
      stutteringSteps,
      valid: true,
    };
  });

const isNonNegInt = (v: unknown): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= 0;

/** Trusted kernel verifier for `kind: "trace"` certificates. */
export const checkTraceCertificate = (cert: unknown): boolean => {
  if (
    !isPlainObject(cert) ||
    cert.kind !== "trace" ||
    cert.proved !== true ||
    !isNonNegInt(cert.length) ||
    cert.length < 1 ||
    !isNonNegInt(cert.abstractSteps) ||
    !isNonNegInt(cert.stutteringSteps) ||
    !Array.isArray(cert.matchedActions) ||
    !cert.matchedActions.every((a) => typeof a === "string")
  ) {
    return false;
  }
  const totalSteps = cert.length - 1;
  return (
    cert.matchedActions.length === totalSteps &&
    cert.abstractSteps + cert.stutteringSteps === totalSteps
  );
};
