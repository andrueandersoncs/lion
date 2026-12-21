/**
 * Datalog+- AST, WFS De Bruijn certificate types, and Lisp-in-Logic
 * deferral-aware goal matching (`Outcome.wait` until variables are bound).
 */
import {
  addAtomToPosIndex,
  atomKey,
  buildPosIndex,
  type GroundAtom,
  type GroundRuleInstance,
  hasUnknownVal,
  isCongruentToAtom,
  type NegOracle,
  type PosIndex,
  pushMap,
  type WfsProofRecord,
} from "./datalog-egd.ts";
import { type Outcome, wait } from "./effect.ts";
import type { CongruenceEngine, FTerm } from "./euf-chase.ts";
import { containsHole, type Val, valEq, valKey } from "./value.ts";

export {
  addAtomToPosIndex,
  atomKey,
  createPosIndex,
  type DerivCert,
  type GroundAtom,
  type GroundRuleInstance,
  type PosIndex,
  type WfsCert,
  type WfsProofRecord,
} from "./datalog-egd.ts";

export type LogicArg =
  | { readonly tag: "var"; readonly name: string }
  | { readonly tag: "val"; readonly value: Val };

export interface RelGoal {
  readonly args: readonly LogicArg[];
  readonly rel: string;
}

export type BodyGoal =
  | { readonly tag: "pos"; readonly goal: RelGoal }
  | { readonly tag: "neg"; readonly goal: RelGoal }
  | { readonly tag: "eq"; readonly left: LogicArg; readonly right: LogicArg }
  | {
      readonly tag: "filter";
      readonly freeVars: readonly string[];
      readonly sourceExpr?: unknown;
      readonly evalFn: (
        env: ReadonlyMap<string, Val>
      ) => Outcome<boolean, string>;
    }
  | {
      readonly tag: "compute";
      readonly targetVar: string;
      readonly freeVars: readonly string[];
      readonly congruenceSafe?: boolean;
      readonly sourceExpr?: unknown;
      readonly evalFn: (env: ReadonlyMap<string, Val>) => Outcome<Val, string>;
    };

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
  readonly inconsistent: boolean;
  readonly loKeys: ReadonlySet<string>;
  readonly negAtoms?: ReadonlyMap<string, GroundAtom>;
  readonly proofs: ReadonlyMap<string, WfsProofRecord>;
  readonly rounds: readonly WfsRoundSnapshot[];
  readonly ruleUids?: readonly number[];
  readonly steering?: Outcome<never, string>;
}

export interface StepScratch {
  readonly atoms: Map<string, GroundAtom>;
  readonly cong: CongruenceEngine;
  readonly derived: Set<string>;
  readonly egdNeg: Set<string>;
  readonly egdPos: Set<string>;
  readonly egdValKeys: Set<string>;
  readonly egdVals: Val[];
  readonly grounded: Map<string, GroundRuleInstance>;
  readonly negTainted: Set<string>;
  readonly posState:
    | {
        readonly cong: CongruenceEngine;
        readonly keys: Set<string>;
        readonly posKeys: Set<string>;
        readonly vals: Val[];
      }
    | undefined;
  readonly proofs: Map<string, WfsProofRecord>;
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
  readonly proofs: Map<string, WfsProofRecord>;
  readonly steering?: Outcome<never, string> | undefined;
}
export interface SafePreNeg {
  readonly hiPre: ReadonlySet<string>;
  readonly preRels: ReadonlySet<string>;
}
export interface EgdPremises {
  readonly negKeys: readonly string[];
  readonly posKeys: readonly string[];
}
export interface MatchBodyResult {
  readonly states: readonly MatchState[];
  readonly steering?: Outcome<never, string>;
}
export interface MatchState {
  readonly env: Map<string, Val>;
  readonly negKeys: string[];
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
        (a) => a.tag === "val" || states.every((st) => st.env.has(a.name))
      )
    : g.tag === "eq"
      ? g.left.tag === "val" ||
        g.right.tag === "val" ||
        states.every(
          (st) =>
            st.env.has((g.left as { name: string }).name) ||
            st.env.has((g.right as { name: string }).name)
        )
      : g.freeVars.every((v) => states.every((st) => st.env.has(v))));

