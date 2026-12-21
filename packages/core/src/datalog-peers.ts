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
import type {
  DatalogRule,
  PositiveStepResult,
  WfsRoundSnapshot,
} from "./datalog-ir.ts";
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
  for (const a of baseAtoms.values()) {
    allRels.add(a.rel);
    if (a.args.some(hasBadVal)) {
      egdCoupled.add(a.rel);
    }
  }
  for (const [rel, cols] of schemas) {
    allRels.add(rel);
    if (cols.some(schemaHasUnknown)) {
      egdCoupled.add(rel);
    }
  }
  const argBad = (a: { readonly tag: string; readonly value?: Val }) =>
    a.tag === "val" && a.value !== undefined && hasBadVal(a.value);
  for (const r of rules) {
    const head = r.head;
    if (head) {
      allRels.add(head.rel);
      const coupled =
        r.egdEq !== undefined ||
        (r.existsVars?.length ?? 0) > 0 ||
        head.args.some(argBad) ||
        r.body.some(
          (g) =>
            g.tag === "compute" ||
            (g.tag === "filter" &&
              r.body.some((p) => p.tag === "pos" && p.goal.args.length > 0)) ||
            (g.tag === "neg" &&
              g.goal.args.some((a) => a.tag === "var" || argBad(a))) ||
            (g.tag === "pos" && g.goal.args.some(argBad)) ||
            (g.tag === "eq" && (argBad(g.left) || argBad(g.right)))
        );
      if (coupled) {
        egdCoupled.add(head.rel);
      }
    }
    for (const g of r.body) {
      if (g.tag === "pos" || g.tag === "neg") {
        allRels.add(g.goal.rel);
        if (head) {
          pushMap(revDeps, g.goal.rel, head.rel);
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
  const isVar = (v: Val) =>
    treatUnknownAsVar ? v.tag === "unknown" : isSkolemVal(v, valToTerm);
  const deref = (v: Val, lim: { n: number }): Val | undefined => {
    let cur = v;
    const trail: string[] = [];
    while (isVar(cur)) {
      const k = valKey(cur);
      const next = --lim.n <= 0 ? null : subst.get(k);
      if (next === null || next === undefined) {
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

const MAX_NORM_NODES = 4096;
const MAX_TOTAL_NORM_NODES = 65_536;
const MAX_CLASS_NORMS = 64;

const EMPTY_PEERS = {
  groundNormVals: [] as readonly Val[],
  groundPeers: [] as readonly Val[],
  hasCycle: false,
  intNormVals: [] as readonly Val[],
  intPeers: [] as readonly Val[],
  overflow: false,
  peersBySrc: new Map<string, ReadonlySet<string>>(),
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
  const rawByRep = new Map<string, Val[]>();
  for (const [rep, b] of createEgdClassIndex(
    cong,
    egdVals,
    valToTerm
  ).entries()) {
    const list = [...b]
      .filter(([, v]) => !containsHole(v) && v.tag !== "unknown")
      .sort(
        ([a, va], [b2, vb]) =>
          (hasUnknownVal(va) ? 1 : 0) - (hasUnknownVal(vb) ? 1 : 0) ||
          (a < b2 ? -1 : a > b2 ? 1 : 0)
      )
      .map(([, v]) => v);
    if (list.length > 0) {
      rawByRep.set(rep, list);
    }
  }
  if (rawByRep.size === 0) {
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
  const peersBySrc = new Map<string, Set<string>>();
  const runMode = (
    keepSelf: boolean,
    srcVals: readonly Val[],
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
      allowRep: boolean
    ): readonly Val[] | undefined => {
      if (root.tag === "unknown") {
        const norms = byRep.get(repOf(root)) ?? [];
        return keepSelf ? dedupVals([[root], norms]) : norms;
      }
      const rk = allowRep ? valKey(root) : undefined;
      if (rk !== undefined && memo.has(rk)) {
        return memo.get(rk);
      }
      const res =
        keepSelf || hasUnknownVal(root)
          ? expandCompoundVal(root, combineKids)
          : [root];
      if (!(res && allowRep)) {
        return res;
      }
      const cn = byRep.get(repOf(root));
      const out = cn?.length ? dedupVals([res, cn]) : res;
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
    const normVals = [
      ...new Map(
        [...byRep.values()].flat().map((v) => [valKey(v), v] as const)
      ).values(),
    ];
    const peers: Val[] = [];
    for (const v of srcVals) {
      if (containsHole(v) || !compoundHeadArgs(v) || !hasUnknownVal(v)) {
        continue;
      }
      const expanded = expand(v, true);
      if (!expanded) {
        return undefined;
      }
      const vk = valKey(v);
      for (const b of expanded) {
        if (!valEq(b, v)) {
          peers.push(b);
          peersBySrc.set(
            vk,
            (peersBySrc.get(vk) ?? new Set<string>()).add(valKey(b))
          );
        }
      }
    }
    return { normVals, peers };
  };

  const ground = runMode(false, valList);
  if (!ground) {
    return { ...EMPTY_PEERS, overflow: true };
  }
  const intMode = (() => {
    if (intList.length === 0) {
      return { normVals: [] as Val[], peers: [] as Val[] };
    }
    const reachReps = new Set<string>();
    const addReach = (v: Val) => {
      if (!containsHole(v)) {
        reachReps.add(repOf(v));
      }
    };
    walkUniqueSubVals(intList, addReach);
    for (const r of reachReps) {
      walkUniqueSubVals(rawByRep.get(r) ?? [], addReach);
    }
    return runMode(true, intList, reachReps);
  })();
  return intMode
    ? {
        ...EMPTY_PEERS,
        groundNormVals: ground.normVals,
        groundPeers: ground.peers,
        intNormVals: intMode.normVals,
        intPeers: intMode.peers,
        peersBySrc,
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
  const baseRels = new Set(
    [...baseKeys].map((k) => activeAtoms.get(k)?.rel).filter(Boolean)
  );
  const byHead = new Map<string, DatalogRule[]>();
  for (const r of rules) {
    if (r.head) {
      pushMap(byHead, r.head.rel, r);
    }
  }
  const blocked = (r: DatalogRule) =>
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
    );
  return [...byHead]
    .filter(
      ([rel, rls]) =>
        !(alreadyKnown.has(rel) || baseRels.has(rel)) && rls.every(blocked)
    )
    .map(([rel]) => rel);
};

/** Constructs a WFS round snapshot record. */
export const mkWfsRound = (
  hi: ReadonlySet<string>,
  lo: ReadonlySet<string>,
  loStep: PositiveStepResult,
  hiStep: PositiveStepResult | undefined,
  emptyCong: CongruenceEngine
): WfsRoundSnapshot => ({
  egdNeg: loStep.egdNeg,
  egdPos: loStep.egdPos,
  hi,
  hiCong: hiStep?.cong ?? emptyCong,
  hiEgdNeg: hiStep?.egdNeg ?? [],
  hiEgdPos: hiStep?.egdPos ?? [],
  lo,
  loCong: loStep.cong,
  proofs: loStep.proofs,
});

/** Sound dead-relation UNSAT closure probe (`StratifiedEgdWfs.dead_rel_empty_in_models`). */
export const probeDeadRelConflict = (
  rules: readonly DatalogRule[],
  baseKeys: ReadonlySet<string>,
  activeAtoms: ReadonlyMap<string, GroundAtom>,
  seedStep: PositiveStepResult,
  preHi: ReadonlySet<string>,
  preRels: ReadonlySet<string>,
  emptyCong: CongruenceEngine,
  runStep: (
    neg: ReadonlySet<string>,
    atoms: Map<string, GroundAtom>,
    grounded: Map<string, GroundRuleInstance>,
    oracle: NegOracle
  ) => PositiveStepResult
): readonly [PositiveStepResult, Map<string, GroundAtom>] | undefined => {
  const probeRels = new Set(preRels);
  for (let cur = seedStep; ; ) {
    const dead = findDeadHeadRels(
      rules,
      baseKeys,
      activeAtoms,
      cur.derived,
      probeRels
    );
    if (dead.length === 0) {
      return undefined;
    }
    for (const rel of dead) {
      probeRels.add(rel);
    }
    const pAtoms = new Map(activeAtoms);
    const pStep = runStep(new Set(), pAtoms, new Map(), {
      ...buildNegOracle(new Set(), pAtoms, emptyCong),
      safePreNeg: { hiPre: preHi, preRels: probeRels },
    });
    if (pStep.hasCycle || pStep.egdConflict === "conflict") {
      return [pStep, pAtoms];
    }
    if (pStep.steering !== undefined || !pStep.converged) {
      return undefined;
    }
    cur = pStep;
  }
};
