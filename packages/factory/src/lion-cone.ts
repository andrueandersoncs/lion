/**
 * Tarjan SCC stratification and cone-of-influence evaluation over `@lionlang/core`'s
 * `DatalogEngine`, shared by `FactoryDatabase`.
 */

import {
  atomKey,
  DatalogEngine,
  type Env,
  type GroundAtom,
  type JsonExpr,
  KernelState,
  keyCmp,
  type Outcome,
  runEval,
  type Schema,
  type Val,
  valKey,
  valToJson,
  type WfsSnapshot,
} from "@lionlang/core";
import {
  buildSnapIndex,
  type DeriveSpec,
  evalDeriveSpec,
  matchGoalsIndexed,
  type PosIndex,
} from "./lion-derive.ts";
import { evalPureExpr } from "./lion-hof.ts";

/** O(1) fact assertion delegating directly to `@lionlang/core`'s O(1) `DatalogEngine.assertFact`. */
export const fastAssertAtom = (
  engine: DatalogEngine,
  rel: string,
  args: readonly Val[],
  _precomputedKey?: string
): Outcome<true, string> => engine.assertFact(rel, args);

/** O(1) fact retraction delegating directly to `@lionlang/core`'s O(1) `DatalogEngine.retractFact`. */
export const fastRetractAtom = (
  engine: DatalogEngine,
  rel: string,
  args: readonly Val[],
  _precomputedKey?: string
): void => {
  engine.retractFact(rel, args);
};

const collectGoalDeps = (
  goals: readonly JsonExpr[] | undefined,
  deps: Set<string>
): void => {
  if (!goals) {
    return;
  }
  for (const g of goals) {
    if (!Array.isArray(g) || typeof g[0] !== "string") {
      continue;
    }
    if (g[0] === "not" && Array.isArray(g[1]) && typeof g[1][0] === "string") {
      deps.add(g[1][0]);
    } else if (g[0] !== "=" && g[0] !== "when" && g[0] !== "bind") {
      deps.add(g[0]);
    }
  }
};

/** Returns head relation and body dependency relations of a canonical rule. */
export const ruleExprDeps = (
  expr: JsonExpr
):
  | { readonly bodyRels: ReadonlySet<string>; readonly headRel: string }
  | undefined => {
  if (!Array.isArray(expr) || expr[0] !== "rule" || expr.length < 3) {
    return undefined;
  }
  const head = expr[2];
  let headRel: string | undefined;
  if (Array.isArray(head) && typeof head[0] === "string") {
    if (
      head[0] === "exists" &&
      Array.isArray(head[2]) &&
      typeof head[2][0] === "string"
    ) {
      headRel = head[2][0];
    } else if (head[0] !== "=") {
      headRel = head[0];
    }
  }
  if (headRel === undefined) {
    return undefined;
  }
  const bodyRels = new Set<string>();
  collectGoalDeps(expr.slice(3) as readonly JsonExpr[], bodyRels);
  return { headRel, bodyRels };
};

export const deriveSpecDeps = (spec: DeriveSpec): ReadonlySet<string> => {
  const deps = new Set<string>();
  if (spec.kind === "unnest") {
    collectGoalDeps(spec.body, deps);
    collectGoalDeps(spec.postBody, deps);
  } else {
    collectGoalDeps(spec.baseBody, deps);
    collectGoalDeps(spec.body, deps);
    for (const a of spec.aggs) {
      collectGoalDeps(a.body, deps);
    }
  }
  return deps;
};

/** Parses a `Val` object from a `$derive` base fact into a typed `DeriveSpec`. */
export const parseDeriveSpecVal = (v: Val): DeriveSpec | undefined => {
  const raw = valToJson(v);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  if (
    obj.kind === "unnest" &&
    Array.isArray(obj.head) &&
    Array.isArray(obj.body)
  ) {
    return raw as DeriveSpec;
  }
  if (
    obj.kind === "aggregate" &&
    Array.isArray(obj.head) &&
    Array.isArray(obj.aggs)
  ) {
    return raw as DeriveSpec;
  }
  return undefined;
};

