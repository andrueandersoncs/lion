import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { buildPosIndex, createEgdClassIndex } from "../datalog-egd.ts";
import { matchRuleBody } from "../datalog-ir.ts";
import { verifyWfsWorld } from "../datalog-verify.ts";
import {
  atomKey,
  type BodyGoal,
  type CNF,
  CongruenceEngine,
  checkCongCert,
  checkFarkasSplitCert,
  checkRupCert,
  checkWfsCert,
  DatalogEngine,
  type FTerm,
  ftApp,
  ftConst,
  type GroundAtom,
  type LinIneq,
  type Lit,
  matchBody,
  RAT_ZERO,
  rat,
  ratAdd,
  ratCmp,
  ratIsInt,
  ratMul,
  solveLIA,
  solveLRA,
  solveSat,
  type Val,
  vArr,
  valKey,
  vRat,
  vStr,
} from "../index.ts";

const intBetween = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));

const ratFromPair = (n: number, d: number) => rat(BigInt(n), BigInt(d));

const ratPairSchema = Schema.Struct({
  d: intBetween(1, 3),
  n: intBetween(-4, 4),
});

const linIneqArb3 = Arbitrary.map(
  Arbitrary.schema(
    Schema.Struct({
      c0: ratPairSchema,
      c1: ratPairSchema,
      c2: ratPairSchema,
      rhsD: intBetween(1, 3),
      rhsN: intBetween(-6, 6),
      strict: Schema.Boolean,
    })
  ),
  (raw): LinIneq => ({
    coeffs: [raw.c0, raw.c1, raw.c2].map((c) => ratFromPair(c.n, c.d)),
    rhs: ratFromPair(raw.rhsN, raw.rhsD),
    strict: raw.strict,
  })
);

const intLinIneqArb2 = Arbitrary.map(
  Arbitrary.schema(
    Schema.Struct({
      c0: intBetween(-3, 3),
      c1: intBetween(-3, 3),
      rhs: intBetween(-5, 5),
      strict: Schema.Boolean,
    })
  ),
  (raw): LinIneq => ({
    coeffs: [rat(BigInt(raw.c0)), rat(BigInt(raw.c1))],
    rhs: rat(BigInt(raw.rhs)),
    strict: raw.strict,
  })
);

const evalLin = (ineq: LinIneq, model: readonly ReturnType<typeof rat>[]) =>
  ineq.coeffs.reduce(
    (s, c, j) => ratAdd(s, ratMul(c, model[j] ?? RAT_ZERO)),
    RAT_ZERO
  );

const checkModelSat = (
  sys: readonly LinIneq[],
  model: readonly ReturnType<typeof rat>[]
): boolean =>
  sys.every((ineq) => {
    const cmp = ratCmp(evalLin(ineq, model), ineq.rhs);
    return ineq.strict ? cmp < 0 : cmp <= 0;
  });

const litArb = (maxVar: number) =>
  Arbitrary.schema(
    Schema.Struct({
      pos: Schema.Boolean,
      v: intBetween(1, maxVar),
    })
  );

const cnfArb = (maxVar: number, maxClauses: number) =>
  Arbitrary.array(
    Arbitrary.array(litArb(maxVar), { maxLength: 4, minLength: 1 }),
    { maxLength: maxClauses, minLength: 1 }
  );

const checkSatModel = (cnf: CNF, model: ReadonlyMap<number, boolean>) =>
  cnf.every((cl) =>
    cl.some((l) => {
      const v = model.get(l.v);
      return v !== undefined && (l.pos ? v : !v);
    })
  );

const buildPhp = (pigeons: number, holes: number): CNF => {
  const v = (p: number, h: number) => p * holes + h + 1;
  const clauses: Lit[][] = [];
  for (let p = 0; p < pigeons; p++) {
    clauses.push(
      Array.from({ length: holes }, (_, h) => ({ pos: true, v: v(p, h) }))
    );
  }
  for (let h = 0; h < holes; h++) {
    for (let p1 = 0; p1 < pigeons; p1++) {
      for (let p2 = p1 + 1; p2 < pigeons; p2++) {
        clauses.push([
          { pos: false, v: v(p1, h) },
          { pos: false, v: v(p2, h) },
        ]);
      }
    }
  }
  return clauses;
};

