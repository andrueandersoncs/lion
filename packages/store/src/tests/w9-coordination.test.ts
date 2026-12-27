import { describe, expect, it } from "@effect/vitest";
import {
  type DatalogRule,
  makeDeferredFilter,
  ok,
  type ZSet,
  zAdd,
  zDistinctPos,
  zEq,
  zFromEntries,
  zLe,
  zMerge3,
  zSingle,
  zWeight,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  advanceWatermark,
  canonicalEnvelopeId,
  checkRecoveryTrace,
  classifyRuleStrata,
  classifyStratum,
  crashAction,
  createEpochLattice,
  createRampStore,
  deliverEnvelopes,
  type EpochLattice,
  epochLatticeEq,
  evalStratumAt,
  insertEnvelope,
  isRampWellFormed,
  joinEpochLattices,
  materializeAll,
  materializeUpToEpoch,
  naiveRead,
  RAMP_GENESIS_VERSION,
  type RampReadResult,
  type RampStore,
  type RampVersion,
  type RecoveryAction,
  type RecState,
  rampCommitAll,
  rampCommitKey,
  rampPrepare,
  rampRead,
  reconcileAction,
  restartAction,
  type SealedDelta,
  type StratumEvalResult,
  type StratumMode,
  simulateRecovery,
  stepRecovery,
  stutterAction,
} from "../coordination-elision.ts";

const rng = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));
const intA = (lo: number, hi: number) => Arbitrary.schema(rng(lo, hi));
const arr = <A>(a: Arbitrary.Arbitrary<A>, maxLength: number, minLength = 0) =>
  Arbitrary.array(a, { maxLength, minLength });
const rep = <T>(n: number, fn: (i: number) => T): T[] =>
  Array.from({ length: n }, (_, i) => fn(i));
const writers = ["w0", "w1", "w2"] as const;
const rKeys = ["k0", "k1", "k2", "k3", "k4"] as const;
const recActs: readonly RecoveryAction[] = [
  "crash",
  "restart",
  "reconcile",
  "stutter",
];

const deltaArb = (lo: number, hi: number, minLen = 0) =>
  Arbitrary.map(
    arr(
      Arbitrary.schema(Schema.Struct({ k: rng(0, 4), w: rng(lo, hi) })),
      5,
      minLen
    ),
    (ps): ZSet<string> =>
      zFromEntries(ps.map(({ k, w }) => [`k${k}`, BigInt(w)] as const))
  );
const signedArb = deltaArb(-3, 3, 0);
const posArb = deltaArb(1, 3, 1);
const envArb = Arbitrary.map(
  Arbitrary.schema(
    Schema.Struct({
      ep: rng(0, 5),
      ps: Schema.Array(Schema.Struct({ k: rng(0, 4), w: rng(-3, 3) })),
      w: rng(0, 2),
    })
  ),
  ({ ep, ps, w }): SealedDelta => ({
    delta: zFromEntries(
      ps.slice(0, 4).map(({ k, w: wt }) => [`k${k}`, BigInt(wt)] as const)
    ),
    epoch: ep,
    writer: writers[w] ?? "w0",
  })
);

const notZero = (z: ZSet<string>): ZSet<string> =>
  zWeight(z, "k0") <= 0n ? zSingle("k0", 1n) : new Map();
const ready = (r: StratumEvalResult): ZSet<string> => {
  expect(r.status).toBe("ready");
  if (r.status !== "ready") {
    throw new Error("expected ready");
  }
  return r.output;
};
const env = (
  epoch: number,
  writer: string,
  delta: ZSet<string>
): SealedDelta => ({ delta, epoch, writer });
const latOf = (wm: number, xs: readonly SealedDelta[]): EpochLattice =>
  deliverEnvelopes(createEpochLattice(wm), xs);
const sOut = (l: EpochLattice, e: number, fn = notZero): ZSet<string> =>
  ready(evalStratumAt("barrierSealed", l, e, fn));
const fOut = (l: EpochLattice, e: number): ZSet<string> =>
  ready(evalStratumAt("coordFree", l, e, zDistinctPos));
