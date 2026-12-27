import { describe, expect, it } from "@effect/vitest";
import {
  atomKey,
  BEL_F,
  BEL_T,
  BEL_U,
  DatalogEngine,
  type DatalogRule,
  type LogicWorld,
  type ProofClaim,
  rat,
  verifyProof,
  vHole,
  vRat,
  type ZSet,
  zAdd,
  zDelayStream,
  zDifferentiateStream,
  zDistinctDelta,
  zDistinctPos,
  zDredOverDelete,
  zEq,
  zFilter,
  zFromEntries,
  zIntegrateStream,
  zJoin,
  zJoinDeltaStream,
  zSingle,
  zZero,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  computeWfsRelationCone,
  DbspJoinView,
  IncrementalDatalogView,
} from "../incremental.ts";

const intSchema = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));

const zsetEntryArb = Arbitrary.schema(
  Schema.Struct({ k: intSchema(0, 4), w: intSchema(-3, 3) })
);
const zsetArb = Arbitrary.map(
  Arbitrary.array(zsetEntryArb, {
    maxLength: 6,
    minLength: 0,
  }),
  (pairs): ZSet<string> =>
    zFromEntries(pairs.map(({ k, w }) => [`k${k}`, BigInt(w)] as const))
);
const streamArb = Arbitrary.array(zsetArb, { maxLength: 5, minLength: 1 });

const edgePairArb = Arbitrary.schema(
  Schema.Struct({ u: intSchema(0, 4), v: intSchema(0, 4) })
);
const edgesArb = Arbitrary.array(edgePairArb, { maxLength: 8, minLength: 0 });

const reachRules = (): DatalogRule[] => [
  {
    body: [
      {
        goal: {
          args: [
            { name: "x", tag: "var" },
            { name: "y", tag: "var" },
          ],
          rel: "edge",
        },
        tag: "pos",
      },
    ],
    head: {
      args: [
        { name: "x", tag: "var" },
        { name: "y", tag: "var" },
      ],
      rel: "reach",
    },
    id: "reach_base",
  },
  {
    body: [
      {
        goal: {
          args: [
            { name: "x", tag: "var" },
            { name: "y", tag: "var" },
          ],
          rel: "edge",
        },
        tag: "pos",
      },
      {
        goal: {
          args: [
            { name: "y", tag: "var" },
            { name: "z", tag: "var" },
          ],
          rel: "reach",
        },
        tag: "pos",
      },
    ],
    head: {
      args: [
        { name: "x", tag: "var" },
        { name: "z", tag: "var" },
      ],
      rel: "reach",
    },
    id: "reach_step",
  },
];

const assertSnapshotParity = (
  db: DatalogEngine,
  incSnap: ReturnType<DatalogEngine["evaluateWFS"]>
): void => {
  const freshSnap = db.clone().evaluateWFS();
  expect([...incSnap.loKeys].sort()).toEqual([...freshSnap.loKeys].sort());
  expect([...incSnap.hiKeys].sort()).toEqual([...freshSnap.hiKeys].sort());
  expect([...incSnap.baseKeys].sort()).toEqual([...freshSnap.baseKeys].sort());
  expect([...incSnap.groundedByKey.keys()].sort()).toEqual(
    [...freshSnap.groundedByKey.keys()].sort()
  );
  for (const [gk, gr] of incSnap.groundedByKey) {
    expect(gr).toEqual(freshSnap.groundedByKey.get(gk));
  }
  for (const k of incSnap.loKeys) {
    const atom = incSnap.atomsByKey.get(k);
    expect(atom).toBeDefined();
    if (atom === undefined) {
      continue;
    }
    expect(db.truthOf(atom.rel, atom.args, incSnap)).toEqual(BEL_T);
    const cert = db.emitWfsCert(atom.rel, atom.args, incSnap);
    expect(cert).toBeDefined();
    if (cert !== undefined) {
      const world: LogicWorld = {
        baseFacts: cert.baseFacts,
        groundRules: cert.groundRules,
        universe: cert.universe,
      };
      const claim: ProofClaim = {
        tag: "deriv",
        target: atomKey(atom.rel, atom.args),
        world,
      };
      expect(verifyProof({ cert, tag: "deriv" }, claim)).toEqual({
        ok: true,
        truth: BEL_T,
      });
    }
  }
};

