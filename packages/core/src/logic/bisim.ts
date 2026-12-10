/**
 * Relational bisimulation (`R <= Phi(R)`) and single-step coalgebra-morphism prover (`proof/bisim`) in finite-state and symbolic SMT modes, closing one-way `proof/refines` stuttering blindness with zero-solver `bisim-kernel` certificates.
 */

import { Effect } from "effect";
import { writing } from "@/evaluation/asking";
import { apply, call } from "@/evaluation/special-forms/function";
import {
  combineForm,
  dischargeObligation,
  evalSymbolicFormula,
} from "@/logic/bmc";
import { classifyEffectTier } from "@/logic/calm-kernel";
import type { LogicDatabase } from "@/logic/database";
import { isPureLambda } from "@/logic/induction";
import { Model } from "@/logic/model";
import { evalOptionalStateFormula } from "@/logic/symbolic-temporal";
import {
  isPlainObject,
  LogicForm,
  lambdaInfo,
  nameOf,
  optionalField,
  sameValue,
  valueKey,
} from "@/logic/terms";
import {
  buildSymbolicState,
  decodeWitnessState,
  optionalFunctionField,
  optionsObjectError,
  proofSpecError,
  requireFunctionField,
  type SymbolicState,
  validateVarsSpec,
} from "@/logic/transition-spec";
import type { LionEnvironmentService } from "@/services/evaluation";
import type { EvaluationError } from "@/types/evaluation";

type StepRow = readonly [string, unknown, string];

type EdgeTriple = readonly [string, string, string];

interface MorphFns {
  readonly fmapFn?: unknown;
  readonly invFn?: unknown;
  readonly morphFn: unknown;
  readonly sObs?: unknown;
  readonly sStep?: unknown;
  readonly sUnf?: unknown;
  readonly tNext?: unknown;
  readonly tObs?: unknown;
  readonly tStep?: unknown;
  readonly tUnf?: unknown;
}

const checkPure = (
  fns: readonly unknown[],
  field: string
): Effect.Effect<void, EvaluationError> => {
  for (const fn of fns) {
    if (fn === undefined) {
      continue;
    }
    const info = lambdaInfo(fn);
    if (info !== undefined && !isPureLambda(fn, info)) {
      return proofSpecError("proof/bisim", field, "impure function");
    }
    const nm = nameOf(fn);
    if (
      info === undefined &&
      nm !== undefined &&
      classifyEffectTier(nm) !== "cartesian"
    ) {
      return proofSpecError("proof/bisim", field, "impure function");
    }
  }
  return Effect.void;
};

const symEq = (a: unknown, b: unknown): unknown => {
  if (Array.isArray(a) && Array.isArray(b)) {
    return (
      !(a.length !== b.length) &&
      (a.length === 0 ||
        combineForm(
          "and",
          a.map((x, i) => symEq(x, b[i]))
        ))
    );
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const ks = Object.keys(a);
    return ks.length !== Object.keys(b).length ||
      ks.some((k) => !Object.hasOwn(b, k))
      ? false
      : ks.length === 0 ||
          combineForm(
            "and",
            ks.map((k) => symEq(a[k], b[k]))
          );
  }
  return new LogicForm("=", [a, b]);
};

const failBisim = (
  mode: string,
  phase: string,
  counterexample?: unknown
): Record<string, unknown> => ({
  bisimilar: false,
  ...optionalField("counterexample", counterexample),
  kind: "bisimulation",
  mode,
  phase,
  proved: false,
});

const evalSteps = (
  sys: Record<string, unknown>,
  state: unknown
): Effect.Effect<readonly StepRow[], EvaluationError> =>
  Effect.gen(function* () {
    const out: StepRow[] = [] as StepRow[];
    if (Array.isArray(sys.actions)) {
      for (const act of sys.actions) {
        const nx = yield* call(sys.step, state, act);
        if (nx !== null && nx !== undefined) {
          out.push([String(act), nx, valueKey(nx)]);
        }
      }
      return out;
    }
    const raw = yield* call(sys.step, state);
    if (!Array.isArray(raw)) {
      return yield* proofSpecError("proof/bisim", "step", "must return array");
    }
    for (const item of raw) {
      const hasTo = isPlainObject(item) && "to" in item;
      out.push([
        hasTo && typeof item.action === "string" ? item.action : "step",
        hasTo ? item.to : item,
        valueKey(hasTo ? item.to : item),
      ]);
    }
    return out;
  });

