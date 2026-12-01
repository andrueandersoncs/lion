/**
 * Symbolic Inductive Invariant Verification (`proof/invariant`, TLAPS-style)
 * and Symbolic Bounded Model Checking (`proof/bmc`, Apalache-style) over
 * Lion's exact SMT / LIA / LRA / EUF solver (`proveGoal` + `solveSmt`).
 *
 * Supports:
 * - Named `actions: { name: (s, s') => goal }` and named `invariant: { name: (s) => goal }`
 *   with exact `failedAction` / `failedInvariant` attribution on consecution failures.
 * - Automated `k`-induction (`k > 1`) and frame-based IC3/PDR with Farkas interpolation
 *   (`strengthen: true`).
 * - Two-state box action properties (`actionProperty: (s, s') => goal`, TLA+ `[][A]_v`).
 * - Apalache-style `traceInvariant: (trace) => goal` in `proof/bmc`.
 * - Symbolic deadlock freedom (`deadlockFree: true`, `enabled: (s) => goal`).
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { writing } from "@/evaluation/asking";
import { apply } from "@/evaluation/special-forms/function";
import type { LogicDatabase } from "@/logic/database";
import { Model } from "@/logic/model";
import {
  conjoinPdrLemmas,
  type PdrLemma,
  runPdrStrengthening,
} from "@/logic/pdr";
import { proveGoal } from "@/logic/proof";
import { isNonNegativeInt } from "@/logic/query-options-kernel";
import { logicFormToSmtExpr, solveSmt } from "@/logic/smt";
import {
  buildOf,
  isGoal,
  isPlainObject,
  LogicForm,
  LogicVariable,
  nameOf,
  schemaOf,
  show,
} from "@/logic/terms";
import type { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

export const optionsObjectError = (caller: string, value: unknown) =>
  logicError(`${caller} expects an options object, but found ${show(value)}.`);
const DEFAULT_BMC_DEPTH = 5;
const MAX_BMC_DEPTH = 32;
const MAX_INDUCTION_K = 16;

export interface InvariantClaimSummary {
  readonly actions?: readonly string[];
  readonly hasActionProperty: boolean;
  readonly hasDeadlock: boolean;
  readonly hasProperty: boolean;
  readonly invariants?: readonly string[];
  readonly k: number;
  readonly vars: readonly string[];
}

export interface BmcStepProof {
  readonly actionProperty?: unknown;
  readonly deadlock?: unknown;
  readonly depth: number;
  readonly proof: unknown;
  readonly traceInvariant?: unknown;
}

export interface InductiveInvariantResult {
  readonly counterexample?: unknown;
  readonly depth?: number;
  readonly failedAction?: string;
  readonly failedInvariant?: string;
  readonly k?: number;
  readonly phase?:
    | "action-property"
    | "consecution"
    | "deadlock"
    | "initiation"
    | "safety";
  readonly proof?:
    | {
        readonly actionProofs?: Readonly<Record<string, unknown>>;
        readonly actionProperty?: unknown;
        readonly claim: InvariantClaimSummary;
        readonly consecution: unknown;
        readonly deadlock?: unknown;
        readonly initiation: unknown;
        readonly kind: "inductive-invariant";
        readonly safety?: unknown;
      }
    | {
        readonly actionProperty?: unknown;
        readonly base: readonly BmcStepProof[];
        readonly claim: InvariantClaimSummary;
        readonly consecution: unknown;
        readonly deadlock?: unknown;
        readonly k: number;
        readonly kind: "k-induction";
        readonly safety?: unknown;
      };
  readonly proved: boolean;
  readonly strengthened?: readonly string[];
}

export interface BoundedModelCheckResult {
  readonly depth: number;
  readonly phase?:
    | "action-property"
    | "deadlock"
    | "property"
    | "trace-invariant";
  readonly proof?: {
    readonly claim: {
      readonly depth: number;
      readonly hasActionProperty: boolean;
      readonly hasDeadlock: boolean;
      readonly hasTraceInvariant: boolean;
      readonly vars: readonly string[];
    };
    readonly depth: number;
    readonly kind: "bmc";
    readonly steps: readonly BmcStepProof[];
  };
  readonly proved: boolean;
  readonly trace?: readonly unknown[];
}

export interface SymbolicState {
  readonly guards: readonly LogicForm[];
  readonly state: unknown;
  readonly varNames: readonly string[];
}

export const buildSymbolicState = (
  prefix: string,
  varsSpec: unknown
): SymbolicState => {
  if (isPlainObject(varsSpec)) {
    const stateObj: Record<string, LogicVariable> = {};
    const varNames: string[] = [];
    const guards: LogicForm[] = [];
    for (const [field, fieldSchema] of Object.entries(varsSpec)) {
      const varName = `${prefix}_${field}`;
      const logicVar = new LogicVariable(varName);
      stateObj[field] = logicVar;
      varNames.push(varName);
      guards.push(new LogicForm("schema/fits?", [logicVar, fieldSchema]));
    }
    return { guards, state: stateObj, varNames };
  }
  const logicVar = new LogicVariable(prefix);
  return {
    guards: [new LogicForm("schema/fits?", [logicVar, varsSpec])],
    state: logicVar,
    varNames: [prefix],
  };
};

const readWitnessKey = (
  witness: Record<string, unknown>,
  name: string
): unknown => (`?${name}` in witness ? witness[`?${name}`] : witness[name]);

export const decodeWitnessState = (
  witness: unknown,
  prefix: string,
  varsSpec: unknown
): unknown => {
  if (!isPlainObject(witness)) {
    return witness;
  }
  if (isPlainObject(varsSpec)) {
    const out: Record<string, unknown> = {};
    for (const field of Object.keys(varsSpec)) {
      out[field] = readWitnessKey(witness, `${prefix}_${field}`);
    }
    return out;
  }
  return readWitnessKey(witness, prefix);
};

export const decodeWitnessPair = (
  witness: unknown,
  fromPrefix: string,
  toPrefix: string,
  varsSpec: unknown
) => ({
  from: decodeWitnessState(witness, fromPrefix, varsSpec),
  to: decodeWitnessState(witness, toPrefix, varsSpec),
});

export const evalSymbolicFormula = (
  fn: unknown,
  args: readonly unknown[],
  label: string
): Effect.Effect<unknown, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    const value = yield* writing(apply(fn, args));
    if (!isGoal(value)) {
      return yield* logicError(
        `${label} must return a goal or boolean, but returned ${show(value)}.`
      );
    }
    return value;
  });

export const requireFunctionField = (
  spec: Record<string, unknown>,
  field: string,
  caller: string
): Effect.Effect<unknown, EvaluationError> => {
  const value = spec[field];
  if (typeof value !== "function") {
    return logicError(
      `${caller} expects "${field}" to be a function, but found ${show(value)}.`
    );
  }
  return Effect.succeed(value);
};

export const optionalFunctionField = (
  spec: Record<string, unknown>,
  field: string,
  caller: string
): Effect.Effect<unknown | undefined, EvaluationError> =>
  spec[field] === undefined
    ? Effect.succeed(undefined)
    : requireFunctionField(spec, field, caller);

export const validateVarsSpec = (
  spec: Record<string, unknown>,
  caller: string
): Effect.Effect<unknown, EvaluationError> => {
  if (!("vars" in spec) || spec.vars === undefined) {
    return logicError(
      `${caller} expects a "vars" schema or record of field schemas.`
    );
  }
  if (isPlainObject(spec.vars) && Object.keys(spec.vars).length === 0) {
    return logicError(
      `${caller} expects "vars" to declare at least one state variable.`
    );
  }
  return Effect.succeed(spec.vars);
};

const varsFieldList = (varsSpec: unknown): readonly string[] =>
  isPlainObject(varsSpec) ? Object.keys(varsSpec) : ["state"];

type NamedFnMap = Readonly<Record<string, unknown>>;

const parseNamedFnMap = (
  raw: unknown,
  field: string,
  caller: string
): Effect.Effect<NamedFnMap, EvaluationError> => {
  if (!isPlainObject(raw) || Object.keys(raw).length === 0) {
    return logicError(
      `${caller} expects "${field}" to be a function, but found ${show(raw)}.`
    );
  }
  for (const fn of Object.values(raw)) {
    if (typeof fn !== "function") {
      return logicError(
        `${caller} expects "${field}" to be a function, but found ${show(fn)}.`
      );
    }
  }
  return Effect.succeed(raw);
};

interface TransitionSpec {
  readonly actions?: NamedFnMap;
  readonly nextFn?: unknown;
}

const parseTransitionSpec = (
  spec: Record<string, unknown>,
  caller: string
): Effect.Effect<TransitionSpec, EvaluationError> =>
  Effect.gen(function* () {
    if (spec.actions !== undefined) {
      const actions = yield* parseNamedFnMap(spec.actions, "actions", caller);
      return { actions };
    }
    const nextFn = yield* requireFunctionField(spec, "next", caller);
    return { nextFn };
  });

interface InvariantSpec {
  readonly invFn?: unknown;
  readonly named?: NamedFnMap;
}

const parseInvariantSpec = (
  spec: Record<string, unknown>,
  caller: string
): Effect.Effect<InvariantSpec, EvaluationError> => {
  if (isPlainObject(spec.invariant)) {
    return Effect.map(
      parseNamedFnMap(spec.invariant, "invariant", caller),
      (named) => ({ named })
    );
  }
  return Effect.map(
    requireFunctionField(spec, "invariant", caller),
    (invFn) => ({
      invFn,
    })
  );
};

export const optionalField = <K extends string, V>(
  key: K,
  value: V | undefined
): Partial<Record<K, V>> =>
  value === undefined ? {} : ({ [key]: value } as Record<K, V>);

export const combineForm = (
  op: "and" | "or",
  parts: readonly unknown[]
): unknown => (parts.length === 1 ? parts[0] : new LogicForm(op, parts));

export const decodeWitnessTrace = (
  witness: unknown,
  count: number,
  prefixAt: (idx: number) => string,
  varsSpec: unknown
): readonly unknown[] =>
  Array.from({ length: count }, (_, idx) =>
    decodeWitnessState(witness, prefixAt(idx), varsSpec)
  );

const pushSymbolicState = (
  prefix: string,
  varsSpec: unknown,
  states: SymbolicState[],
  varNames: string[],
  premises: unknown[]
): SymbolicState => {
  const s = buildSymbolicState(prefix, varsSpec);
  states.push(s);
  varNames.push(...s.varNames);
  premises.push(...s.guards);
  return s;
};

const evalFormulaOrMap = (
  single: unknown,
  named: NamedFnMap | undefined,
  args: readonly unknown[],
  label: string,
  op: "and" | "or"
): Effect.Effect<unknown, EvaluationError, LionEnvironmentService> =>
  named === undefined
    ? evalSymbolicFormula(single, args, label)
    : Effect.map(
        Effect.forEach(Object.values(named), (fn) =>
          evalSymbolicFormula(fn, args, label)
        ),
        (parts) => combineForm(op, parts)
      );

const evalTransitionFormula = (
  trans: TransitionSpec,
  fromState: unknown,
  toState: unknown,
  label: string
) =>
  evalFormulaOrMap(
    trans.nextFn,
    trans.actions,
    [fromState, toState],
    label,
    "or"
  );

const evalInvariantFormula = (
  inv: InvariantSpec,
  state: unknown,
  label: string
) => evalFormulaOrMap(inv.invFn, inv.named, [state], label, "and");

const isIntegerSchema = (
  schema: unknown,
  seen: Set<unknown> = new Set()
): boolean => {
  if (seen.has(schema)) {
    return false;
  }
  if (nameOf(schema) === "value/integer?") {
    return true;
  }
  seen.add(schema);
  const built = buildOf(schema);
  if (built !== undefined && nameOf(built.by) === "schema/allOf") {
    return built.args.some((part) => isIntegerSchema(part, seen));
  }
  const named = schemaOf(schema);
  return named !== undefined && isIntegerSchema(named.definition, seen);
};

const collectGuardSorts = (
  node: unknown,
  out: Record<string, "integer" | "real">
): void => {
  if (!(node instanceof LogicForm)) {
    return;
  }
  if (node.form === "and") {
    for (const part of node.parts) {
      collectGuardSorts(part, out);
    }
    return;
  }
  if (node.form === "schema/fits?" && node.parts[0] instanceof LogicVariable) {
    out[node.parts[0].name] = isIntegerSchema(node.parts[1])
      ? "integer"
      : "real";
  }
};

const extractSmtVarSorts = (
  premises: readonly unknown[]
): Record<string, "integer" | "real"> => {
  const out: Record<string, "integer" | "real"> = {};
  for (const premise of premises) {
    collectGuardSorts(premise, out);
  }
  return out;
};

export const dischargeObligation = (
  model: Model,
  varNames: readonly string[],
  premises: readonly unknown[],
  conclusion: unknown
): Effect.Effect<
  {
    readonly counterexample?: unknown;
    readonly proof?: unknown;
    readonly proved: boolean;
  },
  EvaluationError,
  LionEnvironmentService
> => {
  const negated = new LogicForm("not", [conclusion]);
  const body = new LogicForm("and", [...premises, negated]);
  const goal = new LogicForm("not", [
    new LogicForm("exists", [varNames, body]),
  ]);
  const smtVars = extractSmtVarSorts(premises);
  return Effect.gen(function* () {
    const res = yield* proveGoal(model, goal).pipe(
      Effect.catch(() =>
        Effect.succeed({
          counterexample: undefined,
          proof: undefined,
          proved: false,
        })
      )
    );
    if (res.proved === true) {
      return { ...optionalField("proof", res.proof), proved: true };
    }
    const smtFormula = logicFormToSmtExpr(body);
    const smtInput =
      Object.keys(smtVars).length > 0
        ? { formula: smtFormula, vars: smtVars }
        : smtFormula;
    const smtRes = yield* solveSmt(smtInput).pipe(
      Effect.catch(() => Effect.succeed(undefined))
    );
    if (
      smtRes !== undefined &&
      !smtRes.satisfiable &&
      smtRes.proof !== undefined
    ) {
      return { proof: smtRes.proof, proved: true };
    }
    return {
      ...optionalField("counterexample", res.counterexample ?? smtRes?.model),
      ...optionalField("proof", res.proof),
      proved: false,
    };
  });
};

const readBoundedInt = (
  spec: Record<string, unknown>,
  field: string,
  caller: string,
  min: number,
  max: number,
  fallback: number
): Effect.Effect<number, EvaluationError> => {
  const raw = spec[field];
  if (raw === undefined) {
    return Effect.succeed(fallback);
  }
  if (!isNonNegativeInt(raw) || raw < min || raw > max) {
    return logicError(
      `${caller} expects "${field}" to be an integer between ${min} and ${max}, but found ${show(raw)}.`
    );
  }
  return Effect.succeed(raw);
};

const consecutionPrefix = (k: number, i: number): string => {
  if (k > 1) {
    return `k${i}`;
  }
  return i === 0 ? "s" : "s_next";
};

interface ConsecutionOutcome {
  readonly actionProofs?: Readonly<Record<string, unknown>>;
  readonly counterexample?: unknown;
  readonly failedAction?: string;
  readonly failedInvariant?: string;
  readonly proof?: unknown;
  readonly proved: boolean;
}

interface InvariantFns {
  readonly actionPropFn: unknown | undefined;
  readonly enabledFn: unknown | undefined;
  readonly initFn: unknown;
  readonly inv: InvariantSpec;
  readonly propFn: unknown | undefined;
  readonly trans: TransitionSpec;
}

interface InvariantEnv {
  readonly fns: InvariantFns;
  readonly model: Model;
  readonly varsSpec: unknown;
}

const findFailingNamedInvariant = (
  env: InvariantEnv,
  varNames: readonly string[],
  premises: readonly unknown[],
  targetState: unknown
): Effect.Effect<string | undefined, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    if (env.fns.inv.named === undefined) {
      return undefined;
    }
    for (const [name, fn] of Object.entries(env.fns.inv.named)) {
      const part = yield* evalSymbolicFormula(
        fn,
        [targetState],
        "proof/invariant invariant"
      );
      const res = yield* dischargeObligation(
        env.model,
        varNames,
        premises,
        part
      );
      if (!res.proved) {
        return name;
      }
    }
    return undefined;
  });

const checkNamedActionsConsecution = (
  env: InvariantEnv,
  actions: NamedFnMap
): Effect.Effect<ConsecutionOutcome, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    const s0 = buildSymbolicState("s", env.varsSpec);
    const s1 = buildSymbolicState("s_next", env.varsSpec);
    const inv0 = yield* evalInvariantFormula(
      env.fns.inv,
      s0.state,
      "proof/invariant invariant"
    );
    const inv1 = yield* evalInvariantFormula(
      env.fns.inv,
      s1.state,
      "proof/invariant invariant"
    );
    const actionProofs: Record<string, unknown> = {};
    const allVars = [...s0.varNames, ...s1.varNames];

    for (const [actionName, actionFn] of Object.entries(actions)) {
      const stepFormula = yield* evalSymbolicFormula(
        actionFn,
        [s0.state, s1.state],
        "proof/invariant next"
      );
      const premises = [...s0.guards, ...s1.guards, inv0, stepFormula];
      const res = yield* dischargeObligation(
        env.model,
        allVars,
        premises,
        inv1
      );
      if (!res.proved) {
        const failedInvariant = yield* findFailingNamedInvariant(
          env,
          allVars,
          premises,
          s1.state
        );
        return {
          counterexample: decodeWitnessPair(
            res.counterexample,
            "s",
            "s_next",
            env.varsSpec
          ),
          failedAction: actionName,
          ...optionalField("failedInvariant", failedInvariant),
          proved: false,
        };
      }
      actionProofs[actionName] = res.proof;
    }
    const certs = Object.values(actionProofs);
    return {
      actionProofs,
      proof: certs.length === 1 ? certs[0] : { cases: certs, kind: "cases" },
      proved: true,
    };
  });

const checkKConsecution = (
  env: InvariantEnv,
  k: number
): Effect.Effect<ConsecutionOutcome, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    if (k === 1 && env.fns.trans.actions !== undefined) {
      return yield* checkNamedActionsConsecution(env, env.fns.trans.actions);
    }
    const states: SymbolicState[] = [];
    const varNames: string[] = [];
    const premises: unknown[] = [];
    for (let i = 0; i <= k; i += 1) {
      pushSymbolicState(
        consecutionPrefix(k, i),
        env.varsSpec,
        states,
        varNames,
        premises
      );
    }
    for (let i = 0; i < k; i += 1) {
      const cur = states[i] as SymbolicState;
      const nxt = states[i + 1] as SymbolicState;
      premises.push(
        yield* evalInvariantFormula(
          env.fns.inv,
          cur.state,
          "proof/invariant invariant"
        ),
        yield* evalTransitionFormula(
          env.fns.trans,
          cur.state,
          nxt.state,
          "proof/invariant next"
        )
      );
    }
    const last = states[k] as SymbolicState;
    const invLast = yield* evalInvariantFormula(
      env.fns.inv,
      last.state,
      "proof/invariant invariant"
    );
    const res = yield* dischargeObligation(
      env.model,
      varNames,
      premises,
      invLast
    );
    if (res.proved) {
      return { proof: res.proof, proved: true };
    }
    const failedInvariant = yield* findFailingNamedInvariant(
      env,
      varNames,
      premises,
      last.state
    );
    const ce =
      k === 1
        ? decodeWitnessPair(res.counterexample, "s", "s_next", env.varsSpec)
        : {
            states: decodeWitnessTrace(
              res.counterexample,
              states.length,
              (idx) => `k${idx}`,
              env.varsSpec
            ),
          };
    return {
      counterexample: ce,
      ...optionalField("failedInvariant", failedInvariant),
      proved: false,
    };
  });

interface ExtraInvariantProofs {
  readonly actionProperty?: unknown;
  readonly deadlock?: unknown;
  readonly safety?: unknown;
}

const checkExtraInvariantObligations = (
  env: InvariantEnv,
  invFormulaOverride?: { readonly s0: SymbolicState; readonly inv0: unknown }
): Effect.Effect<
  | { readonly extras: ExtraInvariantProofs; readonly ok: true }
  | {
      readonly counterexample?: unknown;
      readonly ok: false;
      readonly phase: "action-property" | "deadlock" | "safety";
    },
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const { fns, model, varsSpec } = env;
    const s0 = invFormulaOverride?.s0 ?? buildSymbolicState("s", varsSpec);
    const inv0 =
      invFormulaOverride?.inv0 ??
      (yield* evalInvariantFormula(
        fns.inv,
        s0.state,
        "proof/invariant invariant"
      ));
    const extras: {
      actionProperty?: unknown;
      deadlock?: unknown;
      safety?: unknown;
    } = {};

    for (const [fn, label, phase, field] of [
      [fns.propFn, "proof/invariant property", "safety", "safety"],
      [fns.enabledFn, "proof/invariant enabled", "deadlock", "deadlock"],
    ] as const) {
      if (fn !== undefined) {
        const formula = yield* evalSymbolicFormula(fn, [s0.state], label);
        const res = yield* dischargeObligation(
          model,
          s0.varNames,
          [...s0.guards, inv0],
          formula
        );
        if (!res.proved) {
          return {
            counterexample: decodeWitnessState(
              res.counterexample,
              "s",
              varsSpec
            ),
            ok: false,
            phase,
          };
        }
        extras[field] = res.proof;
      }
    }

    if (fns.actionPropFn !== undefined) {
      const s1 = buildSymbolicState("s_next", varsSpec);
      const stepFormula = yield* evalTransitionFormula(
        fns.trans,
        s0.state,
        s1.state,
        "proof/invariant next"
      );
      const ap = yield* evalSymbolicFormula(
        fns.actionPropFn,
        [s0.state, s1.state],
        "proof/invariant actionProperty"
      );
      const res = yield* dischargeObligation(
        model,
        [...s0.varNames, ...s1.varNames],
        [...s0.guards, ...s1.guards, inv0, stepFormula],
        ap
      );
      if (!res.proved) {
        return {
          counterexample: decodeWitnessPair(
            res.counterexample,
            "s",
            "s_next",
            varsSpec
          ),
          ok: false,
          phase: "action-property" as const,
        };
      }
      extras.actionProperty = res.proof;
    }

    return { extras, ok: true };
  });

interface BaseAccumulator {
  readonly basePremises: unknown[];
  readonly baseProofs: BmcStepProof[];
  readonly baseStates: SymbolicState[];
  readonly baseVarNames: string[];
}

const extendBaseCase = (
  acc: BaseAccumulator,
  idx: number,
  env: InvariantEnv
): Effect.Effect<
  {
    readonly counterexample?: unknown;
    readonly failedInvariant?: string;
    readonly proved: boolean;
  },
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const { fns, model, varsSpec } = env;
    const si = pushSymbolicState(
      idx === 0 ? "s" : `s${idx}`,
      varsSpec,
      acc.baseStates,
      acc.baseVarNames,
      acc.basePremises
    );
    const stepFormula =
      idx === 0
        ? yield* evalSymbolicFormula(
            fns.initFn,
            [si.state],
            "proof/invariant init"
          )
        : yield* evalTransitionFormula(
            fns.trans,
            (acc.baseStates[idx - 1] as SymbolicState).state,
            si.state,
            "proof/invariant next"
          );
    acc.basePremises.push(stepFormula);
    const invI = yield* evalInvariantFormula(
      fns.inv,
      si.state,
      "proof/invariant invariant"
    );
    const baseRes = yield* dischargeObligation(
      model,
      acc.baseVarNames,
      acc.basePremises,
      invI
    );
    if (!baseRes.proved) {
      const failedInvariant = yield* findFailingNamedInvariant(
        env,
        acc.baseVarNames,
        acc.basePremises,
        si.state
      );
      const ce =
        idx === 0
          ? decodeWitnessState(baseRes.counterexample, "s", varsSpec)
          : decodeWitnessTrace(
              baseRes.counterexample,
              acc.baseStates.length,
              (j) => (j === 0 ? "s" : `s${j}`),
              varsSpec
            );
      return {
        counterexample: ce,
        ...optionalField("failedInvariant", failedInvariant),
        proved: false,
      };
    }
    acc.baseProofs.push({ depth: idx, proof: baseRes.proof });
    return { proved: true };
  });

const makeClaimSummary = (
  env: InvariantEnv,
  k: number
): InvariantClaimSummary => ({
  ...optionalField(
    "actions",
    env.fns.trans.actions === undefined
      ? undefined
      : Object.keys(env.fns.trans.actions)
  ),
  hasActionProperty: env.fns.actionPropFn !== undefined,
  hasDeadlock: env.fns.enabledFn !== undefined,
  hasProperty: env.fns.propFn !== undefined,
  ...optionalField(
    "invariants",
    env.fns.inv.named === undefined ? undefined : Object.keys(env.fns.inv.named)
  ),
  k,
  vars: varsFieldList(env.varsSpec),
});

const buildInvariantProofResult = (
  step: number,
  baseProofs: readonly BmcStepProof[],
  cons: ConsecutionOutcome,
  extras: ExtraInvariantProofs,
  claim: InvariantClaimSummary
): InductiveInvariantResult => {
  const extraFields = {
    ...optionalField("actionProperty", extras.actionProperty),
    ...optionalField("deadlock", extras.deadlock),
    ...optionalField("safety", extras.safety),
  };
  if (step === 1) {
    return {
      proof: {
        ...optionalField("actionProofs", cons.actionProofs),
        claim,
        consecution: cons.proof,
        initiation: (baseProofs[0] as BmcStepProof).proof,
        kind: "inductive-invariant",
        ...extraFields,
      },
      proved: true,
    };
  }
  return {
    k: step,
    proof: {
      base: baseProofs,
      claim,
      consecution: cons.proof,
      k: step,
      kind: "k-induction",
      ...extraFields,
    },
    proved: true,
  };
};

const runKInductionLoop = (
  env: InvariantEnv,
  maxK: number
): Effect.Effect<
  InductiveInvariantResult,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const acc: BaseAccumulator = {
      basePremises: [],
      baseProofs: [],
      baseStates: [],
      baseVarNames: [],
    };
    let lastCons: ConsecutionOutcome = { proved: false };

    for (let step = 1; step <= maxK; step += 1) {
      const idx = step - 1;
      const base = yield* extendBaseCase(acc, idx, env);
      if (!base.proved) {
        return {
          counterexample: base.counterexample,
          ...optionalField("depth", idx > 0 ? idx : undefined),
          ...optionalField("failedInvariant", base.failedInvariant),
          phase: "initiation",
          proved: false,
        };
      }
      const cons = yield* checkKConsecution(env, step);
      if (!cons.proved) {
        lastCons = cons;
        continue;
      }
      const extraCheck = yield* checkExtraInvariantObligations(env);
      if (!extraCheck.ok) {
        return {
          counterexample: extraCheck.counterexample,
          phase: extraCheck.phase,
          proved: false,
        };
      }
      return buildInvariantProofResult(
        step,
        acc.baseProofs,
        cons,
        extraCheck.extras,
        makeClaimSummary(env, step)
      );
    }

    return {
      counterexample: lastCons.counterexample,
      ...optionalField("failedAction", lastCons.failedAction),
      ...optionalField("failedInvariant", lastCons.failedInvariant),
      ...optionalField("k", maxK > 1 ? maxK : undefined),
      phase: "consecution",
      proved: false,
    };
  });

const finalizeStrengthenedProof = (
  env: InvariantEnv,
  s0: SymbolicState,
  initFormula: unknown,
  inv0: unknown,
  nextInv0: unknown,
  consecutionProof: unknown,
  lemmas: readonly PdrLemma[]
): Effect.Effect<
  InductiveInvariantResult | undefined,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const initRes = yield* dischargeObligation(
      env.model,
      s0.varNames,
      [...s0.guards, initFormula],
      nextInv0
    );
    if (!initRes.proved) {
      return undefined;
    }
    const extraCheck = yield* checkExtraInvariantObligations(env, {
      inv0: nextInv0,
      s0,
    });
    if (!extraCheck.ok) {
      return undefined;
    }
    let safetyProof = extraCheck.extras.safety;
    if (safetyProof === undefined) {
      const selfSafety = yield* dischargeObligation(
        env.model,
        s0.varNames,
        [...s0.guards, nextInv0],
        inv0
      );
      if (!selfSafety.proved) {
        return undefined;
      }
      safetyProof = selfSafety.proof;
    }
    return {
      proof: {
        ...optionalField("actionProperty", extraCheck.extras.actionProperty),
        claim: makeClaimSummary(env, 1),
        consecution: consecutionProof,
        ...optionalField("deadlock", extraCheck.extras.deadlock),
        initiation: initRes.proof,
        kind: "inductive-invariant" as const,
        safety: safetyProof,
      },
      proved: true,
      strengthened: lemmas.map((l) => l.label),
    };
  });

const tryStrengthenInvariant = (
  env: InvariantEnv & { readonly varsSpec: Record<string, unknown> },
  initialCe: unknown
): Effect.Effect<
  InductiveInvariantResult | undefined,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const { fns, model, varsSpec } = env;
    const s0 = buildSymbolicState("s", varsSpec);
    const s1 = buildSymbolicState("s_next", varsSpec);
    const initFormula = yield* evalSymbolicFormula(
      fns.initFn,
      [s0.state],
      "proof/invariant init"
    );
    const nextFormula = yield* evalTransitionFormula(
      fns.trans,
      s0.state,
      s1.state,
      "proof/invariant next"
    );
    const inv0 = yield* evalInvariantFormula(
      fns.inv,
      s0.state,
      "proof/invariant invariant"
    );
    const inv1 = yield* evalInvariantFormula(
      fns.inv,
      s1.state,
      "proof/invariant invariant"
    );
    const pdr = yield* runPdrStrengthening({
      decodeState: (w, prefix) => decodeWitnessState(w, prefix, varsSpec),
      discharge: dischargeObligation,
      fields: Object.keys(varsSpec),
      initFormula,
      initialCti: isPlainObject(initialCe) ? initialCe.from : initialCe,
      inv0,
      inv1,
      model,
      nextFormula,
      s0,
      s1,
    });
    if (pdr === undefined) {
      return undefined;
    }
    const nextInv0 = conjoinPdrLemmas(
      inv0,
      s0.state as Record<string, LogicVariable>,
      pdr.lemmas
    );
    return yield* finalizeStrengthenedProof(
      env,
      s0,
      initFormula,
      inv0,
      nextInv0,
      pdr.consecutionProof,
      pdr.lemmas
    );
  });

/**
 * Proves a TLAPS-style inductive invariant (with optional named `actions` /
 * named `invariant` attribution, `k`-induction, IC3/PDR + Farkas strengthening,
 * two-state `actionProperty`, and `deadlockFree` / `enabled`).
 */
