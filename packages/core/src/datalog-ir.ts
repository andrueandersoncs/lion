/**
 * Datalog+- AST, WFS De Bruijn certificate types, and Lisp-in-Logic
 * deferral-aware goal matching (`Outcome.wait` until variables are bound).
 */
import {
  atomKey,
  buildPosIndex,
  collectCongVals,
  dedup,
  type GroundAtom,
  type GroundRuleInstance,
  hasUnknownVal,
  isCongruentToAtom,
  type NegOracle,
  type PosIndex,
  type WfsProofRecord,
} from "./datalog-egd.ts";
import { createGuardRunner } from "./datalog-peers.ts";
import { err, type Outcome, wait } from "./effect.ts";
import type { CongruenceEngine, FTerm } from "./euf-chase.ts";
import { containsHole, type Val, valEq, valKey } from "./value.ts";

export type LogicArg =
  | { readonly tag: "var"; readonly name: string }
  | { readonly tag: "val"; readonly value: Val };

export interface RelGoal {
  readonly args: readonly LogicArg[];
  readonly rel: string;
}

interface GuardGoal<T> {
  readonly evalFn: (
    env: ReadonlyMap<string, Val>,
    normVal?: (v: Val) => Outcome<Val, string>
  ) => Outcome<T, string>;
  readonly freeVars: readonly string[];
  readonly sourceExpr?: unknown;
}

export type BodyGoal =
  | { readonly tag: "pos"; readonly goal: RelGoal }
  | { readonly tag: "neg"; readonly goal: RelGoal }
  | { readonly tag: "eq"; readonly left: LogicArg; readonly right: LogicArg }
  | ({ readonly tag: "filter" } & GuardGoal<boolean>)
  | ({
      readonly tag: "compute";
      readonly targetVar: string;
      readonly congruenceSafe?: boolean;
    } & GuardGoal<Val>);

export interface DatalogRule {
  readonly body: readonly BodyGoal[];
  readonly egdEq?: readonly [LogicArg, LogicArg];
  readonly existsVars?: readonly string[];
  readonly head?: RelGoal;
  readonly id: string;
}

export interface WfsRoundSnapshot {
  readonly egdNeg?: readonly string[];
  readonly egdPos?: readonly string[];
  readonly hi: ReadonlySet<string>;
  readonly hiCong?: CongruenceEngine;
  readonly hiEgdNeg?: readonly string[];
  readonly hiEgdPos?: readonly string[];
  readonly lo: ReadonlySet<string>;
  readonly loCong?: CongruenceEngine;
  readonly proofs: ReadonlyMap<string, WfsProofRecord>;
}

export interface WfsSnapshot {
  readonly atomsByKey: ReadonlyMap<string, GroundAtom>;
  readonly baseKeys: ReadonlySet<string>;
  readonly cong: CongruenceEngine;
  readonly converged: boolean;
  readonly egdNeg?: readonly string[];
  readonly egdPos?: readonly string[];
  readonly egdVals?: readonly Val[];
  readonly groundedByKey: ReadonlyMap<string, GroundRuleInstance>;
  readonly hiCong?: CongruenceEngine;
  readonly hiEgdNeg?: readonly string[];
  readonly hiEgdPos?: readonly string[];
  readonly hiKeys: ReadonlySet<string>;
  readonly hiOverApproxRules?: ReadonlyMap<string, GroundRuleInstance>;
  readonly inconsistent: boolean;
  readonly loKeys: ReadonlySet<string>;
  readonly negAtoms?: ReadonlyMap<string, GroundAtom>;
  readonly proofs: ReadonlyMap<string, WfsProofRecord>;
  readonly rounds: readonly WfsRoundSnapshot[];
  readonly ruleUids?: readonly number[];
  readonly steering?: Outcome<never, string>;
}

export interface HiLoCong {
  readonly cong: CongruenceEngine;
  readonly egdNeg?: readonly string[];
  readonly egdPos?: readonly string[];
  readonly egdVals: readonly Val[];
  readonly noOverApprox?: boolean;
}

