/**
 * Mode-1 acyclic EGD ground normalization (`groundExpand` & `groundNormalizeEnv` — proved in
 * `StratifiedEgdWfs.lean` Section 7) and Robinson first-order unifier (`createValUnifier`).
 */
import {
  addAll,
  buildCycleOracle,
  compoundHeadArgs,
  expandCompoundVal,
  type GroundAtom,
  hasBadVal,
  hasUnknownVal,
  idxEntries,
  mapValChildren,
  pushMap,
} from "./datalog-egd.ts";
import type { BodyGoal, DatalogRule } from "./datalog-ir.ts";
import { type Outcome, ok, wait } from "./effect.ts";
import {
  type CongruenceEngine,
  type FTerm,
  isSkolemVal,
  valChildren,
} from "./euf-chase.ts";
import { containsHole, type Schema, type Val, valEq, valKey } from "./value.ts";

export const schemaHasVal = (s: Schema, pred: (v: Val) => boolean): boolean =>
  s.tag === "lit"
    ? pred(s.value)
    : s.tag === "enum"
      ? s.values.some(pred)
      : s.tag === "arr" || s.tag === "not"
        ? schemaHasVal(s.tag === "arr" ? s.elem : s.inner, pred)
        : s.tag === "and" || s.tag === "or"
          ? schemaHasVal(s.left, pred) || schemaHasVal(s.right, pred)
          : s.tag === "adt"
            ? s.args.some((a) => schemaHasVal(a, pred))
            : s.tag === "obj" &&
              [...s.fields, ...(s.optionalFields ?? [])].some(([, f]) =>
                schemaHasVal(f, pred)
              );

/** Computes ground, EGD-independent lower-stratum relations (`preRels`, `< egdStratum`). */
export const computeEgdStratification = (
  rules: readonly DatalogRule[],
  baseAtoms: ReadonlyMap<string, GroundAtom>,
  schemas: ReadonlyMap<string, readonly Schema[]>
): { readonly hasEgds: boolean; readonly preRels: ReadonlySet<string> } => {
  if (!rules.some((r) => r.egdEq !== undefined)) {
    return { hasEgds: false, preRels: new Set() };
  }
  const [allRels, revDeps, egdCoupled] = [
    new Set<string>(),
    new Map<string, string[]>(),
    new Set<string>(),
  ];
  for (const [rel, badRel] of [
    ...[...baseAtoms.values()].map(
      (a) => [a.rel, a.args.some(hasBadVal)] as const
    ),
    ...[...schemas].map(
      ([rel, cols]) =>
        [rel, cols.some((c) => schemaHasVal(c, hasBadVal))] as const
    ),
  ]) {
    allRels.add(rel);
    if (badRel) {
      egdCoupled.add(rel);
    }
  }
  const bad = (a: { readonly tag: string; readonly value?: Val }) =>
    a.tag === "val" && a.value !== undefined && hasBadVal(a.value);
  for (const r of rules) {
    const h = r.head;
    if (h) {
      allRels.add(h.rel);
      if (
        r.egdEq !== undefined ||
        r.existsVars?.length ||
        h.args.some(bad) ||
        r.body.some(
          (g) =>
            g.tag === "compute" ||
            g.tag === "filter" ||
            (g.tag === "neg" &&
              g.goal.args.some((a) => a.tag === "var" || bad(a))) ||
            (g.tag === "pos" && g.goal.args.some(bad)) ||
            (g.tag === "eq" && (bad(g.left) || bad(g.right)))
        )
      ) {
        egdCoupled.add(h.rel);
      }
    }
    for (const g of r.body) {
      if (g.tag === "pos" || g.tag === "neg") {
        allRels.add(g.goal.rel);
        if (h) {
          pushMap(revDeps, g.goal.rel, h.rel);
        }
      }
    }
  }
  for (const rel of egdCoupled) {
    addAll(egdCoupled, revDeps.get(rel) ?? []);
  }
  return {
    hasEgds: true,
    preRels: new Set([...allRels].filter((rel) => !egdCoupled.has(rel))),
  };
};

export type UnifyResult = "ok" | "conflict" | "budget";

