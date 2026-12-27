/** Three-valued WFS Datalog+- engine with CALM Z-set facts, existential Skolem chase, and monotone EGD congruence bridges. */
import {
  materializeCongruenceBridges,
  runWfsAlternation,
} from "./datalog-bridge.ts";
import {
  applyPendingEgds,
  buildWfsCert,
  buildWhyExplanation,
  evalTruthOf,
  mkScratch,
  querySnapshotGoal,
  recordDerivedAtom,
} from "./datalog-cert.ts";
import {
  addAtomToPosIndex,
  atomKey,
  buildPosIndex,
  checkEgdStructuralConflict,
  compoundHeadArgs,
  copyMissing,
  dedup,
  type GroundAtom,
  type GroundRuleInstance,
  instantiateExistsVars,
  type NegOracle,
  type PendingEgd,
  pushMap,
  pushPendingEgd,
} from "./datalog-egd.ts";
import {
  type BodyGoal,
  type DatalogRule,
  type HiLoCong,
  matchRuleBody,
  type PositiveStepResult,
  type RelGoal,
  resolveArg,
  type WfsSnapshot,
} from "./datalog-ir.ts";
import { checkHeadSchemaFit } from "./datalog-schema.ts";
import { finalizeStepOutcome, OPAQUE_ATOM } from "./datalog-verify.ts";
import { err, type Outcome, ok, wait } from "./effect.ts";
import { type FTerm, ftApp, ftConst, ftermKey } from "./euf-chase.ts";
import {
  fitsRow,
  getSkolemBrand,
  type Schema,
  type Val,
  vSkolem,
} from "./value.ts";
import { type ZSet, zWeight } from "./zset.ts";

export type { WhyExplanation } from "./datalog-cert.ts";
export {
  atomKey,
  buildNegOracle,
  type DerivCert,
  type GroundAtom,
  type GroundRuleInstance,
  type NegOracle,
  type WfsCert,
  type WfsProofRecord,
} from "./datalog-egd.ts";
export {
  type BodyGoal,
  type DatalogRule,
  type EgdPremises,
  type LogicArg,
  type MatchBodyResult,
  type MatchState,
  matchBody,
  type RelGoal,
  resolveArg,
  type WfsRoundSnapshot,
  type WfsSnapshot,
} from "./datalog-ir.ts";
/** Helper to wrap an evaluator into a deferred filter goal returning `Outcome.wait` if unbound. */
export const makeDeferredFilter = (
  freeVars: readonly string[],
  fn: (
    env: ReadonlyMap<string, Val>,
    normVal?: (v: Val) => Outcome<Val, string>
  ) => Outcome<boolean, string>,
  sourceExpr?: unknown
): BodyGoal => ({
  evalFn: (env, normVal) => {
    const m = freeVars.find((v) => !env.has(v));
    return m === undefined ? fn(env, normVal) : wait(`unbound:${m}`);
  },
  freeVars,
  ...(sourceExpr === undefined ? {} : { sourceExpr }),
  tag: "filter",
});

let nextEngineLineage = 1;
let nextRuleUid = 1;
const ENGINE_LINEAGES = new WeakMap<DatalogEngine, string>();
const lineageOf = (db: DatalogEngine): string => {
  const id = ENGINE_LINEAGES.get(db) ?? `e${nextEngineLineage++}`;
  ENGINE_LINEAGES.set(db, id);
  return id;
};

export class DatalogEngine {
  readonly schemas = new Map<string, readonly Schema[]>();
  baseFacts: ZSet<string> = new Map<string, bigint>();
  private readonly atomTable = new Map<string, GroundAtom>();
  readonly rules: DatalogRule[] = [];
  private readonly ruleUids: (readonly [DatalogRule, number])[] = [];
  private readonly skolemIds = new Map<string, number>();
  private nextSkolemId = 1;
  private readonly skolemTerms = new Map<number, FTerm>();
  private readonly skolemVals = new Map<number, Val>();
  maxBaseFacts: number | undefined;
  version = 0;

