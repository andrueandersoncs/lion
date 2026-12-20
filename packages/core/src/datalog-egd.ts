/** Structural EGD closure, quotient-graph conflict detection, concrete peer synthesis, and congruence-aware atom matching. */
import {
  type CongruenceEngine,
  canonObjMap,
  type FTerm,
  ftermKey,
  isSkolemVal,
  valChildren,
} from "./euf-chase.ts";
import { type Val, vAdt, vArr, valEq, valKey, vObj } from "./value.ts";

export type {
  DerivCert,
  GroundRuleInstance,
  WfsCert,
} from "./proof-checkers.ts";

export interface GroundAtom {
  readonly args: readonly Val[];
  readonly rel: string;
}
export interface WfsProofRecord {
  readonly groundKey: string;
  readonly negKeys: readonly string[];
  readonly posKeys: readonly string[];
  readonly ruleId: string;
}
export interface PosIndex {
  readonly byRel: Map<string, GroundAtom[]>;
  readonly byRelArg: Map<string, GroundAtom[]>;
}
export interface NegOracle {
  readonly atomsByRel: ReadonlyMap<string, readonly GroundAtom[]>;
  readonly cong: CongruenceEngine;
  readonly negAtoms?: Map<string, GroundAtom>;
}
export interface CycleOracle {
  readonly hasCycles: boolean;
  readonly valReachesCycle: (v: Val) => boolean;
}
export interface PendingEgd {
  readonly key: string;
  readonly lv: Val;
  readonly negKeys: readonly string[];
  readonly posKeys: readonly string[];
  readonly rv: Val;
  readonly tainted: boolean;
}

export const atomKey = (rel: string, args: readonly Val[]): string =>
  `${rel}(${args.map(valKey).join(",")})`;

export const addAll = (dst: Set<string>, ks: Iterable<string>): void => {
  for (const k of ks) {
    dst.add(k);
  }
};

export const copyMissing = <K, V>(
  src: ReadonlyMap<K, V>,
  dst: Map<K, V>
): void => {
  for (const [k, v] of src) {
    if (!dst.has(k)) {
      dst.set(k, v);
    }
  }
};

export const createPosIndex = (): PosIndex => ({
  byRel: new Map(),
  byRelArg: new Map(),
});

export const pushMap = <K, V>(m: Map<K, V[]>, k: K, v: V): void => {
  const list = m.get(k) ?? [];
  list.push(v);
  m.set(k, list);
};

export const addAtomToPosIndex = (idx: PosIndex, a: GroundAtom): void => {
  pushMap(idx.byRel, a.rel, a);
  for (let i = 0; i < a.args.length; i++) {
    pushMap(idx.byRelArg, `${a.rel}#${i}=${valKey(a.args[i] as Val)}`, a);
  }
};

export const buildPosIndex = (posAtoms: readonly GroundAtom[]): PosIndex => {
  const idx = createPosIndex();
  for (const a of posAtoms) {
    addAtomToPosIndex(idx, a);
  }
  return idx;
};

export const isOpaqueLeaf = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  v.tag === "hole" || (v.tag === "unknown" && !isSkolemVal(v, valToTerm));

export const hasSkolemVal = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  isSkolemVal(v, valToTerm) ||
  valChildren(v).some((c) => hasSkolemVal(c, valToTerm));

export const hasUnknownVal = (v: Val): boolean =>
  v.tag === "unknown" || valChildren(v).some(hasUnknownVal);

export const walkUniqueSubVals = (
  roots: readonly Val[],
  fn: (sub: Val, key: string) => void,
  seen: Set<string> = new Set()
): void => {
  const visit = (v: Val): void => {
    const k = valKey(v);
    if (!seen.has(k)) {
      seen.add(k);
      fn(v, k);
      valChildren(v).forEach(visit);
    }
  };
  roots.forEach(visit);
};

