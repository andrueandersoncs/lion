/**
 * Three-valued Well-Founded Semantics (WFS) Datalog+- engine with:
 * - CALM Z-set base fact storage and monotone/non-monotone classification
 * - Van Gelder alternating fixpoint `(lo, hi)` over 4-valued `Bel` (`T | F | U | C`)
 * - Sound non-convergence & steering-signal propagation (`converged: false` -> `BEL_U`, no cert)
 * - Existential `exists` Skolem chase & monotone EGD congruence-bridge closure
 *   (grounded `$egd_cong` bridges for verified `WfsCert`, rigid-conflict `BEL_C`).
 */
import { buildWfsCert, buildWhyExplanation } from "./datalog-cert.ts";
import {
  atomKey,
  type DatalogRule,
  type GroundAtom,
  type GroundRuleInstance,
  matchBody,
  type RelGoal,
  resolveArg,
  type WfsCert,
  type WfsProofRecord,
  type WfsRoundSnapshot,
  type WfsSnapshot,
  type WhyExplanation,
} from "./datalog-ir.ts";
import { type Outcome, ok } from "./effect.ts";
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
  type Schema,
  type Val,
  valEq,
  valKey,
  vUnknown,
} from "./value.ts";
import { type ZSet, zAdd, zSingle, zWeight, zZero } from "./zset.ts";

export * from "./datalog-ir.ts";

