/**
 * Causal `why` explanations and indexed De Bruijn `WfsCert` emission for `DatalogEngine`.
 */
import {
  addAll,
  assertEgdValEq,
  buildCycleOracle,
  findCongruentAtomKey,
  type PendingEgd,
} from "./datalog-egd.ts";
import {
  atomKey,
  type DerivCert,
  type GroundAtom,
  type GroundRuleInstance,
  matchBody,
  type PositiveStepResult,
  type RelGoal,
  type StepScratch,
  type WfsCert,
  type WfsProofRecord,
  type WfsSnapshot,
} from "./datalog-ir.ts";
import { concreteCompoundPeers } from "./datalog-peers.ts";
import { computeNegBridges, congAtomKey } from "./datalog-verify.ts";
import type { Outcome } from "./effect.ts";
import type { CongruenceEngine, FTerm } from "./euf-chase.ts";
import {
  BEL_C,
  BEL_F,
  BEL_T,
  BEL_U,
  type Bel,
  containsHole,
  type Val,
  vArr,
  valKey,
  vObj,
  vStr,
} from "./value.ts";

export { verifyWfsWorld } from "./datalog-verify.ts";

export type WhyExplanation = {
  readonly atom: GroundAtom;
  readonly truth: Bel;
} & (
  | { readonly kind: "base" }
  | {
      readonly absentNegs: readonly string[];
      readonly kind: "derived";
      readonly premises: readonly WhyExplanation[];
      readonly ruleId: string;
    }
  | { readonly kind: "absent" | "undecided"; readonly reason: string }
);

const isSnapReady = (snap: WfsSnapshot): boolean =>
  !(snap.inconsistent || !snap.converged || snap.steering !== undefined);

/** Evaluates a goal's epistemic `Bel` truth status modulo EGD congruence. */
export const evalTruthOf = (
  rel: string,
  args: readonly Val[],
  snap: WfsSnapshot,
  valToTerm: (x: Val) => FTerm
): Bel => {
  if (!isSnapReady(snap)) {
    return snap.inconsistent ? BEL_C : BEL_U;
  }
  const hit = (ks: ReadonlySet<string>, c: CongruenceEngine) =>
    findCongruentAtomKey(rel, args, ks, snap.atomsByKey, c, valToTerm);
  const hiHit = hit(snap.hiKeys, snap.hiCong ?? snap.cong);
  return hiHit && hit(snap.loKeys, snap.cong) ? BEL_T : hiHit ? BEL_U : BEL_F;
};

/** Projects query bindings, deduplicating EGD-congruent wildcard rows while keeping distinct bags. */
export const projectQueryRows = (
  envs: readonly ReadonlyMap<string, Val>[],
  wildcards: ReadonlySet<string>,
  snap: WfsSnapshot,
  valToTerm: (v: Val) => FTerm
): Val => {
  const [seen, out, hasEq] = [
    new Set<string>(),
    [] as Val[],
    snap.cong.eqs.length > 0,
  ];
  const cong = hasEq ? snap.cong.clone() : snap.cong;
  const wcRep = (v: Val) =>
    hasEq ? vStr(cong.find(cong.register(valToTerm(v)))) : v;
  if (hasEq && wildcards.size > 0) {
    for (const env of envs) {
      for (const [k, v] of env) {
        if (wildcards.has(k)) {
          cong.register(valToTerm(v));
        }
      }
    }
  }
  for (const env of envs) {
    const rk = valKey(
      vObj([...env].map(([k, v]) => [k, wildcards.has(k) ? wcRep(v) : v]))
    );
    if (!seen.has(rk)) {
      seen.add(rk);
      out.push(vObj([...env].filter(([k]) => !wildcards.has(k))));
    }
  }
  return vArr(out);
};

/** Queries all certainly-true (`BEL_T`) bindings for a single relation goal. */
export const querySnapshotGoal = (
  goal: RelGoal,
  snap: WfsSnapshot,
  valToTerm: (v: Val) => FTerm
): readonly ReadonlyMap<string, Val>[] => {
  if (!isSnapReady(snap)) {
    return [];
  }
  const res = matchBody(
    [{ tag: "pos", goal }],
    [...snap.loKeys].flatMap((k) => {
      const a = snap.atomsByKey.get(k);
      return a ? [a] : [];
    }),
    snap.hiKeys,
    snap.cong,
    valToTerm
  );
  const seen = new Set<string>();
  return res.steering === undefined
    ? res.states
        .filter((m) => {
          const rk = valKey(vObj([...m.env.entries()]));
          return !seen.has(rk) && Boolean(seen.add(rk));
        })
        .map((m) => m.env)
    : [];
};

