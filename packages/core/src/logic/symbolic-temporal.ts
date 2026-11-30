/**
 * Symbolic unbounded TLA+ verification over Lion's exact SMT solver:
 *
 * 1. **Symbolic Ranking Liveness (`proveSymbolicLiveness`)**:
 *    Verifies `P ~> Q` over infinite/unbounded state spaces using a well-founded
 *    numeric or lexicographic tuple ranking function `variant(s)` (TLA+ Lattice Rule):
 *    - `nonNeg`:      `Inv(s) ∧ P(s) ∧ ¬Q(s) => V(s) >= 0` (componentwise)
 *    - `nonIncrease`: `Inv(s) ∧ Next(s, s') ∧ ¬Q(s) => V(s') <=_{lex} V(s)`
 *    - `decrease`:    `Inv(s) ∧ FairAction(s, s') ∧ ¬Q(s) => V(s') <_{lex} V(s)`
 *    - `enabled` (opt): `Inv(s) ∧ P(s) ∧ ¬Q(s) => Enabled(s)`
 *
 * 2. **Symbolic Unbounded Refinement (`proveSymbolicRefinement`)**:
 *    Verifies TLA+ stuttering-invariant refinement `Concrete => Abstract` over
 *    unbounded state spaces under refinement mapping `map(c) -> a` (with optional
 *    concrete `invariant`):
 *    - `initiation`:  `Concrete.Init(c) => Abstract.Init(map(c))`
 *    - `consecution`: `Concrete.Inv(c) ∧ Concrete.Next(c, c') => map(c) = map(c') ∨ Abstract.Next(map(c), map(c'))`
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { writing } from "@/evaluation/asking";
import { lookup } from "@/evaluation/environment";
import { apply } from "@/evaluation/special-forms/function";
import {
  buildSymbolicState,
  decodeWitnessState,
  dischargeObligation,
  evalSymbolicFormula,
  requireFunctionField,
  validateVarsSpec,
} from "@/logic/bmc";
import type { LogicDatabase } from "@/logic/database";
import { Model } from "@/logic/model";
import { DeferredCall, isPlainObject, LogicForm, show } from "@/logic/terms";
import { LionEnvironmentService } from "@/services/evaluation";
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

export type SymbolicLivenessResult =
  | (SymbolicLivenessCertificate & { readonly holds: true })
  | {
      readonly counterexample?: unknown;
      readonly holds: false;
      readonly kind: "symbolic-liveness";
      readonly phase: "decrease" | "enabled" | "non-increase" | "non-neg";
      readonly proved: false;
    };

export interface SymbolicRefinementCertificate {
  readonly consecution: unknown;
  readonly initiation: unknown;
  readonly kind: "refinement";
  readonly mode: "symbolic";
  readonly proved: true;
  readonly refines: true;
}

export type SymbolicRefinementResult =
  | SymbolicRefinementCertificate
  | {
      readonly counterexample?: unknown;
      readonly kind: "refinement";
      readonly mode: "symbolic";
      readonly phase: "consecution" | "initiation";
      readonly proved: false;
      readonly refines: false;
    };

interface CompareOps {
  readonly gte: unknown;
  readonly lt: unknown;
  readonly lte: unknown;
}

const resolveCompareOps = (): Effect.Effect<
  CompareOps,
  never,
  LionEnvironmentService
> =>
  Effect.map(LionEnvironmentService, (env) => ({
    gte: lookup(env, "number/greaterThanOrEqualTo"),
    lt: lookup(env, "number/lessThan"),
    lte: lookup(env, "number/lessThanOrEqualTo"),
  }));

const evalVariantTerms = (
  variantSpec: unknown,
  state: unknown
): Effect.Effect<readonly unknown[], EvaluationError, LionEnvironmentService> =>
  Effect.gen(function* () {
    const fns = Array.isArray(variantSpec) ? variantSpec : [variantSpec];
    if (fns.length === 0 || !fns.every((f) => typeof f === "function")) {
      return yield* logicError(
        `proof/liveness expects "variant" to be a function or list of ranking functions, but found ${show(variantSpec)}.`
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
  ops: CompareOps
): unknown => {
  const n = nextVals.length;
  const branches: unknown[] = [];
  for (let i = 0; i < n; i += 1) {
    const eqPrefix: unknown[] = [];
    for (let j = 0; j < i; j += 1) {
      eqPrefix.push(new LogicForm("=", [nextVals[j], curVals[j]]));
    }
    const isLast = i === n - 1;
    const cmpCall =
      !strict && isLast
        ? new DeferredCall(ops.lte, "number/lessThanOrEqualTo", [
            nextVals[i],
            curVals[i],
          ])
        : new DeferredCall(ops.lt, "number/lessThan", [
            nextVals[i],
            curVals[i],
          ]);
    const parts = [...eqPrefix, cmpCall];
    branches.push(parts.length === 1 ? parts[0] : new LogicForm("and", parts));
  }
  return branches.length === 1 ? branches[0] : new LogicForm("or", branches);
};

const nonNegFormula = (vals: readonly unknown[], ops: CompareOps): unknown => {
  const parts = vals.map(
    (v) => new DeferredCall(ops.gte, "number/greaterThanOrEqualTo", [v, 0])
  );
  return parts.length === 1 ? parts[0] : new LogicForm("and", parts);
};

interface ParsedSymbolicLiveness {
  readonly enabledFn: unknown | undefined;
  readonly fairFn: unknown;
  readonly invFn: unknown | undefined;
  readonly nextFn: unknown;
  readonly pFn: unknown | undefined;
  readonly qFn: unknown;
  readonly varsSpec: unknown;
}

const parseSymbolicLivenessSpec = (
  spec: Record<string, unknown>
): Effect.Effect<ParsedSymbolicLiveness, EvaluationError> =>
  Effect.gen(function* () {
    const varsSpec = yield* validateVarsSpec(spec, "proof/liveness");
    const nextFn = yield* requireFunctionField(spec, "next", "proof/liveness");
    const fairFn =
      spec.fairAction === undefined
        ? nextFn
        : yield* requireFunctionField(spec, "fairAction", "proof/liveness");
    const qFn = yield* requireFunctionField(spec, "q", "proof/liveness");
    const pFn =
      spec.p === undefined
        ? undefined
        : yield* requireFunctionField(spec, "p", "proof/liveness");
    const invFn =
      spec.invariant === undefined
        ? undefined
        : yield* requireFunctionField(spec, "invariant", "proof/liveness");
    const enabledFn =
      spec.enabled === undefined
        ? undefined
        : yield* requireFunctionField(spec, "enabled", "proof/liveness");
    return { enabledFn, fairFn, invFn, nextFn, pFn, qFn, varsSpec };
  });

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

const evalOptionalStateFormula = (
  fn: unknown | undefined,
  state: unknown,
  label: string
): Effect.Effect<unknown, EvaluationError, LionEnvironmentService> =>
  fn === undefined
    ? Effect.succeed(true)
    : evalSymbolicFormula(fn, [state], label);

/**
 * Verifies symbolic unbounded `P ~> Q` liveness using a well-founded numeric
 * or lexicographic ranking function `variant(s)`.
 */
