/**
 * Frame-based IC3/PDR invariant strengthening with Farkas interpolant
 * extraction for `proof/invariant` (`strengthen: true`).
 *
 * Maintains reachability frames `F_0, F_1, ..., F_k`, extracts linear
 * half-space interpolants directly from Lion's Farkas refutation certificates
 * alongside octagonal/relational CTI blocking candidates, pushes inductive
 * lemmas across frames, and emits a fully kernel-verified `inductive-invariant`
 * certificate without trusting the PDR search.
 */
import { Effect } from "effect";
import { lookup } from "@/evaluation/environment";
import type { Certificate } from "@/logic/certificate";
import type { Model } from "@/logic/model";
import { farkasWeightStep, isBSideSum, isFarkasCert } from "@/logic/pdr-kernel";
import {
  DeferredCall,
  isPlainObject,
  LogicForm,
  type LogicVariable,
} from "@/logic/terms";
import { fromRational, isNumber, toRational } from "@/numbers/exact";
import { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

export interface PdrSymbolicState {
  readonly guards: readonly LogicForm[];
  readonly state: unknown;
  readonly varNames: readonly string[];
}

export interface PdrLemma {
  readonly build: (state: Record<string, LogicVariable>) => unknown;
  readonly label: string;
}

export interface PdrOps {
  readonly add: unknown;
  readonly gte: unknown;
  readonly lte: unknown;
  readonly mul: unknown;
}

export type DischargeFn = (
  model: Model,
  varNames: readonly string[],
  premises: readonly unknown[],
  conclusion: unknown
) => Effect.Effect<
  {
    readonly counterexample?: unknown;
    readonly proof?: unknown;
    readonly proved: boolean;
  },
  EvaluationError,
  LionEnvironmentService
>;

const MAX_PDR_FRAMES = 6;
const MAX_PDR_ROUNDS = 12;

const resolvePdrOps = (): Effect.Effect<
  PdrOps,
  never,
  LionEnvironmentService
> =>
  Effect.map(LionEnvironmentService, (env) => ({
    add: lookup(env, "number/add"),
    gte: lookup(env, "number/greaterThanOrEqualTo"),
    lte: lookup(env, "number/lessThanOrEqualTo"),
    mul: lookup(env, "number/multiply"),
  }));

const scaleTerm = (ops: PdrOps, coeff: number, v: LogicVariable): unknown => {
  if (coeff === 1) {
    return v;
  }
  return new DeferredCall(ops.mul, "number/multiply", [coeff, v]);
};

const sumLinearTerms = (
  ops: PdrOps,
  terms: readonly { readonly coeff: number; readonly field: string }[],
  state: Record<string, LogicVariable>
): unknown => {
  const rendered = terms.map((t) =>
    scaleTerm(ops, t.coeff, state[t.field] as LogicVariable)
  );
  if (rendered.length === 1) {
    return rendered[0];
  }
  return rendered
    .slice(1)
    .reduce(
      (acc, item) => new DeferredCall(ops.add, "number/add", [acc, item]),
      rendered[0]
    );
};

const toWholeBigInt = (raw: unknown): bigint | undefined => {
  if (!isNumber(raw)) {
    return undefined;
  }
  const r = toRational(raw);
  return r.d === 1n ? r.n : undefined;
};

const backpropFarkasWeights = (cert: Certificate): bigint[] | undefined => {
  const nInit = cert.constraints.length;
  const weights = new Array<bigint>(nInit + cert.steps.length).fill(0n);
  weights[weights.length - 1] = 1n;
  for (let i = cert.steps.length - 1; i >= 0; i -= 1) {
    const w = weights[nInit + i] ?? 0n;
    if (w === 0n) {
      continue;
    }
    const step = cert.steps[i];
    if (step === undefined || step.tightened) {
      return undefined;
    }
    for (const [idx, rawMul] of step.from) {
      const m = toWholeBigInt(rawMul);
      if (m === undefined) {
        return undefined;
      }
      weights[idx] = farkasWeightStep(weights[idx] ?? 0n, w, m);
    }
  }
  return weights;
};

const accumulateASide = (
  cert: Certificate,
  weights: readonly bigint[],
  bPrefix: string,
  fields: readonly string[]
):
  | { readonly coeffs: Map<string, bigint>; readonly constant: bigint }
  | undefined => {
  const coeffs = new Map<string, bigint>();
  let constant = 0n;
  let usedAny = false;
  for (let i = 0; i < cert.constraints.length; i += 1) {
    const w = weights[i] ?? 0n;
    const line = cert.constraints[i];
    if (
      w === 0n ||
      line === undefined ||
      isBSideSum(line.sum, bPrefix, fields)
    ) {
      continue;
    }
    const cn = toWholeBigInt(line.constant);
    if (cn === undefined) {
      return undefined;
    }
    usedAny = true;
    constant = farkasWeightStep(constant, w, cn);
    for (const [vName, rawC] of Object.entries(line.sum)) {
      const vn = toWholeBigInt(rawC);
      if (vn === undefined) {
        return undefined;
      }
      coeffs.set(vName, farkasWeightStep(coeffs.get(vName) ?? 0n, w, vn));
    }
  }
  return usedAny ? { coeffs, constant } : undefined;
};

const buildInterpolantTerms = (
  coeffs: ReadonlyMap<string, bigint>,
  bPrefix: string,
  fieldSet: ReadonlySet<string>
):
  | readonly { readonly coeff: number; readonly field: string }[]
  | undefined => {
  const terms: { readonly coeff: number; readonly field: string }[] = [];
  for (const [vName, c] of coeffs) {
    if (c === 0n) {
      continue;
    }
    if (!vName.startsWith(bPrefix)) {
      return undefined;
    }
    const field = vName.slice(bPrefix.length);
    if (!fieldSet.has(field)) {
      return undefined;
    }
    terms.push({ coeff: Number(fromRational({ d: 1n, n: c })), field });
  }
  return terms.length > 0 ? terms : undefined;
};

/**
 * Extracts a linear half-space Craig/Farkas interpolant over `s_next_*` variables
 * from a Farkas refutation certificate of `F_{i-1}(s) ∧ Next(s, s_next) ∧ bad(s_next)`.
 */
export const extractFarkasInterpolant = (
  cert: unknown,
  fields: readonly string[],
  ops: PdrOps,
  seen: ReadonlySet<string>
): PdrLemma | undefined => {
  if (!isFarkasCert(cert)) {
    return undefined;
  }
  const fieldSet = new Set(fields);
  const bPrefix = "s_next_";
  const weights = backpropFarkasWeights(cert);
  if (weights === undefined) {
    return undefined;
  }
  const aSide = accumulateASide(cert, weights, bPrefix, fields);
  if (aSide === undefined) {
    return undefined;
  }
  const terms = buildInterpolantTerms(aSide.coeffs, bPrefix, fieldSet);
  if (terms === undefined) {
    return undefined;
  }
  const rhs = -Number(fromRational({ d: 1n, n: aSide.constant }));
  const lhsLabel = terms
    .map((t) => (t.coeff === 1 ? t.field : `${t.coeff}*${t.field}`))
    .join(" + ");
  const label = `${lhsLabel} >= ${rhs}`;
  if (seen.has(label)) {
    return undefined;
  }
  return {
    build: (st) =>
      new DeferredCall(ops.gte, "number/greaterThanOrEqualTo", [
        sumLinearTerms(ops, terms, st),
        rhs,
      ]),
    label,
  };
};

const cmpCall = (ops: PdrOps, op: "gte" | "lte", lhs: unknown, rhs: unknown) =>
  new DeferredCall(
    ops[op],
    op === "gte" ? "number/greaterThanOrEqualTo" : "number/lessThanOrEqualTo",
    [lhs, rhs]
  );

const candidateLemmasFromCti = (
  cti: Record<string, unknown>,
  seen: ReadonlySet<string>,
  ops: PdrOps
): readonly PdrLemma[] => {
  const numFields = Object.entries(cti).filter(
    (entry): entry is [string, number] =>
      typeof entry[1] === "number" && Number.isFinite(entry[1])
  );
  const out: PdrLemma[] = [];
  const push = (
    label: string,
    build: (st: Record<string, LogicVariable>) => unknown
  ) => {
    if (!seen.has(label)) {
      out.push({ build, label });
    }
  };
  for (const [field, val] of numFields) {
    if (val < 0) {
      push(`${field} >= 0`, (st) => cmpCall(ops, "gte", st[field], 0));
      push(`${field} >= ${val + 1}`, (st) =>
        cmpCall(ops, "gte", st[field], val + 1)
      );
    } else if (val > 0) {
      push(`${field} <= 0`, (st) => cmpCall(ops, "lte", st[field], 0));
      push(`${field} <= ${val - 1}`, (st) =>
        cmpCall(ops, "lte", st[field], val - 1)
      );
    }
  }
  for (let i = 0; i < numFields.length; i += 1) {
    for (let j = i + 1; j < numFields.length; j += 1) {
      const [f1, v1] = numFields[i] as [string, number];
      const [f2, v2] = numFields[j] as [string, number];
      if (v1 < v2) {
        push(`${f1} >= ${f2}`, (st) => cmpCall(ops, "gte", st[f1], st[f2]));
      } else if (v1 > v2) {
        push(`${f1} <= ${f2}`, (st) => cmpCall(ops, "lte", st[f1], st[f2]));
      }
      if (v1 + v2 < 0) {
        push([f1, "+", f2, ">=", "0"].join(" "), (st) =>
          cmpCall(
            ops,
            "gte",
            new DeferredCall(ops.add, "number/add", [st[f1], st[f2]]),
            0
          )
        );
      }
    }
  }
  return out;
};

export const conjoinPdrLemmas = (
  baseFormula: unknown,
  state: Record<string, LogicVariable>,
  lemmas: readonly PdrLemma[]
): unknown =>
  lemmas.length === 0
    ? baseFormula
    : new LogicForm("and", [
        baseFormula,
        ...lemmas.map((lemma) => lemma.build(state)),
      ]);

interface PdrEnv {
  readonly input: PdrStrengthenInput;
  readonly ops: PdrOps;
  readonly seen: ReadonlySet<string>;
}

const tryFarkasBlockCti = (
  env: PdrEnv,
  frameFormula: unknown,
  cti: Record<string, unknown>
): Effect.Effect<
  PdrLemma | undefined,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const { discharge, fields, model, nextFormula, s0, s1 } = env.input;
    const st1 = s1.state as Record<string, LogicVariable>;
    const cubeEqs: LogicForm[] = [];
    for (const field of fields) {
      const val = cti[field];
      if (typeof val === "number" && Number.isFinite(val)) {
        cubeEqs.push(new LogicForm("=", [st1[field] as LogicVariable, val]));
      }
    }
    if (cubeEqs.length === 0) {
      return undefined;
    }
    // Check if frameFormula(s0) ∧ nextFormula(s0, s1) => NOT(cube(s1))
    const cubeNeg = new LogicForm("not", [new LogicForm("and", cubeEqs)]);
    const res = yield* discharge(
      model,
      [...s0.varNames, ...s1.varNames],
      [...s0.guards, ...s1.guards, frameFormula, nextFormula],
      cubeNeg
    );
    return res.proved && res.proof !== undefined
      ? extractFarkasInterpolant(res.proof, fields, env.ops, env.seen)
      : undefined;
  });

