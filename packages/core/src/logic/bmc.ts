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

export interface InductiveInvariantResult {
  readonly counterexample?: unknown;
  readonly phase?: "consecution" | "initiation" | "safety";
  readonly proof?: {
    readonly consecution: unknown;
    readonly initiation: unknown;
    readonly kind: "inductive-invariant";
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

/**
 * Proves a TLAPS-style inductive invariant over a symbolic state machine:
 *   1. Initiation:   vars(s) ∧ init(s) ⇒ invariant(s)
 *   2. Consecution:  vars(s) ∧ vars(s') ∧ invariant(s) ∧ next(s, s') ⇒ invariant(s')
 *   3. Safety (opt): vars(s) ∧ invariant(s) ⇒ property(s)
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

    const model = new Model(database.facts, database.rules);
    const s0 = buildSymbolicState("s", varsSpec);
    const s1 = buildSymbolicState("s_next", varsSpec);

    const initFormula = yield* evalSymbolicFormula(
      initFn,
      [s0.state],
      "proof/invariant init"
    );
    const inv0 = yield* evalSymbolicFormula(
      invFn,
      [s0.state],
      "proof/invariant invariant"
    );
    const initiation = yield* dischargeObligation(
      model,
      s0.varNames,
      [...s0.guards, initFormula],
      inv0
    );
    if (!initiation.proved) {
      return {
        counterexample: decodeWitnessState(
          initiation.counterexample,
          "s",
          varsSpec
        ),
        phase: "initiation" as const,
        proved: false,
      };
    }

    const nextFormula = yield* evalSymbolicFormula(
      nextFn,
      [s0.state, s1.state],
      "proof/invariant next"
    );
    const inv1 = yield* evalSymbolicFormula(
      invFn,
      [s1.state],
      "proof/invariant invariant"
    );
    const consecution = yield* dischargeObligation(
      model,
      [...s0.varNames, ...s1.varNames],
      [...s0.guards, ...s1.guards, inv0, nextFormula],
      inv1
    );
    if (!consecution.proved) {
      return {
        counterexample: {
          from: decodeWitnessState(consecution.counterexample, "s", varsSpec),
          to: decodeWitnessState(
            consecution.counterexample,
            "s_next",
            varsSpec
          ),
        },
        phase: "consecution" as const,
        proved: false,
      };
    }

    let safetyProof: unknown;
    if (propFn !== undefined) {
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
          phase: "safety" as const,
          proved: false,
        };
      }
      safetyProof = safety.proof;
    }

    return {
      proof: {
        consecution: consecution.proof,
        initiation: initiation.proof,
        kind: "inductive-invariant" as const,
        ...(safetyProof === undefined ? {} : { safety: safetyProof }),
      },
      proved: true,
    };
  });

const readBmcDepth = (
  spec: Record<string, unknown>
): Effect.Effect<number, EvaluationError> => {
  const raw = spec.depth;
  if (raw === undefined) {
    return Effect.succeed(DEFAULT_BMC_DEPTH);
  }
  if (
    typeof raw !== "number" ||
    !Number.isInteger(raw) ||
    raw < 0 ||
    raw > MAX_BMC_DEPTH
  ) {
    return logicError(
      `proof/bmc expects "depth" to be an integer between 0 and ${MAX_BMC_DEPTH}, but found ${show(raw)}.`
    );
  }
  return Effect.succeed(raw);
};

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
    const depth = yield* readBmcDepth(spec);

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
