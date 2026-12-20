/**
 * Independent verification of `LogicWorld` ground rules, schemas, Skolems, and EGD negation bridges
 * against the actual `DatalogEngine` rules and base facts (`verifyWfsWorld`).
 */
import {
  assertEgdValEq,
  buildCycleOracle,
  compoundHeadArgs,
  createEgdClassIndex,
  findCongruentAtomKey,
  isCongruentToAtom,
  isOpaqueLeaf,
  type NegOracle,
  skolemRuleKey,
} from "./datalog-egd.ts";
import {
  atomKey,
  type DatalogRule,
  type GroundAtom,
  type GroundRuleInstance,
  matchBody,
  resolveArg,
  type StepScratch,
  type WfsSnapshot,
} from "./datalog-ir.ts";
import { checkRowFitsCong, findPeerSchemaViolation } from "./datalog-schema.ts";
import { err, type Outcome } from "./effect.ts";
import { CongruenceEngine, type FTerm, isSkolemVal } from "./euf-chase.ts";
import { containsHole, type Schema, type Val, valEq, valKey } from "./value.ts";

/** Unforgeable suffix disjoint from every `atomKey(rel, args)` (which always ends with `")"`). */
const CONG_SUFFIX = "#cong";
export const congAtomKey = (ak: string): string => `${ak}${CONG_SUFFIX}`;
const stripCongSuffix = (k: string): string =>
  k.endsWith(CONG_SUFFIX) ? k.slice(0, -CONG_SUFFIX.length) : k;

/**
 * Fixpoint closure of `WfsCert`-only `$egd_cong` & `$cong_refl` negation bridge rules in the `#cong`
 * namespace across all alternating rounds, shared verbatim by `buildWfsCert` and `verifyWfsWorld`.
 */
