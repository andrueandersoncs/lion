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
const REPLAY_ABORT = Symbol("replay-abort");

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
      const xs = isSkolemVal(x, valToTerm);
      const bindX =
        isVar(x) && isVar(y)
          ? xs === isSkolemVal(y, valToTerm)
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
        if (!ok || (sk && v.tag === "unknown" && !isSkolemVal(v, valToTerm))) {
          return v;
        }
        const cur = --lim.n <= 0 ? undefined : deref(v, lim);
        if (!cur) {
          ok = false;
          return v;
        }
        return mapValChildren(cur, (c) =>
          walk(c, sk && !isSkolemVal(v, valToTerm))
        );
      };
      const out = walk(root, initSk);
      return ok ? out : undefined;
    },
    unify,
  };
};

/** Builds consistent EGD sub-slices (positive, dead-cycle-free, leave-one-neg-out, single-neg) when `s.cong` has cycles. */
export const buildConsistentSlices = (
  s: StepScratch,
  valToTerm: (v: Val) => FTerm,
  baseCyc?: CycleOracle
) => {
  const edges = s.egdEdges ?? [];
  const memo = new Map<string, ReadonlySet<string>>();
  const atomNegs = (root: string): ReadonlySet<string> => {
    const hit = memo.get(root);
    if (hit) {
      return hit;
    }
    const [out, seen] = [new Set<string>(), new Set([root])];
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
  const edgeAt = (i: number) => edges[i] as PendingEgd;
  const negAt = (i: number) => edgeNegs[i] as ReadonlySet<string>;
  const buildFrom = (idxs: readonly number[]) => {
    const [cong, vals, vKeys] = [
      new CongruenceEngine(),
      [] as Val[],
      new Set<string>(),
    ];
    for (const i of idxs) {
      const e = edgeAt(i);
      if (
        assertEgdValEq(cong, vals, e.lv, e.rv, valToTerm, vKeys) === "overflow"
      ) {
        throw REPLAY_ABORT;
      }
    }
    return {
      cong,
      cyc: buildCycleOracle(cong, vals, valToTerm),
      edgeIdxs: new Set(idxs),
      isUntainted: idxs.every((i) => !negAt(i).size),
      negKeys: new Set(idxs.flatMap((i) => edgeAt(i).negKeys)),
      posKeys: new Set(idxs.flatMap((i) => edgeAt(i).posKeys)),
      vals,
    };
  };
  type Slice = ReturnType<typeof buildFrom> & {
    readonly allow: (ak: string) => boolean;
  };
  const empty = {
    overflow: false,
    slices: [] as Slice[],
    uncoveredCrossCycle: false,
  };
  if (!(edges.length && baseCyc?.hasCycles)) {
    return empty;
  }
  const touches = (c: CycleOracle, i: number) =>
    c.valReachesCycle(edgeAt(i).lv) || c.valReachesCycle(edgeAt(i).rv);
  const repOf = (v: Val) => s.cong.find(s.cong.register(valToTerm(v)));
  const [relSet, relReps] = [new Set<number>(), new Set<string>()];
  for (let pass = 0, grew = true; grew; pass++) {
    grew = false;
    for (const [i, e] of edges.entries()) {
      if (
        !relSet.has(i) &&
        (pass === 0
          ? touches(baseCyc, i)
          : relReps.has(repOf(e.lv)) || relReps.has(repOf(e.rv)))
      ) {
        relSet.add(i);
        walkUniqueSubVals([e.lv, e.rv], (sub) => relReps.add(repOf(sub)));
        grew = true;
      }
    }
  }
  const relIdxs = [...relSet].sort((a, b) => a - b);
  try {
    const posIdxs = relIdxs.filter((i) => negAt(i).size === 0);
    const posBuilt = posIdxs.length ? buildFrom(posIdxs) : undefined;
    if (posBuilt?.cyc.hasCycles) {
      return empty;
    }
    const allRelNegs = [
      ...new Set(relIdxs.flatMap((i) => [...negAt(i)])),
    ].sort();
    const deadNegs = new Set(
      allRelNegs
        .slice(0, 32)
        .filter(
          (g) =>
            buildFrom(
              relIdxs.filter((i) => [...negAt(i)].every((k) => k === g))
            ).cyc.hasCycles
        )
    );
    const liveOk = (ns: ReadonlySet<string>) =>
      ![...ns].some((k) => deadNegs.has(k));
    const liveIdxs = relIdxs.filter((i) => liveOk(negAt(i)));
    const liveFull =
      deadNegs.size && liveIdxs.length ? buildFrom(liveIdxs) : undefined;
    const [slices, seenSigs] = [[] as Slice[], new Set<string>()];
    const addSlice = (
      idxs: readonly number[],
      allow: (ak: string) => boolean,
      pre?: ReturnType<typeof buildFrom>
    ) => {
      const sig = idxs.join(",");
      if (idxs.length && idxs.length < edges.length && !seenSigs.has(sig)) {
        seenSigs.add(sig);
        slices.push({ ...(pre ?? buildFrom(idxs)), allow });
      }
    };
    if (posBuilt) {
      addSlice(posIdxs, () => true, posBuilt);
    }
    if (liveFull && !liveFull.cyc.hasCycles) {
      addSlice(liveIdxs, (ak) => liveOk(atomNegs(ak)), liveFull);
      return { overflow: false, slices, uncoveredCrossCycle: false };
    }
    const relNegs = [...new Set(liveIdxs.flatMap((i) => [...negAt(i)]))].sort();
    if (relNegs.length >= 2) {
      const relNegSet = new Set(relNegs);
      for (const g of relNegs.slice(0, 16)) {
        const ps = [
          (ns: ReadonlySet<string>) => liveOk(ns) && !ns.has(g),
          ...(relNegs.length > 2
            ? [
                (ns: ReadonlySet<string>) =>
                  liveOk(ns) &&
                  [...ns].every((k) => k === g || !relNegSet.has(k)),
              ]
            : []),
        ];
        for (const p of ps) {
          addSlice(
            liveIdxs.filter((i) => p(negAt(i))),
            (ak) => p(atomNegs(ak))
          );
        }
      }
    }
    const uncoveredCrossCycle =
      relNegs.length >= 2 &&
      (relNegs.length > 16 ||
        liveIdxs.some((i) => {
          const ni = negAt(i);
          return (
            ni.size > 0 &&
            !slices.some((sl) => sl.edgeIdxs.has(i) && !touches(sl.cyc, i)) &&
            !buildFrom(
              liveIdxs.filter((j) => [...negAt(j)].every((k) => ni.has(k)))
            ).cyc.hasCycles
          );
        }) ||
        (relNegs.length >= 3 &&
          relNegs.some(
            (g) =>
              buildFrom(liveIdxs.filter((i) => !negAt(i).has(g))).cyc.hasCycles
          )));
    return { overflow: false, slices, uncoveredCrossCycle };
  } catch (e) {
    if (e === REPLAY_ABORT) {
      return { ...empty, overflow: true };
    }
    throw e;
  }
};

/** Effective cycle oracle exempting values that are acyclic and equated in a consistent EGD slice. */
export const buildEffectiveCycleOracle = (
  s: StepScratch,
  valToTerm: (v: Val) => FTerm
): CycleOracle => {
  const base = buildCycleOracle(s.cong, s.egdVals, valToTerm);
  const slices =
    base.hasCycles && s.egdEdges?.length
      ? buildConsistentSlices(s, valToTerm, base).slices
      : [];
  return slices.length
    ? {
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
      }
    : base;
};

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
  const [baseSup, lockedOut] = [new Map<string, Val>(), new Set<string>()];
  let aborted: R | undefined;
  const runProbe = (extra: readonly Entry[]) => {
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
      bridged: out.bridged ?? new Map<string, Val>(),
      commit: out.commit,
      cyc: out.cyc,
      res: res as R | undefined,
    };
  };
  type Stage = ReturnType<typeof runProbe>;
  let cur: Stage = {
    bridged: s.bridged,
    commit: undefined,
    cyc: buildEffectiveCycleOracle(s, valToTerm),
    res: undefined,
  };
  let accepted: Stage | undefined;
  const isSound = (p: Stage, extra: readonly Entry[]) =>
    [...baseSup.values(), ...extra.map(([, v]) => v)].every((v) =>
      p.cyc.valReachesCycle(v)
    );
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
    const adj = new Map<string, string[]>();
    const peeled = new Set<string>();
    let budgetExceeded = false;
    for (
      let m = 1;
      m < curSafe.length && pendingDead.length > 0 && peeled.size === 0;
      m++
    ) {
      let need = 1;
      const km = Math.min(m, curSafe.length - m);
      for (let i = 1; i <= km && need <= budget.n; i++) {
        need = Math.floor((need * (curSafe.length - km + i)) / i);
      }
      if (need > budget.n) {
        budgetExceeded = true;
        break;
      }
      budget.n -= need;
      const [hitIds, chosen] = [new Set<string>(), [] as Entry[]];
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
              for (const [ek] of chosen) {
                pushMap(adj, did, ek);
              }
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
          (adj.get(k) ?? []).filter((t) => safeKeys.has(t)),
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
      if (!(peeled.size || pendingIds.size)) {
        for (const [bid] of baseDead) {
          addAll(
            peeled,
            (adj.get(bid) ?? []).filter((k) => safeKeys.has(k))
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
      if (!retro.length) {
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
          vConf = next.length === vConf.length ? [] : next;
        }
        const vConfKeys = new Set(vConf.map(([vk]) => vk));
        const rem = retro.filter(([k]) => !vConfKeys.has(k));
        if (rem.length > 1) {
          let curSafe = rem.filter((e) =>
            isSound(runProbe([...vConf, e]), [...vConf, e])
          );
          const [safePool, budget] = [[...curSafe], { n: 256 }];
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
            if (!peeled.size) {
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
      if (!picked?.added.length) {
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