const rec = (desired: number, durable: number, crashed = false): RecState => ({
  crashed,
  desired,
  durable,
});
const wMap = (...ps: readonly (readonly [string, string])[]) => new Map(ps);
const goal = (rel: string, ...vs: string[]) => ({
  args: vs.map((name) => ({ name, tag: "var" as const })),
  rel,
});
const pos = (rel: string, ...vs: string[]) => ({
  goal: goal(rel, ...vs),
  tag: "pos" as const,
});
const neg = (rel: string, ...vs: string[]) => ({
  goal: goal(rel, ...vs),
  tag: "neg" as const,
});
const mkRule = (
  id: string,
  body: DatalogRule["body"],
  head?: DatalogRule["head"],
  egdEq?: DatalogRule["egdEq"],
  existsVars?: readonly string[]
): DatalogRule => ({
  body,
  ...(egdEq ? { egdEq } : {}),
  ...(existsVars ? { existsVars } : {}),
  ...(head ? { head } : {}),
  id,
});

const assertReadAtomic = (
  rks: readonly string[],
  r1: ReadonlyMap<string, RampVersion>,
  res: RampReadResult,
  txs: readonly {
    readonly ts: number;
    readonly writes: ReadonlyMap<string, string>;
  }[]
): void => {
  for (const k1 of rks) {
    const v1 = res.values.get(k1);
    expect(v1 && v1.ts >= (r1.get(k1)?.ts ?? 0)).toBe(true);
    for (const k2 of rks) {
      if (v1?.md.includes(k2)) {
        expect((res.values.get(k2)?.ts ?? -1) >= v1.ts).toBe(true);
      }
    }
  }
  for (const tx of txs) {
    for (const k1 of rks) {
      if (tx.writes.has(k1) && res.values.get(k1)?.ts === tx.ts) {
        for (const k2 of rks) {
          if (tx.writes.has(k2)) {
            expect((res.values.get(k2)?.ts ?? -1) >= tx.ts).toBe(true);
          }
        }
      }
    }
  }
};