export const proveSymbolicLiveness = (
  database: LogicDatabase,
  spec: Record<string, unknown>
): Effect.Effect<
  SymbolicLivenessResult,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const parsed = yield* parseSymbolicLivenessSpec(spec);
    const ops = yield* resolveCompareOps();
    const model = new Model(database.facts, database.rules);
    const s0 = buildSymbolicState("s", parsed.varsSpec);
    const s1 = buildSymbolicState("s_next", parsed.varsSpec);

    const inv0 = yield* evalOptionalStateFormula(
      parsed.invFn,
      s0.state,
      "proof/liveness invariant"
    );
    const p0 = yield* evalOptionalStateFormula(
      parsed.pFn,
      s0.state,
      "proof/liveness p"
    );
    const q0 = yield* evalSymbolicFormula(
      parsed.qFn,
      [s0.state],
      "proof/liveness q"
    );
    const notQ0 = new LogicForm("not", [q0]);
    const v0 = yield* evalVariantTerms(spec.variant, s0.state);
    const v1 = yield* evalVariantTerms(spec.variant, s1.state);

    const nonNegRes = yield* dischargeObligation(
      model,
      s0.varNames,
      [...s0.guards, inv0, p0, notQ0],
      nonNegFormula(v0, ops)
    );
    if (!nonNegRes.proved) {
      return livenessFail(
        "non-neg",
        decodeWitnessState(nonNegRes.counterexample, "s", parsed.varsSpec)
      );
    }

    const nextFormula = yield* evalSymbolicFormula(
      parsed.nextFn,
      [s0.state, s1.state],
      "proof/liveness next"
    );
    const nonIncRes = yield* dischargeObligation(
      model,
      [...s0.varNames, ...s1.varNames],
      [...s0.guards, ...s1.guards, inv0, notQ0, nextFormula],
      lexCompare(v1, v0, false, ops)
    );
    if (!nonIncRes.proved) {
      return livenessFail("non-increase", {
        from: decodeWitnessState(
          nonIncRes.counterexample,
          "s",
          parsed.varsSpec
        ),
        to: decodeWitnessState(
          nonIncRes.counterexample,
          "s_next",
          parsed.varsSpec
        ),
      });
    }

    const fairFormula =
      parsed.fairFn === parsed.nextFn
        ? nextFormula
        : yield* evalSymbolicFormula(
            parsed.fairFn,
            [s0.state, s1.state],
            "proof/liveness fairAction"
          );
    const decRes = yield* dischargeObligation(
      model,
      [...s0.varNames, ...s1.varNames],
      [...s0.guards, ...s1.guards, inv0, notQ0, fairFormula],
      lexCompare(v1, v0, true, ops)
    );
    if (!decRes.proved) {
      return livenessFail("decrease", {
        from: decodeWitnessState(decRes.counterexample, "s", parsed.varsSpec),
        to: decodeWitnessState(
          decRes.counterexample,
          "s_next",
          parsed.varsSpec
        ),
      });
    }

    let enabledProof: unknown;
    if (parsed.enabledFn !== undefined) {
      const en0 = yield* evalSymbolicFormula(
        parsed.enabledFn,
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
          decodeWitnessState(enRes.counterexample, "s", parsed.varsSpec)
        );
      }
      enabledProof = enRes.proof;
    }

    return {
      decrease: decRes.proof,
      ...(enabledProof === undefined ? {} : { enabled: enabledProof }),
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
    const eqs = keysA.map((k) => symbolicEqual(a[k], b[k]));
    return eqs.length === 1 ? eqs[0] : new LogicForm("and", eqs);
  }
  return new LogicForm("=", [a, b]);
};