  declareRelation(name: string, cols: readonly Schema[]): void {
    this.schemas.set(name, cols);
    this.version += 1;
  }

  assertFact(
    rel: string,
    args: readonly Val[],
    weight = 1n
  ): Outcome<true, string> {
    const cols = this.schemas.get(rel);
    if (cols && !fitsRow(args, cols)) {
      return err(`Row does not fit schema for relation "${rel}"`);
    }
    const [k, map, lim] = [
      atomKey(rel, args),
      this.baseFacts as Map<string, bigint>,
      this.maxBaseFacts,
    ];
    const prevW = map.get(k) ?? 0n;
    const nextW = prevW + weight;
    const over =
      lim === undefined
        ? -1
        : prevW === 0n && nextW !== 0n && map.size >= lim
          ? map.size
          : prevW < 0n && nextW > 0n && map.size > lim
            ? [...map.values()].filter((w) => w > 0n).length
            : -1;
    if (lim !== undefined && over >= lim) {
      return err(
        `Database fact count (${over + 1}) exceeds configured maxFacts limit (${lim}).`
      );
    }
    if (nextW === 0n) {
      map.delete(k);
      this.atomTable.delete(k);
    } else {
      this.atomTable.set(k, { args, rel });
      map.set(k, nextW);
    }
    this.version += 1;
    return ok(true);
  }

  retractFact(rel: string, args: readonly Val[]): void {
    const k = atomKey(rel, args);
    if (zWeight(this.baseFacts, k) !== 0n) {
      (this.baseFacts as Map<string, bigint>).delete(k);
      this.atomTable.delete(k);
      this.version += 1;
    }
  }

  addRule(rule: DatalogRule): void {
    this.rules.push(rule);
    this.ruleUids.push([rule, nextRuleUid++]);
    this.version += 1;
  }

  private ruleUidAt(idx: number, rule: DatalogRule): number {
    const e = this.ruleUids[idx];
    if (e?.[0] === rule) {
      return e[1];
    }
    const uid = nextRuleUid++;
    this.ruleUids[idx] = [rule, uid];
    return uid;
  }

  isCalmMonotone = (): boolean =>
    this.rules.every(
      (r) => r.egdEq === undefined && r.body.every((g) => g.tag !== "neg")
    );

  clone(): DatalogEngine {
    const c = new DatalogEngine();
    copyMissing(this.schemas, c.schemas);
    copyMissing(this.atomTable, c.atomTable);
    copyMissing(this.skolemIds, c.skolemIds);
    copyMissing(this.skolemTerms, c.skolemTerms);
    copyMissing(this.skolemVals, c.skolemVals);
    c.baseFacts = new Map(this.baseFacts);
    for (const [i, r] of this.rules.entries()) {
      c.rules.push(r);
      c.ruleUids.push([r, this.ruleUidAt(i, r)]);
    }
    ENGINE_LINEAGES.set(c, lineageOf(this));
    [c.nextSkolemId, c.maxBaseFacts, c.version] = [
      this.nextSkolemId,
      this.maxBaseFacts,
      this.version,
    ];
    return c;
  }

  private internSkolem(term: FTerm): Val {
    const k = ftermKey(term);
    const prev = this.skolemIds.get(k);
    if (prev !== undefined) {
      return this.skolemVals.get(prev) as Val;
    }
    const id = this.nextSkolemId++;
    const val = vSkolem(id, JSON.stringify([lineageOf(this), k]));
    this.skolemIds.set(k, id);
    this.skolemTerms.set(id, term);
    this.skolemVals.set(id, val);
    return val;
  }

  valToTerm = (v: Val): FTerm => {
    const ha = compoundHeadArgs(v);
    if (ha) {
      return ftApp(ha[0], ha[1].map(this.valToTerm));
    }
    const brand = getSkolemBrand(v);
    const term =
      brand && v.tag === "unknown" ? this.skolemTerms.get(v.id) : undefined;
    return term && JSON.stringify([lineageOf(this), ftermKey(term)]) === brand
      ? term
      : ftConst(v);
  };