describe("W9 @lionlang/store: CALM Coordination Elision, RAMP-Fast & Anvil Recovery", () => {
  it("classifies StratumInfo flags and Datalog rule strata accurately", () => {
    for (const hasNegation of [false, true]) {
      for (const hasAggregation of [false, true]) {
        for (const hasRetraction of [false, true]) {
          expect(
            classifyStratum({ hasAggregation, hasNegation, hasRetraction })
          ).toBe(
            hasNegation || hasAggregation || hasRetraction
              ? "barrierSealed"
              : "coordFree"
          );
        }
      }
    }
    expect(classifyRuleStrata([])).toEqual([]);

    const strata = classifyRuleStrata([
      mkRule("r1", [pos("edge", "x", "y")], goal("reach", "x", "y")),
      mkRule(
        "r2",
        [pos("edge", "x", "y"), pos("reach", "y", "z")],
        goal("reach", "x", "z")
      ),
      mkRule(
        "r3",
        [pos("node", "x"), neg("reach", "root", "x")],
        goal("unreach", "x")
      ),
      mkRule("r4", [pos("unreach", "x")], goal("alert", "x")),
      mkRule("r_egd", [pos("fn", "x", "y"), pos("fn", "x", "z")], undefined, [
        { name: "y", tag: "var" },
        { name: "z", tag: "var" },
      ]),
      mkRule(
        "r5",
        [pos("node", "x"), makeDeferredFilter(["x"], () => ok(true))],
        goal("guarded", "x")
      ),
    ]);
    const byRel = new Map(
      strata.flatMap((s) => s.relations.map((r) => [r, s] as const))
    );
    const expected: readonly [string, Record<string, unknown>][] = [
      ["reach", { mode: "coordFree", stratifiable: true, stratum: 0 }],
      [
        "unreach",
        {
          hasNegation: true,
          mode: "barrierSealed",
          stratifiable: true,
          stratum: 1,
        },
      ],
      ["alert", { mode: "barrierSealed", stratifiable: true, stratum: 1 }],
      ["guarded", { hasRetraction: true, mode: "barrierSealed" }],
    ];
    for (const [rel, exp] of expected) {
      expect(byRel.get(rel)).toMatchObject(exp);
    }
    expect(
      strata.find((s) => s.rules.some((r) => r.id === "r_egd"))
    ).toMatchObject({ hasRetraction: true, mode: "barrierSealed" });

    expect(
      classifyRuleStrata([
        mkRule("sn", [pos("node", "x"), neg("s", "x")], goal("s", "x")),
      ])[0]
    ).toMatchObject({ mode: "barrierSealed", stratifiable: false });
    const cyc = classifyRuleStrata([
      mkRule("c1", [pos("node", "x"), neg("q", "x")], goal("p", "x")),
      mkRule("c2", [pos("node", "x"), neg("p", "x")], goal("q", "x")),
      mkRule("c3", [pos("p", "x")], goal("down", "x")),
    ]);
    expect(
      cyc.length > 0 &&
        cyc.every((s) => s.mode === "barrierSealed" && !s.stratifiable)
    ).toBe(true);

    // Blocker 1 regression: existsVars Skolem rules & downstream dependents are barrierSealed; empty existsVars stays coordFree
    const skolemStrata = classifyRuleStrata([
      mkRule(
        "sk_empty",
        [pos("edge", "x", "y")],
        goal("pos_empty_ex", "x", "y"),
        undefined,
        []
      ),
      mkRule(
        "sk_gen",
        [pos("node", "x")],
        goal("skolem_rel", "x", "z"),
        undefined,
        ["z"]
      ),
      mkRule(
        "sk_down",
        [pos("skolem_rel", "x", "z")],
        goal("skolem_down", "x")
      ),
    ]);
    const skByRel = new Map(
      skolemStrata.flatMap((s) => s.relations.map((r) => [r, s] as const))
    );
    expect(skByRel.get("pos_empty_ex")).toMatchObject({
      mode: "coordFree",
      stratifiable: true,
    });
    expect(skByRel.get("skolem_rel")).toMatchObject({
      hasRetraction: true,
      mode: "barrierSealed",
      stratifiable: true,
    });
    expect(skByRel.get("skolem_down")).toMatchObject({
      hasRetraction: true,
      mode: "barrierSealed",
      stratifiable: true,
    });

    // Blocker 2 regression: unstratifiable cycle isolated into trailing stratum without tainting independent stratifiable relations
    const mixed = classifyRuleStrata([
      mkRule("m_a", [pos("b", "x")], goal("a", "x")),
      mkRule("m_b", [pos("c", "x")], goal("b", "x")),
      mkRule("m_c", [neg("a", "x")], goal("c", "x")),
      mkRule("m_good", [neg("edb", "x")], goal("good", "x")),
      mkRule("m_pos", [pos("edb", "x")], goal("indep", "x")),
    ]);
    const mixedByRel = new Map(
      mixed.flatMap((s) => s.relations.map((r) => [r, s] as const))
    );
    expect(mixedByRel.get("indep")).toMatchObject({
      mode: "coordFree",
      relations: ["indep"],
      stratifiable: true,
      stratum: 0,
    });
    expect(mixedByRel.get("good")).toMatchObject({
      hasNegation: true,
      mode: "barrierSealed",
      relations: ["good"],
      stratifiable: true,
      stratum: 1,
    });
    const unstratStratum = mixed.at(-1);
    expect(unstratStratum).toMatchObject({
      hasNegation: true,
      hasRetraction: true,
      mode: "barrierSealed",
      relations: ["a", "b", "c"],
      stratifiable: false,
      stratum: 2,
    });
  });

  it.prop(
    "classifyRuleStrata satisfies partition, topological stratification, sealed propagation & unstratifiable isolation across random rule graphs",
    {
      edgeSpecs: arr(
        Arbitrary.schema(
          Schema.Struct({
            dep: rng(0, 5),
            hasExists: Schema.Boolean,
            hasFilter: Schema.Boolean,
            head: rng(0, 4),
            isNeg: Schema.Boolean,
          })
        ),
        10,
        1
      ),
    },
    ({ edgeSpecs }) => {
      const names = ["r0", "r1", "r2", "r3", "r4", "edb"] as const;
      const rules: DatalogRule[] = edgeSpecs.map((e, i) => {
        const depName = names[e.dep] ?? "edb";
        const headName = names[e.head] ?? "r0";
        const body: DatalogRule["body"] = [
          e.isNeg ? neg(depName, "x") : pos(depName, "x"),
          ...(e.hasFilter ? [makeDeferredFilter(["x"], () => ok(true))] : []),
        ];
        return mkRule(
          `g${i}`,
          body,
          goal(headName, "x"),
          undefined,
          e.hasExists ? ["z"] : undefined
        );
      });

      const strata = classifyRuleStrata(rules);
      const defined = new Set(rules.map((r) => r.head?.rel ?? ""));
      const byRel = new Map<string, (typeof strata)[number]>();
      for (const s of strata) {
        for (const rel of s.relations) {
          expect(byRel.has(rel)).toBe(false);
          byRel.set(rel, s);
        }
      }
      expect(byRel.size).toBe(defined.size);

      const unstratList = strata.filter((s) => !s.stratifiable);
      expect(unstratList.length <= 1).toBe(true);
      if (unstratList.length === 1) {
        const last = strata.at(-1);
        expect(last?.stratifiable).toBe(false);
        expect(last?.mode).toBe("barrierSealed");
        for (const s of strata.slice(0, -1)) {
          expect(s.stratifiable).toBe(true);
          expect(s.stratum < (last?.stratum ?? -1)).toBe(true);
        }
      }

      for (const s of strata) {
        if (s.mode === "coordFree") {
          expect(s.stratifiable && !s.hasNegation && !s.hasRetraction).toBe(
            true
          );
        }
        if (!s.stratifiable) {
          continue;
        }
        for (const r of s.rules) {
          const h = r.head?.rel ?? "";
          if (Boolean(r.existsVars?.length) || r.egdEq !== undefined) {
            expect(s.mode).toBe("barrierSealed");
          }
          for (const g of r.body) {
            if (g.tag === "filter" || g.tag === "compute") {
              expect(s.mode).toBe("barrierSealed");
            } else if (g.tag === "pos" || g.tag === "neg") {
              const depS = byRel.get(g.goal.rel);
              if (depS !== undefined) {
                expect(depS.stratifiable).toBe(true);
                if (g.tag === "neg") {
                  expect(depS.stratum < s.stratum).toBe(true);
                  expect(s.mode).toBe("barrierSealed");
                } else {
                  expect(depS.stratum <= s.stratum).toBe(true);
                  if (depS.mode === "barrierSealed") {
                    expect(s.mode).toBe("barrierSealed");
                  }
                }
              } else if (g.tag === "neg") {
                expect(s.mode).toBe("barrierSealed");
                expect(byRel.get(h)?.stratum ?? 0).toBeGreaterThanOrEqual(1);
              }
            }
          }
        }
      }
    }
  );

  it.prop(
    "EpochLattice satisfies join-semilattice laws, permutation invariance & zMerge3 parity with negative retractions",
    {
      baseDs: arr(signedArb, 3),
      eA: arr(envArb, 6),
      eB: arr(envArb, 6),
      eC: arr(envArb, 4),
      lDs: arr(signedArb, 3),
      rDs: arr(signedArb, 3),
      wA: intA(0, 6),
      wB: intA(0, 6),
      wC: intA(0, 6),
    },
    ({ baseDs, eA, eB, eC, lDs, rDs, wA, wB, wC }) => {
      const [a, b, c] = [latOf(wA, eA), latOf(wB, eB), latOf(wC, eC)];
      const [ab, ba] = [joinEpochLattices(a, b), joinEpochLattices(b, a)];
      expect(
        epochLatticeEq(ab, ba) && zEq(materializeAll(ab), materializeAll(ba))
      ).toBe(true);
      expect([...ab.envelopes.keys()]).toEqual([...ba.envelopes.keys()]);

      const [abC, aBC] = [
        joinEpochLattices(ab, c),
        joinEpochLattices(a, joinEpochLattices(b, c)),
      ];
      expect(
        epochLatticeEq(abC, aBC) &&
          zEq(materializeAll(abC), materializeAll(aBC))
      ).toBe(true);
      expect(
        epochLatticeEq(joinEpochLattices(a, a), a) &&
          zEq(materializeAll(joinEpochLattices(a, a)), materializeAll(a))
      ).toBe(true);

      const dupRev = latOf(wA, [...eA, ...eA].reverse());
      expect(epochLatticeEq(a, dupRev)).toBe(true);
      for (let ep = 0; ep <= 5; ep += 1) {
        expect(
          zEq(materializeUpToEpoch(a, ep), materializeUpToEpoch(dupRev, ep))
        ).toBe(true);
      }

      const mk = (ds: readonly ZSet<string>[], w: string) =>
        latOf(
          0,
          ds.map((d, ep) => env(ep, w, d))
        );
      const base = mk(baseDs, "base");
      const [l, r] = [
        joinEpochLattices(base, mk(lDs, "left")),
        joinEpochLattices(base, mk(rDs, "right")),
      ];
      expect(
        zEq(
          materializeAll(joinEpochLattices(l, r)),
          zMerge3(materializeAll(base), materializeAll(l), materializeAll(r))
        )
      ).toBe(true);
    }
  );

  it.prop(
    "coordFree strata are order/duplicate/watermark-confluent and retraction-free on positive prefixes",
    {
      deltas: arr(posArb, 6, 1),
      split: intA(0, 6),
      w1: intA(0, 5),
      w2: intA(0, 5),
    },
    ({ deltas, split, w1, w2 }) => {
      const full = deltas.map((d, i) => env(i % 3, `w${i}`, d));
      const pref = full.slice(0, Math.min(split, full.length));
      const [o1, o2] = [
        fOut(latOf(w1, full), 10),
        fOut(latOf(w2, [...full, ...pref].reverse()), 0),
      ];
      expect(zEq(o1, o2) && zLe(fOut(latOf(w1, pref), 0), o1)).toBe(true);
    }
  );

  it.prop(
    "barrierSealed strata block before watermark and agree deterministically across divergent future epochs once sealed",
    {
      dwA: intA(0, 3),
      dwB: intA(0, 3),
      futA: arr(signedArb, 3),
      futB: arr(signedArb, 3),
      sealedDs: arr(signedArb, 5),
      target: intA(1, 4),
    },
    ({ dwA, dwB, futA, futB, sealedDs, target }) => {
      const sh = sealedDs.map((d, i) => env(i % (target + 1), `s_${i}`, d));
      const fA = futA.map((d, i) => env(target + 1 + i, `a_${i}`, d));
      const fB = futB.map((d, i) => env(target + 1 + i, `b_${i}`, d));
      expect(
        evalStratumAt(
          "barrierSealed",
          latOf(target - 1, [...sh, ...fA]),
          target,
          notZero
        )
      ).toEqual({
        currentWatermark: target - 1,
        mode: "barrierSealed",
        requiredWatermark: target,
        status: "blocked",
      });
      const rA = advanceWatermark(latOf(0, [...sh, ...fA]), target + dwA);
      const rB = advanceWatermark(
        latOf(0, [...fB, ...sh, ...sh].reverse()),
        target + dwB
      );
      expect(zEq(sOut(rA, target), sOut(rB, target))).toBe(true);
    }
  );

  it.prop(
    "RAMP-Fast preserves RampWellFormed, zero fractured reads across partial commits, and 1-RTT fast path when quiescent",
    {
      readMask: intA(1, 31),
      txSpecs: arr(
        Arbitrary.schema(
          Schema.Struct({ cM: rng(0, 31), sd: rng(1, 99), wM: rng(1, 31) })
        ),
        5,
        1
      ),
    },
    ({ readMask, txSpecs }) => {
      let store = createRampStore();
      const txs: {
        readonly ts: number;
        readonly writes: Map<string, string>;
      }[] = [];
      for (const [idx, sp] of txSpecs.entries()) {
        const ts = idx + 1;
        const writes = new Map(
          rKeys.flatMap((k, b) =>
            (sp.wM & (1 << b)) === 0
              ? []
              : [[k, `v_${ts}_${sp.sd}_${k}`] as const]
          )
        );
        txs.push({ ts, writes });
        store = rampPrepare(store, { ts, writes });
        expect(isRampWellFormed(store)).toBe(true);
        for (const [b, k] of rKeys.entries()) {
          if (writes.has(k) && (sp.cM & (1 << b)) !== 0) {
            store = rampCommitKey(store, k, ts);
            expect(isRampWellFormed(store)).toBe(true);
          }
        }
      }
      const rks = rKeys.filter((_, b) => (readMask & (1 << b)) !== 0);
      assertReadAtomic(rks, naiveRead(store, rks), rampRead(store, rks), txs);

      const quiescent = txs.reduce((s, tx) => rampCommitAll(s, tx.ts), store);
      const fast = rampRead(quiescent, rks);
      expect([
        isRampWellFormed(quiescent),
        fast.rounds,
        fast.round2Keys,
      ]).toEqual([true, 1, []]);
      expect(fast.values).toEqual(naiveRead(quiescent, rks));
    }
  );

  it.prop(
    "Anvil recovery preserves safety, WAL durability monotonicity, and eventual permanent recovery after crash quiescence",
    {
      crashed: Arbitrary.schema(Schema.Boolean),
      desired: intA(0, 10),
      dFrac: intA(0, 10),
      pIdx: arr(intA(0, 3), 15),
      step: intA(1, 3),
    },
    ({ crashed, desired, dFrac, pIdx, step }) => {
      const init = rec(desired, Math.min(desired, dFrac), crashed);
      const sched: RecoveryAction[] = [
        ...pIdx.map((i) => recActs[i] ?? "stutter"),
        "restart",
        ...rep(desired + 1, () => "reconcile" as const),
      ];
      const sim = simulateRecovery(init, sched, step);
      const r = checkRecoveryTrace(sim.trace);
      expect(
        sim.safetyPreserved &&
          sim.durableMonotone &&
          sim.recoveredAt !== undefined
      ).toBe(true);
      expect(r).toMatchObject({
        desiredConstant: true,
        durableMonotone: true,
        recovered: true,
        safetyPreserved: true,
        validRun: true,
      });
      expect(
        r.permanentlyRecoveredFrom !== undefined &&
          sim.trace.at(-1)?.durable === desired &&
          !sim.trace.at(-1)?.crashed
      ).toBe(true);
    }
  );

  it("Controls 1-6 match CoordinationElision.lean negative controls verbatim", () => {
    const [eO, eZ] = [
      env(1, "1", zSingle("k1", 1n)),
      env(1, "2", zSingle("k0", 1n)),
    ];
    const [repA, repB] = [latOf(0, [eO]), latOf(0, [eZ])];
    expect([
      zWeight(notZero(materializeAll(repA)), "k0"),
      zWeight(notZero(materializeAll(repB)), "k0"),
    ]).toEqual([1n, 0n]);
    expect([
      evalStratumAt("barrierSealed", repA, 1, notZero).status,
      evalStratumAt("barrierSealed", repB, 1, notZero).status,
    ]).toEqual(["blocked", "blocked"]);
    const [sA, sB] = [sOut(latOf(1, [eO, eZ]), 1), sOut(latOf(1, [eZ, eO]), 1)];
    expect(zEq(sA, sB) && zWeight(sA, "k0") === 0n).toBe(true);

    const partial = rampCommitKey(
      rampPrepare(createRampStore(), {
        ts: 1,
        writes: wMap(["k0", "42"], ["k1", "99"]),
      }),
      "k0",
      1
    );
    const [frac, atom] = [
      naiveRead(partial, ["k0", "k1"]),
      rampRead(partial, ["k0", "k1"]),
    ];
    expect([
      isRampWellFormed(partial),
      frac.get("k0")?.ts,
      frac.get("k1")?.ts,
    ]).toEqual([true, 1, 0]);
    expect([
      atom.rounds,
      atom.round2Keys,
      atom.values.get("k0")?.ts,
      atom.values.get("k1")?.ts,
      atom.values.get("k1")?.value,
    ]).toEqual([2, ["k1"], 1, 1, "99"]);

    const loop = simulateRecovery(
      rec(1, 0),
      rep(40, (i) => (i % 2 === 0 ? "crash" : "restart"))
    );
    expect(
      loop.safetyPreserved &&
        loop.durableMonotone &&
        loop.recoveredAt === undefined
    ).toBe(true);

    const d = zSingle("k0", -1n);
    const lat = insertEnvelope(createEpochLattice(1), env(1, "0", d));
    expect([
      zWeight(zAdd(d, d), "k0"),
      zWeight(materializeAll(joinEpochLattices(lat, lat)), "k0"),
    ]).toEqual([-2n, -1n]);

    expect(
      simulateRecovery(
        rec(1, 0),
        rep(30, () => "stutter")
      ).recoveredAt
    ).toBeUndefined();
    const stuck = simulateRecovery(
      rec(1, 0, true),
      rep(30, (i) => (i % 2 === 0 ? "reconcile" : "stutter"))
    );
    expect([stuck.recoveredAt, stuck.trace.at(-1)?.durable]).toEqual([
      undefined,
      0,
    ]);
  });

  it("enforces canonical envelope deduplication, collision resistance & fail-closed boundaries", () => {
    const sd1 = env(
      2,
      "w1",
      new Map([
        ["b", -2n],
        ["zero", 0n],
        ["a", 3n],
      ])
    );
    const sd2 = env(
      2,
      "w1",
      new Map([
        ["a", 3n],
        ["b", -2n],
      ])
    );
    expect([
      canonicalEnvelopeId(sd1) === canonicalEnvelopeId(sd2),
      latOf(2, [sd1, sd2]).envelopes.size,
    ]).toEqual([true, 1]);
    expect(
      canonicalEnvelopeId(env(1, 'w",0', new Map([["a,1", 1n]])))
    ).not.toBe(canonicalEnvelopeId(env(1, 'w",0,1', new Map([["a", 1n]]))));

    let s = rampPrepare(createRampStore(), {
      ts: 1,
      writes: wMap(["a", "old"]),
    });
    s = rampCommitKey(
      rampCommitKey(
        rampPrepare(s, { ts: 2, writes: wMap(["a", "new"]) }),
        "a",
        2
      ),
      "a",
      1
    );
    expect(naiveRead(s, ["a"]).get("a")?.value).toBe("new");

    const v0 = { md: ["k0", "k1"], ts: 1, value: "v0" };
    const tampered: RampStore = {
      partitions: new Map([
        [
          "k0",
          {
            latest: v0,
            versions: new Map([
              [0, RAMP_GENESIS_VERSION],
              [1, v0],
            ]),
          },
        ],
      ]),
    };
    expect(isRampWellFormed(tampered)).toBe(false);

    // Blocker 3 regressions: negative/float/Infinity timestamps and tampered ts=0 metadata fail isRampWellFormed
    for (const badTs of [-1, 1.5, Number.POSITIVE_INFINITY, Number.NaN]) {
      const badVer = { md: ["k0"], ts: badTs, value: "bad" };
      const badLatestStore: RampStore = {
        partitions: new Map([
          ["k0", { latest: badVer, versions: new Map([[badTs, badVer]]) }],
        ]),
      };
      const badHistStore: RampStore = {
        partitions: new Map([
          [
            "k0",
            {
              latest: RAMP_GENESIS_VERSION,
              versions: new Map([
                [0, RAMP_GENESIS_VERSION],
                [badTs, badVer],
              ]),
            },
          ],
        ]),
      };
      expect(isRampWellFormed(badLatestStore)).toBe(false);
      expect(isRampWellFormed(badHistStore)).toBe(false);
    }
    const badGenesis = { md: ["k0"], ts: 0, value: "forged" };
    const tamperedGenesisStore: RampStore = {
      partitions: new Map([
        ["k0", { latest: badGenesis, versions: new Map([[0, badGenesis]]) }],
      ]),
    };
    expect(isRampWellFormed(tamperedGenesisStore)).toBe(false);

    const nonBoolRec = {
      crashed: "false" as unknown as boolean,
      desired: 1,
      durable: 0,
    };
    const badCalls: readonly (() => unknown)[] = [
      () => createEpochLattice(-1),
      () => createEpochLattice(1.5),
      () => advanceWatermark(createEpochLattice(5), 4),
      () => insertEnvelope(createEpochLattice(0), env(-1, "w", new Map())),
      () => materializeUpToEpoch(createEpochLattice(0), -2),
      () => evalStratumAt("bogus" as StratumMode, createEpochLattice(0), 0),
      () => rampPrepare(createRampStore(), { ts: 0, writes: wMap(["a", "1"]) }),
      () => rampPrepare(createRampStore(), { ts: 1, writes: new Map() }),
      () => rampPrepare(s, { ts: 1, writes: wMap(["b", "dup"]) }),
      () => rampCommitKey(s, "a", 99),
      () => rampCommitAll(s, 99),
      () => rampCommitKey(tampered, "k0", 1),
      () => rampRead(tampered, ["k0", "k1"]),
      () => simulateRecovery(rec(1, 2), []),
      () => simulateRecovery(nonBoolRec, []),
      () => reconcileAction(rec(2, 0), 0),
      () => stepRecovery(rec(2, 0), "toString" as RecoveryAction),
      () => stepRecovery(rec(2, 0), "crash", 0),
      () => stepRecovery(rec(2, 0), "stutter", Number.NaN),
      () => stepRecovery(rec(2, 0), "restart", -1),
    ];
    for (const fn of badCalls) {
      expect(fn).toThrow();
    }

    expect([
      crashAction(rec(2, 0, true)),
      restartAction(rec(2, 0)),
      reconcileAction(rec(2, 0, true)),
      reconcileAction(rec(2, 2)),
    ]).toEqual([undefined, undefined, undefined, undefined]);
    expect(stutterAction(rec(2, 1))).toEqual(rec(2, 1));
    const badTraces: readonly (readonly [
      readonly RecState[],
      Record<string, boolean>,
    ])[] = [
      [[], { validRun: false }],
      [[rec(3, 2), rec(3, 1)], { durableMonotone: false, validRun: false }],
      [[rec(3, 0, true), rec(3, 1, true)], { validRun: false }],
      [[rec(2, 2), rec(2, 3)], { safetyPreserved: false, validRun: false }],
      [[rec(2, 1), rec(3, 1)], { desiredConstant: false, validRun: false }],
      // Blocker 4 regressions: non-boolean crashed, goal-lowering, and crash-jump forged traces MUST NOT award recovery
      [
        [
          { crashed: 0 as unknown as boolean, desired: 1, durable: 1 },
          rec(1, 1, false),
        ],
        { recovered: false, safetyPreserved: false, validRun: false },
      ],
      [
        [rec(5, 0, false), rec(0, 0, false)],
        { desiredConstant: false, recovered: false, validRun: false },
      ],
      [
        [rec(3, 0, true), rec(3, 3, false)],
        { recovered: false, validRun: false },
      ],
    ];
    for (const [tr, exp] of badTraces) {
      const report = checkRecoveryTrace(tr);
      expect(report).toMatchObject(exp);
      expect(report.recovered).toBe(false);
      expect(report.recoveredAt).toBeUndefined();
      expect(report.permanentlyRecoveredFrom).toBeUndefined();
    }
  });

  it("scales cleanly across 500 EpochLattice envelopes and 50 concurrent multi-key RAMP transactions", () => {
    const envs = rep(500, (i) =>
      env(
        i % 10,
        `node_${i % 5}`,
        zFromEntries([
          [`key_${i % 25}`, i % 3 === 0 ? -1n : 2n],
          [`key_${(i + 1) % 25}`, 1n],
        ])
      )
    );
    const rep1 = advanceWatermark(latOf(0, envs), 5);
    const rep2 = advanceWatermark(
      latOf(0, [...envs, ...envs.slice(0, 100)].reverse()),
      7
    );
    expect(
      zEq(
        sOut(rep1, 5, (z) => z),
        sOut(rep2, 5, (z) => z)
      )
    ).toBe(true);

    let store = createRampStore();
    const txs: { readonly ts: number; readonly writes: Map<string, string> }[] =
      [];
    for (let tx = 1; tx <= 50; tx += 1) {
      const [kA, kB] = [`p_${tx % 20}`, `p_${(tx + 7) % 20}`];
      const writes = wMap([kA, `v${tx}A`], [kB, `v${tx}B`]);
      txs.push({ ts: tx, writes });
      store = rampCommitKey(rampPrepare(store, { ts: tx, writes }), kA, tx);
      if (tx % 2 === 0) {
        store = rampCommitKey(store, kB, tx);
      }
    }
    const allKeys = rep(20, (i) => `p_${i}`);
    expect(isRampWellFormed(store)).toBe(true);
    assertReadAtomic(
      allKeys,
      naiveRead(store, allKeys),
      rampRead(store, allKeys),
      txs
    );
    for (let tx = 1; tx <= 50; tx += 1) {
      store = rampCommitAll(store, tx);
    }
    const fast = rampRead(store, allKeys);
    expect([fast.rounds, fast.round2Keys]).toEqual([1, []]);
  });
});
