/**
 * Datalog+- AST, WFS De Bruijn certificate types, and Lisp-in-Logic
 * deferral-aware goal matching (`Outcome.wait` until variables are bound).
 */
import { type Outcome, wait } from "./effect.ts";
import type { CongruenceEngine, FTerm } from "./euf-chase.ts";
import { type Bel, type Val, valEq, valKey } from "./value.ts";

/* ── 1. Logic AST Types ────────────────────────────────────────────────── */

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

export interface GroundAtom {
  readonly args: readonly Val[];
  readonly rel: string;
}

export const atomKey = (rel: string, args: readonly Val[]): string =>
  `${rel}(${args.map(valKey).join(",")})`;

/* ── 2. De Bruijn WFS Certificate & Explanation Types ──────────────────── */

export type DerivCert =
  | { readonly tag: "baseFact"; readonly atom: string }
  | {
      readonly tag: "ruleApp";
      readonly ruleIdx: number;
      readonly posSub: readonly DerivCert[];
    };

export interface GroundRuleInstance {
  readonly head: string;
  readonly negBody: readonly string[];
  readonly posBody: readonly string[];
  readonly ruleId: string;
}

export interface WfsCert {
  readonly baseFacts: readonly string[];
  readonly finalHi: readonly string[];
  readonly finalTree: DerivCert;
  readonly groundRules: readonly GroundRuleInstance[];
  readonly rounds: readonly {
    readonly hi: readonly string[];
    readonly witnesses: readonly {
      readonly atom: string;
      readonly tree: DerivCert;
    }[];
  }[];
  readonly universe: readonly string[];
}

export type WhyExplanation =
  | { readonly truth: Bel; readonly atom: GroundAtom; readonly kind: "base" }
  | {
      readonly truth: Bel;
      readonly atom: GroundAtom;
      readonly kind: "derived";
      readonly ruleId: string;
      readonly premises: readonly WhyExplanation[];
      readonly absentNegs: readonly string[];
    }
  | {
      readonly truth: Bel;
      readonly atom: GroundAtom;
      readonly kind: "absent";
      readonly reason: string;
    }
  | {
      readonly truth: Bel;
      readonly atom: GroundAtom;
      readonly kind: "undecided";
      readonly reason: string;
    };

export interface WfsProofRecord {
  readonly groundKey: string;
  readonly negKeys: readonly string[];
  readonly posKeys: readonly string[];
  readonly ruleId: string;
}

export interface WfsRoundSnapshot {
  readonly hi: ReadonlySet<string>;
  readonly lo: ReadonlySet<string>;
  readonly proofs: ReadonlyMap<string, WfsProofRecord>;
}

export interface WfsSnapshot {
  readonly atomsByKey: ReadonlyMap<string, GroundAtom>;
  readonly baseKeys: ReadonlySet<string>;
  readonly cong: CongruenceEngine;
  readonly converged: boolean;
  readonly groundedByKey: ReadonlyMap<string, GroundRuleInstance>;
  readonly hiKeys: ReadonlySet<string>;
  readonly inconsistent: boolean;
  readonly loKeys: ReadonlySet<string>;
  readonly proofs: ReadonlyMap<string, WfsProofRecord>;
  readonly rounds: readonly WfsRoundSnapshot[];
  readonly ruleUids?: readonly number[];
  readonly steering?: Outcome<never, string>;
}

export interface EgdPremises {
  readonly negKeys: readonly string[];
  readonly posKeys: readonly string[];
}

export interface MatchBodyResult {
  readonly states: readonly MatchState[];
  readonly steering?: Outcome<never, string>;
}

/* ── 3. Goal Resolution with Lisp-in-Logic Waiting Deferral ────────────── */

export interface MatchState {
  readonly env: Map<string, Val>;
  readonly negKeys: string[];
  readonly posKeys: string[];
}

export const resolveArg = (
  a: LogicArg,
  env: ReadonlyMap<string, Val>
): Val | undefined => (a.tag === "val" ? a.value : env.get(a.name));

const isGoalReady = (g: BodyGoal, states: readonly MatchState[]): boolean => {
  if (states.length === 0) {
    return true;
  }
  switch (g.tag) {
    case "pos":
      return true;
    case "neg":
      return g.goal.args.every(
        (a) => a.tag === "val" || states.every((st) => st.env.has(a.name))
      );
    case "eq":
      return (
        g.left.tag === "val" ||
        g.right.tag === "val" ||
        states.every(
          (st) =>
            st.env.has((g.left as { name: string }).name) ||
            st.env.has((g.right as { name: string }).name)
        )
      );
    case "filter":
    case "compute":
      return g.freeVars.every((v) => states.every((st) => st.env.has(v)));
    default: {
      const _exhaustive: never = g;
      return _exhaustive;
    }
  }
};

export interface PosIndex {
  readonly byRel: Map<string, GroundAtom[]>;
  readonly byRelArg: Map<string, GroundAtom[]>;
}