/** Computes topologically ordered SCC strata over `coneRels` for fast stratified evaluation. */
export const stratifyCone = (
  coneRels: ReadonlySet<string>,
  depsByRel: ReadonlyMap<string, ReadonlySet<string>>
): readonly (readonly string[])[] => {
  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];
  let nextIdx = 0;

  const visit = (v: string): void => {
    index.set(v, nextIdx);
    lowlink.set(v, nextIdx);
    nextIdx += 1;
    stack.push(v);
    onStack.add(v);
    for (const dep of depsByRel.get(v) ?? []) {
      if (!coneRels.has(dep)) {
        continue;
      }
      if (!index.has(dep)) {
        visit(dep);
        lowlink.set(
          v,
          Math.min(lowlink.get(v) as number, lowlink.get(dep) as number)
        );
      } else if (onStack.has(dep)) {
        lowlink.set(
          v,
          Math.min(lowlink.get(v) as number, index.get(dep) as number)
        );
      }
    }
    if (lowlink.get(v) === index.get(v)) {
      const comp: string[] = [];
      while (true) {
        const w = stack.pop() as string;
        onStack.delete(w);
        comp.push(w);
        if (w === v) {
          break;
        }
      }
      sccs.push(comp);
    }
  };

  for (const r of [...coneRels].sort(keyCmp)) {
    if (!index.has(r)) {
      visit(r);
    }
  }
  return sccs;
};

export interface ConeEvalParams {
  readonly baseAtomsByRel: ReadonlyMap<string, readonly GroundAtom[]>;
  readonly baseEnv: Env;
  readonly cachedRels?: ReadonlyMap<string, ReadonlyMap<string, GroundAtom>>;
  readonly coneRels: ReadonlySet<string>;
  readonly depsByRel: ReadonlyMap<string, ReadonlySet<string>>;
  readonly deriveByRel: ReadonlyMap<string, readonly DeriveSpec[]>;
  readonly rulesByRel: ReadonlyMap<string, readonly JsonExpr[]>;
  readonly schemas: ReadonlyMap<string, readonly Schema[]>;
  readonly targetRels?: ReadonlySet<string>;
}

const buildIndexFromBuckets = (
  rels: ReadonlySet<string>,
  accum: ReadonlyMap<string, ReadonlyMap<string, GroundAtom>>
): {
  readonly index: PosIndex;
  readonly keys: Set<string>;
  readonly atoms: Map<string, GroundAtom>;
} => {
  const byRel = new Map<string, GroundAtom[]>();
  const byRelArg = new Map<string, GroundAtom[]>();
  const keys = new Set<string>();
  const atoms = new Map<string, GroundAtom>();
  for (const rel of rels) {
    const bucket = accum.get(rel);
    if (bucket === undefined) {
      continue;
    }
    const list: GroundAtom[] = [];
    for (const [k, atom] of bucket) {
      keys.add(k);
      atoms.set(k, atom);
      list.push(atom);
      for (let i = 0; i < atom.args.length; i += 1) {
        const ak = `${atom.rel}#${i}=${valKey(atom.args[i] as Val)}`;
        let ab = byRelArg.get(ak);
        if (ab === undefined) {
          ab = [];
          byRelArg.set(ak, ab);
        }
        ab.push(atom);
      }
    }
    byRel.set(rel, list);
  }
  return { atoms, index: { byRel, byRelArg }, keys };
};

const isStratumRecursive = (
  stratum: readonly string[],
  depsByRel: ReadonlyMap<string, ReadonlySet<string>>
): boolean => {
  if (stratum.length > 1) {
    return true;
  }
  const rel = stratum[0] as string;
  return depsByRel.get(rel)?.has(rel) === true;
};

const isSimpleNonRecursiveRule = (expr: JsonExpr): boolean => {
  if (!Array.isArray(expr) || expr[0] !== "rule" || expr.length < 3) {
    return false;
  }
  const head = expr[2];
  if (!Array.isArray(head) || typeof head[0] !== "string") {
    return false;
  }
  return head[0] !== "exists" && head[0] !== "=";
};