const exploreFinite = (
  sys: Record<string, unknown>,
  limit: number
): Effect.Effect<readonly unknown[], EvaluationError> =>
  Effect.gen(function* () {
    if (!Array.isArray(sys.init)) {
      return yield* proofSpecError("proof/bisim", "init", "array required");
    }
    const seen = new Set<string>();
    const queue: unknown[] = [] as unknown[];
    for (const s of sys.init) {
      const k = valueKey(s);
      if (!seen.has(k)) {
        seen.add(k);
        queue.push(s);
      }
    }
    for (const s of queue) {
      if (seen.size > limit) {
        return yield* proofSpecError("proof/bisim", "maxStates", String(limit));
      }
      for (const st of yield* evalSteps(sys, s)) {
        if (!seen.has(st[2])) {
          seen.add(st[2]);
          queue.push(st[1]);
        }
      }
    }
    return queue;
  });

const collectFinitePairs = (
  spec: Record<string, unknown>,
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  relFn: unknown
): Effect.Effect<readonly (readonly [unknown, unknown])[], EvaluationError> =>
  Effect.gen(function* () {
    const out: (readonly [unknown, unknown])[] = [] as (readonly [
      unknown,
      unknown,
    ])[];
    if (Array.isArray(spec.pairs)) {
      for (const p of spec.pairs) {
        if (!Array.isArray(p) || p.length !== 2) {
          return yield* proofSpecError(
            "proof/bisim",
            "pairs",
            "[left, right] tuple"
          );
        }
        out.push([p[0], p[1]]);
      }
      return out;
    }
    if (relFn === undefined) {
      return yield* proofSpecError(
        "proof/bisim",
        "pairs",
        "pairs/relation required"
      );
    }
    const lim = typeof spec.maxStates === "number" ? spec.maxStates : 500;
    const ls = yield* exploreFinite(left, lim);
    const rs = yield* exploreFinite(right, lim);
    for (const l of ls) {
      for (const r of rs) {
        if ((yield* call(relFn, l, r)) === true) {
          out.push([l, r]);
        }
      }
    }
    return out;
  });

const checkFiniteInit = (
  left: Record<string, unknown>,
  right: Record<string, unknown>,
  pairSet: ReadonlySet<string>
): Record<string, unknown> | undefined => {
  if (!(Array.isArray(left.init) && Array.isArray(right.init))) {
    return undefined;
  }
  for (const li of left.init) {
    if (
      !right.init.some((ri) => pairSet.has(`${valueKey(li)}||${valueKey(ri)}`))
    ) {
      return failBisim("finite", "initiation", { left: li });
    }
  }
  for (const ri of right.init) {
    if (
      !left.init.some((li) => pairSet.has(`${valueKey(li)}||${valueKey(ri)}`))
    ) {
      return failBisim("finite", "initiation", { right: ri });
    }
  }
  return undefined;
};

const cachedSteps = (
  sys: Record<string, unknown>,
  state: unknown,
  key: string,
  cache: Map<string, readonly StepRow[]>,
  edges: EdgeTriple[]
): Effect.Effect<readonly StepRow[], EvaluationError> =>
  Effect.gen(function* () {
    const hit = cache.get(key);
    if (hit !== undefined) {
      return hit;
    }
    const rows = yield* evalSteps(sys, state);
    cache.set(key, rows);
    for (const st of rows) {
      edges.push([key, st[0], st[2]]);
    }
    return rows;
  });

