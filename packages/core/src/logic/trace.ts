/**
 * Runtime & WAL trace conformance validation (`proof/trace`). Validates a concrete execution trace against a TLA+-style Lion transition spec and emits a kernel-checkable `trace` certificate.
 */

import { Effect } from "effect";
import { mustReturn } from "@/errors/evaluation";
import { call } from "@/evaluation/special-forms/function";
import { replay } from "@/logic/proof-replay";
import { checkOptionKeys } from "@/logic/query-options";
import { isPlainObject, render, sameValue, show } from "@/logic/terms";
import { checkTraceCertificate as checkTraceKernel } from "@/logic/trace-kernel";
import {
  optionsObjectError,
  parseTransitionSystemSpec,
  proofSpecError,
  requireFunctionField,
} from "@/logic/transition-spec";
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
  readonly spec: Record<string, unknown>;
  readonly stutteringSteps: number;
}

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

export const checkTraceCertificate = (cert: unknown): boolean => {
  if (
    !(
      checkTraceKernel(cert) &&
      isPlainObject(cert) &&
      isPlainObject(cert.spec) &&
      "trace" in cert.spec
    )
  ) {
    return false;
  }
  const result = replay(["proof/prove", { ...cert.spec, mode: "trace" }]);
  return (
    isPlainObject(result) &&
    result.proved === true &&
    sameValue(result.proof, cert)
  );
};

const traceSource = (parsed: ParsedTraceSpec): Record<string, unknown> => ({
  trace: ["quote", parsed.entries],
  init: render(parsed.initFn),
  stuttering: parsed.stuttering,
  ...(parsed.actions
    ? {
        actions: Object.fromEntries(
          Object.entries(parsed.actions).map(([name, fn]) => [name, render(fn)])
        ),
      }
    : { next: render(parsed.nextFn) }),
  ...(parsed.actionPropFn
    ? { actionProperty: render(parsed.actionPropFn) }
    : {}),
  ...(parsed.mapFn ? { map: render(parsed.mapFn) } : {}),
  ...(parsed.invFn ? { invariant: render(parsed.invFn) } : {}),
});

/** Evaluates a user-provided Lion predicate and enforces a boolean return value. */
const evalBoolFn = (
  fn: unknown,
  args: readonly unknown[],
  label: string
): Effect.Effect<boolean, EvaluationError> =>
  Effect.gen(function* () {
    const out = yield* call(fn, ...args);
    if (typeof out !== "boolean") {
      return yield* mustReturn(label, "a boolean", out);
    }
    return out;
  });

/** Normalizes a raw non-empty trace array into `{ state, action? }` entries. */
const normalizeTraceEntries = (
  raw: unknown
): Effect.Effect<
  readonly { readonly action?: string; readonly state: unknown }[],
  EvaluationError
> => {
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    raw.some(
      (entry) =>
        isPlainObject(entry) &&
        "state" in entry &&
        "action" in entry &&
        typeof entry.action !== "string"
    )
  ) {
    return proofSpecError("proof/trace", "trace", show(raw));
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

/** Tries named action predicates (a supplied name must match) and returns the first firing action name. */
const matchNamedActions = (
  prev: unknown,
  cur: unknown,
  hintAction: string | undefined,
  actions: Readonly<Record<string, unknown>>
): Effect.Effect<string | undefined, EvaluationError> =>
  Effect.gen(function* () {
    const ordered =
      hintAction === undefined
        ? Object.keys(actions)
        : Object.hasOwn(actions, hintAction)
          ? [hintAction]
          : [];
    for (const name of ordered) {
      if (
        yield* evalBoolFn(
          actions[name],
          [prev, cur],
          `proof/trace actions.${name}`
        )
      ) {
        return name;
      }
    }
    return undefined;
  });

/** Matches a single concrete transition `(prev, cur)` against named actions, `next`, or stuttering. */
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
    if (
      stuttering &&
      (hintAction === undefined || hintAction === "stutter") &&
      sameValue(prev, cur)
    ) {
      return { action: "stutter", matched: true, stutter: true };
    }
    return { action: "", matched: false, stutter: false };
  });

/** Constructs a structured failure result for `proof/trace`. */
const failTrace = (
  failedAt: number,
  reason: "action-property" | "init" | "invariant" | "step",
  state: unknown,
  hasNext = false,
  nextState?: unknown
): TraceResult => ({
  failedAt,
  ...(hasNext ? { nextState } : {}),
  proved: false,
  reason,
  state,
  valid: false,
});

const TRACE_OPTION_KEYS: readonly string[] = [
  "mode",
  "trace",
  "init",
  "next",
  "actions",
  "invariant",
  "actionProperty",
  "map",
  "stuttering",
];

/** Parses and validates a `proof/trace` specification object. */
const parseTraceSpec = (
  spec: unknown
): Effect.Effect<ParsedTraceSpec, EvaluationError> =>
  Effect.gen(function* () {
    if (!isPlainObject(spec)) {
      return yield* optionsObjectError("proof/trace", spec);
    }
    yield* checkOptionKeys("proof/trace", TRACE_OPTION_KEYS, spec);
    for (const key of ["invariant", "actionProperty", "map"]) {
      if (key in spec) {
        yield* requireFunctionField(spec, key, "proof/trace");
      }
    }
    if ("stuttering" in spec && typeof spec.stuttering !== "boolean") {
      return yield* proofSpecError(
        "proof/trace",
        "stuttering",
        show(spec.stuttering)
      );
    }
    const entries = yield* normalizeTraceEntries(spec.trace);
    const initFn = yield* requireFunctionField(spec, "init", "proof/trace");
    const trans = yield* parseTransitionSystemSpec(spec, "proof/trace");
    return {
      actionPropFn:
        typeof spec.actionProperty === "function"
          ? spec.actionProperty
          : undefined,
      actions: trans.actions,
      entries,
      initFn,
      invFn: typeof spec.invariant === "function" ? spec.invariant : undefined,
      mapFn: typeof spec.map === "function" ? spec.map : undefined,
      nextFn: trans.nextFn,
      stuttering: typeof spec.stuttering === "boolean" ? spec.stuttering : true,
    };
  });

/** Checks a single trace step against transition, actionProperty, and invariant predicates. */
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
      return { failure: failTrace(index, "step", prev, true, cur), ok: false };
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
        failure: failTrace(index, "action-property", prev, true, cur),
        ok: false,
      };
    }
    if (
      parsed.invFn !== undefined &&
      !(yield* evalBoolFn(parsed.invFn, [cur], "proof/trace invariant"))
    ) {
      return { failure: failTrace(index, "invariant", cur), ok: false };
    }
    return { action: stepRes.action, ok: true, stutter: stepRes.stutter };
  });

/** Validates a concrete execution trace against a Lion transition spec. */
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
      return failTrace(0, "init", states[0]);
    }
    if (
      parsed.invFn !== undefined &&
      !(yield* evalBoolFn(parsed.invFn, [states[0]], "proof/trace invariant"))
    ) {
      return failTrace(0, "invariant", states[0]);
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
      spec: traceSource(parsed),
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