export interface PositiveStepResult {
  readonly cong: CongruenceEngine;
  readonly converged: boolean;
  readonly deferredSchemaErr?: Outcome<never, string> | undefined;
  readonly derived: Set<string>;
  readonly egdConflict: "ok" | "conflict" | "budget";
  readonly egdNeg: readonly string[];
  readonly egdPos: readonly string[];
  readonly egdVals: readonly Val[];
  readonly hasCycle?: boolean | undefined;
  readonly hiHasUnresolvedBind?: boolean | undefined;
  readonly overApproxGrounded?: ReadonlyMap<string, GroundRuleInstance>;
  readonly proofs: Map<string, WfsProofRecord>;
  readonly steering?: Outcome<never, string> | undefined;
  readonly usedOverApprox?: boolean | undefined;
}
export type SafePreNeg = NonNullable<NegOracle["safePreNeg"]>;
export interface EgdPremises {
  readonly egdVals?: readonly Val[];
  readonly negKeys: readonly string[];
  readonly posKeys: readonly string[];
}
export interface EgdMatchOpt extends EgdPremises {
  readonly cong: CongruenceEngine;
  readonly negTainted?: ReadonlySet<string>;
}
export interface MatchBodyResult {
  readonly hiHasUnresolvedBind?: boolean | undefined;
  readonly states: readonly MatchState[];
  readonly steering?: Outcome<never, string>;
}
export interface MatchState {
  readonly env: Map<string, Val>;
  readonly negKeys: string[];
  readonly overApprox?: boolean | undefined;
  readonly posKeys: string[];
  readonly usedEgd?: boolean | undefined;
}

export const resolveArg = (
  a: LogicArg,
  env: ReadonlyMap<string, Val>
): Val | undefined => (a.tag === "val" ? a.value : env.get(a.name));

const isGoalReady = (g: BodyGoal, states: readonly MatchState[]): boolean =>
  states.length === 0 ||
  g.tag === "pos" ||
  (g.tag === "neg"
    ? g.goal.args.every(
        (a) => a.tag === "val" || states.every((s) => s.env.has(a.name))
      )
    : g.tag === "eq"
      ? g.left.tag === "val" ||
        g.right.tag === "val" ||
        states.every(
          (s) =>
            s.env.has((g.left as { name: string }).name) ||
            s.env.has((g.right as { name: string }).name)
        )
      : g.freeVars.every((v) => states.every((s) => s.env.has(v))));

interface MatchCtx {
  readonly cong: CongruenceEngine;
  readonly egdPremises: EgdPremises;
  readonly hasEgds?: boolean;
  readonly hiLoCong?: HiLoCong;
  readonly negBlocked: ReadonlySet<string>;
  readonly negOracle?: NegOracle;
  readonly posIndex: PosIndex;
  readonly valToTerm: (v: Val) => FTerm;
}

const EXPAND_ERR = err("Goal Skolem normalization exceeded limit or hit cycle");

