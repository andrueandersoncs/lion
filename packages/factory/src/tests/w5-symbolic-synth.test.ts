import { describe, expect, it } from "@effect/vitest";
import {
  checkFarkasSplitCert,
  type FarkasSplitCert as FC,
  type FinSys,
  type LinIneq,
  type Rational as R,
  RAT_ONE,
  RAT_ZERO,
  rat,
} from "@lionlang/core";
import { Arbitrary, Schema } from "effect";
import {
  checkCloverPoint,
  type CloverDocArtifact as Doc,
  negateDnfInt,
  synthesizeCloverClosed,
  verifyCloverTriangle,
  verifyDocSpecEquivalence,
  verifySpecFunctional,
} from "../clover.ts";
import {
  type SynthCond as C,
  checkFiniteKInductionVC,
  checkKInductionVC,
  checkLoopInvariantVC,
  checkNonInterference,
  checkRelWP2Safety,
  decomposeSynthPaths,
  linEq as eq,
  evalLinConj,
  execSynth,
  linIneq as iq,
  isCanonCert,
  type VerifiedLinObligation as Ob,
  type SynthProg as P,
  type RelSpec,
  runSymbolicCegis,
  type LinearSynthSpec as Sp,
  satisfiesLinearSpecAt,
  verifySymbolicLIA,
} from "../symbolic-synth.ts";
import { w5 } from "../symbolic-synth-core.ts";

const intR = (a: number, b: number) =>
  Arbitrary.schema(
    Schema.Int.check(Schema.isBetween({ maximum: b, minimum: a }))
  );
const nop: P = { tag: "nop" };
const neg: P = { tag: "neg" };
const lt0: C = { tag: "ltZero" };
const leC = (k: bigint): C => ({ tag: "leConst", k });
const sC = (k: bigint): P => ({ tag: "setConst", k });
const aC = (k: bigint): P => ({ tag: "addConst", k });
const mC = (k: bigint): P => ({ tag: "mulConst", k });
const seq = (first: P, second: P): P => ({ tag: "seq", first, second });
const ite = (cond: C, thenBr: P, elseBr: P): P => ({
  tag: "ite",
  cond,
  thenBr,
  elseBr,
});
const doc = (reconstructed: Sp): Doc => ({ description: "doc", reconstructed });
const fks = (weights: readonly R[]): FC => ({ tag: "farkas", weights });
const spC = (v: number, b: bigint, l: FC, r: FC): FC => ({
  tag: "split",
  varIdx: v,
  bound: b,
  left: l,
  right: r,
});
const finSys = (init: string[], e: Record<string, string[]>): FinSys => ({
  states: Object.keys(e),
  init: new Set(init),
  step: new Map(Object.entries(e).map(([k, v]) => [k, new Set(v)])),
});
const verOf = (obs: readonly Ob[]) => ({
  status: "verified" as const,
  certs: obs.map((o) => o.cert),
  obligations: obs,
});
const ok = (v: boolean) => expect(v).toBe(true);
const none = (...xs: unknown[]) => ok(!xs.some(Boolean));
const allSt = (s: string, ...rs: { readonly status: string }[]) =>
  ok(rs.every((r) => r.status === s));
const okC = (o: Ob) =>
  isCanonCert(o.cert, o.sys.length) &&
  checkFarkasSplitCert(o.sys, o.cert, "int");
const okCs = (obs: readonly Ob[]) => obs.length > 0 && obs.every(okC);
const okVer = (r: { obligations?: readonly Ob[]; status: string }) =>
  ok(r.status === "verified" && (!r.obligations || okCs(r.obligations)));
const tri = (code: P, spec: Sp, d: Doc) => {
  const { coherent, edges: e } = verifyCloverTriangle({ code, spec, doc: d });
  return [coherent, e.codeSpec.status, e.docSpec.status, e.codeDoc.status];
};
const mkG = <T>(base: object, key: string, a: T, b: T) => {
  let n = 0;
  const get = () => {
    n += 1;
    return n === 1 ? a : b;
  };
  const o = Object.defineProperty({ ...base }, key, { get }) as never;
  return [o, () => n] as const;
};
const CK = ["eqConst", "geConst", "ltConst", "leConst"] as const;
const smC = (i = 0, k = 0): C =>
  i % 6 < 2
    ? { tag: i % 6 === 0 ? "ltZero" : "leZero" }
    : { tag: CK[(i % 6) - 2] as (typeof CK)[number], k: BigInt(k) };
