// Generated from specs/transition-spec.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Shared transition-system specification parsing, symbolic state construction, witness decoding, and canonical `[from, actionIdx, to]` temporal edge tuples used across BMC, PDR, LTL, temporal liveness, symbolic-temporal, and trace validation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] encodeCanonicalEdge produces canonical [from, actionIdx, to] order of length 3 (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { expects, expectsField } from "@/errors/evaluation";
import { isValidProductEdgeIndices } from "@/logic/ltl-kernel";
import { proofSpecLogicError } from "@/logic/solver";
import { isPlainObject, LogicForm, LogicVariable } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export interface SymbolicState {
  readonly guards: readonly LogicForm[];
  readonly state: unknown;
  readonly varNames: readonly string[];
}

export interface TransitionSpec {
  readonly actions?: NamedFnMap;
  readonly nextFn?: unknown;
}

export interface CanonicalEdge {
  readonly action: string;
  readonly from: number;
  readonly to: number;
}

export type NamedFnMap = Readonly<Record<string, unknown>>;

export type CanonicalEdgeTuple = readonly [number, number, number];

/** Fails with a standardized options-object expectation error for a proof operator. */
export const optionsObjectError = (caller: string, value: unknown) =>
  expects(caller, "an options object", value);

/** Fails with a standardized `LogicError` describing an invalid proof specification field. */
export const proofSpecError = (caller: string, kind: string, detail: string) =>
  Effect.fail(proofSpecLogicError(caller, kind, detail));

/** Constructs symbolic `LogicVariable` state bindings and `schema/fits?` guards from a `vars` specification. */
export const buildSymbolicState = (prefix: string, varsSpec: unknown): SymbolicState => {
  if (isPlainObject(varsSpec)) {
    const stateObj: Record<string, LogicVariable> = {  };
    const varNames: string[] = [];
    const guards: LogicForm[] = [];
    for (const [field, fieldSchema] of Object.entries(varsSpec)) {
      const varName = `${prefix}_${field}`;
      const logicVar = new LogicVariable(varName);
      stateObj[field] = logicVar;
      varNames.push(varName);
      guards.push(new LogicForm("schema/fits?", [logicVar, fieldSchema]));
    }
    return { guards, "state": stateObj, varNames };
  }
  const logicVar = new LogicVariable(prefix);
  return { "guards": [new LogicForm("schema/fits?", [logicVar, varsSpec])], "state": logicVar, "varNames": [prefix] };
};

const readWitnessKey = (witness: Record<string, unknown>, name: string): unknown =>
  `?${name}` in witness ? witness[`?${name}`] : witness[name];

/** Decodes a concrete state record (or scalar) from a solver counterexample witness map. */
export const decodeWitnessState = (witness: unknown, prefix: string, varsSpec: unknown): unknown => {
  if (!(isPlainObject(witness))) {
    return witness;
  }
  if (isPlainObject(varsSpec)) {
    const out: Record<string, unknown> = {  };
    for (const field of Object.keys(varsSpec)) {
      out[field] = readWitnessKey(witness, `${prefix}_${field}`);
    }
    return out;
  }
  return readWitnessKey(witness, prefix);
};

/** Decodes a `(from, to)` transition witness pair from a solver counterexample map. */
export const decodeWitnessPair = (witness: unknown, fromPrefix: string, toPrefix: string, varsSpec: unknown) =>
  ({ "from": decodeWitnessState(witness, fromPrefix, varsSpec), "to": decodeWitnessState(witness, toPrefix, varsSpec) });

/** Decodes a sequence of `count` states from a BMC or k-induction counterexample witness. */
export const decodeWitnessTrace = (witness: unknown, count: number, prefixAt: (idx: number) => string, varsSpec: unknown): readonly unknown[] =>
  Array.from({ "length": count }, ((_, idx) => decodeWitnessState(witness, prefixAt(idx), varsSpec)));

/** Reads a required function field from a transition-system spec or fails with `expectsField`. */
export const requireFunctionField = (spec: Record<string, unknown>, field: string, caller: string): Effect.Effect<unknown, EvaluationError> => {
  const value = spec[field];
  if ((typeof value) !== "function") {
    return expectsField(caller, field, "a function", value);
  }
  return Effect.succeed(value);
};

/** Reads an optional function field from a transition-system spec. */
export const optionalFunctionField = (spec: Record<string, unknown>, field: string, caller: string): Effect.Effect<unknown | undefined, EvaluationError> =>
  spec[field] === undefined ? Effect.succeed(undefined) : requireFunctionField(spec, field, caller);

/** Validates the `vars` schema declaration on a symbolic transition-system specification. */
export const validateVarsSpec = (spec: Record<string, unknown>, caller: string): Effect.Effect<unknown, EvaluationError> => {
  if (!(("vars" in spec)) || (spec.vars === undefined)) {
    return proofSpecError(caller, "vars", "missing");
  }
  if (isPlainObject(spec.vars) && ((Object.keys(spec.vars)).length === 0)) {
    return proofSpecError(caller, "vars", "empty");
  }
  return Effect.succeed(spec.vars);
};

/** Validates a non-empty record mapping action or invariant names to Lion predicate functions. */
export const parseNamedFnMap = (raw: unknown, field: string, caller: string): Effect.Effect<NamedFnMap, EvaluationError> => {
  if (!(isPlainObject(raw)) || ((Object.keys(raw)).length === 0)) {
    return expectsField(caller, field, "a function", raw);
  }
  for (const fn of Object.values(raw)) {
    if ((typeof fn) !== "function") {
      return expectsField(caller, field, "a function", fn);
    }
  }
  return Effect.succeed(raw);
};

/** Parses the transition relation (`actions` map or `next` predicate) of a TLA+-style Lion transition-system specification. */
export const parseTransitionSystemSpec = (spec: Record<string, unknown>, caller: string): Effect.Effect<TransitionSpec, EvaluationError> =>
  Effect.gen(function* () {
  if (spec.actions !== undefined) {
    const actions = yield* parseNamedFnMap(spec.actions, "actions", caller);
    return { actions };
  }
  const nextFn = yield* requireFunctionField(spec, "next", caller);
  return { nextFn };
});

/** Encodes a transition edge in canonical `[from, actionIdx, to]` certificate tuple order. */
export const encodeCanonicalEdge = (from: number, actionIdx: number, to: number): CanonicalEdgeTuple =>
  [from, actionIdx, to];

/** Parses and bounds-checks a canonical `[from, actionIdx, to]` temporal certificate edge tuple. */
export const parseCanonicalEdge = (raw: unknown, maxState: number, actions: readonly string[]): CanonicalEdge | undefined => {
  if (!(Array.isArray(raw)) || (raw.length !== 3)) {
    return undefined;
  }
  const from = raw[0];
  const actIdx = raw[1];
  const to = raw[2];
  if (!((((((typeof from) === "number") && ((typeof actIdx) === "number")) && ((typeof to) === "number")) && isValidProductEdgeIndices(from, actIdx, to, maxState, actions.length)))) {
    return undefined;
  }
  return { "action": actions[actIdx] as string, from, to };
};