export const proveInductiveInvariant = (
  database: LogicDatabase,
  spec: unknown
): Effect.Effect<
  InductiveInvariantResult,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    if (!isPlainObject(spec)) {
      return yield* optionsObjectError("proof/invariant", spec);
    }
    const varsSpec = yield* validateVarsSpec(spec, "proof/invariant");
    const initFn = yield* requireFunctionField(spec, "init", "proof/invariant");
    const trans = yield* parseTransitionSpec(spec, "proof/invariant");
    const inv = yield* parseInvariantSpec(spec, "proof/invariant");
    const propFn = yield* optionalFunctionField(
      spec,
      "property",
      "proof/invariant"
    );
    const actionPropFn = yield* optionalFunctionField(
      spec,
      "actionProperty",
      "proof/invariant"
    );
    const enabledFn = yield* optionalFunctionField(
      spec,
      "enabled",
      "proof/invariant"
    );
    const maxK = yield* readBoundedInt(
      spec,
      "k",
      "proof/invariant",
      1,
      MAX_INDUCTION_K,
      1
    );
    const env: InvariantEnv = {
      fns: { actionPropFn, enabledFn, initFn, inv, propFn, trans },
      model: new Model(database.facts, database.rules),
      varsSpec,
    };
    const result = yield* runKInductionLoop(env, maxK);
    if (
      !result.proved &&
      result.phase === "consecution" &&
      spec.strengthen === true &&
      isPlainObject(varsSpec)
    ) {
      const strengthened = yield* tryStrengthenInvariant(
        { ...env, varsSpec },
        result.counterexample
      );
      if (strengthened !== undefined) {
        return strengthened;
      }
    }
    return result;
  });