describe("W2 @lionlang/core: Dual Simplex LRA/LIA", () => {
  it.prop(
    "solveLRA produces exact satisfying models or verified Farkas certificates",
    {
      sys: Arbitrary.array(linIneqArb3, { maxLength: 7, minLength: 1 }),
    },
    ({ sys }) => {
      const res = solveLRA(sys);
      expect(res.status === "sat" || res.status === "unsat").toBe(true);
      if (res.status === "sat") {
        expect(checkModelSat(sys, res.model)).toBe(true);
      } else if (res.status === "unsat") {
        expect(checkFarkasSplitCert(sys, res.cert, "real")).toBe(true);
      }
    }
  );

  it.prop(
    "solveLIA produces exact integer models or verified Farkas-split certificates",
    {
      sys: Arbitrary.array(intLinIneqArb2, { maxLength: 6, minLength: 1 }),
    },
    ({ sys }) => {
      const res = solveLIA(sys, 256);
      if (res.status === "sat") {
        expect(res.model.every(ratIsInt)).toBe(true);
        expect(checkModelSat(sys, res.model)).toBe(true);
      } else if (res.status === "unsat") {
        expect(checkFarkasSplitCert(sys, res.cert, "int")).toBe(true);
      }
    }
  );

  it("distinguishes strict vs non-strict infinitesimal boundaries and degenerate zero rows", () => {
    const strictUnsat: LinIneq[] = [
      { coeffs: [rat(1n)], rhs: rat(1n), strict: true },
      { coeffs: [rat(-1n)], rhs: rat(-1n), strict: false },
    ];
    const rStrict = solveLRA(strictUnsat);
    expect(rStrict.status).toBe("unsat");
    if (rStrict.status === "unsat") {
      expect(checkFarkasSplitCert(strictUnsat, rStrict.cert, "real")).toBe(
        true
      );
    }

    const nonStrictSat: LinIneq[] = [
      { coeffs: [rat(1n)], rhs: rat(1n), strict: false },
      { coeffs: [rat(-1n)], rhs: rat(-1n), strict: false },
    ];
    const rSat = solveLRA(nonStrictSat);
    expect(rSat.status).toBe("sat");
    if (rSat.status === "sat") {
      expect(checkModelSat(nonStrictSat, rSat.model)).toBe(true);
    }

    const zeroStrictUnsat: LinIneq[] = [
      { coeffs: [rat(0n)], rhs: rat(0n), strict: true },
    ];
    const rZero = solveLRA(zeroStrictUnsat);
    expect(rZero.status).toBe("unsat");
    if (rZero.status === "unsat") {
      expect(checkFarkasSplitCert(zeroStrictUnsat, rZero.cert, "real")).toBe(
        true
      );
    }
  });

  it("scales beyond Fourier-Motzkin exponential blowup on 25-variable systems (SAT & UNSAT)", () => {
    const n = 25;
    const mkVec = (entries: readonly (readonly [number, bigint])[]) => {
      const v = Array.from({ length: n }, () => RAT_ZERO);
      for (const [i, c] of entries) {
        v[i] = rat(c);
      }
      return v;
    };
    const base: LinIneq[] = [];
    for (let i = 0; i < n; i++) {
      base.push({ coeffs: mkVec([[i, -1n]]), rhs: rat(0n), strict: false });
      base.push({ coeffs: mkVec([[i, 1n]]), rhs: rat(100n), strict: false });
    }
    for (let i = 0; i < n - 1; i++) {
      base.push({
        coeffs: mkVec([
          [i, 1n],
          [i + 1, -1n],
        ]),
        rhs: rat(-1n),
        strict: true,
      });
    }
    const satRes = solveLRA(base);
    expect(satRes.status).toBe("sat");
    if (satRes.status === "sat") {
      expect(checkModelSat(base, satRes.model)).toBe(true);
    }

    // Close the chain with x_{n-1} - x_0 <= 24 (contradicting 24 strict steps of > 1!)
    const unsatSys: LinIneq[] = [
      ...base,
      {
        coeffs: mkVec([
          [n - 1, 1n],
          [0, -1n],
        ]),
        rhs: rat(24n),
        strict: false,
      },
    ];
    const unsatRes = solveLRA(unsatSys);
    expect(unsatRes.status).toBe("unsat");
    if (unsatRes.status === "unsat") {
      expect(checkFarkasSplitCert(unsatSys, unsatRes.cert, "real")).toBe(true);
    }
  });
});