/** Single-environment Robinson first-order unifier with path-compressed `deref`, strict occurs check, and budget. */
export const createValUnifier = (
  valToTerm: (x: Val) => FTerm,
  maxBudget = 4096,
  treatUnknownAsVar = false
) => {
  const subst = new Map<string, Val>();
  let unifyBudget = maxBudget;
  const isSk = (v: Val) => isSkolemVal(v, valToTerm);
  const isVar = (v: Val) => (treatUnknownAsVar ? v.tag === "unknown" : isSk(v));
  const deref = (v: Val, lim: { n: number }): Val | undefined => {
    let cur = v;
    const trail: string[] = [];
    while (isVar(cur)) {
      const k = valKey(cur);
      const next = --lim.n <= 0 ? null : subst.get(k);
      if (next === null) {
        return undefined;
      }
      if (!next) {
        break;
      }
      trail.push(k);
      cur = next;
    }
    for (const k of trail) {
      subst.set(k, cur);
    }
    return cur;
  };
  const occurs = (
    skKey: string,
    t: Val,
    lim: { n: number }
  ): "no" | "yes" | "budget" => {
    const cur = --lim.n <= 0 ? undefined : deref(t, lim);
    return !cur || isVar(cur)
      ? cur
        ? valKey(cur) === skKey
          ? "yes"
          : "no"
        : "budget"
      : valChildren(cur).reduce<"no" | "yes" | "budget">(
          (r, c) => (r === "no" ? occurs(skKey, c, lim) : r),
          "no"
        );
  };
  const unify = (a: Val, b: Val): UnifyResult => {
    const lim = { n: maxBudget };
    const x = --unifyBudget <= 0 ? undefined : deref(a, lim);
    const y = x && deref(b, lim);
    if (!(x && y) || valEq(x, y)) {
      return x && y ? "ok" : "budget";
    }
    if (isVar(x) || isVar(y)) {
      const xs = isSk(x);
      const [sk, target] = (
        isVar(x) && isVar(y)
          ? xs === isSk(y)
            ? valKey(x) >= valKey(y)
            : xs
          : isVar(x)
      )
        ? [x, y]
        : [y, x];
      const occ = occurs(valKey(sk), target, { n: maxBudget });
      if (occ !== "no") {
        return occ === "yes" ? "conflict" : "budget";
      }
      subst.set(valKey(sk), target);
      return "ok";
    }
    const [hx, hy] = [compoundHeadArgs(x), compoundHeadArgs(y)];
    return hx && hy && hx[0] === hy[0] && hx[1].length === hy[1].length
      ? hx[1].reduce<UnifyResult>(
          (r, c, i) => (r === "ok" ? unify(c, hy[1][i] as Val) : r),
          "ok"
        )
      : "conflict";
  };
  return {
    apply: (root: Val, initSk = false): Val | undefined => {
      const lim = { n: maxBudget };
      let ok = true;
      const walk = (v: Val, sk: boolean): Val => {
        if (!ok || (sk && v.tag === "unknown" && !isSk(v))) {
          return v;
        }
        const cur = --lim.n <= 0 ? undefined : deref(v, lim);
        if (!cur) {
          ok = false;
          return v;
        }
        return mapValChildren(cur, (c) => walk(c, sk && !isSk(v)));
      };
      const out = walk(root, initSk);
      return ok ? out : undefined;
    },
    unify,
  };
};

const [MAX_NORM_NODES, MAX_TOTAL_NORM_NODES, MAX_CLASS_NORMS] = [
  4096, 65_536, 64,
];
const EMPTY_PEERS = {
  groundPeers: [] as readonly Val[],
  groundPeersByVal: new Map<string, readonly Val[]>(),
  hasCycle: false,
  overflow: false,
};
const countValNodes = (v: Val, lim: { n: number }): number => {
  if (--lim.n <= 0) {
    return MAX_NORM_NODES + 1;
  }
  const ha = compoundHeadArgs(v);
  return ha
    ? ha[1].reduce(
        (s, c) => (s > MAX_NORM_NODES ? s : s + countValNodes(c, lim)),
        1
      )
    : 1;
};

/**
 * Pure Mode-1 acyclic EGD ground normalization (`groundExpand` — proved unique & monotone
 * in `StratifiedEgdWfs.lean` Section 7): produces Skolem-free ground forms (`<= 1` per class
 * on consistent EGDs), failing closed on constructor cycles or node/cardinality overflow.
 */