export const mapValChildren = (v: Val, fn: (x: Val) => Val): Val =>
  v.tag === "arr"
    ? vArr(v.items.map(fn))
    : v.tag === "adt"
      ? vAdt(v.ctor, v.args.map(fn))
      : v.tag === "obj"
        ? vObj([...canonObjMap(v.fields)].map(([k, fv]) => [k, fn(fv)]))
        : v;

/** Merge-version-tracked equivalence-class index over all sub-values of `egdVals`. */
export const createEgdClassIndex = (
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm
) => {
  let regKeys: (readonly [string, Val])[] | undefined;
  let classes: Map<string, Map<string, Val>> | undefined;
  let cachedVersion = -1;
  const ensure = (): Map<string, Map<string, Val>> => {
    if (regKeys === undefined) {
      regKeys = [];
      walkUniqueSubVals(egdVals, (sub) => {
        regKeys?.push([cong.register(valToTerm(sub), false), sub]);
      });
    }
    cong.flushCongruence();
    if (classes === undefined || cachedVersion !== cong.mergeVersion) {
      classes = new Map();
      for (const [rk, v] of regKeys) {
        const rep = cong.find(rk);
        const b = classes.get(rep) ?? new Map<string, Val>();
        classes.set(rep, b);
        b.set(valKey(v), v);
      }
      cachedVersion = cong.mergeVersion;
    }
    return classes;
  };
  return {
    entries: () => ensure().entries(),
    get: (v: Val) => {
      let map = ensure();
      const prevVer = cong.mergeVersion;
      const rk = cong.register(valToTerm(v));
      if (cong.mergeVersion !== prevVer) {
        map = ensure();
      }
      const rep = cong.find(rk);
      return { bucket: map.get(rep), rep };
    },
    nonTrivialVals: () =>
      [...ensure().values()].flatMap((b) =>
        b.size > 1 ? [...b.values()] : []
      ),
  };
};

export type EgdClassIndex = ReturnType<typeof createEgdClassIndex>;

export const compoundHeadArgs = (
  v: Val
): readonly [string, readonly Val[]] | undefined => {
  if (v.tag === "arr") {
    return [`arr:${v.items.length}`, v.items];
  }
  if (v.tag === "adt") {
    return [JSON.stringify(["adt", v.ctor, v.args.length]), v.args];
  }
  if (v.tag !== "obj") {
    return undefined;
  }
  const m = canonObjMap(v.fields);
  const ks = [...m.keys()].sort();
  return [JSON.stringify(["obj", ks]), ks.map((k) => m.get(k) as Val)];
};

/** Iterative Tarjan SCC partition (order-independent equivalence classes of mutually reachable nodes). */
export const computeSccIds = (
  adj: ReadonlyMap<string, readonly string[]>
): Map<string, number> => {
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const scc = new Map<string, number>();
  const onStack = new Set<string>();
  const tStack: string[] = [];
  let nextIdx = 0;
  let nextScc = 0;
  const enter = (v: string, dfs: [string, number][]) => {
    idx.set(v, nextIdx);
    low.set(v, nextIdx++);
    tStack.push(v);
    onStack.add(v);
    dfs.push([v, 0]);
  };
  for (const start of adj.keys()) {
    if (idx.has(start)) {
      continue;
    }
    const dfs: [string, number][] = [];
    enter(start, dfs);
    while (dfs.length > 0) {
      const top = dfs.at(-1) as [string, number];
      const [v, ei] = top;
      const w = adj.get(v)?.[ei];
      if (w !== undefined) {
        top[1] = ei + 1;
        if (!idx.has(w)) {
          enter(w, dfs);
        } else if (onStack.has(w)) {
          low.set(v, Math.min(low.get(v) as number, idx.get(w) as number));
        }
        continue;
      }
      dfs.pop();
      const p = dfs.at(-1)?.[0];
      if (p !== undefined) {
        low.set(p, Math.min(low.get(p) as number, low.get(v) as number));
      }
      if (low.get(v) === idx.get(v)) {
        for (let x = ""; x !== v; ) {
          x = tStack.pop() as string;
          onStack.delete(x);
          scc.set(x, nextScc);
        }
        nextScc += 1;
      }
    }
  }
  return scc;
};

