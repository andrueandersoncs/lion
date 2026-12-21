/**
 * Acyclic EGD compound-peer expansion (`PartialExpand` — proved monotone in
 * `StratifiedEgdWfs.partialExpand_monotone`) and Robinson first-order unifier (`createValUnifier`).
 */
import {
  atomKey,
  buildCycleOracle,
  buildNegOracle,
  compoundHeadArgs,
  createEgdClassIndex,
  expandCompoundVal,
  type GroundAtom,
  type GroundRuleInstance,
  hasBadVal,
  hasUnknownVal,
  mapValChildren,
  type NegOracle,
  pushMap,
  walkUniqueSubVals,
} from "./datalog-egd.ts";
import type { DatalogRule, PositiveStepResult } from "./datalog-ir.ts";
import {
  type CongruenceEngine,
  type FTerm,
  isSkolemVal,
  valChildren,
} from "./euf-chase.ts";
import { containsHole, type Schema, type Val, valEq, valKey } from "./value.ts";

const schemaHasUnknown = (s: Schema): boolean =>
  s.tag === "lit"
    ? hasBadVal(s.value)
    : s.tag === "enum"
      ? s.values.some(hasBadVal)
      : s.tag === "arr" || s.tag === "not"
        ? schemaHasUnknown(s.tag === "arr" ? s.elem : s.inner)
        : s.tag === "and" || s.tag === "or"
          ? schemaHasUnknown(s.left) || schemaHasUnknown(s.right)
          : s.tag === "adt"
            ? s.args.some(schemaHasUnknown)
            : s.tag === "obj" &&
              [...s.fields, ...(s.optionalFields ?? [])].some(([, f]) =>
                schemaHasUnknown(f)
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
      ([rel, cols]) => [rel, cols.some(schemaHasUnknown)] as const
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
      const hasPosArg = r.body.some(
        (p) => p.tag === "pos" && p.goal.args.length > 0
      );
      if (
        r.egdEq !== undefined ||
        r.existsVars?.length ||
        h.args.some(bad) ||
        r.body.some(
          (g) =>
            g.tag === "compute" ||
            (g.tag === "filter" && hasPosArg) ||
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
    for (const parent of revDeps.get(rel) ?? []) {
      egdCoupled.add(parent);
    }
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
      if (!next) {
        if (next === null) {
          return undefined;
        }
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
  intPeers: [] as readonly Val[],
  intPeersByVal: new Map<string, readonly Val[]>(),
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
const dedupVals = (
  lists: readonly (readonly Val[])[]
): readonly Val[] | undefined => {
  const uniq = new Map<string, Val>();
  for (const v of lists.flat()) {
    uniq.set(valKey(v), v);
    if (uniq.size > MAX_CLASS_NORMS) {
      return undefined;
    }
  }
  return [...uniq.values()];
};

/**
 * Two-mode acyclic EGD compound-peer expansion (proved in `StratifiedEgdWfs.lean` Section 7):
 * Mode 1 (`groundExpand`) computes ground-only forms (`<= 1` per class on consistent EGDs);
 * Mode 2 (`partialExpand`, `keepSelf = true`) expands classes reachable from `intensionalVals`.
 */
export const concreteCompoundPeers = (
  vals: Iterable<Val>,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm,
  intensionalVals?: Iterable<Val>
) => {
  if (cong.eqs.length === 0) {
    return EMPTY_PEERS;
  }
  const valList = [...vals];
  const intList = intensionalVals ? [...intensionalVals] : valList;
  for (const v of [...valList, ...egdVals, ...intList]) {
    if (!containsHole(v)) {
      cong.register(valToTerm(v), false);
    }
  }
  cong.flushCongruence();
  if (buildCycleOracle(cong, egdVals, valToTerm).hasCycles) {
    return { ...EMPTY_PEERS, hasCycle: true };
  }
  const [rawByRep, unkByRep] = [
    new Map<string, Val[]>(),
    new Map<string, Val[]>(),
  ];
  const cmpKey = ([a]: readonly [string, Val], [b]: readonly [string, Val]) =>
    a < b ? -1 : a > b ? 1 : 0;
  for (const [rep, b] of createEgdClassIndex(
    cong,
    egdVals,
    valToTerm
  ).entries()) {
    const entries = [...b].filter(([, v]) => !containsHole(v));
    const nonUnk = entries
      .filter(([, v]) => v.tag !== "unknown")
      .sort(
        (x, y) =>
          (hasUnknownVal(x[1]) ? 1 : 0) - (hasUnknownVal(y[1]) ? 1 : 0) ||
          cmpKey(x, y)
      )
      .map(([, v]) => v);
    if (nonUnk.length > 0) {
      rawByRep.set(rep, nonUnk);
    }
    const unks =
      entries.length > 1
        ? entries
            .filter(([, v]) => v.tag === "unknown")
            .sort(cmpKey)
            .map(([, v]) => v)
        : [];
    if (unks.length > 0) {
      unkByRep.set(rep, unks);
    }
  }
  if (rawByRep.size === 0 && unkByRep.size === 0) {
    return EMPTY_PEERS;
  }
  const repOf = (v: Val) => cong.find(cong.register(valToTerm(v)));
  const [dagOut, dagRev, topoOrder] = [
    new Map<string, number>(),
    new Map<string, string[]>(),
    [] as string[],
  ];
  for (const [rep, list] of rawByRep) {
    const deps = new Set<string>();
    walkUniqueSubVals(list.flatMap(valChildren), (sub) => {
      const d = repOf(sub);
      if (d !== rep && rawByRep.has(d)) {
        deps.add(d);
      }
    });
    dagOut.set(rep, deps.size);
    if (deps.size === 0) {
      topoOrder.push(rep);
    }
    for (const d of deps) {
      pushMap(dagRev, d, rep);
    }
  }
  for (const rep of topoOrder) {
    for (const parent of dagRev.get(rep) ?? []) {
      const rem = (dagOut.get(parent) ?? 0) - 1;
      dagOut.set(parent, rem);
      if (rem === 0) {
        topoOrder.push(parent);
      }
    }
  }
  if (topoOrder.length < rawByRep.size) {
    return { ...EMPTY_PEERS, hasCycle: true };
  }
  let totalNodes = 0;
  const seenBuilt = new Set<string>();
  const recordBuilt = (v: Val, uniq: Map<string, Val>): boolean => {
    const vk = valKey(v);
    if (!seenBuilt.has(vk)) {
      const sz = countValNodes(v, { n: MAX_NORM_NODES + 1 });
      if (sz > MAX_NORM_NODES || totalNodes + sz > MAX_TOTAL_NORM_NODES) {
        return false;
      }
      totalNodes += sz;
      seenBuilt.add(vk);
    }
    uniq.set(vk, v);
    return uniq.size <= MAX_CLASS_NORMS;
  };
  const runMode = (
    keepSelf: boolean,
    srcVals: readonly Val[],
    groundByRep?: ReadonlyMap<string, readonly Val[]>,
    filter?: ReadonlySet<string>
  ) => {
    const [byRep, memo] = [
      new Map<string, readonly Val[]>(),
      new Map<string, readonly Val[]>(),
    ];
    const combineKids = (
      children: readonly Val[],
      build: (xs: readonly Val[]) => Val
    ): readonly Val[] | undefined => {
      let tuples: Val[][] = [[]];
      for (const ch of children) {
        const opts = expand(ch, true);
        if (!opts || tuples.length * opts.length > MAX_CLASS_NORMS) {
          return undefined;
        }
        if (opts.length === 0) {
          return [];
        }
        tuples = tuples.flatMap((t) => opts.map((o) => [...t, o]));
      }
      const uniq = new Map<string, Val>();
      return tuples.every((t) => recordBuilt(build(t), uniq))
        ? [...uniq.values()]
        : undefined;
    };
    const expand = (
      root: Val,
      allowGroundConflict: boolean
    ): readonly Val[] | undefined => {
      if (root.tag === "unknown") {
        const rep = repOf(root);
        const norms = byRep.get(rep) ?? [];
        return keepSelf
          ? dedupVals([
              [root],
              norms,
              groundByRep?.get(rep) ?? [],
              unkByRep.get(rep) ?? [],
            ])
          : norms;
      }
      const rk = allowGroundConflict ? valKey(root) : undefined;
      if (rk !== undefined && memo.has(rk)) {
        return memo.get(rk);
      }
      const res = hasUnknownVal(root)
        ? expandCompoundVal(root, combineKids)
        : [root];
      if (!(res && allowGroundConflict)) {
        return res;
      }
      const gc = (groundByRep ?? byRep).get(repOf(root));
      const out = gc?.length ? dedupVals([res, gc]) : res;
      if (out) {
        memo.set(rk as string, out);
      }
      return out;
    };
    for (const rep of filter
      ? topoOrder.filter((r) => filter.has(r))
      : topoOrder) {
      const parts = (rawByRep.get(rep) ?? []).map((mv) => expand(mv, false));
      const merged = parts.every((e): e is readonly Val[] => e !== undefined)
        ? dedupVals(parts)
        : undefined;
      if (!merged) {
        return undefined;
      }
      if (merged.length > 0) {
        byRep.set(rep, merged);
      }
    }
    const [peersByVal, seenSrc, peers] = [
      new Map<string, readonly Val[]>(),
      new Set<string>(),
      [] as Val[],
    ];
    for (const v of srcVals) {
      if (containsHole(v)) {
        continue;
      }
      const vk = valKey(v);
      if (seenSrc.has(vk)) {
        continue;
      }
      seenSrc.add(vk);
      const expanded = expand(v, true);
      if (!expanded) {
        return undefined;
      }
      const list = expanded.filter((b) => !valEq(b, v));
      if (list.length > 0) {
        peersByVal.set(vk, list);
        peers.push(...list);
      }
    }
    return { byRep, peers, peersByVal };
  };
  const ground = runMode(false, valList);
  if (!ground) {
    return { ...EMPTY_PEERS, overflow: true };
  }
  let intMode:
    | {
        byRep: Map<string, readonly Val[]>;
        peers: Val[];
        peersByVal: Map<string, readonly Val[]>;
      }
    | undefined = {
    byRep: new Map(),
    peers: [],
    peersByVal: new Map(),
  };
  if (intList.length > 0) {
    const reachReps = new Set<string>();
    const addReach = (v: Val) =>
      !containsHole(v) && hasUnknownVal(v) && reachReps.add(repOf(v));
    walkUniqueSubVals(intList, addReach);
    for (const r of reachReps) {
      walkUniqueSubVals(rawByRep.get(r) ?? [], addReach);
    }
    intMode = runMode(true, intList, ground.byRep, reachReps);
  }
  return intMode
    ? {
        ...EMPTY_PEERS,
        groundPeers: ground.peers,
        groundPeersByVal: ground.peersByVal,
        intPeers: intMode.peers,
        intPeersByVal: intMode.peersByVal,
      }
    : { ...EMPTY_PEERS, overflow: true };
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
      rls.every((r) =>
        r.body.some(
          (g) =>
            g.tag === "neg" &&
            g.goal.args.every((a) => a.tag === "val") &&
            derived.has(
              atomKey(
                g.goal.rel,
                g.goal.args.map((a) => (a as { value: Val }).value)
              )
            )
        )
      )
    )
    .map(([rel]) => rel);
};

/** Sound dead-relation UNSAT closure probe (`StratifiedEgdWfs.dead_rel_empty_in_models`). */
export const probeDeadRelConflict = (
  p: {
    readonly activeAtoms: ReadonlyMap<string, GroundAtom>;
    readonly baseKeys: ReadonlySet<string>;
    readonly emptyCong: CongruenceEngine;
    readonly preHi: ReadonlySet<string>;
    readonly preRels: ReadonlySet<string>;
    readonly rules: readonly DatalogRule[];
    readonly seedStep: PositiveStepResult;
  },
  runStep: (
    neg: ReadonlySet<string>,
    atoms: Map<string, GroundAtom>,
    grounded: Map<string, GroundRuleInstance>,
    oracle: NegOracle
  ) => PositiveStepResult
): readonly [PositiveStepResult, Map<string, GroundAtom>] | undefined => {
  const probeRels = new Set(p.preRels);
  for (let cur = p.seedStep; ; ) {
    const dead = findDeadHeadRels(
      p.rules,
      p.baseKeys,
      p.activeAtoms,
      cur.derived,
      probeRels
    );
    if (dead.length === 0) {
      return undefined;
    }
    for (const rel of dead) {
      probeRels.add(rel);
    }
    const pAtoms = new Map(p.activeAtoms);
    const pStep = runStep(new Set(), pAtoms, new Map(), {
      ...buildNegOracle(new Set(), pAtoms, p.emptyCong),
      safePreNeg: { hiPre: p.preHi, preRels: probeRels },
    });
    if (pStep.hasCycle || pStep.egdConflict === "conflict") {
      return [pStep, pAtoms];
    }
    if (pStep.steering || !pStep.converged) {
      return undefined;
    }
    cur = pStep;
  }
};