const checkPairSteps = (
  l: unknown,
  r: unknown,
  ls: readonly StepRow[],
  rs: readonly StepRow[],
  pairSet: ReadonlySet<string>
): Record<string, unknown> | undefined => {
  for (const st of ls) {
    if (
      !rs.some((rt) => rt[0] === st[0] && pairSet.has(`${st[2]}||${rt[2]}`))
    ) {
      return failBisim("finite", "forth", {
        action: st[0],
        left: l,
        leftNext: st[1],
        right: r,
      });
    }
  }
  for (const rt of rs) {
    if (
      !ls.some((st) => st[0] === rt[0] && pairSet.has(`${st[2]}||${rt[2]}`))
    ) {
      return failBisim("finite", "back", {
        action: rt[0],
        left: l,
        right: r,
        rightNext: rt[1],
      });
    }
  }
  return undefined;
};

const proveFiniteBisim = (
  spec: Record<string, unknown>,
  left: Record<string, unknown>,
  right: Record<string, unknown>
): Effect.Effect<Record<string, unknown>, EvaluationError> =>
  Effect.gen(function* () {
    const lStep = yield* requireFunctionField(left, "step", "proof/bisim left");
    const rStep = yield* requireFunctionField(
      right,
      "step",
      "proof/bisim right"
    );
    const lObs = yield* optionalFunctionField(
      left,
      "observe",
      "proof/bisim left"
    );
    const rObs = yield* optionalFunctionField(
      right,
      "observe",
      "proof/bisim right"
    );
    const relFn = yield* optionalFunctionField(spec, "relation", "proof/bisim");
    yield* checkPure([lStep, rStep, lObs, rObs, relFn], "finite");
    const pairSet = new Set<string>();
    const pairs: (readonly [unknown, unknown, string, string])[] =
      [] as (readonly [unknown, unknown, string, string])[];
    for (const __item2 of yield* collectFinitePairs(spec, left, right, relFn)) {
      const l = __item2[0];
      const r = __item2[1];
      const lk = valueKey(l);
      const rk = valueKey(r);
      const pk = `${lk}||${rk}`;
      if (!pairSet.has(pk)) {
        pairSet.add(pk);
        pairs.push([l, r, lk, rk]);
      }
    }
    if (pairs.length === 0) {
      return failBisim("finite", "empty-relation");
    }
    const initErr = checkFiniteInit(left, right, pairSet);
    if (initErr !== undefined) {
      return initErr;
    }
    const lCache = new Map<string, readonly StepRow[]>();
    const rCache = new Map<string, readonly StepRow[]>();
    const obsKeys: (readonly [string, string])[] = [] as (readonly [
      string,
      string,
    ])[];
    const leftEdges: EdgeTriple[] = [] as EdgeTriple[];
    const rightEdges: EdgeTriple[] = [] as EdgeTriple[];
    let checkedForth = 0;
    let checkedBack = 0;
    for (const __item3 of pairs) {
      const l = __item3[0];
      const r = __item3[1];
      const lk = __item3[2];
      const rk = __item3[3];
      const ol = lObs === undefined ? null : yield* call(lObs, l);
      const orVal = rObs === undefined ? null : yield* call(rObs, r);
      if (!sameValue(ol, orVal)) {
        return failBisim("finite", "observation", {
          left: l,
          leftObs: ol,
          right: r,
          rightObs: orVal,
        });
      }
      obsKeys.push([valueKey(ol), valueKey(orVal)]);
      const ls = yield* cachedSteps(left, l, lk, lCache, leftEdges);
      const rs = yield* cachedSteps(right, r, rk, rCache, rightEdges);
      checkedForth += ls.length;
      checkedBack += rs.length;
      const stepErr = checkPairSteps(l, r, ls, rs, pairSet);
      if (stepErr !== undefined) {
        return stepErr;
      }
    }
    return {
      bisimilar: true,
      checkedBack,
      checkedForth,
      checkedPairs: pairs.length,
      kind: "bisimulation",
      leftEdges,
      mode: "finite",
      obs: obsKeys,
      pairs: pairs.map((p) => [p[2], p[3]]),
      proved: true,
      rightEdges,
    };
  });

