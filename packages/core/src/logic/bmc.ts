/**
 * Symbolic Inductive Invariant Verification (`proof/invariant`, TLAPS-style)
 * and Symbolic Bounded Model Checking (`proof/bmc`, Apalache-style) over
 * Lion's exact SMT / LIA / LRA / EUF solver (`proveGoal`).
 *
 * Unlike explicit-state exploration, both procedures operate symbolically over
 * arbitrary (including unbounded integer/rational) state spaces by evaluating
 * Lion transition lambdas in `writing(...)` mode on fresh `LogicVariable`s and
 * discharging every verification condition with kernel-checkable certificates.
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { writing } from "@/evaluation/asking";
import { apply } from "@/evaluation/special-forms/function";
import type { LogicDatabase } from "@/logic/database";
import { Model } from "@/logic/model";
import { proveGoal } from "@/logic/proof";
import { logicFormToSmtExpr, solveSmt } from "@/logic/smt";
import {
  isGoal,
  isPlainObject,
  LogicForm,
  LogicVariable,
  show,
} from "@/logic/terms";
import type { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

const optionsObjectError = (caller: string, value: unknown) =>
  logicError(`${caller} expects an options object, but found ${show(value)}.`);
const DEFAULT_BMC_DEPTH = 5;
const MAX_BMC_DEPTH = 32;
const MAX_INDUCTION_K = 16;

export interface InductiveInvariantResult {
  readonly counterexample?: unknown;
  readonly depth?: number;
  readonly k?: number;
  readonly phase?: "consecution" | "initiation" | "safety";
  readonly proof?:
    | {
        readonly consecution: unknown;
        readonly initiation: unknown;
        readonly kind: "inductive-invariant";
        readonly safety?: unknown;
      }
    | {
        readonly base: readonly BmcStepProof[];
        readonly consecution: unknown;
        readonly k: number;
        readonly kind: "k-induction";
        readonly safety?: unknown;
      };
  readonly proved: boolean;
}

export interface BmcStepProof {
  readonly depth: number;
  readonly proof: unknown;
}

export interface BoundedModelCheckResult {
  readonly depth: number;
  readonly proof?: {
    readonly depth: number;
    readonly kind: "bmc";
    readonly steps: readonly BmcStepProof[];
  };
  readonly proved: boolean;
  readonly trace?: readonly unknown[];
}

interface SymbolicState {
  readonly guards: readonly LogicForm[];
  readonly state: unknown;
  readonly varNames: readonly string[];
}

const buildSymbolicState = (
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

const decodeWitnessState = (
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

const evalSymbolicFormula = (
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

const requireFunctionField = (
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

const validateVarsSpec = (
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

const dischargeObligation = (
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
      return {
        ...(res.proof === undefined ? {} : { proof: res.proof }),
        proved: true,
      };
    }
    // Fallback to DPLL(T) SMT for nonlinear polynomial SOS or complex boolean+EUF VCs
    const smtFormula = logicFormToSmtExpr(body);
    const smtRes = yield* solveSmt(smtFormula).pipe(
      Effect.catch(() => Effect.succeed(undefined))
    );
    if (
      smtRes !== undefined &&
      !smtRes.satisfiable &&
      smtRes.proof !== undefined
    ) {
      return { proof: smtRes.proof, proved: true };
    }
    const counterexample = res.counterexample ?? smtRes?.model;
    return {
      ...(counterexample === undefined ? {} : { counterexample }),
      ...(res.proof === undefined ? {} : { proof: res.proof }),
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
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < min ||
    raw > max
  ) {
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

const checkKConsecution = (
  model: Model,
  varsSpec: unknown,
  nextFn: unknown,
  invFn: unknown,
  k: number
): Effect.Effect<
  {
    readonly counterexample?: unknown;
    readonly proof?: unknown;
    readonly proved: boolean;
  },
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const states: SymbolicState[] = [];
    const varNames: string[] = [];
    const premises: unknown[] = [];
    for (let i = 0; i <= k; i += 1) {
      const si = buildSymbolicState(consecutionPrefix(k, i), varsSpec);
      states.push(si);
      varNames.push(...si.varNames);
      premises.push(...si.guards);
    }
    for (let i = 0; i < k; i += 1) {
      const cur = states[i] as SymbolicState;
      const nxt = states[i + 1] as SymbolicState;
      premises.push(
        yield* evalSymbolicFormula(
          invFn,
          [cur.state],
          "proof/invariant invariant"
        ),
        yield* evalSymbolicFormula(
          nextFn,
          [cur.state, nxt.state],
          "proof/invariant next"
        )
      );
    }
    const last = states[k] as SymbolicState;
    const invLast = yield* evalSymbolicFormula(
      invFn,
      [last.state],
      "proof/invariant invariant"
    );
    const res = yield* dischargeObligation(model, varNames, premises, invLast);
    if (res.proved) {
      return { proof: res.proof, proved: true };
    }
    if (k === 1) {
      return {
        counterexample: {
          from: decodeWitnessState(res.counterexample, "s", varsSpec),
          to: decodeWitnessState(res.counterexample, "s_next", varsSpec),
        },
        proved: false,
      };
    }
    return {
      counterexample: {
        states: states.map((_, idx) =>
          decodeWitnessState(res.counterexample, `k${idx}`, varsSpec)
        ),
      },
      proved: false,
    };
  });

const checkSafetyImplication = (
  model: Model,
  varsSpec: unknown,
  invFn: unknown,
  propFn: unknown | undefined
): Effect.Effect<
  {
    readonly counterexample?: unknown;
    readonly proof?: unknown;
    readonly proved: boolean;
  },
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    if (propFn === undefined) {
      return { proved: true };
    }
    const s0 = buildSymbolicState("s", varsSpec);
    const inv0 = yield* evalSymbolicFormula(
      invFn,
      [s0.state],
      "proof/invariant invariant"
    );
    const prop0 = yield* evalSymbolicFormula(
      propFn,
      [s0.state],
      "proof/invariant property"
    );
    const safety = yield* dischargeObligation(
      model,
      s0.varNames,
      [...s0.guards, inv0],
      prop0
    );
    if (!safety.proved) {
      return {
        counterexample: decodeWitnessState(
          safety.counterexample,
          "s",
          varsSpec
        ),
        proved: false,
      };
    }
    return { proof: safety.proof, proved: true };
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
  model: Model,
  varsSpec: unknown,
  initFn: unknown,
  nextFn: unknown,
  invFn: unknown
): Effect.Effect<
  { readonly counterexample?: unknown; readonly proved: boolean },
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const prefix = idx === 0 ? "s" : `s${idx}`;
    const si = buildSymbolicState(prefix, varsSpec);
    acc.baseStates.push(si);
    acc.baseVarNames.push(...si.varNames);
    acc.basePremises.push(...si.guards);
    const stepFormula =
      idx === 0
        ? yield* evalSymbolicFormula(initFn, [si.state], "proof/invariant init")
        : yield* evalSymbolicFormula(
            nextFn,
            [(acc.baseStates[idx - 1] as SymbolicState).state, si.state],
            "proof/invariant next"
          );
    acc.basePremises.push(stepFormula);
    const invI = yield* evalSymbolicFormula(
      invFn,
      [si.state],
      "proof/invariant invariant"
    );
    const baseRes = yield* dischargeObligation(
      model,
      acc.baseVarNames,
      acc.basePremises,
      invI
    );
    if (!baseRes.proved) {
      const ce =
        idx === 0
          ? decodeWitnessState(baseRes.counterexample, "s", varsSpec)
          : acc.baseStates.map((_, j) =>
              decodeWitnessState(
                baseRes.counterexample,
                j === 0 ? "s" : `s${j}`,
                varsSpec
              )
            );
      return { counterexample: ce, proved: false };
    }
    acc.baseProofs.push({ depth: idx, proof: baseRes.proof });
    return { proved: true };
  });

const buildInvariantProofResult = (
  step: number,
  baseProofs: readonly BmcStepProof[],
  consecutionProof: unknown,
  safetyProof: unknown
): InductiveInvariantResult => {
  const safety = safetyProof === undefined ? {} : { safety: safetyProof };
  if (step === 1) {
    return {
      proof: {
        consecution: consecutionProof,
        initiation: (baseProofs[0] as BmcStepProof).proof,
        kind: "inductive-invariant",
        ...safety,
      },
      proved: true,
    };
  }
  return {
    k: step,
    proof: {
      base: baseProofs,
      consecution: consecutionProof,
      k: step,
      kind: "k-induction",
      ...safety,
    },
    proved: true,
  };
};

interface InvariantFns {
  readonly initFn: unknown;
  readonly invFn: unknown;
  readonly nextFn: unknown;
  readonly propFn: unknown | undefined;
}

const runKInductionLoop = (
  model: Model,
  varsSpec: unknown,
  fns: InvariantFns,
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
    let lastConsecutionCe: unknown;

    for (let step = 1; step <= maxK; step += 1) {
      const idx = step - 1;
      const base = yield* extendBaseCase(
        acc,
        idx,
        model,
        varsSpec,
        fns.initFn,
        fns.nextFn,
        fns.invFn
      );
      if (!base.proved) {
        return {
          counterexample: base.counterexample,
          ...(idx > 0 ? { depth: idx } : {}),
          phase: "initiation" as const,
          proved: false,
        };
      }
      const cons = yield* checkKConsecution(
        model,
        varsSpec,
        fns.nextFn,
        fns.invFn,
        step
      );
      if (!cons.proved) {
        lastConsecutionCe = cons.counterexample;
        continue;
      }
      const safety = yield* checkSafetyImplication(
        model,
        varsSpec,
        fns.invFn,
        fns.propFn
      );
      if (!safety.proved) {
        return {
          counterexample: safety.counterexample,
          phase: "safety" as const,
          proved: false,
        };
      }
      return buildInvariantProofResult(
        step,
        acc.baseProofs,
        cons.proof,
        safety.proof
      );
    }

    return {
      counterexample: lastConsecutionCe,
      ...(maxK > 1 ? { k: maxK } : {}),
      phase: "consecution" as const,
      proved: false,
    };
  });

/**
 * Proves a TLAPS-style inductive invariant (or automated k-induction when `k > 1`)
 * over a symbolic state machine:
 *   1. Base cases (0..k-1): init(s_0) ∧ next(s_0,s_1) ∧ … ⇒ invariant(s_j)
 *   2. k-Consecution:       invariant(s_0) ∧ next(s_0,s_1) ∧ … ∧ invariant(s_{k-1}) ∧ next(s_{k-1},s_k) ⇒ invariant(s_k)
 *   3. Safety (opt):        vars(s) ∧ invariant(s) ⇒ property(s)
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
    const nextFn = yield* requireFunctionField(spec, "next", "proof/invariant");
    const invFn = yield* requireFunctionField(
      spec,
      "invariant",
      "proof/invariant"
    );
    const propFn =
      spec.property === undefined
        ? undefined
        : yield* requireFunctionField(spec, "property", "proof/invariant");
    const maxK = yield* readBoundedInt(
      spec,
      "k",
      "proof/invariant",
      1,
      MAX_INDUCTION_K,
      1
    );
    return yield* runKInductionLoop(
      new Model(database.facts, database.rules),
      varsSpec,
      { initFn, invFn, nextFn, propFn },
      maxK
    );
  });

/**
 * Apalache-style Symbolic Bounded Model Checking (`proof/bmc`):
 * Unrolls `init(s_0) ∧ next(s_0, s_1) ∧ … ∧ next(s_{k-1}, s_k) ⇒ property(s_k)`
 * for each depth `k = 0..depth` via Lion's symbolic solver, returning either a
 * concrete symbolic counterexample trace or a kernel-verifiable `bmc` proof.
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
    const nextFn = yield* requireFunctionField(spec, "next", "proof/bmc");
    const propFn = yield* requireFunctionField(spec, "property", "proof/bmc");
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
      const sk = buildSymbolicState(`s${k}`, varsSpec);
      states.push(sk);
      varNames.push(...sk.varNames);
      premises.push(...sk.guards);
      if (k === 0) {
        premises.push(
          yield* evalSymbolicFormula(initFn, [sk.state], "proof/bmc init")
        );
      } else {
        const prev = states[k - 1] as SymbolicState;
        premises.push(
          yield* evalSymbolicFormula(
            nextFn,
            [prev.state, sk.state],
            "proof/bmc next"
          )
        );
      }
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
        const trace = states.map((_, idx) =>
          decodeWitnessState(checked.counterexample, `s${idx}`, varsSpec)
        );
        return { depth: k, proved: false, trace };
      }
      stepProofs.push({ depth: k, proof: checked.proof });
    }

    return {
      depth,
      proof: {
        depth,
        kind: "bmc" as const,
        steps: stepProofs,
      },
      proved: true,
    };
  });
