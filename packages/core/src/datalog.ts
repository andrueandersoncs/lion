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
  tag: "filter",
  freeVars,
  ...(sourceExpr === undefined ? {} : { sourceExpr }),
  evalFn: (env) => {
    const missing = freeVars.find((v) => !env.has(v));
    return missing === undefined ? fn(env) : wait(`unbound:${missing}`);
  },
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
    if (cols !== undefined && !fitsRow(args, cols)) {
      return err(`Row does not fit schema for relation "${rel}"`);
    }
    const k = atomKey(rel, args);
    const map = this.baseFacts as Map<string, bigint>;
    const prevW = map.get(k) ?? 0n;
    const nextW = prevW + weight;
    const limErr = checkFactLimitError(map, prevW, nextW, this.maxBaseFacts);
    if (limErr !== undefined) {
      return err(limErr);
    }
    if (nextW === 0n) {
      map.delete(k);
      this.atomTable.delete(k);
    } else {
      this.atomTable.set(k, { rel, args });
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

  /** CALM monotonicity classification: monotone iff zero negative goals and zero EGD conflict rules. */
  isCalmMonotone = (): boolean =>
    this.rules.every(
      (r) => r.egdEq === undefined && r.body.every((g) => g.tag !== "neg")
    );

  clone(): DatalogEngine {
    const copy = new DatalogEngine();
    copyMissing(this.schemas, copy.schemas);
    copyMissing(this.atomTable, copy.atomTable);
    copyMissing(this.skolemIds, copy.skolemIds);
    copyMissing(this.skolemTerms, copy.skolemTerms);
    copyMissing(this.skolemVals, copy.skolemVals);
    copy.baseFacts = new Map(this.baseFacts);
    for (let i = 0; i < this.rules.length; i++) {
      const r = this.rules[i] as DatalogRule;
      copy.rules.push(r);
      copy.ruleUids.push([r, this.ruleUidAt(i, r)]);
    }
    ENGINE_LINEAGES.set(copy, lineageOf(this));
    copy.nextSkolemId = this.nextSkolemId;
    copy.maxBaseFacts = this.maxBaseFacts;
    copy.version = this.version;
    return copy;
  }

  private internSkolem(term: FTerm): Val {
    const k = ftermKey(term);
    const brand = JSON.stringify([lineageOf(this), k]);
    let id = this.skolemIds.get(k);
    if (id !== undefined) {
      return this.skolemVals.get(id) ?? vSkolem(id, brand);
    }
    id = this.nextSkolemId++;
    const val = vSkolem(id, brand);
    this.skolemIds.set(k, id);
    this.skolemTerms.set(id, term);
    this.skolemVals.set(id, val);
    return val;
  }

  valToTerm = (v: Val): FTerm => {
    const ha = compoundHeadArgs(v);
    if (ha !== undefined) {
      return ftApp(ha[0], ha[1].map(this.valToTerm));
    }
    const brand = getSkolemBrand(v);
    const term =
      brand !== undefined && v.tag === "unknown"
        ? this.skolemTerms.get(v.id)
        : undefined;
    return term !== undefined &&
      JSON.stringify([lineageOf(this), ftermKey(term)]) === brand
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
      [...baseKeys]
        .map((k) => atomsByKey.get(k)?.rel)
        .filter((r): r is string => r !== undefined)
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
    const isOpaque = (g: BodyGoal) =>
      g.tag === "filter" || (g.tag === "compute" && !g.congruenceSafe);
    const intensionalRels = new Set(
      liveRules.flatMap((r) =>
        r.body.some(isOpaque)
          ? r.body.flatMap((g) => (g.tag === "pos" ? [g.goal.rel] : []))
          : []
      )
    );
    const s: StepScratch = {
      atoms: new Map(atomsByKey),
      cong: new CongruenceEngine(),
      derived: new Set(baseKeys),
      egdNeg: new Set(),
      egdPos: new Set(),
      egdValKeys: new Set(),
      egdVals: [],
      grounded: new Map(),
      negTainted: new Set(),
      posState: hasNoNegation
        ? undefined
        : {
            cong: new CongruenceEngine(),
            keys: new Set(),
            posKeys: new Set(),
            vals: [],
          },
      proofs: new Map(),
    };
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
    const commitAndReturn = (
      converged: boolean,
      steering?: Outcome<never, string>,
      deferredSchemaErr?: Outcome<never, string>,
      egdConflict: "ok" | "conflict" | "budget" = "ok",
      hasCycle = false
    ): PositiveStepResult => {
      copyMissing(s.atoms, atomsByKey);
      copyMissing(s.grounded, groundedByKey);
      return {
        cong: s.cong,
        converged,
        deferredSchemaErr,
        derived: s.derived,
        egdConflict,
        egdNeg: [...s.egdNeg],
        egdPos: [...s.egdPos],
        egdVals: s.egdVals,
        ...(hasCycle ? { hasCycle: true } : {}),
        proofs: s.proofs,
        steering,
      };
    };
    const hasExists = activeEntries.some(
      ([, r]) => (r.existsVars?.length ?? 0) > 0
    );
    if (hasActiveEgd && hasExists && loSkolems?.length) {
      s.cong.registerAll(loSkolems);
    }
    const failBudget = (msg: string) =>
      commitAndReturn(false, err(msg), undefined, "budget");
    for (let round = 0; round < maxRounds; round++) {
      let [changed, roundPromoted] = [false, false];
      let deferredSchemaErr: Outcome<never, string> | undefined;
      const [nextDeltaByRel, pendingEgds] = [
        new Map<string, GroundAtom[]>(),
        [] as PendingEgd[],
      ];
      const deltaMap =
        round > 0 && !hadDeferred && !hadPromotion && prevCongEqCount === 0
          ? prevDeltaByRel
          : undefined;
      const [matchCong, skolemCong, posSkolemCong] = [
        s.cong.eqs.length > 0 ? s.cong.clone() : s.cong,
        hasExists ? s.cong.clone() : s.cong,
        hasExists ? s.posState?.cong.clone() : undefined,
      ];
      const posMatchOpt =
        egdNegTainted && s.posState?.cong.eqs.length
          ? {
              cong: s.posState.cong.clone(),
              negTainted: s.negTainted,
              posKeys: [...s.posState.posKeys],
            }
          : undefined;
      const [deferFull, deferPos]: [FTerm[], FTerm[]] = [[], []];

      for (const [ruleIdx, rule] of activeEntries) {
        const matchRes = matchRuleBody(
          rule.body,
          posIndex,
          negBlocked,
          matchCong,
          toTerm,
          { posKeys: [...s.egdPos], negKeys: [...s.egdNeg] },
          s.cong.eqs.length === 0 ? deltaMap : undefined,
          negOracle,
          posMatchOpt
        );
        if (matchRes.steering !== undefined) {
          return commitAndReturn(false, matchRes.steering);
        }
        for (const m of matchRes.states) {
          const mTainted =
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
                m.negKeys,
                mTainted
              );
            }
          }
          if (!rule.head) {
            continue;
          }
          const envWithExists = new Map(m.env);
          let usedCongSkolem = false;
          if (rule.existsVars?.length) {
            const usePosSk =
              !(hasNoNegation || mTainted) && posSkolemCong !== undefined;
            const skRes = instantiateExistsVars(
              rule.existsVars,
              envWithExists,
              skolemCong,
              rule.id,
              this.ruleUidAt(ruleIdx, rule),
              hasNoNegation || mTainted ? true : (posSkolemCong ?? false),
              toTerm,
              (t) => this.internSkolem(t),
              usePosSk ? deferPos : deferFull
            );
            if (!skRes.ok) {
              return commitAndReturn(false);
            }
            usedCongSkolem = skRes.usedCong;
          }
          const headArgs = rule.head.args.map((a) =>
            resolveArg(a, envWithExists)
          );
          if (!headArgs.every((v): v is Val => v !== undefined)) {
            continue;
          }
          const fitRes = checkHeadSchemaFit(
            rule.id,
            rule.head.rel,
            headArgs,
            this.schemas.get(rule.head.rel),
            s,
            hasActiveEgd,
            mTainted,
            toTerm
          );
          if (fitRes.tag === "reject") {
            if (fitRes.fast) {
              return commitAndReturn(false, fitRes.err);
            }
            deferredSchemaErr ??= fitRes.err;
            hadDeferred = true;
            continue;
          }
          const egdUse =
            fitRes.egd === "full" ||
            (usedCongSkolem && (s.posState === undefined || mTainted))
              ? "full"
              : usedCongSkolem || fitRes.egd === "pos"
                ? "pos"
                : "none";
          const recRes = recordDerivedAtom(
            rule.id,
            rule.head.rel,
            headArgs,
            m.posKeys,
            m.negKeys,
            mTainted,
            egdUse,
            egdNegTainted,
            s
          );
          if (recRes !== "none") {
            changed = true;
            roundPromoted ||= recRes === "promoted";
          }
        }
      }

      if (deferFull.length + deferPos.length > 0) {
        s.cong.registerAll([...deferFull, ...deferPos]);
        if (s.posState !== undefined && deferPos.length > 0) {
          s.posState.cong.registerAll(deferPos);
        }
      }
      const eqApply = applyPendingEgds(pendingEgds, s, toTerm);
      if (eqApply.overflow) {
        return failBudget("EGD structural closure exceeded round limit");
      }
      changed ||= eqApply.changed;
      egdNegTainted ||= eqApply.tainted;
      const [earlyC, earlyV] = s.posState
        ? [s.posState.cong, s.posState.vals]
        : [s.cong, s.egdVals];
      if (
        earlyC.eqs.length > 0 &&
        checkEgdStructuralConflict(earlyC, earlyV, toTerm) === "conflict"
      ) {
        return commitAndReturn(true, undefined, undefined, "conflict");
      }
      const bridge = materializeCongruenceBridges(
        s,
        toTerm,
        this.schemas,
        egdNegTainted,
        intensionalRels
      );
      if (bridge.hasCycle || bridge.overflow) {
        return bridge.hasCycle
          ? commitAndReturn(false, undefined, undefined, "conflict", true)
          : failBudget("Congruence bridge expansion exceeded limit");
      }
      changed ||= bridge.changed;
      roundPromoted ||= bridge.promoted;
      if (bridge.schemaErr !== undefined) {
        deferredSchemaErr ??= err(bridge.schemaErr);
        hadDeferred = true;
      }
      syncIndexDelta(s.derived, s.atoms, posIndex, indexedKeys, nextDeltaByRel);
      [prevDeltaByRel, prevCongEqCount, hadPromotion] = [
        nextDeltaByRel,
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
        return commitAndReturn(
          f.converged,
          f.steering,
          f.deferred,
          f.egdConflict
        );
      }
    }
    return commitAndReturn(false);
  }

  /** Computes the exact 3-valued Well-Founded Semantics `(lo, hi)` via Option A stratified alternation. */
  evaluateWFS(maxAlternations = 128): WfsSnapshot {
    const [baseKeys, activeAtoms] = [
      new Set<string>(),
      new Map<string, GroundAtom>(),
    ];
    for (const [k, w] of this.baseFacts) {
      if (w > 0n) {
        baseKeys.add(k);
        const a = this.atomTable.get(k);
        if (a) {
          activeAtoms.set(k, a);
        }
      }
    }
    return runWfsAlternation(
      baseKeys,
      activeAtoms,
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
