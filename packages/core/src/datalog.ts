/**
 * Three-valued Well-Founded Semantics (WFS) Datalog+- engine with:
 * - CALM Z-set base fact storage and monotone/non-monotone classification
 * - Van Gelder alternating fixpoint `(lo, hi)` over 4-valued `Bel` (`T | F | U | C`)
 * - Sound non-convergence & steering-signal propagation (`converged: false` -> `BEL_U`, no cert)
 * - Existential `exists` Skolem chase & monotone EGD congruence-bridge closure
 *   (grounded `$egd_cong` bridges for verified `WfsCert`, rigid-conflict `BEL_C`).
 */
import {
  buildWfsCert,
  buildWhyExplanation,
  dedupQueryEnvs,
  materializeCongruenceBridges,
  syncIndexDelta,
} from "./datalog-cert.ts";
import {
  atomKey,
  createPosIndex,
  type DatalogRule,
  type GroundAtom,
  type GroundRuleInstance,
  matchBody,
  matchRuleBody,
  type RelGoal,
  resolveArg,
  type WfsProofRecord,
  type WfsRoundSnapshot,
  type WfsSnapshot,
} from "./datalog-ir.ts";
import {
  assertEgdValEq,
  checkEgdStructuralConflict,
  checkRowFitsCong,
  findPeerSchemaViolation,
} from "./datalog-schema.ts";
import { err, type Outcome, ok } from "./effect.ts";
import {
  CongruenceEngine,
  type FTerm,
  ftConst,
  ftermKey,
} from "./euf-chase.ts";
import {
  BEL_C,
  BEL_F,
  BEL_T,
  BEL_U,
  type Bel,
  fitsRow,
  getSkolemBrand,
  type Schema,
  type Val,
  vSkolem,
} from "./value.ts";
import { type ZSet, zWeight } from "./zset.ts";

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
  makeDeferredFilter,
  matchBody,
  type RelGoal,
  resolveArg,
  type WfsCert,
  type WfsProofRecord,
  type WfsRoundSnapshot,
  type WfsSnapshot,
  type WhyExplanation,
} from "./datalog-ir.ts";

let nextEngineLineage = 1;
let nextRuleUid = 1;
const ENGINE_LINEAGES = new WeakMap<DatalogEngine, string>();
const freshRuleUid = (): number => nextRuleUid++;
const lineageOf = (db: DatalogEngine): string => {
  const id = ENGINE_LINEAGES.get(db);
  if (id !== undefined) {
    return id;
  }
  const fresh = `e${nextEngineLineage++}`;
  ENGINE_LINEAGES.set(db, fresh);
  return fresh;
};

