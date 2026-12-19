/**
 * Causal `why` explanations and indexed De Bruijn `WfsCert` emission for `DatalogEngine`.
 */
import {
  addAtomToPosIndex,
  atomKey,
  type DatalogRule,
  type DerivCert,
  type GroundAtom,
  type GroundRuleInstance,
  matchBody,
  type PosIndex,
  resolveArg,
  type WfsCert,
  type WfsProofRecord,
  type WfsRoundSnapshot,
  type WfsSnapshot,
  type WhyExplanation,
} from "./datalog-ir.ts";
import { assertEgdValEq, checkRowFitsCong } from "./datalog-schema.ts";
import { CongruenceEngine, type FTerm, ftermKey } from "./euf-chase.ts";
import {
  BEL_C,
  BEL_F,
  BEL_T,
  BEL_U,
  containsHole,
  type Schema,
  type Val,
  vArr,
  valEq,
  valKey,
  vObj,
  vStr,
} from "./value.ts";

/**
 * Materializes explicit ground congruence-bridge rules `rel(..., v', ...) :- rel(..., v, ...), ...egdPremises`
 * when non-conflicting EGDs equate terms in `derived`, keeping `WfsCert` 100% closed under congruence!
 */
export const materializeCongruenceBridges = (
  cong: CongruenceEngine,
  derived: Set<string>,
  atomsByKey: Map<string, GroundAtom>,
  groundedByKey: Map<string, GroundRuleInstance>,
  proofs: Map<string, WfsProofRecord>,
  egdPos: ReadonlySet<string>,
  egdNeg: ReadonlySet<string>,
  egdVals: readonly Val[],
  valToTerm: (v: Val) => FTerm,
  schemas?: ReadonlyMap<string, readonly Schema[]>
): { readonly changed: boolean; readonly schemaErr?: string } => {
  if (cong.eqs.length === 0) {
    return { changed: false };
  }
  const activeVals = new Map<string, Val>();
  const trackVal = (v: Val): void => {
    const vk = valKey(v);
    if (!activeVals.has(vk)) {
      activeVals.set(vk, v);
      cong.register(valToTerm(v));
    }
  };
  for (const ak of derived) {
    atomsByKey.get(ak)?.args.forEach(trackVal);
  }
  egdVals.forEach(trackVal);
  const classes = new Map<string, Map<string, Val>>();
  for (const [vk, v] of activeVals) {
    const rep = cong.find(cong.register(valToTerm(v)));
    const bucket = classes.get(rep) ?? new Map<string, Val>();
    classes.set(rep, bucket);
    bucket.set(vk, v);
  }
  let changed = false;
  let schemaErr: string | undefined;
  for (const ak of [...derived]) {
    const a = atomsByKey.get(ak);
    if (a === undefined) {
      continue;
    }
    const cols = schemas?.get(a.rel);
    for (let i = 0; i < a.args.length; i++) {
      const curVal = a.args[i] as Val;
      const peers = classes.get(cong.find(cong.register(valToTerm(curVal))));
      if (peers === undefined || peers.size <= 1) {
        continue;
      }
      for (const altVal of peers.values()) {
        if (valEq(curVal, altVal)) {
          continue;
        }
        const nextArgs = [...a.args];
        nextArgs[i] = altVal;
        if (cols !== undefined) {
          const fit = checkRowFitsCong(
            nextArgs,
            cols,
            cong,
            egdVals,
            valToTerm,
            false
          );
          if (fit !== "ok" && fit !== "cong") {
            schemaErr ??= `Rule "$egd_cong" derived row that does not fit schema for relation "${a.rel}"`;
            continue;
          }
        }
        const hk = atomKey(a.rel, nextArgs);
        if (derived.has(hk)) {
          continue;
        }
        const posKeys = [...new Set([ak, ...egdPos])];
        const negKeys = [...egdNeg];
        const gKey = JSON.stringify(["$egd_cong", hk, posKeys, negKeys]);
        if (!atomsByKey.has(hk)) {
          atomsByKey.set(hk, { rel: a.rel, args: nextArgs });
        }
        if (!groundedByKey.has(gKey)) {
          groundedByKey.set(gKey, {
            ruleId: "$egd_cong",
            head: hk,
            posBody: posKeys,
            negBody: negKeys,
          });
        }
        derived.add(hk);
        proofs.set(hk, {
          groundKey: gKey,
          ruleId: "$egd_cong",
          posKeys,
          negKeys,
        });
        changed = true;
      }
    }
  }
  return schemaErr === undefined ? { changed } : { changed, schemaErr };
};