interface BmcStepEnv {
  readonly actionPropFn: unknown | undefined;
  readonly enabledFn: unknown | undefined;
  readonly model: Model;
  readonly premises: readonly unknown[];
  readonly states: readonly SymbolicState[];
  readonly traceInvFn: unknown | undefined;
  readonly varNames: readonly string[];
  readonly varsSpec: unknown;
}

const checkBmcExtraStep = (
  env: BmcStepEnv,
  k: number
): Effect.Effect<
  | {
      readonly actionProperty?: unknown;
      readonly deadlock?: unknown;
      readonly ok: true;
      readonly traceInvariant?: unknown;
    }
  | {
      readonly ok: false;
      readonly phase: "action-property" | "deadlock" | "trace-invariant";
      readonly trace: readonly unknown[];
    },
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const out: {
      actionProperty?: unknown;
      deadlock?: unknown;
      traceInvariant?: unknown;
    } = {};
    const { model, premises, states, varNames, varsSpec } = env;
    const checks: readonly (readonly [
      unknown,
      readonly unknown[],
      string,
      "action-property" | "deadlock" | "trace-invariant",
      "actionProperty" | "deadlock" | "traceInvariant",
    ])[] = [
      [
        k > 0 ? env.actionPropFn : undefined,
        k > 0
          ? [
              (states[k - 1] as SymbolicState).state,
              (states[k] as SymbolicState).state,
            ]
          : [],
        "proof/bmc actionProperty",
        "action-property",
        "actionProperty",
      ],
      [
        env.traceInvFn,
        [states.map((s) => s.state)],
        "proof/bmc traceInvariant",
        "trace-invariant",
        "traceInvariant",
      ],
      [
        env.enabledFn,
        [(states[k] as SymbolicState).state],
        "proof/bmc enabled",
        "deadlock",
        "deadlock",
      ],
    ];
    for (const [fn, args, label, phase, field] of checks) {
      if (fn === undefined) {
        continue;
      }
      const formula = yield* evalSymbolicFormula(fn, args, label);
      const checked = yield* dischargeObligation(
        model,
        varNames,
        premises,
        formula
      );
      if (!checked.proved) {
        return {
          ok: false,
          phase,
          trace: decodeWitnessTrace(
            checked.counterexample,
            states.length,
            (idx) => `s${idx}`,
            varsSpec
          ),
        };
      }
      out[field] = checked.proof;
    }

    return { ...out, ok: true };
  });

