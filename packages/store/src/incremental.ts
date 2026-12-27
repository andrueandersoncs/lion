/**
 * Layer-B Live Incremental & Differential Execution Engine (`IncrementalDatalogView`,
 * `DbspJoinView`, `computeWfsRelationCone`) corresponding 1:1 to
 * `.lion/proofs/kernel-v2/IncrementalWfs.lean`:
 * - Proof-guided DRed (Delete & Rederive) & semi-naive positive incremental maintenance
 *   over `@lionlang/core`'s `DatalogEngine` (preserving `why()`, `emitWfsCert()`, `verifyProof()`).
 * - Stateful DBSP incremental bilinear join + O(|delta|) `distinct^Δ` maintenance.
 * - Full `WfsConeClosed` (positive + negative dependency edge) selective cone invalidation
 *   with conservative fail-closed EGD/opaque-goal guard.
 */

import {
  atomKey,
  type DatalogEngine,
  type DatalogRule,
  fitsRow,
  type GroundAtom,
  type GroundRuleInstance,
  resolveArg,
  type Val,
  type WfsProofRecord,
  type WfsSnapshot,
  type ZSet,
  zAdd,
  zDistinctDelta,
  zDistinctPos,
  zDredOverDelete,
  zJoin,
  zZero,
} from "@lionlang/core";
import {
  addAtomIdx,
  hasOpaqueVal,
  isPurePositiveRules,
  matchPositiveRule,
  type PosIdx,
  pushList,
} from "./incremental-match.ts";

export interface IncrementalMaintenanceStats {
  readonly fullRecomputes: number;
  readonly incrementalDredRuns: number;
  readonly incrementalInsertRuns: number;
  readonly snapshotCacheHits: number;
}

const collectAtomRels = (
  keys: Iterable<string>,
  src: ReadonlyMap<string, GroundAtom>
): Set<string> => {
  const out = new Set<string>();
  for (const k of keys) {
    const rel = src.get(k)?.rel;
    if (rel !== undefined) {
      out.add(rel);
    }
  }
  return out;
};

/**
 * Stateful incremental WFS materialized view over a `DatalogEngine`.
 *
 * Uses Lean-verified proof-guided DRed (`proofGuided_dred_eq_full_lfp`) and
 * semi-naive positive continuation (`incInsert_eq_full_lfp_canonical`) whenever
 * rules/schemas are unchanged and purely positive, falling back cleanly to
 * full `db.evaluateWFS()` on rule/schema edits, negation, EGDs, Skolems, or filters.
 */
export class IncrementalDatalogView {
  private readonly db: DatalogEngine;
  private readonly maxAlternations: number;
  private readonly maxRounds: number;
  private cachedSnap: WfsSnapshot | undefined;
  private cachedVersion = -1;
  private cachedRuleCount = -1;
  private cachedSchemaCount = -1;
  private cachedRulesRef: readonly DatalogRule[] = [];
  private cachedSchemaSnapshot = new Map<string, readonly unknown[]>();
  private readonly statsState: {
    fullRecomputes: number;
    incrementalDredRuns: number;
    incrementalInsertRuns: number;
    snapshotCacheHits: number;
  } = {
    fullRecomputes: 0,
    incrementalDredRuns: 0,
    incrementalInsertRuns: 0,
    snapshotCacheHits: 0,
  };

  constructor(db: DatalogEngine, maxAlternations = 128, maxRounds = 1024) {
    this.db = db;
    this.maxAlternations = maxAlternations;
    this.maxRounds = maxRounds;
  }

  stats(): IncrementalMaintenanceStats {
    return { ...this.statsState };
  }

  private schemasUnchanged(): boolean {
    if (this.db.schemas.size !== this.cachedSchemaSnapshot.size) {
      return false;
    }
    for (const [rel, cols] of this.db.schemas) {
      if (this.cachedSchemaSnapshot.get(rel) !== cols) {
        return false;
      }
    }
    return true;
  }

  private rulesUnchanged(): boolean {
    if (this.db.rules.length !== this.cachedRulesRef.length) {
      return false;
    }
    for (let i = 0; i < this.db.rules.length; i += 1) {
      if (this.db.rules[i] !== this.cachedRulesRef[i]) {
        return false;
      }
    }
    return true;
  }

