/** WFS fixpoint helpers: Robinson unifier, consistent EGD slices, and retroactive cycle replay. */
import {
  addAll,
  assertEgdValEq,
  buildCycleOracle,
  type CycleOracle,
  compoundHeadArgs,
  computeSccIds,
  mapValChildren,
  type PendingEgd,
  pushMap,
  walkUniqueSubVals,
} from "./datalog-egd.ts";
import type {
  PositiveStepResult,
  RetroProbeOut,
  StepScratch,
} from "./datalog-ir.ts";
import {
  CongruenceEngine,
  type FTerm,
  isSkolemVal,
  valChildren,
} from "./euf-chase.ts";
import { type Val, valEq, valKey } from "./value.ts";

export type UnifyResult = "ok" | "conflict" | "budget";
export interface ConsistentSlice {
  readonly allow: (ak: string) => boolean;
  readonly cong: CongruenceEngine;
  readonly cyc: CycleOracle;
  readonly edgeIdxs: ReadonlySet<number>;
  readonly isUntainted: boolean;
  readonly negKeys: Set<string>;
  readonly posKeys: Set<string>;
  readonly vals: Val[];
}

/** Single-environment Robinson first-order unifier with path-compressed `deref`, strict occurs check, and budget. */
export const createValUnifier = (
  valToTerm: (x: Val) => FTerm,
  maxBudget = 4096,
  treatUnknownAsVar = false
) => {
  const subst = new Map<string, Val>();
  let unifyBudget = maxBudget;
  const isVar = (v: Val) =>
    treatUnknownAsVar ? v.tag === "unknown" : isSkolemVal(v, valToTerm);
  const deref = (v: Val, lim: { n: number }): Val | undefined => {
    let cur = v;
    const trail: string[] = [];
    while (isVar(cur)) {
      const k = valKey(cur);
      const next = --lim.n <= 0 ? null : subst.get(k);
      if (next === null) {
        return undefined;
      }
      if (next === undefined) {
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
    if (!cur) {
      return "budget";
    }
    if (isVar(cur)) {
      return valKey(cur) === skKey ? "yes" : "no";
    }
    for (const c of valChildren(cur)) {
      const r = occurs(skKey, c, lim);
      if (r !== "no") {
        return r;
      }
    }
    return "no";
  };
  const unify = (a: Val, b: Val): UnifyResult => {
    const lim = { n: maxBudget };
    const x = --unifyBudget <= 0 ? undefined : deref(a, lim);
    const y = x && deref(b, lim);
    if (!(x && y)) {
      return "budget";
    }
    if (valEq(x, y)) {
      return "ok";
    }
    if (isVar(x) || isVar(y)) {
      const xs = isSkolemVal(x, valToTerm);
      const ys = isSkolemVal(y, valToTerm);
      const bindX =
        isVar(x) && isVar(y)
          ? xs === ys
            ? valKey(x) >= valKey(y)
            : xs
          : isVar(x);
      const [sk, target] = bindX ? [x, y] : [y, x];
      const occ = occurs(valKey(sk), target, { n: maxBudget });
      if (occ !== "no") {
        return occ === "yes" ? "conflict" : "budget";
      }
      subst.set(valKey(sk), target);
      return "ok";
    }
    const hx = compoundHeadArgs(x);
    const hy = compoundHeadArgs(y);
    if (!(hx && hy && hx[0] === hy[0] && hx[1].length === hy[1].length)) {
      return "conflict";
    }
    for (let i = 0; i < hx[1].length; i++) {
      const r = unify(hx[1][i] as Val, hy[1][i] as Val);
      if (r !== "ok") {
        return r;
      }
    }
    return "ok";
  };
  return {
    apply: (root: Val, initSk = false): Val | undefined => {
      const lim = { n: maxBudget };
      let ok = true;
      const walk = (v: Val, sk: boolean): Val => {
        if (!ok || (sk && v.tag === "unknown" && !isSkolemVal(v, valToTerm))) {
          return v;
        }
        const cur = --lim.n <= 0 ? undefined : deref(v, lim);
        if (!cur) {
          ok = false;
          return v;
        }
        const nSk = sk && !isSkolemVal(v, valToTerm);
        return mapValChildren(cur, (c) => walk(c, nSk));
      };
      const out = walk(root, initSk);
      return ok ? out : undefined;
    },
    unify,
  };
};

/** Builds a scratch view scoped to a single consistent EGD slice. */
export const makeSliceScratch = (
  root: StepScratch,
  sl: ConsistentSlice
): StepScratch => ({
  ...root,
  bridged: new Map(),
  cong: sl.cong.clone(),
  egdEdgeKeys: new Set(),
  egdEdges: [],
  egdNeg: new Set(sl.negKeys),
  egdPos: new Set(sl.posKeys),
  egdValKeys: new Set(sl.vals.map(valKey)),
  egdVals: [...sl.vals],
  posState: sl.isUntainted
    ? {
        cong: sl.cong.clone(),
        keys: new Set(),
        posKeys: new Set(sl.posKeys),
        vals: [...sl.vals],
      }
    : undefined,
});

/** Builds consistent EGD sub-slices (positive, leave-one-neg-out, single-neg) when `s.cong` has cycles. */
export const buildConsistentSlices = (
  s: StepScratch,
  valToTerm: (v: Val) => FTerm,
  baseCyc?: CycleOracle
) => {
  const slices: ConsistentSlice[] = [];
  const edges = s.egdEdges ?? [];
  if (edges.length === 0) {
    return { overflow: false, slices, uncoveredCrossCycle: false };
  }
  const memo = new Map<string, ReadonlySet<string>>();
  const atomNegs = (root: string): ReadonlySet<string> => {
    const hit = memo.get(root);
    if (hit) {
      return hit;
    }
    const out = new Set<string>();
    const seen = new Set([root]);
    for (const k of seen) {
      const pr = s.proofs.get(k);
      if (pr) {
        addAll(out, pr.negKeys);
        addAll(seen, pr.posKeys);
      }
    }
    memo.set(root, out);
    return out;
  };
  const edgeNegs = edges.map((e) => {
    const ns = new Set(e.negKeys);
    for (const pk of e.posKeys) {
      addAll(ns, atomNegs(pk));
    }
    return ns;
  });
  const negAtoms = [...new Set(edgeNegs.flatMap((ns) => [...ns]))].sort();
  type Pred = (ns: ReadonlySet<string>) => boolean;
  const preds: (readonly [Pred, Pred?])[] = edgeNegs.some((ns) => ns.size === 0)
    ? [[(ns) => ns.size === 0, () => true]]
    : [];
  if (negAtoms.length >= 2) {
    const negSet = new Set(negAtoms);
    for (const g of negAtoms.slice(0, 16)) {
      preds.push([(ns) => !ns.has(g)]);
      if (negAtoms.length > 2) {
        preds.push([(ns) => [...ns].every((k) => k === g || !negSet.has(k))]);
      }
    }
  }
  const edgeAt = (i: number) => edges[i] as PendingEgd;
  const negAt = (i: number) => edgeNegs[i] as ReadonlySet<string>;
  const buildFrom = (idxs: readonly number[]) => {
    const cong = new CongruenceEngine();
    const vals: Val[] = [];
    const vKeys = new Set<string>();
    for (const i of idxs) {
      const e = edgeAt(i);
      if (
        assertEgdValEq(cong, vals, e.lv, e.rv, valToTerm, vKeys) === "overflow"
      ) {
        return undefined;
      }
    }
    return {
      cong,
      cyc: buildCycleOracle(cong, vals, valToTerm),
      edgeIdxs: new Set(idxs),
      isUntainted: idxs.every((i) => negAt(i).size === 0),
      negKeys: new Set(idxs.flatMap((i) => edgeAt(i).negKeys)),
      posKeys: new Set(idxs.flatMap((i) => edgeAt(i).posKeys)),
      vals,
    };
  };
  const seenSigs = new Set<string>();
  for (const [allowEdge, allowAtom] of preds) {
    const idxs = edges.flatMap((_, i) => (allowEdge(negAt(i)) ? [i] : []));
    const sig = idxs.join(",");
    if (!idxs.length || idxs.length === edges.length || seenSigs.has(sig)) {
      continue;
    }
    seenSigs.add(sig);
    const built = buildFrom(idxs);
    if (!built) {
      return { overflow: true, slices: [], uncoveredCrossCycle: false };
    }
    const ap = allowAtom ?? allowEdge;
    slices.push({ ...built, allow: (ak) => ap(atomNegs(ak)) });
  }
  let uncoveredCrossCycle = false;
  if (baseCyc?.hasCycles && negAtoms.length >= 3) {
    const crossIdxs = edges.flatMap((e, i) =>
      (baseCyc.valReachesCycle(e.lv) || baseCyc.valReachesCycle(e.rv)) &&
      slices.some(
        (sl) =>
          sl.edgeIdxs.has(i) &&
          !sl.cyc.valReachesCycle(e.lv) &&
          !sl.cyc.valReachesCycle(e.rv)
      )
        ? [i]
        : []
    );
    const crossNegs = new Set(crossIdxs.flatMap((i) => [...negAt(i)]));
    uncoveredCrossCycle =
      crossNegs.size > 16 ||
      (crossNegs.size >= 3 &&
        [...crossNegs].some((g) => {
          const sub = buildFrom(crossIdxs.filter((i) => !negAt(i).has(g)));
          return !sub || sub.cyc.hasCycles;
        }));
  }
  return { overflow: false, slices, uncoveredCrossCycle };
};

/** Effective cycle oracle exempting values that are acyclic and equated in a consistent EGD slice. */
export const buildEffectiveCycleOracle = (
  s: StepScratch,
  valToTerm: (v: Val) => FTerm
): CycleOracle => {
  const base = buildCycleOracle(s.cong, s.egdVals, valToTerm);
  const slices =
    base.hasCycles && (s.egdEdges?.length ?? 0) > 0
      ? buildConsistentSlices(s, valToTerm).slices
      : [];
  return slices.length === 0
    ? base
    : {
        hasCycles: true,
        valReachesCycle: (v: Val): boolean =>
          base.valReachesCycle(v) &&
          !slices.some((sl) => {
            if (sl.cyc.valReachesCycle(v)) {
              return false;
            }
            const c = sl.cong.clone();
            const rep = c.find(c.register(valToTerm(v)));
            return sl.vals.some(
              (sv) => !valEq(sv, v) && c.find(c.register(valToTerm(sv))) === rep
            );
          }),
      };
};

const binomCapped = (n: number, k: number, cap: number): number => {
  let res = 1;
  const m = Math.min(k, n - k);
  for (let i = 1; i <= m && res <= cap; i++) {
    res = Math.floor((res * (n - m + i)) / i);
  }
  return res > cap ? cap + 1 : res;
};

const REPLAY_ABORT = Symbol("replay-abort");

/** Order-independent multi-stage self-consistency probe for retroactively-cyclic bridges with leave-m-out peeling. */
export const resolveRetroactiveCycleReplay = <
  R extends Pick<PositiveStepResult, "converged" | "egdConflict" | "steering">,
>(
  s: StepScratch,
  valToTerm: (v: Val) => FTerm,
  runReplay: (
    oracle: (v: Val) => boolean,
    mode: "probe",
    pOut: RetroProbeOut
  ) => R
): { readonly overflow?: boolean; readonly res?: R } => {
  type Entry = readonly [string, Val];
  interface Stage {
    readonly bridged: ReadonlyMap<string, Val>;
    readonly commit?: (() => void) | undefined;
    readonly cyc: CycleOracle;
    readonly res?: R | undefined;
  }
  const baseSup = new Map<string, Val>();
  const lockedOut = new Set<string>();
  let cur: Stage = {
    bridged: s.bridged,
    cyc: buildEffectiveCycleOracle(s, valToTerm),
  };
  let accepted: Stage | undefined;
  let aborted: R | undefined;
  const isSound = (p: Stage, extra: readonly Entry[]) =>
    [...baseSup.values(), ...extra.map(([, v]) => v)].every((v) =>
      p.cyc.valReachesCycle(v)
    );
  const runProbe = (extra: readonly Entry[]): Stage => {
    const keys = new Set([...baseSup.keys(), ...extra.map(([k]) => k)]);
    const out: RetroProbeOut = {};
    const res = runReplay(
      (v: Val) => {
        let hit = false;
        walkUniqueSubVals([v], (sub) => {
          hit ||= keys.has(valKey(sub));
        });
        return hit;
      },
      "probe",
      out
    );
    if (
      res.steering ||
      res.egdConflict === "budget" ||
      !res.converged ||
      !out.cyc
    ) {
      aborted = res;
      throw REPLAY_ABORT;
    }
    return {
      bridged: out.bridged ?? new Map(),
      commit: out.commit,
      cyc: out.cyc,
      res,
    };
  };
  const findPeel = (
    vConf: readonly Entry[],
    curSafe: readonly Entry[],
    jp: Stage,
    budget: { n: number }
  ) => {
    const baseDead = [...baseSup.values(), ...vConf.map(([, v]) => v)]
      .filter((v) => !jp.cyc.valReachesCycle(v))
      .map((v, i) => [`$b:${i}`, v] as const);
    let pendingDead: (readonly [string, Val])[] = [
      ...baseDead,
      ...curSafe.filter(([, v]) => !jp.cyc.valReachesCycle(v)),
    ];
    const safeKeys = new Set(curSafe.map(([k]) => k));
    const adj = new Map<string, Set<string>>();
    const peeled = new Set<string>();
    let budgetExceeded = false;
    for (
      let m = 1;
      m < curSafe.length && pendingDead.length > 0 && peeled.size === 0;
      m++
    ) {
      const need = binomCapped(curSafe.length, m, budget.n);
      if (need > budget.n) {
        budgetExceeded = true;
        break;
      }
      budget.n -= need;
      const hitIds = new Set<string>();
      const chosen: Entry[] = [];
      const walk = (start: number): void => {
        if (chosen.length === m) {
          const skip = new Set(chosen);
          const lp = runProbe([
            ...vConf,
            ...curSafe.filter((x) => !skip.has(x)),
          ]);
          for (const [did, dv] of pendingDead) {
            if (
              !chosen.some(([ek]) => ek === did) &&
              lp.cyc.valReachesCycle(dv)
            ) {
              hitIds.add(did);
              const dst = adj.get(did) ?? new Set<string>();
              adj.set(did, dst);
              addAll(
                dst,
                chosen.map(([ek]) => ek)
              );
            }
          }
          return;
        }
        for (let i = start; i <= curSafe.length - m + chosen.length; i++) {
          chosen.push(curSafe[i] as Entry);
          walk(i + 1);
          chosen.pop();
        }
      };
      walk(0);
      pendingDead = pendingDead.filter(([id]) => !hitIds.has(id));
      const pendingIds = new Set(pendingDead.map(([id]) => id));
      const subAdj = new Map(
        [...safeKeys].map((k) => [
          k,
          [...(adj.get(k) ?? [])].filter((t) => safeKeys.has(t)),
        ])
      );
      const scc = computeSccIds(subAdj);
      const members = new Map<number, string[]>();
      for (const [k, sid] of scc) {
        pushMap(members, sid, k);
      }
      for (const [sid, list] of members) {
        if (
          list.length > 1 &&
          list.every(
            (k) =>
              !pendingIds.has(k) &&
              (subAdj.get(k)?.every((t) => scc.get(t) === sid) ?? true)
          )
        ) {
          addAll(peeled, list);
        }
      }
      if (peeled.size === 0 && pendingIds.size === 0) {
        for (const [bid] of baseDead) {
          addAll(
            peeled,
            [...(adj.get(bid) ?? [])].filter((k) => safeKeys.has(k))
          );
        }
      }
    }
    return { budgetExceeded, peeled };
  };
  try {
    for (let stage = 0; ; stage++) {
      const retro = cur.cyc.hasCycles
        ? [...cur.bridged].filter(
            ([k, v]) =>
              !(baseSup.has(k) || lockedOut.has(k)) &&
              cur.cyc.valReachesCycle(v)
          )
        : [];
      if (retro.length === 0) {
        break;
      }
      if (stage >= 64) {
        return { overflow: true };
      }
      const p1 = runProbe(retro);
      let picked: { added: readonly Entry[]; p: Stage } | undefined = isSound(
        p1,
        retro
      )
        ? { added: retro, p: p1 }
        : undefined;
      if (!picked) {
        let vConf = isSound(p1, [])
          ? retro.filter(([, v]) => p1.cyc.valReachesCycle(v))
          : [];
        let vConfHit: Stage | undefined;
        while (vConf.length > 0) {
          const cp = runProbe(vConf);
          if (isSound(cp, vConf)) {
            vConfHit = cp;
            break;
          }
          const next = vConf.filter(([, v]) => cp.cyc.valReachesCycle(v));
          if (next.length === vConf.length) {
            vConf = [];
            break;
          }
          vConf = next;
        }
        const vConfKeys = new Set(vConf.map(([vk]) => vk));
        const rem = retro.filter(([k]) => !vConfKeys.has(k));
        if (rem.length > 1) {
          let curSafe = rem.filter((e) =>
            isSound(runProbe([...vConf, e]), [...vConf, e])
          );
          const safePool = [...curSafe];
          const budget = { n: 256 };
          while (!picked && curSafe.length > 0) {
            const cand = [...vConf, ...curSafe];
            const jp = runProbe(cand);
            const alive = curSafe.filter(([, v]) => jp.cyc.valReachesCycle(v));
            if (isSound(jp, vConf) && alive.length === curSafe.length) {
              picked = { added: cand, p: jp };
              break;
            }
            if (alive.length > 0 && alive.length < curSafe.length) {
              const jpAlive = runProbe([...vConf, ...alive]);
              const aliveSet = new Set(alive.map(([k]) => k));
              const nextSafe = curSafe.filter(
                ([k, v]) => aliveSet.has(k) || jpAlive.cyc.valReachesCycle(v)
              );
              if (nextSafe.length < curSafe.length) {
                curSafe = nextSafe;
                continue;
              }
            }
            if (curSafe.length <= 1) {
              break;
            }
            const { budgetExceeded, peeled } = findPeel(
              vConf,
              curSafe,
              jp,
              budget
            );
            if (peeled.size === 0) {
              if (budgetExceeded) {
                return { overflow: true };
              }
              if (alive.length > 0 && alive.length < curSafe.length) {
                curSafe = alive;
                continue;
              }
              break;
            }
            addAll(lockedOut, peeled);
            curSafe = safePool.filter(([k]) => !lockedOut.has(k));
          }
        }
        picked ??= vConfHit ? { added: vConf, p: vConfHit } : undefined;
      }
      if (!picked || picked.added.length === 0) {
        break;
      }
      for (const [k, v] of picked.added) {
        baseSup.set(k, v);
      }
      accepted = picked.p;
      cur = picked.p;
    }
  } catch (e) {
    if (e === REPLAY_ABORT) {
      return aborted === undefined ? {} : { res: aborted };
    }
    throw e;
  }
  accepted?.commit?.();
  return accepted?.res === undefined ? {} : { res: accepted.res };
};
