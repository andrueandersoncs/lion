/**
 * Stratified, positive-seeded, acyclic-`hiCong` WFS+EGD alternation and congruence-bridge
 * materialization (Option A — verified in `.lion/proofs/kernel-v2/StratifiedEgdWfs.lean`).
 */
import {
  makeWfsRound,
  recordDerivedAtom,
  type StepScratch,
} from "./datalog-cert.ts";
import {
  addAll,
  atomKey,
  buildCycleOracle,
  buildNegOracle,
  copyMissing,
  findCongruentAtomKey,
  findDeadHeadRels,
  type GroundAtom,
  type GroundRuleInstance,
  hasBadVal,
  type NegOracle,
  sameCong,
} from "./datalog-egd.ts";
import type {
  DatalogRule,
  HiLoCong,
  PositiveStepResult,
  SafePreNeg,
  WfsRoundSnapshot,
  WfsSnapshot,
} from "./datalog-ir.ts";
import {
  computeEgdStratification,
  concreteCompoundPeers,
} from "./datalog-peers.ts";
import { checkRowFitsCong } from "./datalog-schema.ts";
import { err, type Outcome } from "./effect.ts";
import { CongruenceEngine, type FTerm } from "./euf-chase.ts";
import { type Schema, type Val, valKey } from "./value.ts";

const EMPTY_PASS = {
  changed: false,
  hasCycle: false,
  overflow: false,
  promoted: false,
  schemaErr: undefined as string | undefined,
};

/** Materializes pure Mode-1 ground `$egd_cong` bridges over an acyclic EGD congruence closure, failing closed on cycles or budget overflow. */
export const materializeCongruenceBridges = (
  s: StepScratch,
  valToTerm: (v: Val) => FTerm,
  schemas?: ReadonlyMap<string, readonly Schema[]>,
  egdNegTainted?: boolean,
  isHi = false,
  deferredHiRules?: Map<string, GroundRuleInstance>
) => {
  if (s.cong.eqs.length === 0) {
    return EMPTY_PASS;
  }
  if (buildCycleOracle(s.cong, s.egdVals, valToTerm).hasCycles) {
    return { ...EMPTY_PASS, hasCycle: true };
  }
  const [allArgs, uAllArgs, allowed] = [
    new Map<string, Val>(),
    new Map<string, Val>(),
    [] as (readonly [string, GroundAtom])[],
  ];
  const needPosCheck = Boolean(egdNegTainted) || s.negTainted.size > 0;
  for (const ak of s.derived) {
    const a = s.atoms.get(ak);
    if (!a) {
      continue;
    }
    allowed.push([ak, a]);
    const untainted = needPosCheck && !s.negTainted.has(ak);
    for (const v of a.args) {
      const k = valKey(v);
      allArgs.set(k, allArgs.get(k) ?? v);
      if (untainted) {
        uAllArgs.set(k, uAllArgs.get(k) ?? v);
      }
    }
  }
  const cp = concreteCompoundPeers(
    allArgs.values(),
    s.cong,
    s.egdVals,
    valToTerm
  );
  if (cp.hasCycle || cp.overflow) {
    return { ...EMPTY_PASS, hasCycle: cp.hasCycle, overflow: cp.overflow };
  }
  const posState =
    needPosCheck && uAllArgs.size > 0
      ? egdNegTainted
        ? s.posState?.cong.eqs.length
          ? ([s.posState.cong.clone(), s.posState.vals] as const)
          : undefined
        : ([s.cong.clone(), s.egdVals] as const)
      : undefined;
  const posPeers =
    posState &&
    concreteCompoundPeers(
      uAllArgs.values(),
      posState[0],
      posState[1],
      valToTerm
    );
  const posPeerMap =
    posPeers && !(posPeers.hasCycle || posPeers.overflow)
      ? posPeers.groundPeersByVal
      : undefined;
  let [changed, promoted] = [false, false];
  let schemaErr: string | undefined;
  for (const [ak, a] of allowed) {
    const cols = schemas?.get(a.rel);
    const akUntainted = !s.negTainted.has(ak);
    for (let i = 0; i < a.args.length; i++) {
      const curKey = valKey(a.args[i] as Val);
      for (const altVal of cp.groundPeersByVal.get(curKey) ?? []) {
        const nextArgs = a.args.map((v, j) => (j === i ? altVal : v));
        const fitsIn = (c: CongruenceEngine, vs: readonly Val[]): boolean =>
          !cols ||
          ["ok", "cong"].includes(
            checkRowFitsCong(nextArgs, cols, c, vs, valToTerm)
          );
        const fitOk = fitsIn(s.cong, s.egdVals);
        if (!fitOk) {
          schemaErr ??= `Rule "$egd_cong" derived row that does not fit schema for relation "${a.rel}"`;
          if (!isHi) {
            continue;
          }
        }
        const hk = atomKey(a.rel, nextArgs);
        const isNew = !s.derived.has(hk);
        if (fitOk && !(isNew || s.negTainted.has(hk))) {
          continue;
        }
        const altKey = valKey(altVal);
        const posOnlyEq =
          fitOk &&
          akUntainted &&
          posState !== undefined &&
          Boolean(
            posPeerMap?.get(curKey)?.some((pv) => valKey(pv) === altKey)
          ) &&
          fitsIn(posState[0], posState[1]);
        const bridgeUntainted =
          fitOk && akUntainted && (!needPosCheck || posOnlyEq);
        if (fitOk && !(isNew || bridgeUntainted || s.deferredOnly.has(hk))) {
          continue;
        }
        const rec = recordDerivedAtom(
          "$egd_cong",
          a.rel,
          nextArgs,
          [ak],
          [],
          !bridgeUntainted,
          bridgeUntainted && egdNegTainted && posOnlyEq && s.posState
            ? "pos"
            : "full",
          Boolean(egdNegTainted),
          s,
          !fitOk,
          fitOk ? undefined : deferredHiRules
        );
        changed ||= rec !== "none";
        promoted ||= rec === "promoted";
      }
    }
  }
  return { changed, hasCycle: false, overflow: false, promoted, schemaErr };
};