export const computeNegBridges = (
  snap: WfsSnapshot,
  valToTerm: ((v: Val) => FTerm) | undefined,
  seedNegKeys: Iterable<string>,
  extraNegAtoms?: ReadonlyMap<string, GroundAtom>
) => {
  const bridgedNegs = new Set<string>();
  const rulesByKey = new Map<string, GroundRuleInstance>();
  const prevRounds = snap.rounds.slice(0, -1);
  const roundHiExtra = prevRounds.map(() => new Set<string>());
  const roundLoWitnesses: {
    readonly atom: string;
    readonly gKey: string;
    readonly posBody: readonly string[];
  }[][] = prevRounds.map(() => []);
  const finalHiExtra = new Set<string>();
  if (valToTerm === undefined) {
    return {
      bridgedNegs,
      finalHiExtra,
      roundHiExtra,
      roundLoWitnesses,
      rulesByKey,
    };
  }
  const getAtom = (k: string): GroundAtom | undefined =>
    snap.negAtoms?.get(k) ?? extraNegAtoms?.get(k);
  const [seen, queue] = [new Set<string>(), [] as string[]];
  const enqueue = (raw: string): void => {
    const nk = stripCongSuffix(raw);
    if (!seen.has(nk) && getAtom(nk) !== undefined) {
      seen.add(nk);
      queue.push(nk);
    }
  };
  for (const nk of seedNegKeys) {
    enqueue(nk);
  }
  for (const nk of [...(snap.egdNeg ?? []), ...(snap.hiEgdNeg ?? [])]) {
    enqueue(nk);
  }
  for (const rd of snap.rounds) {
    for (const nk of [...(rd.egdNeg ?? []), ...(rd.hiEgdNeg ?? [])]) {
      enqueue(nk);
    }
  }
  const pending: {
    readonly eNeg: readonly string[];
    readonly kind: "hi" | "lo" | "final";
    readonly nk: string;
    readonly posBody: readonly string[];
    readonly roundIdx: number;
  }[] = [];
  const probe = (
    nk: string,
    srcKeys: ReadonlySet<string>,
    cong: CongruenceEngine | undefined,
    ePos: readonly string[] | undefined,
    eNeg: readonly string[] | undefined,
    kind: "hi" | "lo" | "final",
    roundIdx: number
  ): void => {
    const na =
      cong && cong.eqs.length > 0 && !srcKeys.has(nk) ? getAtom(nk) : undefined;
    const src =
      na &&
      findCongruentAtomKey(
        na.rel,
        na.args,
        srcKeys,
        snap.atomsByKey,
        cong as CongruenceEngine,
        valToTerm
      );
    if (src === undefined) {
      return;
    }
    bridgedNegs.add(nk);
    const negList = [...(eNeg ?? [])];
    for (const bk of negList) {
      enqueue(bk);
    }
    pending.push({
      eNeg: negList,
      kind,
      nk,
      posBody: [...new Set([src, ...(ePos ?? [])])],
      roundIdx,
    });
  };
  for (const nk of queue) {
    prevRounds.forEach((rd, idx) => {
      probe(nk, rd.hi, rd.hiCong, rd.hiEgdPos, rd.hiEgdNeg, "hi", idx);
      probe(nk, rd.lo, rd.loCong, rd.egdPos, rd.egdNeg, "lo", idx);
    });
    probe(
      nk,
      snap.hiKeys,
      snap.hiCong ?? snap.cong,
      snap.hiEgdPos,
      snap.hiEgdNeg,
      "final",
      -1
    );
  }
  const rwNeg = (k: string): string =>
    bridgedNegs.has(k) ? congAtomKey(k) : k;
  for (const nk of bridgedNegs) {
    if (snap.atomsByKey.has(nk)) {
      const ck = congAtomKey(nk);
      const reflKey = JSON.stringify(["$cong_refl", ck, [nk], []]);
      rulesByKey.set(reflKey, {
        head: ck,
        negBody: [],
        posBody: [nk],
        ruleId: "$cong_refl",
      });
      prevRounds.forEach((rd, idx) => {
        if (rd.hi.has(nk)) {
          roundHiExtra[idx]?.add(ck);
        }
        if (rd.lo.has(nk)) {
          roundLoWitnesses[idx]?.push({
            atom: ck,
            gKey: reflKey,
            posBody: [nk],
          });
        }
      });
      if (snap.hiKeys.has(nk)) {
        finalHiExtra.add(ck);
      }
    }
  }
  for (const br of pending) {
    const ck = congAtomKey(br.nk);
    const negBody = br.eNeg.map(rwNeg);
    const gKey = JSON.stringify(["$egd_cong", ck, br.posBody, negBody]);
    if (!rulesByKey.has(gKey)) {
      rulesByKey.set(gKey, {
        head: ck,
        negBody,
        posBody: br.posBody,
        ruleId: "$egd_cong",
      });
    }
    if (br.kind === "hi") {
      roundHiExtra[br.roundIdx]?.add(ck);
    } else if (br.kind === "lo") {
      roundLoWitnesses[br.roundIdx]?.push({
        atom: ck,
        gKey,
        posBody: br.posBody,
      });
    } else {
      finalHiExtra.add(ck);
    }
  }
  return {
    bridgedNegs,
    finalHiExtra,
    roundHiExtra,
    roundLoWitnesses,
    rulesByKey,
  };
};

/** Exact O(V+E) first-order EGD consistency check on the congruence quotient graph. */
export const checkEgdStructuralConflict = (
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm
): "ok" | "conflict" => {
  if (cong.findRigidConflict() !== undefined) {
    return "conflict";
  }
  if (cong.eqs.length === 0) {
    return "ok";
  }
  for (const [, bucket] of createEgdClassIndex(
    cong,
    egdVals,
    valToTerm
  ).entries()) {
    let head: string | undefined;
    for (const m of bucket.values()) {
      if (!(isSkolemVal(m, valToTerm) || isOpaqueLeaf(m, valToTerm))) {
        const ha = compoundHeadArgs(m);
        const hk = ha ? ha[0] : valKey(m);
        if (head !== undefined && head !== hk) {
          return "conflict";
        }
        head = hk;
      }
    }
  }
  return buildCycleOracle(cong, egdVals, valToTerm).hasCycles
    ? "conflict"
    : "ok";
};