  private recordShape(snap: WfsSnapshot): WfsSnapshot {
    this.cachedSnap = snap;
    this.cachedVersion = this.db.version;
    this.cachedRuleCount = this.db.rules.length;
    this.cachedSchemaCount = this.db.schemas.size;
    this.cachedRulesRef = [...this.db.rules];
    this.cachedSchemaSnapshot = new Map(this.db.schemas);
    return snap;
  }

  /** Returns the exact up-to-date `WfsSnapshot` matching a fresh `db.evaluateWFS()`. */
  snapshot(): WfsSnapshot {
    const prev = this.cachedSnap;
    const sameShape =
      prev !== undefined &&
      this.cachedRuleCount === this.db.rules.length &&
      this.cachedSchemaCount === this.db.schemas.size &&
      this.rulesUnchanged() &&
      this.schemasUnchanged();

    const hasGuardRule = this.db.rules.some((r) =>
      r.body.some((g) => g.tag === "filter" || g.tag === "compute")
    );
    if (
      sameShape &&
      prev.converged &&
      prev.steering === undefined &&
      !hasGuardRule &&
      this.cachedVersion === this.db.version
    ) {
      const curBase = this.db.activeBaseAtoms();
      if (
        curBase.size === prev.baseKeys.size &&
        [...curBase.keys()].every((k) => prev.baseKeys.has(k))
      ) {
        this.statsState.snapshotCacheHits += 1;
        return prev;
      }
    }

    if (
      sameShape &&
      this.maxAlternations >= 2 &&
      prev.converged &&
      !prev.inconsistent &&
      prev.steering === undefined &&
      isPurePositiveRules(this.db.rules)
    ) {
      const inc = this.maintainPositive(prev);
      if (inc !== undefined) {
        return this.recordShape(inc);
      }
    }

    this.statsState.fullRecomputes += 1;
    return this.recordShape(this.db.evaluateWFS(this.maxAlternations));
  }