/**
 * Apalache-style Symbolic Bounded Model Checking (`proof/bmc`):
 * Unrolls `init` and `next`/`actions` up to `depth`, checking `property(s_k)`,
 * optional two-state `actionProperty(s_{k-1}, s_k)`, `traceInvariant([s_0..s_k])`,
 * and `enabled(s_k)` deadlock freedom.
 */
export const proveBoundedModelCheck = (
  database: LogicDatabase,
  spec: unknown
): Effect.Effect<
  BoundedModelCheckResult,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    if (!isPlainObject(spec)) {
      return yield* optionsObjectError("proof/bmc", spec);
    }
    const varsSpec = yield* validateVarsSpec(spec, "proof/bmc");
    const initFn = yield* requireFunctionField(spec, "init", "proof/bmc");
    const trans = yield* parseTransitionSpec(spec, "proof/bmc");
    const propFn = yield* requireFunctionField(spec, "property", "proof/bmc");
    const actionPropFn = yield* optionalFunctionField(
      spec,
      "actionProperty",
      "proof/bmc"
    );
    const traceInvFn = yield* optionalFunctionField(
      spec,
      "traceInvariant",
      "proof/bmc"
    );
    const enabledFn = yield* optionalFunctionField(
      spec,
      "enabled",
      "proof/bmc"
    );
    const depth = yield* readBoundedInt(
      spec,
      "depth",
      "proof/bmc",
      0,
      MAX_BMC_DEPTH,
      DEFAULT_BMC_DEPTH
    );

    const model = new Model(database.facts, database.rules);
    const states: SymbolicState[] = [];
    const varNames: string[] = [];
    const premises: unknown[] = [];
    const stepProofs: BmcStepProof[] = [];

    for (let k = 0; k <= depth; k += 1) {
      const sk = pushSymbolicState(
        `s${k}`,
        varsSpec,
        states,
        varNames,
        premises
      );
      premises.push(
        k === 0
          ? yield* evalSymbolicFormula(initFn, [sk.state], "proof/bmc init")
          : yield* evalTransitionFormula(
              trans,
              (states[k - 1] as SymbolicState).state,
              sk.state,
              "proof/bmc next"
            )
      );
      const propK = yield* evalSymbolicFormula(
        propFn,
        [sk.state],
        "proof/bmc property"
      );
      const checked = yield* dischargeObligation(
        model,
        varNames,
        premises,
        propK
      );
      if (!checked.proved) {
        return {
          depth: k,
          phase: "property",
          proved: false,
          trace: decodeWitnessTrace(
            checked.counterexample,
            states.length,
            (idx) => `s${idx}`,
            varsSpec
          ),
        };
      }
      const extra = yield* checkBmcExtraStep(
        {
          actionPropFn,
          enabledFn,
          model,
          premises,
          states,
          traceInvFn,
          varNames,
          varsSpec,
        },
        k
      );
      if (!extra.ok) {
        return {
          depth: k,
          phase: extra.phase,
          proved: false,
          trace: extra.trace,
        };
      }
      stepProofs.push({
        ...optionalField("actionProperty", extra.actionProperty),
        ...optionalField("deadlock", extra.deadlock),
        depth: k,
        proof: checked.proof,
        ...optionalField("traceInvariant", extra.traceInvariant),
      });
    }

    return {
      depth,
      proof: {
        claim: {
          depth,
          hasActionProperty: actionPropFn !== undefined,
          hasDeadlock: enabledFn !== undefined,
          hasTraceInvariant: traceInvFn !== undefined,
          vars: varsFieldList(varsSpec),
        },
        depth,
        kind: "bmc" as const,
        steps: stepProofs,
      },
      proved: true,
    };
  });
