/**
 * Stratified, positive-seeded, acyclic-`hiCong` WFS+EGD alternation and congruence-bridge
 * materialization (Option A — verified in `.lion/proofs/kernel-v2/StratifiedEgdWfs.lean`).
 */
import {
  collectTaintedValOrigins,
  collectUntaintedValKeys,
} from "./datalog-cert.ts";
import {
  atomKey,
  buildCycleOracle,
  buildKeepSelfUnknown,
  buildNegOracle,
  collectLoSkolems,
  copyMissing,
  type GroundAtom,
  type GroundRuleInstance,
  isSubsetModuloCong,
  type NegOracle,
  sameCong,
  sameSet,
} from "./datalog-egd.ts";
import type {
  DatalogRule,
  PositiveStepResult,
  SafePreNeg,
  StepScratch,
  WfsRoundSnapshot,
  WfsSnapshot,
} from "./datalog-ir.ts";
import {
  computeEgdStratification,
  concreteCompoundPeers,
  hasBadVal,
  mkWfsRound,
  probeDeadRelConflict,
} from "./datalog-peers.ts";
import { checkRowFitsCong } from "./datalog-schema.ts";
import { err, type Outcome } from "./effect.ts";
import { CongruenceEngine, type FTerm } from "./euf-chase.ts";
import { type Schema, type Val, valEq, valKey } from "./value.ts";

export { computeEgdStratification } from "./datalog-peers.ts";

export interface HiKeepFromLo {
  readonly cong: CongruenceEngine;
  readonly skolems?: readonly FTerm[];
  readonly vals: readonly Val[];
}

const EMPTY_PASS = {
  changed: false,
  hasCycle: false,
  overflow: false,
  promoted: false,
  schemaErr: undefined as string | undefined,
};