/** Indexes any newly derived atoms into `posIndex` and pushes them into `nextDeltaByRel`. */
export const syncIndexDelta = (
  derived: ReadonlySet<string>,
  atomsByKey: ReadonlyMap<string, GroundAtom>,
  posIndex: PosIndex,
  indexedKeys: Set<string>,
  nextDeltaByRel: Map<string, GroundAtom[]>
): void => {
  for (const k of derived) {
    const a = indexedKeys.has(k) ? undefined : atomsByKey.get(k);
    if (a === undefined) {
      continue;
    }
    addAtomToPosIndex(posIndex, a);
    indexedKeys.add(k);
    const list = nextDeltaByRel.get(a.rel) ?? [];
    list.push(a);
    nextDeltaByRel.set(a.rel, list);
  }
};

/** Projects query bindings, deduplicating EGD-congruent wildcard rows while keeping distinct bags. */
export const projectQueryRows = (
  envs: readonly ReadonlyMap<string, Val>[],
  wildcards: ReadonlySet<string>,
  snap: WfsSnapshot,
  valToTerm: (v: Val) => FTerm
): Val => {
  const seen = new Set<string>();
  const out: Val[] = [];
  for (const env of envs) {
    const keyFields: [string, Val][] = [];
    const projFields: [string, Val][] = [];
    for (const [k, v] of env) {
      if (wildcards.has(k)) {
        keyFields.push([k, vStr(snap.cong.find(ftermKey(valToTerm(v))))]);
      } else {
        keyFields.push([k, v]);
        projFields.push([k, v]);
      }
    }
    const rk = valKey(vObj(keyFields));
    if (!seen.has(rk)) {
      seen.add(rk);
      out.push(vObj(projFields));
    }
  }
  return vArr(out);
};

/** Deduplicates query binding environments by canonical sorted value key. */
export const dedupQueryEnvs = (
  states: readonly { readonly env: ReadonlyMap<string, Val> }[]
): readonly ReadonlyMap<string, Val>[] => {
  const seen = new Set<string>();
  return states
    .filter((m) => {
      const rk = valKey(vObj([...m.env.entries()]));
      return !seen.has(rk) && Boolean(seen.add(rk));
    })
    .map((m) => m.env);
};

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

const EMPTY_NEG: ReadonlySet<string> = new Set();

type LocalEgdCache = Map<
  string,
  { readonly cong: CongruenceEngine; readonly vals: readonly Val[] } | null
>;