const checkRelativeInductive = (
  input: PdrStrengthenInput,
  frame0: unknown,
  cand: PdrLemma
): Effect.Effect<boolean, EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    const { discharge, initFormula, model, nextFormula, s0, s1 } = input;
    const l0 = cand.build(s0.state as Record<string, LogicVariable>);
    const initOk = yield* discharge(
      model,
      s0.varNames,
      [...s0.guards, initFormula],
      l0
    );
    if (!initOk.proved) {
      return false;
    }
    const l1 = cand.build(s1.state as Record<string, LogicVariable>);
    const consOk = yield* discharge(
      model,
      [...s0.varNames, ...s1.varNames],
      [...s0.guards, ...s1.guards, frame0, l0, nextFormula],
      l1
    );
    return consOk.proved;
  });

const pickBlockingLemma = (
  env: PdrEnv,
  frame0: unknown,
  cti: Record<string, unknown>
): Effect.Effect<
  PdrLemma | undefined,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const interp = yield* tryFarkasBlockCti(env, frame0, cti);
    if (
      interp !== undefined &&
      (yield* checkRelativeInductive(env.input, frame0, interp))
    ) {
      return interp;
    }
    for (const cand of candidateLemmasFromCti(cti, env.seen, env.ops)) {
      if (yield* checkRelativeInductive(env.input, frame0, cand)) {
        return cand;
      }
    }
    return undefined;
  });

