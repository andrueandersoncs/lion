/**
 * Causal `why` explanations and indexed De Bruijn `WfsCert` emission for `DatalogEngine`.
 */
import {
  addAll,
  assertEgdValEq,
  atomKey,
  type DerivCert,
  dedup,
  findCongruentAtomKey,
  type GroundAtom,
  type GroundRuleInstance,
  type PendingEgd,
  type WfsCert,
  type WfsProofRecord,
} from "./datalog-egd.ts";
import {
  matchBody,
  type PositiveStepResult,
  type RelGoal,
  type WfsRoundSnapshot,
  type WfsSnapshot,
} from "./datalog-ir.ts";
import {
  computeNegBridges,
  congAtomKey,
  OPAQUE_ATOM,
  OPAQUE_LIAR_ID,
} from "./datalog-verify.ts";
import { CongruenceEngine, type FTerm } from "./euf-chase.ts";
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
  const hasEq = snap.cong.eqs.length > 0;
  const [seen, out, cong] = [
    new Set<string>(),
    [] as Val[],
    hasEq ? snap.cong.clone() : snap.cong,
  ];
  const wcRep = (v: Val) =>
    hasEq ? vStr(cong.find(cong.register(valToTerm(v)))) : v;
  if (hasEq && wildcards.size > 0) {
    for (const env of envs) {
      for (const k of wildcards) {
        const v = env.get(k);
        if (v) {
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
  const atoms = [...snap.loKeys]
    .map((k) => snap.atomsByKey.get(k))
    .filter((a): a is GroundAtom => a !== undefined);
  const res = matchBody(
    [{ tag: "pos", goal }],
    atoms,
    snap.hiKeys,
    snap.cong,
    valToTerm
  );
  const seen = new Map<string, ReadonlyMap<string, Val>>();
  for (const m of res.steering ? [] : res.states) {
    const rk = valKey(vObj([...m.env]));
    seen.set(rk, seen.get(rk) ?? m.env);
  }
  return [...seen.values()];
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
  const [k, atom] = [atomKey(rel, args), { args, rel } as GroundAtom];
  const undec = (
    reason = UNDECIDED_WFS,
    truth: Bel = BEL_U,
    a = atom
  ): WhyExplanation => ({
    atom: a,
    kind: "undecided",
    reason,
    truth,
  });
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
    if (!snap.loKeys.has(ak)) {
      return snap.hiKeys.has(ak)
        ? undec(UNDECIDED_WFS, BEL_U, ga)
        : {
            atom: ga,
            kind: "absent",
            reason: `not derivable from base facts or rules for "${ga.rel}"`,
            truth: BEL_F,
          };
    }
    const p =
      snap.baseKeys.has(ak) || path.has(ak) ? undefined : snap.proofs.get(ak);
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
        premises: dedup([loHit, ...(snap.egdPos ?? [])]).map((pk) =>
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
  const allSnapRules = [
    ...snap.groundedByKey,
    ...(snap.hiOverApproxRules ?? []),
  ];
  const negBridges = computeNegBridges(snap, valToTerm, [
    ...allSnapRules.flatMap(([, gr]) => gr.negBody),
    ...(loHit === undefined ? [] : (snap.egdNeg ?? [])),
  ]);
  const rwNeg = (k: string): string =>
    negBridges.bridgedNegs.has(k) ? congAtomKey(k) : k;
  const [groundRules, ruleIndex] = [
    [] as GroundRuleInstance[],
    new Map<string, number>(),
  ];
  const addRule = (gk: string, gr: GroundRuleInstance): number => {
    let idx = ruleIndex.get(gk);
    if (idx === undefined) {
      idx = groundRules.push(gr) - 1;
      ruleIndex.set(gk, idx);
    }
    return idx;
  };
  for (const [gk, gr] of allSnapRules) {
    addRule(gk, { ...gr, negBody: gr.negBody.map(rwNeg) });
  }
  let targetBridge: readonly [number, readonly string[]] | undefined;
  if (loHit !== undefined) {
    const posBody = dedup([loHit, ...(snap.egdPos ?? [])]);
    const negBody = (snap.egdNeg ?? []).map(rwNeg);
    targetBridge = [
      addRule(JSON.stringify(["$egd_cong", target, posBody, negBody]), {
        head: target,
        negBody,
        posBody,
        ruleId: "$egd_cong",
      }),
      posBody,
    ];
  }
  for (const [gk, gr] of negBridges.rulesByKey) {
    addRule(gk, gr);
  }
  if (groundRules.some((r) => r.negBody.includes(OPAQUE_ATOM))) {
    addRule(JSON.stringify([OPAQUE_LIAR_ID, OPAQUE_ATOM]), {
      head: OPAQUE_ATOM,
      negBody: [OPAQUE_ATOM],
      posBody: [],
      ruleId: OPAQUE_LIAR_ID,
    });
  }
  const buildTree = (
    ak: string,
    proofs: ReadonlyMap<string, WfsProofRecord>,
    seen: ReadonlySet<string> = new Set(),
    ov?: readonly [number, readonly string[]]
  ): DerivCert | undefined => {
    if (!ov && snap.baseKeys.has(ak)) {
      return { atom: ak, tag: "baseFact" };
    }
    const p = ov || seen.has(ak) ? undefined : proofs.get(ak);
    const [idx, pos] = ov ?? (p ? [ruleIndex.get(p.groundKey), p.posKeys] : []);
    if (idx === undefined || !pos) {
      return undefined;
    }
    const nextSeen = ov ? seen : new Set(seen).add(ak);
    const subs = pos.map((pk) => buildTree(pk, proofs, nextSeen));
    return subs.every((s): s is DerivCert => s !== undefined)
      ? { posSub: subs, ruleIdx: idx, tag: "ruleApp" }
      : undefined;
  };
  const finalTree = buildTree(target, snap.proofs, new Set(), targetBridge);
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
    const mkW = (a: string, ov?: readonly [number, readonly string[]]) => {
      const tree = buildTree(a, rd.proofs, new Set(), ov);
      return tree ? [{ atom: a, tree }] : [];
    };
    const witnesses = [
      ...[...rd.lo].flatMap((a) => mkW(a)),
      ...(negBridges.roundLoWitnesses[idx] ?? []).flatMap((w) => {
        const rIdx = ruleIndex.get(w.gKey);
        return rIdx === undefined ? [] : mkW(w.atom, [rIdx, w.posBody]);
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
    universe: dedup([
      ...snap.baseKeys,
      ...finalHiSet,
      target,
      ...roundsOut.flatMap((rd) => rd.hi),
      ...groundRules.flatMap((r) => [r.head, ...r.posBody, ...r.negBody]),
    ]),
  };
};

export interface EgdSlice {
  readonly cong: CongruenceEngine;
  readonly keys: Set<string>;
  readonly negKeys: Set<string>;
  readonly posKeys: Set<string>;
  readonly vals: Val[];
}

export interface StepScratch {
  readonly atoms: Map<string, GroundAtom>;
  readonly cong: CongruenceEngine;
  readonly deferredOnly: Set<string>;
  readonly derived: Set<string>;
  readonly egdNeg: Set<string>;
  readonly egdPos: Set<string>;
  readonly egdValKeys: Set<string>;
  readonly egdVals: Val[];
  readonly grounded: Map<string, GroundRuleInstance>;
  readonly negTainted: Set<string>;
  readonly overApproxGrounded: Map<string, GroundRuleInstance>;
  readonly posState: EgdSlice | undefined;
  readonly proofs: Map<string, WfsProofRecord>;
}

/** Applies buffered EGDs in canonical untainted-first order, mirroring into `s.posState`. */
export const applyPendingEgds = (
  pending: PendingEgd[],
  s: StepScratch,
  valToTerm: (v: Val) => FTerm
) => {
  const wk = (p: PendingEgd): string =>
    `${p.tainted ? 1 : 0}\0${p.key}\0${[...p.posKeys].sort().join(",")}\0${[...p.negKeys].sort().join(",")}`;
  pending.sort((a, b) => (wk(a) < wk(b) ? -1 : wk(a) > wk(b) ? 1 : 0));
  let [changed, tainted] = [false, false];
  const step = (sl: EgdSlice, pe: PendingEgd, trackNeg = true): boolean => {
    const r = assertEgdValEq(
      sl.cong,
      sl.vals,
      pe.lv,
      pe.rv,
      valToTerm,
      sl.keys
    );
    if (r === "changed") {
      addAll(sl.posKeys, pe.posKeys);
      if (trackNeg) {
        addAll(sl.negKeys, pe.negKeys);
        tainted ||= pe.tainted;
      }
      changed = true;
    }
    return r === "overflow";
  };
  const root: EgdSlice = {
    cong: s.cong,
    keys: s.egdValKeys,
    negKeys: s.egdNeg,
    posKeys: s.egdPos,
    vals: s.egdVals,
  };
  for (const pe of pending) {
    if (
      step(root, pe) ||
      (s.posState && !pe.tainted && step(s.posState, pe, false))
    ) {
      return { changed, overflow: true, tainted };
    }
  }
  return { changed, overflow: false, tainted };
};

/** Records a derived ground atom, ground rule, proof, and deferred/untainted promotion. */
export const recordDerivedAtom = (
  ruleId: string,
  rel: string,
  headArgs: readonly Val[],
  basePos: readonly string[],
  baseNeg: readonly string[],
  mTainted: boolean,
  egdUse: "none" | "pos" | "full",
  egdNegTainted: boolean,
  s: StepScratch,
  overApprox = false,
  deferredDst?: Map<string, GroundRuleInstance>
): "none" | "added" | "promoted" => {
  const hk = atomKey(rel, headArgs);
  s.atoms.set(hk, s.atoms.get(hk) ?? { rel, args: headArgs });
  const extraPos =
    egdUse === "full"
      ? s.egdPos
      : egdUse === "pos"
        ? s.posState?.posKeys
        : undefined;
  const extraNeg = egdUse === "full" ? s.egdNeg : undefined;
  const posBody = extraPos ? dedup([...basePos, ...extraPos]) : basePos;
  const rawNeg = extraNeg ? dedup([...baseNeg, ...extraNeg]) : baseNeg;
  const isOA =
    deferredDst !== undefined || overApprox || rawNeg.includes(OPAQUE_ATOM);
  const negBody =
    isOA && !rawNeg.includes(OPAQUE_ATOM) ? [...rawNeg, OPAQUE_ATOM] : rawNeg;
  const gKey = JSON.stringify([ruleId, hk, posBody, negBody]);
  const gr = { head: hk, negBody, posBody, ruleId };
  const dst = deferredDst ?? (isOA ? s.overApproxGrounded : s.grounded);
  dst.set(gKey, dst.get(gKey) ?? gr);
  const wasDef = deferredDst === undefined && s.deferredOnly.delete(hk);
  const isTainted = isOA || mTainted || (egdUse === "full" && egdNegTainted);
  const rec = isOA
    ? undefined
    : { groundKey: gKey, negKeys: negBody, posKeys: posBody, ruleId };
  if (!s.derived.has(hk)) {
    s.derived.add(hk);
    if (isTainted) {
      s.negTainted.add(hk);
    }
    if (deferredDst !== undefined) {
      s.deferredOnly.add(hk);
    }
    if (rec) {
      s.proofs.set(hk, rec);
    }
    return "added";
  }
  if (wasDef || (!isTainted && s.negTainted.delete(hk))) {
    if (!isTainted) {
      s.negTainted.delete(hk);
    }
    if (rec) {
      s.proofs.set(hk, rec);
    }
    return "promoted";
  }
  return "none";
};

const mkSlice = (): EgdSlice => ({
  cong: new CongruenceEngine(),
  keys: new Set(),
  negKeys: new Set(),
  posKeys: new Set(),
  vals: [],
});

/** Allocates a fresh per-step scratch workspace for `positiveFixpoint`. */
export const mkScratch = (
  atoms: ReadonlyMap<string, GroundAtom>,
  derived: Iterable<string>,
  hasNoNeg = true
): StepScratch => ({
  atoms: new Map(atoms),
  cong: new CongruenceEngine(),
  deferredOnly: new Set(),
  derived: new Set(derived),
  egdNeg: new Set(),
  egdPos: new Set(),
  egdValKeys: new Set(),
  egdVals: [],
  grounded: new Map(),
  negTainted: new Set(),
  overApproxGrounded: new Map(),
  posState: hasNoNeg ? undefined : mkSlice(),
  proofs: new Map(),
});

/** Records a single WFS alternation round snapshot from `(hiStep, loStep)`. */
export const makeWfsRound = (
  hs: PositiveStepResult,
  ls: PositiveStepResult,
  l: ReadonlySet<string> = ls.derived
): WfsRoundSnapshot => ({
  egdNeg: ls.egdNeg,
  egdPos: ls.egdPos,
  hi: hs.derived,
  hiCong: hs.cong,
  hiEgdNeg: hs.egdNeg,
  hiEgdPos: hs.egdPos,
  lo: l,
  loCong: ls.cong,
  proofs: ls.proofs,
});