const resolveWitness = (
  witnessFn: unknown,
  stepFn: unknown,
  args: readonly unknown[],
  stepState: unknown,
  phase: string
): Effect.Effect<unknown, EvaluationError, LionEnvironmentService> => {
  if (witnessFn !== undefined) {
    return writing(apply(witnessFn, args));
  }
  if (stepFn !== undefined) {
    return writing(apply(stepFn, [stepState]));
  }
  return proofSpecError("proof/bisim", phase, "witness function required");
};

const dischargeSymRel = (
  model: Model,
  l0: SymbolicState,
  r0: SymbolicState,
  lVars: unknown,
  rVars: unknown,
  baseVars: readonly string[],
  basePrem: readonly unknown[],
  fns: {
    readonly backFn?: unknown;
    readonly forthFn?: unknown;
    readonly lNext: unknown;
    readonly lStep?: unknown;
    readonly rNext: unknown;
    readonly rStep?: unknown;
    readonly relFn: unknown;
  }
): Effect.Effect<
  {
    readonly back?: unknown;
    readonly fail?: Record<string, unknown>;
    readonly forth?: unknown;
  },
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const l1 = buildSymbolicState("l_next", lVars);
    const r1 = buildSymbolicState("r_next", rVars);
    const nL = yield* evalSymbolicFormula(
      fns.lNext,
      [l0.state, l1.state],
      "proof/bisim left.next"
    );
    const rMatch = yield* resolveWitness(
      fns.forthFn,
      fns.rStep,
      [l0.state, r0.state, l1.state],
      r0.state,
      "forth"
    );
    const fRes = yield* dischargeObligation(
      model,
      [...baseVars, ...l1.varNames],
      [...basePrem, ...l1.guards, nL],
      new LogicForm("and", [
        yield* evalSymbolicFormula(
          fns.rNext,
          [r0.state, rMatch],
          "proof/bisim right.next"
        ),
        yield* evalSymbolicFormula(
          fns.relFn,
          [l1.state, rMatch],
          "proof/bisim relation"
        ),
      ])
    );
    if (!fRes.proved) {
      return {
        fail: failBisim("symbolic", "forth", {
          left: decodeWitnessState(fRes.counterexample, "l", lVars),
          leftNext: decodeWitnessState(fRes.counterexample, "l_next", lVars),
          right: decodeWitnessState(fRes.counterexample, "r", rVars),
        }),
      };
    }
    const nR = yield* evalSymbolicFormula(
      fns.rNext,
      [r0.state, r1.state],
      "proof/bisim right.next"
    );
    const lMatch = yield* resolveWitness(
      fns.backFn,
      fns.lStep,
      [l0.state, r0.state, r1.state],
      l0.state,
      "back"
    );
    const bRes = yield* dischargeObligation(
      model,
      [...baseVars, ...r1.varNames],
      [...basePrem, ...r1.guards, nR],
      new LogicForm("and", [
        yield* evalSymbolicFormula(
          fns.lNext,
          [l0.state, lMatch],
          "proof/bisim left.next"
        ),
        yield* evalSymbolicFormula(
          fns.relFn,
          [lMatch, r1.state],
          "proof/bisim relation"
        ),
      ])
    );
    if (!bRes.proved) {
      return {
        fail: failBisim("symbolic", "back", {
          left: decodeWitnessState(bRes.counterexample, "l", lVars),
          right: decodeWitnessState(bRes.counterexample, "r", rVars),
          rightNext: decodeWitnessState(bRes.counterexample, "r_next", rVars),
        }),
      };
    }
    return { back: bRes.proof, forth: fRes.proof };
  });