const stepGoal = (
  g: BodyGoal,
  states: readonly MatchState[],
  ctx: MatchCtx,
  overrideCandidates?: readonly GroundAtom[]
): MatchBodyResult => {
  const {
    cong,
    egdPremises,
    hiLoCong,
    negBlocked,
    negOracle,
    posIndex,
    valToTerm,
  } = ctx;
  const next: MatchState[] = [];
  const guardEgd = hiLoCong
    ? { negKeys: hiLoCong.egdNeg ?? [], posKeys: hiLoCong.egdPos ?? [] }
    : egdPremises;
  const runGuard =
    g.tag === "filter" || g.tag === "compute"
      ? createGuardRunner(
          g,
          states.length,
          hiLoCong ? hiLoCong.cong : cong,
          hiLoCong ? hiLoCong.egdVals : (egdPremises.egdVals ?? []),
          valToTerm,
          Boolean(ctx.hasEgds && (g.tag === "filter" || !g.congruenceSafe))
        )
      : undefined;
  const withEgd = (
    st: MatchState,
    env = st.env,
    ex?: string,
    p: EgdPremises = egdPremises
  ): MatchState => ({
    ...(st.overApprox ? { overApprox: true } : {}),
    env,
    negKeys: dedup([...st.negKeys, ...p.negKeys]),
    posKeys: dedup([...st.posKeys, ...(ex ? [ex] : []), ...p.posKeys]),
    usedEgd: true,
  });
  const congEq = (a: Val, b: Val) =>
    cong.eqs.length > 0 && cong.areEqual(valToTerm(a), valToTerm(b));
  const checkEq = (st: MatchState, a: Val, b: Val): void => {
    if (valEq(a, b) || congEq(a, b)) {
      next.push(valEq(a, b) ? st : withEgd(st));
    }
  };
  const bindVar = (st: MatchState, name: string, v: Val): void => {
    next.push({ ...st, env: new Map(st.env).set(name, v) });
  };
  for (const st of states) {
    if (g.tag === "pos") {
      let cands = overrideCandidates ?? posIndex.byRel.get(g.goal.rel) ?? [];
      if (!overrideCandidates && cong.eqs.length === 0 && cands.length > 8) {
        for (let j = 0; j < g.goal.args.length; j++) {
          const b = resolveArg(g.goal.args[j] as LogicArg, st.env);
          const bk = b
            ? (posIndex.byRelArg.get(`${g.goal.rel}#${j}=${valKey(b)}`) ?? [])
            : undefined;
          if (bk && bk.length < cands.length) {
            cands = bk;
          }
        }
      }
      for (const atom of cands) {
        if (
          atom.rel !== g.goal.rel ||
          atom.args.length !== g.goal.args.length
        ) {
          continue;
        }
        const nextEnv = new Map(st.env);
        let [matched, usedCong] = [true, false];
        for (let j = 0; j < g.goal.args.length && matched; j++) {
          const [arg, av] = [g.goal.args[j] as LogicArg, atom.args[j] as Val];
          const b = resolveArg(arg, nextEnv);
          if (b === undefined) {
            if (arg.tag === "var") {
              nextEnv.set(arg.name, av);
            }
          } else if (!valEq(b, av)) {
            if (congEq(b, av)) {
              usedCong = true;
            } else {
              matched = false;
            }
          }
        }
        if (matched) {
          const ak = atomKey(atom.rel, atom.args);
          next.push(
            usedCong
              ? withEgd(st, nextEnv, ak)
              : { ...st, env: nextEnv, posKeys: [...st.posKeys, ak] }
          );
        }
      }
    } else if (g.tag === "neg") {
      const resolved = g.goal.args.map((a) => resolveArg(a, st.env));
      if (!resolved.every((v): v is Val => v !== undefined)) {
        continue;
      }
      const k = atomKey(g.goal.rel, resolved);
      negOracle?.negAtoms?.set(k, { args: resolved, rel: g.goal.rel });
      const sp = negOracle?.safePreNeg;
      const blocked = sp
        ? !sp.preRels.has(g.goal.rel) ||
          resolved.some((v) => hasUnknownVal(v) || containsHole(v)) ||
          sp.hiPre.has(k)
        : negBlocked.has(k) ||
          Boolean(
            negOracle?.cong.eqs.length &&
              isCongruentToAtom(
                g.goal.rel,
                resolved,
                negOracle.atomsByRel.get(g.goal.rel) ?? [],
                negOracle.cong,
                valToTerm
              )
          );
      if (!blocked) {
        next.push({ ...st, env: new Map(st.env), negKeys: [...st.negKeys, k] });
      }
    } else if (g.tag === "eq") {
      const [lv, rv] = [
        resolveArg(g.left, st.env),
        resolveArg(g.right, st.env),
      ];
      if (lv && rv) {
        checkEq(st, lv, rv);
      } else if (lv && g.right.tag === "var") {
        bindVar(st, g.right.name, lv);
      } else if (rv && g.left.tag === "var") {
        bindVar(st, g.left.name, rv);
      }
    } else {
      const ev = (runGuard as NonNullable<typeof runGuard>)(st.env);
      if (ev.status !== "ok") {
        if (ev.status === "fail") {
          return { states: [], steering: EXPAND_ERR };
        }
        if (hiLoCong && g.tag !== "filter") {
          return { hiHasUnresolvedBind: true, states: [] };
        }
        if (hiLoCong && !hiLoCong.noOverApprox) {
          next.push({ ...st, overApprox: true });
        }
        continue;
      }
      const out = ev.res as Outcome<boolean | Val, string>;
      if (out.tag !== "ok") {
        return { states: [], steering: out as Outcome<never, string> };
      }
      const base = ev.usedEgd ? withEgd(st, st.env, undefined, guardEgd) : st;
      if (g.tag === "filter") {
        if (out.value) {
          next.push(base);
        }
      } else {
        const val = out.value as Val;
        const ex = base.env.get(g.targetVar);
        ex === undefined
          ? bindVar(base, g.targetVar, val)
          : checkEq(base, ex, val);
      }
    }
  }
  return { states: next };
};