/** Materializes ground `$egd_cong` bridges over an acyclic EGD congruence closure, failing closed on cycles. */
export const materializeCongruenceBridges = (
  s: StepScratch,
  valToTerm: (v: Val) => FTerm,
  schemas?: ReadonlyMap<string, readonly Schema[]>,
  egdNegTainted?: boolean,
  hiKeepFromLo?: HiKeepFromLo
) => {
  if (s.cong.eqs.length === 0) {
    return EMPTY_PASS;
  }
  if (buildCycleOracle(s.cong, s.egdVals, valToTerm).hasCycles) {
    return { ...EMPTY_PASS, hasCycle: true };
  }
  const posCheck =
    egdNegTainted && s.posState?.cong.eqs.length
      ? s.posState.cong.clone()
      : undefined;
  let untaintedValKeys: Set<string> | undefined;
  const isUntaintedVal = (vk: string): boolean => {
    if (s.negTainted.size === 0 && !egdNegTainted) {
      return true;
    }
    untaintedValKeys ??= collectUntaintedValKeys(s, valToTerm);
    return untaintedValKeys.has(vk);
  };
  const activeVals = new Map<string, Val>();
  const trackVal = (v: Val): void => {
    const vk = valKey(v);
    if (!activeVals.has(vk)) {
      activeVals.set(vk, v);
      s.cong.register(valToTerm(v), false);
    }
  };
  const allowed: (readonly [string, GroundAtom])[] = [];
  for (const ak of s.derived) {
    const a = s.atoms.get(ak);
    if (a) {
      allowed.push([ak, a]);
      a.args.forEach(trackVal);
    }
  }
  s.egdVals.forEach(trackVal);
  s.cong.flushCongruence();
  const keepSelfUnknown =
    hiKeepFromLo !== undefined &&
    hiKeepFromLo.cong.eqs.length > 0 &&
    egdNegTainted
      ? buildKeepSelfUnknown(hiKeepFromLo.cong, hiKeepFromLo.vals, valToTerm)
      : undefined;
  const cp = concreteCompoundPeers(
    activeVals.values(),
    s.cong,
    s.egdVals,
    valToTerm,
    keepSelfUnknown
  );
  if (cp.hasCycle || cp.overflow) {
    return { ...EMPTY_PASS, hasCycle: cp.hasCycle, overflow: cp.overflow };
  }
  cp.normVals.forEach(trackVal);
  cp.peers.forEach(trackVal);
  s.cong.flushCongruence();
  if (posCheck) {
    for (const v of activeVals.values()) {
      posCheck.register(valToTerm(v), false);
    }
    posCheck.flushCongruence();
  }
  const repOf = (v: Val) => s.cong.find(s.cong.register(valToTerm(v)));
  const classes = new Map<string, Map<string, Val>>();
  for (const [vk, v] of activeVals) {
    const rep = repOf(v);
    const bucket = classes.get(rep) ?? new Map<string, Val>();
    classes.set(rep, bucket);
    bucket.set(vk, v);
  }
  const initTainted = new Set(s.negTainted);
  let tOrig: Map<string, string> | undefined;
  let [changed, promoted] = [false, false];
  let schemaErr: string | undefined;
  for (const [ak, a] of allowed) {
    const cols = schemas?.get(a.rel);
    for (let i = 0; i < a.args.length; i++) {
      const curVal = a.args[i] as Val;
      const peers = classes.get(repOf(curVal));
      if (!peers || peers.size <= 1) {
        continue;
      }
      for (const [altKey, altVal] of peers) {
        if (valEq(curVal, altVal)) {
          continue;
        }
        const nextArgs = a.args.map((v, j) => (j === i ? altVal : v));
        const fitsIn = (c: CongruenceEngine, vs: readonly Val[]): boolean =>
          !cols ||
          ["ok", "cong"].includes(
            checkRowFitsCong(nextArgs, cols, c, vs, valToTerm, false)
          );
        if (!fitsIn(s.cong, s.egdVals)) {
          schemaErr ??= `Rule "$egd_cong" derived row that does not fit schema for relation "${a.rel}"`;
          continue;
        }
        const hk = atomKey(a.rel, nextArgs);
        const isNew = !s.derived.has(hk);
        if (!(isNew || s.negTainted.has(hk))) {
          continue;
        }
        const akUntainted = !s.negTainted.has(ak);
        const altUntainted = isUntaintedVal(altKey);
        const posOnlyEq =
          posCheck !== undefined &&
          s.posState !== undefined &&
          akUntainted &&
          posCheck.areEqual(valToTerm(curVal), valToTerm(altVal)) &&
          fitsIn(posCheck, s.posState.vals);
        const bridgeUntainted =
          akUntainted && (!egdNegTainted || posOnlyEq) && altUntainted;
        if (!(isNew || bridgeUntainted)) {
          continue;
        }
        if (isNew) {
          if (!bridgeUntainted) {
            s.negTainted.add(hk);
          }
        } else {
          s.negTainted.delete(hk);
          promoted = true;
        }
        const usePosPrem =
          bridgeUntainted && posOnlyEq && s.posState !== undefined;
        let taintedWit: string | undefined;
        if (!altUntainted) {
          tOrig ??= collectTaintedValOrigins(
            initTainted,
            s.atoms,
            cp.peersBySrc
          );
          taintedWit = tOrig.get(altKey);
        }
        const posKeys = [
          ...new Set([
            ak,
            ...(usePosPrem ? s.posState.posKeys : s.egdPos),
            ...(taintedWit ? [taintedWit] : []),
          ]),
        ];
        const negKeys = usePosPrem ? [] : [...s.egdNeg];
        const ruleId = "$egd_cong";
        const gKey = JSON.stringify([ruleId, hk, posKeys, negKeys]);
        if (!s.atoms.has(hk)) {
          s.atoms.set(hk, { rel: a.rel, args: nextArgs });
        }
        if (!s.grounded.has(gKey)) {
          s.grounded.set(gKey, {
            head: hk,
            negBody: negKeys,
            posBody: posKeys,
            ruleId,
          });
        }
        s.derived.add(hk);
        s.proofs.set(hk, { groundKey: gKey, negKeys, posKeys, ruleId });
        changed = true;
      }
    }
  }
  return { changed, hasCycle: false, overflow: false, promoted, schemaErr };
};

type RunPassMode = "plain" | "pre" | "seed";