/** Rewrites unknown leaves in `v` using `normByRep`, stopping inside `frozenKeys` subtrees. */
export const substByRep = (
  v: Val,
  normByRep: ReadonlyMap<string, Val>,
  cong: CongruenceEngine,
  valToTerm: (x: Val) => FTerm,
  frozenKeys?: ReadonlySet<string>
): Val =>
  frozenKeys?.has(valKey(v))
    ? v
    : v.tag === "unknown"
      ? (normByRep.get(cong.find(cong.register(valToTerm(v)))) ?? v)
      : mapValChildren(v, (c) =>
          substByRep(c, normByRep, cong, valToTerm, frozenKeys)
        );

/** Precomputes in O(V+E) which congruence classes reach ANY constructor cycle (per-compound strict-child check). */
export const buildCycleOracle = (
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm
): CycleOracle => {
  if (cong.eqs.length === 0) {
    return { hasCycles: false, valReachesCycle: () => false };
  }
  const adj = new Map<string, string[]>();
  const rev = new Map<string, string[]>();
  const selfLoop = new Set<string>();
  for (const [r, bucket] of createEgdClassIndex(
    cong,
    egdVals,
    valToTerm
  ).entries()) {
    const edges = new Set<string>();
    for (const v of bucket.values()) {
      for (const arg of compoundHeadArgs(v)?.[1] ?? []) {
        const c = cong.find(cong.register(valToTerm(arg)));
        if (c === r) {
          selfLoop.add(r);
        }
        edges.add(c);
      }
    }
    adj.set(r, [...edges]);
    for (const c of edges) {
      pushMap(rev, c, r);
    }
  }
  const scc = computeSccIds(adj);
  const sccCount = new Map<number, number>();
  for (const sid of scc.values()) {
    sccCount.set(sid, (sccCount.get(sid) ?? 0) + 1);
  }
  const reachesCyc = new Set<string>();
  for (const [r, sid] of scc) {
    if (selfLoop.has(r) || (sccCount.get(sid) ?? 0) > 1) {
      reachesCyc.add(r);
    }
  }
  for (const cur of reachesCyc) {
    addAll(reachesCyc, rev.get(cur) ?? []);
  }
  if (reachesCyc.size === 0) {
    return { hasCycles: false, valReachesCycle: () => false };
  }
  const cycRoots = [...reachesCyc];
  let liveCyc: ReadonlySet<string> = reachesCyc;
  let cachedVersion = cong.mergeVersion;
  return {
    hasCycles: true,
    valReachesCycle: (v: Val): boolean => {
      if (cachedVersion !== cong.mergeVersion) {
        liveCyc = new Set(cycRoots.map((r) => cong.find(r)));
        cachedVersion = cong.mergeVersion;
      }
      const ha = compoundHeadArgs(v);
      let hit = false;
      walkUniqueSubVals(ha ? ha[1] : [v], (sub) => {
        hit ||= liveCyc.has(cong.find(cong.register(valToTerm(sub))));
      });
      return hit;
    },
  };
};

/** Asserts `lv = rv` in `cong` and closes under free-constructor injectivity (upward congruence is native via `ftApp`). */
export const assertEgdValEq = (
  cong: CongruenceEngine,
  egdVals: Val[],
  lv: Val,
  rv: Val,
  valToTerm: (x: Val) => FTerm,
  egdValKeys?: Set<string>
): "changed" | "unchanged" | "overflow" => {
  const seen = egdValKeys ?? new Set(egdVals.map(valKey));
  const linkPair = (a: Val, b: Val): boolean => {
    if (valEq(a, b)) {
      return false;
    }
    const at = valToTerm(a);
    const bt = valToTerm(b);
    let diff = false;
    if (!cong.areEqual(at, bt)) {
      cong.assertEq(at, bt);
      diff = true;
    }
    for (const [v, t] of [
      [a, at],
      [b, bt],
    ] as const) {
      const vk = valKey(v);
      if (!seen.has(vk)) {
        seen.add(vk);
        egdVals.push(v);
        cong.register(t);
        diff = true;
      }
    }
    return diff;
  };
  if (!linkPair(lv, rv)) {
    return "unchanged";
  }
  for (let round = 0; round < 512; round++) {
    let changed = false;
    for (const [, bucket] of createEgdClassIndex(
      cong,
      egdVals,
      valToTerm
    ).entries()) {
      if (bucket.size <= 1) {
        continue;
      }
      const repByHead = new Map<string, readonly Val[]>();
      for (const v of bucket.values()) {
        const ha = compoundHeadArgs(v);
        if (!ha) {
          continue;
        }
        const first = repByHead.get(ha[0]);
        if (first) {
          for (let i = 0; i < ha[1].length; i++) {
            changed = linkPair(first[i] as Val, ha[1][i] as Val) || changed;
          }
        } else {
          repByHead.set(ha[0], ha[1]);
        }
      }
    }
    if (!changed) {
      return "changed";
    }
  }
  return "overflow";
};