describe("W2 @lionlang/core: CDCL 2WL + 1-UIP + VSIDS + Luby SAT", () => {
  it.prop(
    "solveSat returns exact satisfying models or verified LRAT-hinted RUP certificates",
    { cnf: cnfArb(6, 20) },
    ({ cnf }) => {
      const res = solveSat(cnf);
      if (res.status === "sat") {
        expect(checkSatModel(cnf, res.model)).toBe(true);
      } else {
        expect(checkRupCert(cnf, res.steps)).toBe(true);
      }
    }
  );

  it("handles duplicate literals, tautologies, and empty clauses with verified RUP proofs", () => {
    const dupUnsat: CNF = [
      [
        { pos: true, v: 1 },
        { pos: true, v: 1 },
      ],
      [
        { pos: false, v: 1 },
        { pos: false, v: 1 },
      ],
    ];
    const rDup = solveSat(dupUnsat);
    expect(rDup.status).toBe("unsat");
    if (rDup.status === "unsat") {
      expect(checkRupCert(dupUnsat, rDup.steps)).toBe(true);
    }

    const tautUnsat: CNF = [
      [
        { pos: true, v: 1 },
        { pos: false, v: 1 },
      ],
      [
        { pos: true, v: 2 },
        { pos: true, v: 2 },
      ],
      [{ pos: false, v: 2 }],
    ];
    const rTaut = solveSat(tautUnsat);
    expect(rTaut.status).toBe("unsat");
    if (rTaut.status === "unsat") {
      expect(checkRupCert(tautUnsat, rTaut.steps)).toBe(true);
    }

    // Explicit empty input clauses (both leading and after a deduplicated clause)
    for (const emptyCnf of [
      [[]] as CNF,
      [
        [
          { pos: true, v: 1 },
          { pos: true, v: 1 },
        ],
        [],
      ] as CNF,
    ]) {
      const rEmpty = solveSat(emptyCnf);
      expect(rEmpty.status).toBe("unsat");
      if (rEmpty.status === "unsat") {
        expect(checkRupCert(emptyCnf, rEmpty.steps)).toBe(true);
      }
    }

    // Trivially SAT formula succeeds even with maxConflicts = 0
    const trivSat = solveSat([[{ pos: true, v: 1 }]], 0);
    expect(trivSat.status).toBe("sat");
  });

  it("refutes Pigeonhole Principle PHP(4,3), PHP(5,4), and PHP(6,5) exercising Luby restarts with verified RUP certificates", () => {
    for (const [p, h, minSteps] of [
      [4, 3, 1],
      [5, 4, 1],
      [6, 5, 64],
    ] as const) {
      const php = buildPhp(p, h);
      const res = solveSat(php, 50_000);
      expect(res.status).toBe("unsat");
      if (res.status === "unsat") {
        expect(res.steps.length).toBeGreaterThanOrEqual(minSteps);
        expect(checkRupCert(php, res.steps)).toBe(true);
      }
    }
  });
});