/** Runs Option A WFS+EGD evaluation: plain WFS, falling back to lower-strata prefix (`pre`) and safe/positive seed (`seed`), failing closed on cyclic `hiCong`. */
export const runWfsAlternation = (
  baseKeys: ReadonlySet<string>,
  activeAtoms: ReadonlyMap<string, GroundAtom>,
  rules: readonly DatalogRule[],
  schemas: ReadonlyMap<string, readonly Schema[]>,
  ruleUids: readonly number[],
  maxAlternations: number,
  valToTerm: (v: Val) => FTerm,
  runStep: (
    negBlocked: ReadonlySet<string>,
    atomsByKey: Map<string, GroundAtom>,
    groundedByKey: Map<string, GroundRuleInstance>,
    negOracle: NegOracle,
    ruleFilter?: (r: DatalogRule) => boolean,
    hiKeepFromLo?: HiKeepFromLo
  ) => PositiveStepResult
): WfsSnapshot => {
  const emptyCong = new CongruenceEngine();
  const cloneCong = (c?: CongruenceEngine) =>
    c?.eqs.length ? c.clone() : emptyCong;
  const runPass = (
    mode: RunPassMode
  ): WfsSnapshot & { readonly retry?: RunPassMode } => {
    const atomsByKey = new Map(activeAtoms);
    const groundedByKey = new Map<string, GroundRuleInstance>();
    const negAtoms = new Map<string, GroundAtom>();
    const rounds: WfsRoundSnapshot[] = [];
    let [lo, hi] = [new Set<string>(), new Set<string>()];
    let [lastLoAtoms, lastHiAtoms] = [
      new Map(activeAtoms),
      new Map(activeAtoms),
    ];
    let lastLoStep: PositiveStepResult | undefined;
    let lastHiStep: PositiveStepResult | undefined;
    const snap = (o: {
      converged?: boolean;
      hi?: ReadonlySet<string>;
      inconsistent?: boolean;
      lastHi?: PositiveStepResult | undefined;
      lastLo?: PositiveStepResult | undefined;
      lo?: ReadonlySet<string>;
      retry?: RunPassMode | undefined;
      steering?: Outcome<never, string> | undefined;
    }): WfsSnapshot & { readonly retry?: RunPassMode } => ({
      atomsByKey,
      baseKeys,
      cong: o.lastLo?.cong ?? emptyCong,
      converged: o.converged ?? false,
      egdNeg: o.lastLo?.egdNeg ?? [],
      egdPos: o.lastLo?.egdPos ?? [],
      groundedByKey,
      hiCong: o.lastHi?.cong ?? emptyCong,
      hiEgdNeg: o.lastHi?.egdNeg ?? [],
      hiEgdPos: o.lastHi?.egdPos ?? [],
      hiKeys: o.hi ?? hi,
      inconsistent: o.inconsistent ?? false,
      loKeys: o.lo ?? lo,
      negAtoms,
      proofs: o.lastLo?.proofs ?? new Map(),
      rounds,
      ruleUids,
      ...(o.steering === undefined ? {} : { steering: o.steering }),
      ...(o.retry ? { retry: o.retry } : {}),
    });
    const conflictSnap = (
      step: PositiveStepResult,
      atoms: Map<string, GroundAtom>
    ) => {
      copyMissing(atoms, atomsByKey);
      return snap({
        converged: true,
        hi: step.derived,
        inconsistent: true,
        lastHi: step,
        lastLo: step,
        lo: step.derived,
      });
    };
    const runWith = (
      blocked: ReadonlySet<string>,
      oAtoms: Map<string, GroundAtom>,
      oCong?: CongruenceEngine,
      ruleFilter?: (r: DatalogRule) => boolean,
      safePreNeg?: SafePreNeg,
      hiKeepFromLo?: HiKeepFromLo
    ) => {
      const atoms = new Map(activeAtoms);
      const oracle: NegOracle = {
        ...buildNegOracle(blocked, oAtoms, cloneCong(oCong), negAtoms),
        ...(safePreNeg ? { safePreNeg } : {}),
      };
      return [
        runStep(
          blocked,
          atoms,
          groundedByKey,
          oracle,
          ruleFilter,
          hiKeepFromLo
        ),
        atoms,
      ] as const;
    };
    let pendingSeed: PositiveStepResult | undefined;
    let pendingPreRounds: WfsRoundSnapshot[] = [];
    let stratPreRels: ReadonlySet<string> = new Set();
    if (mode !== "plain") {
      const { preRels } = computeEgdStratification(rules, activeAtoms, schemas);
      stratPreRels = preRels;
      let preHi: ReadonlySet<string> = new Set();
      let preLo = new Set<string>();
      let preLoAtoms = new Map(activeAtoms);
      let preLoStep: PositiveStepResult | undefined;
      if (preRels.size > 0) {
        const preFilter = (r: DatalogRule) =>
          r.egdEq === undefined &&
          r.head !== undefined &&
          preRels.has(r.head.rel);
        let [pLo, pHi] = [new Set<string>(), new Set<string>()];
        let pLoAtoms = new Map(activeAtoms);
        const pRounds: WfsRoundSnapshot[] = [];
        let pConv = false;
        for (let iter = 0; iter < maxAlternations; iter++) {
          const [pHiStep, pHiAtoms] = runWith(
            pLo,
            pLoAtoms,
            undefined,
            preFilter
          );
          if (pHiStep.steering !== undefined || !pHiStep.converged) {
            return snap({ steering: pHiStep.steering });
          }
          const [pLoStep, nextPLoAtoms] = runWith(
            pHiStep.derived,
            pHiAtoms,
            undefined,
            preFilter
          );
          if (pLoStep.steering !== undefined || !pLoStep.converged) {
            return snap({ steering: pLoStep.steering });
          }
          copyMissing(nextPLoAtoms, atomsByKey);
          copyMissing(pHiAtoms, atomsByKey);
          pRounds.push(
            mkWfsRound(
              pHiStep.derived,
              pLoStep.derived,
              pLoStep,
              pHiStep,
              emptyCong
            )
          );
          const done =
            sameSet(pLoStep.derived, pLo) && sameSet(pHiStep.derived, pHi);
          [pLo, pHi, pLoAtoms, preLoStep] = [
            pLoStep.derived,
            pHiStep.derived,
            nextPLoAtoms,
            pLoStep,
          ];
          if (done) {
            const stErr =
              pLoStep.deferredSchemaErr ?? pHiStep.deferredSchemaErr;
            if (stErr !== undefined) {
              return snap({ steering: stErr });
            }
            pConv = true;
            break;
          }
        }
        if (!pConv) {
          return snap({});
        }
        pendingPreRounds = pRounds.slice(0, -1);
        [preHi, preLo, preLoAtoms] = [pHi, pLo, pLoAtoms];
      }
      if (mode === "pre") {
        if (preLo.size > 0) {
          [lo, lastLoAtoms, lastLoStep] = [preLo, preLoAtoms, preLoStep];
        }
      } else {
        const [seedStep, seedAtoms] = runWith(
          new Set(),
          new Map(activeAtoms),
          undefined,
          undefined,
          { hiPre: preHi, preRels }
        );
        if (seedStep.hasCycle || seedStep.egdConflict === "conflict") {
          return conflictSnap(seedStep, seedAtoms);
        }
        if (seedStep.steering !== undefined || !seedStep.converged) {
          return snap({ lastLo: seedStep, steering: seedStep.steering });
        }
        const deadHit = probeDeadRelConflict(
          rules,
          baseKeys,
          activeAtoms,
          seedStep,
          preHi,
          preRels,
          emptyCong,
          runStep
        );
        if (deadHit !== undefined) {
          return conflictSnap(deadHit[0], deadHit[1]);
        }
        copyMissing(seedAtoms, atomsByKey);
        if (
          seedStep.cong.eqs.length > 0 ||
          !sameSet(seedStep.derived, baseKeys)
        ) {
          pendingSeed = seedStep;
        }
        [lo, lastLoAtoms, lastLoStep] = [seedStep.derived, seedAtoms, seedStep];
      }
    }
    const nextMode: RunPassMode | undefined =
      mode === "plain" ? "pre" : mode === "pre" ? "seed" : undefined;
    const retryOrStop = (st?: Outcome<never, string>) =>
      snap({
        lastHi: lastHiStep,
        lastLo: lastLoStep,
        retry: nextMode,
        steering: nextMode ? undefined : st,
      });
    let steering: Outcome<never, string> | undefined;
    let [converged, inconsistent] = [false, false];
    for (let iter = 0; iter < maxAlternations; iter++) {
      const [hiStep, hiAtoms] = runWith(
        lo,
        lastLoAtoms,
        lastLoStep?.cong,
        undefined,
        undefined,
        {
          cong: lastLoStep?.cong ?? emptyCong,
          skolems: collectLoSkolems(lo, lastLoAtoms, valToTerm),
          vals: lastLoStep?.egdVals ?? [],
        }
      );
      if (hiStep.hasCycle) {
        return retryOrStop();
      }
      if (hiStep.steering !== undefined || !hiStep.converged) {
        if (hiStep.egdConflict === "budget" && nextMode !== undefined) {
          return retryOrStop();
        }
        steering = hiStep.steering;
        break;
      }
      if (pendingPreRounds.length > 0) {
        const hiNonPre = [...hiStep.derived].filter((k) => {
          const atom = hiAtoms.get(k) ?? atomsByKey.get(k);
          return (
            atom === undefined ||
            !stratPreRels.has(atom.rel) ||
            atom.args.some(hasBadVal)
          );
        });
        for (const prd of pendingPreRounds) {
          rounds.push({ ...prd, hi: new Set([...prd.hi, ...hiNonPre]) });
        }
        pendingPreRounds = [];
      }
      if (pendingSeed !== undefined) {
        rounds.push(
          mkWfsRound(
            hiStep.derived,
            pendingSeed.derived,
            pendingSeed,
            hiStep,
            emptyCong
          )
        );
        pendingSeed = undefined;
      }
      const [loStep, loAtoms] = runWith(hiStep.derived, hiAtoms, hiStep.cong);
      if (loStep.hasCycle || loStep.egdConflict === "conflict") {
        if (nextMode !== undefined) {
          return retryOrStop();
        }
        copyMissing(loAtoms, atomsByKey);
        copyMissing(hiAtoms, atomsByKey);
        const nextLo = new Set([...lo, ...loStep.derived]);
        rounds.push(
          mkWfsRound(hiStep.derived, nextLo, loStep, hiStep, emptyCong)
        );
        [lastLoStep, lastHiStep, lo, hi] = [
          loStep,
          hiStep,
          nextLo,
          hiStep.derived,
        ];
        [converged, inconsistent] = [true, true];
        break;
      }
      if (loStep.steering !== undefined || !loStep.converged) {
        steering = loStep.steering;
        break;
      }
      if (
        nextMode !== undefined &&
        [...loStep.derived].some((k) => !hiStep.derived.has(k))
      ) {
        return retryOrStop();
      }
      const sub = (
        sk: ReadonlySet<string>,
        sa: ReadonlyMap<string, GroundAtom>,
        pk: ReadonlySet<string>,
        pa: ReadonlyMap<string, GroundAtom>,
        pc: CongruenceEngine
      ) => isSubsetModuloCong(sk, sa, pk, pa, pc, valToTerm);
      if (
        !(
          sub(loStep.derived, loAtoms, hiStep.derived, hiAtoms, hiStep.cong) &&
          sub(lo, lastLoAtoms, loStep.derived, loAtoms, loStep.cong) &&
          (lastHiStep === undefined ||
            sub(hiStep.derived, hiAtoms, hi, lastHiAtoms, lastHiStep.cong))
        )
      ) {
        return retryOrStop(
          err("WFS monotonicity violated under EGD congruence")
        );
      }
      copyMissing(loAtoms, atomsByKey);
      copyMissing(hiAtoms, atomsByKey);
      rounds.push(
        mkWfsRound(hiStep.derived, loStep.derived, loStep, hiStep, emptyCong)
      );
      const done =
        sameCong(loStep.cong, lastLoStep?.cong ?? emptyCong) &&
        sameCong(hiStep.cong, lastHiStep?.cong ?? emptyCong) &&
        sameSet(loStep.derived, lo) &&
        sameSet(hiStep.derived, hi);
      [lastLoStep, lastHiStep, lastLoAtoms, lastHiAtoms, lo, hi] = [
        loStep,
        hiStep,
        loAtoms,
        hiAtoms,
        loStep.derived,
        hiStep.derived,
      ];
      if (done) {
        steering = loStep.deferredSchemaErr ?? hiStep.deferredSchemaErr;
        converged = steering === undefined;
        break;
      }
    }
    return snap({
      converged,
      inconsistent,
      lastHi: lastHiStep,
      lastLo: lastLoStep,
      steering,
    });
  };
  let res = runPass("plain");
  while (res.retry !== undefined) {
    res = runPass(res.retry);
  }
  return res;
};
