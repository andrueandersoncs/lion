/** Structural EGD closure, quotient-graph conflict detection, concrete peer synthesis, and congruence-aware atom matching. */
import type { DatalogRule } from "./datalog-ir.ts";
import {
  type CongruenceEngine,
  canonObjMap,
  type FTerm,
  ftermKey,
  isSkolemVal,
  valChildren,
} from "./euf-chase.ts";
import {
  containsHole,
  type Val,
  vAdt,
  vArr,
  valEq,
  valKey,
  vObj,
} from "./value.ts";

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
  readonly safePreNeg?: {
    readonly hiPre: ReadonlySet<string>;
    readonly preRels: ReadonlySet<string>;
  };
}
export interface CycleOracle {
  readonly hasCycles: boolean;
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
export const dedup = <T>(xs: Iterable<T>): T[] => [...new Set(xs)];
export const ruleGroundNegKeys = (r: DatalogRule): string[] =>
  r.body.flatMap((g) =>
    g.tag === "neg" && g.goal.args.every((a) => a.tag === "val")
      ? [
          atomKey(
            g.goal.rel,
            g.goal.args.map((a) => (a as { value: Val }).value)
          ),
        ]
      : []
  );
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
export const pushMap = <K, V>(m: Map<K, V[]>, k: K, v: V): void => {
  const list = m.get(k) ?? [];
  list.push(v);
  m.set(k, list);
};
export const addAtomToPosIndex = (idx: PosIndex, a: GroundAtom): void => {
  pushMap(idx.byRel, a.rel, a);
  for (const [i, v] of a.args.entries()) {
    pushMap(idx.byRelArg, `${a.rel}#${i}=${valKey(v)}`, a);
  }
};
export const buildPosIndex = (
  posAtoms: readonly GroundAtom[] = []
): PosIndex => {
  const idx: PosIndex = { byRel: new Map(), byRelArg: new Map() };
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
export const hasBadVal = (v: Val): boolean =>
  hasUnknownVal(v) || containsHole(v);

export const expandCompoundVal = (
  root: Val,
  combine: (
    cs: readonly Val[],
    build: (xs: readonly Val[]) => Val
  ) => readonly Val[] | undefined
): readonly Val[] | undefined => {
  if (root.tag === "arr" || root.tag === "adt") {
    return root.tag === "arr"
      ? combine(root.items, vArr)
      : combine(root.args, (xs) => vAdt(root.ctor, xs));
  }
  if (root.tag !== "obj") {
    return [root];
  }
  const es = [...canonObjMap(root.fields)];
  return combine(
    es.map(([, mv]) => mv),
    (xs) => vObj(es.map(([k], i) => [k, xs[i] as Val]))
  );
};

export const walkUniqueSubVals = (
  roots: readonly Val[],
  fn: (sub: Val, key: string) => void,
  seen = new Set<string>()
): void => {
  for (const v of roots) {
    const k = valKey(v);
    if (!seen.has(k)) {
      seen.add(k);
      fn(v, k);
      walkUniqueSubVals(valChildren(v), fn, seen);
    }
  }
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
    if (!regKeys) {
      regKeys = [];
      walkUniqueSubVals(egdVals, (sub) => {
        regKeys?.push([cong.register(valToTerm(sub), false), sub]);
      });
    }
    cong.flushCongruence();
    if (!classes || cachedVersion !== cong.mergeVersion) {
      for (const [, v] of regKeys) {
        cong.register(valToTerm(v), false);
      }
      cong.flushCongruence();
      classes = new Map();
      for (const [rk, v] of regKeys) {
        const r = cong.find(rk);
        const b = classes.get(r) ?? new Map<string, Val>();
        classes.set(r, b.set(valKey(v), v));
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

export const idxEntries = (
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm
) => createEgdClassIndex(cong, egdVals, valToTerm).entries();

/** Exact O(V+E) first-order EGD consistency check on the congruence quotient graph. */
export const checkEgdStructuralConflict = (
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm
): "ok" | "conflict" => {
  if (cong.findRigidConflict() !== undefined) {
    return "conflict";
  }
  if (cong.eqs.length === 0) {
    return "ok";
  }
  for (const [, bucket] of idxEntries(cong, egdVals, valToTerm)) {
    let head: string | undefined;
    for (const m of bucket.values()) {
      if (isSkolemVal(m, valToTerm) || isOpaqueLeaf(m, valToTerm)) {
        continue;
      }
      const hk = compoundHeadArgs(m)?.[0] ?? valKey(m);
      if (head !== undefined && head !== hk) {
        return "conflict";
      }
      head = hk;
    }
  }
  return buildCycleOracle(cong, egdVals, valToTerm).hasCycles
    ? "conflict"
    : "ok";
};

/** Checks in O(V+E) whether the congruence quotient graph contains any constructor cycle (Kahn's peeling). */
export const buildCycleOracle = (
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm
): CycleOracle => {
  if (cong.eqs.length === 0) {
    return { hasCycles: false };
  }
  const [adj, inDeg] = [new Map<string, string[]>(), new Map<string, number>()];
  for (const [r, bucket] of idxEntries(cong, egdVals, valToTerm)) {
    const edges = new Set<string>();
    for (const v of bucket.values()) {
      for (const arg of compoundHeadArgs(v)?.[1] ?? []) {
        const c = cong.find(cong.register(valToTerm(arg)));
        if (c === r) {
          return { hasCycles: true };
        }
        edges.add(c);
      }
    }
    adj.set(r, [...edges]);
    inDeg.set(r, inDeg.get(r) ?? 0);
    for (const c of edges) {
      inDeg.set(c, (inDeg.get(c) ?? 0) + 1);
    }
  }
  const queue = [...inDeg].filter(([, d]) => d === 0).map(([n]) => n);
  for (const u of queue) {
    for (const w of adj.get(u) ?? []) {
      const next = (inDeg.get(w) ?? 1) - 1;
      inDeg.set(w, next);
      if (next === 0) {
        queue.push(w);
      }
    }
  }
  return { hasCycles: queue.length < inDeg.size };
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
    const [at, bt] = [valToTerm(a), valToTerm(b)];
    let diff = !cong.areEqual(at, bt);
    if (diff) {
      cong.assertEq(at, bt);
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
    for (const [, bucket] of idxEntries(cong, egdVals, valToTerm)) {
      if (bucket.size <= 1) {
        continue;
      }
      const repByHead = new Map<string, readonly Val[]>();
      for (const v of bucket.values()) {
        const ha = compoundHeadArgs(v);
        const first = ha ? repByHead.get(ha[0]) : undefined;
        if (ha && first) {
          for (let i = 0; i < ha[1].length; i++) {
            changed = linkPair(first[i] as Val, ha[1][i] as Val) || changed;
          }
        } else if (ha) {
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

export const pushPendingEgd = (
  pending: PendingEgd[],
  lv: Val,
  rv: Val,
  posKeys: readonly string[],
  negKeys: readonly string[],
  tainted: boolean
): void => {
  const [kl, kr] = [valKey(lv), valKey(rv)];
  const [a, b, key] =
    kl <= kr ? [lv, rv, `${kl}\0${kr}`] : [rv, lv, `${kr}\0${kl}`];
  pending.push({ key, lv: a, negKeys, posKeys, rv: b, tainted });
};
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
export const sameCong = (a: CongruenceEngine, b: CongruenceEngine): boolean =>
  (a.eqs.length === 0 && b.eqs.length === 0) ||
  (() => {
    const [ca, cb] = [a.clone(), b.clone()];
    return (
      a.eqs.every(([l, r]) => cb.areEqual(l, r)) &&
      b.eqs.every(([l, r]) => ca.areEqual(l, r))
    );
  })();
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
    return a && isCongruentToAtom(rel, args, [a], c, valToTerm);
  });
};
export const skolemRuleKey = (ruleId: string, uid: number, ev: string) =>
  JSON.stringify([ruleId, String(uid).padStart(12, "0"), ev]);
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

/** Extracts fallback EGD values from `posAtoms` and `ftConst` leaves of `cong.eqs`. */
export const collectCongVals = (
  posAtoms: readonly GroundAtom[],
  cong: CongruenceEngine
): Val[] => {
  const walk = (t: FTerm): Val[] =>
    t.tag === "const" ? [t.value] : t.args.flatMap(walk);
  return [
    ...posAtoms.flatMap((a) => a.args),
    ...cong.eqs.flatMap((p) => p.flatMap(walk)),
  ];
};

/** Returns base-fact-free head relations whose every rule is blocked by a ground negation in `derived`. */
export const findDeadHeadRels = (
  rules: readonly DatalogRule[],
  baseKeys: ReadonlySet<string>,
  activeAtoms: ReadonlyMap<string, GroundAtom>,
  derived: ReadonlySet<string>,
  alreadyKnown: ReadonlySet<string>
): readonly string[] => {
  const skip = new Set([
    ...alreadyKnown,
    ...[...baseKeys].map((k) => activeAtoms.get(k)?.rel ?? ""),
  ]);
  const byHead = new Map<string, DatalogRule[]>();
  for (const r of rules) {
    if (r.head && !skip.has(r.head.rel)) {
      pushMap(byHead, r.head.rel, r);
    }
  }
  return [...byHead]
    .filter(([, rls]) =>
      rls.every((r) => ruleGroundNegKeys(r).some((k) => derived.has(k)))
    )
    .map(([rel]) => rel);
};