type RunPassMode = "plain" | "pre" | "seed";

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((k) => b.has(k));
const isSubsetModuloCong = (
  subKeys: ReadonlySet<string>,
  subAtoms: ReadonlyMap<string, GroundAtom>,
  supKeys: ReadonlySet<string>,
  supAtoms: ReadonlyMap<string, GroundAtom>,
  supCong: CongruenceEngine,
  valToTerm: (v: Val) => FTerm
): boolean =>
  [...subKeys].every((k) => {
    const a = supKeys.has(k) ? undefined : subAtoms.get(k);
    return (
      supKeys.has(k) ||
      Boolean(
        a &&
          findCongruentAtomKey(
            a.rel,
            a.args,
            supKeys,
            supAtoms,
            supCong,
            valToTerm
          )
      )
    );
  });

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
    hiLoCong?: HiLoCong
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
    let [lo, hi, lastLoAtoms, lastHiAtoms] = [
      new Set<string>(),
      new Set<string>(),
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
      egdVals: o.lastLo?.egdVals ?? [],
      groundedByKey,
      hiCong: o.lastHi?.cong ?? emptyCong,
      hiEgdNeg: o.lastHi?.egdNeg ?? [],
      hiEgdPos: o.lastHi?.egdPos ?? [],
      hiKeys: o.hi ?? hi,
      hiOverApproxRules: o.lastHi?.overApproxGrounded ?? new Map(),
      inconsistent: o.inconsistent ?? false,
      loKeys: o.lo ?? lo,
      negAtoms,
      proofs: o.lastLo?.proofs ?? new Map(),
      rounds,
      ruleUids,
      ...(o.steering ? { steering: o.steering } : {}),
      ...(o.retry ? { retry: o.retry } : {}),
    });
    const conflictSnap = (
      s: PositiveStepResult,
      a: Map<string, GroundAtom>
    ) => {
      copyMissing(a, atomsByKey);
      return snap({
        converged: true,
        hi: s.derived,
        inconsistent: true,
        lastHi: s,
        lastLo: s,
        lo: s.derived,
      });
    };
    const runWith = (
      blocked: ReadonlySet<string>,
      oAtoms: Map<string, GroundAtom>,
      oCong?: CongruenceEngine,
      o: {
        filter?: (r: DatalogRule) => boolean;
        hiLoCong?: HiLoCong;
        safePreNeg?: SafePreNeg;
      } = {}
    ) => {
      const atoms = new Map(activeAtoms);
      const oracle: NegOracle = {
        ...buildNegOracle(blocked, oAtoms, cloneCong(oCong), negAtoms),
        ...(o.safePreNeg ? { safePreNeg: o.safePreNeg } : {}),
      };
      return [
        runStep(blocked, atoms, groundedByKey, oracle, o.filter, o.hiLoCong),
        atoms,
      ] as const;
    };
    let pendingSeed: PositiveStepResult | undefined;
    let pendingPreRounds: WfsRoundSnapshot[] = [];
    let stratPreRels: ReadonlySet<string> = new Set();
    if (mode !== "plain") {
      const { preRels } = computeEgdStratification(rules, activeAtoms, schemas);
      stratPreRels = preRels;
      let [preHi, preLo, preLoAtoms] = [
        new Set<string>() as ReadonlySet<string>,
        new Set<string>(),
        new Map(activeAtoms),
      ];
      let preLoStep: PositiveStepResult | undefined;
      const deadRels = (d: ReadonlySet<string>, k: ReadonlySet<string>) =>
        findDeadHeadRels(rules, baseKeys, activeAtoms, d, k);
      if (preRels.size > 0) {
        const preFilter = (r: DatalogRule) =>
          !r.egdEq && r.head !== undefined && preRels.has(r.head.rel);
        const runPre = (b: ReadonlySet<string>, a: Map<string, GroundAtom>) =>
          runWith(b, a, undefined, { filter: preFilter });
        let pConv = false;
        const pRounds: WfsRoundSnapshot[] = [];
        for (let iter = 0; iter < maxAlternations; iter++) {
          const [pHiStep, pHiAtoms] = runPre(preLo, preLoAtoms);
          if (pHiStep.steering || !pHiStep.converged) {
            return snap({ steering: pHiStep.steering });
          }
          const [pLoStep, nextPLoAtoms] = runPre(pHiStep.derived, pHiAtoms);
          if (pLoStep.steering || !pLoStep.converged) {
            return snap({ steering: pLoStep.steering });
          }
          copyMissing(nextPLoAtoms, atomsByKey);
          copyMissing(pHiAtoms, atomsByKey);
          pRounds.push(makeWfsRound(pHiStep, pLoStep));
          const done =
            sameSet(pLoStep.derived, preLo) && sameSet(pHiStep.derived, preHi);
          [preLo, preHi, preLoAtoms, preLoStep] = [
            pLoStep.derived,
            pHiStep.derived,
            nextPLoAtoms,
            pLoStep,
          ];
          if (done) {
            const stErr =
              pLoStep.deferredSchemaErr ?? pHiStep.deferredSchemaErr;
            if (stErr) {
              return snap({ steering: stErr });
            }
            pConv = true;
            break;
          }
        }
        if (!pConv) {
          return snap({});
        }
        if (
          [...preHi].some((k) => {
            const a = atomsByKey.get(k);
            return Boolean(
              a && stratPreRels.has(a.rel) && a.args.some(hasBadVal)
            );
          })
        ) {
          stratPreRels = new Set();
          [preHi, preLo, preLoAtoms] = [
            new Set(),
            new Set(),
            new Map(activeAtoms),
          ];
        } else {
          stratPreRels = new Set([
            ...stratPreRels,
            ...deadRels(preLo, stratPreRels),
          ]);
          pendingPreRounds = pRounds.slice(0, -1);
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
          { safePreNeg: { hiPre: preHi, preRels: stratPreRels } }
        );
        if (seedStep.hasCycle || seedStep.egdConflict === "conflict") {
          return conflictSnap(seedStep, seedAtoms);
        }
        if (seedStep.steering || !seedStep.converged) {
          return snap({ lastLo: seedStep, steering: seedStep.steering });
        }
        const probeRels = new Set(stratPreRels);
        for (let cur = seedStep; ; ) {
          const dead = deadRels(cur.derived, probeRels);
          if (dead.length === 0) {
            break;
          }
          addAll(probeRels, dead);
          const pAtoms = new Map(activeAtoms);
          const pStep = runStep(new Set(), pAtoms, new Map(), {
            ...buildNegOracle(new Set(), pAtoms, emptyCong),
            safePreNeg: { hiPre: preHi, preRels: probeRels },
          });
          if (pStep.hasCycle || pStep.egdConflict === "conflict") {
            return conflictSnap(pStep, pAtoms);
          }
          if (pStep.steering || !pStep.converged) {
            break;
          }
          cur = pStep;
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
    const mkHiLo = (noOverApprox?: boolean): HiLoCong => ({
      cong: cloneCong(lastLoStep?.cong),
      egdNeg: lastLoStep?.egdNeg ?? [],
      egdPos: lastLoStep?.egdPos ?? [],
      egdVals: lastLoStep?.egdVals ?? [],
      ...(noOverApprox ? { noOverApprox } : {}),
    });
    let steering: Outcome<never, string> | undefined;
    let [converged, inconsistent] = [false, false];
    for (let iter = 0; iter < maxAlternations; iter++) {
      const [hiStep, hiAtoms] = runWith(lo, lastLoAtoms, lastLoStep?.cong, {
        hiLoCong: mkHiLo(),
      });
      if (
        hiStep.hasCycle ||
        hiStep.hiHasUnresolvedBind ||
        (mode !== "plain" && hiStep.egdConflict === "conflict") ||
        ((hiStep.steering || !hiStep.converged) &&
          nextMode &&
          (hiStep.egdConflict === "budget" ||
            (hiStep.steering?.tag === "err" &&
              rules.some((r) => r.egdEq !== undefined))))
      ) {
        return retryOrStop();
      }
      if (hiStep.steering || !hiStep.converged) {
        steering = hiStep.steering;
        break;
      }
      if (pendingPreRounds.length > 0) {
        const hiNonPre = [...hiStep.derived].filter((k) => {
          const a = hiAtoms.get(k) ?? atomsByKey.get(k);
          return !(a && stratPreRels.has(a.rel)) || a.args.some(hasBadVal);
        });
        for (const prd of pendingPreRounds) {
          rounds.push({ ...prd, hi: new Set([...prd.hi, ...hiNonPre]) });
        }
        pendingPreRounds = [];
      }
      if (pendingSeed) {
        rounds.push(makeWfsRound(hiStep, pendingSeed));
        pendingSeed = undefined;
      }
      const [loStep, loAtoms] = runWith(hiStep.derived, hiAtoms, hiStep.cong);
      if (loStep.hasCycle || loStep.egdConflict === "conflict") {
        if (nextMode) {
          return retryOrStop();
        }
        copyMissing(loAtoms, atomsByKey);
        copyMissing(hiAtoms, atomsByKey);
        const nextLo = new Set([...lo, ...loStep.derived]);
        rounds.push(makeWfsRound(hiStep, loStep, nextLo));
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
      if (loStep.steering || !loStep.converged) {
        steering = loStep.steering;
        break;
      }
      if (nextMode && [...loStep.derived].some((k) => !hiStep.derived.has(k))) {
        return retryOrStop();
      }
      const sub = (
        sk: ReadonlySet<string>,
        sa: ReadonlyMap<string, GroundAtom>,
        p: PositiveStepResult,
        pa: ReadonlyMap<string, GroundAtom>
      ) => isSubsetModuloCong(sk, sa, p.derived, pa, p.cong, valToTerm);
      if (
        !(
          sub(loStep.derived, loAtoms, hiStep, hiAtoms) &&
          sub(lo, lastLoAtoms, loStep, loAtoms) &&
          (!lastHiStep || sub(hiStep.derived, hiAtoms, lastHiStep, lastHiAtoms))
        )
      ) {
        return retryOrStop(
          err("WFS monotonicity violated under EGD congruence")
        );
      }
      copyMissing(loAtoms, atomsByKey);
      copyMissing(hiAtoms, atomsByKey);
      rounds.push(makeWfsRound(hiStep, loStep));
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
        if (
          hiStep.egdConflict === "conflict" &&
          !loStep.deferredSchemaErr &&
          hiStep.deferredSchemaErr
        ) {
          return retryOrStop();
        }
        const hiExact =
          !loStep.deferredSchemaErr &&
          hiStep.deferredSchemaErr &&
          hiStep.usedOverApprox
            ? runStep(
                lo,
                new Map(activeAtoms),
                new Map(),
                buildNegOracle(lo, lastLoAtoms, cloneCong(lastLoStep?.cong)),
                undefined,
                mkHiLo(true)
              )
            : undefined;
        steering = hiExact
          ? (hiExact.steering ?? hiExact.deferredSchemaErr)
          : (loStep.deferredSchemaErr ?? hiStep.deferredSchemaErr);
        converged = steering === undefined && (hiExact?.converged ?? true);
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