describe("W2 @lionlang/core: Selectivity Join Planner & Canonical posKeys", () => {
  const relNames = ["a", "b", "c"] as const;
  const edgeArb = Arbitrary.schema(
    Schema.Struct({
      r: intBetween(0, 2),
      x: intBetween(0, 4),
      y: intBetween(0, 4),
    })
  );

  it.prop(
    "produces exact match-set, canonical posKeys, and verified WFS certificates across join orders",
    {
      edges: Arbitrary.array(edgeArb, { maxLength: 18, minLength: 0 }),
    },
    ({ edges }) => {
      const eng = new DatalogEngine();
      for (const e of edges) {
        eng.assertFact(relNames[e.r] as string, [
          vRat(rat(BigInt(e.x))),
          vRat(rat(BigInt(e.y))),
        ]);
      }
      eng.addRule({
        body: [
          {
            goal: {
              args: [
                { name: "x", tag: "var" },
                { name: "y", tag: "var" },
              ],
              rel: "a",
            },
            tag: "pos",
          },
          {
            goal: {
              args: [
                { name: "y", tag: "var" },
                { name: "z", tag: "var" },
              ],
              rel: "b",
            },
            tag: "pos",
          },
          {
            goal: {
              args: [
                { name: "z", tag: "var" },
                { name: "w", tag: "var" },
              ],
              rel: "c",
            },
            tag: "pos",
          },
        ],
        head: {
          args: [
            { name: "x", tag: "var" },
            { name: "w", tag: "var" },
          ],
          rel: "path",
        },
        id: "r_chain",
      });
      const snap = eng.evaluateWFS();
      const activeBase = new Set(eng.activeBaseAtoms().keys());
      for (const k of snap.loKeys) {
        if (k.startsWith("path(")) {
          const atom = snap.atomsByKey.get(k);
          expect(atom).toBeDefined();
          if (atom) {
            const cert = eng.emitWfsCert(atom.rel, atom.args, snap);
            expect(cert).toBeDefined();
            if (cert) {
              expect(checkWfsCert(cert, cert, k)).toBe(true);
              expect(
                verifyWfsWorld(
                  eng.rules,
                  eng.schemas,
                  activeBase,
                  eng.valToTerm,
                  {
                    baseFacts: cert.baseFacts,
                    groundRules: cert.groundRules,
                    universe: cert.universe,
                  },
                  snap
                )
              ).toBe(true);
            }
          }
          const instances = [...snap.groundedByKey.values()].filter(
            (g) => g.ruleId === "r_chain" && g.head === k
          );
          expect(instances.length).toBeGreaterThan(0);
          for (const g of instances) {
            expect(g.posBody.length).toBe(3);
            expect(g.posBody[0]?.startsWith("a(")).toBe(true);
            expect(g.posBody[1]?.startsWith("b(")).toBe(true);
            expect(g.posBody[2]?.startsWith("c(")).toBe(true);
          }
        }
      }
    }
  );

  it("avoids intermediate Cartesian blowup on sparse-last joins while preserving canonical posKeys", () => {
    const atoms: GroundAtom[] = [];
    for (let i = 0; i < 300; i++) {
      atoms.push({
        args: [vRat(rat(BigInt(i))), vRat(rat(BigInt(i)))],
        rel: "big1",
      });
      atoms.push({
        args: [vRat(rat(BigInt(i))), vRat(rat(BigInt(i)))],
        rel: "big2",
      });
    }
    atoms.push({ args: [vRat(rat(42n))], rel: "tiny" });

    const body: BodyGoal[] = [
      {
        goal: {
          args: [
            { name: "x", tag: "var" },
            { name: "y", tag: "var" },
          ],
          rel: "big1",
        },
        tag: "pos",
      },
      {
        goal: {
          args: [
            { name: "w", tag: "var" },
            { name: "z", tag: "var" },
          ],
          rel: "big2",
        },
        tag: "pos",
      },
      {
        goal: {
          args: [{ name: "z", tag: "var" }],
          rel: "tiny",
        },
        tag: "pos",
      },
    ];
    const cong = new CongruenceEngine();
    const res = matchBody(body, atoms, new Set(), cong, (v) => ftConst(v));
    expect(res.states.length).toBe(300);
    for (const s of res.states) {
      expect(s.posKeys[0]?.startsWith("big1(")).toBe(true);
      expect(s.posKeys[1]?.startsWith("big2(")).toBe(true);
      expect(s.posKeys[2]).toBe(atomKey("tiny", [vRat(rat(42n))]));
    }
  });

  it.prop(
    "semi-naive matchRuleBody matches full matchBody with canonical posKeys across interleaved pos/neg/eq goals",
    {
      edges: Arbitrary.array(edgeArb, { maxLength: 14, minLength: 1 }),
    },
    ({ edges }) => {
      const atoms: GroundAtom[] = [];
      const seen = new Set<string>();
      for (const e of edges) {
        const a: GroundAtom = {
          args: [vRat(rat(BigInt(e.x))), vRat(rat(BigInt(e.y)))],
          rel: relNames[e.r] as string,
        };
        const k = atomKey(a.rel, a.args);
        if (!seen.has(k)) {
          seen.add(k);
          atoms.push(a);
        }
      }
      const negBlocked = new Set(
        atoms.filter((a) => a.rel === "c").map((a) => atomKey(a.rel, a.args))
      );
      const body: BodyGoal[] = [
        {
          goal: {
            args: [
              { name: "x", tag: "var" },
              { name: "y", tag: "var" },
            ],
            rel: "a",
          },
          tag: "pos",
        },
        {
          goal: {
            args: [
              { name: "x", tag: "var" },
              { name: "y", tag: "var" },
            ],
            rel: "c",
          },
          tag: "neg",
        },
        {
          left: { name: "y", tag: "var" },
          right: { name: "y2", tag: "var" },
          tag: "eq",
        },
        {
          goal: {
            args: [
              { name: "y2", tag: "var" },
              { name: "z", tag: "var" },
            ],
            rel: "b",
          },
          tag: "pos",
        },
      ];
      const cong = new CongruenceEngine();
      const posIdx = buildPosIndex(atoms);
      const full = matchBody(body, atoms, negBlocked, cong, (v) => ftConst(v));
      const deltaByRel = new Map<string, readonly GroundAtom[]>([
        ["a", posIdx.byRel.get("a") ?? []],
        ["b", posIdx.byRel.get("b") ?? []],
      ]);
      const semi = matchRuleBody(
        body,
        posIdx,
        negBlocked,
        cong,
        (v) => ftConst(v),
        { negKeys: [], posKeys: [] },
        deltaByRel
      );
      const sig = (s: { readonly posKeys: readonly string[] }) =>
        s.posKeys.join("|");
      expect([...new Set(semi.states.map(sig))].sort()).toEqual(
        [...new Set(full.states.map(sig))].sort()
      );
      for (const s of semi.states) {
        expect(s.posKeys.length).toBe(2);
        expect(s.posKeys[0]?.startsWith("a(")).toBe(true);
        expect(s.posKeys[1]?.startsWith("b(")).toBe(true);
      }
    }
  );
});

