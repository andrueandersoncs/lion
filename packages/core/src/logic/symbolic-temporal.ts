/**
 * Symbolic temporal safety and liveness proving via inductive invariants, well-founded ranking functions, and certificate verification.
 */

import { Effect } from "effect";
import { writing } from "@/evaluation/asking";
import { apply } from "@/evaluation/special-forms/function";
import type { LogicDatabase } from "@/logic/database";
import { Model } from "@/logic/model";
import { numCall, type PdrOps, resolveNumericOps } from "@/logic/pdr";
import {
  checkPremiseSatisfiable,
  combineForm,
  dischargeObligation,
  evalSymbolicFormula,
} from "@/logic/symbolic-obligations";
import { checkSymbolicLivenessCertificate as checkSymbolicLivenessKernel } from "@/logic/temporal-kernel";
import { isPlainObject, LogicForm, optionalField } from "@/logic/terms";
import {
  buildSymbolicState,
  decodeWitnessPair,
  decodeWitnessState,
  optionalFunctionField,
  proofSpecError,
  requireFunctionField,
  validateVarsSpec,
} from "@/logic/transition-spec";
import type { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

export interface SymbolicLivenessCertificate {
  readonly decrease: unknown;
  readonly enabled?: unknown;
  readonly kind: "symbolic-liveness";
  readonly nonIncrease: unknown;
  readonly nonNeg: unknown;
  readonly proved: true;
  readonly rankArity: number;
}

export interface SymbolicRefinementCertificate {
  readonly consecution: unknown;
  readonly initiation: unknown;
  readonly kind: "refinement";
  readonly mode: "symbolic";
  readonly proved: true;
  readonly refines: true;
}

export type SymbolicLivenessResult =
  | (SymbolicLivenessCertificate & { readonly holds: true })
  | {
      readonly counterexample?: unknown;
      readonly holds: false;
      readonly kind: "symbolic-liveness";
      readonly phase: "decrease" | "enabled" | "non-increase" | "non-neg";
      readonly proved: false;
      readonly vacuous?: boolean;
    };

export type SymbolicRefinementResult =
  | SymbolicRefinementCertificate
  | {
      readonly counterexample?: unknown;
      readonly kind: "refinement";
      readonly mode: "symbolic";
      readonly phase: "consecution" | "initiation";
      readonly proved: false;
      readonly refines: false;
      readonly vacuous?: boolean;
    };

const evalVariantTerms = (
  variantSpec: unknown,
  state: unknown
): Effect.Effect<readonly unknown[], EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    const fns = Array.isArray(variantSpec) ? variantSpec : [variantSpec];
    if (fns.length === 0 || !fns.every((f) => typeof f === "function")) {
      return yield* proofSpecError(
        "proof/liveness",
        "variant",
        "ranking function"
      );
    }
    const out: unknown[] = [];
    for (const fn of fns) {
      out.push(yield* writing(apply(fn, [state])));
    }
    return out;
  });

const lexCompare = (
  nextVals: readonly unknown[],
  curVals: readonly unknown[],
  strict: boolean,
  ops: PdrOps
): unknown =>
  combineForm(
    "or",
    nextVals.map((nextVal, i) => {
      const eqPrefix = nextVals
        .slice(0, i)
        .map((v, j) => new LogicForm("=", [v, curVals[j]]));
      const op = !strict && i === nextVals.length - 1 ? "lte" : "lt";
      return combineForm("and", [
        ...eqPrefix,
        numCall(ops, op, nextVal, curVals[i]),
      ]);
    })
  );

const nonNegFormula = (vals: readonly unknown[], ops: PdrOps): unknown =>
  combineForm(
    "and",
    vals.map((v) => numCall(ops, "gte", v, 0))
  );

const livenessFail = (
  phase: "decrease" | "enabled" | "non-increase" | "non-neg",
  counterexample: unknown
): SymbolicLivenessResult => ({
  counterexample,
  holds: false,
  kind: "symbolic-liveness",
  phase,
  proved: false,
});

export const evalOptionalStateFormula = (
  fn: unknown | undefined,
  state: unknown,
  label: string
): Effect.Effect<unknown, EvaluationError, LionEnvironmentService> =>
  fn === undefined
    ? Effect.succeed(true)
    : evalSymbolicFormula(fn, [state], label);