  /** Purely monotone positive fixpoint operator `T_P(negBlocked)` with Mode-1 ground congruence closure and 3-valued opaque `hi` evaluation. */
  private positiveFixpoint(
    baseKeys: ReadonlySet<string>,
    negBlocked: ReadonlySet<string>,
    atomsByKey: Map<string, GroundAtom>,
    groundedByKey: Map<string, GroundRuleInstance>,
    negOracle?: NegOracle,
    ruleFilter?: (r: DatalogRule) => boolean,
    hiLoCong?: HiLoCong,
    maxRounds = 1024
  ): PositiveStepResult {
    const activeEntries = this.rules
      .map((r, i) => [i, r] as const)
      .filter(([, r]) => !ruleFilter || ruleFilter(r));
    const reach = new Set(
      [...baseKeys].flatMap((k) => {
        const rel = atomsByKey.get(k)?.rel;
        return rel ? [rel] : [];
      })
    );
    const isAct = (r: DatalogRule) =>
      r.body.every((g) => g.tag !== "pos" || reach.has(g.goal.rel));
    while (
      activeEntries.some(
        ([, r]) =>
          r.head && !reach.has(r.head.rel) && isAct(r) && reach.add(r.head.rel)
      )
    ) {
      // reach fixed-point
    }
    const liveRules = activeEntries.map(([, r]) => r).filter(isAct);
    const [hasDbEgds, hasActiveEgd, hasNoNegation] = [
      this.rules.some((r) => r.egdEq !== undefined),
      liveRules.some((r) => r.egdEq !== undefined),
      !liveRules.some((r) => r.body.some((g) => g.tag === "neg")),
    ];
    const isHi = hiLoCong !== undefined;
    const s = mkScratch(atomsByKey, baseKeys, hasNoNegation && !hiLoCong);
    const [posIndex, indexedKeys] = [buildPosIndex(), new Set<string>()];
    const syncDelta = (dst: Map<string, GroundAtom[]>) => {
      for (const k of s.derived) {
        const a = indexedKeys.has(k) ? undefined : s.atoms.get(k);
        if (a) {
          addAtomToPosIndex(posIndex, a);
          indexedKeys.add(k);
          pushMap(dst, a.rel, a);
        }
      }
    };
    syncDelta(new Map());
    let prevDeltaByRel = new Map<string, GroundAtom[]>();
    let prevCongEqCount = 0;
    let [hadDeferred, hadPromotion, egdNegTainted, usedOverApprox] = [
      false,
      false,
      false,
      false,
    ];
    const toTerm = this.valToTerm;
    const ret = (
      converged: boolean,
      o: Partial<PositiveStepResult> = {}
    ): PositiveStepResult => {
      copyMissing(s.atoms, atomsByKey);
      copyMissing(s.grounded, groundedByKey);
      return {
        cong: s.cong,
        converged,
        derived: s.derived,
        egdConflict: "ok",
        egdNeg: [...s.egdNeg],
        egdPos: [...s.egdPos],
        egdVals: s.egdVals,
        overApproxGrounded: s.overApproxGrounded,
        proofs: s.proofs,
        ...(usedOverApprox ? { usedOverApprox } : {}),
        ...o,
      };
    };
    const hasExists = activeEntries.some(([, r]) => r.existsVars?.length);
    const failBudget = (m: string) =>
      ret(false, { egdConflict: "budget", steering: err(m) });
    for (let round = 0; round < maxRounds; round++) {
      let [changed, roundPromoted] = [false, false];
      let deferredSchemaErr: Outcome<never, string> | undefined;
      const [nextDelta, pendingEgds, deferredHiRules] = [
        new Map<string, GroundAtom[]>(),
        [] as PendingEgd[],
        new Map<string, GroundRuleInstance>(),
      ];
      const deltaMap =
        round > 0 && !hadDeferred && !hadPromotion && prevCongEqCount === 0
          ? prevDeltaByRel
          : undefined;
      const [matchCong, posSkCong] = [
        s.cong.eqs.length > 0 ? s.cong.clone() : s.cong,
        hasExists ? s.posState?.cong.clone() : undefined,
      ];
      const skCong = hasExists
        ? hiLoCong
          ? (() => {
              const c = hiLoCong.cong.clone();
              for (const [l, r] of s.posState?.cong.eqs ?? []) {
                c.assertEq(l, r);
              }
              return c;
            })()
          : s.cong.clone()
        : s.cong;
      const posOpt =
        egdNegTainted && s.posState?.cong.eqs.length
          ? {
              cong: s.posState.cong.clone(),
              egdVals: s.posState.vals,
              negKeys: [],
              negTainted: s.negTainted,
              posKeys: [...s.posState.posKeys],
            }
          : undefined;
      const [deferFull, deferPos]: [FTerm[], FTerm[]] = [[], []];
      const egdPrem = {
        egdVals: s.egdVals,
        negKeys: [...s.egdNeg],
        posKeys: [...s.egdPos],
      };
      for (const [ruleIdx, rule] of activeEntries) {
        const mr = matchRuleBody(
          rule.body,
          posIndex,
          negBlocked,
          matchCong,
          toTerm,
          egdPrem,
          s.cong.eqs.length === 0 ? deltaMap : undefined,
          negOracle,
          posOpt,
          hasDbEgds,
          hiLoCong
        );
        if (mr.hiHasUnresolvedBind) {
          return ret(false, { hiHasUnresolvedBind: true });
        }
        if (mr.steering !== undefined) {
          return ret(false, { steering: mr.steering });
        }
        for (const m of mr.states) {
          const mOA = Boolean(m.overApprox);
          usedOverApprox ||= mOA;
          const mT =
            mOA ||
            m.negKeys.length > 0 ||
            m.posKeys.some((pk) => s.negTainted.has(pk));
          if (rule.egdEq) {
            const [lv, rv] = rule.egdEq.map((a) => resolveArg(a, m.env));
            if (lv && rv) {
              pushPendingEgd(
                pendingEgds,
                lv,
                rv,
                m.posKeys,
                mOA ? dedup([...m.negKeys, OPAQUE_ATOM]) : m.negKeys,
                mT
              );
            }
          }
          if (!rule.head) {
            continue;
          }
          const envEx = new Map(m.env);
          let usedCongSk = false;
          const usePos = !mT && posSkCong !== undefined;
          if (rule.existsVars?.length) {
            const sk = instantiateExistsVars(
              rule.existsVars,
              envEx,
              skCong,
              rule.id,
              this.ruleUidAt(ruleIdx, rule),
              usePos ? posSkCong : true,
              toTerm,
              (t) => this.internSkolem(t),
              usePos ? deferPos : deferFull
            );
            if (!sk.ok) {
              return ret(false, { egdConflict: "budget" });
            }
            usedCongSk = sk.usedCong;
          }
          const headArgs = rule.head.args.map((a) => resolveArg(a, envEx));
          if (!headArgs.every((v): v is Val => v !== undefined)) {
            continue;
          }
          const fit = checkHeadSchemaFit(
            rule.id,
            rule.head.rel,
            headArgs,
            this.schemas.get(rule.head.rel),
            s,
            hasActiveEgd,
            mT,
            toTerm
          );
          const rejected = fit.tag === "reject";
          if (rejected) {
            if (fit.fast) {
              return ret(false, { steering: fit.err });
            }
            deferredSchemaErr ??= fit.err;
            hadDeferred = true;
            if (!isHi) {
              continue;
            }
          }
          const egdUse: "none" | "pos" | "full" =
            usedCongSk && !usePos
              ? "full"
              : !rejected && fit.egd !== "none"
                ? fit.egd
                : usedCongSk
                  ? "pos"
                  : "none";
          const rec = recordDerivedAtom(
            rule.id,
            rule.head.rel,
            headArgs,
            m.posKeys,
            m.negKeys,
            rejected || mT,
            egdUse,
            egdNegTainted,
            s,
            rejected || mOA || (isHi && usedCongSk && !usePos),
            rejected ? deferredHiRules : undefined
          );
          if (rec !== "none") {
            changed = true;
            roundPromoted ||= rec === "promoted";
          }
        }
      }
      if (deferFull.length + deferPos.length > 0) {
        s.cong.registerAll([...deferFull, ...deferPos]);
        if (s.posState && deferPos.length > 0) {
          s.posState.cong.registerAll(deferPos);
        }
      }
      const eqApply = applyPendingEgds(pendingEgds, s, toTerm);
      if (eqApply.overflow) {
        return failBudget("EGD structural closure exceeded round limit");
      }
      changed ||= eqApply.changed;
      egdNegTainted ||= eqApply.tainted;
      const [eC, eV] = s.posState
        ? [s.posState.cong, s.posState.vals]
        : [s.cong, s.egdVals];
      if (
        eC.eqs.length > 0 &&
        checkEgdStructuralConflict(eC, eV, toTerm) === "conflict"
      ) {
        return ret(true, { egdConflict: "conflict" });
      }
      const br = materializeCongruenceBridges(
        s,
        toTerm,
        this.schemas,
        egdNegTainted,
        isHi,
        deferredHiRules
      );
      if (br.hasCycle || br.overflow) {
        return br.hasCycle
          ? ret(false, { egdConflict: "conflict", hasCycle: true })
          : failBudget("Congruence bridge expansion exceeded limit");
      }
      changed ||= br.changed;
      roundPromoted ||= br.promoted;
      if (br.schemaErr !== undefined) {
        deferredSchemaErr ??= err(br.schemaErr);
        hadDeferred = true;
      }
      syncDelta(nextDelta);
      [prevDeltaByRel, prevCongEqCount, hadPromotion] = [
        nextDelta,
        s.cong.eqs.length,
        roundPromoted,
      ];
      if (!changed) {
        copyMissing(deferredHiRules, s.overApproxGrounded);
        const { converged, ...rest } = finalizeStepOutcome(
          s,
          this.schemas,
          toTerm,
          deferredSchemaErr,
          hasNoNegation,
          usedOverApprox
        );
        return ret(converged, rest);
      }
    }
    return ret(false);
  }

