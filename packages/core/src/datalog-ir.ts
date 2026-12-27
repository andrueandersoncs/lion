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
const bestBucket = (
  g: RelGoal,
  env: ReadonlyMap<string, Val>,
  idx: PosIndex
) => {
  let [cands, hit] = [idx.byRel.get(g.rel) ?? [], false];
  for (let j = 0; j < g.args.length; j++) {
    const b = resolveArg(g.args[j] as LogicArg, env);
    if (b) {
      const bk = idx.byRelArg.get(`${g.rel}#${j}=${valKey(b)}`) ?? [];
      [hit, cands] = [true, bk.length < cands.length ? bk : cands];
    }
  }
  return { cands, hit };
};

const stepGoal = (
  g: BodyGoal,
  states: readonly MatchState[],
  ctx: MatchCtx,
  override?: readonly GroundAtom[]
): MatchBodyResult => {
  const { cong, egdPremises: ep, hiLoCong: hl, negOracle: no } = ctx;
  const next: MatchState[] = [];
  const guardEgd = hl
    ? { negKeys: hl.egdNeg ?? [], posKeys: hl.egdPos ?? [] }
    : ep;
  const runGuard =
    g.tag === "filter" || g.tag === "compute"
      ? createGuardRunner(
          g,
          states.length,
          hl ? hl.cong : cong,
          hl ? hl.egdVals : (ep.egdVals ?? []),
          ctx.valToTerm,
          Boolean(ctx.hasEgds && (g.tag === "filter" || !g.congruenceSafe))
        )
      : undefined;
  const withEgd = (
    st: MatchState,
    env = st.env,
    ex?: string,
    p = ep
  ): MatchState => ({
    ...(st.overApprox ? { overApprox: true } : {}),
    env,
    negKeys: dedup([...st.negKeys, ...p.negKeys]),
    posKeys: dedup([...st.posKeys, ...(ex ? [ex] : []), ...p.posKeys]),
    usedEgd: true,
  });
  const congEq = (a: Val, b: Val) =>
    cong.eqs.length > 0 && cong.areEqual(ctx.valToTerm(a), ctx.valToTerm(b));
  const checkEq = (st: MatchState, a: Val, b: Val): void => {
    if (valEq(a, b) || congEq(a, b)) {
      next.push(valEq(a, b) ? st : withEgd(st));
    }
  };
  for (const st of states) {
    if (g.tag === "pos") {
      const raw = override ?? ctx.posIndex.byRel.get(g.goal.rel) ?? [];
      const cands =
        !override && cong.eqs.length === 0 && raw.length > 8
          ? bestBucket(g.goal, st.env, ctx.posIndex).cands
          : raw;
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
      no?.negAtoms?.set(k, { args: resolved, rel: g.goal.rel });
      const sp = no?.safePreNeg;
      const blocked = sp
        ? !sp.preRels.has(g.goal.rel) ||
          resolved.some((v) => hasUnknownVal(v) || containsHole(v)) ||
          sp.hiPre.has(k)
        : ctx.negBlocked.has(k) ||
          Boolean(
            no?.cong.eqs.length &&
              isCongruentToAtom(
                g.goal.rel,
                resolved,
                no.atomsByRel.get(g.goal.rel) ?? [],
                no.cong,
                ctx.valToTerm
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
        next.push({ ...st, env: new Map(st.env).set(g.right.name, lv) });
      } else if (rv && g.left.tag === "var") {
        next.push({ ...st, env: new Map(st.env).set(g.left.name, rv) });
      }
    } else {
      const ev = (runGuard as NonNullable<typeof runGuard>)(st.env);
      if (ev.status === "fail") {
        return { states: [], steering: EXPAND_ERR };
      }
      if (ev.status !== "ok") {
        if (hl && g.tag !== "filter") {
          return { hiHasUnresolvedBind: true, states: [] };
        }
        if (hl && !hl.noOverApprox) {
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
        const ex = base.env.get(g.targetVar);
        ex === undefined
          ? next.push({
              ...base,
              env: new Map(base.env).set(g.targetVar, out.value as Val),
            })
          : checkEq(base, ex, out.value as Val);
      }
    }
  }
  return { states: next };
};
const EMPTY_EGD: EgdPremises = { posKeys: [], negKeys: [] };
/** Solves a rule body against `PosIndex` with selectivity-ordered join planning & canonical `posKeys`. */
const matchBodyWithIndex = (
  body: readonly BodyGoal[],
  ctx: MatchCtx,
  seedIdx?: number,
  seedAtoms?: readonly GroundAtom[]
): MatchBodyResult => {
  let states: MatchState[] = [{ env: new Map(), posKeys: [], negKeys: [] }];
  const pending = body.map((_, i) => i);
  const guarded = body.some((g) => g.tag === "filter" || g.tag === "compute");
  const reorder = !(guarded || ctx.hasEgds) && ctx.cong.eqs.length === 0;
  const posOrder: number[] = [];
  const seeded = Boolean(seedAtoms && seedIdx !== undefined && body[seedIdx]);
  const posSlot = (k: number) =>
    body.slice(0, k).filter((b) => b.tag === "pos").length;
  let seedSlot = -1;
  const step = (idx: number, sa?: readonly GroundAtom[]) => {
    const g = body[idx] as BodyGoal;
    const r = stepGoal(g, states, ctx, sa);
    if (r.steering || r.hiHasUnresolvedBind || r.states.length === 0) {
      return { ...r, states: [] };
    }
    states = [...r.states];
    if (reorder && g.tag === "pos") {
      posOrder.push(posSlot(idx));
    }
    return undefined;
  };
  if (seeded && !guarded) {
    seedSlot = posSlot(seedIdx as number);
    const stop = step(
      pending.splice(seedIdx as number, 1)[0] as number,
      seedAtoms
    );
    if (stop) {
      return stop;
    }
  }
  for (let progress = true; pending.length > 0 && progress; ) {
    progress = false;
    for (const pass of [false, true]) {
      let [pick, bestSc] = [-1, Number.POSITIVE_INFINITY];
      const env0 = (states[0] as MatchState).env;
      for (let i = 0; i < pending.length; i++) {
        const g = body[pending[i] as number] as BodyGoal;
        const opaque = g.tag === "compute" && !g.congruenceSafe;
        if (opaque !== pass || !isGoalReady(g, states)) {
          continue;
        }
        let sc = -2;
        if (reorder && !pass && pending.length > 1) {
          const b =
            g.tag === "pos"
              ? bestBucket(g.goal, env0, ctx.posIndex)
              : undefined;
          sc = b ? b.cands.length + (b.hit ? 0 : 1_000_000) : -1;
        }
        if (sc < bestSc) {
          [pick, bestSc] = [i, sc];
          if (sc <= 0) {
            break;
          }
        }
      }
      if (pick === -1) {
        continue;
      }
      const idx = pending.splice(pick, 1)[0] as number;
      const sa = seeded && guarded && idx === seedIdx ? seedAtoms : undefined;
      progress = true;
      const stop = step(idx, sa);
      if (stop) {
        return stop;
      }
      break;
    }
  }
  if (pending.length > 0) {
    return { states: [], steering: wait("unschedulable-goal") };
  }
  const perm = reorder && posOrder.some((s, k) => s !== k);
  if (!(perm || (!reorder && seedSlot > 0))) {
    return { states };
  }
  const inv = perm ? posOrder.map((_, k) => posOrder.indexOf(k)) : [];
  return {
    states: states.map((s) => ({
      ...s,
      posKeys: perm
        ? inv.map((i) => s.posKeys[i] as string)
        : s.posKeys[0] === undefined
          ? s.posKeys
          : [
              ...s.posKeys.slice(1, seedSlot + 1),
              s.posKeys[0],
              ...s.posKeys.slice(seedSlot + 1),
            ],
    })),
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
  const safe = cong.eqs.length > 0 ? cong.clone() : cong;
  const oracle = negOracle
    ? negOracle.cong.eqs.length > 0
      ? { ...negOracle, cong: negOracle.cong.clone() }
      : negOracle
    : safe.eqs.length > 0 && negBlocked.size > 0
      ? {
          atomsByRel: buildPosIndex(
            posAtoms.filter((a) => negBlocked.has(atomKey(a.rel, a.args)))
          ).byRel,
          cong: safe,
        }
      : undefined;
  const ep =
    egdPremises.egdVals === undefined && safe.eqs.length > 0
      ? { ...egdPremises, egdVals: collectCongVals(posAtoms, safe) }
      : egdPremises;
  return matchBodyWithIndex(body, {
    cong: safe,
    egdPremises: ep,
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
    const full = matchBodyWithIndex(body, ctx);
    const pr =
      full.steering ||
      full.hiHasUnresolvedBind ||
      !posOpt ||
      body.some((g) => g.tag === "neg") ||
      !full.states.some((m) => m.usedEgd)
        ? undefined
        : matchBodyWithIndex(body, {
            ...ctx,
            cong: posOpt.cong,
            egdPremises: posOpt,
          });
    if (!pr || pr.steering || pr.hiHasUnresolvedBind) {
      return full;
    }
    const ek = (e: ReadonlyMap<string, Val>) =>
      valKey({ fields: [...e], tag: "obj" });
    const clean = pr.states.filter((m) =>
      m.posKeys.every((pk) => !posOpt?.negTainted?.has(pk))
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
