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
  type GroundAtom,
  type GroundRuleInstance,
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
  canonObjMap,
  type FTerm,
  isSkolemVal,
  valChildren,
} from "./euf-chase.ts";
import {
  containsHole,
  type Schema,
  type Val,
  vAdt,
  vArr,
  valEq,
  valKey,
  vObj,
} from "./value.ts";

export const hasBadVal = (v: Val): boolean =>
  hasUnknownVal(v) || containsHole(v);

const schemaHasUnknown = (s: Schema): boolean =>
  s.tag === "lit"
    ? hasBadVal(s.value)
    : s.tag === "enum"
      ? s.values.some(hasBadVal)
      : s.tag === "arr"
        ? schemaHasUnknown(s.elem)
        : s.tag === "not"
          ? schemaHasUnknown(s.inner)
          : s.tag === "and" || s.tag === "or"
            ? schemaHasUnknown(s.left) || schemaHasUnknown(s.right)
            : s.tag === "adt"
              ? s.args.some(schemaHasUnknown)
              : s.tag === "obj"
                ? [...s.fields, ...(s.optionalFields ?? [])].some(([, f]) =>
                    schemaHasUnknown(f)
                  )
                : false;

/** Computes ground, EGD-independent lower-stratum relations (`preRels`, `< egdStratum`). */
export const computeEgdStratification = (
  rules: readonly DatalogRule[],
  baseAtoms: ReadonlyMap<string, GroundAtom>,
  schemas: ReadonlyMap<string, readonly Schema[]>
): { readonly hasEgds: boolean; readonly preRels: ReadonlySet<string> } => {
  if (!rules.some((r) => r.egdEq !== undefined)) {
    return { hasEgds: false, preRels: new Set() };
  }
  const allRels = new Set<string>();
  const revDeps = new Map<string, string[]>();
  const egdCoupled = new Set<string>();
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
  const argHasBad = (a: { readonly tag: string; readonly value?: Val }) =>
    a.tag === "val" && a.value !== undefined && hasBadVal(a.value);
  for (const r of rules) {
    const head = r.head;
    if (head !== undefined) {
      allRels.add(head.rel);
      const hasOpaqueComputeOrFilter =
        r.body.some((g) => g.tag === "compute") ||
        (r.body.some((g) => g.tag === "filter") &&
          r.body.some((g) => g.tag === "pos" && g.goal.args.length > 0));
      const hasUnknownLit =
        head.args.some(argHasBad) ||
        r.body.some(
          (g) =>
            ((g.tag === "pos" || g.tag === "neg") &&
              g.goal.args.some(argHasBad)) ||
            (g.tag === "eq" && (argHasBad(g.left) || argHasBad(g.right)))
        );
      if (
        r.egdEq !== undefined ||
        (r.existsVars?.length ?? 0) > 0 ||
        hasOpaqueComputeOrFilter ||
        hasUnknownLit
      ) {
        egdCoupled.add(head.rel);
      }
    }
    for (const g of r.body) {
      if (g.tag === "pos" || g.tag === "neg") {
        allRels.add(g.goal.rel);
        if (head !== undefined) {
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

const MAX_NORM_NODES = 4096;
const MAX_TOTAL_NORM_NODES = 65_536;
const MAX_CLASS_NORMS = 64;

const EMPTY_PEERS = {
  hasCycle: false,
  normVals: [] as readonly Val[],
  overflow: false,
  peers: [] as readonly Val[],
  peersBySrc: new Map<string, ReadonlySet<string>>(),
};

const countValNodes = (v: Val, lim: { n: number }): number => {
  if (--lim.n <= 0) {
    return MAX_NORM_NODES + 1;
  }
  const ha = compoundHeadArgs(v);
  if (!ha) {
    return 1;
  }
  let sum = 1;
  for (const c of ha[1]) {
    sum += countValNodes(c, lim);
    if (sum > MAX_NORM_NODES) {
      return sum;
    }
  }
  return sum;
};

/**
 * Monotone partial compound-peer expansion over an acyclic EGD congruence DAG (`PartialExpand`).
 * Fails closed (`hasCycle: true`) immediately if `cong` contains any constructor cycle.
 */
export const concreteCompoundPeers = (
  vals: Iterable<Val>,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm,
  keepSelfUnknown?: (u: Val) => boolean
) => {
  if (cong.eqs.length === 0) {
    return EMPTY_PEERS;
  }
  const valList = [...vals];
  for (const src of [valList, egdVals]) {
    for (const v of src) {
      if (!containsHole(v)) {
        cong.register(valToTerm(v), false);
      }
    }
  }
  cong.flushCongruence();
  if (buildCycleOracle(cong, egdVals, valToTerm).hasCycles) {
    return { ...EMPTY_PEERS, hasCycle: true };
  }
  const idx = createEgdClassIndex(cong, egdVals, valToTerm);
  const rawByRep = new Map<string, [string, Val][]>();
  for (const [rep, bucket] of idx.entries()) {
    const list = [...bucket].filter(
      ([, mv]) => !containsHole(mv) && mv.tag !== "unknown"
    );
    if (list.length > 0) {
      list.sort(([a, va], [b, vb]) => {
        const d = (hasUnknownVal(va) ? 1 : 0) - (hasUnknownVal(vb) ? 1 : 0);
        return d === 0 ? (a < b ? -1 : a > b ? 1 : 0) : d;
      });
      rawByRep.set(rep, list);
    }
  }
  if (rawByRep.size === 0) {
    return EMPTY_PEERS;
  }
  const dagOut = new Map<string, number>();
  const dagRev = new Map<string, string[]>();
  const queue: string[] = [];
  for (const [rep, list] of rawByRep) {
    const deps = new Set<string>();
    for (const [, peer] of list) {
      walkUniqueSubVals([peer], (sub) => {
        if (sub.tag === "unknown") {
          const d = cong.find(cong.register(valToTerm(sub)));
          if (rawByRep.has(d)) {
            deps.add(d);
          }
        }
      });
    }
    dagOut.set(rep, deps.size);
    if (deps.size === 0) {
      queue.push(rep);
    }
    for (const d of deps) {
      pushMap(dagRev, d, rep);
    }
  }
  let totalNodes = 0;
  const normByRep = new Map<string, readonly Val[]>();
  const partialExpand = (root: Val): readonly Val[] | undefined => {
    const combineKids = (
      children: readonly Val[],
      build: (xs: readonly Val[]) => Val
    ): readonly Val[] | undefined => {
      let tuples: Val[][] = [[]];
      for (const ch of children) {
        const opts = partialExpand(ch);
        if (!opts || tuples.length * opts.length > MAX_CLASS_NORMS) {
          return undefined;
        }
        tuples = tuples.flatMap((t) => opts.map((o) => [...t, o]));
      }
      const uniq = new Map<string, Val>();
      for (const t of tuples) {
        const built = build(t);
        const sz = countValNodes(built, { n: MAX_NORM_NODES + 1 });
        if (sz > MAX_NORM_NODES || totalNodes + sz > MAX_TOTAL_NORM_NODES) {
          return undefined;
        }
        totalNodes += sz;
        uniq.set(valKey(built), built);
        if (uniq.size > MAX_CLASS_NORMS) {
          return undefined;
        }
      }
      return [...uniq.values()];
    };
    if (root.tag === "unknown") {
      const r = cong.find(cong.register(valToTerm(root)));
      const norms = normByRep.get(r);
      if (!norms || norms.length === 0) {
        return [root];
      }
      if (!keepSelfUnknown?.(root)) {
        return norms;
      }
      const uniq = new Map<string, Val>([[valKey(root), root]]);
      for (const n of norms) {
        uniq.set(valKey(n), n);
        if (uniq.size > MAX_CLASS_NORMS) {
          return undefined;
        }
      }
      return [...uniq.values()];
    }
    if (root.tag === "arr") {
      return combineKids(root.items, vArr);
    }
    if (root.tag === "adt") {
      return combineKids(root.args, (xs) => vAdt(root.ctor, xs));
    }
    if (root.tag === "obj") {
      const es = [...canonObjMap(root.fields)];
      return combineKids(
        es.map(([, mv]) => mv),
        (xs) => vObj(es.map(([k], i) => [k, xs[i] as Val]))
      );
    }
    return [root];
  };
  for (const rep of queue) {
    const uniq = new Map<string, Val>();
    for (const [, mv] of rawByRep.get(rep) ?? []) {
      const expanded = partialExpand(mv);
      if (!expanded) {
        return { ...EMPTY_PEERS, overflow: true };
      }
      for (const b of expanded) {
        uniq.set(valKey(b), b);
        if (uniq.size > MAX_CLASS_NORMS) {
          return { ...EMPTY_PEERS, overflow: true };
        }
      }
    }
    if (uniq.size > 0) {
      normByRep.set(rep, [...uniq.values()]);
    }
    for (const parent of dagRev.get(rep) ?? []) {
      const rem = (dagOut.get(parent) ?? 0) - 1;
      dagOut.set(parent, rem);
      if (rem === 0) {
        queue.push(parent);
      }
    }
  }
  if (normByRep.size === 0) {
    return EMPTY_PEERS;
  }
  const normMap = new Map<string, Val>();
  for (const list of normByRep.values()) {
    for (const v of list) {
      const vk = valKey(v);
      normMap.set(vk, normMap.get(vk) ?? v);
    }
  }
  const peers: Val[] = [];
  const peersBySrc = new Map<string, Set<string>>();
  for (const v of valList) {
    if (!(!containsHole(v) && compoundHeadArgs(v) && hasUnknownVal(v))) {
      continue;
    }
    const expanded = partialExpand(v);
    if (!expanded) {
      return { ...EMPTY_PEERS, overflow: true };
    }
    const vk = valKey(v);
    for (const b of expanded) {
      if (!valEq(b, v)) {
        const bk = valKey(b);
        peers.push(b);
        const s = peersBySrc.get(vk) ?? new Set<string>();
        s.add(bk);
        peersBySrc.set(vk, s);
      }
    }
  }
  return {
    hasCycle: false,
    normVals: [...normMap.values()],
    overflow: false,
    peers,
    peersBySrc,
  };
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
    [...baseKeys]
      .map((k) => activeAtoms.get(k)?.rel)
      .filter((r): r is string => r !== undefined)
  );
  const byHead = new Map<string, DatalogRule[]>();
  for (const r of rules) {
    if (r.head !== undefined) {
      pushMap(byHead, r.head.rel, r);
    }
  }
  const dead: string[] = [];
  for (const [rel, rls] of byHead) {
    if (alreadyKnown.has(rel) || baseRels.has(rel)) {
      continue;
    }
    if (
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
    ) {
      dead.push(rel);
    }
  }
  return dead;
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
    negBlocked: ReadonlySet<string>,
    atomsByKey: Map<string, GroundAtom>,
    groundedByKey: Map<string, GroundRuleInstance>,
    negOracle: NegOracle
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

/** Checks whether `grounded` holds a stale `hi_0` `$egd_cong` rule violating `checkHiClosed(lo, hi)`. */
export const hasStaleHiCongRule = (
  grounded: ReadonlyMap<string, GroundRuleInstance>,
  lo: ReadonlySet<string>,
  hi: ReadonlySet<string>
): boolean =>
  [...grounded.values()].some(
    (gr) =>
      gr.ruleId === "$egd_cong" &&
      !hi.has(gr.head) &&
      gr.posBody.every((pk) => hi.has(pk)) &&
      gr.negBody.every((nk) => !lo.has(nk))
  );