/** Computes final EGD conflict & peer-schema outcome at fixpoint convergence. */
export const finalizeStepOutcome = (
  s: StepScratch,
  schemas: ReadonlyMap<string, readonly Schema[]>,
  toTerm: (v: Val) => FTerm,
  deferredSchemaErr: Outcome<never, string> | undefined,
  hasNoNegation: boolean
) => {
  const egdConflict = checkEgdStructuralConflict(s.cong, s.egdVals, toTerm);
  const peerErr = findPeerSchemaViolation(
    s.derived,
    s.atoms,
    schemas,
    s.cong,
    s.egdVals,
    toTerm
  );
  const stepErr = deferredSchemaErr ?? (peerErr ? err(peerErr) : undefined);
  return stepErr && hasNoNegation && egdConflict !== "conflict"
    ? { converged: false, egdConflict, steering: stepErr }
    : { converged: true, deferred: stepErr, egdConflict };
};

const EMPTY_NEG: ReadonlySet<string> = new Set();
const EMPTY_CONG = new CongruenceEngine();

type LocalEgdCache = Map<
  string,
  { readonly cong: CongruenceEngine; readonly vals: readonly Val[] } | null
>;

const verifyGroundRuleAgainstDb = (
  gr: GroundRuleInstance,
  rules: readonly DatalogRule[],
  schemas: ReadonlyMap<string, readonly Schema[]>,
  snap: WfsSnapshot,
  valToTerm: (v: Val) => FTerm,
  egdCache: LocalEgdCache,
  extraNegAtoms: Map<string, GroundAtom>,
  materializedEgdSigs: ReadonlySet<string>,
  targetAtom?: GroundAtom
): boolean => {
  if (gr.ruleId === "$cong_refl" && gr.head.endsWith(CONG_SUFFIX)) {
    const src = gr.posBody[0];
    return (
      gr.negBody.length === 0 &&
      gr.posBody.length === 1 &&
      src !== undefined &&
      gr.head === congAtomKey(src) &&
      snap.atomsByKey.has(src)
    );
  }
  const isCongHead = gr.head.endsWith(CONG_SUFFIX);
  if (isCongHead && gr.ruleId !== "$egd_cong") {
    return false;
  }
  const rawHeadKey = stripCongSuffix(gr.head);
  const headAtom =
    snap.atomsByKey.get(rawHeadKey) ??
    snap.negAtoms?.get(rawHeadKey) ??
    (targetAtom && atomKey(targetAtom.rel, targetAtom.args) === rawHeadKey
      ? targetAtom
      : undefined);
  const posAtoms = gr.posBody
    .map((pk) => snap.atomsByKey.get(pk))
    .filter((a): a is GroundAtom => a !== undefined);
  if (headAtom === undefined || posAtoms.length !== gr.posBody.length) {
    return false;
  }
  const probeOracle: NegOracle = {
    atomsByRel: new Map(),
    cong: EMPTY_CONG,
    negAtoms: extraNegAtoms,
  };
  const rawNegList = gr.negBody.map(stripCongSuffix);
  const negSet = new Set(rawNegList);
  if (
    gr.ruleId === "$egd_cong" &&
    !isCongHead &&
    !materializedEgdSigs.has(
      groundRuleSignature({ ...gr, negBody: rawNegList })
    )
  ) {
    return false;
  }
  const ck = JSON.stringify([
    [...new Set(gr.posBody)].sort(),
    [...negSet].sort(),
  ]);
  let cached = egdCache.get(ck);
  if (cached === undefined) {
    const [built, vals, valKeys] = [
      new CongruenceEngine(),
      [] as Val[],
      new Set<string>(),
    ];
    let converged = false;
    for (let round = 0; round < 1024; round++) {
      let added = false;
      for (const r of rules) {
        if (r.egdEq !== undefined) {
          const res = matchBody(
            r.body,
            posAtoms,
            EMPTY_NEG,
            built,
            valToTerm,
            undefined,
            probeOracle
          );
          if (res.steering !== undefined) {
            egdCache.set(ck, null);
            return false;
          }
          for (const m of res.states) {
            if (m.negKeys.every((nk) => negSet.has(nk))) {
              const [lv, rv] = [
                resolveArg(r.egdEq[0], m.env),
                resolveArg(r.egdEq[1], m.env),
              ];
              if (lv !== undefined && rv !== undefined) {
                const eqRes = assertEgdValEq(
                  built,
                  vals,
                  lv,
                  rv,
                  valToTerm,
                  valKeys
                );
                if (eqRes === "overflow") {
                  egdCache.set(ck, null);
                  return false;
                }
                added ||= eqRes === "changed";
              }
            }
          }
        }
      }
      if (!added) {
        converged = true;
        break;
      }
    }
    cached = converged ? { cong: built, vals } : null;
    egdCache.set(ck, cached);
  }
  if (cached === null) {
    return false;
  }
  const localCong = cached.cong.clone();
  const cols =
    isCongHead &&
    (!targetAtom || atomKey(targetAtom.rel, targetAtom.args) !== rawHeadKey)
      ? undefined
      : schemas.get(headAtom.rel);
  const fit = cols
    ? checkRowFitsCong(
        headAtom.args,
        cols,
        localCong,
        cached.vals,
        valToTerm,
        false
      )
    : "ok";
  if (fit !== "ok" && fit !== "cong") {
    return false;
  }
  if (
    gr.ruleId === "$egd_cong" &&
    posAtoms.some(
      (src) =>
        isCongruentToAtom(
          headAtom.rel,
          headAtom.args,
          [src],
          localCong,
          valToTerm
        ) && headAtom.args.some((ha, i) => !valEq(src.args[i] as Val, ha))
    )
  ) {
    return true;
  }
  for (let rIdx = 0; rIdx < rules.length; rIdx++) {
    const r = rules[rIdx] as DatalogRule;
    if (
      r.id !== gr.ruleId ||
      r.head?.rel !== headAtom.rel ||
      r.head.args.length !== headAtom.args.length
    ) {
      continue;
    }
    const res = matchBody(
      r.body,
      posAtoms,
      EMPTY_NEG,
      localCong,
      valToTerm,
      undefined,
      probeOracle
    );
    if (res.steering !== undefined) {
      continue;
    }
    const existsSet = new Set(r.existsVars ?? []);
    const expectedUid = snap.ruleUids?.[rIdx];
    for (const m of res.states) {
      if (!m.negKeys.every((nk) => negSet.has(nk))) {
        continue;
      }
      const headEnv = new Map(m.env);
      for (const ev of existsSet) {
        headEnv.delete(ev);
      }
      const bodyTerms =
        existsSet.size > 0
          ? [...m.env.entries()]
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([, v]) => valToTerm(v))
          : [];
      let headOk = true;
      for (let j = 0; j < r.head.args.length && headOk; j++) {
        const [arg, hv] = [r.head.args[j], headAtom.args[j] as Val];
        if (arg?.tag === "var" && existsSet.has(arg.name)) {
          const sk = valToTerm(hv);
          const prev = headEnv.get(arg.name);
          if (
            sk.tag !== "skolem" ||
            (expectedUid !== undefined &&
              sk.ruleId !== skolemRuleKey(r.id, expectedUid, arg.name)) ||
            sk.args.length !== bodyTerms.length ||
            !sk.args.every((sa, idx) =>
              localCong.areEqual(sa, bodyTerms[idx] as FTerm)
            ) ||
            (prev !== undefined && !valEq(prev, hv))
          ) {
            headOk = false;
          } else if (prev === undefined) {
            headEnv.set(arg.name, hv);
          }
        }
      }
      if (
        headOk &&
        r.head.args.every((arg, j) => {
          const expected = resolveArg(arg, headEnv);
          return expected && valEq(expected, headAtom.args[j] as Val);
        })
      ) {
        return true;
      }
    }
  }
  return false;
};