const UNDECIDED_WFS =
  "undecided under 3-valued WFS (negative cycle or unfounded ambiguity)";

/** Builds a causal `why` explanation for true, false, undecided, or inconsistent atoms. */
export const buildWhyExplanation = (
  rel: string,
  args: readonly Val[],
  snap: WfsSnapshot,
  valToTerm?: (v: Val) => FTerm
): WhyExplanation => {
  const k = atomKey(rel, args);
  const atom: GroundAtom = { rel, args };
  const undec = (
    reason = UNDECIDED_WFS,
    truth: Bel = BEL_U
  ): WhyExplanation => ({ atom, kind: "undecided", reason, truth });
  if (!isSnapReady(snap)) {
    return undec(
      snap.inconsistent
        ? "inconsistent EGD rigid-constant conflict in database"
        : "WFS evaluation did not converge or encountered steering signal",
      snap.inconsistent ? BEL_C : BEL_U
    );
  }
  const memo = new Map<string, WhyExplanation>();
  const build = (
    ak: string,
    ga: GroundAtom,
    path: ReadonlySet<string>
  ): WhyExplanation => {
    const hit = memo.get(ak);
    if (hit) {
      return hit;
    }
    if (snap.baseKeys.has(ak)) {
      return { atom: ga, kind: "base", truth: BEL_T };
    }
    if (!snap.loKeys.has(ak)) {
      return snap.hiKeys.has(ak)
        ? { atom: ga, kind: "undecided", reason: UNDECIDED_WFS, truth: BEL_U }
        : {
            atom: ga,
            kind: "absent",
            reason: `not derivable from base facts or rules for "${ga.rel}"`,
            truth: BEL_F,
          };
    }
    const p = path.has(ak) ? undefined : snap.proofs.get(ak);
    if (!p) {
      return { atom: ga, kind: "base", truth: BEL_T };
    }
    const nextPath = new Set(path).add(ak);
    const res: WhyExplanation = {
      absentNegs: p.negKeys,
      atom: ga,
      kind: "derived",
      premises: p.posKeys.map((pk) =>
        build(pk, snap.atomsByKey.get(pk) ?? ga, nextPath)
      ),
      ruleId: p.ruleId,
      truth: BEL_T,
    };
    memo.set(ak, res);
    return res;
  };
  if (valToTerm && !snap.loKeys.has(k)) {
    const hit = (ks: ReadonlySet<string>, c: CongruenceEngine) =>
      findCongruentAtomKey(rel, args, ks, snap.atomsByKey, c, valToTerm);
    const loHit = hit(snap.loKeys, snap.cong);
    if (loHit !== undefined) {
      return {
        absentNegs: [...(snap.egdNeg ?? [])],
        atom,
        kind: "derived",
        premises: [...new Set([loHit, ...(snap.egdPos ?? [])])].map((pk) =>
          build(pk, snap.atomsByKey.get(pk) ?? atom, new Set())
        ),
        ruleId: "$egd_cong",
        truth: BEL_T,
      };
    }
    if (hit(snap.hiKeys, snap.hiCong ?? snap.cong)) {
      return undec();
    }
  }
  return build(k, atom, new Set());
};

