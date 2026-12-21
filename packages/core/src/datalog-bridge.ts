/**
 * Stratified, positive-seeded, acyclic-`hiCong` WFS+EGD alternation and congruence-bridge
 * materialization (Option A — verified in `.lion/proofs/kernel-v2/StratifiedEgdWfs.lean`).
 */
import {
  buildWfsSnapshot,
  collectTaintedValOrigins,
  collectUntaintedValKeys,
} from "./datalog-cert.ts";
import {
  atomKey,
  buildCycleOracle,
  buildNegOracle,
  collectLoSkolems,
  compoundHeadArgs,
  copyMissing,
  type GroundAtom,
  type GroundRuleInstance,
  hasBadVal,
  hasUnknownVal,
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
  findDeadHeadRels,
  mkWfsRound,
  probeDeadRelConflict,
} from "./datalog-peers.ts";
import { checkRowFitsCong } from "./datalog-schema.ts";
import { err, type Outcome } from "./effect.ts";
import { CongruenceEngine, type FTerm } from "./euf-chase.ts";
import { containsHole, type Schema, type Val, valEq, valKey } from "./value.ts";

export { computeEgdStratification } from "./datalog-peers.ts";

const EMPTY_PASS = {
  changed: false,
  hasCycle: false,
  overflow: false,
  promoted: false,
  schemaErr: undefined as string | undefined,
};