const stepGoal = (
  g: BodyGoal,
  states: readonly MatchState[],
  posIndex: PosIndex,
  negBlocked: ReadonlySet<string>,
  cong: CongruenceEngine,
  valToTerm: (v: Val) => FTerm,
  egdPremises: EgdPremises,
  overrideCandidates?: readonly GroundAtom[],
  negOracle?: NegOracle
): MatchBodyResult => {
  const next: MatchState[] = [];
  const memo =
    (g.tag === "filter" || g.tag === "compute") &&
    g.sourceExpr !== undefined &&
    g.freeVars.length > 0 &&
    states.length > 1
      ? new Map<string, Outcome<boolean | Val, string>>()
      : undefined;
  const runMemo = <T extends boolean | Val>(
    vars: readonly string[],
    env: ReadonlyMap<string, Val>,
    fn: (e: ReadonlyMap<string, Val>) => Outcome<T, string>
  ): Outcome<T, string> => {
    if (!memo) {
      return fn(env);
    }
    const extra = [...env.entries()]
      .filter(([ek]) => !ek.startsWith("?"))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([ek, ev]) => [ek, valKey(ev)] as const);
    const k = JSON.stringify([
      vars.map((v) => (env.has(v) ? valKey(env.get(v) as Val) : null)),
      extra,
    ]);
    const out = (memo.get(k) as Outcome<T, string> | undefined) ?? fn(env);
    memo.set(k, out);
    return out;
  };
  const withEgd = (
    st: MatchState,
    env = st.env,
    extra?: string
  ): MatchState => ({
    env,
    negKeys: [...new Set([...st.negKeys, ...egdPremises.negKeys])],
    posKeys: [
      ...new Set(
        extra
          ? [...st.posKeys, extra, ...egdPremises.posKeys]
          : [...st.posKeys, ...egdPremises.posKeys]
      ),
    ],
    usedEgd: true,
  });
  const checkEq = (st: MatchState, a: Val, b: Val): void => {
    if (valEq(a, b)) {
      next.push(st);
    } else if (
      cong.eqs.length > 0 &&
      cong.areEqual(valToTerm(a), valToTerm(b))
    ) {
      next.push(withEgd(st));
    }
  };
  const bindVar = (st: MatchState, name: string, v: Val): void => {
    const nextEnv = new Map(st.env);
    nextEnv.set(name, v);
    next.push({ ...st, env: nextEnv });
  };
  for (const st of states) {
    if (g.tag === "pos") {
      let candidates =
        overrideCandidates ?? posIndex.byRel.get(g.goal.rel) ?? [];
      if (
        !overrideCandidates &&
        cong.eqs.length === 0 &&
        candidates.length > 8
      ) {
        for (let j = 0; j < g.goal.args.length; j++) {
          const bound = resolveArg(g.goal.args[j] as LogicArg, st.env);
          const bucket =
            bound === undefined
              ? undefined
              : (posIndex.byRelArg.get(`${g.goal.rel}#${j}=${valKey(bound)}`) ??
                []);
          if (bucket && bucket.length < candidates.length) {
            candidates = bucket;
          }
        }
      }
      for (const atom of candidates) {
        if (
          atom.rel !== g.goal.rel ||
          atom.args.length !== g.goal.args.length
        ) {
          continue;
        }
        const nextEnv = new Map(st.env);
        let matched = true;
        let usedCong = false;
        for (let j = 0; j < g.goal.args.length; j++) {
          const arg = g.goal.args[j] as LogicArg;
          const av = atom.args[j] as Val;
          const bound = resolveArg(arg, nextEnv);
          if (bound === undefined) {
            if (arg.tag === "var") {
              nextEnv.set(arg.name, av);
            }
          } else if (!valEq(bound, av)) {
            if (
              cong.eqs.length > 0 &&
              cong.areEqual(valToTerm(bound), valToTerm(av))
            ) {
              usedCong = true;
            } else {
              matched = false;
              break;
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
      if (resolved.every((v): v is Val => v !== undefined)) {
        const k = atomKey(g.goal.rel, resolved);
        negOracle?.negAtoms?.set(k, { args: resolved, rel: g.goal.rel });
        const blocked = negOracle?.safePreNeg
          ? !negOracle.safePreNeg.preRels.has(g.goal.rel) ||
            resolved.some((v) => hasUnknownVal(v) || containsHole(v)) ||
            negOracle.safePreNeg.hiPre.has(k)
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
          next.push({
            env: new Map(st.env),
            negKeys: [...st.negKeys, k],
            posKeys: st.posKeys,
            usedEgd: st.usedEgd,
          });
        }
      }
    } else if (g.tag === "eq") {
      const lv = resolveArg(g.left, st.env);
      const rv = resolveArg(g.right, st.env);
      if (lv !== undefined && rv !== undefined) {
        checkEq(st, lv, rv);
      } else if (lv !== undefined && g.right.tag === "var") {
        bindVar(st, g.right.name, lv);
      } else if (rv !== undefined && g.left.tag === "var") {
        bindVar(st, g.left.name, rv);
      }
    } else {
      const res = runMemo<boolean | Val>(g.freeVars, st.env, (e) =>
        g.evalFn(e)
      );
      if (res.tag !== "ok") {
        return { states: [], steering: res as Outcome<never, string> };
      }
      if (g.tag === "filter") {
        if (res.value) {
          next.push(st);
        }
      } else {
        const existing = st.env.get(g.targetVar);
        if (existing === undefined) {
          bindVar(st, g.targetVar, res.value as Val);
        } else {
          checkEq(st, existing, res.value as Val);
        }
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
  posIndex: PosIndex,
  negBlocked: ReadonlySet<string>,
  cong: CongruenceEngine,
  valToTerm: (v: Val) => FTerm,
  egdPremises: EgdPremises = EMPTY_EGD,
  seedGoalIdx?: number,
  seedAtoms?: readonly GroundAtom[],
  negOracle?: NegOracle
): MatchBodyResult => {
  let states: MatchState[] = [{ env: new Map(), posKeys: [], negKeys: [] }];
  const pending: number[] = body.map((_, idx) => idx);
  const hasGuarded = body.some(
    (g) => g.tag === "filter" || g.tag === "compute"
  );
  const hasSeed =
    seedGoalIdx !== undefined &&
    seedAtoms !== undefined &&
    seedGoalIdx >= 0 &&
    seedGoalIdx < body.length;
  let seedPosSlot = -1;
  const advance = (goal: BodyGoal, sa?: readonly GroundAtom[]) => {
    const r = stepGoal(
      goal,
      states,
      posIndex,
      negBlocked,
      cong,
      valToTerm,
      egdPremises,
      sa,
      negOracle
    );
    if (r.steering === undefined) {
      states = [...r.states];
    }
    return r.steering;
  };
  if (hasSeed && !hasGuarded) {
    seedPosSlot = body
      .slice(0, seedGoalIdx)
      .filter((b) => b.tag === "pos").length;
    const stErr = advance(
      body[pending.splice(seedGoalIdx, 1)[0] as number] as BodyGoal,
      seedAtoms
    );
    if (stErr !== undefined || states.length === 0) {
      return stErr ? { states: [], steering: stErr } : { states: [] };
    }
  }
  for (let progress = true; pending.length > 0 && progress; ) {
    progress = false;
    for (let i = 0; i < pending.length; i++) {
      const origIdx = pending[i] as number;
      const g = body[origIdx] as BodyGoal;
      if (!isGoalReady(g, states)) {
        continue;
      }
      pending.splice(i--, 1);
      progress = true;
      const stErr = advance(
        g,
        hasSeed && hasGuarded && origIdx === seedGoalIdx ? seedAtoms : undefined
      );
      if (stErr !== undefined || states.length === 0) {
        return stErr ? { states: [], steering: stErr } : { states: [] };
      }
    }
  }
  if (pending.length > 0) {
    return { states: [], steering: wait("unschedulable-goal") };
  }
  return seedPosSlot > 0
    ? {
        states: states.map((s) =>
          s.posKeys[0] === undefined
            ? s
            : {
                ...s,
                posKeys: [
                  ...s.posKeys.slice(1, seedPosSlot + 1),
                  s.posKeys[0],
                  ...s.posKeys.slice(seedPosSlot + 1),
                ],
              }
        ),
      }
    : { states };
};

/** Solves a rule body against `posAtoms` and `negBlocked`, respecting deferral and steering signals. */
export const matchBody = (
  body: readonly BodyGoal[],
  posAtoms: readonly GroundAtom[],
  negBlocked: ReadonlySet<string>,
  cong: CongruenceEngine,
  valToTerm: (v: Val) => FTerm,
  egdPremises: EgdPremises = EMPTY_EGD,
  negOracle?: NegOracle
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
  return matchBodyWithIndex(
    body,
    buildPosIndex(posAtoms),
    negBlocked,
    safeCong,
    valToTerm,
    egdPremises,
    undefined,
    undefined,
    oracle
  );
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
  posOpt?: {
    readonly cong: CongruenceEngine;
    readonly negTainted: ReadonlySet<string>;
    readonly posKeys: readonly string[];
  }
): MatchBodyResult => {
  const run = (
    c: CongruenceEngine,
    ep: EgdPremises,
    gi?: number,
    sa?: readonly GroundAtom[]
  ) =>
    matchBodyWithIndex(
      body,
      posIndex,
      negBlocked,
      c,
      valToTerm,
      ep,
      gi,
      sa,
      negOracle
    );
  if (prevDeltaByRel === undefined) {
    const full = run(cong, egdPremises);
    if (
      !posOpt ||
      full.steering !== undefined ||
      body.some((g) => g.tag === "neg") ||
      !full.states.some((m) => m.usedEgd)
    ) {
      return full;
    }
    const pr = run(posOpt.cong, { negKeys: [], posKeys: posOpt.posKeys });
    if (pr.steering !== undefined) {
      return pr;
    }
    const ek = (e: ReadonlyMap<string, Val>) =>
      valKey({ fields: [...e.entries()], tag: "obj" });
    const clean = pr.states.filter((m) =>
      m.posKeys.every((pk) => !posOpt.negTainted.has(pk))
    );
    const seen = new Set(clean.map((m) => ek(m.env)));
    return {
      states: [...clean, ...full.states.filter((m) => !seen.has(ek(m.env)))],
    };
  }
  const all: MatchState[] = [];
  for (const [gIdx, g] of body.entries()) {
    const seedAtoms =
      g.tag === "pos" ? prevDeltaByRel.get(g.goal.rel) : undefined;
    if (seedAtoms?.length) {
      const mr = run(cong, egdPremises, gIdx, seedAtoms);
      if (mr.steering !== undefined) {
        return mr;
      }
      all.push(...mr.states);
    }
  }
  return { states: all };
};

/** Indexes newly derived atoms into `posIndex` and pushes them into `nextDeltaByRel`. */
export const syncIndexDelta = (
  derived: ReadonlySet<string>,
  atomsByKey: ReadonlyMap<string, GroundAtom>,
  posIndex: PosIndex,
  indexedKeys: Set<string>,
  nextDeltaByRel: Map<string, GroundAtom[]>
): void => {
  for (const k of derived) {
    const a = indexedKeys.has(k) ? undefined : atomsByKey.get(k);
    if (a !== undefined) {
      addAtomToPosIndex(posIndex, a);
      indexedKeys.add(k);
      pushMap(nextDeltaByRel, a.rel, a);
    }
  }
};
