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
  querySnapshotGoal,
  recordDerivedAtom,
} from "./datalog-cert.ts";
import {
  checkFactLimitError,
  compoundHeadArgs,
  copyMissing,
  instantiateExistsVars,
  type NegOracle,
  type PendingEgd,
  pushPendingEgd,
} from "./datalog-egd.ts";
import {
  atomKey,
  type BodyGoal,
  createPosIndex,
  type DatalogRule,
  type GroundAtom,
  type GroundRuleInstance,
  matchRuleBody,
  type PositiveStepResult,
  type RelGoal,
  resolveArg,
  type StepScratch,
  syncIndexDelta,
  type WfsSnapshot,
} from "./datalog-ir.ts";
import { checkHeadSchemaFit } from "./datalog-schema.ts";
import {
  checkEgdStructuralConflict,
  finalizeStepOutcome,
} from "./datalog-verify.ts";
import { err, type Outcome, ok, wait } from "./effect.ts";
import {
  CongruenceEngine,
  type FTerm,
  ftApp,
  ftConst,
  ftermKey,
} from "./euf-chase.ts";
import {
  fitsRow,
  getSkolemBrand,
  type Schema,
  type Val,
  vSkolem,
} from "./value.ts";
import { type ZSet, zWeight } from "./zset.ts";