/** Runs a stratified bottom-up cone evaluation directly on `@lionlang/core`. */
export const evaluateConeStratified = (
  params: ConeEvalParams
): {
  readonly buckets: ReadonlyMap<string, ReadonlyMap<string, GroundAtom>>;
  readonly engine: DatalogEngine;
  readonly snap: WfsSnapshot;
} => {
  const strata = stratifyCone(params.coneRels, params.depsByRel);
  const accumAtoms = new Map<string, Map<string, GroundAtom>>();
  const ensureStratumBuckets = (stratum: readonly string[]): void => {
    for (const rel of stratum) {
      if (!accumAtoms.has(rel)) {
        accumAtoms.set(rel, new Map());
      }
    }
  };

  for (const stratum of strata) {
    if (
      params.cachedRels !== undefined &&
      stratum.every(
        (rel) => rel !== "__inv_violation" && params.cachedRels?.has(rel)
      )
    ) {
      for (const rel of stratum) {
        accumAtoms.set(
          rel,
          params.cachedRels.get(rel) as Map<string, GroundAtom>
        );
      }
      continue;
    }

    for (const rel of stratum) {
      const rows = params.baseAtomsByRel.get(rel);
      const m = new Map<string, GroundAtom>();
      if (rows && rows.length > 0) {
        for (const atom of rows) {
          m.set(atomKey(atom.rel, atom.args), atom);
        }
      }
      accumAtoms.set(rel, m);
    }

    const stratumSet = new Set(stratum);
    const stratumRules: JsonExpr[] = [];
    const stratumDerives: DeriveSpec[] = [];
    for (const rel of stratum) {
      const rs = params.rulesByRel.get(rel);
      if (rs) {
        stratumRules.push(...rs);
      }
      const ds = params.deriveByRel.get(rel);
      if (ds) {
        stratumDerives.push(...ds);
      }
    }
    if (stratumRules.length === 0 && stratumDerives.length === 0) {
      continue;
    }

    const inputRels = new Set<string>(stratum);
    for (const rel of stratum) {
      for (const dep of params.depsByRel.get(rel) ?? []) {
        inputRels.add(dep);
      }
    }

    const recursive = isStratumRecursive(stratum, params.depsByRel);
    const allSimple = stratumRules.every(isSimpleNonRecursiveRule);

    // Fast path for acyclic (non-recursive) strata: evaluates without per-row DatalogEngine cloning
    if (!recursive && allSimple) {
      const { atoms, index, keys } = buildIndexFromBuckets(
        inputRels,
        accumAtoms
      );
      const fakeSnap = {
        atomsByKey: atoms,
        baseKeys: keys,
        converged: true,
        hiKeys: keys,
        inconsistent: false,
        loKeys: keys,
      } as unknown as WfsSnapshot;

      for (const rExpr of stratumRules) {
        const arr = rExpr as readonly JsonExpr[];
        const head = arr[2] as readonly JsonExpr[];
        const headRel = head[0] as string;
        const body = arr.slice(3);
        const matches = matchGoalsIndexed(
          body,
          index,
          fakeSnap,
          params.baseEnv
        );
        let bucket = accumAtoms.get(headRel);
        for (const m of matches) {
          const headArgs: Val[] = [];
          let okHead = true;
          for (let i = 1; i < head.length; i += 1) {
            const v = evalPureExpr(head[i] as JsonExpr, m, params.baseEnv);
            if (v === undefined) {
              okHead = false;
              break;
            }
            headArgs.push(v);
          }
          if (!okHead) {
            continue;
          }
          if (bucket === undefined) {
            bucket = new Map();
            accumAtoms.set(headRel, bucket);
          }
          bucket.set(atomKey(headRel, headArgs), {
            rel: headRel,
            args: headArgs,
          });
        }
      }

      if (stratumDerives.length > 0) {
        const rebuilt =
          stratumRules.length > 0
            ? buildIndexFromBuckets(inputRels, accumAtoms)
            : { atoms, index, keys };
        const dSnap = {
          atomsByKey: rebuilt.atoms,
          baseKeys: rebuilt.keys,
          converged: true,
          hiKeys: rebuilt.keys,
          inconsistent: false,
          loKeys: rebuilt.keys,
        } as unknown as WfsSnapshot;
        for (const spec of stratumDerives) {
          const produced = evalDeriveSpec(
            spec,
            rebuilt.index,
            dSnap,
            params.baseEnv
          );
          for (const atom of produced) {
            let bucket = accumAtoms.get(atom.rel);
            if (bucket === undefined) {
              bucket = new Map();
              accumAtoms.set(atom.rel, bucket);
            }
            bucket.set(atomKey(atom.rel, atom.args), atom);
          }
        }
      }
      ensureStratumBuckets(stratum);
      continue;
    }

    // Full WFS alternating fixpoint on `@lionlang/core`'s `DatalogEngine` for recursive/chase strata
    const sub = new DatalogEngine();
    for (const rel of inputRels) {
      const cols = params.schemas.get(rel);
      if (cols !== undefined) {
        sub.declareRelation(rel, cols);
      }
      const bucket = accumAtoms.get(rel);
      if (bucket !== undefined) {
        for (const [k, atom] of bucket) {
          fastAssertAtom(sub, atom.rel, atom.args, k);
        }
      }
    }

    if (stratumRules.length > 0) {
      const state = new KernelState({ db: sub });
      state.fuel.remaining = 5_000_000;
      for (const rExpr of stratumRules) {
        const res = runEval(rExpr, params.baseEnv, state);
        if (res.tag !== "ok") {
          throw new Error(
            res.tag === "err"
              ? `Failed to install rule: ${res.error}`
              : `Rule evaluation halted (${res.tag})`
          );
        }
      }
    }

    let snap = sub.evaluateWFS();
    if (stratumDerives.length > 0) {
      for (let round = 0; round < 16; round += 1) {
        const idx = buildSnapIndex(snap);
        let added = false;
        for (const spec of stratumDerives) {
          const produced = evalDeriveSpec(spec, idx, snap, params.baseEnv);
          for (const atom of produced) {
            const k = atomKey(atom.rel, atom.args);
            if (!snap.loKeys.has(k)) {
              fastAssertAtom(sub, atom.rel, atom.args, k);
              added = true;
            }
          }
        }
        if (!added) {
          break;
        }
        snap = sub.evaluateWFS();
      }
    }

    for (const k of snap.loKeys) {
      const atom = snap.atomsByKey.get(k);
      if (atom !== undefined && stratumSet.has(atom.rel)) {
        let bucket = accumAtoms.get(atom.rel);
        if (bucket === undefined) {
          bucket = new Map();
          accumAtoms.set(atom.rel, bucket);
        }
        bucket.set(k, atom);
      }
    }
    ensureStratumBuckets(stratum);
  }

  const outRels = params.targetRels ?? params.coneRels;
  const finalDb = new DatalogEngine();
  for (const rel of outRels) {
    const cols = params.schemas.get(rel);
    if (cols !== undefined) {
      finalDb.declareRelation(rel, cols);
    }
    const bucket = accumAtoms.get(rel);
    if (bucket !== undefined) {
      for (const [k, atom] of bucket) {
        fastAssertAtom(finalDb, atom.rel, atom.args, k);
      }
    }
  }
  return { buckets: accumAtoms, engine: finalDb, snap: finalDb.evaluateWFS() };
};

