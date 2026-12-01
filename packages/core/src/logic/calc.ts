// Generated from specs/calc.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Lean-style structured equational and inequality reasoning chains (`proof/calc`). Verifies a chain step by step using `proof/smt` or `proof/simp`, tracks the composed transitive relation, reports the exact failing step index, and emits a kernel-verifiable `calc` certificate.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] buildCalcCertificate tags every certificate with kind 'calc' and preserves start, end, op, and steps (proved: true, proof/valid?: true)
 */

import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { checkCalcCertificate as checkCalcKernel } from "@/logic/calc-kernel";
import {
  type CalcOp,
  composeCalcOp,
  isValidCalcOp,
  negateCalcOp,
} from "@/logic/calc-ops";
import { runSimplifier } from "@/logic/simp";
import { solveSmt } from "@/logic/smt";
import { isPlainObject, show } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export type { CalcOp } from "@/logic/calc-ops";

export interface CalcStepCertificate {
  readonly from: unknown;
  readonly op: CalcOp;
  readonly proof: unknown;
  readonly to: unknown;
}

export interface CalcCertificate {
  readonly end: unknown;
  readonly kind: "calc";
  readonly op: CalcOp;
  readonly start: unknown;
  readonly steps: readonly CalcStepCertificate[];
}

export interface CalcResult {
  readonly counterexample?: unknown;
  readonly end?: unknown;
  readonly failedStep?: number;
  readonly from?: unknown;
  readonly op?: CalcOp;
  readonly proof?: CalcCertificate;
  readonly proved: boolean;
  readonly start?: unknown;
  readonly to?: unknown;
}

interface ParsedStep {
  readonly by: unknown;
  readonly op: CalcOp;
  readonly to: unknown;
}

/** Small trusted kernel checker for `calc` proof certificates (verified & extracted from specs/calc-kernel.lion.json). */
export const checkCalcCertificate = checkCalcKernel;

/** Constructs a canonical `calc` certificate record from verified chain endpoints and steps. */
const buildCalcCertificate = (
  start: unknown,
  end: unknown,
  op: CalcOp,
  steps: readonly CalcStepCertificate[]
): CalcCertificate => ({ end, kind: "calc", op, start, steps });

/** Parses and validates the `steps` array of a `proof/calc` specification. */
const parseCalcSteps = (
  raw: unknown
): Effect.Effect<readonly ParsedStep[], EvaluationError> => {
  if (!Array.isArray(raw) || raw.length === 0) {
    return logicError(
      `proof/calc expects "steps" to be a non-empty list of step objects, but found ${show(raw)}.`
    );
  }
  const out: ParsedStep[] = [];
  for (const item of raw) {
    if (!(isPlainObject(item) && "to" in item)) {
      return logicError(
        `proof/calc expects "steps" to be a non-empty list of step objects, but found ${show(raw)}.`
      );
    }
    const op = item.op === undefined ? "=" : item.op;
    if (!isValidCalcOp(op)) {
      return logicError(`proof/calc unsupported step operator ${show(op)}.`);
    }
    out.push({ by: item.by, op, to: item.to });
  }
  return Effect.succeed(out);
};

/** Verifies a single equational `proof/calc` step via `runSimplifier`. */
const verifyCalcSimpStep = (
  from: unknown,
  step: ParsedStep,
  assumptions: readonly unknown[],
  by: Record<string, unknown>
): Effect.Effect<
  { readonly proof?: unknown; readonly proved: boolean },
  EvaluationError
> => {
  if (step.op !== "=") {
    return Effect.succeed({ proved: false });
  }
  return Effect.map(
    runSimplifier({
      ...(assumptions.length > 0 ? { assumptions } : {}),
      ...(by.maxSteps === undefined ? {} : { maxSteps: by.maxSteps }),
      rules: by.simp,
      target: step.to,
      term: from,
    }),
    (simpRes) =>
      simpRes.proved === true
        ? { proof: simpRes.proof, proved: true }
        : { proved: false }
  );
};

/** Verifies one step of a `proof/calc` chain using either `simp` or `proof/smt`. */
const verifyCalcStep = (
  from: unknown,
  step: ParsedStep,
  assumptions: readonly unknown[],
  vars: unknown
): Effect.Effect<
  {
    readonly counterexample?: unknown;
    readonly proof?: unknown;
    readonly proved: boolean;
  },
  EvaluationError
> => {
  if (isPlainObject(step.by) && "simp" in step.by) {
    return verifyCalcSimpStep(from, step, assumptions, step.by);
  }
  const negated = [negateCalcOp(step.op), from, step.to];
  const formula =
    assumptions.length > 0 ? ["and", ...assumptions, negated] : negated;
  const smtInput = vars === undefined ? formula : { formula, vars };
  return Effect.map(solveSmt(smtInput), (smtRes) => {
    if (!smtRes.satisfiable && smtRes.proof !== undefined) {
      return { proof: smtRes.proof, proved: true };
    }
    return {
      ...(smtRes.model === undefined ? {} : { counterexample: smtRes.model }),
      proved: false,
    };
  });
};

/** Evaluates `proof/calc`: verifies a transitive chain of equalities/inequalities and produces a kernel-verifiable `calc` certificate. */
export const runCalcProof = (
  spec: unknown
): Effect.Effect<CalcResult, EvaluationError> =>
  Effect.gen(function* () {
    if (!isPlainObject(spec)) {
      return yield* logicError(
        `proof/calc expects an options object, but found ${show(spec)}.`
      );
    }
    if (!("start" in spec)) {
      return yield* logicError('proof/calc expects a "start" expression.');
    }
    const steps = yield* parseCalcSteps(spec.steps);
    const assumptions = Array.isArray(spec.assumptions) ? spec.assumptions : [];
    const verifiedSteps: CalcStepCertificate[] = [];
    let current = spec.start;
    let combinedOp: CalcOp = "=";
    for (let i = 0; i < steps.length; i += 1) {
      const step = steps[i] as ParsedStep;
      const nextOp = composeCalcOp(combinedOp, step.op);
      if (nextOp === undefined) {
        return yield* logicError(
          `proof/calc cannot compose operators "${combinedOp}" and "${step.op}".`
        );
      }
      const res = yield* verifyCalcStep(current, step, assumptions, spec.vars);
      if (!res.proved) {
        return {
          ...(res.counterexample === undefined
            ? {}
            : { counterexample: res.counterexample }),
          failedStep: i,
          from: current,
          op: step.op,
          proved: false,
          to: step.to,
        };
      }
      verifiedSteps.push({
        from: current,
        op: step.op,
        proof: res.proof,
        to: step.to,
      });
      current = step.to;
      combinedOp = nextOp;
    }
    const proof: CalcCertificate = buildCalcCertificate(
      spec.start,
      current,
      combinedOp,
      verifiedSteps
    );
    return {
      end: current,
      op: combinedOp,
      proof,
      proved: true,
      start: spec.start,
    };
  });