const dischargeInitObs = (
  model: Model,
  l0: SymbolicState,
  r0: SymbolicState,
  baseVars: readonly string[],
  basePrem: readonly unknown[],
  rel0: unknown,
  fns: {
    readonly lInit?: unknown;
    readonly lObs?: unknown;
    readonly rInit?: unknown;
    readonly rObs?: unknown;
  },
  decLR: (ce: unknown) => Record<string, unknown>
): Effect.Effect<
  {
    readonly fail?: Record<string, unknown>;
    readonly initProof?: unknown;
    readonly obsProof?: unknown;
  },
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    let initProof: unknown;
    if (fns.lInit !== undefined && fns.rInit !== undefined) {
      const iRes = yield* dischargeObligation(
        model,
        baseVars,
        [
          ...l0.guards,
          ...r0.guards,
          yield* evalSymbolicFormula(
            fns.lInit,
            [l0.state],
            "proof/bisim left.init"
          ),
          yield* evalSymbolicFormula(
            fns.rInit,
            [r0.state],
            "proof/bisim right.init"
          ),
        ],
        rel0
      );
      if (!iRes.proved) {
        return {
          fail: failBisim("symbolic", "initiation", decLR(iRes.counterexample)),
        };
      }
      initProof = iRes.proof;
    }
    let obsProof: unknown;
    if (fns.lObs !== undefined && fns.rObs !== undefined) {
      const oRes = yield* dischargeObligation(
        model,
        baseVars,
        basePrem,
        symEq(
          yield* writing(apply(fns.lObs, [l0.state])),
          yield* writing(apply(fns.rObs, [r0.state]))
        )
      );
      if (!oRes.proved) {
        return {
          fail: failBisim(
            "symbolic",
            "observation",
            decLR(oRes.counterexample)
          ),
        };
      }
      obsProof = oRes.proof;
    }
    return { initProof, obsProof };
  });

const proveSymbolicBisim = (
  database: LogicDatabase,
  spec: Record<string, unknown>,
  left: Record<string, unknown>,
  right: Record<string, unknown>
): Effect.Effect<
  Record<string, unknown>,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const lVars = yield* validateVarsSpec(
      left.vars === undefined ? spec : left,
      "proof/bisim left"
    );
    const rVars =
      right.vars === undefined
        ? lVars
        : yield* validateVarsSpec(right, "proof/bisim right");
    const relFn = yield* requireFunctionField(spec, "relation", "proof/bisim");
    const lInit = yield* optionalFunctionField(
      left,
      "init",
      "proof/bisim left"
    );
    const rInit = yield* optionalFunctionField(
      right,
      "init",
      "proof/bisim right"
    );
    const lObs = yield* optionalFunctionField(
      left,
      "observe",
      "proof/bisim left"
    );
    const rObs = yield* optionalFunctionField(
      right,
      "observe",
      "proof/bisim right"
    );
    const lInv = yield* optionalFunctionField(
      left,
      "invariant",
      "proof/bisim left"
    );
    const rInv = yield* optionalFunctionField(
      right,
      "invariant",
      "proof/bisim right"
    );
    const lNext = yield* optionalFunctionField(
      left,
      "next",
      "proof/bisim left"
    );
    const rNext = yield* optionalFunctionField(
      right,
      "next",
      "proof/bisim right"
    );
    const lStep = yield* optionalFunctionField(
      left,
      "step",
      "proof/bisim left"
    );
    const rStep = yield* optionalFunctionField(
      right,
      "step",
      "proof/bisim right"
    );
    const forthFn = yield* optionalFunctionField(spec, "forth", "proof/bisim");
    const backFn = yield* optionalFunctionField(spec, "back", "proof/bisim");
    yield* checkPure(
      [
        relFn,
        lInit,
        rInit,
        lObs,
        rObs,
        lInv,
        rInv,
        lNext,
        rNext,
        lStep,
        rStep,
        forthFn,
        backFn,
      ],
      "symbolic"
    );
    const model = new Model(database.facts, database.rules);
    const l0 = buildSymbolicState("l", lVars);
    const r0 = buildSymbolicState("r", rVars);
    const baseVars = [...l0.varNames, ...r0.varNames];
    const rel0 = yield* evalSymbolicFormula(
      relFn,
      [l0.state, r0.state],
      "proof/bisim relation"
    );
    const basePrem = [
      ...l0.guards,
      ...r0.guards,
      yield* evalOptionalStateFormula(
        lInv,
        l0.state,
        "proof/bisim left.invariant"
      ),
      yield* evalOptionalStateFormula(
        rInv,
        r0.state,
        "proof/bisim right.invariant"
      ),
      rel0,
    ];
    const decLR = (ce: unknown) => ({
      left: decodeWitnessState(ce, "l", lVars),
      right: decodeWitnessState(ce, "r", rVars),
    });
    const ioRes = yield* dischargeInitObs(
      model,
      l0,
      r0,
      baseVars,
      basePrem,
      rel0,
      { lInit, lObs, rInit, rObs },
      decLR
    );
    if (ioRes.fail !== undefined) {
      return ioRes.fail;
    }
    if (
      lStep !== undefined &&
      rStep !== undefined &&
      lNext === undefined &&
      rNext === undefined
    ) {
      const sRes = yield* dischargeObligation(
        model,
        baseVars,
        basePrem,
        yield* evalSymbolicFormula(
          relFn,
          [
            yield* writing(apply(lStep, [l0.state])),
            yield* writing(apply(rStep, [r0.state])),
          ],
          "proof/bisim relation"
        )
      );
      if (!sRes.proved) {
        return failBisim("symbolic", "forth", decLR(sRes.counterexample));
      }
      return {
        back: sRes.proof,
        bisimilar: true,
        forth: sRes.proof,
        ...optionalField("initiation", ioRes.initProof),
        kind: "bisimulation",
        mode: "symbolic",
        ...optionalField("observation", ioRes.obsProof),
        proved: true,
      };
    }
    if (lNext === undefined || rNext === undefined) {
      return yield* proofSpecError("proof/bisim", "next", "next/step required");
    }
    const relRes = yield* dischargeSymRel(
      model,
      l0,
      r0,
      lVars,
      rVars,
      baseVars,
      basePrem,
      { backFn, forthFn, lNext, lStep, rNext, rStep, relFn }
    );
    return (
      relRes.fail ?? {
        back: relRes.back,
        bisimilar: true,
        forth: relRes.forth,
        ...optionalField("initiation", ioRes.initProof),
        kind: "bisimulation",
        mode: "symbolic",
        ...optionalField("observation", ioRes.obsProof),
        proved: true,
      }
    );
  });