export class DatalogEngine {
  readonly schemas = new Map<string, readonly Schema[]>();
  baseFacts: ZSet<string> = zZero();
  private readonly atomTable = new Map<string, GroundAtom>();
  readonly rules: DatalogRule[] = [];
  private readonly skolemIds = new Map<string, number>();
  private nextSkolemId = 1;
  private readonly skolemTerms = new Map<number, FTerm>();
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
      return {
        tag: "err",
        error: `Row does not fit schema for relation "${rel}"`,
      };
    }
    const k = atomKey(rel, args);
    this.atomTable.set(k, { rel, args });
    this.baseFacts = zAdd(this.baseFacts, zSingle(k, weight));
    this.version += 1;
    return ok(true);
  }

  retractFact(rel: string, args: readonly Val[]): void {
    const k = atomKey(rel, args);
    const w = zWeight(this.baseFacts, k);
    if (w !== 0n) {
      this.baseFacts = zAdd(this.baseFacts, zSingle(k, -w));
      this.version += 1;
    }
  }

  addRule(rule: DatalogRule): void {
    this.rules.push(rule);
    this.version += 1;
  }

  /** CALM monotonicity classification: monotone iff zero negative goals. */
  isCalmMonotone(): boolean {
    return this.rules.every((r) => r.body.every((g) => g.tag !== "neg"));
  }

  clone(): DatalogEngine {
    const copy = new DatalogEngine();
    for (const [k, s] of this.schemas) {
      copy.schemas.set(k, s);
    }
    copy.baseFacts = new Map(this.baseFacts);
    for (const [k, a] of this.atomTable) {
      copy.atomTable.set(k, a);
    }
    copy.rules.push(...this.rules);
    for (const [k, id] of this.skolemIds) {
      copy.skolemIds.set(k, id);
    }
    copy.nextSkolemId = this.nextSkolemId;
    for (const [id, term] of this.skolemTerms) {
      copy.skolemTerms.set(id, term);
    }
    copy.version = this.version;
    return copy;
  }

  private internSkolem(term: FTerm): Val {
    const k = ftermKey(term);
    let id = this.skolemIds.get(k);
    if (id === undefined) {
      id = this.nextSkolemId;
      this.nextSkolemId += 1;
      this.skolemIds.set(k, id);
      this.skolemTerms.set(id, term);
    }
    return vUnknown(id);
  }

  valToTerm = (v: Val): FTerm => {
    if (v.tag === "unknown") {
      return this.skolemTerms.get(v.id) ?? ftConst(v);
    }
    return ftConst(v);
  };

  private activeBaseKeys(): Set<string> {
    const s = new Set<string>();
    for (const [k, w] of this.baseFacts) {
      if (w > 0n) {
        s.add(k);
      }
    }
    return s;
  }

  /**
   * Materializes explicit ground congruence-bridge rules `rel(..., v', ...) :- rel(..., v, ...), ...egdPremises`
   * when non-conflicting EGDs equate terms in `derived`, keeping `WfsCert` 100% closed under congruence!
   */
  private materializeCongruenceBridges(
    cong: CongruenceEngine,
    derived: Set<string>,
    atomsByKey: Map<string, GroundAtom>,
    groundedByKey: Map<string, GroundRuleInstance>,
    proofs: Map<string, WfsProofRecord>,
    egdPos: ReadonlySet<string>,
    egdNeg: ReadonlySet<string>,
    egdVals: readonly Val[]
  ): boolean {
    if (cong.eqs.length === 0 || cong.findRigidConflict() !== undefined) {
      return false;
    }
    // Collect active domain values (both atom args AND values directly equated by EGDs)
    const classes = new Map<string, Map<string, Val>>();
    const registerVal = (v: Val): void => {
      const tk = cong.register(this.valToTerm(v));
      const rep = cong.find(tk);
      let bucket = classes.get(rep);
      if (bucket === undefined) {
        bucket = new Map();
        classes.set(rep, bucket);
      }
      bucket.set(valKey(v), v);
    };
    for (const a of atomsByKey.values()) {
      for (const arg of a.args) {
        registerVal(arg);
      }
    }
    for (const ev of egdVals) {
      registerVal(ev);
    }
    let changed = false;
    const derivedKeys = [...derived];
    for (const ak of derivedKeys) {
      const a = atomsByKey.get(ak);
      if (a === undefined) {
        continue;
      }
      for (let i = 0; i < a.args.length; i++) {
        const curVal = a.args[i] as Val;
        const rep = cong.find(cong.register(this.valToTerm(curVal)));
        const peers = classes.get(rep);
        if (peers === undefined || peers.size <= 1) {
          continue;
        }
        for (const altVal of peers.values()) {
          if (valEq(curVal, altVal)) {
            continue;
          }
          const nextArgs = [...a.args];
          nextArgs[i] = altVal;
          const cols = this.schemas.get(a.rel);
          if (cols !== undefined && !fitsRow(nextArgs, cols)) {
            continue;
          }
          const hk = atomKey(a.rel, nextArgs);
          if (derived.has(hk)) {
            continue;
          }
          const posKeys = [ak];
          for (const ep of egdPos) {
            if (!posKeys.includes(ep)) {
              posKeys.push(ep);
            }
          }
          const negKeys = [...egdNeg];
          const gKey = `$egd_cong|${hk}|${posKeys.join(",")}|${negKeys.join(",")}`;
          atomsByKey.set(hk, { rel: a.rel, args: nextArgs });
          if (!groundedByKey.has(gKey)) {
            groundedByKey.set(gKey, {
              ruleId: "$egd_cong",
              head: hk,
              posBody: posKeys,
              negBody: negKeys,
            });
          }
          derived.add(hk);
          proofs.set(hk, {
            groundKey: gKey,
            ruleId: "$egd_cong",
            posKeys,
            negKeys,
          });
          changed = true;
        }
      }
    }
    return changed;
  }

  /** Purely monotone positive fixpoint operator `T_P(negBlocked)` with congruence-bridge closure. */
  private positiveFixpoint(
    baseKeys: ReadonlySet<string>,
    negBlocked: ReadonlySet<string>,
    atomsByKey: Map<string, GroundAtom>,
    groundedByKey: Map<string, GroundRuleInstance>,
    maxRounds = 1024
  ): {
    cong: CongruenceEngine;
    converged: boolean;
    derived: Set<string>;
    proofs: Map<string, WfsProofRecord>;
    steering?: Outcome<never, string>;
  } {
    const cong = new CongruenceEngine();
    const derived = new Set<string>(baseKeys);
    const proofs = new Map<string, WfsProofRecord>();
    const egdPos = new Set<string>();
    const egdNeg = new Set<string>();
    const egdVals: Val[] = [];

    for (let round = 0; round < maxRounds; round++) {
      let changed = false;
      const posAtoms: GroundAtom[] = [];
      for (const k of derived) {
        const a = atomsByKey.get(k);
        if (a !== undefined) {
          posAtoms.push(a);
        }
      }
      for (const rule of this.rules) {
        const matchRes = matchBody(
          rule.body,
          posAtoms,
          negBlocked,
          cong,
          this.valToTerm,
          { posKeys: [...egdPos], negKeys: [...egdNeg] }
        );
        if (matchRes.steering !== undefined) {
          return {
            cong,
            converged: false,
            derived,
            proofs,
            steering: matchRes.steering,
          };
        }
        for (const m of matchRes.states) {
          if (rule.egdEq !== undefined) {
            const lv = resolveArg(rule.egdEq[0], m.env);
            const rv = resolveArg(rule.egdEq[1], m.env);
            if (lv !== undefined && rv !== undefined) {
              const lt = this.valToTerm(lv);
              const rt = this.valToTerm(rv);
              if (!cong.areEqual(lt, rt)) {
                cong.assertEq(lt, rt);
                egdVals.push(lv, rv);
                for (const pk of m.posKeys) {
                  egdPos.add(pk);
                }
                for (const nk of m.negKeys) {
                  egdNeg.add(nk);
                }
                changed = true;
              }
            }
          }
          if (rule.head === undefined) {
            continue;
          }
          const envWithExists = new Map(m.env);
          let depthExceeded = false;
          if (rule.existsVars !== undefined && rule.existsVars.length > 0) {
            const bodyTerms = [...m.env.entries()]
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([, v]) => this.valToTerm(v));
            for (const ev of rule.existsVars) {
              const sk = cong.inventSkolem(`${rule.id}:${ev}`, bodyTerms);
              if (sk === undefined) {
                depthExceeded = true;
                break;
              }
              envWithExists.set(ev, this.internSkolem(sk));
            }
          }
          if (depthExceeded) {
            continue;
          }
          const headArgs: Val[] = [];
          let okHead = true;
          for (const a of rule.head.args) {
            const v = resolveArg(a, envWithExists);
            if (v === undefined) {
              okHead = false;
              break;
            }
            headArgs.push(v);
          }
          if (!okHead) {
            continue;
          }
          const cols = this.schemas.get(rule.head.rel);
          if (cols !== undefined && !fitsRow(headArgs, cols)) {
            continue;
          }
          const hk = atomKey(rule.head.rel, headArgs);
          atomsByKey.set(hk, { rel: rule.head.rel, args: headArgs });
          const gKey = `${rule.id}|${hk}|${m.posKeys.join(",")}|${m.negKeys.join(",")}`;
          if (!groundedByKey.has(gKey)) {
            groundedByKey.set(gKey, {
              ruleId: rule.id,
              head: hk,
              posBody: m.posKeys,
              negBody: m.negKeys,
            });
          }
          if (!derived.has(hk)) {
            derived.add(hk);
            proofs.set(hk, {
              groundKey: gKey,
              ruleId: rule.id,
              posKeys: m.posKeys,
              negKeys: m.negKeys,
            });
            changed = true;
          }
        }
      }

      if (
        this.materializeCongruenceBridges(
          cong,
          derived,
          atomsByKey,
          groundedByKey,
          proofs,
          egdPos,
          egdNeg,
          egdVals
        )
      ) {
        changed = true;
      }

      if (!changed) {
        return { cong, converged: true, derived, proofs };
      }
    }
    return { cong, converged: false, derived, proofs };
  }

  /** Computes the exact 3-valued Well-Founded Semantics `(lo, hi)` via alternating fixpoint. */
  evaluateWFS(maxAlternations = 128): WfsSnapshot {
    const baseKeys = this.activeBaseKeys();
    const atomsByKey = new Map<string, GroundAtom>(this.atomTable);
    const groundedByKey = new Map<string, GroundRuleInstance>();
    let lo = new Set<string>();
    let hi = new Set<string>();
    let lastCong = new CongruenceEngine();
    let lastProofs = new Map<string, WfsProofRecord>();
    const rounds: WfsRoundSnapshot[] = [];
    let converged = false;
    let steering: Outcome<never, string> | undefined;

    for (let iter = 0; iter < maxAlternations; iter++) {
      const hiStep = this.positiveFixpoint(
        baseKeys,
        lo,
        atomsByKey,
        groundedByKey
      );
      if (hiStep.steering !== undefined || !hiStep.converged) {
        steering = hiStep.steering;
        converged = false;
        break;
      }
      const nextHi = hiStep.derived;
      const loStep = this.positiveFixpoint(
        baseKeys,
        nextHi,
        atomsByKey,
        groundedByKey
      );
      if (loStep.steering !== undefined || !loStep.converged) {
        steering = loStep.steering;
        converged = false;
        break;
      }
      const nextLo = loStep.derived;
      rounds.push({ hi: nextHi, lo: nextLo, proofs: loStep.proofs });
      lastProofs = loStep.proofs;
      lastCong = loStep.cong;

      const sameLo =
        nextLo.size === lo.size && [...nextLo].every((k) => lo.has(k));
      const sameHi =
        nextHi.size === hi.size && [...nextHi].every((k) => hi.has(k));
      lo = nextLo;
      hi = nextHi;
      if (sameLo && sameHi) {
        converged = true;
        break;
      }
    }
    const inconsistent =
      converged && lastCong.findRigidConflict() !== undefined;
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
    const lo = snap.loKeys.has(k);
    const hi = snap.hiKeys.has(k);
    if (lo && hi) {
      return BEL_T;
    }
    if (!lo && hi) {
      return BEL_U;
    }
    return BEL_F;
  }

  /** Query all certainly-true (`BEL_T`) bindings for a relation goal. */
  query(
    goal: RelGoal,
    snap = this.evaluateWFS()
  ): readonly ReadonlyMap<string, Val>[] {
    if (snap.inconsistent || !snap.converged || snap.steering !== undefined) {
      return [];
    }
    const trueAtoms: GroundAtom[] = [];
    for (const k of snap.loKeys) {
      const a = snap.atomsByKey.get(k);
      if (a !== undefined) {
        trueAtoms.push(a);
      }
    }
    const res = matchBody(
      [{ tag: "pos", goal }],
      trueAtoms,
      snap.hiKeys,
      snap.cong,
      this.valToTerm
    );
    return res.steering === undefined ? res.states.map((m) => m.env) : [];
  }

  /** Causal `why` explanation for true, false, undecided, or inconsistent atoms. */
  why(
    rel: string,
    args: readonly Val[],
    snap = this.evaluateWFS()
  ): WhyExplanation {
    return buildWhyExplanation(rel, args, snap);
  }

  /** Emits an indexed De Bruijn `WfsCert` for any converged, consistent, hole-free `BEL_T` atom. */
  emitWfsCert(
    rel: string,
    args: readonly Val[],
    snap = this.evaluateWFS()
  ): WfsCert | undefined {
    return buildWfsCert(rel, args, snap);
  }
}