/** Emits an indexed De Bruijn `WfsCert` for any converged, consistent, hole-free `BEL_T` atom. */
export const buildWfsCert = (
  rel: string,
  args: readonly Val[],
  snap: WfsSnapshot,
  valToTerm?: (v: Val) => FTerm
): WfsCert | undefined => {
  if (!isSnapReady(snap) || args.some(containsHole)) {
    return undefined;
  }
  const rawTarget = atomKey(rel, args);
  const findCong = (ks: ReadonlySet<string>, c: CongruenceEngine) =>
    valToTerm
      ? findCongruentAtomKey(rel, args, ks, snap.atomsByKey, c, valToTerm)
      : undefined;
  const loHit = snap.loKeys.has(rawTarget)
    ? undefined
    : findCong(snap.loKeys, snap.cong);
  if (!(snap.loKeys.has(rawTarget) || loHit !== undefined)) {
    return undefined;
  }
  const target = loHit === undefined ? rawTarget : congAtomKey(rawTarget);
  const negBridges = computeNegBridges(snap, valToTerm, [
    ...[...snap.groundedByKey.values()].flatMap((gr) => gr.negBody),
    ...(loHit === undefined ? [] : (snap.egdNeg ?? [])),
  ]);
  const rwNeg = (k: string): string =>
    negBridges.bridgedNegs.has(k) ? congAtomKey(k) : k;
  const groundRules: GroundRuleInstance[] = [];
  const ruleIndex = new Map<string, number>();
  const addRule = (gk: string, gr: GroundRuleInstance): number => {
    const prev = ruleIndex.get(gk);
    if (prev !== undefined) {
      return prev;
    }
    const idx = groundRules.length;
    ruleIndex.set(gk, idx);
    groundRules.push(gr);
    return idx;
  };
  for (const [gk, gr] of snap.groundedByKey) {
    addRule(gk, { ...gr, negBody: gr.negBody.map(rwNeg) });
  }
  let targetBridge: { idx: number; posBody: string[] } | undefined;
  if (loHit !== undefined) {
    const posBody = [...new Set([loHit, ...(snap.egdPos ?? [])])];
    const negBody = (snap.egdNeg ?? []).map(rwNeg);
    const gKey = JSON.stringify(["$egd_cong", target, posBody, negBody]);
    targetBridge = {
      idx: addRule(gKey, {
        head: target,
        negBody,
        posBody,
        ruleId: "$egd_cong",
      }),
      posBody,
    };
  }
  for (const [gk, gr] of negBridges.rulesByKey) {
    addRule(gk, gr);
  }
  const buildRuleTree = (
    idx: number,
    posBody: readonly string[],
    proofs: ReadonlyMap<string, WfsProofRecord>,
    seen: ReadonlySet<string> = new Set()
  ): DerivCert | undefined => {
    const subs = posBody.map((pk) => buildTree(pk, proofs, seen));
    return subs.every((s): s is DerivCert => s !== undefined)
      ? { posSub: subs, ruleIdx: idx, tag: "ruleApp" }
      : undefined;
  };
  const buildTree = (
    ak: string,
    proofs: ReadonlyMap<string, WfsProofRecord>,
    seen: ReadonlySet<string>
  ): DerivCert | undefined => {
    if (snap.baseKeys.has(ak)) {
      return { tag: "baseFact", atom: ak };
    }
    const p = seen.has(ak) ? undefined : proofs.get(ak);
    const idx = p ? ruleIndex.get(p.groundKey) : undefined;
    return p && idx !== undefined
      ? buildRuleTree(idx, p.posKeys, proofs, new Set(seen).add(ak))
      : undefined;
  };
  const finalTree = targetBridge
    ? buildRuleTree(targetBridge.idx, targetBridge.posBody, snap.proofs)
    : buildTree(target, snap.proofs, new Set());
  if (!finalTree) {
    return undefined;
  }
  const closeHi = (hi: Set<string>, lo: ReadonlySet<string>): void => {
    addAll(hi, snap.baseKeys);
    for (let added = true; added; ) {
      added = false;
      for (const r of groundRules) {
        if (
          !hi.has(r.head) &&
          r.posBody.every((p) => hi.has(p)) &&
          r.negBody.every((n) => !lo.has(n))
        ) {
          hi.add(r.head);
          added = true;
        }
      }
    }
  };
  const curLo = new Set<string>();
  const roundsOut = snap.rounds.slice(0, -1).map((rd, idx) => {
    const rdHi = new Set([...rd.hi, ...(negBridges.roundHiExtra[idx] ?? [])]);
    if (targetBridge && rd.hiCong && findCong(rd.hi, rd.hiCong)) {
      rdHi.add(target);
    }
    closeHi(rdHi, curLo);
    const witnesses = [
      ...[...rd.lo].flatMap((a) => {
        const tree = buildTree(a, rd.proofs, new Set());
        return tree ? [{ atom: a, tree }] : [];
      }),
      ...(negBridges.roundLoWitnesses[idx] ?? []).flatMap((w) => {
        const rIdx = ruleIndex.get(w.gKey);
        const tree =
          rIdx === undefined
            ? undefined
            : buildRuleTree(rIdx, w.posBody, rd.proofs);
        return tree ? [{ atom: w.atom, tree }] : [];
      }),
    ];
    addAll(
      curLo,
      witnesses.map((w) => w.atom)
    );
    return { hi: [...rdHi], witnesses };
  });
  const finalHiSet = new Set([
    ...snap.hiKeys,
    ...negBridges.finalHiExtra,
    ...(targetBridge ? [target] : []),
  ]);
  closeHi(finalHiSet, curLo);
  return {
    baseFacts: [...snap.baseKeys],
    finalHi: [...finalHiSet],
    finalTree,
    groundRules,
    rounds: roundsOut,
    universe: [
      ...new Set([
        ...snap.baseKeys,
        ...finalHiSet,
        target,
        ...roundsOut.flatMap((rd) => rd.hi),
        ...groundRules.flatMap((r) => [r.head, ...r.posBody, ...r.negBody]),
      ]),
    ],
  };
};

