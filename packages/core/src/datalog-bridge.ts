/** WFS congruence-bridge materialization and restart-seed alternation for `DatalogEngine`. */
import {
  collectTaintedValOrigins,
  collectUntaintedValKeys,
} from "./datalog-cert.ts";
import {
  atomKey,
  buildCycleOracle,
  buildNegOracle,
  type CycleOracle,
  collectMissingSeeds,
  compoundHeadArgs,
  copyMissing,
  type GroundAtom,
  type GroundRuleInstance,
  type NegOracle,
  sameCong,
} from "./datalog-egd.ts";
import type {
  PositiveStepResult,
  StepScratch,
  WfsRoundSnapshot,
  WfsSnapshot,
} from "./datalog-ir.ts";
import {
  concreteCompoundPeers,
  createWfsSeedTracker,
} from "./datalog-peers.ts";
import { buildConsistentSlices, makeSliceScratch } from "./datalog-replay.ts";
import { checkRowFitsCong } from "./datalog-schema.ts";
import { err, type Outcome } from "./effect.ts";
import { CongruenceEngine, type FTerm } from "./euf-chase.ts";
import { type Schema, type Val, valEq, valKey } from "./value.ts";

export interface HiBridgeSeeds {
  readonly baseClass?: ReadonlyMap<string, Val>;
  readonly baseVals?: ReadonlyMap<string, Val>;
  readonly classSeeds: ReadonlyMap<string, Val>;
  readonly suppressHeads?: ReadonlySet<string>;
  readonly valSeeds: ReadonlyMap<string, Val>;
}

const EMPTY_PASS = {
  changed: false,
  cyc: undefined as CycleOracle | undefined,
  normVals: [] as readonly Val[],
  overflow: false,
  promoted: false,
  schemaErr: undefined as string | undefined,
};

