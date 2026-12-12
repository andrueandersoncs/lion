import { Effect } from "effect";
import { mustReturn } from "@/errors/evaluation";
import { writing } from "@/evaluation/asking";
import { apply } from "@/evaluation/special-forms/function";
import { proveWithRegisteredProver } from "@/logic/database";
import type { Model } from "@/logic/model";
import { buildSmtInputFromGuards, solveSmt } from "@/logic/smt";
import { forAllGoal, isGoal, LogicForm, optionalField } from "@/logic/terms";
import type { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

export const evalSymbolicFormula = (
  fn: unknown,
  args: readonly unknown[],
  label: string
): Effect.Effect<unknown, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    const value = yield* writing(apply(fn, args));
    if (!isGoal(value)) {
      return yield* mustReturn(label, "goal or boolean", value);
    }
    return value;
  });

export const combineForm = (
  op: "and" | "or",
  parts: readonly unknown[]
): unknown => (parts.length === 1 ? parts[0] : new LogicForm(op, parts));

const completeSmtCounterexample = (
  model: Readonly<Record<string, unknown>> | undefined,
  varNames: readonly string[]
): Record<string, unknown> | undefined => {
  if (model === undefined) {
    return undefined;
  }
  const out: Record<string, unknown> = { ...model };
  for (const v of varNames) {
    if (!Object.hasOwn(out, v)) {
      out[v] = 0;
    }
  }
  return out;
};

/** Checks whether a conjunction of symbolic premises is satisfiable (non-vacuous) and returns a concrete witness when found. */
export const checkPremiseSatisfiable = (
  model: Model,
  varNames: readonly string[],
  premises: readonly unknown[]
): Effect.Effect<
  | { readonly satisfiable: false }
  | { readonly satisfiable: true; readonly witness?: Record<string, unknown> },
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const body = combineForm("and", premises);
    if (body === false) {
      return { satisfiable: false } as const;
    }
    const { exactPureSmt, smtInput } = buildSmtInputFromGuards(body, premises);
    const smtRes = yield* solveSmt(smtInput).pipe(
      Effect.catch(() => Effect.succeed(undefined))
    );
    if (exactPureSmt && smtRes !== undefined && smtRes.satisfiable === true) {
      return {
        satisfiable: true,
        ...optionalField(
          "witness",
          completeSmtCounterexample(smtRes.model, varNames)
        ),
      } as const;
    }
    if (
      exactPureSmt &&
      smtRes !== undefined &&
      !smtRes.satisfiable &&
      smtRes.proof !== undefined
    ) {
      return { satisfiable: false } as const;
    }
    const existGoal =
      varNames.length > 0 ? new LogicForm("exists", [varNames, body]) : body;
    const res = (yield* proveWithRegisteredProver(model, existGoal).pipe(
      Effect.catch(() => Effect.succeed({ proved: undefined }))
    )) as {
      readonly example?: Record<string, unknown>;
      readonly proved?: boolean;
    };
    if (res.proved === false) {
      return { satisfiable: false } as const;
    }
    return {
      satisfiable: true,
      ...optionalField(
        "witness",
        res.example ?? completeSmtCounterexample(smtRes?.model, varNames)
      ),
    } as const;
  });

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
  const goal = forAllGoal(varNames, premises, conclusion);
  const body = (goal.parts[0] as LogicForm).parts[1] as LogicForm;
  const { exactPureSmt, smtInput } = buildSmtInputFromGuards(body, premises);
  return Effect.gen(function* () {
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
    if (exactPureSmt && smtRes !== undefined && smtRes.satisfiable === true) {
      return {
        ...optionalField(
          "counterexample",
          completeSmtCounterexample(smtRes.model, varNames)
        ),
        proved: false,
      };
    }
    const res = (yield* proveWithRegisteredProver(model, goal).pipe(
      Effect.catch(() =>
        Effect.succeed({
          counterexample: undefined,
          proof: undefined,
          proved: false,
        })
      )
    )) as {
      readonly counterexample?: unknown;
      readonly proof?: unknown;
      readonly proved?: boolean;
    };
    if (res.proved === true) {
      return { ...optionalField("proof", res.proof), proved: true };
    }
    return {
      ...optionalField(
        "counterexample",
        res.counterexample ?? completeSmtCounterexample(smtRes?.model, varNames)
      ),
      ...optionalField("proof", res.proof),
      proved: false,
    };
  });
};