/** Applies buffered EGDs in canonical untainted-first order, recording edges and mirroring into `s.posState`. */
export const applyPendingEgds = (
  pending: PendingEgd[],
  s: StepScratch,
  valToTerm: (v: Val) => FTerm
) => {
  const wk = (p: PendingEgd): string =>
    `${p.tainted ? 1 : 0}\0${p.key}\0${[...p.posKeys].sort().join(",")}\0${[...p.negKeys].sort().join(",")}`;
  pending.sort((a, b) => (wk(a) < wk(b) ? -1 : wk(a) > wk(b) ? 1 : 0));
  let [changed, tainted] = [false, false];
  const applyOne = (
    c: CongruenceEngine,
    vs: Val[],
    ks: Set<string>,
    pe: PendingEgd,
    pDst: Set<string>,
    nDst?: Set<string>
  ): boolean => {
    const r = assertEgdValEq(c, vs, pe.lv, pe.rv, valToTerm, ks);
    if (r === "changed") {
      addAll(pDst, pe.posKeys);
      if (nDst) {
        addAll(nDst, pe.negKeys);
        tainted ||= pe.tainted;
      }
      changed = true;
    }
    return r === "overflow";
  };
  for (const pe of pending) {
    if (applyOne(s.cong, s.egdVals, s.egdValKeys, pe, s.egdPos, s.egdNeg)) {
      return { changed, overflow: true, tainted };
    }
    const ps = s.posState;
    if (
      ps &&
      !pe.tainted &&
      applyOne(ps.cong, ps.vals, ps.keys, pe, ps.posKeys)
    ) {
      return { changed, overflow: true, tainted };
    }
  }
  return { changed, overflow: false, tainted };
};

/** Computes the set of `valKey`s reachable purely from untainted atoms, untainted EGDs, and their peers. */
export const collectUntaintedValKeys = (
  s: StepScratch,
  valToTerm: (v: Val) => FTerm,
  intensionalRels: ReadonlySet<string> = new Set()
): Set<string> => {
  const [uVals, uIntVals] = [new Map<string, Val>(), new Map<string, Val>()];
  const addAllVals = (dst: Map<string, Val>, vs: Iterable<Val>) => {
    for (const v of vs) {
      const k = valKey(v);
      dst.set(k, dst.get(k) ?? v);
    }
  };
  for (const dk of s.derived) {
    const a = s.negTainted.has(dk) ? undefined : s.atoms.get(dk);
    if (a) {
      addAllVals(uVals, a.args);
      if (intensionalRels.has(a.rel)) {
        addAllVals(uIntVals, a.args);
      }
    }
  }
  const ps = s.posState;
  const uCong = ps?.cong.clone();
  if (!(ps && uCong) || buildCycleOracle(uCong, ps.vals, valToTerm).hasCycles) {
    return new Set(uVals.keys());
  }
  addAllVals(uVals, ps.vals);
  if (uCong.eqs.length > 0) {
    for (const v of uVals.values()) {
      uCong.register(valToTerm(v), false);
    }
    uCong.flushCongruence();
    const c = concreteCompoundPeers(
      uVals.values(),
      uCong,
      ps.vals,
      valToTerm,
      uIntVals.values()
    );
    if (!(c.overflow || c.hasCycle)) {
      addAllVals(uVals, [
        ...c.groundNormVals,
        ...c.groundPeers,
        ...c.intNormVals,
        ...c.intPeers,
      ]);
    }
  }
  return new Set(uVals.keys());
};