const verifyGroundRuleAgainstDb = (
  gr: GroundRuleInstance,
  rules: readonly DatalogRule[],
  schemas: ReadonlyMap<string, readonly Schema[]>,
  snap: WfsSnapshot,
  valToTerm: (v: Val) => FTerm,
  egdCache: LocalEgdCache
): boolean => {
  const headAtom = snap.atomsByKey.get(gr.head);
  const posAtoms = gr.posBody
    .map((pk) => snap.atomsByKey.get(pk))
    .filter((a): a is GroundAtom => a !== undefined);
  if (headAtom === undefined || posAtoms.length !== gr.posBody.length) {
    return false;
  }
  const negSet = new Set(gr.negBody);
  const ck = JSON.stringify([
    [...new Set(gr.posBody)].sort(),
    [...negSet].sort(),
  ]);
  let cached = egdCache.get(ck);
  if (cached === undefined) {
    const built = new CongruenceEngine();
    const vals: Val[] = [];
    let converged = false;
    for (let round = 0; round < 1024; round++) {
      let added = false;
      for (const r of rules) {
        if (r.egdEq === undefined) {
          continue;
        }
        const res = matchBody(r.body, posAtoms, EMPTY_NEG, built, valToTerm);
        if (res.steering !== undefined) {
          return false;
        }
        for (const m of res.states) {
          if (!m.negKeys.every((nk) => negSet.has(nk))) {
            continue;
          }
          const lv = resolveArg(r.egdEq[0], m.env);
          const rv = resolveArg(r.egdEq[1], m.env);
          if (lv !== undefined && rv !== undefined) {
            const eqRes = assertEgdValEq(built, vals, lv, rv, valToTerm);
            if (eqRes === "overflow") {
              egdCache.set(ck, null);
              return false;
            }
            added ||= eqRes === "changed";
          }
        }
      }
      if (!added) {
        converged = true;
        break;
      }
    }
    if (!converged) {
      egdCache.set(ck, null);
      return false;
    }
    cached = { cong: built, vals };
    egdCache.set(ck, cached);
  }
  if (cached === null) {
    return false;
  }
  const localCong = cached.cong.clone();
  const localEgdVals = cached.vals;
  const cols = schemas.get(headAtom.rel);
  const fit =
    cols === undefined
      ? "ok"
      : checkRowFitsCong(
          headAtom.args,
          cols,
          localCong,
          localEgdVals,
          valToTerm,
          false
        );
  const fitsSchema = fit === "ok" || fit === "cong";
  if (
    gr.ruleId === "$egd_cong" &&
    fitsSchema &&
    posAtoms.some(
      (src) =>
        src.rel === headAtom.rel &&
        src.args.length === headAtom.args.length &&
        headAtom.args.some((ha, i) => !valEq(src.args[i] as Val, ha)) &&
        headAtom.args.every(
          (ha, i) =>
            valEq(src.args[i] as Val, ha) ||
            localCong.areEqual(valToTerm(src.args[i] as Val), valToTerm(ha))
        )
    )
  ) {
    return true;
  }
  if (!fitsSchema) {
    return false;
  }
  for (let rIdx = 0; rIdx < rules.length; rIdx++) {
    const r = rules[rIdx] as DatalogRule;
    if (
      r.id !== gr.ruleId ||
      r.head === undefined ||
      r.head.rel !== headAtom.rel ||
      r.head.args.length !== headAtom.args.length
    ) {
      continue;
    }
    const res = matchBody(r.body, posAtoms, EMPTY_NEG, localCong, valToTerm);
    if (res.steering !== undefined) {
      continue;
    }
    const existsSet = new Set(r.existsVars ?? []);
    const expectedUid = snap.ruleUids?.[rIdx];
    for (const m of res.states) {
      if (!m.negKeys.every((nk) => negSet.has(nk))) {
        continue;
      }
      const headEnv = new Map(m.env);
      for (const ev of existsSet) {
        headEnv.delete(ev);
      }
      const bodyTerms =
        existsSet.size > 0
          ? [...m.env.entries()]
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([, v]) => valToTerm(v))
          : [];
      let headOk = true;
      for (let j = 0; j < r.head.args.length; j++) {
        const arg = r.head.args[j];
        const hv = headAtom.args[j] as Val;
        if (arg !== undefined && arg.tag === "var" && existsSet.has(arg.name)) {
          const sk = valToTerm(hv);
          if (
            sk.tag !== "skolem" ||
            (expectedUid !== undefined &&
              sk.ruleId !== JSON.stringify([expectedUid, arg.name])) ||
            sk.args.length !== bodyTerms.length ||
            !sk.args.every((sa, idx) =>
              localCong.areEqual(sa, bodyTerms[idx] as FTerm)
            )
          ) {
            headOk = false;
            break;
          }
          const prev = headEnv.get(arg.name);
          if (prev === undefined) {
            headEnv.set(arg.name, hv);
          } else if (!valEq(prev, hv)) {
            headOk = false;
            break;
          }
        }
      }
      if (
        headOk &&
        r.head.args.every((arg, j) => {
          const expected = resolveArg(arg, headEnv);
          return (
            expected !== undefined && valEq(expected, headAtom.args[j] as Val)
          );
        })
      ) {
        return true;
      }
    }
  }
  return false;
};

const groundRuleSignature = (gr: GroundRuleInstance): string =>
  JSON.stringify([
    gr.ruleId,
    gr.head,
    [...gr.posBody].sort(),
    [...gr.negBody].sort(),
  ]);

/** Independently verifies a `LogicWorld` against actual DB base facts, schemas, and rules. */
export const verifyWfsWorld = (
  rules: readonly DatalogRule[],
  schemas: ReadonlyMap<string, readonly Schema[]>,
  activeBaseKeys: ReadonlySet<string>,
  valToTerm: (v: Val) => FTerm,
  world: {
    readonly baseFacts: readonly string[];
    readonly groundRules: readonly GroundRuleInstance[];
    readonly universe: readonly string[];
  },
  snap: WfsSnapshot
): boolean => {
  if (snap.inconsistent || !snap.converged || snap.steering !== undefined) {
    return false;
  }
  const wBase = new Set(world.baseFacts);
  const univ = new Set(world.universe);
  if (
    wBase.size !== activeBaseKeys.size ||
    ![...activeBaseKeys].every((k) => wBase.has(k) && univ.has(k)) ||
    ![...snap.atomsByKey.keys()].every((k) => univ.has(k))
  ) {
    return false;
  }
  const worldRuleSigs = new Set<string>();
  const egdCache: LocalEgdCache = new Map();
  for (const gr of world.groundRules) {
    if (
      !(
        univ.has(gr.head) &&
        gr.posBody.every((p) => univ.has(p)) &&
        gr.negBody.every((n) => univ.has(n)) &&
        verifyGroundRuleAgainstDb(gr, rules, schemas, snap, valToTerm, egdCache)
      )
    ) {
      return false;
    }
    worldRuleSigs.add(groundRuleSignature(gr));
  }
  return [...snap.groundedByKey.values()].every((e) =>
    worldRuleSigs.has(groundRuleSignature(e))
  );
};