export const concreteCompoundPeers = (
  vals: Iterable<Val>,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm
) => {
  if (cong.eqs.length === 0) {
    return EMPTY_PEERS;
  }
  const valList = [...vals];
  for (const v of [...valList, ...egdVals]) {
    if (!containsHole(v)) {
      cong.register(valToTerm(v), false);
    }
  }
  cong.flushCongruence();
  if (buildCycleOracle(cong, egdVals, valToTerm).hasCycles) {
    return { ...EMPTY_PEERS, hasCycle: true };
  }
  const rawByRep = new Map<string, Val[]>();
  for (const [rep, b] of idxEntries(cong, egdVals, valToTerm)) {
    const nonUnk = [...b.values()].filter(
      (v) => !containsHole(v) && v.tag !== "unknown"
    );
    if (nonUnk.length > 0) {
      rawByRep.set(rep, nonUnk);
    }
  }
  if (rawByRep.size === 0 || valList.length === 0) {
    return EMPTY_PEERS;
  }
  const repOf = (v: Val) => cong.find(cong.register(valToTerm(v)));
  let [totalNodes, hitCycle] = [0, false];
  const [seenBuilt, visiting] = [new Set<string>(), new Set<string>()];
  const [byRep, memo] = [
    new Map<string, readonly Val[]>(),
    new Map<string, readonly Val[]>(),
  ];
  const addNorm = (uniq: Map<string, Val>, v: Val): boolean => {
    uniq.set(valKey(v), v);
    return uniq.size <= MAX_CLASS_NORMS;
  };
  const combineKids = (
    children: readonly Val[],
    build: (xs: readonly Val[]) => Val
  ): readonly Val[] | undefined => {
    let tuples: Val[][] = [[]];
    for (const ch of children) {
      const opts = expand(ch);
      if (!opts || tuples.length * opts.length > MAX_CLASS_NORMS) {
        return undefined;
      }
      if (opts.length === 0) {
        return [];
      }
      tuples = tuples.flatMap((t) => opts.map((o) => [...t, o]));
    }
    const uniq = new Map<string, Val>();
    for (const t of tuples) {
      const v = build(t);
      const vk = valKey(v);
      if (!seenBuilt.has(vk)) {
        const sz = countValNodes(v, { n: MAX_NORM_NODES + 1 });
        totalNodes += sz;
        if (sz > MAX_NORM_NODES || totalNodes > MAX_TOTAL_NORM_NODES) {
          return undefined;
        }
        seenBuilt.add(vk);
      }
      if (!addNorm(uniq, v)) {
        return undefined;
      }
    }
    return [...uniq.values()];
  };
  const expandRep = (rep: string): readonly Val[] | undefined => {
    const done = byRep.get(rep);
    if (done) {
      return done;
    }
    if (visiting.has(rep)) {
      hitCycle = true;
      return undefined;
    }
    const members = rawByRep.get(rep);
    if (!members) {
      return [];
    }
    visiting.add(rep);
    try {
      const uniq = new Map<string, Val>();
      for (const mv of members) {
        const part = expand(mv);
        if (!part?.every((v) => addNorm(uniq, v))) {
          return undefined;
        }
      }
      const out = [...uniq.values()];
      byRep.set(rep, out);
      return out;
    } finally {
      visiting.delete(rep);
    }
  };
  const expand = (root: Val): readonly Val[] | undefined => {
    if (root.tag === "unknown" || !hasUnknownVal(root)) {
      return root.tag === "unknown" ? expandRep(repOf(root)) : [root];
    }
    const rk = valKey(root);
    const hit = memo.get(rk);
    if (hit) {
      return hit;
    }
    const res = expandCompoundVal(root, combineKids);
    if (res) {
      memo.set(rk, res);
    }
    return res;
  };
  const groundPeersByVal = new Map<string, readonly Val[]>();
  const seenSrc = new Set<string>();
  for (const v of valList) {
    const vk = valKey(v);
    if (containsHole(v) || !hasUnknownVal(v) || seenSrc.has(vk)) {
      continue;
    }
    seenSrc.add(vk);
    const expanded = expand(v);
    if (!expanded) {
      return { ...EMPTY_PEERS, hasCycle: hitCycle, overflow: !hitCycle };
    }
    const list = expanded.filter((b) => !valEq(b, v));
    if (list.length > 0) {
      groundPeersByVal.set(vk, list);
    }
  }
  return {
    ...EMPTY_PEERS,
    groundPeers: [...groundPeersByVal.values()].flat(),
    groundPeersByVal,
  };
};