  private maintainPositive(prev: WfsSnapshot): WfsSnapshot | undefined {
    const active = this.db.activeBaseAtoms();
    for (const a of active.values()) {
      if (a.args.some(hasOpaqueVal)) {
        return undefined;
      }
    }
    const baseKeys = new Set<string>(active.keys());
    const deleted = new Set<string>();
    for (const k of prev.baseKeys) {
      if (!baseKeys.has(k)) {
        deleted.add(k);
      }
    }
    const added = new Set<string>();
    for (const k of baseKeys) {
      if (!prev.baseKeys.has(k)) {
        added.add(k);
      }
    }
    if (deleted.size === 0 && added.size === 0) {
      this.statsState.snapshotCacheHits += 1;
      return prev;
    }

    const overDel =
      deleted.size === 0
        ? deleted
        : zDredOverDelete(
            deleted,
            new Map([...prev.proofs].map(([k, p]) => [k, p.posKeys]))
          );

    const derived = new Set<string>(baseKeys);
    const atomsByKey = new Map<string, GroundAtom>(active);
    const proofs = new Map<string, WfsProofRecord>();
    const groundedByKey = new Map<string, GroundRuleInstance>();

    for (const k of prev.loKeys) {
      if (overDel.has(k)) {
        continue;
      }
      derived.add(k);
      const a = prev.atomsByKey.get(k);
      if (a !== undefined && !atomsByKey.has(k)) {
        atomsByKey.set(k, a);
      }
      if (!baseKeys.has(k)) {
        const p = prev.proofs.get(k);
        if (p !== undefined) {
          proofs.set(k, p);
        }
      }
    }
    for (const [gk, gr] of prev.groundedByKey) {
      if (
        derived.has(gr.head) &&
        gr.posBody.every((pk) => !overDel.has(pk) && derived.has(pk))
      ) {
        groundedByKey.set(gk, gr);
      }
    }

    const posIndex: PosIdx = { byRel: new Map(), byRelArg: new Map() };
    for (const k of derived) {
      const a = atomsByKey.get(k);
      if (a !== undefined) {
        addAtomIdx(posIndex, a);
      }
    }

    let prevDelta: Map<string, GroundAtom[]> | undefined;
    let round0Filter: ((r: DatalogRule) => boolean) | undefined;
    if (deleted.size === 0) {
      prevDelta = new Map();
      for (const k of added) {
        if (!prev.loKeys.has(k)) {
          const a = active.get(k);
          if (a !== undefined) {
            pushList(prevDelta, a.rel, a);
          }
        }
      }
    } else {
      const delRels = collectAtomRels(overDel, prev.atomsByKey);
      const addRels = collectAtomRels(added, active);
      round0Filter = (r) =>
        (r.head !== undefined && delRels.has(r.head.rel)) ||
        r.body.some((g) => g.tag === "pos" && addRels.has(g.goal.rel));
    }

    let converged = false;
    for (let round = 0; round < this.maxRounds; round += 1) {
      const nextDelta = new Map<string, GroundAtom[]>();
      let changed = false;

      for (const rule of this.db.rules) {
        if (round === 0 && round0Filter !== undefined && !round0Filter(rule)) {
          continue;
        }
        if (rule.head === undefined) {
          continue;
        }
        const matchRes = matchPositiveRule(rule.body, posIndex, prevDelta);
        if (matchRes.unschedulable) {
          return undefined;
        }
        for (const m of matchRes.matches) {
          const headArgs: Val[] = [];
          let okHead = true;
          for (const arg of rule.head.args) {
            const v = resolveArg(arg, m.env);
            if (v === undefined) {
              okHead = false;
              break;
            }
            headArgs.push(v);
          }
          if (!okHead) {
            continue;
          }
          const cols = this.db.schemas.get(rule.head.rel);
          if (cols !== undefined && !fitsRow(headArgs, cols)) {
            return undefined;
          }
          const hk = atomKey(rule.head.rel, headArgs);
          const gKey = JSON.stringify([rule.id, hk, m.posKeys, []]);
          if (!groundedByKey.has(gKey)) {
            groundedByKey.set(gKey, {
              head: hk,
              negBody: [],
              posBody: m.posKeys,
              ruleId: rule.id,
            });
          }
          if (!derived.has(hk)) {
            const atom: GroundAtom = { args: headArgs, rel: rule.head.rel };
            derived.add(hk);
            atomsByKey.set(hk, atom);
            addAtomIdx(posIndex, atom);
            pushList(nextDelta, atom.rel, atom);
            proofs.set(hk, {
              groundKey: gKey,
              negKeys: [],
              posKeys: m.posKeys,
              ruleId: rule.id,
            });
            changed = true;
          }
        }
      }

      if (!changed) {
        converged = true;
        break;
      }
      prevDelta = nextDelta;
    }

    if (!converged) {
      return undefined;
    }

    if (deleted.size === 0) {
      this.statsState.incrementalInsertRuns += 1;
    } else {
      this.statsState.incrementalDredRuns += 1;
    }
    return {
      ...prev,
      atomsByKey,
      baseKeys,
      groundedByKey,
      hiKeys: derived,
      loKeys: derived,
      proofs,
      rounds: [
        {
          egdNeg: [],
          egdPos: [],
          hi: derived,
          hiCong: prev.cong,
          hiEgdNeg: [],
          hiEgdPos: [],
          lo: derived,
          loCong: prev.cong,
          proofs,
        },
      ],
    };
  }
}

/**
 * Stateful DBSP incremental bilinear join + `distinct^Δ` materialized view
 * corresponding to `zJoinDeltaStream_exact` and `zDistinct_inc_stream`.
 */
export class DbspJoinView<
  A extends string = string,
  B extends string = string,