export interface PdrStrengthenInput {
  readonly decodeState: (witness: unknown, prefix: string) => unknown;
  readonly discharge: DischargeFn;
  readonly fields: readonly string[];
  readonly initFormula: unknown;
  readonly initialCti: unknown;
  readonly inv0: unknown;
  readonly inv1: unknown;
  readonly model: Model;
  readonly nextFormula: unknown;
  readonly s0: PdrSymbolicState;
  readonly s1: PdrSymbolicState;
}

export interface PdrStrengthenSuccess {
  readonly consecutionProof: unknown;
  readonly lemmas: readonly PdrLemma[];
}

/**
 * Runs frame-based IC3/PDR strengthening with Farkas interpolation to synthesize
 * inductive lemmas `L_1..L_m` such that `Inv ∧ L_1 ∧ … ∧ L_m` is 1-inductive.
 */
export const runPdrStrengthening = (
  input: PdrStrengthenInput
): Effect.Effect<
  PdrStrengthenSuccess | undefined,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const ops = yield* resolvePdrOps();
    const st0 = input.s0.state as Record<string, LogicVariable>;
    const st1 = input.s1.state as Record<string, LogicVariable>;
    // Frames F_0..F_k store progressively pushed inductive clauses
    const frames: PdrLemma[][] = Array.from(
      { length: MAX_PDR_FRAMES },
      () => []
    );
    const seen = new Set<string>();
    const env: PdrEnv = { input, ops, seen };
    let activeFrame = 0;
    let cti: unknown = input.initialCti;

    for (let round = 0; round < MAX_PDR_ROUNDS; round += 1) {
      if (!isPlainObject(cti)) {
        return undefined;
      }
      const curLemmas = frames[activeFrame] ?? [];
      const frame0 = conjoinPdrLemmas(input.inv0, st0, curLemmas);
      const picked = yield* pickBlockingLemma(env, frame0, cti);
      if (picked === undefined) {
        return undefined;
      }
      seen.add(picked.label);
      // Push learned inductive clause into current and subsequent frames
      const nextFrame = Math.min(activeFrame + 1, MAX_PDR_FRAMES - 1);
      for (let f = 0; f <= nextFrame; f += 1) {
        frames[f]?.push(picked);
      }
      activeFrame = nextFrame;

      const latest = frames[activeFrame] ?? [];
      const nextInv0 = conjoinPdrLemmas(input.inv0, st0, latest);
      const nextInv1 = conjoinPdrLemmas(input.inv1, st1, latest);
      const cons = yield* input.discharge(
        input.model,
        [...input.s0.varNames, ...input.s1.varNames],
        [...input.s0.guards, ...input.s1.guards, nextInv0, input.nextFormula],
        nextInv1
      );
      if (cons.proved) {
        return { consecutionProof: cons.proof, lemmas: latest };
      }
      cti = input.decodeState(cons.counterexample, "s");
    }
    return undefined;
  });