export interface GuardEvalOut {
  readonly res?: Outcome<boolean | Val, string>;
  readonly status: "ok" | "conflict" | "fail" | "unresolved";
  readonly usedEgd: boolean;
}

/** Mode-1 unique ground normalization (`StratifiedEgdWfs.groundNormalizeEnv` + `normVal`) for `filter`/`compute` goals. */
export const createGuardRunner = (
  g: Extract<BodyGoal, { tag: "filter" | "compute" }>,
  stateCount: number,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (v: Val) => FTerm,
  useNorm: boolean
) => {
  interface NormRes {
    status: GuardEvalOut["status"];
    usedEgd?: boolean;
    val?: Val;
  }
  const normCache = new Map<string, NormRes>();
  const memo =
    g.sourceExpr !== undefined && g.freeVars.length > 0 && stateCount > 1
      ? new Map<string, GuardEvalOut>()
      : undefined;
  const normVal = (v: Val): NormRes => {
    if (!hasBadVal(v)) {
      return { status: "ok", val: v };
    }
    if (containsHole(v) || cong.eqs.length === 0) {
      return { status: "unresolved" };
    }
    const k = valKey(v);
    let out = normCache.get(k);
    if (!out) {
      const cp = concreteCompoundPeers([v], cong.clone(), egdVals, valToTerm);
      const peers = cp.groundPeersByVal.get(k);
      out =
        cp.overflow || cp.hasCycle
          ? { status: cp.overflow ? "fail" : "conflict" }
          : peers?.length === 1
            ? { status: "ok", usedEgd: true, val: peers[0] as Val }
            : { status: peers && peers.length > 1 ? "conflict" : "unresolved" };
      normCache.set(k, out);
    }
    return out;
  };
  return (env: ReadonlyMap<string, Val>): GuardEvalOut => {
    let [evalEnv, usedEgd]: [ReadonlyMap<string, Val>, boolean] = [env, false];
    if (useNorm) {
      const nextEnv = new Map<string, Val>();
      for (const k of g.freeVars) {
        const v = env.get(k);
        if (v) {
          const nr = normVal(v);
          if (nr.status !== "ok") {
            return { status: nr.status, usedEgd: false };
          }
          nextEnv.set(k, nr.val as Val);
          usedEgd ||= Boolean(nr.usedEgd);
        }
      }
      evalEnv = nextEnv;
    }
    const mk = memo
      ? JSON.stringify(g.freeVars.map((k) => valKey(evalEnv.get(k) as Val)))
      : "";
    const hit = memo?.get(mk);
    if (hit) {
      return { ...hit, usedEgd: usedEgd || hit.usedEgd };
    }
    let [status, rtEgd]: [GuardEvalOut["status"], boolean] = ["ok", false];
    const abortSentinel = wait("egd-norm");
    const hook = useNorm
      ? (v: Val): Outcome<Val, string> => {
          const nr = normVal(v);
          if (nr.status === "ok") {
            rtEgd ||= Boolean(nr.usedEgd);
            return ok(nr.val as Val);
          }
          if (status !== "fail") {
            status = nr.status;
          }
          return abortSentinel;
        }
      : undefined;
    let res = g.evalFn(evalEnv, hook) as Outcome<boolean | Val, string>;
    if (hook && status === "ok" && res.tag === "ok" && g.tag === "compute") {
      res = hook(res.value as Val);
    }
    const effStatus: GuardEvalOut["status"] =
      status !== "ok" && (res === abortSentinel || res.tag === "ok")
        ? status
        : "ok";
    const entry: GuardEvalOut = { res, status: effStatus, usedEgd: rtEgd };
    memo?.set(mk, entry);
    return { ...entry, usedEgd: usedEgd || rtEgd };
  };
};