const groundRuleSignature = (gr: GroundRuleInstance): string =>
  JSON.stringify([
    gr.ruleId,
    gr.head,
    [...gr.posBody].sort(),
    [...gr.negBody].sort(),
  ]);

/** Independently verifies a `LogicWorld` against actual DB base facts, schemas, and rules. */
export const verifyWfsWorld = (
  rules: readonly DatalogRule[],
  schemas: ReadonlyMap<string, readonly Schema[]>,
  activeBaseKeys: ReadonlySet<string>,
  valToTerm: (v: Val) => FTerm,
  world: {
    readonly baseFacts: readonly string[];
    readonly groundRules: readonly GroundRuleInstance[];
    readonly universe: readonly string[];
  },
  snap: WfsSnapshot,
  targetAtom?: GroundAtom
): boolean => {
  if (
    snap.inconsistent ||
    !snap.converged ||
    snap.steering !== undefined ||
    targetAtom?.args.some(containsHole)
  ) {
    return false;
  }
  const [wBase, univ] = [new Set(world.baseFacts), new Set(world.universe)];
  if (
    wBase.size !== activeBaseKeys.size ||
    ![...activeBaseKeys].every((k) => wBase.has(k) && univ.has(k)) ||
    ![...snap.atomsByKey.keys()].every((k) => univ.has(k))
  ) {
    return false;
  }
  const worldRuleSigs = new Set<string>();
  const egdCache: LocalEgdCache = new Map();
  const extraNegAtoms = new Map<string, GroundAtom>();
  const materializedEgdSigs = new Set(
    [...snap.groundedByKey.values()]
      .filter((e) => e.ruleId === "$egd_cong")
      .map(groundRuleSignature)
  );
  for (const gr of world.groundRules) {
    if (
      !(
        [gr.head, ...gr.posBody, ...gr.negBody].every((k) => univ.has(k)) &&
        verifyGroundRuleAgainstDb(
          gr,
          rules,
          schemas,
          snap,
          valToTerm,
          egdCache,
          extraNegAtoms,
          materializedEgdSigs,
          targetAtom
        )
      )
    ) {
      return false;
    }
    worldRuleSigs.add(groundRuleSignature(gr));
  }
  const reqBridges = computeNegBridges(
    snap,
    valToTerm,
    world.groundRules.flatMap((gr) => gr.negBody),
    extraNegAtoms
  );
  const { bridgedNegs } = reqBridges;
  const rawT = targetAtom && atomKey(targetAtom.rel, targetAtom.args);
  const targetCong = rawT && !snap.loKeys.has(rawT) ? rawT : undefined;
  for (const gr of world.groundRules) {
    const rawH = stripCongSuffix(gr.head);
    if (
      (gr.head.endsWith(CONG_SUFFIX) &&
        !bridgedNegs.has(rawH) &&
        !(gr.ruleId === "$egd_cong" && rawH === targetCong)) ||
      gr.negBody.some(
        (n) => n.endsWith(CONG_SUFFIX) !== bridgedNegs.has(stripCongSuffix(n))
      )
    ) {
      return false;
    }
  }
  const rw = (gr: GroundRuleInstance): GroundRuleInstance => ({
    ...gr,
    negBody: gr.negBody.map((n) => (bridgedNegs.has(n) ? congAtomKey(n) : n)),
  });
  return [
    ...[...snap.groundedByKey.values()].map(rw),
    ...reqBridges.rulesByKey.values(),
  ].every((e) => worldRuleSigs.has(groundRuleSignature(e)));
};