/**
 * Verifies symbolic unbounded stuttering refinement `Concrete => Abstract`
 * under refinement mapping `map(c) -> a`.
 */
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
    const cInvFn =
      concrete.invariant === undefined
        ? undefined
        : yield* requireFunctionField(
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

    // 1. Initiation: Concrete.Init(c) => Abstract.Init(map(c))
    const cInit0 = yield* evalSymbolicFormula(
      cInitFn,
      [s0.state],
      "proof/refines concrete.init"
    );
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
      return {
        counterexample: decodeWitnessState(
          initRes.counterexample,
          "c",
          varsSpec
        ),
        kind: "refinement",
        mode: "symbolic",
        phase: "initiation",
        proved: false,
        refines: false,
      };
    }

    // 2. Step Simulation: Inv(c) ∧ Concrete.Next(c, c') => map(c) = map(c') ∨ Abstract.Next(map(c), map(c'))
    const cInv0 =
      cInvFn === undefined
        ? true
        : yield* evalSymbolicFormula(
            cInvFn,
            [s0.state],
            "proof/refines concrete.invariant"
          );
    const cNext = yield* evalSymbolicFormula(
      cNextFn,
      [s0.state, s1.state],
      "proof/refines concrete.next"
    );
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
      return {
        counterexample: {
          from: decodeWitnessState(consRes.counterexample, "c", varsSpec),
          to: decodeWitnessState(consRes.counterexample, "c_next", varsSpec),
        },
        kind: "refinement",
        mode: "symbolic",
        phase: "consecution",
        proved: false,
        refines: false,
      };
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
export const checkSymbolicLivenessCertificate = (
  cert: Record<string, unknown>,
  verifySub: (sub: unknown) => boolean
): boolean =>
  cert.kind === "symbolic-liveness" &&
  cert.proved === true &&
  typeof cert.rankArity === "number" &&
  Number.isInteger(cert.rankArity) &&
  cert.rankArity >= 1 &&
  verifySub(cert.nonNeg) &&
  verifySub(cert.nonIncrease) &&
  verifySub(cert.decrease) &&
  (cert.enabled === undefined || verifySub(cert.enabled));