export type { WhyExplanation } from "./datalog-cert.ts";
export { buildNegOracle, type NegOracle } from "./datalog-egd.ts";
export {
  atomKey,
  type BodyGoal,
  type DatalogRule,
  type DerivCert,
  type EgdPremises,
  type GroundAtom,
  type GroundRuleInstance,
  type LogicArg,
  type MatchBodyResult,
  type MatchState,
  matchBody,
  type RelGoal,
  resolveArg,
  type WfsCert,
  type WfsProofRecord,
  type WfsRoundSnapshot,
  type WfsSnapshot,
} from "./datalog-ir.ts";
/** Helper to wrap an evaluator into a deferred filter goal returning `Outcome.wait` if unbound. */
export const makeDeferredFilter = (
  freeVars: readonly string[],
  fn: (env: ReadonlyMap<string, Val>) => Outcome<boolean, string>,
  sourceExpr?: unknown
): BodyGoal => ({
  evalFn: (env) => {
    const m = freeVars.find((v) => !env.has(v));
    return m === undefined ? fn(env) : wait(`unbound:${m}`);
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

const isOpaqueGoal = (g: BodyGoal): boolean =>
  g.tag === "filter" ||
  (g.tag === "compute" && !g.congruenceSafe) ||
  (g.tag === "neg" && g.goal.args.some((a) => a.tag === "var"));

const mkScratch = (
  atoms: ReadonlyMap<string, GroundAtom>,
  derived: Iterable<string>,
  hasNoNeg = true,
  cong = new CongruenceEngine(),
  egdVals: Val[] = []
): StepScratch => ({
  atoms: new Map(atoms),
  cong,
  derived: new Set(derived),
  egdNeg: new Set(),
  egdPos: new Set(),
  egdValKeys: new Set(),
  egdVals,
  grounded: new Map(),
  negTainted: new Set(),
  posState: hasNoNeg
    ? undefined
    : {
        cong: new CongruenceEngine(),
        keys: new Set(),
        posKeys: new Set(),
        vals: [],
      },
  proofs: new Map(),
});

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
    const [k, map] = [
      atomKey(rel, args),
      this.baseFacts as Map<string, bigint>,
    ];
    const [prevW, nextW] = [map.get(k) ?? 0n, (map.get(k) ?? 0n) + weight];
    const limErr = checkFactLimitError(map, prevW, nextW, this.maxBaseFacts);
    if (limErr) {
      return err(limErr);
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
    c.nextSkolemId = this.nextSkolemId;
    c.maxBaseFacts = this.maxBaseFacts;
    c.version = this.version;
    return c;
  }

  private internSkolem(term: FTerm): Val {
    const k = ftermKey(term);
    const brand = JSON.stringify([lineageOf(this), k]);
    const prev = this.skolemIds.get(k);
    if (prev !== undefined) {
      return this.skolemVals.get(prev) ?? vSkolem(prev, brand);
    }
    const id = this.nextSkolemId++;
    const val = vSkolem(id, brand);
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

  /** Purely monotone positive fixpoint operator `T_P(negBlocked)` with acyclic congruence-bridge closure. */
  private positiveFixpoint(
    baseKeys: ReadonlySet<string>,
    negBlocked: ReadonlySet<string>,
    atomsByKey: Map<string, GroundAtom>,
    groundedByKey: Map<string, GroundRuleInstance>,
    negOracle?: NegOracle,
    ruleFilter?: (r: DatalogRule) => boolean,
    loSkolems?: readonly FTerm[],
    maxRounds = 1024
  ): PositiveStepResult {
    const activeEntries = this.rules
      .map((r, i) => [i, r] as const)
      .filter(([, r]) => !ruleFilter || ruleFilter(r));
    const reach = new Set(
      [...baseKeys].flatMap((k) => {
        const rel = atomsByKey.get(k)?.rel;
        return rel === undefined ? [] : [rel];
      })
    );
    const isAct = (r: DatalogRule) =>
      r.body.every((g) => g.tag !== "pos" || reach.has(g.goal.rel));
    for (let grow = true; grow; ) {
      grow = false;
      for (const [, r] of activeEntries) {
        if (r.head && !reach.has(r.head.rel) && isAct(r)) {
          reach.add(r.head.rel);
          grow = true;
        }
      }
    }
    const liveRules = activeEntries.map(([, r]) => r).filter(isAct);
    const hasActiveEgd = liveRules.some((r) => r.egdEq !== undefined);
    const hasNoNegation = !liveRules.some((r) =>
      r.body.some((g) => g.tag === "neg")
    );
    const intensionalRels = new Set(
      liveRules.flatMap((r) =>
        r.body.some(isOpaqueGoal)
          ? r.body.flatMap((g) => (g.tag === "pos" ? [g.goal.rel] : []))
          : []
      )
    );
    const s = mkScratch(atomsByKey, baseKeys, hasNoNegation);
    const [posIndex, indexedKeys] = [createPosIndex(), new Set<string>()];
    syncIndexDelta(s.derived, s.atoms, posIndex, indexedKeys, new Map());
    let prevDeltaByRel = new Map<string, GroundAtom[]>();
    let [prevCongEqCount, hadDeferred, hadPromotion, egdNegTainted] = [
      0,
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
        proofs: s.proofs,
        ...o,
      };
    };
    const hasExists = activeEntries.some(([, r]) => r.existsVars?.length);
    if (hasActiveEgd && hasExists && loSkolems?.length) {
      s.cong.registerAll(loSkolems);
    }
    const failBudget = (m: string) =>
      ret(false, { egdConflict: "budget", steering: err(m) });
    for (let round = 0; round < maxRounds; round++) {
      let [changed, roundPromoted] = [false, false];
      let deferredSchemaErr: Outcome<never, string> | undefined;
      const [nextDelta, pendingEgds] = [
        new Map<string, GroundAtom[]>(),
        [] as PendingEgd[],
      ];
      const deltaMap =
        round > 0 && !hadDeferred && !hadPromotion && prevCongEqCount === 0
          ? prevDeltaByRel
          : undefined;
      const [matchCong, skCong, posSkCong] = [
        s.cong.eqs.length > 0 ? s.cong.clone() : s.cong,
        hasExists ? s.cong.clone() : s.cong,
        hasExists ? s.posState?.cong.clone() : undefined,
      ];
      const posOpt =
        egdNegTainted && s.posState?.cong.eqs.length
          ? {
              cong: s.posState.cong.clone(),
              negTainted: s.negTainted,
              posKeys: [...s.posState.posKeys],
            }
          : undefined;
      const [deferFull, deferPos]: [FTerm[], FTerm[]] = [[], []];
      const egdPrem = { negKeys: [...s.egdNeg], posKeys: [...s.egdPos] };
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
          posOpt
        );
        if (mr.steering !== undefined) {
          return ret(false, { steering: mr.steering });
        }
        for (const m of mr.states) {
          const mT =
            m.negKeys.length > 0 ||
            m.posKeys.some((pk) => s.negTainted.has(pk));
          if (rule.egdEq) {
            const [lv, rv] = rule.egdEq.map((a) => resolveArg(a, m.env));
            if (lv && rv) {
              pushPendingEgd(pendingEgds, lv, rv, m.posKeys, m.negKeys, mT);
            }
          }
          if (!rule.head) {
            continue;
          }
          const envEx = new Map(m.env);
          let usedCongSk = false;
          if (rule.existsVars?.length) {
            const usePos = !(hasNoNegation || mT) && posSkCong !== undefined;
            const sk = instantiateExistsVars(
              rule.existsVars,
              envEx,
              skCong,
              rule.id,
              this.ruleUidAt(ruleIdx, rule),
              hasNoNegation || mT ? true : (posSkCong ?? false),
              toTerm,
              (t) => this.internSkolem(t),
              usePos ? deferPos : deferFull
            );
            if (!sk.ok) {
              return ret(false);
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
          if (fit.tag === "reject") {
            if (fit.fast) {
              return ret(false, { steering: fit.err });
            }
            deferredSchemaErr ??= fit.err;
            hadDeferred = true;
            continue;
          }
          const egdUse =
            fit.egd === "full" ||
            (usedCongSk && (s.posState === undefined || mT))
              ? "full"
              : usedCongSk || fit.egd === "pos"
                ? "pos"
                : "none";
          const rec = recordDerivedAtom(
            rule.id,
            rule.head.rel,
            headArgs,
            m.posKeys,
            m.negKeys,
            mT,
            egdUse,
            egdNegTainted,
            s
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
        intensionalRels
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
      syncIndexDelta(s.derived, s.atoms, posIndex, indexedKeys, nextDelta);
      [prevDeltaByRel, prevCongEqCount, hadPromotion] = [
        nextDelta,
        s.cong.eqs.length,
        roundPromoted,
      ];
      if (!changed) {
        const f = finalizeStepOutcome(
          s,
          this.schemas,
          toTerm,
          deferredSchemaErr,
          hasNoNegation
        );
        return ret(f.converged, {
          deferredSchemaErr: f.deferred,
          egdConflict: f.egdConflict,
          steering: f.steering,
        });
      }
    }
    return ret(false);
  }

  /** Computes the exact 3-valued Well-Founded Semantics `(lo, hi)` via Option A stratified alternation. */
  evaluateWFS(maxAlternations = 128): WfsSnapshot {
    const active = new Map<string, GroundAtom>();
    for (const [k, w] of this.baseFacts) {
      const a = w > 0n ? this.atomTable.get(k) : undefined;
      if (a) {
        active.set(k, a);
      }
    }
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

  /** Expands queried extensional `pos` atoms via `materializeCongruenceBridges` when opaque `when`/`bind` query goals are present. */
  expandQueryPosAtoms(
    goals: readonly BodyGoal[],
    snap: WfsSnapshot
  ): Outcome<readonly GroundAtom[], string> {
    const pick = (ks: Iterable<string>, m: ReadonlyMap<string, GroundAtom>) =>
      [...ks].flatMap((k) => (m.has(k) ? [m.get(k) as GroundAtom] : []));
    const base = pick(snap.loKeys, snap.atomsByKey);
    const qRels = new Set(
      goals.flatMap((g) => (g.tag === "pos" ? [g.goal.rel] : []))
    );
    const qKeys =
      snap.cong.eqs.length > 0 && qRels.size > 0 && goals.some(isOpaqueGoal)
        ? [...snap.loKeys].filter((k) =>
            qRels.has(snap.atomsByKey.get(k)?.rel ?? "")
          )
        : [];
    if (qKeys.length === 0) {
      return ok(base);
    }
    const s = mkScratch(snap.atomsByKey, qKeys, true, snap.cong.clone(), [
      ...(snap.egdVals ?? []),
    ]);
    for (let r = 0; r < 16; r++) {
      const br = materializeCongruenceBridges(
        s,
        this.valToTerm,
        undefined,
        false,
        qRels
      );
      if (br.hasCycle || br.overflow || s.derived.size - qKeys.length > 4096) {
        return err("Query congruence expansion exceeded limit");
      }
      if (!br.changed) {
        return ok([
          ...base.filter((a) => !qRels.has(a.rel)),
          ...pick(s.derived, s.atoms),
        ]);
      }
    }
    return err("Query congruence expansion exceeded limit");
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