describe("W2 @lionlang/core: CongruenceEngine Stateful Undo-Trail Checkpoint/Rollback", () => {
  const mkTerm = (id: number): FTerm =>
    id < 4
      ? ftConst(vStr(`c${id}`))
      : ftApp("f", [ftConst(vStr(`c${id - 4}`))]);

  const opArb = Arbitrary.schema(
    Schema.Struct({
      a: intBetween(0, 7),
      b: intBetween(0, 7),
      kind: intBetween(0, 2), // 0=register, 1=assertEq, 2=checkpoint
    })
  );

  it.prop(
    "rollback restores exact CongruenceEngine state, proofs, rigid conflicts, and KBO cache",
    {
      after: Arbitrary.array(opArb, { maxLength: 8, minLength: 1 }),
      before: Arbitrary.array(opArb, { maxLength: 6, minLength: 0 }),
    },
    ({ after, before }) => {
      const eng = new CongruenceEngine();
      const applyOp = (op: { a: number; b: number; kind: number }) => {
        if (op.kind === 0) {
          eng.register(mkTerm(op.a));
        } else if (op.kind === 1) {
          eng.assertEq(mkTerm(op.a), mkTerm(op.b));
        }
      };
      for (const op of before) {
        applyOp(op);
      }
      const baseline = eng.clone();
      const cp = eng.checkpoint();
      for (const op of after) {
        if (op.kind === 2) {
          eng.checkpoint();
        } else {
          applyOp(op);
        }
      }
      // Exercise KBO cache before rollback
      eng.inventSkolem("sk", [mkTerm(0)]);
      eng.rollback(cp);

      expect(eng.eqs.length).toBe(baseline.eqs.length);
      expect(eng.mergeVersion).toBeGreaterThan(baseline.mergeVersion);
      expect(Boolean(eng.findRigidConflict())).toBe(
        Boolean(baseline.findRigidConflict())
      );

      for (let i = 0; i < 8; i++) {
        for (let j = 0; j < 8; j++) {
          const [ti, tj] = [mkTerm(i), mkTerm(j)];
          const eqAfter = eng.areEqual(ti, tj);
          const eqBase = baseline.areEqual(ti, tj);
          expect(eqAfter).toBe(eqBase);
          if (eqAfter) {
            const cert = eng.explain(ti, tj);
            expect(cert).toBeDefined();
            if (cert) {
              expect(checkCongCert(eng.eqs, cert, ti, tj)).toBe(true);
            }
          }
        }
      }
      // Subsequent merges after rollback stay sound and verifiable
      eng.assertEq(mkTerm(0), mkTerm(1));
      const c = eng.explain(mkTerm(4), mkTerm(5));
      expect(c).toBeDefined();
      if (c) {
        expect(checkCongCert(eng.eqs, c, mkTerm(4), mkTerm(5))).toBe(true);
      }
    }
  );

  it("rejects stale, double, skipped-inner, and foreign checkpoints and leaks zero equalities", () => {
    const eng = new CongruenceEngine();
    const [a, b, c] = [
      ftConst(vStr("a")),
      ftConst(vStr("b")),
      ftConst(vStr("c")),
    ];
    const cp1 = eng.checkpoint();
    eng.assertEq(a, b);
    const cp2 = eng.checkpoint();
    eng.assertEq(b, c);
    expect(eng.areEqual(a, c)).toBe(true);

    // Clone & separate engines with active checkpoints must reject foreign checkpoint IDs
    const cloned = eng.clone();
    const clCp = cloned.checkpoint();
    cloned.assertEq(b, c);
    expect(() => cloned.rollback(cp1)).toThrow();
    expect(() => cloned.rollback(cp2)).toThrow();
    expect(cloned.areEqual(b, c)).toBe(true);
    cloned.rollback(clCp);

    const other = new CongruenceEngine();
    const oCp = other.checkpoint();
    other.assertEq(a, b);
    expect(() => other.rollback(cp1)).toThrow();
    expect(other.areEqual(a, b)).toBe(true);
    other.rollback(oCp);

    // Rolling back outer cp1 invalidates inner cp2 and leaks neither a=b nor b=c
    eng.rollback(cp1);
    expect(eng.areEqual(a, b)).toBe(false);
    expect(eng.areEqual(b, c)).toBe(false);
    expect(eng.eqs.length).toBe(0);
    expect(() => eng.rollback(cp1)).toThrow();
    expect(() => eng.rollback(cp2)).toThrow();
    expect(valKey(vStr("a"))).toBeDefined();

    // Monotonic mergeVersion prevents ABA cache poisoning in external createEgdClassIndex
    const eng2 = new CongruenceEngine();
    const [va, vb, vc] = [vStr("a"), vStr("b"), vStr("c")];
    const idx = createEgdClassIndex(eng2, [va, vb, vc], (v) => ftConst(v));
    const cpAba = eng2.checkpoint();
    eng2.assertEq(ftConst(va), ftConst(vb));
    expect([...(idx.get(va).bucket?.keys() ?? [])].sort()).toEqual([
      valKey(va),
      valKey(vb),
    ]);
    eng2.rollback(cpAba);
    eng2.assertEq(ftConst(va), ftConst(vc));
    expect([...(idx.get(va).bucket?.keys() ?? [])].sort()).toEqual([
      valKey(va),
      valKey(vc),
    ]);
    expect([...(idx.get(vb).bucket?.keys() ?? [])]).toEqual([valKey(vb)]);
    expect(idx.nonTrivialVals().map(valKey).sort()).toEqual([
      valKey(va),
      valKey(vc),
    ]);

    // Compound-term createEgdClassIndex re-registers terms cleared by rollback
    const toTerm = (v: Val): FTerm =>
      v.tag === "arr" ? ftApp("arr", v.items.map(toTerm)) : ftConst(v);
    const [pa, pb] = [vArr([va]), vArr([vb])];
    const eng3 = new CongruenceEngine();
    const idx3 = createEgdClassIndex(eng3, [pa, pb], toTerm);
    const cp3 = eng3.checkpoint();
    idx3.get(pa);
    eng3.rollback(cp3);
    eng3.assertEq(toTerm(va), toTerm(vb));
    expect([...(idx3.get(pa).bucket?.keys() ?? [])].sort()).toEqual([
      valKey(pa),
      valKey(pb),
    ]);
  });
});