describe("W1: DBSP Stream Calculus, Proof-Guided DRed & WFS Relation Cones", () => {
  it.prop(
    "satisfies DBSP fundamental theorem D(I(s)) = s, I(D(s)) = s, linear filter invariance, exact bilinear join stream, and O(|delta|) distinct^Δ",
    { da: streamArb, db: streamArb, delta: zsetArb, prev: zsetArb },
    ({ da, db, delta, prev }) => {
      // D(I(s)) = s and I(D(s)) = s
      const di = zDifferentiateStream(zIntegrateStream(da));
      const id = zIntegrateStream(zDifferentiateStream(da));
      expect(di.length).toBe(da.length);
      expect(id.length).toBe(da.length);
      for (let t = 0; t < da.length; t += 1) {
        expect(zEq(di[t] as ZSet<string>, da[t] as ZSet<string>)).toBe(true);
        expect(zEq(id[t] as ZSet<string>, da[t] as ZSet<string>)).toBe(true);
      }

      // Linear filter self-incrementalization: D(filter(I(da))) = filter(da)
      const pred = (k: string) => k === "k0" || k === "k2" || k === "k4";
      const filtInc = zDifferentiateStream(
        zIntegrateStream(da).map((z) => zFilter(z, pred))
      );
      for (let t = 0; t < da.length; t += 1) {
        expect(
          zEq(filtInc[t] as ZSet<string>, zFilter(da[t] as ZSet<string>, pred))
        ).toBe(true);
      }

      // Delay linearity: z^-1(a + b) = z^-1(a) + z^-1(b)
      const len = Math.min(da.length, db.length);
      const daS = da.slice(0, len);
      const dbS = db.slice(0, len);
      const sumDel = zDelayStream(
        daS.map((z, t) => zAdd(z, dbS[t] as ZSet<string>))
      );
      const delA = zDelayStream(daS);
      const delB = zDelayStream(dbS);
      for (let t = 0; t < len; t += 1) {
        expect(
          zEq(
            sumDel[t] as ZSet<string>,
            zAdd(delA[t] as ZSet<string>, delB[t] as ZSet<string>)
          )
        ).toBe(true);
      }

      // Exact DBSP bilinear join stream & stateful DbspJoinView parity
      const joinDeltas = zJoinDeltaStream(daS, dbS);
      const joinIntegrated = zIntegrateStream(joinDeltas);
      const intA = zIntegrateStream(daS);
      const intB = zIntegrateStream(dbS);
      const view = new DbspJoinView();
      for (let t = 0; t < len; t += 1) {
        const expectedJoin = zJoin(
          intA[t] as ZSet<string>,
          intB[t] as ZSet<string>
        );
        expect(zEq(joinIntegrated[t] as ZSet<string>, expectedJoin)).toBe(true);
        const tick = view.step(daS[t] as ZSet<string>, dbS[t] as ZSet<string>);
        expect(zEq(tick.joinDelta, joinDeltas[t] as ZSet<string>)).toBe(true);
        expect(zEq(view.currentJoin(), expectedJoin)).toBe(true);
        expect(zEq(view.currentDistinct(), zDistinctPos(expectedJoin))).toBe(
          true
        );
        expect(
          zEq(view.currentDistinct(), view.recomputeDistinctFromJoin())
        ).toBe(true);
      }

      // Single-step zDistinctDelta exactness and support containment
      const dd = zDistinctDelta(prev, delta);
      expect(
        zEq(zAdd(zDistinctPos(prev), dd), zDistinctPos(zAdd(prev, delta)))
      ).toBe(true);
      for (const k of dd.keys()) {
        expect(delta.has(k)).toBe(true);
      }
    },
    { arbitrary: { runs: 60 } }
  );

  it("rejects dropped bilinear cross-term (Control 1 witness)", () => {
    const da = [zSingle("a", 1n), zZero<string>()];
    const db = [zZero<string>(), zSingle("b", 1n)];
    const intB = zIntegrateStream(db);
    // Broken join delta omits z^-1(I(da)) ⋈ db
    const broken = [
      zJoin(da[0] as ZSet<string>, intB[0] as ZSet<string>),
      zJoin(da[1] as ZSet<string>, intB[1] as ZSet<string>),
    ];
    const brokenInt = zIntegrateStream(broken);
    const exactInt = zIntegrateStream(zJoinDeltaStream(da, db));
    expect(brokenInt[1]?.get("a\u0000b") ?? 0n).toBe(0n);
    expect(exactInt[1]?.get("a\u0000b")).toBe(1n);
  });

  it.prop(
    "matches fresh evaluateWFS() and passes De Bruijn verifyProof() across random positive insert/retract/cycle/diamond sequences via proof-guided DRed",
    {
      batch1: edgesArb,
      batch2: edgesArb,
      batch3: edgesArb,
      retract1: edgesArb,
    },
    ({ batch1, batch2, batch3, retract1 }) => {
      const db = new DatalogEngine();
      for (const r of reachRules()) {
        db.addRule(r);
      }
      for (const { u, v } of batch1) {
        db.assertFact("edge", [vRat(rat(BigInt(u))), vRat(rat(BigInt(v)))]);
      }

      const view = new IncrementalDatalogView(db);
      const snap0 = view.snapshot();
      assertSnapshotParity(db, snap0);

      // O(1) snapshot cache hit at unchanged version in IncrementalDatalogView
      const snap0Again = view.snapshot();
      expect(snap0Again).toBe(snap0);

      // Pure incremental insertion batch
      for (const { u, v } of batch2) {
        db.assertFact("edge", [vRat(rat(BigInt(u))), vRat(rat(BigInt(v)))]);
      }
      const snap1 = view.snapshot();
      assertSnapshotParity(db, snap1);

      // Simultaneous retraction + insertion batch (triggers proof-guided DRed)
      for (const { u, v } of retract1) {
        db.retractFact("edge", [vRat(rat(BigInt(u))), vRat(rat(BigInt(v)))]);
      }
      for (const { u, v } of batch3) {
        db.assertFact("edge", [vRat(rat(BigInt(u))), vRat(rat(BigInt(v)))]);
      }
      const snap2 = view.snapshot();
      assertSnapshotParity(db, snap2);
      expect(view.stats().fullRecomputes).toBe(1);
    },
    { arbitrary: { runs: 40 } }
  );

  it("handles cyclic self-support deletion, diamond re-derivation, base-derived transitions, and non-monotone negation fallback", () => {
    // 1. Cyclic self-support (Control 5): 0->1, 1->2, 2->1; retract 0 must eliminate phantom {1,2}
    const db = new DatalogEngine();
    for (const r of reachRules()) {
      db.addRule(r);
    }
    const n0 = vRat(rat(0n));
    const n1 = vRat(rat(1n));
    const n2 = vRat(rat(2n));
    db.assertFact("edge", [n0, n1]);
    db.assertFact("edge", [n1, n2]);
    db.assertFact("edge", [n2, n1]);
    const view = new IncrementalDatalogView(db);
    expect(db.truthOf("reach", [n0, n2], view.snapshot())).toEqual(BEL_T);
    db.retractFact("edge", [n0, n1]);
    const afterCycleDel = view.snapshot();
    expect(db.truthOf("reach", [n0, n1], afterCycleDel)).toEqual(BEL_F);
    expect(db.truthOf("reach", [n0, n2], afterCycleDel)).toEqual(BEL_F);
    expect(db.truthOf("reach", [n1, n2], afterCycleDel)).toEqual(BEL_T);
    expect(view.stats().incrementalDredRuns).toBe(1);
    assertSnapshotParity(db, afterCycleDel);

    // 2. Diamond alternative proof (Control 3): a(0)->c(2) and b(1)->c(2); retract a(0) keeps c(2) with fresh valid cert
    const d2 = new DatalogEngine();
    d2.addRule({
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "a" }, tag: "pos" },
      ],
      head: { args: [{ tag: "val", value: n2 }], rel: "c" },
      id: "r_a",
    });
    d2.addRule({
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "b" }, tag: "pos" },
      ],
      head: { args: [{ tag: "val", value: n2 }], rel: "c" },
      id: "r_b",
    });
    d2.assertFact("a", [n0]);
    d2.assertFact("b", [n1]);
    const v2 = new IncrementalDatalogView(d2);
    expect(d2.truthOf("c", [n2], v2.snapshot())).toEqual(BEL_T);
    d2.retractFact("a", [n0]);
    const sDiamond = v2.snapshot();
    expect(d2.truthOf("c", [n2], sDiamond)).toEqual(BEL_T);
    expect(v2.stats().incrementalDredRuns).toBe(1);
    assertSnapshotParity(d2, sDiamond);
    const whyC = d2.why("c", [n2], sDiamond);
    expect(whyC.kind).toBe("derived");
    if (whyC.kind === "derived") {
      expect(whyC.ruleId).toBe("r_b");
    }

    // 3. Derived-to-base promotion + base-to-derived demotion
    d2.assertFact("c", [n2]);
    const sPromoted = v2.snapshot();
    expect(d2.why("c", [n2], sPromoted).kind).toBe("base");
    assertSnapshotParity(d2, sPromoted);
    d2.retractFact("c", [n2]);
    const sDemoted = v2.snapshot();
    expect(d2.why("c", [n2], sDemoted).kind).toBe("derived");
    assertSnapshotParity(d2, sDemoted);

    // 4. Non-monotone negation (Control 6): falls back cleanly to full WFS
    const dNeg = new DatalogEngine();
    dNeg.addRule({
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "dom" }, tag: "pos" },
        { goal: { args: [{ name: "x", tag: "var" }], rel: "blk" }, tag: "neg" },
      ],
      head: { args: [{ name: "x", tag: "var" }], rel: "allow" },
      id: "r_allow",
    });
    dNeg.assertFact("dom", [n0]);
    const vNeg = new IncrementalDatalogView(dNeg);
    expect(dNeg.truthOf("allow", [n0], vNeg.snapshot())).toEqual(BEL_T);
    dNeg.assertFact("blk", [n0]);
    expect(dNeg.truthOf("allow", [n0], vNeg.snapshot())).toEqual(BEL_F);
    expect(vNeg.stats().fullRecomputes).toBe(2);

    // 5. WfsConeClosed covers BOTH pos & neg edges and fails closed on EGDs, unsafe neg/head vars, and opaque vals
    const cone = computeWfsRelationCone(dNeg.rules, ["allow"]);
    expect(cone).toEqual(new Set(["allow", "dom", "blk"]));
    const egdRule: DatalogRule = {
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "dom" }, tag: "pos" },
      ],
      egdEq: [
        { name: "x", tag: "var" },
        { tag: "val", value: n0 },
      ],
      id: "r_egd",
    };
    expect(computeWfsRelationCone([egdRule], ["dom"])).toBeUndefined();
    // Non-range-restricted neg variable fails closed
    expect(
      computeWfsRelationCone(
        [
          {
            body: [
              {
                goal: { args: [{ name: "x", tag: "var" }], rel: "dom" },
                tag: "pos",
              },
              {
                goal: { args: [{ name: "y", tag: "var" }], rel: "blk" },
                tag: "neg",
              },
            ],
            head: { args: [{ name: "x", tag: "var" }], rel: "out" },
            id: "r_unsafe_neg",
          },
        ],
        ["out"]
      )
    ).toBeUndefined();
    // Unbound head variable fails closed
    expect(
      computeWfsRelationCone(
        [
          {
            body: [
              {
                goal: { args: [{ name: "x", tag: "var" }], rel: "dom" },
                tag: "pos",
              },
            ],
            head: { args: [{ name: "y", tag: "var" }], rel: "out" },
            id: "r_unsafe_head",
          },
        ],
        ["out"]
      )
    ).toBeUndefined();
    // Opaque hole literal fails closed
    expect(
      computeWfsRelationCone(
        [
          {
            body: [
              {
                goal: { args: [{ tag: "val", value: vHole("h") }], rel: "dom" },
                tag: "pos",
              },
            ],
            head: { args: [{ tag: "val", value: n0 }], rel: "out" },
            id: "r_opaque",
          },
        ],
        ["out"]
      )
    ).toBeUndefined();
    // Risk 1: maxAlternations < 2 falls back to full evaluateWFS (no premature converged: true)
    const dAlt1 = new DatalogEngine();
    const vAlt1 = new IncrementalDatalogView(dAlt1, 1);
    expect(vAlt1.snapshot().converged).toBe(true);
    dAlt1.assertFact("a", [n0]);
    expect(vAlt1.snapshot().converged).toBe(
      dAlt1.clone().evaluateWFS(1).converged
    );

    // 6. zDredOverDelete terminates even on cyclic input and skips empty deletion
    expect(zDredOverDelete(new Set(), new Map([["a", ["b"]]])).size).toBe(0);
    expect(
      zDredOverDelete(
        new Set(["b"]),
        new Map([
          ["a", ["b"]],
          ["b", ["a"]],
        ])
      )
    ).toEqual(new Set(["b", "a"]));

    // 7. Blocker 3 regression: unschedulable eq goal must NOT be swallowed silently
    const dUnsched = new DatalogEngine();
    dUnsched.addRule({
      body: [
        { goal: { args: [{ name: "z", tag: "var" }], rel: "p" }, tag: "pos" },
        {
          left: { name: "x", tag: "var" },
          right: { name: "y", tag: "var" },
          tag: "eq",
        },
      ],
      head: { args: [{ tag: "val", value: n1 }], rel: "out" },
      id: "r_unsched",
    });
    const vUnsched = new IncrementalDatalogView(dUnsched);
    expect(vUnsched.snapshot().converged).toBe(true);
    dUnsched.assertFact("p", [n1]);
    const sUnsched = vUnsched.snapshot();
    expect(sUnsched.converged).toBe(false);
    expect(sUnsched.steering?.tag).toBe("wait");
    expect(dUnsched.truthOf("p", [n1], sUnsched)).toEqual(BEL_U);

    // 8. Blocker 4 regression: alternative & base-promoted ground rules preserved for verifyWfsWorld
    const dAlt = new DatalogEngine();
    dAlt.addRule({
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "a" }, tag: "pos" },
      ],
      head: { args: [{ tag: "val", value: n1 }], rel: "c" },
      id: "r_a",
    });
    dAlt.addRule({
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "b" }, tag: "pos" },
      ],
      head: { args: [{ tag: "val", value: n1 }], rel: "c" },
      id: "r_b",
    });
    dAlt.assertFact("a", [n1]);
    dAlt.assertFact("b", [n1]);
    const vAlt = new IncrementalDatalogView(dAlt);
    vAlt.snapshot();
    dAlt.assertFact("d", [n2]);
    const sAlt = vAlt.snapshot();
    expect(sAlt.groundedByKey.size).toBe(2);
    assertSnapshotParity(dAlt, sAlt);
    // Also test canonical posKeys order when seeding on 2nd positive goal (Risk 2)
    const dOrd = new DatalogEngine();
    dOrd.addRule({
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "p" }, tag: "pos" },
        { goal: { args: [{ name: "x", tag: "var" }], rel: "q" }, tag: "pos" },
      ],
      head: { args: [{ name: "x", tag: "var" }], rel: "pq" },
      id: "r_pq",
    });
    dOrd.assertFact("p", [n1]);
    const vOrd = new IncrementalDatalogView(dOrd);
    vOrd.snapshot();
    dOrd.assertFact("q", [n1]);
    const sOrd = vOrd.snapshot();
    const freshOrd = dOrd.clone().evaluateWFS();
    expect(dOrd.why("pq", [n1], sOrd)).toEqual(dOrd.why("pq", [n1], freshOrd));
    assertSnapshotParity(dOrd, sOrd);

    // 9. Blocker 1 & 2 regressions in IncrementalDatalogView: never cache steering/guard or stale in-place mutations
    const dMut = new DatalogEngine();
    dMut.assertFact("a", [n1]);
    dMut.addRule({
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "a" }, tag: "pos" },
      ],
      head: { args: [{ name: "x", tag: "var" }], rel: "b" },
      id: "r_b",
    });
    const vMut = new IncrementalDatalogView(dMut);
    const ms1 = vMut.snapshot();
    expect(vMut.snapshot()).toBe(ms1);
    // In-place rule swap preserving rules.length
    dMut.rules[0] = {
      body: [
        { goal: { args: [{ name: "x", tag: "var" }], rel: "a" }, tag: "pos" },
      ],
      head: { args: [{ name: "x", tag: "var" }], rel: "c" },
      id: "r_c",
    };
    expect(vMut.snapshot().loKeys.has(atomKey("c", [n1]))).toBe(true);
    // In-place schema swap preserving schemas.size
    dMut.declareRelation("c", [{ tag: "int" }]);
    expect(vMut.snapshot().converged).toBe(true);
    dMut.schemas.set("c", [{ tag: "str" }]);
    expect(vMut.snapshot().steering?.tag).toBe("err");
    // In-place baseFacts weight flip 1n -> -1n preserving map size
    const dFlip = new DatalogEngine();
    dFlip.assertFact("a", [n1]);
    const vFlip = new IncrementalDatalogView(dFlip);
    const kA1 = atomKey("a", [n1]);
    expect(vFlip.snapshot().loKeys.has(kA1)).toBe(true);
    (dFlip.baseFacts as Map<string, bigint>).set(kA1, -1n);
    expect(vFlip.snapshot().loKeys.has(kA1)).toBe(false);
  });

  it.prop(
    "preserves converged WFS truthOf on all target relations across arbitrary base edits outside computeWfsRelationCone",
    {
      blkVals: Arbitrary.array(Arbitrary.schema(intSchema(0, 4)), {
        maxLength: 4,
        minLength: 0,
      }),
      domVals: Arbitrary.array(Arbitrary.schema(intSchema(0, 4)), {
        maxLength: 4,
        minLength: 0,
      }),
      extVals: Arbitrary.array(Arbitrary.schema(intSchema(0, 4)), {
        maxLength: 4,
        minLength: 0,
      }),
    },
    ({ blkVals, domVals, extVals }) => {
      const db = new DatalogEngine();
      db.addRule({
        body: [
          {
            goal: { args: [{ name: "x", tag: "var" }], rel: "dom" },
            tag: "pos",
          },
          {
            goal: { args: [{ name: "x", tag: "var" }], rel: "blk" },
            tag: "neg",
          },
        ],
        head: { args: [{ name: "x", tag: "var" }], rel: "allow" },
        id: "r_allow",
      });
      db.addRule({
        body: [
          {
            goal: { args: [{ name: "x", tag: "var" }], rel: "ext" },
            tag: "pos",
          },
          {
            goal: { args: [{ name: "x", tag: "var" }], rel: "ext_blk" },
            tag: "neg",
          },
        ],
        head: { args: [{ name: "x", tag: "var" }], rel: "ext_out" },
        id: "r_ext",
      });
      for (const x of domVals) {
        db.assertFact("dom", [vRat(rat(BigInt(x)))]);
      }
      for (const x of blkVals) {
        db.assertFact("blk", [vRat(rat(BigInt(x)))]);
      }
      const cone = computeWfsRelationCone(db.rules, ["allow"], db.schemas);
      expect(cone).toEqual(new Set(["allow", "dom", "blk"]));
      expect(cone?.has("ext")).toBe(false);
      const before = db.evaluateWFS();
      for (const x of extVals) {
        db.assertFact("ext", [vRat(rat(BigInt(x)))]);
      }
      const after = db.evaluateWFS();
      expect(before.converged && after.converged).toBe(true);
      for (let i = 0; i <= 4; i += 1) {
        const v = vRat(rat(BigInt(i)));
        expect(db.truthOf("allow", [v], after)).toEqual(
          db.truthOf("allow", [v], before)
        );
      }
    },
    { arbitrary: { runs: 30 } }
  );
});