const dischargeUnfoldMorphism = (
  model: Model,
  s0: SymbolicState,
  prem: readonly unknown[],
  m0: unknown,
  vSpec: unknown,
  fns: MorphFns
): Effect.Effect<
  Record<string, unknown>,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const sqRes = yield* dischargeObligation(
      model,
      s0.varNames,
      prem,
      symEq(
        yield* writing(apply(fns.tUnf, [m0])),
        yield* writing(
          apply(fns.fmapFn, [
            fns.morphFn,
            yield* writing(apply(fns.sUnf, [s0.state])),
          ])
        )
      )
    );
    return sqRes.proved
      ? {
          bisimilar: true,
          commute: sqRes.proof,
          kind: "bisimulation",
          mode: "coalgebra-morphism",
          proved: true,
          symbolic: true,
        }
      : failBisim(
          "coalgebra-morphism",
          "commute",
          decodeWitnessState(sqRes.counterexample, "s", vSpec)
        );
  });

const proveSymbolicMorphism = (
  database: LogicDatabase,
  spec: Record<string, unknown>,
  src: Record<string, unknown>,
  fns: MorphFns
): Effect.Effect<
  Record<string, unknown>,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const vSpec = yield* validateVarsSpec(
      src.vars === undefined ? spec : src,
      "proof/bisim"
    );
    const model = new Model(database.facts, database.rules);
    const s0 = buildSymbolicState("s", vSpec);
    const prem = [
      ...s0.guards,
      yield* evalOptionalStateFormula(
        fns.invFn,
        s0.state,
        "proof/bisim invariant"
      ),
    ];
    const m0 = yield* writing(apply(fns.morphFn, [s0.state]));
    if (
      fns.fmapFn !== undefined &&
      fns.sUnf !== undefined &&
      fns.tUnf !== undefined
    ) {
      return yield* dischargeUnfoldMorphism(model, s0, prem, m0, vSpec, fns);
    }
    let obsP: unknown;
    if (fns.sObs !== undefined && fns.tObs !== undefined) {
      const oR = yield* dischargeObligation(
        model,
        s0.varNames,
        prem,
        symEq(
          yield* writing(apply(fns.tObs, [m0])),
          yield* writing(apply(fns.sObs, [s0.state]))
        )
      );
      if (!oR.proved) {
        return failBisim(
          "coalgebra-morphism",
          "observation",
          decodeWitnessState(oR.counterexample, "s", vSpec)
        );
      }
      obsP = oR.proof;
    }
    if (
      fns.sStep === undefined ||
      (fns.tStep === undefined && fns.tNext === undefined)
    ) {
      return yield* proofSpecError(
        "proof/bisim",
        "coalgebra-morphism",
        "step/next required"
      );
    }
    const sNx = yield* writing(apply(fns.sStep, [s0.state]));
    const mNx = Array.isArray(sNx)
      ? yield* Effect.forEach(sNx, (c) => writing(apply(fns.morphFn, [c])))
      : yield* writing(apply(fns.morphFn, [sNx]));
    const cGoal =
      fns.tStep === undefined
        ? yield* evalSymbolicFormula(
            fns.tNext,
            [m0, mNx],
            "proof/bisim target.next"
          )
        : symEq(yield* writing(apply(fns.tStep, [m0])), mNx);
    const cRes = yield* dischargeObligation(model, s0.varNames, prem, cGoal);
    return cRes.proved
      ? {
          bisimilar: true,
          commute: cRes.proof,
          kind: "bisimulation",
          mode: "coalgebra-morphism",
          ...optionalField("observation", obsP),
          proved: true,
          symbolic: true,
        }
      : failBisim(
          "coalgebra-morphism",
          "commute",
          decodeWitnessState(cRes.counterexample, "s", vSpec)
        );
  });