const smL = (op = 0, k = 0): P =>
  [nop, neg, sC(BigInt(k)), aC(BigInt(k)), mC(BigInt(k))][op % 5] as P;
const rndP = (g: Record<string, number>): P => {
  const [k1, k2, sh] = [g.k1 ?? 0, g.k2 ?? 0, g.sh ?? 0];
  const [a, b, c] = [smL(g.o1, k1), smL(g.o2, k2), smL(g.o3, k1 - k2)];
  const [cA, cB] = [smC(g.c1, k1), smC(g.c2, k2)];
  const notB: C = { tag: "not", cond: cB };
  const cd = [
    { tag: "and", left: cA, right: notB },
    { tag: "or", left: cA, right: cB },
    cA,
  ][sh % 3] as C;
  const i3 = ite(cd, seq(a, b), c);
  const ps = [ite(cd, a, b), seq(ite(cA, a, b), ite(cB, c, a)), i3, i3];
  return ps[sh % 4] as P;
};
const absProg = ite(lt0, neg, nop);
const [nnY, eqP] = [iq([0n, -1n], 0n), eq([-1n, 1n], 0n)];
const eqN = eq([1n, 1n], 0n);
const idSpec: Sp = { pre: [], post: [[...eqP]] };
const absSpec: Sp = {
  pre: [],
  post: [
    [nnY, ...eqP],
    [nnY, ...eqN],
  ],
};
const absDoc = doc(absSpec);
const eRel: RelSpec = { rpre: [], rpostNegatedBranches: [] };
const forgeCert = (n: number) => {
  const lf = (a: R, b: R) => fks([a, b, ...new Array<R>(n).fill(RAT_ZERO)]);
  const [w, o] = [{ num: 1n, den: -1n }, RAT_ONE];
  const l = spC(0, 1n, lf(w, o), lf(o, o));
  const r = spC(0, -1n, lf(o, o), lf(w, o));
  return spC(0, 0n, l, r);
};