/** Appends a canonicalized symmetric pending EGD entry (`lv <= rv` by `valKey`). */
export const pushPendingEgd = (
  pending: PendingEgd[],
  lv: Val,
  rv: Val,
  posKeys: readonly string[],
  negKeys: readonly string[],
  tainted: boolean
): void => {
  const kl = valKey(lv);
  const kr = valKey(rv);
  const [a, b, key] =
    kl <= kr ? [lv, rv, `${kl}\0${kr}`] : [rv, lv, `${kr}\0${kl}`];
  pending.push({ key, lv: a, negKeys, posKeys, rv: b, tainted });
};

/** Checks whether `rel(...args)` is congruent under `cong` to any candidate atom. */
export const isCongruentToAtom = (
  rel: string,
  args: readonly Val[],
  candidates: readonly GroundAtom[],
  cong: CongruenceEngine,
  valToTerm: (x: Val) => FTerm
): boolean =>
  candidates.some(
    (a) =>
      a.rel === rel &&
      a.args.length === args.length &&
      args.every((v, i) => {
        const av = a.args[i] as Val;
        return valEq(v, av) || cong.areEqual(valToTerm(v), valToTerm(av));
      })
  );

/** Semantic mutual-entailment equality of two congruence engines (without mutating either). */
export const sameCong = (a: CongruenceEngine, b: CongruenceEngine): boolean => {
  if (a.eqs.length === 0 && b.eqs.length === 0) {
    return true;
  }
  const [ca, cb] = [a.clone(), b.clone()];
  return (
    a.eqs.every(([l, r]) => cb.areEqual(l, r)) &&
    b.eqs.every(([l, r]) => ca.areEqual(l, r))
  );
};

/** Groups blocked atoms by relation for congruence-aware negative-goal checks. */
export const buildNegOracle = (
  keys: ReadonlySet<string>,
  atomsByKey: ReadonlyMap<string, GroundAtom>,
  cong: CongruenceEngine,
  negAtoms?: Map<string, GroundAtom>
): NegOracle => {
  const atomsByRel = new Map<string, GroundAtom[]>();
  for (const k of cong.eqs.length > 0 ? keys : []) {
    const a = atomsByKey.get(k);
    if (a) {
      pushMap(atomsByRel, a.rel, a);
    }
  }
  return { atomsByRel, cong, ...(negAtoms ? { negAtoms } : {}) };
};

/** Finds an exact or EGD-congruent atom key in `keys` without mutating `cong`. */
export const findCongruentAtomKey = (
  rel: string,
  args: readonly Val[],
  keys: ReadonlySet<string>,
  atomsByKey: ReadonlyMap<string, GroundAtom>,
  cong: CongruenceEngine,
  valToTerm: (x: Val) => FTerm
): string | undefined => {
  const exact = atomKey(rel, args);
  if (keys.has(exact) || cong.eqs.length === 0) {
    return keys.has(exact) ? exact : undefined;
  }
  const c = cong.clone();
  return [...keys].find((ak) => {
    const a = atomsByKey.get(ak);
    return a !== undefined && isCongruentToAtom(rel, args, [a], c, valToTerm);
  });
};