/** Materializes ground `$egd_cong` bridges, running consistent EGD sub-slices when `s.cong` has cycles. */
export const materializeCongruenceBridges = (
  rootScratch: StepScratch,
  valToTerm: (v: Val) => FTerm,
  schemas?: ReadonlyMap<string, readonly Schema[]>,
  rootSeeds?: HiBridgeSeeds,
  rootCyclicProd?: Set<string>,
  rootPrevCyc?: (v: Val) => boolean,
  rootEgdTainted?: boolean
) => {
  const runPass = (
    s: StepScratch,
    extraSeeds?: HiBridgeSeeds,
    cyclicSeedProduced?: Set<string>,
    prevCycleOracle?: (v: Val) => boolean,
    egdNegTainted?: boolean,
    allowAtom?: (ak: string) => boolean
  ) => {
    if (s.cong.eqs.length === 0) {
      return EMPTY_PASS;
    }
    for (const v of extraSeeds?.classSeeds.values() ?? []) {
      s.cong.register(valToTerm(v), false);
    }
    const posCheck =
      egdNegTainted && s.posState?.cong.eqs.length
        ? s.posState.cong.clone()
        : undefined;
    const hasHiSeeds =
      (extraSeeds?.classSeeds.size ?? 0) + (extraSeeds?.valSeeds.size ?? 0) > 0;
    let untaintedValKeys: Set<string> | undefined;
    const isUntaintedVal = (vk: string): boolean => {
      if (s.negTainted.size === 0 && !egdNegTainted && !hasHiSeeds) {
        return true;
      }
      untaintedValKeys ??= collectUntaintedValKeys(
        s,
        valToTerm,
        prevCycleOracle
      );
      return untaintedValKeys.has(vk);
    };
    const cyc = buildCycleOracle(s.cong, s.egdVals, valToTerm);
    const isCyclicVal = (v: Val): boolean =>
      cyc.valReachesCycle(v) || (prevCycleOracle?.(v) ?? false);
    const extraSeedKeys = new Set<string>([
      ...(extraSeeds?.classSeeds.keys() ?? []),
      ...(extraSeeds?.valSeeds.keys() ?? []),
    ]);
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
      const a = !allowAtom || allowAtom(ak) ? s.atoms.get(ak) : undefined;
      if (a) {
        allowed.push([ak, a]);
        a.args.forEach(trackVal);
      }
    }
    for (const v of s.egdVals) {
      if (compoundHeadArgs(v) === undefined || !isCyclicVal(v)) {
        trackVal(v);
      }
    }
    const baseVals = extraSeeds?.baseVals
      ? new Map([...activeVals, ...extraSeeds.baseVals])
      : undefined;
    extraSeeds?.valSeeds.forEach(trackVal);
    s.cong.flushCongruence();
    const runPeers = (
      vs: Iterable<Val>,
      cs?: ReadonlyMap<string, Val>,
      prod?: Set<string>
    ) =>
      concreteCompoundPeers(
        vs,
        s.cong,
        s.egdVals,
        valToTerm,
        cs?.size ? cs : undefined,
        prod,
        isCyclicVal
      );
    const cp = runPeers(
      activeVals.values(),
      extraSeeds?.classSeeds,
      cyclicSeedProduced
    );
    if (cp.overflow) {
      return { ...EMPTY_PASS, overflow: true };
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
    const initTainted = new Set(
      allowAtom ? [...s.negTainted].filter(allowAtom) : s.negTainted
    );
    let tOrig: Map<string, string> | undefined;
    let nonPrefixReach: Set<string> | undefined;
    let changed = false;
    let promoted = false;
    let schemaErr: string | undefined;
    for (const [ak, a] of allowed) {
      const cols = schemas?.get(a.rel);
      for (let i = 0; i < a.args.length; i++) {
        const curVal = a.args[i] as Val;
        const curKey = valKey(curVal);
        const peers = classes.get(repOf(curVal));
        if (!peers || peers.size <= 1) {
          continue;
        }
        const directPeers = cp.peersBySrc.get(curKey);
        for (const [altKey, altVal] of peers) {
          if (valEq(curVal, altVal)) {
            continue;
          }
          const isCompound = compoundHeadArgs(altVal) !== undefined;
          const viaDirect =
            extraSeedKeys.has(altKey) || (directPeers?.has(altKey) ?? false);
          if (isCompound && !viaDirect && isCyclicVal(altVal)) {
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
          if (s.suppressHeads?.has(hk) || !(isNew || s.negTainted.has(hk))) {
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
            for (const nv of viaDirect
              ? (cp.usedNormsByPeer.get(`${curKey}\0${altKey}`) ?? [])
              : isCompound
                ? [altVal]
                : []) {
              if (!isCyclicVal(nv)) {
                s.bridged.set(valKey(nv), nv);
              }
            }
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
          let skipGround =
            Boolean(baseVals) &&
            isCompound &&
            isCyclicVal(altVal) &&
            !(
              directPeers?.has(altKey) ||
              extraSeeds?.baseClass?.has(altKey) ||
              extraSeeds?.baseVals?.has(altKey)
            );
          if (!skipGround && baseVals && !taintedWit) {
            if (!nonPrefixReach) {
              const np = runPeers(baseVals.values(), extraSeeds?.baseClass);
              if (np.overflow) {
                return { ...EMPTY_PASS, overflow: true };
              }
              nonPrefixReach = new Set([
                ...baseVals.keys(),
                ...np.normVals.map(valKey),
                ...np.peers.map(valKey),
              ]);
            }
            skipGround = !nonPrefixReach.has(altKey);
          }
          if (!(skipGround || s.grounded.has(gKey))) {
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
    return {
      changed,
      cyc,
      normVals: cp.normVals,
      overflow: false,
      promoted,
      schemaErr,
    };
  };
  const main = runPass(
    rootScratch,
    rootSeeds,
    rootCyclicProd,
    rootPrevCyc,
    rootEgdTainted
  );
  if (
    main.overflow ||
    !main.cyc?.hasCycles ||
    (rootScratch.egdEdges?.length ?? 0) === 0
  ) {
    return { ...main, uncoveredCrossCycle: false };
  }
  const slOut = buildConsistentSlices(rootScratch, valToTerm, main.cyc);
  const over = { ...EMPTY_PASS, overflow: true, uncoveredCrossCycle: false };
  if (slOut.overflow) {
    return over;
  }
  let { changed, promoted, schemaErr } = main;
  const normMap = new Map(main.normVals.map((v) => [valKey(v), v]));
  for (const sl of slOut.slices) {
    const sr = runPass(
      makeSliceScratch(rootScratch, sl),
      undefined,
      undefined,
      undefined,
      !sl.isUntainted,
      sl.allow
    );
    if (sr.overflow) {
      return over;
    }
    changed ||= sr.changed;
    promoted ||= sr.promoted;
    schemaErr ??= sr.schemaErr;
    for (const nv of sr.normVals) {
      normMap.set(valKey(nv), nv);
    }
  }
  return {
    changed,
    normVals: [...normMap.values()],
    overflow: false,
    promoted,
    schemaErr,
    uncoveredCrossCycle: slOut.uncoveredCrossCycle,
  };
};

/** Runs the 3-valued WFS alternating fixpoint with `hi`-only scoped class-level monotonicity restarts. */
export const runWfsAlternation = (
  baseKeys: ReadonlySet<string>,
  activeAtoms: ReadonlyMap<string, GroundAtom>,
  ruleUids: readonly number[],
  maxAlternations: number,
  valToTerm: (v: Val) => FTerm,
  runStep: (
    negBlocked: ReadonlySet<string>,
    atomsByKey: Map<string, GroundAtom>,
    groundedByKey: Map<string, GroundRuleInstance>,
    negOracle: NegOracle,
    extraSeeds?: HiBridgeSeeds
  ) => PositiveStepResult
): WfsSnapshot => {
  const emptyCong = new CongruenceEngine();
  const limitErr = err("Congruence bridge expansion exceeded limit");
  const cloneCong = (c?: CongruenceEngine) =>
    c?.eqs.length ? c.clone() : emptyCong;
  const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
    a.size === b.size && [...a].every((k) => b.has(k));
  const st = createWfsSeedTracker();
  const seedsForHiIter = (iter: number): HiBridgeSeeds | undefined => {
    const baseClass = new Map<string, Val>();
    const baseVals = new Map<string, Val>();
    const classSeeds = new Map<string, Val>();
    const valSeeds = new Map<string, Val>();
    let hasPrefix = false;
    for (const [isLo, pm, base, dst] of [
      [true, st.seeds.loClass, baseClass, classSeeds],
      [true, st.seeds.loVal, baseVals, valSeeds],
      [false, st.seeds.hiClass, baseClass, classSeeds],
      [false, st.seeds.hiVal, baseVals, valSeeds],
    ] as const) {
      for (const [vk, ps] of pm) {
        if (iter < ps.maxIter) {
          if (isLo && ps.maxIter === Number.POSITIVE_INFINITY) {
            base.set(vk, ps.val);
          } else {
            hasPrefix ||= !base.has(vk);
          }
          dst.set(vk, ps.val);
        }
      }
    }
    return classSeeds.size + valSeeds.size === 0
      ? undefined
      : hasPrefix
        ? { baseClass, baseVals, classSeeds, valSeeds }
        : { classSeeds, valSeeds };
  };
  const loSuppress = new Map<string, { count: number; maxIter: number }>();
  for (let pass = 0; ; pass++) {
    const atomsByKey = new Map(activeAtoms);
    const groundedByKey = new Map<string, GroundRuleInstance>();
    const negAtoms = new Map<string, GroundAtom>();
    const rounds: WfsRoundSnapshot[] = [];
    let lo = new Set<string>();
    let hi = new Set<string>();
    let lastLoAtoms = new Map(activeAtoms);
    let lastLoStep: PositiveStepResult | undefined;
    let lastHiStep: PositiveStepResult | undefined;
    let steering: Outcome<never, string> | undefined;
    let [converged, restart] = [false, false];
    const failOrRestart = (exhausted = false, resetLo = false): void => {
      if (resetLo) {
        st.resetLo();
      }
      restart = !exhausted && pass < 63;
      steering = restart ? undefined : limitErr;
    };
    const runWith = (
      blocked: ReadonlySet<string>,
      oAtoms: Map<string, GroundAtom>,
      oCong?: CongruenceEngine,
      extra?: HiBridgeSeeds
    ) => {
      const atoms = new Map(activeAtoms);
      const step = runStep(
        blocked,
        atoms,
        groundedByKey,
        buildNegOracle(blocked, oAtoms, cloneCong(oCong), negAtoms),
        extra
      );
      return [step, atoms] as const;
    };
    for (let iter = 0; iter < maxAlternations; iter++) {
      const [hiStep, hiAtoms] = runWith(
        lo,
        lastLoAtoms,
        lastLoStep?.cong,
        seedsForHiIter(iter)
      );
      if (hiStep.steering !== undefined || !hiStep.converged) {
        steering = hiStep.steering;
        break;
      }
      const sup = new Set(
        [...loSuppress].filter(([, x]) => x.maxIter > iter).map(([ak]) => ak)
      );
      const [loStep, loAtoms] = runWith(
        hiStep.derived,
        hiAtoms,
        hiStep.cong,
        sup.size > 0
          ? { classSeeds: new Map(), suppressHeads: sup, valSeeds: new Map() }
          : undefined
      );
      if (loStep.steering !== undefined || !loStep.converged) {
        steering = loStep.steering;
        break;
      }
      let loDiff = collectMissingSeeds(
        loStep,
        hiStep,
        loAtoms,
        valToTerm,
        st.add("loClass", iter + 1),
        st.add("loVal", iter + 1)
      );
      if (loDiff === "exhausted" && st.promoteExpiredLo(iter)) {
        loDiff = "added";
      }
      if (loDiff === "added") {
        failOrRestart();
        break;
      }
      const hiDiff = lastHiStep
        ? collectMissingSeeds(
            hiStep,
            lastHiStep,
            hiAtoms,
            valToTerm,
            st.add("hiClass", iter),
            st.add("hiVal", iter)
          )
        : "none";
      if (hiDiff === "added") {
        failOrRestart(false, true);
        break;
      }
      const isConflict = loStep.egdConflict === "conflict";
      const shrunk =
        isConflict || iter === 0
          ? []
          : [...lo].filter((k) => !loStep.derived.has(k));
      if (shrunk.length > 0) {
        const nonMono = shrunk.some((ak) => {
          const p = loSuppress.get(ak);
          const count = (p?.count ?? 0) + 1;
          loSuppress.set(ak, { count, maxIter: iter });
          return Boolean(p && (p.maxIter >= iter || count >= 4));
        });
        failOrRestart(nonMono, true);
        break;
      }
      if (loDiff === "exhausted" || hiDiff === "exhausted") {
        failOrRestart(true);
        break;
      }
      copyMissing(loAtoms, atomsByKey);
      copyMissing(hiAtoms, atomsByKey);
      const nextLo = isConflict
        ? new Set([...lo, ...loStep.derived])
        : loStep.derived;
      if (isConflict) {
        copyMissing(lastLoAtoms, loAtoms);
      }
      rounds.push({
        egdNeg: loStep.egdNeg,
        egdPos: loStep.egdPos,
        hi: hiStep.derived,
        hiCong: hiStep.cong,
        hiEgdNeg: hiStep.egdNeg,
        hiEgdPos: hiStep.egdPos,
        lo: nextLo,
        loCong: loStep.cong,
        proofs: loStep.proofs,
      });
      const done =
        ![...loSuppress.values()].some((x) => x.maxIter > iter) &&
        sameCong(loStep.cong, lastLoStep?.cong ?? emptyCong) &&
        sameCong(hiStep.cong, lastHiStep?.cong ?? emptyCong) &&
        sameSet(nextLo, lo) &&
        sameSet(hiStep.derived, hi);
      lastLoStep = loStep;
      lastHiStep = hiStep;
      lastLoAtoms = loAtoms;
      lo = nextLo;
      hi = hiStep.derived;
      if (!done) {
        continue;
      }
      st.clearLastPrune();
      const loLive = new Set(
        [...loStep.derived].flatMap((k) =>
          (loAtoms.get(k)?.args ?? []).map(valKey)
        )
      );
      if (
        st.prune("loClass", iter, new Set(loStep.normVals.map(valKey))) ||
        st.prune("loVal", iter, loLive) ||
        st.prune("hiClass", iter) ||
        st.prune("hiVal", iter)
      ) {
        failOrRestart();
        break;
      }
      steering = isConflict
        ? undefined
        : (loStep.deferredSchemaErr ??
          hiStep.deferredSchemaErr ??
          (hiStep.uncoveredCrossCycle ? limitErr : undefined));
      converged = steering === undefined;
      break;
    }
    if (!(restart && pass < 63)) {
      return {
        atomsByKey,
        baseKeys,
        cong: lastLoStep?.cong ?? emptyCong,
        converged,
        egdNeg: lastLoStep?.egdNeg ?? [],
        egdPos: lastLoStep?.egdPos ?? [],
        groundedByKey,
        hiCong: lastHiStep?.cong ?? emptyCong,
        hiEgdNeg: lastHiStep?.egdNeg ?? [],
        hiEgdPos: lastHiStep?.egdPos ?? [],
        hiKeys: hi,
        inconsistent: converged && lastLoStep?.egdConflict === "conflict",
        loKeys: lo,
        negAtoms,
        proofs: lastLoStep?.proofs ?? new Map(),
        rounds,
        ruleUids,
        ...(steering === undefined ? {} : { steering }),
      };
    }
  }
};