  /** Active positive-weight base atoms in O(|baseFacts|) without running WFS. */
  activeBaseAtoms = (): Map<string, GroundAtom> =>
    new Map(
      [...this.baseFacts].flatMap(([k, w]) => {
        const a = w > 0n ? this.atomTable.get(k) : undefined;
        return a ? [[k, a] as const] : [];
      })
    );

  /** Computes the exact 3-valued Well-Founded Semantics `(lo, hi)` via Option A stratified alternation. */
  evaluateWFS(maxAlternations = 128): WfsSnapshot {
    const active = this.activeBaseAtoms();
    const baseKeys = new Set(active.keys());
    return runWfsAlternation(
      baseKeys,
      active,
      this.rules,
      this.schemas,
      this.rules.map((r, i) => this.ruleUidAt(i, r)),
      maxAlternations,
      this.valToTerm,
      (...args) => this.positiveFixpoint(baseKeys, ...args)
    );
  }

  truthOf = (rel: string, args: readonly Val[], snap = this.evaluateWFS()) =>
    evalTruthOf(rel, args, snap, this.valToTerm);
  query = (goal: RelGoal, snap = this.evaluateWFS()) =>
    querySnapshotGoal(goal, snap, this.valToTerm);
  why = (rel: string, args: readonly Val[], snap = this.evaluateWFS()) =>
    buildWhyExplanation(rel, args, snap, this.valToTerm);
  emitWfsCert = (
    rel: string,
    args: readonly Val[],
    snap = this.evaluateWFS()
  ) => buildWfsCert(rel, args, snap, this.valToTerm);
}