const checkFiniteSeedChildren = (
  s: unknown,
  sCh: readonly unknown[],
  tCh: readonly unknown[],
  seedKeys: ReadonlySet<string>,
  morphFn: unknown
): Effect.Effect<
  {
    readonly fail?: Record<string, unknown>;
    readonly triples?: readonly EdgeTriple[];
  },
  EvaluationError
> =>
  Effect.gen(function* () {
    if (sCh.length !== tCh.length) {
      return {
        fail: failBisim("coalgebra-morphism", "commute", {
          seed: s,
          sourceChildren: sCh,
          targetChildren: tCh,
        }),
      };
    }
    const triples: EdgeTriple[] = [] as EdgeTriple[];
    for (let i = 0; i < sCh.length; i += 1) {
      const sc = sCh[i];
      const tc = tCh[i];
      const sk = valueKey(sc);
      if (!seedKeys.has(sk)) {
        return {
          fail: failBisim("coalgebra-morphism", "closure", {
            nextSeed: sc,
            seed: s,
          }),
        };
      }
      const mc = yield* call(morphFn, sc);
      if (!sameValue(tc, mc)) {
        return {
          fail: failBisim("coalgebra-morphism", "commute", {
            expected: mc,
            seed: s,
            targetNext: tc,
          }),
        };
      }
      triples.push([sk, valueKey(tc), valueKey(mc)]);
    }
    return { triples };
  });