const EMPTY_EGD: EgdPremises = { posKeys: [], negKeys: [] };

/**
 * Solves a rule body against a prebuilt `PosIndex` (optionally seeding one positive goal
 * from a semi-naive delta slice `seedAtoms`).
 */
const matchBodyWithIndex = (
  body: readonly BodyGoal[],
  ctx: MatchCtx,
  seedGoalIdx?: number,
  seedAtoms?: readonly GroundAtom[]
): MatchBodyResult => {
  let states: MatchState[] = [{ env: new Map(), posKeys: [], negKeys: [] }];
  const pending = body.map((_, idx) => idx);
  const hasGuarded = body.some(
    (g) => g.tag === "filter" || g.tag === "compute"
  );
  const isSeeded = Boolean(
    seedAtoms &&
      seedGoalIdx !== undefined &&
      seedGoalIdx >= 0 &&
      seedGoalIdx < body.length
  );
  let seedSlot = -1;
  const step = (goal: BodyGoal, sa?: readonly GroundAtom[]) => {
    const r = stepGoal(goal, states, ctx, sa);
    const bad =
      r.steering !== undefined ||
      r.hiHasUnresolvedBind ||
      r.states.length === 0;
    if (!bad) {
      states = [...r.states];
    }
    return bad ? { ...r, states: [] } : undefined;
  };
  if (isSeeded && !hasGuarded) {
    const sIdx = seedGoalIdx as number;
    seedSlot = body.slice(0, sIdx).filter((b) => b.tag === "pos").length;
    const stop = step(
      body[pending.splice(sIdx, 1)[0] as number] as BodyGoal,
      seedAtoms
    );
    if (stop) {
      return stop;
    }
  }
  const isOpaqueBind = (g: BodyGoal) =>
    g.tag === "compute" && !g.congruenceSafe;
  for (let progress = true; pending.length > 0 && progress; ) {
    progress = false;
    for (const pass of [false, true]) {
      for (let i = 0; i < pending.length; i++) {
        const idx = pending[i] as number;
        const g = body[idx] as BodyGoal;
        if (isOpaqueBind(g) !== pass || !isGoalReady(g, states)) {
          continue;
        }
        pending.splice(i--, 1);
        progress = true;
        const stop = step(
          g,
          isSeeded && hasGuarded && idx === seedGoalIdx ? seedAtoms : undefined
        );
        if (stop) {
          return stop;
        }
      }
      if (progress) {
        break;
      }
    }
  }
  if (pending.length > 0) {
    return { states: [], steering: wait("unschedulable-goal") };
  }
  return {
    states:
      seedSlot <= 0
        ? states
        : states.map((s) =>
            s.posKeys[0] === undefined
              ? s
              : {
                  ...s,
                  posKeys: [
                    ...s.posKeys.slice(1, seedSlot + 1),
                    s.posKeys[0],
                    ...s.posKeys.slice(seedSlot + 1),
                  ],
                }
          ),
  };
};