/** Verifies symbolic unbounded `P ~> Q` liveness using a well-founded numeric or lexicographic ranking function `variant(s)`. */
export const proveSymbolicLiveness = (
  database: LogicDatabase,
  spec: Record<string, unknown>
): Effect.Effect<
  SymbolicLivenessResult,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const varsSpec = yield* validateVarsSpec(spec, "proof/liveness");
    const nextFn = yield* requireFunctionField(spec, "next", "proof/liveness");
    const fairFn =
      (yield* optionalFunctionField(spec, "fairAction", "proof/liveness")) ??
      nextFn;
    const qFn = yield* requireFunctionField(spec, "q", "proof/liveness");
    const pFn = yield* optionalFunctionField(spec, "p", "proof/liveness");
    const invFn = yield* optionalFunctionField(
      spec,
      "invariant",
      "proof/liveness"
    );
    const enabledFn = yield* optionalFunctionField(
      spec,
      "enabled",
      "proof/liveness"
    );
    const ops = yield* resolveNumericOps();
    const model = new Model(database.facts, database.rules);
    const s0 = buildSymbolicState("s", varsSpec);
    const s1 = buildSymbolicState("s_next", varsSpec);
    const inv0 = yield* evalOptionalStateFormula(
      invFn,
      s0.state,
      "proof/liveness invariant"
    );
    const p0 = yield* evalOptionalStateFormula(
      pFn,
      s0.state,
      "proof/liveness p"
    );
    const q0 = yield* evalSymbolicFormula(qFn, [s0.state], "proof/liveness q");
    const notQ0 = new LogicForm("not", [q0]);
    const v0 = yield* evalVariantTerms(spec.variant, s0.state);
    const v1 = yield* evalVariantTerms(spec.variant, s1.state);
    const preSat = yield* checkPremiseSatisfiable(model, s0.varNames, [
      ...s0.guards,
      inv0,
      p0,
    ]);
    if (!preSat.satisfiable) {
      return {
        holds: false,
        kind: "symbolic-liveness",
        phase: "non-neg",
        proved: false,
        vacuous: true,
      };
    }
    const nonNegRes = yield* dischargeObligation(
      model,
      s0.varNames,
      [...s0.guards, inv0, p0, notQ0],
      nonNegFormula(v0, ops)
    );
    if (!nonNegRes.proved) {
      return livenessFail(
        "non-neg",
        decodeWitnessState(nonNegRes.counterexample, "s", varsSpec)
      );
    }
    const nextFormula = yield* evalSymbolicFormula(
      nextFn,
      [s0.state, s1.state],
      "proof/liveness next"
    );
    const pairVars = [...s0.varNames, ...s1.varNames];
    const pairGuards = [...s0.guards, ...s1.guards, inv0, notQ0];
    const nonIncRes = yield* dischargeObligation(
      model,
      pairVars,
      [...pairGuards, nextFormula],
      lexCompare(v1, v0, false, ops)
    );
    if (!nonIncRes.proved) {
      return livenessFail(
        "non-increase",
        decodeWitnessPair(nonIncRes.counterexample, "s", "s_next", varsSpec)
      );
    }
    const fairFormula =
      fairFn === nextFn
        ? nextFormula
        : yield* evalSymbolicFormula(
            fairFn,
            [s0.state, s1.state],
            "proof/liveness fairAction"
          );
    const pendingSat = yield* checkPremiseSatisfiable(model, s0.varNames, [
      ...s0.guards,
      inv0,
      p0,
      notQ0,
    ]);
    if (pendingSat.satisfiable) {
      const fairSat = yield* checkPremiseSatisfiable(model, pairVars, [
        ...pairGuards,
        fairFormula,
      ]);
      if (!fairSat.satisfiable) {
        return {
          holds: false,
          kind: "symbolic-liveness",
          phase: "decrease",
          proved: false,
          vacuous: true,
        };
      }
    }
    const decRes = yield* dischargeObligation(
      model,
      pairVars,
      [...pairGuards, fairFormula],
      lexCompare(v1, v0, true, ops)
    );
    if (!decRes.proved) {
      return livenessFail(
        "decrease",
        decodeWitnessPair(decRes.counterexample, "s", "s_next", varsSpec)
      );
    }
    let enabledProof: unknown;
    if (enabledFn !== undefined) {
      const en0 = yield* evalSymbolicFormula(
        enabledFn,
        [s0.state],
        "proof/liveness enabled"
      );
      const enRes = yield* dischargeObligation(
        model,
        s0.varNames,
        [...s0.guards, inv0, p0, notQ0],
        en0
      );
      if (!enRes.proved) {
        return livenessFail(
          "enabled",
          decodeWitnessState(enRes.counterexample, "s", varsSpec)
        );
      }
      enabledProof = enRes.proof;
    }
    return {
      decrease: decRes.proof,
      ...optionalField("enabled", enabledProof),
      holds: true,
      kind: "symbolic-liveness",
      nonIncrease: nonIncRes.proof,
      nonNeg: nonNegRes.proof,
      proved: true,
      rankArity: v0.length,
    };
  });