/**
 * Evaluates a cone onto a single `DatalogEngine` preserving full rule derivation
 * provenance for `why(...)` and `emitWfsCert(...)`.
 */
export const evaluateConeWithProvenance = (
  params: ConeEvalParams
): { readonly engine: DatalogEngine; readonly snap: WfsSnapshot } => {
  const hasDerive = [...params.coneRels].some(
    (rel) => (params.deriveByRel.get(rel)?.length ?? 0) > 0
  );
  const sub = new DatalogEngine();
  for (const rel of params.coneRels) {
    const cols = params.schemas.get(rel);
    if (cols !== undefined) {
      sub.declareRelation(rel, cols);
    }
    for (const atom of params.baseAtomsByRel.get(rel) ?? []) {
      fastAssertAtom(sub, atom.rel, atom.args);
    }
  }
  const state = new KernelState({ db: sub });
  state.fuel.remaining = 5_000_000;
  for (const rel of params.coneRels) {
    for (const rExpr of params.rulesByRel.get(rel) ?? []) {
      const res = runEval(rExpr, params.baseEnv, state);
      if (res.tag !== "ok") {
        throw new Error(
          res.tag === "err"
            ? `Failed to install rule: ${res.error}`
            : `Rule evaluation halted (${res.tag})`
        );
      }
    }
  }
  if (!hasDerive) {
    return { engine: sub, snap: sub.evaluateWFS() };
  }
  const strat = evaluateConeStratified(params);
  for (const rel of params.coneRels) {
    if ((params.deriveByRel.get(rel)?.length ?? 0) > 0) {
      for (const k of strat.snap.loKeys) {
        const atom = strat.snap.atomsByKey.get(k);
        if (atom !== undefined && atom.rel === rel) {
          fastAssertAtom(sub, atom.rel, atom.args, k);
        }
      }
    }
  }
  return { engine: sub, snap: sub.evaluateWFS() };
};

/** Computes transitive reverse-dependency closure of `changedRel` over `revDepsByRel`. */
export const computeAffectedRels = (
  changedRel: string,
  revDepsByRel: ReadonlyMap<string, ReadonlySet<string>>
): Set<string> => {
  const affected = new Set<string>();
  const queue = [changedRel];
  while (queue.length > 0) {
    const rel = queue.pop() as string;
    if (affected.has(rel)) {
      continue;
    }
    affected.add(rel);
    for (const dep of revDepsByRel.get(rel) ?? []) {
      if (!affected.has(dep)) {
        queue.push(dep);
      }
    }
  }
  return affected;
};