> {
  private accA: ZSet<A> = zZero<A>();
  private accB: ZSet<B> = zZero<B>();
  private accOut: ZSet<string> = zZero<string>();
  private accDistinct: ZSet<string> = zZero<string>();
  private readonly pairKey: (x: A, y: B) => string;

  constructor(pairKey: (x: A, y: B) => string = (x, y) => `${x}\u0000${y}`) {
    this.pairKey = pairKey;
  }

  /** Applies signed Z-set deltas `(da, db)` in one DBSP tick and returns `{ joinDelta, distinctDelta }`. */
  step(
    da: ZSet<A>,
    db: ZSet<B>
  ): {
    readonly distinctDelta: ZSet<string>;
    readonly joinDelta: ZSet<string>;
  } {
    const nextB = zAdd(this.accB, db);
    const joinDelta = zAdd(
      zJoin(da, nextB, this.pairKey),
      zJoin(this.accA, db, this.pairKey)
    );
    const distinctDelta = zDistinctDelta(this.accOut, joinDelta);
    this.accA = zAdd(this.accA, da);
    this.accB = nextB;
    this.accOut = zAdd(this.accOut, joinDelta);
    this.accDistinct = zAdd(this.accDistinct, distinctDelta);
    return { distinctDelta, joinDelta };
  }

  /** Exact integrated Z-set join state `I(da) ⋈ I(db)`. */
  currentJoin(): ZSet<string> {
    return this.accOut;
  }

  /** Exact distinct positive support `distinct(I(da) ⋈ I(db))`. */
  currentDistinct(): ZSet<string> {
    return this.accDistinct;
  }

  /** Rebuilds distinct projection from `currentJoin()` for testing/audit equivalence. */
  recomputeDistinctFromJoin(): ZSet<string> {
    return zDistinctPos(this.accOut);
  }
}

/**
 * Computes the full `WfsConeClosed` dependency cone over BOTH positive (`pos`) and
 * negative (`neg`) body goals of `rules`, failing closed (`undefined`) unless every
 * rule lies in the range-restricted, opaque-free, schema-free `pos`/`neg` fragment
 * that grounds 1:1 to `IncrementalWfs.lean`'s `wfs_cone_disjoint_invariance`.
 *
 * Scope: certifies converged WFS relation-cone invariance for cone-scoped Datalog
 * evaluation and cone-cache invalidation — NOT skipping full effectful CEK
 * `kernel.eval` calls (which carry fuel, capability, env, and global budget channels).
 */
export const computeWfsRelationCone = (
  rules: readonly DatalogRule[],
  targets: Iterable<string>,
  schemas?: ReadonlyMap<string, readonly unknown[]>
): ReadonlySet<string> | undefined => {
  const depsByRel = new Map<string, Set<string>>();
  for (const r of rules) {
    if (
      r.head === undefined ||
      r.egdEq !== undefined ||
      Boolean(r.existsVars?.length) ||
      Boolean(schemas?.has(r.head.rel))
    ) {
      return undefined;
    }
    const posVars = new Set<string>();
    for (const g of r.body) {
      if (g.tag !== "pos" && g.tag !== "neg") {
        return undefined;
      }
      for (const arg of g.goal.args) {
        if (arg.tag === "val" && hasOpaqueVal(arg.value)) {
          return undefined;
        }
        if (g.tag === "pos" && arg.tag === "var" && arg.name !== "_") {
          posVars.add(arg.name);
        }
      }
    }
    for (const g of r.body) {
      if (
        g.tag === "neg" &&
        g.goal.args.some((a) => a.tag === "var" && !posVars.has(a.name))
      ) {
        return undefined;
      }
    }
    for (const arg of r.head.args) {
      if (
        (arg.tag === "val" && hasOpaqueVal(arg.value)) ||
        (arg.tag === "var" && !posVars.has(arg.name))
      ) {
        return undefined;
      }
    }
    let deps = depsByRel.get(r.head.rel);
    if (deps === undefined) {
      deps = new Set();
      depsByRel.set(r.head.rel, deps);
    }
    for (const g of r.body) {
      if (g.tag === "pos" || g.tag === "neg") {
        deps.add(g.goal.rel);
      }
    }
  }
  const cone = new Set<string>(targets);
  const queue = [...cone];
  while (queue.length > 0) {
    const rel = queue.pop() as string;
    for (const dep of depsByRel.get(rel) ?? []) {
      if (!cone.has(dep)) {
        cone.add(dep);
        queue.push(dep);
      }
    }
  }
  return cone;
};