/** Materializes two-mode ground/intensional `$egd_cong` bridges over an acyclic EGD congruence closure, failing closed on cycles or budget overflow. */
export const materializeCongruenceBridges = (
  s: StepScratch,
  valToTerm: (v: Val) => FTerm,
  schemas?: ReadonlyMap<string, readonly Schema[]>,
  egdNegTainted?: boolean,
  intensionalRels: ReadonlySet<string> = new Set()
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
    untaintedValKeys ??= collectUntaintedValKeys(s, valToTerm, intensionalRels);
    return untaintedValKeys.has(vk);
  };
  const [groundVals, fullVals, intensionalVals] = [
    new Map<string, Val>(),
    new Map<string, Val>(),
    new Map<string, Val>(),
  ];
  const trackIn = (dst: Map<string, Val>, v: Val): void => {
    const vk = valKey(v);
    if (!dst.has(vk)) {
      dst.set(vk, v);
      s.cong.register(valToTerm(v), false);
    }
  };
  const trackBoth = (v: Val): void => {
    trackIn(fullVals, v);
    if (!(containsHole(v) || (hasUnknownVal(v) && compoundHeadArgs(v)))) {
      trackIn(groundVals, v);
    }
  };
  const allowed: (readonly [string, GroundAtom])[] = [];
  for (const ak of s.derived) {
    const a = s.atoms.get(ak);
    if (a) {
      allowed.push([ak, a]);
      const isInt = intensionalRels.has(a.rel);
      for (const v of a.args) {
        trackBoth(v);
        if (isInt) {
          trackIn(intensionalVals, v);
        }
      }
    }
  }
  for (const v of s.egdVals) {
    trackBoth(v);
  }
  s.cong.flushCongruence();
  const cp = concreteCompoundPeers(
    fullVals.values(),
    s.cong,
    s.egdVals,
    valToTerm,
    intensionalVals.values()
  );
  if (cp.hasCycle || cp.overflow) {
    return { ...EMPTY_PASS, hasCycle: cp.hasCycle, overflow: cp.overflow };
  }
  for (const v of [...cp.groundNormVals, ...cp.groundPeers]) {
    trackBoth(v);
  }
  for (const v of [...cp.intNormVals, ...cp.intPeers]) {
    trackIn(fullVals, v);
  }
  s.cong.flushCongruence();
  if (posCheck) {
    for (const v of fullVals.values()) {
      posCheck.register(valToTerm(v), false);
    }
    posCheck.flushCongruence();
  }
  const repOf = (v: Val) => s.cong.find(s.cong.register(valToTerm(v)));
  const indexByRep = (src: ReadonlyMap<string, Val>) => {
    const out = new Map<string, Map<string, Val>>();
    for (const [vk, v] of src) {
      const rep = repOf(v);
      const b = out.get(rep) ?? new Map<string, Val>();
      out.set(rep, b.set(vk, v));
    }
    return out;
  };
  const groundClasses = indexByRep(groundVals);
  const fullClasses =
    intensionalVals.size > 0 ? indexByRep(fullVals) : groundClasses;
  const initTainted = new Set(s.negTainted);
  let tOrig: Map<string, string> | undefined;
  let [changed, promoted] = [false, false];
  let schemaErr: string | undefined;
  for (const [ak, a] of allowed) {
    const cols = schemas?.get(a.rel);
    const classes = intensionalRels.has(a.rel) ? fullClasses : groundClasses;
    for (let i = 0; i < a.args.length; i++) {
      const curVal = a.args[i] as Val;
      const peers = classes.get(repOf(curVal));
      if (!peers || peers.size === 0) {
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
        if (!altUntainted) {
          tOrig ??= collectTaintedValOrigins(
            initTainted,
            s.atoms,
            cp.peersBySrc
          );
        }
        const taintedWit = altUntainted ? undefined : tOrig?.get(altKey);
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
        s.atoms.set(hk, s.atoms.get(hk) ?? { rel: a.rel, args: nextArgs });
        s.grounded.set(
          gKey,
          s.grounded.get(gKey) ?? {
            head: hk,
            negBody: negKeys,
            posBody: posKeys,
            ruleId,
          }
        );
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
    loSkolems?: readonly FTerm[]
  ) => PositiveStepResult
): WfsSnapshot => {
  const emptyCong = new CongruenceEngine();
  const cloneCong = (c?: CongruenceEngine) =>
    c?.eqs.length ? c.clone() : emptyCong;
  const runPass = (
    mode: RunPassMode
  ): WfsSnapshot & { readonly retry?: RunPassMode } => {
    const [atomsByKey, groundedByKey, negAtoms, rounds] = [
      new Map(activeAtoms),
      new Map<string, GroundRuleInstance>(),
      new Map<string, GroundAtom>(),
      [] as WfsRoundSnapshot[],
    ];
    let [lo, hi] = [new Set<string>(), new Set<string>()];
    let [lastLoAtoms, lastHiAtoms] = [
      new Map(activeAtoms),
      new Map(activeAtoms),
    ];
    let lastLoStep: PositiveStepResult | undefined;
    let lastHiStep: PositiveStepResult | undefined;
    const snap = (
      o: Partial<Parameters<typeof buildWfsSnapshot<RunPassMode>>[1]>
    ) =>
      buildWfsSnapshot(
        {
          atomsByKey,
          baseKeys,
          emptyCong,
          groundedByKey,
          negAtoms,
          rounds,
          ruleUids,
        },
        { ...o, hi: o.hi ?? hi, lo: o.lo ?? lo }
      );
    const pushRd = (
      dst: WfsRoundSnapshot[],
      hs: PositiveStepResult,
      ls: PositiveStepResult,
      l: ReadonlySet<string> = ls.derived
    ) => dst.push(mkWfsRound(hs.derived, l, ls, hs, emptyCong));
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
      loSkolems?: readonly FTerm[]
    ) => {
      const atoms = new Map(activeAtoms);
      const oracle: NegOracle = {
        ...buildNegOracle(blocked, oAtoms, cloneCong(oCong), negAtoms),
        ...(safePreNeg ? { safePreNeg } : {}),
      };
      return [
        runStep(blocked, atoms, groundedByKey, oracle, ruleFilter, loSkolems),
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
          pushRd(pRounds, pHiStep, pLoStep);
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
        if ([...pHi].some((k) => atomsByKey.get(k)?.args.some(hasBadVal))) {
          stratPreRels = new Set();
        } else {
          const deadPre = findDeadHeadRels(
            rules,
            baseKeys,
            activeAtoms,
            pLo,
            stratPreRels
          );
          if (deadPre.length > 0) {
            stratPreRels = new Set([...stratPreRels, ...deadPre]);
          }
          pendingPreRounds = pRounds.slice(0, -1);
          [preHi, preLo, preLoAtoms] = [pHi, pLo, pLoAtoms];
        }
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
          { hiPre: preHi, preRels: stratPreRels }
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
          stratPreRels,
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
        collectLoSkolems(lo, lastLoAtoms, valToTerm)
      );
      if (
        hiStep.hasCycle ||
        (mode !== "plain" && hiStep.egdConflict === "conflict") ||
        ((hiStep.steering !== undefined || !hiStep.converged) &&
          hiStep.egdConflict === "budget" &&
          nextMode !== undefined)
      ) {
        return retryOrStop();
      }
      if (hiStep.steering !== undefined || !hiStep.converged) {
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
        pushRd(rounds, hiStep, pendingSeed);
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
        pushRd(rounds, hiStep, loStep, nextLo);
        [lastLoStep, lastHiStep, lo, hi, converged, inconsistent] = [
          loStep,
          hiStep,
          nextLo,
          hiStep.derived,
          true,
          true,
        ];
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
      const monoOk =
        sub(loStep.derived, loAtoms, hiStep.derived, hiAtoms, hiStep.cong) &&
        sub(lo, lastLoAtoms, loStep.derived, loAtoms, loStep.cong) &&
        (lastHiStep === undefined ||
          sub(hiStep.derived, hiAtoms, hi, lastHiAtoms, lastHiStep.cong));
      if (!monoOk) {
        return retryOrStop(
          err("WFS monotonicity violated under EGD congruence")
        );
      }
      copyMissing(loAtoms, atomsByKey);
      copyMissing(hiAtoms, atomsByKey);
      pushRd(rounds, hiStep, loStep);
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