export const createPosIndex = (): PosIndex => ({
  byRel: new Map<string, GroundAtom[]>(),
  byRelArg: new Map<string, GroundAtom[]>(),
});

export const addAtomToPosIndex = (idx: PosIndex, a: GroundAtom): void => {
  const list = idx.byRel.get(a.rel) ?? [];
  list.push(a);
  idx.byRel.set(a.rel, list);
  for (let i = 0; i < a.args.length; i++) {
    const k = `${a.rel}#${i}=${valKey(a.args[i] as Val)}`;
    const bucket = idx.byRelArg.get(k) ?? [];
    bucket.push(a);
    idx.byRelArg.set(k, bucket);
  }
};

const buildPosIndex = (posAtoms: readonly GroundAtom[]): PosIndex => {
  const idx = createPosIndex();
  for (const a of posAtoms) {
    addAtomToPosIndex(idx, a);
  }
  return idx;
};

const stepGoal = (
  g: BodyGoal,
  states: readonly MatchState[],
  posIndex: PosIndex,
  negBlocked: ReadonlySet<string>,
  cong: CongruenceEngine,
  valToTerm: (v: Val) => FTerm,
  egdPremises: EgdPremises,
  overrideCandidates?: readonly GroundAtom[]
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
  for (const st of states) {
    switch (g.tag) {
      case "pos": {
        let candidates =
          overrideCandidates ?? posIndex.byRel.get(g.goal.rel) ?? [];
        if (
          overrideCandidates === undefined &&
          cong.eqs.length === 0 &&
          candidates.length > 8
        ) {
          for (let j = 0; j < g.goal.args.length; j++) {
            const bound = resolveArg(g.goal.args[j] as LogicArg, st.env);
            if (bound !== undefined) {
              const bucket =
                posIndex.byRelArg.get(`${g.goal.rel}#${j}=${valKey(bound)}`) ??
                [];
              if (bucket.length < candidates.length) {
                candidates = bucket;
              }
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
              if (cong.areEqual(valToTerm(bound), valToTerm(av))) {
                usedCong = true;
              } else {
                matched = false;
                break;
              }
            }
          }
          if (matched) {
            const posKeys = usedCong
              ? [
                  ...new Set([
                    ...st.posKeys,
                    atomKey(atom.rel, atom.args),
                    ...egdPremises.posKeys,
                  ]),
                ]
              : [...st.posKeys, atomKey(atom.rel, atom.args)];
            const negKeys = usedCong
              ? [...new Set([...st.negKeys, ...egdPremises.negKeys])]
              : [...st.negKeys];
            next.push({ env: nextEnv, posKeys, negKeys });
          }
        }
        break;
      }
      case "neg": {
        const resolved = g.goal.args.map((a) => resolveArg(a, st.env));
        if (resolved.every((v): v is Val => v !== undefined)) {
          const k = atomKey(g.goal.rel, resolved);
          if (!negBlocked.has(k)) {
            next.push({
              env: new Map(st.env),
              negKeys: [...st.negKeys, k],
              posKeys: st.posKeys,
            });
          }
        }
        break;
      }
      case "eq": {
        const lv = resolveArg(g.left, st.env);
        const rv = resolveArg(g.right, st.env);
        if (lv !== undefined && rv !== undefined) {
          if (valEq(lv, rv)) {
            next.push(st);
          } else if (cong.areEqual(valToTerm(lv), valToTerm(rv))) {
            next.push({
              env: st.env,
              posKeys: [...new Set([...st.posKeys, ...egdPremises.posKeys])],
              negKeys: [...new Set([...st.negKeys, ...egdPremises.negKeys])],
            });
          }
        } else if (lv !== undefined && g.right.tag === "var") {
          const nextEnv = new Map(st.env);
          nextEnv.set(g.right.name, lv);
          next.push({ env: nextEnv, posKeys: st.posKeys, negKeys: st.negKeys });
        } else if (rv !== undefined && g.left.tag === "var") {
          const nextEnv = new Map(st.env);
          nextEnv.set(g.left.name, rv);
          next.push({ env: nextEnv, posKeys: st.posKeys, negKeys: st.negKeys });
        }
        break;
      }
      case "filter": {
        const res = runMemo(g.freeVars, st.env, g.evalFn);
        if (res.tag !== "ok") {
          return { states: [], steering: res as Outcome<never, string> };
        }
        if (res.value) {
          next.push(st);
        }
        break;
      }
      case "compute": {
        const res = runMemo(g.freeVars, st.env, g.evalFn);
        if (res.tag !== "ok") {
          return { states: [], steering: res as Outcome<never, string> };
        }
        const existing = st.env.get(g.targetVar);
        if (existing === undefined) {
          const nextEnv = new Map(st.env);
          nextEnv.set(g.targetVar, res.value);
          next.push({
            env: nextEnv,
            posKeys: st.posKeys,
            negKeys: st.negKeys,
          });
        } else if (valEq(existing, res.value)) {
          next.push(st);
        }
        break;
      }
      default: {
        const _exhaustive: never = g;
        return _exhaustive;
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
  seedAtoms?: readonly GroundAtom[]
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
  if (hasSeed && !hasGuarded) {
    seedPosSlot = 0;
    for (let i = 0; i < seedGoalIdx; i++) {
      if (body[i]?.tag === "pos") {
        seedPosSlot += 1;
      }
    }
    const seedGoal = body[
      pending.splice(seedGoalIdx, 1)[0] as number
    ] as BodyGoal;
    const seedRes = stepGoal(
      seedGoal,
      states,
      posIndex,
      negBlocked,
      cong,
      valToTerm,
      egdPremises,
      seedAtoms
    );
    if (seedRes.steering !== undefined) {
      return seedRes;
    }
    states = [...seedRes.states];
    if (states.length === 0) {
      return { states: [] };
    }
  }
  let progress = true;
  while (pending.length > 0 && progress) {
    progress = false;
    for (let i = 0; i < pending.length; i++) {
      const origIdx = pending[i] as number;
      const g = body[origIdx] as BodyGoal;
      if (!isGoalReady(g, states)) {
        continue;
      }
      pending.splice(i, 1);
      i -= 1;
      progress = true;
      const stepRes = stepGoal(
        g,
        states,
        posIndex,
        negBlocked,
        cong,
        valToTerm,
        egdPremises,
        hasSeed && hasGuarded && origIdx === seedGoalIdx ? seedAtoms : undefined
      );
      if (stepRes.steering !== undefined) {
        return stepRes;
      }
      states = [...stepRes.states];
      if (states.length === 0) {
        return { states: [] };
      }
    }
  }
  if (pending.length > 0) {
    return { states: [], steering: wait("unschedulable-goal") };
  }
  if (seedPosSlot > 0) {
    return {
      states: states.map((s) => {
        const seedKey = s.posKeys[0];
        if (seedKey === undefined) {
          return s;
        }
        const rest = s.posKeys.slice(1);
        const posKeys = [
          ...rest.slice(0, seedPosSlot),
          seedKey,
          ...rest.slice(seedPosSlot),
        ];
        return { env: s.env, posKeys, negKeys: s.negKeys };
      }),
    };
  }
  return { states };
};

/**
 * Solves a rule body against `posAtoms` and `negBlocked`.
 * Respects Lisp-in-Logic deferral AND propagates uncatchable steering signals (`outOfFuel`/`blocked`).
 */
export const matchBody = (
  body: readonly BodyGoal[],
  posAtoms: readonly GroundAtom[],
  negBlocked: ReadonlySet<string>,
  cong: CongruenceEngine,
  valToTerm: (v: Val) => FTerm,
  egdPremises: EgdPremises = EMPTY_EGD
): MatchBodyResult =>
  matchBodyWithIndex(
    body,
    buildPosIndex(posAtoms),
    negBlocked,
    cong,
    valToTerm,
    egdPremises
  );

/** Evaluates a rule body either semi-naively over `prevDeltaByRel` or fully over `posIndex`. */
export const matchRuleBody = (
  body: readonly BodyGoal[],
  posIndex: PosIndex,
  negBlocked: ReadonlySet<string>,
  cong: CongruenceEngine,
  valToTerm: (v: Val) => FTerm,
  egdPremises: EgdPremises,
  prevDeltaByRel: ReadonlyMap<string, readonly GroundAtom[]> | undefined
): MatchBodyResult => {
  if (prevDeltaByRel === undefined) {
    return matchBodyWithIndex(
      body,
      posIndex,
      negBlocked,
      cong,
      valToTerm,
      egdPremises
    );
  }
  const all: MatchState[] = [];
  for (let gIdx = 0; gIdx < body.length; gIdx++) {
    const g = body[gIdx];
    if (g?.tag !== "pos") {
      continue;
    }
    const seedAtoms = prevDeltaByRel.get(g.goal.rel);
    if (seedAtoms === undefined || seedAtoms.length === 0) {
      continue;
    }
    const mr = matchBodyWithIndex(
      body,
      posIndex,
      negBlocked,
      cong,
      valToTerm,
      egdPremises,
      gIdx,
      seedAtoms
    );
    if (mr.steering !== undefined) {
      return mr;
    }
    all.push(...mr.states);
  }
  return { states: all };
};

/** Helper to wrap an evaluator into a deferred filter goal returning `Outcome.wait` if unbound. */
export const makeDeferredFilter = (
  freeVars: readonly string[],
  fn: (env: ReadonlyMap<string, Val>) => Outcome<boolean, string>,
  sourceExpr?: unknown
): BodyGoal => ({
  tag: "filter",
  freeVars,
  ...(sourceExpr === undefined ? {} : { sourceExpr }),
  evalFn: (env) => {
    for (const v of freeVars) {
      if (!env.has(v)) {
        return wait(`unbound:${v}`);
      }
    }
    return fn(env);
  },
});