const proveFiniteMorphism = (
  spec: Record<string, unknown>,
  src: Record<string, unknown>,
  fns: MorphFns
): Effect.Effect<Record<string, unknown>, EvaluationError> =>
  Effect.gen(function* () {
    const seeds = spec.seeds ?? src.seeds ?? src.init;
    if (
      !Array.isArray(seeds) ||
      seeds.length === 0 ||
      fns.sStep === undefined ||
      fns.tStep === undefined
    ) {
      return yield* proofSpecError(
        "proof/bisim",
        "coalgebra-morphism",
        "seeds/step required"
      );
    }
    const seedKeys = new Set(seeds.map((s) => valueKey(s)));
    const squares: (readonly [
      string,
      string,
      string,
      readonly EdgeTriple[],
    ])[] = [] as (readonly [string, string, string, readonly EdgeTriple[]])[];
    for (const s of seeds) {
      const mS = yield* call(fns.morphFn, s);
      const oS = fns.sObs === undefined ? null : yield* call(fns.sObs, s);
      const oT = fns.tObs === undefined ? null : yield* call(fns.tObs, mS);
      if (!sameValue(oS, oT)) {
        return failBisim("coalgebra-morphism", "observation", {
          seed: s,
          sourceObs: oS,
          targetObs: oT,
        });
      }
      const rawS = yield* call(fns.sStep, s);
      const rawT = yield* call(fns.tStep, mS);
      const chRes = yield* checkFiniteSeedChildren(
        s,
        Array.isArray(rawS) ? rawS : [rawS],
        Array.isArray(rawT) ? rawT : [rawT],
        seedKeys,
        fns.morphFn
      );
      if (chRes.fail !== undefined) {
        return chRes.fail;
      }
      squares.push([
        valueKey(s),
        valueKey(oS),
        valueKey(oT),
        chRes.triples as readonly EdgeTriple[],
      ]);
    }
    return {
      bisimilar: true,
      checkedSeeds: squares.length,
      kind: "bisimulation",
      mode: "coalgebra-morphism",
      proved: true,
      squares,
      symbolic: false,
    };
  });

export const proveCoalgebraMorphism = (
  database: LogicDatabase,
  spec: Record<string, unknown>
): Effect.Effect<
  Record<string, unknown>,
  EvaluationError,
  LionEnvironmentService
> =>
  Effect.gen(function* () {
    const morphFn = spec.morphism ?? spec.coalgebraMorphism;
    const src = spec.source ?? spec.left;
    const tgt = spec.target ?? spec.right;
    if (
      typeof morphFn !== "function" ||
      !isPlainObject(src) ||
      !isPlainObject(tgt)
    ) {
      return yield* proofSpecError(
        "proof/bisim",
        "coalgebra-morphism",
        "morphism/source/target required"
      );
    }
    const fns: MorphFns = {
      fmapFn: yield* optionalFunctionField(spec, "fmap", "proof/bisim"),
      invFn: yield* optionalFunctionField(
        spec.invariant === undefined ? src : spec,
        "invariant",
        "proof/bisim"
      ),
      morphFn,
      sObs: yield* optionalFunctionField(src, "observe", "proof/bisim source"),
      sStep: yield* optionalFunctionField(src, "step", "proof/bisim source"),
      sUnf: yield* optionalFunctionField(src, "unfold", "proof/bisim source"),
      tNext: yield* optionalFunctionField(tgt, "next", "proof/bisim target"),
      tObs: yield* optionalFunctionField(tgt, "observe", "proof/bisim target"),
      tStep: yield* optionalFunctionField(tgt, "step", "proof/bisim target"),
      tUnf: yield* optionalFunctionField(tgt, "unfold", "proof/bisim target"),
    };
    yield* checkPure(Object.values(fns), "coalgebra-morphism");
    return spec.vars !== undefined || src.vars !== undefined
      ? yield* proveSymbolicMorphism(database, spec, src, fns)
      : yield* proveFiniteMorphism(spec, src, fns);
  });

export const proveBisimulation = (
  database: LogicDatabase,
  spec: unknown
): Effect.Effect<
  Record<string, unknown>,
  EvaluationError,
  LionEnvironmentService
> => {
  if (!isPlainObject(spec)) {
    return optionsObjectError("proof/bisim", spec);
  }
  if (
    spec.morphism !== undefined ||
    spec.coalgebraMorphism !== undefined ||
    spec.mode === "coalgebra-morphism"
  ) {
    return proveCoalgebraMorphism(database, spec);
  }
  if (!(isPlainObject(spec.left) && isPlainObject(spec.right))) {
    return proofSpecError("proof/bisim", "spec", "left/right or morphism");
  }
  return spec.vars !== undefined || spec.left.vars !== undefined
    ? proveSymbolicBisim(database, spec, spec.left, spec.right)
    : proveFiniteBisim(spec, spec.left, spec.right);
};