const addKeys = (dst: Set<string>, src: readonly string[]): void => {
  for (const k of src) {
    dst.add(k);
  }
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
    if (this.maxBaseFacts !== undefined) {
      const lim = this.maxBaseFacts;
      let over = -1;
      if (prevW === 0n && nextW !== 0n && map.size >= lim) {
        over = map.size;
      } else if (prevW < 0n && nextW > 0n && map.size > lim) {
        const active = [...map.values()].filter((w) => w > 0n).length;
        if (active >= lim) {
          over = active;
        }
      }
      if (over >= 0) {
        return err(
          `Database fact count (${over + 1}) exceeds configured maxFacts limit (${lim}).`
        );
      }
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
    if (zWeight(this.baseFacts, k) === 0n) {
      return;
    }
    (this.baseFacts as Map<string, bigint>).delete(k);
    this.atomTable.delete(k);
    this.version += 1;
  }

  addRule(rule: DatalogRule): void {
    this.rules.push(rule);
    this.ruleUids.push([rule, freshRuleUid()]);
    this.version += 1;
  }

  private ruleUidAt(idx: number, rule: DatalogRule): number {
    const e = this.ruleUids[idx];
    if (e?.[0] === rule) {
      return e[1];
    }
    const uid = freshRuleUid();
    this.ruleUids[idx] = [rule, uid];
    return uid;
  }

  /** CALM monotonicity classification: monotone iff zero negative goals and zero EGD conflict rules. */
  isCalmMonotone(): boolean {
    return this.rules.every(
      (r) => r.egdEq === undefined && r.body.every((g) => g.tag !== "neg")
    );
  }

  clone(): DatalogEngine {
    const copy = new DatalogEngine();
    const cp = <K, V>(s: ReadonlyMap<K, V>, d: Map<K, V>) => {
      for (const [k, v] of s) {
        d.set(k, v);
      }
    };
    cp(this.schemas, copy.schemas);
    copy.baseFacts = new Map(this.baseFacts);
    cp(this.atomTable, copy.atomTable);
    this.rules.forEach((r, i) => {
      copy.rules.push(r);
      copy.ruleUids.push([r, this.ruleUidAt(i, r)]);
    });
    ENGINE_LINEAGES.set(copy, lineageOf(this));
    copy.nextSkolemId = this.nextSkolemId;
    cp(this.skolemIds, copy.skolemIds);
    cp(this.skolemTerms, copy.skolemTerms);
    cp(this.skolemVals, copy.skolemVals);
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
    this.skolemIds.set(k, id);
    this.skolemTerms.set(id, term);
    const val = vSkolem(id, brand);
    this.skolemVals.set(id, val);
    return val;
  }

  valToTerm = (v: Val): FTerm => {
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

  /** Purely monotone positive fixpoint operator `T_P(negBlocked)` with congruence-bridge closure. */
  private positiveFixpoint(
    baseKeys: ReadonlySet<string>,
    negBlocked: ReadonlySet<string>,
    atomsByKey: Map<string, GroundAtom>,
    groundedByKey: Map<string, GroundRuleInstance>,
    maxRounds = 1024
  ) {
    const cong = new CongruenceEngine();
    const derived = new Set<string>(baseKeys);
    const proofs = new Map<string, WfsProofRecord>();
    const egdPos = new Set<string>();
    const egdNeg = new Set<string>();
    const egdVals: Val[] = [];
    const hasNoNegation = this.rules.every((r) =>
      r.body.every((g) => g.tag !== "neg")
    );
    const hasEgdRules = this.rules.some((r) => r.egdEq !== undefined);
    const posIndex = createPosIndex();
    const indexedKeys = new Set<string>();
    syncIndexDelta(derived, atomsByKey, posIndex, indexedKeys, new Map());
    let prevDeltaByRel = new Map<string, GroundAtom[]>();
    let prevCongEqCount = 0;
    let hadDeferred = false;
    const mkStep = (
      converged: boolean,
      steering?: Outcome<never, string>,
      deferredSchemaErr?: Outcome<never, string>,
      egdConflict: "ok" | "conflict" | "budget" = "ok"
    ) => ({
      cong,
      converged,
      deferredSchemaErr,
      derived,
      egdConflict,
      proofs,
      steering,
    });
    const toTerm = this.valToTerm;
    for (let round = 0; round < maxRounds; round++) {
      let changed = false;
      let deferredSchemaErr: Outcome<never, string> | undefined;
      const nextDeltaByRel = new Map<string, GroundAtom[]>();
      const deltaMap =
        round > 0 &&
        !hadDeferred &&
        cong.eqs.length === 0 &&
        prevCongEqCount === 0
          ? prevDeltaByRel
          : undefined;

      for (let ruleIdx = 0; ruleIdx < this.rules.length; ruleIdx++) {
        const rule = this.rules[ruleIdx] as DatalogRule;
        const matchRes = matchRuleBody(
          rule.body,
          posIndex,
          negBlocked,
          cong,
          this.valToTerm,
          { posKeys: [...egdPos], negKeys: [...egdNeg] },
          cong.eqs.length === 0 ? deltaMap : undefined
        );
        if (matchRes.steering !== undefined) {
          return mkStep(false, matchRes.steering);
        }
        for (const m of matchRes.states) {
          if (rule.egdEq !== undefined) {
            const lv = resolveArg(rule.egdEq[0], m.env);
            const rv = resolveArg(rule.egdEq[1], m.env);
            if (lv !== undefined && rv !== undefined) {
              const eqRes = assertEgdValEq(cong, egdVals, lv, rv, toTerm);
              if (eqRes === "overflow") {
                return mkStep(
                  false,
                  err("EGD structural closure exceeded round limit"),
                  undefined,
                  "budget"
                );
              }
              if (eqRes === "changed") {
                addKeys(egdPos, m.posKeys);
                addKeys(egdNeg, m.negKeys);
                changed = true;
              }
            }
          }
          if (rule.head === undefined) {
            continue;
          }
          const envWithExists = new Map(m.env);
          let usedCongSkolem = false;
          if (rule.existsVars !== undefined && rule.existsVars.length > 0) {
            const reuseCongruent = hasNoNegation;
            const bodyTerms = [...m.env.entries()]
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([, v]) => this.valToTerm(v));
            const uid = this.ruleUidAt(ruleIdx, rule);
            for (const ev of rule.existsVars) {
              const sk = cong.inventSkolem(
                JSON.stringify([uid, ev]),
                bodyTerms,
                8,
                reuseCongruent
              );
              if (sk === undefined) {
                return mkStep(false);
              }
              if (
                sk.tag === "skolem" &&
                sk.args.some(
                  (sa, idx) =>
                    ftermKey(sa) !== ftermKey(bodyTerms[idx] as FTerm)
                )
              ) {
                usedCongSkolem = true;
              }
              envWithExists.set(ev, this.internSkolem(sk));
            }
          }
          const rawHead = rule.head.args.map((a) =>
            resolveArg(a, envWithExists)
          );
          if (rawHead.some((v) => v === undefined)) {
            continue;
          }
          const headArgs = rawHead as Val[];
          const cols = this.schemas.get(rule.head.rel);
          let usedCongSchema = false;
          if (cols !== undefined) {
            const fit = checkRowFitsCong(headArgs, cols, cong, egdVals, toTerm);
            if (fit === "fail" || fit === "defer") {
              const e = err(
                `Rule "${rule.id}" derived row that does not fit schema for relation "${rule.head.rel}"`
              );
              if (hasNoNegation && !hasEgdRules) {
                return mkStep(false, e);
              }
              deferredSchemaErr ??= e;
              hadDeferred = true;
              continue;
            }
            usedCongSchema = fit === "cong";
          }
          const hk = atomKey(rule.head.rel, headArgs);
          if (!atomsByKey.has(hk)) {
            atomsByKey.set(hk, { rel: rule.head.rel, args: headArgs });
          }
          const needsEgd = usedCongSkolem || usedCongSchema;
          const posBody = needsEgd
            ? [...new Set([...m.posKeys, ...egdPos])]
            : m.posKeys;
          const negBody = needsEgd
            ? [...new Set([...m.negKeys, ...egdNeg])]
            : m.negKeys;
          const gKey = JSON.stringify([rule.id, hk, posBody, negBody]);
          if (!groundedByKey.has(gKey)) {
            groundedByKey.set(gKey, {
              head: hk,
              negBody,
              posBody,
              ruleId: rule.id,
            });
          }
          if (!derived.has(hk)) {
            derived.add(hk);
            proofs.set(hk, {
              groundKey: gKey,
              negKeys: negBody,
              posKeys: posBody,
              ruleId: rule.id,
            });
            changed = true;
          }
        }
      }

      const bridge = materializeCongruenceBridges(
        cong,
        derived,
        atomsByKey,
        groundedByKey,
        proofs,
        egdPos,
        egdNeg,
        egdVals,
        this.valToTerm,
        this.schemas
      );
      if (bridge.changed) {
        changed = true;
      }
      if (bridge.schemaErr !== undefined) {
        deferredSchemaErr ??= err(bridge.schemaErr);
        hadDeferred = true;
      }
      syncIndexDelta(
        derived,
        atomsByKey,
        posIndex,
        indexedKeys,
        nextDeltaByRel
      );
      prevDeltaByRel = nextDeltaByRel;
      prevCongEqCount = cong.eqs.length;
      if (!changed) {
        const egdConflict = checkEgdStructuralConflict(cong, egdVals, toTerm);
        if (egdConflict === "budget") {
          return mkStep(false, err("EGD unification budget exceeded"));
        }
        const peerErr = findPeerSchemaViolation(
          derived,
          atomsByKey,
          this.schemas,
          cong,
          egdVals,
          toTerm
        );
        const stepErr =
          deferredSchemaErr ?? (peerErr ? err(peerErr) : undefined);
        return stepErr !== undefined &&
          hasNoNegation &&
          egdConflict !== "conflict"
          ? mkStep(false, stepErr, undefined, egdConflict)
          : mkStep(true, undefined, stepErr, egdConflict);
      }
    }
    return mkStep(false);
  }

  /** Computes the exact 3-valued Well-Founded Semantics `(lo, hi)` via alternating fixpoint. */
  evaluateWFS(maxAlternations = 128): WfsSnapshot {
    const baseKeys = new Set<string>();
    const activeAtoms = new Map<string, GroundAtom>();
    for (const [k, w] of this.baseFacts) {
      if (w > 0n) {
        baseKeys.add(k);
        const a = this.atomTable.get(k);
        if (a) {
          activeAtoms.set(k, a);
        }
      }
    }
    const atomsByKey = new Map(activeAtoms);
    const groundedByKey = new Map<string, GroundRuleInstance>();
    let [lo, hi] = [new Set<string>(), new Set<string>()];
    let lastCong = new CongruenceEngine();
    let lastLoConflict = false;
    let lastProofs = new Map<string, WfsProofRecord>();
    const rounds: WfsRoundSnapshot[] = [];
    let converged = false;
    let steering: Outcome<never, string> | undefined;

    const runStep = (
      neg: ReadonlySet<string>,
      atoms: Map<string, GroundAtom>
    ) => this.positiveFixpoint(baseKeys, neg, atoms, groundedByKey);
    for (let iter = 0; iter < maxAlternations; iter++) {
      const hiAtoms = new Map(activeAtoms);
      const hiStep = runStep(lo, hiAtoms);
      if (hiStep.steering !== undefined || !hiStep.converged) {
        steering = hiStep.steering;
        break;
      }
      const loAtoms = new Map(activeAtoms);
      const loStep = runStep(hiStep.derived, loAtoms);
      if (loStep.steering !== undefined || !loStep.converged) {
        steering = loStep.steering;
        break;
      }
      for (const [k, a] of [...loAtoms, ...hiAtoms]) {
        if (!atomsByKey.has(k)) {
          atomsByKey.set(k, a);
        }
      }
      const [nextLo, nextHi] = [loStep.derived, hiStep.derived];
      rounds.push({ hi: nextHi, lo: nextLo, proofs: loStep.proofs });
      lastProofs = loStep.proofs;
      lastCong = loStep.cong;
      lastLoConflict = loStep.egdConflict === "conflict";
      const done =
        nextLo.size === lo.size &&
        nextHi.size === hi.size &&
        [...nextLo].every((k) => lo.has(k)) &&
        [...nextHi].every((k) => hi.has(k));
      [lo, hi] = [nextLo, nextHi];
      if (done) {
        steering = lastLoConflict
          ? undefined
          : (loStep.deferredSchemaErr ?? hiStep.deferredSchemaErr);
        converged = steering === undefined;
        break;
      }
    }
    const inconsistent = converged && lastLoConflict;
    return {
      atomsByKey,
      baseKeys,
      cong: lastCong,
      converged,
      groundedByKey,
      hiKeys: hi,
      inconsistent,
      loKeys: lo,
      proofs: lastProofs,
      rounds,
      ruleUids: this.rules.map((r, i) => this.ruleUidAt(i, r)),
      ...(steering === undefined ? {} : { steering }),
    };
  }

  /** Query a goal's epistemic `Bel` truth status under WFS (`BEL_C` on EGD conflict, `BEL_U` on non-convergence). */
  truthOf(rel: string, args: readonly Val[], snap = this.evaluateWFS()): Bel {
    if (snap.inconsistent) {
      return BEL_C;
    }
    if (!snap.converged || snap.steering !== undefined) {
      return BEL_U;
    }
    const k = atomKey(rel, args);
    return snap.loKeys.has(k) && snap.hiKeys.has(k)
      ? BEL_T
      : snap.hiKeys.has(k)
        ? BEL_U
        : BEL_F;
  }

  /** Query all certainly-true (`BEL_T`) bindings for a relation goal. */
  query(
    goal: RelGoal,
    snap = this.evaluateWFS()
  ): readonly ReadonlyMap<string, Val>[] {
    if (snap.inconsistent || !snap.converged || snap.steering !== undefined) {
      return [];
    }
    const trueAtoms = [...snap.loKeys]
      .map((k) => snap.atomsByKey.get(k))
      .filter((a): a is GroundAtom => a !== undefined);
    const res = matchBody(
      [{ tag: "pos", goal }],
      trueAtoms,
      snap.hiKeys,
      snap.cong,
      this.valToTerm
    );
    return res.steering === undefined ? dedupQueryEnvs(res.states) : [];
  }

  /** Causal `why` explanation for true, false, undecided, or inconsistent atoms. */
  why(rel: string, args: readonly Val[], snap = this.evaluateWFS()) {
    return buildWhyExplanation(rel, args, snap);
  }

  /** Emits an indexed De Bruijn `WfsCert` for any converged, consistent, hole-free `BEL_T` atom. */
  emitWfsCert(rel: string, args: readonly Val[], snap = this.evaluateWFS()) {
    return buildWfsCert(rel, args, snap);
  }
}