const symbolicEqual = (a: unknown, b: unknown): unknown => {
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (
      keysA.length !== keysB.length ||
      keysA.some((k) => !Object.hasOwn(b, k))
    ) {
      return false;
    }
    return combineForm(
      "and",
      keysA.map((k) => symbolicEqual(a[k], b[k]))
    );
  }
  return new LogicForm("=", [a, b]);
};

/** Verifies symbolic unbounded stuttering refinement `Concrete => Abstract` under refinement mapping `map(c) -> a`. */
export const proveSymbolicRefinement = (
  database: LogicDatabase,
  concrete: Record<string, unknown>,
  abstract: Record<string, unknown>,
  mapFn: unknown
): Effect.Effect<
  SymbolicRefinementResult,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const varsSpec = yield* validateVarsSpec(
      concrete,
      "proof/refines concrete"
    );
    const cInitFn = yield* requireFunctionField(
      concrete,
      "init",
      "proof/refines concrete"
    );
    const cNextFn = yield* requireFunctionField(
      concrete,
      "next",
      "proof/refines concrete"
    );
    const cInvFn = yield* optionalFunctionField(
      concrete,
      "invariant",
      "proof/refines concrete"
    );
    const aInitFn = yield* requireFunctionField(
      abstract,
      "init",
      "proof/refines abstract"
    );
    const aNextFn = yield* requireFunctionField(
      abstract,
      "next",
      "proof/refines abstract"
    );
    const model = new Model(database.facts, database.rules);
    const s0 = buildSymbolicState("c", varsSpec);
    const s1 = buildSymbolicState("c_next", varsSpec);
    const a0 = yield* writing(apply(mapFn, [s0.state]));
    const a1 = yield* writing(apply(mapFn, [s1.state]));
    const failRefinement = (
      phase: "consecution" | "initiation",
      counterexample: unknown
    ): SymbolicRefinementResult => ({
      counterexample,
      kind: "refinement",
      mode: "symbolic",
      phase,
      proved: false,
      refines: false,
    });
    const cInit0 = yield* evalSymbolicFormula(
      cInitFn,
      [s0.state],
      "proof/refines concrete.init"
    );
    const initSat = yield* checkPremiseSatisfiable(model, s0.varNames, [
      ...s0.guards,
      cInit0,
    ]);
    if (!initSat.satisfiable) {
      return {
        kind: "refinement",
        mode: "symbolic",
        phase: "initiation",
        proved: false,
        refines: false,
        vacuous: true,
      };
    }
    const aInit0 = yield* evalSymbolicFormula(
      aInitFn,
      [a0],
      "proof/refines abstract.init"
    );
    const initRes = yield* dischargeObligation(
      model,
      s0.varNames,
      [...s0.guards, cInit0],
      aInit0
    );
    if (!initRes.proved) {
      return failRefinement(
        "initiation",
        decodeWitnessState(initRes.counterexample, "c", varsSpec)
      );
    }
    const cInv0 = yield* evalOptionalStateFormula(
      cInvFn,
      s0.state,
      "proof/refines concrete.invariant"
    );
    const cNext = yield* evalSymbolicFormula(
      cNextFn,
      [s0.state, s1.state],
      "proof/refines concrete.next"
    );
    const stepSat = yield* checkPremiseSatisfiable(
      model,
      [...s0.varNames, ...s1.varNames],
      [...s0.guards, ...s1.guards, cInv0, cNext]
    );
    if (!stepSat.satisfiable) {
      return {
        kind: "refinement",
        mode: "symbolic",
        phase: "consecution",
        proved: false,
        refines: false,
        vacuous: true,
      };
    }
    const aNext = yield* evalSymbolicFormula(
      aNextFn,
      [a0, a1],
      "proof/refines abstract.next"
    );
    const stutterOrStep = new LogicForm("or", [symbolicEqual(a0, a1), aNext]);
    const consRes = yield* dischargeObligation(
      model,
      [...s0.varNames, ...s1.varNames],
      [...s0.guards, ...s1.guards, cInv0, cNext],
      stutterOrStep
    );
    if (!consRes.proved) {
      return failRefinement(
        "consecution",
        decodeWitnessPair(consRes.counterexample, "c", "c_next", varsSpec)
      );
    }
    return {
      consecution: consRes.proof,
      initiation: initRes.proof,
      kind: "refinement",
      mode: "symbolic",
      proved: true,
      refines: true,
    };
  });

/** Trusted kernel verifier for `kind: "symbolic-liveness"` certificates. */
export const checkSymbolicLivenessCertificate = checkSymbolicLivenessKernel;