/** Canonical order-invariant Skolem rule tag (pads `uid` so numeric order never flips across digit boundaries). */
export const skolemRuleKey = (
  ruleId: string,
  uid: number,
  ev: string
): string => JSON.stringify([ruleId, String(uid).padStart(12, "0"), ev]);

/** Instantiates existential head variables with congruence-aware Skolem reuse, returning `{ ok: false }` on depth overflow. */
export const instantiateExistsVars = (
  existsVars: readonly string[],
  env: Map<string, Val>,
  cong: CongruenceEngine,
  ruleId: string,
  uid: number,
  reuseCongruent: boolean | CongruenceEngine,
  valToTerm: (v: Val) => FTerm,
  internSkolem: (term: FTerm) => Val,
  deferRegister?: FTerm[]
): { readonly ok: boolean; readonly usedCong: boolean } => {
  const bodyTerms = [...env.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, v]) => valToTerm(v));
  let usedCong = false;
  for (const ev of existsVars) {
    const sk = cong.inventSkolem(
      skolemRuleKey(ruleId, uid, ev),
      bodyTerms,
      8,
      reuseCongruent,
      deferRegister
    );
    if (!sk) {
      return { ok: false, usedCong };
    }
    usedCong ||=
      sk.tag === "skolem" &&
      sk.args.some((sa, i) => ftermKey(sa) !== ftermKey(bodyTerms[i] as FTerm));
    env.set(ev, internSkolem(sk));
  }
  return { ok: true, usedCong };
};

/** Checks whether adding `(prevW -> nextW)` breaches `maxBaseFacts` and returns an error string if so. */
export const checkFactLimitError = (
  map: ReadonlyMap<string, bigint>,
  prevW: bigint,
  nextW: bigint,
  lim: number | undefined
): string | undefined => {
  if (lim === undefined) {
    return undefined;
  }
  const over =
    prevW === 0n && nextW !== 0n && map.size >= lim
      ? map.size
      : prevW < 0n && nextW > 0n && map.size > lim
        ? [...map.values()].filter((w) => w > 0n).length
        : -1;
  return over >= lim
    ? `Database fact count (${over + 1}) exceeds configured maxFacts limit (${lim}).`
    : undefined;
};

/** Collects missing class-level normal forms (or EGD-relevant fallback atom args) for `src \ dst`. */
export const collectMissingSeeds = (
  src: {
    readonly derived: ReadonlySet<string>;
    readonly normVals: readonly Val[];
  },
  dst: {
    readonly cong: CongruenceEngine;
    readonly derived: ReadonlySet<string>;
    readonly normVals: readonly Val[];
  },
  srcAtoms: ReadonlyMap<string, GroundAtom>,
  valToTerm: (v: Val) => FTerm,
  recordClass: (vk: string, v: Val) => boolean,
  recordVal: (vk: string, v: Val) => boolean
): "none" | "added" | "exhausted" => {
  if ([...src.derived].every((ak) => dst.derived.has(ak))) {
    return "none";
  }
  let added = false;
  const dstNormKeys = new Set(dst.normVals.map(valKey));
  for (const v of src.normVals) {
    const vk = valKey(v);
    added = (!dstNormKeys.has(vk) && recordClass(vk, v)) || added;
  }
  if (!added) {
    const c = dst.cong.eqs.length > 0 ? dst.cong.clone() : undefined;
    const eqReps = new Set(
      c?.eqs.flatMap(([l, r]) => [c.find(c.register(l)), c.find(c.register(r))])
    );
    for (const ak of src.derived) {
      for (const av of dst.derived.has(ak)
        ? []
        : (srcAtoms.get(ak)?.args ?? [])) {
        const rel =
          hasUnknownVal(av) ||
          (c !== undefined && eqReps.has(c.find(c.register(valToTerm(av)))));
        added = (rel && recordVal(valKey(av), av)) || added;
      }
    }
  }
  return added ? "added" : "exhausted";
};