describe("W5 Symbolic Synthesis, k-Induction, 2-Safety & Clover Triangle", () => {
  it.prop(
    "wpSynth matches concrete execSynth on random programs",
    {
      sh: intR(0, 11),
      c1: intR(0, 5),
      c2: intR(0, 5),
      k1: intR(-10, 10),
      k2: intR(-10, 10),
      o1: intR(0, 4),
      o2: intR(0, 4),
      o3: intR(0, 4),
      x: intR(-500, 500),
    },
    (g) => {
      const p = rndP(g);
      const [ps, bx] = [decomposeSynthPaths(p), BigInt(g.x)];
      const act = (ps ?? []).filter((a) => evalLinConj(a.guards, [bx]));
      const exp = execSynth(p, bx);
      ok(
        Boolean(ps) &&
          act.length > 0 &&
          act.every((a) => a.outCoeff * bx + a.outConst === exp)
      );
    },
    { arbitrary: { runs: 40 } }
  );
  it.prop(
    "CEGIS programs carry valid Farkas certs over huge random x",
    { a: intR(-5, 5), b: intR(-10, 10), xTest: intR(-1_000_000, 1_000_000) },
    ({ a, b, xTest }) => {
      const [ba, bb, bx] = [BigInt(a), BigInt(b), BigInt(xTest)];
      const sp: Sp = { pre: [], post: [[...eq([-ba, 1n], bb)]] };
      const cs = [nop, neg, sC(bb + 1n), aC(bb - 1n), seq(mC(ba), aC(bb))];
      const r = runSymbolicCegis(cs, sp);
      ok(
        r.status === "synthesized" &&
          okCs(r.obligations) &&
          r.certs.length === r.obligations.length &&
          r.iterations <= cs.length &&
          satisfiesLinearSpecAt(sp, bx, execSynth(r.program, bx))
      );
    },
    { arbitrary: { runs: 25 } }
  );
  it.prop(
    "2-safety checkRelWP2Safety verified/cex agree with RPost",
    {
      k1: intR(-5, 5),
      k2: intR(-5, 5),
      o1: intR(0, 4),
      o2: intR(0, 4),
      x1: intR(-10_000, 10_000),
      x2: intR(-10_000, 10_000),
    },
    ({ k1, k2, o1, o2, x1, x2 }) => {
      const [p1, p2] = [smL(o1, k1), smL(o2, k2)];
      const [bx1, bx2] = [BigInt(x1), BigInt(x2)];
      const r = checkRelWP2Safety(p1, p2, {
        rpre: [iq([1n, -1n], 0n)],
        rpostNegatedBranches: [[iq([-1n, 1n], -1n)]],
      });
      ok(
        r.status === "verified"
          ? okCs(r.obligations) &&
              (bx1 > bx2 || execSynth(p1, bx1) <= execSynth(p2, bx2))
          : r.status === "counterexample" &&
              r.x1 <= r.x2 &&
              execSynth(p1, r.x1) > execSynth(p2, r.x2)
      );
    },
    { arbitrary: { runs: 30 } }
  );
  it.prop(
    "checkCloverPoint agrees with coherent abs and catches drift",
    { x: intR(-10_000, 10_000), y: intR(-10_000, 10_000) },
    ({ x, y }) => {
      const [bx, by] = [BigInt(x), BigInt(y)];
      ok(
        checkCloverPoint(absProg, absSpec, absDoc, bx, by) &&
          (bx >= 0n || !checkCloverPoint(absProg, absSpec, doc(idSpec), bx, by))
      );
    },
    { arbitrary: { runs: 40 } }
  );
  it("synthesizes abs(x) over Z & catches finite-grid bug (Control 1)", () => {
    const bAbs = ite(leC(100n), absProg, aC(1n));
    const decoys = Array.from({ length: 24 }, (_, i) => aC(BigInt(i - 12)));
    const cg = runSymbolicCegis([nop, neg, ...decoys, bAbs, absProg], absSpec);
    expect(cg.status === "synthesized" && cg.program).toEqual(absProg);
    const grid = ite(leC(100n), nop, aC(1n));
    const xs = Array.from({ length: 201 }, (_, i) => BigInt(i - 100));
    const ver = verifySymbolicLIA(grid, idSpec);
    ok(
      cg.status === "synthesized" &&
        okCs(cg.obligations) &&
        cg.counterexamples.some((x) => x > 100n) &&
        cg.iterations < 10 &&
        xs.every((x) => execSynth(grid, x) === x) &&
        runSymbolicCegis([nop, neg, sC(0n)], absSpec).status ===
          "unrealizable" &&
        runSymbolicCegis([grid, nop], idSpec).status === "synthesized" &&
        ver.status === "counterexample" &&
        ver.x > 100n &&
        execSynth(grid, ver.x) !== ver.x
    );
  });
  it("verifies k-induction & loop-invariant VCs (Controls 2 & 3)", () => {
    const [ki, fk] = [checkKInductionVC, checkFiniteKInductionVC];
    const two = finSys(["0"], { 0: ["1"], 1: ["1"], 2: ["3"], 3: ["3"] });
    const p2 = new Set(["0", "1", "2"]);
    const [eq1, x0] = [eq([1n], 0n), eq([1n, 0n], 0n)];
    const s2 = {
      stateDim: 2,
      init: [...x0, ...eq([0n, 1n], 0n)],
      step: [...eq([0n, 1n, -1n, 0n], 0n), ...eq([0n, 0n, 0n, 1n], 0n)],
    };
    const lp = { init: [...eq1], step: [...eq([1n, -1n], -2n)] };
    const s1 = { init: [...eq1], step: [...eq([1n, -1n], -1n)] };
    const sm = ki(s1, [iq([1n], 0n)], 2);
    okVer(ki(s2, x0, 2));
    okVer(checkLoopInvariantVC(lp, [iq([-1n], 0n)], [iq([-1n], 5n)]));
    const cx = (stage: string, trace: string[]) => ({
      status: "counterexample",
      stage,
      depth: 1,
      trace,
    });
    const fb = finSys(["0"], { 0: ["1"], 1: ["2"], 2: ["2"] });
    const fRes = [
      fk(two, p2, 1),
      fk(two, p2, 2),
      fk(fb, new Set(["0", "2"]), 2),
    ];
    expect(fRes).toEqual([
      cx("inductive-step", ["2", "3"]),
      { status: "verified", k: 2, cert: { tag: "kInd", k: 2 } },
      cx("base", ["0", "1"]),
    ]);
    ok(sm.status === "counterexample" && sm.stage === "base" && sm.depth === 1);
    allSt(
      "counterexample",
      ki(s2, x0, 1),
      checkLoopInvariantVC(lp, [iq([-1n], -1n)], [iq([-1n], 0n)])
    );
    const vac = { init: [iq([1n], 0n), iq([-1n], -1n)], step: [] };
    allSt(
      "rejected",
      ki(lp, [iq([-1n], 0n)], 0),
      ki(s2, x0, Number.MAX_SAFE_INTEGER),
      fk(two, p2, 0),
      ki(vac, [iq([1n], 0n)], 1)
    );
  });
  it("distinguishes 1-safety from 2-safety non-interference (Control 4)", () => {
    const nonneg: Sp = { pre: [], post: [[nnY]] };
    const parity: RelSpec = {
      rpre: [...eq([1n, -1n, -2n], 0n)],
      rpreAuxVars: 1,
      rpostNegatedBranches: [[...eq([1n, -1n, -2n], 1n)]],
    };
    const [lk, sf] = [ite(leC(1n), sC(0n), sC(1n)), ite(lt0, sC(2n), sC(0n))];
    const lNI = checkNonInterference(lk, parity);
    okVer(checkNonInterference(sf, parity));
    allSt(
      "verified",
      verifySymbolicLIA(lk, nonneg),
      verifySymbolicLIA(sf, nonneg)
    );
    ok(
      lNI.status === "counterexample" &&
        (lNI.x1 - lNI.x2) % 2n === 0n &&
        (execSynth(lk, lNI.x1) - execSynth(lk, lNI.x2)) % 2n !== 0n
    );
  });
  it("verifies Clover triangle, drift, Control 5 & CEGIS->Clover", () => {
    const [v, rf] = [verifyCloverTriangle, { requireFunctionalSpec: true }];
    const [idD, wk]: [Doc, Sp] = [doc(idSpec), { pre: [], post: [[nnY]] }];
    const preDoc = doc({ pre: [iq([-1n], 0n)], post: absSpec.post });
    const rOk = v({ code: absProg, spec: absSpec, doc: absDoc, ...rf });
    const preD = v({ code: absProg, spec: absSpec, doc: preDoc });
    const wE = v({ code: sC(0n), spec: wk, doc: doc(wk), ...rf });
    const cl = synthesizeCloverClosed([nop, neg, absProg], absSpec, absDoc, rf);
    okVer(rOk.edges.docSpec);
    expect([
      tri(absProg, absSpec, idD),
      tri(nop, absSpec, absDoc),
      tri(sC(0n), wk, doc({ pre: [], post: [[...eq([0n, 1n], 1n)]] })),
    ]).toEqual([
      [false, "verified", "counterexample", "counterexample"],
      [false, "counterexample", "verified", "counterexample"],
      [false, "verified", "counterexample", "counterexample"],
    ]);
    ok(
      rOk.coherent &&
        !rOk.driftAttribution.length &&
        !rOk.counterexample &&
        !checkCloverPoint(absProg, absSpec, idD, -3n, 3n) &&
        !preD.coherent &&
        preD.edges.docSpec.status === "counterexample" &&
        preD.edges.docSpec.direction === "specPreNotDocPre" &&
        !wE.coherent &&
        wE.specFunctional?.status === "counterexample" &&
        wE.counterexample?.edge === "specFunctional" &&
        cl.cegis.status === "synthesized" &&
        Boolean(cl.report?.coherent)
    );
  });
  it("blocks R1-R4 & Control 6 adversarial boundaries", async () => {
    const pub = await import("../symbolic-synth.ts");
    const th = (fn: () => unknown) => expect(fn).toThrow(RangeError);
    const cgW = (cs: readonly P[], res: unknown) =>
      runSymbolicCegis(cs, absSpec, { verifier: () => res as never });
    const cg1 = (res: unknown) => cgW([nop], res);
    const spCert = fks([rat(1n)]);
    const badAbs = ite(lt0, sC(-5n), nop);
    const allExp = pub.expectedLinearObligations(badAbs, absSpec) ?? [];
    const partObs = allExp.flatMap((sys) => {
      const r = pub.solveLIACertified(sys);
      return r.status === "unsat" ? [{ sys, cert: r.cert }] : [];
    });
    const nopExp = pub.expectedLinearObligations(nop, absSpec) ?? [];
    const vMap = (c: FC) => verOf(nopExp.map((sys) => ({ sys, cert: c })));
    const forgedObs = nopExp.map((sys) => ({
      sys,
      cert: forgeCert(sys.length),
    }));
    const r0 = RAT_ZERO;
    const negD: LinIneq = { coeffs: [{ num: 1n, den: -1n }], rhs: r0 };
    const zeroD: LinIneq = { coeffs: [{ num: 1n, den: 0n }], rhs: r0 };
    const sOne: LinIneq = { coeffs: [RAT_ONE], rhs: r0, strict: 1 as never };
    const decSys = { init: [...eq([1n], 0n)], step: [...eq([1n, -1n], 1n)] };
    let dagC: FC = fks([RAT_ONE]);
    let dP: P = seq(nop, nop);
    let dC: C = { tag: "and", left: lt0, right: lt0 };
    for (let i = 0; i < 60; i += 1) {
      dagC = spC(0, 0n, dagC, dagC);
      dP = seq(dP, dP);
      dC = { tag: "and", left: dC, right: dC };
    }
    const l2 = () => fks([RAT_ONE, r0]);
    const oomS = spC(2 ** 32, 0n, l2(), l2());
    const badOb = {
      status: "verified",
      obligations: [{ sys: undefined, cert: spCert }],
      certs: [spCert],
    };
    const boom = () => {
      throw new Error("boom");
    };
    const t0 = performance.now();
    none(pub.parseProg(dP), pub.parseCond(dC), decomposeSynthPaths(dP));
    ok(
      performance.now() - t0 < 5 &&
        Object.isFrozen(w5) &&
        !("w5" in pub) &&
        execSynth(seq(nop, nop), 7n) === 7n &&
        partObs.length > 0 &&
        partObs.length < allExp.length &&
        forgedObs.every((o) => !isCanonCert(o.cert, o.sys.length))
    );
    const mkR = <T extends object>(x: T) => {
      const r = Proxy.revocable(x, {});
      r.revoke();
      return r.proxy as never;
    };
    const [rv, rvF, rvA] = [mkR({}), mkR(() => ({})), mkR([])];
    const thG = (k: string) =>
      Object.defineProperty({}, k, { get: boom }) as never;
    const ev = <T extends object>(x: T) =>
      Object.assign(x, { [Symbol.iterator]: boom });
    const [aS, em] = [new Set(["a"]), new Map()];
    const [eSet, eMap] = [ev(new Set(["a"])), ev(new Map([["a", aS]]))];
    const [fSet, fMap] = [Set.prototype, Map.prototype].map(Object.create);
    const aux0: RelSpec = {
      rpre: [...eq([1n, -1n, -2n], 0n)],
      rpreAuxVars: 0,
      rpostNegatedBranches: [],
    };
    const p1s = Object.entries(pub)
      .filter(([k]) => /^parse(?!NonNeg|Dense|Fin)/.test(k))
      .map(([, f]) => (f as (x: unknown) => unknown)(rv));
    const [q1, w3] = [iq([1n], 0n), iq([1n, 1n, 1n], 0n)];
    const [fPre, d1] = [[iq([1n], -1n)], [[]]];
    const bA = [null, 1.5, Number.POSITIVE_INFINITY, "2", -1, Number.NaN, rv];
    const spA = <T>(x: T): T[] => Object.assign([x], { length: 2 });
    const bogus = { tag: "bogus" } as never as P;
    const mkS = (q: LinIneq[]): Sp => ({ pre: fPre, post: [q] });
    const [fBad, fWide, fEmp] = [mkS([zeroD]), mkS([w3]), mkS([])];
    const vT = verifyCloverTriangle;
    const [sAt, cPt] = [satisfiesLinearSpecAt, checkCloverPoint];
    const [sv, fs] = [pub.solveLIACertified, pub.parseFinSys];
    none(
      pub.isCanonIneq(sOne),
      pub.isCanonSys(spA(q1)),
      isCanonCert(oomS, 1, 2),
      isCanonCert(spCert, 1, rv),
      pub.parseCert(spCert, null as never),
      ...[dagC, oomS, fks([])].map((c) => isCanonCert(c)),
      pub.parseNonNegInt(-5, -10),
      pub.parseRelSpec(aux0),
      fs(rv, rv),
      ...[thG("tag"), rvA].map((x) => pub.parseProg(x)),
      pub.parseRat(thG("num")),
      ...[thG("maxNodes"), { verifier: rvF }].map((x) => pub.parseCegisOpts(x)),
      pub.parseDenseArray(rvA, (x) => x),
      ...[rvF, null].map((f) => pub.parseDenseArray([], f as never)),
      ...bA.map((a) => pub.parseIneq(q1, a as never)),
      ...bA.map((a) => pub.parseSys([], a as never)),
      ...bA.map((a) => pub.parseDnf([[]], a as never)),
      ...[null, rv].map((x) => vT(x as never).coherent),
      ...[fBad, fWide, rv].map((s) => sAt(s, 5n, 0n)),
      cPt(absProg, fBad, absDoc, 5n, 0n),
      cPt(bogus, fEmp, doc(fEmp), 5n, 0n),
      cPt(rv, absSpec, absDoc, 0n, 0n),
      ...p1s,
      ...[fSet, eSet].map((init) => fs({ states: ["a"], init, step: em }, aS)),
      ...[fMap, eMap].map((step) => fs({ states: ["a"], init: aS, step }, aS))
    );
    const [cg, vL] = [runSymbolicCegis, verifySymbolicLIA];
    const [rw, ni] = [checkRelWP2Safety, checkNonInterference];
    const [li, dj] = [checkLoopInvariantVC, pub.checkDnfDisjoint];
    const [sc, ki] = [synthesizeCloverClosed, checkKInductionVC];
    const fk = checkFiniteKInductionVC;
    for (const q of [negD, zeroD, sOne]) {
      const bSp: Sp = { pre: [q], post: [[]] };
      ok(
        ki(decSys, [q], 1).status === "rejected" &&
          sv([q]).status === "unknown" &&
          !vT({ code: nop, spec: bSp, doc: absDoc }).coherent &&
          sc([nop], bSp, absDoc).cegis.status === "unknown"
      );
    }
    const u1 = [
      { status: "counterexample", x: 0 },
      null,
      { status: "bogus" },
      badOb,
      vMap(oomS),
      vMap(dagC),
      verOf([{ sys: [iq([], -1n)], cert: spCert }]),
      verOf([]),
      verOf(forgedObs),
    ];
    const uO = [rv, { initialCex: spA(0n) }, { verifier: boom }];
    const aux = (n: number): RelSpec => ({ ...eRel, rpreAuxVars: n });
    allSt(
      "unknown",
      cgW([nop, absProg], { status: "counterexample", x: 0n }),
      cgW([badAbs], verOf(partObs)),
      ...u1.map(cg1),
      ...[dP, rv].map((p) => vL(p, absSpec)),
      ...[rv, spA(nop)].map((cs) => cg(cs, absSpec)),
      ...uO.map((o) => cg([nop], absSpec, o)),
      cg([], absSpec, { verifier: rvF }),
      sc([], absSpec, absDoc, { verifier: rvF }).cegis,
      ...[rv, thG("requireFunctionalSpec")].map(
        (o) => sc([nop], absSpec, absDoc, o).cegis
      ),
      sv(rv),
      dj([zeroD], [], [], 1),
      dj([], d1, d1, -1),
      dj([], d1, d1, 2 ** 32),
      dj([], d1, d1, 1, Number.NaN),
      dj(null as never, d1, d1, 1),
      dj(rv, d1, d1, 1),
      dj([], [[w3]], d1, 1),
      vL(absProg, absSpec, undefined, 1),
      vL(absProg, absSpec, undefined, undefined, 1),
      verifyDocSpecEquivalence(absSpec, absSpec, undefined, 1),
      verifySpecFunctional({ pre: [sOne], post: [[]] }),
      ...[aux0, aux(2 ** 32), aux(-1)].map((r) => rw(absProg, absProg, r))
    );
    const [tRat, denR] = mkG({ num: 1n }, "den", 1n, -1n);
    const [tProg, niR] = mkG({}, "tag", "nop", "neg");
    const eqR: RelSpec = {
      rpre: [...eq([1n, -1n], 0n)],
      rpostNegatedBranches: [[iq([1n, -1n], -1n)]],
    };
    const rSat = sv([{ coeffs: [tRat], rhs: r0 }, iq([-1n], -1n)]);
    ok(
      rSat.status === "unsat" &&
        denR() === 1 &&
        ni(tProg, eqR).status === "verified" &&
        niR() === 1
    );
    const realA = vL(absProg, absSpec);
    if (realA.status === "verified") {
      const [ob0, ...rest] = realA.obligations as [Ob, ...Ob[]];
      const ws = (ob0.cert as { readonly weights: readonly R[] }).weights;
      const [evC, cR] = mkG(fks([]), "weights", ws, [{ num: 1n, den: -1n }]);
      const res = cgW([absProg], verOf([{ sys: ob0.sys, cert: evC }, ...rest]));
      ok(res.status === "synthesized" && cR() === 1);
    }
    const cycP: Record<string, unknown> = { tag: "seq", second: nop };
    cycP.first = cycP;
    const cycC: Record<string, unknown> = { tag: "not" };
    cycC.cond = cycC;
    for (const p of [
      bogus,
      { tag: "toString" } as never,
      cycP as never,
      ite(cycC as never, nop, nop),
      ite(lt0, lt0 as never, nop),
    ]) {
      th(() => execSynth(p, 0n));
      ok(!decomposeSynthPaths(p));
      allSt("unknown", vL(p, absSpec), ni(p, eRel), cg([p], absSpec));
    }
    const eT = { init: [], step: [] };
    const ks = ["maxIterations", "maxNodes", "maxPaths"] as const;
    for (const b of [Number.NaN, Number.POSITIVE_INFINITY, -1, 1.5]) {
      ok(!decomposeSynthPaths(nop, b));
      th(() => negateDnfInt([], 2, b));
      allSt("rejected", ki(eT, [], b), li({ ...eT, stateDim: b }, [], []));
      allSt(
        "unknown",
        sv([], b),
        vL(nop, absSpec, b),
        ...ks.map((k) => cg([], absSpec, { [k]: b }))
      );
    }
    allSt(
      "rejected",
      ...[null, rv, { ...eT, stateDim: 2 ** 32 }].map((s) =>
        ki(s as never, [], 1)
      ),
      ki({ ...eT, stateDim: 1 }, [], 2 ** 32),
      ki({ ...eT, stateDim: 2048 }, [], 2),
      li({ ...eT, stateDim: 2 ** 32 }, [], []),
      fk(null as never, new Set(), 1),
      fk(rv, rv, 1),
      fk(finSys(["a"], { a: ["a"] }), aS, 2 ** 32),
      fk({ states: ["a"], init: eSet, step: em } as never, aS, 1),
      fk(finSys(["ghost"], { a: ["a"] }), aS, 1)
    );
    const [eC, eI, nD] = [pub.evalCond, pub.evalLinIneq, negateDnfInt];
    for (const fn of [
      ...[dC, { tag: "bogus" } as never].map((c) => () => eC(c, 0n)),
      ...[dP, rv].map((p) => () => execSynth(p, 0n)),
      ...[rv, zeroD].map((q) => () => eI(q, [0n])),
      () => eI(iq([1n], 0n), spA(0n)),
      () => iq(spA(1n), 0n),
      () => iq([1.5], 0n),
      ...[[[zeroD]], [[w3]], [[], [zeroD]]].map((d) => () => nD(d, 2)),
    ]) {
      th(fn);
    }
  });
});
