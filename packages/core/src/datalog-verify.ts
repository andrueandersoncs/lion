/**
 * Independent verification of `LogicWorld` ground rules, schemas, Skolems, and EGD negation bridges
 * against the actual `DatalogEngine` rules and base facts (`verifyWfsWorld`).
 */
import type { StepScratch } from "./datalog-cert.ts";
import {
  assertEgdValEq,
  atomKey,
  checkEgdStructuralConflict,
  dedup,
  findCongruentAtomKey,
  type GroundAtom,
  type GroundRuleInstance,
  isCongruentToAtom,
  type NegOracle,
  ruleGroundNegKeys,
  skolemRuleKey,
  type WfsCert,
} from "./datalog-egd.ts";
import {
  type DatalogRule,
  matchBody,
  resolveArg,
  type WfsSnapshot,
} from "./datalog-ir.ts";
import { checkRowFitsCong, findPeerSchemaViolation } from "./datalog-schema.ts";
import { err, type Outcome } from "./effect.ts";
import { CongruenceEngine, type FTerm } from "./euf-chase.ts";
import { containsHole, type Schema, type Val, valEq } from "./value.ts";

/** Unforgeable suffix disjoint from every `atomKey(rel, args)` (which always ends with `")"`). */
const CONG_SUFFIX = "#cong";
export const OPAQUE_ATOM = "$opaque";
export const OPAQUE_LIAR_ID = "$opaque_liar";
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
  const prevRounds = snap.rounds.slice(0, -1);
  const [rulesByKey, bridgedNegs, finalHiExtra, roundHiExtra] = [
    new Map<string, GroundRuleInstance>(),
    new Set<string>(),
    new Set<string>(),
    prevRounds.map(() => new Set<string>()),
  ];
  const roundLoWitnesses: {
    readonly atom: string;
    readonly gKey: string;
    readonly posBody: readonly string[];
  }[][] = prevRounds.map(() => []);
  if (valToTerm) {
    const getAtom = (k: string) =>
      snap.negAtoms?.get(k) ?? extraNegAtoms?.get(k);
    const [seen, queue] = [new Set<string>(), [] as string[]];
    const pending: {
      readonly eNeg: readonly string[];
      readonly kind: "hi" | "lo" | "final";
      readonly nk: string;
      readonly posBody: readonly string[];
      readonly roundIdx: number;
    }[] = [];
    const enqueue = (raw: string): void => {
      const nk = stripCongSuffix(raw);
      if (!seen.has(nk) && getAtom(nk)) {
        seen.add(nk);
        queue.push(nk);
      }
    };
    [
      ...seedNegKeys,
      ...(snap.egdNeg ?? []),
      ...(snap.hiEgdNeg ?? []),
      ...snap.rounds.flatMap((r) => [
        ...(r.egdNeg ?? []),
        ...(r.hiEgdNeg ?? []),
      ]),
    ].forEach(enqueue);
    const probe = (
      nk: string,
      srcKeys: ReadonlySet<string>,
      cong: CongruenceEngine | undefined,
      ePos: readonly string[] | undefined,
      eNeg: readonly string[] | undefined,
      kind: "hi" | "lo" | "final",
      roundIdx: number
    ): void => {
      const na = cong?.eqs.length && !srcKeys.has(nk) ? getAtom(nk) : undefined;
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
      if (!src) {
        return;
      }
      bridgedNegs.add(nk);
      const negList = [...(eNeg ?? [])];
      negList.forEach(enqueue);
      pending.push({
        eNeg: negList,
        kind,
        nk,
        posBody: dedup([src, ...(ePos ?? [])]),
        roundIdx,
      });
    };
    for (const nk of queue) {
      prevRounds.forEach((rd, idx) => {
        if (!rd.hiEgdNeg?.includes(OPAQUE_ATOM)) {
          probe(nk, rd.hi, rd.hiCong, rd.hiEgdPos, rd.hiEgdNeg, "hi", idx);
        }
        probe(nk, rd.lo, rd.loCong, rd.egdPos, rd.egdNeg, "lo", idx);
      });
      const fc = snap.hiCong ?? snap.cong;
      probe(nk, snap.hiKeys, fc, snap.hiEgdPos, snap.hiEgdNeg, "final", -1);
    }
    const rwNeg = (k: string) => (bridgedNegs.has(k) ? congAtomKey(k) : k);
    for (const nk of bridgedNegs) {
      if (!snap.atomsByKey.has(nk)) {
        continue;
      }
      const ck = congAtomKey(nk);
      const gKey = JSON.stringify(["$cong_refl", ck, [nk], []]);
      rulesByKey.set(gKey, {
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
          roundLoWitnesses[idx]?.push({ atom: ck, gKey, posBody: [nk] });
        }
      });
      if (snap.hiKeys.has(nk)) {
        finalHiExtra.add(ck);
      }
    }
    for (const br of pending) {
      const [ck, negBody] = [congAtomKey(br.nk), br.eNeg.map(rwNeg)];
      const gKey = JSON.stringify(["$egd_cong", ck, br.posBody, negBody]);
      rulesByKey.set(
        gKey,
        rulesByKey.get(gKey) ?? {
          head: ck,
          negBody,
          posBody: br.posBody,
          ruleId: "$egd_cong",
        }
      );
      if (br.kind === "lo") {
        roundLoWitnesses[br.roundIdx]?.push({
          atom: ck,
          gKey,
          posBody: br.posBody,
        });
      } else {
        (br.kind === "hi" ? roundHiExtra[br.roundIdx] : finalHiExtra)?.add(ck);
      }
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

/** Computes final EGD conflict & peer-schema outcome at fixpoint convergence. */
export const finalizeStepOutcome = (
  s: StepScratch,
  schemas: ReadonlyMap<string, readonly Schema[]>,
  toTerm: (v: Val) => FTerm,
  deferredSchemaErr: Outcome<never, string> | undefined,
  hasNoNegation: boolean,
  usedOverApprox = false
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
  return stepErr &&
    hasNoNegation &&
    !usedOverApprox &&
    egdConflict !== "conflict"
    ? { converged: false, egdConflict, steering: stepErr }
    : { converged: true, deferredSchemaErr: stepErr, egdConflict };
};

const [EMPTY_NEG, EMPTY_CONG] = [
  new Set<string>() as ReadonlySet<string>,
  new CongruenceEngine(),
];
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
  world: Pick<WfsCert, "baseFacts" | "groundRules" | "universe">,
  snap: WfsSnapshot,
  targetAtom?: GroundAtom
): boolean => {
  const [wBase, univ] = [new Set(world.baseFacts), new Set(world.universe)];
  if (
    snap.inconsistent ||
    !snap.converged ||
    snap.steering !== undefined ||
    targetAtom?.args.some(containsHole) ||
    wBase.has(OPAQUE_ATOM) ||
    wBase.size !== activeBaseKeys.size ||
    ![...activeBaseKeys].every((k) => wBase.has(k) && univ.has(k)) ||
    ![...snap.atomsByKey.keys()].every((k) => univ.has(k))
  ) {
    return false;
  }
  const egdRules = rules.filter((r) => r.egdEq !== undefined);
  const hasDbEgds = egdRules.length > 0;
  const [worldRuleSigs, egdCache, extraNegAtoms] = [
    new Set<string>(),
    new Map<
      string,
      { readonly cong: CongruenceEngine; readonly vals: readonly Val[] } | null
    >(),
    new Map<string, GroundAtom>(),
  ];
  const snapAllRules = [
    ...snap.groundedByKey.values(),
    ...(snap.hiOverApproxRules?.values() ?? []),
  ];
  const materializedEgdSigs = new Set(
    snapAllRules
      .filter((e) => e.ruleId === "$egd_cong")
      .map(groundRuleSignature)
  );
  const probeOracle: NegOracle = {
    atomsByRel: new Map(),
    cong: EMPTY_CONG,
    negAtoms: extraNegAtoms,
  };
  const hiLoCong = { cong: snap.cong, egdVals: snap.egdVals ?? [] };
  const verifyRule = (gr: GroundRuleInstance): boolean => {
    if (gr.ruleId === OPAQUE_LIAR_ID && gr.head === OPAQUE_ATOM) {
      return (
        gr.posBody.length === 0 &&
        gr.negBody.length === 1 &&
        gr.negBody[0] === OPAQUE_ATOM
      );
    }
    if (gr.head === OPAQUE_ATOM || gr.posBody.includes(OPAQUE_ATOM)) {
      return false;
    }
    if (gr.ruleId === "$cong_refl" && gr.head.endsWith(CONG_SUFFIX)) {
      const src = gr.posBody[0];
      return (
        gr.negBody.length === 0 &&
        gr.posBody.length === 1 &&
        Boolean(src && gr.head === congAtomKey(src) && snap.atomsByKey.has(src))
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
    if (!headAtom || posAtoms.length !== gr.posBody.length) {
      return false;
    }
    const rawNegList = gr.negBody.map(stripCongSuffix);
    const hasOpaque = rawNegList.includes(OPAQUE_ATOM);
    const negSet = new Set(rawNegList.filter((n) => n !== OPAQUE_ATOM));
    if (
      gr.ruleId === "$egd_cong" &&
      !isCongHead &&
      !materializedEgdSigs.has(
        groundRuleSignature({ ...gr, negBody: rawNegList })
      )
    ) {
      return false;
    }
    const match = (
      body: DatalogRule["body"],
      c: CongruenceEngine,
      vs: readonly Val[]
    ) =>
      matchBody(
        body,
        posAtoms,
        EMPTY_NEG,
        c,
        valToTerm,
        { egdVals: vs, negKeys: [], posKeys: [] },
        probeOracle,
        hasDbEgds,
        hasOpaque ? hiLoCong : undefined
      );
    const ck = JSON.stringify([
      hasOpaque,
      dedup(gr.posBody).sort(),
      [...negSet].sort(),
    ]);
    let cached = egdCache.get(ck);
    if (cached === undefined) {
      const [built, vals, valKeys] = [
        new CongruenceEngine(),
        [] as Val[],
        new Set<string>(),
      ];
      cached = null;
      const failCache = (): false => {
        egdCache.set(ck, null);
        return false;
      };
      for (let round = 0; round < 1024; round++) {
        let added = false;
        for (const r of egdRules) {
          if (ruleGroundNegKeys(r).some((k) => !negSet.has(k))) {
            continue;
          }
          const res = match(r.body, built, vals);
          if (res.steering) {
            return failCache();
          }
          for (const m of res.states) {
            if (!m.negKeys.every((nk) => negSet.has(nk))) {
              continue;
            }
            const [lv, rv] = (r.egdEq as readonly [never, never]).map((a) =>
              resolveArg(a, m.env)
            );
            if (lv && rv) {
              const eqRes = assertEgdValEq(
                built,
                vals,
                lv,
                rv,
                valToTerm,
                valKeys
              );
              if (eqRes === "overflow") {
                return failCache();
              }
              added ||= eqRes === "changed";
            }
          }
        }
        if (!added) {
          cached = { cong: built, vals };
          break;
        }
      }
      egdCache.set(ck, cached);
    }
    if (!cached) {
      return false;
    }
    const localCong = cached.cong.clone();
    const cols =
      hasOpaque ||
      (isCongHead &&
        (!targetAtom ||
          atomKey(targetAtom.rel, targetAtom.args) !== rawHeadKey))
        ? undefined
        : schemas.get(headAtom.rel);
    if (
      cols &&
      !["ok", "cong"].includes(
        checkRowFitsCong(headAtom.args, cols, localCong, cached.vals, valToTerm)
      )
    ) {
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
      const res = match(r.body, localCong, cached.vals);
      if (res.steering) {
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
              !sk.args.every(
                (sa, idx) =>
                  localCong.areEqual(sa, bodyTerms[idx] as FTerm) ||
                  (hasOpaque &&
                    snap.cong.clone().areEqual(sa, bodyTerms[idx] as FTerm))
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
  for (const gr of world.groundRules) {
    if (
      !(
        [gr.head, ...gr.posBody, ...gr.negBody].every((k) => univ.has(k)) &&
        verifyRule(gr)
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
  const reqRules = [
    ...snapAllRules.map((gr) => ({
      ...gr,
      negBody: gr.negBody.map((n) => (bridgedNegs.has(n) ? congAtomKey(n) : n)),
    })),
    ...reqBridges.rulesByKey.values(),
  ];
  const hasOa = (rs: readonly GroundRuleInstance[]) =>
    rs.some(
      (gr) => gr.head !== OPAQUE_ATOM && gr.negBody.includes(OPAQUE_ATOM)
    );
  if (hasOa(world.groundRules) || hasOa(reqRules)) {
    reqRules.push({
      head: OPAQUE_ATOM,
      negBody: [OPAQUE_ATOM],
      posBody: [],
      ruleId: OPAQUE_LIAR_ID,
    });
  }
  return (
    world.groundRules.every((gr) => {
      const rawH = stripCongSuffix(gr.head);
      return !(
        (gr.head.endsWith(CONG_SUFFIX) &&
          !bridgedNegs.has(rawH) &&
          !(gr.ruleId === "$egd_cong" && rawH === targetCong)) ||
        gr.negBody.some(
          (n) => n.endsWith(CONG_SUFFIX) !== bridgedNegs.has(stripCongSuffix(n))
        )
      );
    }) && reqRules.every((e) => worldRuleSigs.has(groundRuleSignature(e)))
  );
};
