/**
 * Causal `why` explanations and indexed De Bruijn `WfsCert` emission for `DatalogEngine`.
 */
import {
  atomKey,
  type DerivCert,
  type GroundAtom,
  type GroundRuleInstance,
  type WfsCert,
  type WfsProofRecord,
  type WfsRoundSnapshot,
  type WfsSnapshot,
  type WhyExplanation,
} from "./datalog-ir.ts";
import { BEL_C, BEL_F, BEL_T, BEL_U, containsHole, type Val } from "./value.ts";

/** Builds a causal `why` explanation for true, false, undecided, or inconsistent atoms. */
export const buildWhyExplanation = (
  rel: string,
  args: readonly Val[],
  snap: WfsSnapshot
): WhyExplanation => {
  const k = atomKey(rel, args);
  const atom: GroundAtom = { rel, args };
  if (snap.inconsistent) {
    return {
      truth: BEL_C,
      atom,
      kind: "undecided",
      reason: "inconsistent EGD rigid-constant conflict in database",
    };
  }
  if (!snap.converged || snap.steering !== undefined) {
    return {
      truth: BEL_U,
      atom,
      kind: "undecided",
      reason: "WFS evaluation did not converge or encountered steering signal",
    };
  }
  const visited = new Set<string>();
  const build = (ak: string, ga: GroundAtom): WhyExplanation => {
    if (snap.baseKeys.has(ak)) {
      return { truth: BEL_T, atom: ga, kind: "base" };
    }
    if (snap.loKeys.has(ak)) {
      const p = snap.proofs.get(ak);
      if (p === undefined || visited.has(ak)) {
        return { truth: BEL_T, atom: ga, kind: "base" };
      }
      visited.add(ak);
      return {
        truth: BEL_T,
        atom: ga,
        kind: "derived",
        ruleId: p.ruleId,
        premises: p.posKeys.map((pk) =>
          build(pk, snap.atomsByKey.get(pk) ?? ga)
        ),
        absentNegs: p.negKeys,
      };
    }
    if (snap.hiKeys.has(ak)) {
      return {
        truth: BEL_U,
        atom: ga,
        kind: "undecided",
        reason:
          "undecided under 3-valued WFS (negative cycle or unfounded ambiguity)",
      };
    }
    return {
      truth: BEL_F,
      atom: ga,
      kind: "absent",
      reason: `not derivable from base facts or rules for "${ga.rel}"`,
    };
  };
  return build(k, atom);
};

/** Emits an indexed De Bruijn `WfsCert` for any converged, consistent, hole-free `BEL_T` atom. */
export const buildWfsCert = (
  rel: string,
  args: readonly Val[],
  snap: WfsSnapshot
): WfsCert | undefined => {
  if (
    snap.inconsistent ||
    !snap.converged ||
    snap.steering !== undefined ||
    args.some(containsHole)
  ) {
    return undefined;
  }
  const target = atomKey(rel, args);
  if (!snap.loKeys.has(target)) {
    return undefined;
  }
  const groundRules: GroundRuleInstance[] = [];
  const ruleIndex = new Map<string, number>();
  for (const [gk, gr] of snap.groundedByKey) {
    ruleIndex.set(gk, groundRules.length);
    groundRules.push(gr);
  }
  const buildTree = (
    ak: string,
    proofs: ReadonlyMap<string, WfsProofRecord>,
    seen: Set<string>
  ): DerivCert | undefined => {
    if (snap.baseKeys.has(ak)) {
      return { tag: "baseFact", atom: ak };
    }
    if (seen.has(ak)) {
      return undefined;
    }
    const p = proofs.get(ak);
    if (p === undefined) {
      return undefined;
    }
    const idx = ruleIndex.get(p.groundKey);
    if (idx === undefined) {
      return undefined;
    }
    const nextSeen = new Set(seen);
    nextSeen.add(ak);
    const posSub: DerivCert[] = [];
    for (const pk of p.posKeys) {
      const sub = buildTree(pk, proofs, nextSeen);
      if (sub === undefined) {
        return undefined;
      }
      posSub.push(sub);
    }
    return { tag: "ruleApp", ruleIdx: idx, posSub };
  };

  const finalTree = buildTree(target, snap.proofs, new Set());
  if (finalTree === undefined) {
    return undefined;
  }
  const roundsOut: {
    hi: readonly string[];
    witnesses: readonly { atom: string; tree: DerivCert }[];
  }[] = [];
  for (let i = 0; i + 1 < snap.rounds.length; i++) {
    const rd = snap.rounds[i] as WfsRoundSnapshot;
    const ws: { atom: string; tree: DerivCert }[] = [];
    for (const a of rd.lo) {
      const t = buildTree(a, rd.proofs, new Set());
      if (t !== undefined) {
        ws.push({ atom: a, tree: t });
      }
    }
    roundsOut.push({ hi: [...rd.hi], witnesses: ws });
  }
  const universe = new Set<string>([...snap.baseKeys, ...snap.hiKeys, target]);
  for (const r of groundRules) {
    universe.add(r.head);
    for (const p of r.posBody) {
      universe.add(p);
    }
    for (const n of r.negBody) {
      universe.add(n);
    }
  }
  return {
    baseFacts: [...snap.baseKeys],
    universe: [...universe],
    groundRules,
    rounds: roundsOut,
    finalHi: [...snap.hiKeys],
    finalTree,
  };
};