/** Maps tainted-origin `valKey`s (and their `peersBySrc` expansions) to their lex-min witnessing tainted atom key. */
export const collectTaintedValOrigins = (
  taintedKeys: ReadonlySet<string>,
  atoms: ReadonlyMap<string, GroundAtom>,
  peersBySrc: ReadonlyMap<string, ReadonlySet<string>>
): Map<string, string> => {
  const m = new Map<string, string>();
  const setMin = (k: string, orig: string) =>
    (m.get(k) === undefined || orig < (m.get(k) as string)) &&
    Boolean(m.set(k, orig));
  for (const dk of taintedKeys) {
    for (const v of atoms.get(dk)?.args ?? []) {
      setMin(valKey(v), dk);
    }
  }
  for (let grow = true; grow; ) {
    grow = false;
    for (const [srcK, peerSet] of peersBySrc) {
      const orig = m.get(srcK);
      for (const pk of orig === undefined ? [] : peerSet) {
        grow = setMin(pk, orig as string) || grow;
      }
    }
  }
  return m;
};

/** Records a derived ground atom, ground rule, proof, and untainted promotion. */
export const recordDerivedAtom = (
  ruleId: string,
  rel: string,
  headArgs: readonly Val[],
  basePos: readonly string[],
  baseNeg: readonly string[],
  mTainted: boolean,
  egdUse: "none" | "pos" | "full",
  egdNegTainted: boolean,
  s: StepScratch
): "none" | "added" | "promoted" => {
  const hk = atomKey(rel, headArgs);
  s.atoms.set(hk, s.atoms.get(hk) ?? { rel, args: headArgs });
  const extraPos =
    egdUse === "full"
      ? s.egdPos
      : egdUse === "pos"
        ? s.posState?.posKeys
        : undefined;
  const posBody = extraPos ? [...new Set([...basePos, ...extraPos])] : basePos;
  const negBody =
    egdUse === "full" ? [...new Set([...baseNeg, ...s.egdNeg])] : baseNeg;
  const isTainted = mTainted || (egdUse === "full" && egdNegTainted);
  const gKey = JSON.stringify([ruleId, hk, posBody, negBody]);
  s.grounded.set(
    gKey,
    s.grounded.get(gKey) ?? { head: hk, negBody, posBody, ruleId }
  );
  const rec = { groundKey: gKey, negKeys: negBody, posKeys: posBody, ruleId };
  if (!s.derived.has(hk)) {
    s.derived.add(hk);
    if (isTainted) {
      s.negTainted.add(hk);
    }
    s.proofs.set(hk, rec);
    return "added";
  }
  if (!isTainted && s.negTainted.delete(hk)) {
    s.proofs.set(hk, rec);
    return "promoted";
  }
  return "none";
};

/** Constructs a `WfsSnapshot` from shared pass containers and per-return overrides. */
export const buildWfsSnapshot = <R extends string>(
  ctx: Pick<
    WfsSnapshot,
    | "atomsByKey"
    | "baseKeys"
    | "groundedByKey"
    | "negAtoms"
    | "rounds"
    | "ruleUids"
  > & { readonly emptyCong: CongruenceEngine },
  o: {
    readonly converged?: boolean;
    readonly hi: ReadonlySet<string>;
    readonly inconsistent?: boolean;
    readonly lastHi?: PositiveStepResult | undefined;
    readonly lastLo?: PositiveStepResult | undefined;
    readonly lo: ReadonlySet<string>;
    readonly retry?: R | undefined;
    readonly steering?: Outcome<never, string> | undefined;
  }
): WfsSnapshot & { readonly retry?: R } => {
  const { emptyCong, ...shared } = ctx;
  return {
    ...shared,
    cong: o.lastLo?.cong ?? emptyCong,
    converged: o.converged ?? false,
    egdNeg: o.lastLo?.egdNeg ?? [],
    egdPos: o.lastLo?.egdPos ?? [],
    egdVals: o.lastLo?.egdVals ?? [],
    hiCong: o.lastHi?.cong ?? emptyCong,
    hiEgdNeg: o.lastHi?.egdNeg ?? [],
    hiEgdPos: o.lastHi?.egdPos ?? [],
    hiKeys: o.hi,
    inconsistent: o.inconsistent ?? false,
    loKeys: o.lo,
    proofs: o.lastLo?.proofs ?? new Map(),
    ...(o.steering === undefined ? {} : { steering: o.steering }),
    ...(o.retry ? { retry: o.retry } : {}),
  };
};