/** Solves a rule body against `posAtoms` and `negBlocked`, respecting deferral and steering signals. */
export const matchBody = (
  body: readonly BodyGoal[],
  posAtoms: readonly GroundAtom[],
  negBlocked: ReadonlySet<string>,
  cong: CongruenceEngine,
  valToTerm: (v: Val) => FTerm,
  egdPremises: EgdPremises = EMPTY_EGD,
  negOracle?: NegOracle,
  hasEgds = cong.eqs.length > 0,
  hiLoCong?: HiLoCong
): MatchBodyResult => {
  const safeCong = cong.eqs.length > 0 ? cong.clone() : cong;
  const oracle = negOracle
    ? negOracle.cong.eqs.length > 0
      ? { ...negOracle, cong: negOracle.cong.clone() }
      : negOracle
    : safeCong.eqs.length > 0 && negBlocked.size > 0
      ? {
          atomsByRel: buildPosIndex(
            posAtoms.filter((a) => negBlocked.has(atomKey(a.rel, a.args)))
          ).byRel,
          cong: safeCong,
        }
      : undefined;
  return matchBodyWithIndex(body, {
    cong: safeCong,
    egdPremises:
      egdPremises.egdVals === undefined && safeCong.eqs.length > 0
        ? { ...egdPremises, egdVals: collectCongVals(posAtoms, safeCong) }
        : egdPremises,
    hasEgds,
    ...(hiLoCong ? { hiLoCong } : {}),
    negBlocked,
    ...(oracle ? { negOracle: oracle } : {}),
    posIndex: buildPosIndex(posAtoms),
    valToTerm,
  });
};

/** Evaluates a rule body either semi-naively over `prevDeltaByRel` or fully over `posIndex` (prefixing untainted `posOpt` matches). */
export const matchRuleBody = (
  body: readonly BodyGoal[],
  posIndex: PosIndex,
  negBlocked: ReadonlySet<string>,
  cong: CongruenceEngine,
  valToTerm: (v: Val) => FTerm,
  egdPremises: EgdPremises,
  prevDeltaByRel: ReadonlyMap<string, readonly GroundAtom[]> | undefined,
  negOracle?: NegOracle,
  posOpt?: EgdMatchOpt,
  hasEgds = false,
  hiLoCong?: HiLoCong
): MatchBodyResult => {
  const ctx: MatchCtx = {
    cong,
    egdPremises,
    hasEgds,
    ...(hiLoCong ? { hiLoCong } : {}),
    negBlocked,
    ...(negOracle ? { negOracle } : {}),
    posIndex,
    valToTerm,
  };
  if (prevDeltaByRel === undefined) {
    const ok = (r: MatchBodyResult) => !(r.steering || r.hiHasUnresolvedBind);
    const full = matchBodyWithIndex(body, ctx);
    if (
      !(ok(full) && posOpt) ||
      body.some((g) => g.tag === "neg") ||
      !full.states.some((m) => m.usedEgd)
    ) {
      return full;
    }
    const pr = matchBodyWithIndex(body, {
      ...ctx,
      cong: posOpt.cong,
      egdPremises: posOpt,
    });
    if (!ok(pr)) {
      return full;
    }
    const ek = (e: ReadonlyMap<string, Val>) =>
      valKey({ fields: [...e], tag: "obj" });
    const clean = pr.states.filter((m) =>
      m.posKeys.every((pk) => !posOpt.negTainted?.has(pk))
    );
    const seen = new Set(clean.map((m) => ek(m.env)));
    return {
      states: [...clean, ...full.states.filter((m) => !seen.has(ek(m.env)))],
    };
  }
  const all: MatchState[] = [];
  for (const [gIdx, g] of body.entries()) {
    const seed = g.tag === "pos" ? prevDeltaByRel.get(g.goal.rel) : undefined;
    if (!seed?.length) {
      continue;
    }
    const mr = matchBodyWithIndex(body, ctx, gIdx, seed);
    if (mr.steering || mr.hiHasUnresolvedBind) {
      return mr;
    }
    all.push(...mr.states);
  }
  return { states: all };
};
