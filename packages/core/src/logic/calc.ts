/**
 * Lean-style structured equational and inequality reasoning chains (`proof/calc`).
 *
 * Verifies a chain `t_0 op_1 t_1 op_2 t_2 ... op_n t_n` step by step using
 * `proof/smt`, `proof/simp`, or pre-verified certificates, tracks the composed
 * transitive relation (`=`, `<=`, `<`, `>=`, `>`), reports the exact failing
 * step index, and emits a kernel-verifiable `calc` certificate.
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { runSimplifier } from "@/logic/simp";
import { solveSmt } from "@/logic/smt";
import { isPlainObject, sameValue, show } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export type CalcOp = "<" | "<=" | "=" | ">" | ">=";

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

const VALID_OPS = new Set<string>(["=", "<=", "<", ">=", ">"]);

const NEGATE_CALC_OP: Readonly<Record<CalcOp, string>> = {
  "<": ">=",
  "<=": ">",
  "=": "!=",
  ">": "<=",
  ">=": "<",
};

const CALC_COMPOSE_TABLE: Readonly<Record<string, CalcOp>> = {
  "<=:<": "<",
  "<=:<=": "<=",
  "<:<": "<",
  "<:<=": "<",
  ">=:>": ">",
  ">=:>=": ">=",
  ">:>": ">",
  ">:>=": ">",
};

/** Composes two transitive relations, or returns `undefined` if directions clash. */
export const composeCalcOp = (a: CalcOp, b: CalcOp): CalcOp | undefined => {
  if (a === "=") {
    return b;
  }
  if (b === "=") {
    return a;
  }
  return CALC_COMPOSE_TABLE[`${a}:${b}`];
};

interface ParsedStep {
  readonly by: unknown;
  readonly op: CalcOp;
  readonly to: unknown;
}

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
    if (typeof op !== "string" || !VALID_OPS.has(op)) {
      return logicError(`proof/calc unsupported step operator ${show(op)}.`);
    }
    out.push({ by: item.by, op: op as CalcOp, to: item.to });
  }
  return Effect.succeed(out);
};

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
  const negated = [NEGATE_CALC_OP[step.op], from, step.to];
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

/**
 * Evaluates `proof/calc`: verifies a transitive chain of equalities/inequalities
 * and produces a kernel-verifiable `calc` certificate.
 */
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

    const proof: CalcCertificate = {
      end: current,
      kind: "calc",
      op: combinedOp,
      start: spec.start,
      steps: verifiedSteps,
    };
    return {
      end: current,
      op: combinedOp,
      proof,
      proved: true,
      start: spec.start,
    };
  });

const isCalcHeader = (cert: unknown): cert is Record<string, unknown> =>
  isPlainObject(cert) &&
  cert.kind === "calc" &&
  typeof cert.op === "string" &&
  VALID_OPS.has(cert.op) &&
  "start" in cert &&
  "end" in cert &&
  Array.isArray(cert.steps) &&
  cert.steps.length > 0;

const checkSingleCalcStep = (
  raw: unknown,
  cur: unknown,
  combined: CalcOp,
  verifySubProof: (sub: unknown) => boolean
): { readonly combined: CalcOp; readonly next: unknown } | undefined => {
  if (
    !isPlainObject(raw) ||
    typeof raw.op !== "string" ||
    !VALID_OPS.has(raw.op) ||
    !("from" in raw) ||
    !("to" in raw) ||
    !("proof" in raw)
  ) {
    return undefined;
  }
  if (!sameValue(raw.from, cur)) {
    return undefined;
  }
  const nextOp = composeCalcOp(combined, raw.op as CalcOp);
  if (nextOp === undefined || !verifySubProof(raw.proof)) {
    return undefined;
  }
  return { combined: nextOp, next: raw.to };
};

/** Small trusted kernel checker for `calc` proof certificates. */
export const checkCalcCertificate = (
  cert: unknown,
  verifySubProof: (sub: unknown) => boolean
): boolean => {
  if (!isCalcHeader(cert)) {
    return false;
  }
  let cur = cert.start;
  let combined: CalcOp = "=";
  for (const raw of cert.steps as readonly unknown[]) {
    const res = checkSingleCalcStep(raw, cur, combined, verifySubProof);
    if (res === undefined) {
      return false;
    }
    cur = res.next;
    combined = res.combined;
  }
  return sameValue(cur, cert.end) && combined === cert.op;
};
