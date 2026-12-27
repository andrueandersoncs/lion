import { runInNewContext as xRun } from "node:vm";
import { describe, expect, it } from "@effect/vitest";
import {
  rat,
  vRat,
  zEq,
  zFromEntries,
  zLe,
  zSingle,
  zWeight,
} from "@lionlang/core";
import { Arbitrary as Arb, Schema } from "effect";
import {
  relDbAdd as add,
  isStaticCalmMonotone as calm,
  capMask,
  capSubset,
  staticCheckCaps as chk,
  type SExpr as E,
  inferEffects as eff,
  evalWithCaps as ev,
  evalPred,
  evalQuery as evQ,
  fitsIntRangeRat,
  fitsR,
  predImplies as imp,
  schemaIncludes as inc,
  isMonoPol,
  checkHandlersLinear as lin,
  checkOneShotResume as one,
  type RPred as P,
  inferPolarity as pol,
  polAgg,
  polJoin,
  polNeg,
  type RQuery as Q,
  resumeCount as rc,
  relDbIsPos,
  relDbLe,
  restrictOk,
  rvalToCoreInt,
  type RSchema as T,
  type RVal as V,
} from "../static-analysis.ts";
import { mkP } from "../static-analysis-parse.ts";

type S = string;
type RelDB = Parameters<typeof add>[0];
type U = (...xs: unknown[]) => never;
type U10 = [U, U, U, U, U, U, U, U, U, U];
const mk = <X>(s: S) =>
  s.split(",").map((p): U => {
    const [tag, ...ks] = p.split(":");
    return (...vs) => {
      const es = ks.map((k, i) => [k, vs[i]] as const);
      return Object.fromEntries([["tag", tag], ...es]) as never;
    };
  }) as X;
const [lit, vVar, bin, lE, ifE, perf, hdl, rst, res, rInt] = mk<U10>(
  "lit:value,var:name,binOp:op:a:b,letE:name:rhs:body,ifE:cond:thn:els,perform:op:arg,handle:op:param:body:hBody,restrict:caps:body,resume:arg,int:value"
);
const [rStr, rArr, sArr, sUnion, sRef, pGe, pLe, pEq, pRng, pAnd] = mk<U10>(
  "str:value,arr:items,sArr:elem,sUnion:a:b,sRefine:base:pred,intGe:lo,intLe:hi,intEq:value,intRange:lo:hi,pAnd:p1:p2"
);
const [pOr, qC, qRel, qVar, qU, qJ, qF, qNeg, qAgg, qLfp] = mk<U10>(
  "pOr:p1:p2,constSet:values,baseRel:name,recVar:name,union:q1:q2,posJoin:q1:q2,filter:pred:q,neg:q,aggCount:q,lfp:varName:steps:body"
);
const rRec = (...es: [S, V][]): V => ({ fields: new Map(es), tag: "record" });
const sRec = (closed: boolean, ...fields: [S, T][]): T =>
  ({ closed, fields, tag: "sRec" }) as T;
const [sBot, sTop, sInt, sBool, sStr, pTrue, pFalse, pNE] =
  "sBot,sTop,sInt,sBool,sStr,pTrue,pFalse,strNonEmpty"
    .split(",")
    .map((tag) => ({ tag })) as [T, T, T, T, T, P, P, P];
const rg = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ maximum, minimum }));
const sd = Arb.array(Arb.schema(rg(0, 1000)), { maxLength: 40, minLength: 12 });
const R150 = { arbitrary: { runs: 150 } };
const [OPS, CAPS, VARS, KEYS, RELS, DOM] =
  "add,sub,mul,div,eq|io,net,db,fs|x,y,z|a,b,c|r0,r1|0,1,2,3,4,5"
    .split("|")
    .map((s) => s.split(",")) as [S[], S[], S[], S[], S[], S[]];
const O0 = {
  env: new Map(Object.entries({ x: 3n, y: 0n, z: 5n })),
  host: (op: S, a: bigint) => a + BigInt(op.length),
};
const okV = (value: bigint) => ({ tag: "ok", value }) as const;
const capErr = (op: S) => ({ kind: "capViolation", op, tag: "err" }) as const;
const DR_ERR = { kind: "doubleResume", tag: "err" } as const;
const O_C = { ...O0, cont: okV };
const [E0, C_IO] = [capMask([]), capMask(["io"])];
const DB0: RelDB = new Map();
const [R, L1, I1]: [Q, E, V] = [qRel("r"), lit(1n), rInt(1n)];
const db1 = (k: S, w = 1n): RelDB => new Map([["r", zSingle(k, w)]]);
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const ok = (b: boolean) => expect(b).toBe(true);
const no = (b: boolean) => expect(b).toBe(false);
const th = (fn: () => unknown) => expect(fn).toThrow(RangeError);
const thMap = <X>(xs: readonly X[], fn: (x: X) => unknown) => {
  for (const x of xs) {
    th(() => fn(x));
  }
};
const eo = (r: ReturnType<typeof ev>) => (r.tag === "err" ? r.kind : "ok");
const ev0 = (e: E) => ev(E0, e);
const [eq0, eqA] = [(q: Q) => evQ(DB0, q), (q: Q) => evQ(db1("a"), q)];

const mkSt = (s: readonly number[]) => {
  let i = 0;
  const next = () => {
    i += 1;
    return s[(i - 1) % s.length] ?? 0;
  };
  const pick = <X>(xs: readonly X[]) => xs[next() % xs.length] as X;
  const run = <X>(xs: (() => X)[], n: number) => (xs[next() % n] as () => X)();
  const bits = <X>(xs: X[], b = next()) => xs.filter((_, j) => (b >> j) & 1);
  const bi = (lo: number, n: number) => BigInt((next() % n) + lo);
  return { bi, bits, mask: () => capMask(bits(CAPS)), next, pick, run };
};
type St = ReturnType<typeof mkSt>;
const genS = (st: St, d: number, h: boolean): E => {
  const g = (ih = h) => genS(st, d - 1, ih);
  const xs: (() => E)[] = [
    () => lit(st.bi(-2, 7)),
    () => vVar(st.pick(VARS)),
    () => res(d <= 0 ? lit(st.bi(0, 5)) : g()),
    () => bin(st.pick(OPS), g(), g()),
    () => lE(st.pick(VARS), g(), g()),
    () => ifE(g(), g(), g()),
    () => perf(st.pick(CAPS), g()),
    () => hdl(st.pick(CAPS), st.pick(VARS), g(false), g(true)),
    () => rst(st.mask(), g()),
  ];
  return st.run(xs, d <= 0 ? (h ? 3 : 2) : 9);
};
const genP = (st: St, d: number): P => {
  const [n, g] = [() => st.bi(-5, 11), () => genP(st, d - 1)];
  const xs: (() => P)[] = [
    () => st.pick([pTrue, pFalse, pNE]),
    () => st.pick([pGe, pLe, pEq])(n()),
    () => pRng(n(), n()),
    () => st.pick([pAnd, pOr])(g(), g()),
  ];
  return st.run(xs, d <= 0 ? 3 : 4);
};
const genT = (st: St, d: number): T => {
  const g = () => genT(st, d - 1);
  const kv = (k: S): [S, T] => [k, g()];
  const xs: (() => T)[] = [
    () => st.pick([sBot, sTop, sInt, sBool, sStr]),
    () => sArr(g()),
    () => sUnion(g(), g()),
    () => sRef(g(), genP(st, 1)),
    () => sRec((st.next() & 1) === 1, ...st.bits(KEYS).map(kv)),
  ];
  return st.run(xs, d <= 0 ? 1 : 5);
};
const genV = (st: St, d: number): V => {
  const g = () => genV(st, d - 1);
  const xs: (() => V)[] = [
    () => rInt(st.bi(-5, 11)),
    () => ({ tag: "bool", value: (st.next() & 1) === 1 }),
    () => rStr(st.pick(["", "a", "hi"])),
    () => rArr(Array.from({ length: st.next() % 3 }, g)),
    () => rRec(...st.bits(KEYS).map((k): [S, V] => [k, g()])),
  ];
  return st.run(xs, d <= 0 ? 3 : 5);
};
const genQ = (st: St, d: number, rvs: readonly S[] = []): Q => {
  const g = (vs = rvs) => genQ(st, d - 1, vs);
  const [mod, vn] = [(st.next() % 2) + 2, st.pick(["acc", "rec", "x"])];
  const xs: (() => Q)[] = [
    () => qC(st.bits(DOM)),
    () => qRel(st.pick(RELS)),
    () => (rvs.length ? qVar(st.pick(rvs)) : qRel(st.pick(RELS))),
    () => st.pick([qU, qJ])(g(), g()),
    () => qF((t: S) => Number(t) % mod === 0, g()),
    () => st.pick([qNeg, qAgg])(g()),
    () => qLfp(vn, st.next() % 4, g([...rvs, vn])),
  ];
  return st.run(xs, d <= 0 ? 3 : 7);
};
const mkDb = (st: St, pos = false): RelDB => {
  const w = () => (pos ? BigInt(st.next() % 3) : st.bi(-2, 5));
  const r = (k: S) => [k, zFromEntries(DOM.map((t) => [t, w()]))] as const;
  return new Map(RELS.map(r).filter(([, z]) => z.size > 0));
};

describe("W4 Property Suites (4 Pillars, 710+ runs)", () => {
  it.prop(
    "Pillar 1: staticCheckCaps iff restrictOk && inferEffects ⊆ allowed, monotone, handler-discharging, sound",
    { seeds: sd },
    ({ seeds }) => {
      const st = mkSt(seeds);
      const [allowed, expr] = [st.mask(), genS(st, 3, false)];
      const passed = chk(allowed, expr);
      eq(passed, restrictOk(expr) && capSubset(eff(expr), allowed));
      ok(!passed || chk(capMask([...allowed, st.pick(CAPS)]), expr));
      ok(!passed || eo(ev(allowed, expr, O0)) !== "capViolation");
      const [op, hb] = [st.pick(CAPS), genS(st, 2, true)];
      eq(eff(hdl(op, "p", expr, hb)).has(op), eff(hb).has(op));
    },
    R150
  );
  it.prop(
    "Pillar 2: checkHandlersLinear and checkOneShotResume eliminate runtime doubleResume across random ASTs",
    { seeds: sd },
    ({ seeds }) => {
      const [st, all] = [mkSt(seeds), capMask(CAPS)];
      const [prog, hb] = [genS(st, 3, false), genS(st, 3, true)];
      ok(!lin(prog) || eo(ev(all, prog, O0)) !== DR_ERR.kind);
      ok(!one(hb) || (rc(hb) <= 1 && eo(ev(all, hb, O_C)) !== DR_ERR.kind));
    },
    R150
  );
  it.prop(
    "Pillar 3a: predImplies & schemaIncludes satisfy reflexivity, soundness, transitivity, and exact Q bridge",
    { lo: rg(-20, 20), n: rg(-25, 25), seeds: sd, span: rg(-5, 20) },
    ({ lo, n, seeds, span }) => {
      const st = mkSt(seeds);
      const [p1, p2, p3] = [genP(st, 2), genP(st, 2), genP(st, 2)];
      const [s1, s2, s3] = [genT(st, 2), genT(st, 2), genT(st, 2)];
      const val = genV(st, 2);
      ok(imp(p1, p1) && inc(s1, s1));
      ok(!(imp(p1, p2) && evalPred(p1, val)) || evalPred(p2, val));
      ok(!(imp(p1, p2) && imp(p2, p3)) || imp(p1, p3));
      ok(!(inc(s1, s2) && fitsR(val, s1)) || fitsR(val, s2));
      ok(!(inc(s1, s2) && inc(s2, s3)) || inc(s1, s3));
      const [bn, blo, bhi] = [BigInt(n), BigInt(lo), BigInt(lo + span)];
      const inR = fitsR(rInt(bn), sRef(sInt, pRng(blo, bhi)));
      eq(inR, fitsIntRangeRat(bn, blo, bhi));
      eq(rvalToCoreInt(bn), vRat(rat(bn)));
    },
    { arbitrary: { runs: 200 } }
  );
  it.prop(
    "Pillar 3b: non-vacuous chained refinement, pOr/pAnd, union, and closed/open record subtyping transitivity",
    { a: rg(-10, 10), d1: rg(0, 10), d2: rg(0, 10) },
    ({ a, d1, d2 }) => {
      const [ba, bb, bc] = [BigInt(a), BigInt(a + d1), BigInt(a + d1 + d2)];
      const [t1, t2] = [sRef(sInt, pRng(bb, bb)), sRef(sInt, pRng(ba, bc))];
      const t3 = sUnion(sRef(sInt, pGe(ba)), sStr);
      const dj = pOr(pGe(ba), pLe(ba - 5n));
      ok(inc(t1, t2) && inc(t2, t3) && inc(t1, t3));
      ok(fitsR(rInt(bb), t1) && fitsR(rInt(bb), t3));
      ok(imp(pAnd(dj, dj), pAnd(dj, dj)) && imp(pAnd(dj, pGe(bb)), dj));
      ok(imp(pRng(bc + 1n, ba), pFalse));
      const r1 = sRec(true, ["a", t1], ["b", sRef(sStr, pNE)]);
      const r2 = sRec(true, ["a", t2], ["b", sStr]);
      const r3 = sRec(false, ["a", t3]);
      ok(inc(r1, r2) && inc(r2, r3) && inc(r1, r3));
      no(inc(r1, sRec(true, ["a", t3])));
    },
    { arbitrary: { runs: 60 } }
  );
  it.prop(
    "Pillar 4: inferPolarity soundness (const/mono/anti, nested lfp) and CALM delivery-order confluence",
    { seeds: sd },
    ({ seeds }) => {
      const st = mkSt(seeds);
      const q = genQ(st, 3);
      const [base, d1, d2] = [mkDb(st, false), mkDb(st, true), mkDb(st, true)];
      const db2 = add(base, d1);
      ok(relDbLe(base, db2) && relDbIsPos(d1) && relDbIsPos(d2));
      const [p, z1, z2] = [pol(q), evQ(base, q, DOM), evQ(db2, q, DOM)];
      const m = p === "const" ? zEq(z1, z2) : p === "mono" ? zLe(z1, z2) : true;
      ok(p === "anti" ? zLe(z2, z1) : m);
      if (calm(q)) {
        const ab = evQ(add(db2, d2), q, DOM);
        const ba = evQ(add(add(base, d2), d1), q, DOM);
        ok(zEq(ab, ba) && zLe(z2, ab) && zLe(evQ(add(base, d2), q, DOM), ab));
      }
    },
    R150
  );
});
describe("W4 Deterministic Pillar Semantics & 7 Lean Controls", () => {
  it("verifies restrict, deep handlers, resume shadowing, polarity laws, and 200-tuple CALM scaling", () => {
    const esc = rst(capMask(["io", "net"]), perf("net", L1));
    eq([chk(C_IO, esc), ev(C_IO, esc)], [false, capErr("net")]);
    const ask2 = bin("add", perf("ask", lit(10n)), perf("ask", lit(20n)));
    const deep = hdl("ask", "x", ask2, res(bin("add", vVar("x"), L1)));
    const inner = hdl("in", "x", perf("out", L1), lit(99n));
    const abort = hdl("out", "y", bin("add", inner, lit(100n)), lit(7n));
    ok(eff(deep).size === 0 && chk(E0, deep) && lin(deep) && chk(E0, abort));
    eq([ev0(deep), ev0(abort)], [okV(32n), okV(7n)]);
    const es = [bin("div", lit(10n), lit(0n)), vVar("missing"), res(L1)];
    eq(es.map(ev0).map(eo), ["divZero", "unboundVar", "noHandler"]);
    const [nested, binR] = [res(res(L1)), bin("add", res(L1), res(lit(2n)))];
    ok(rc(nested) === 2 && !one(nested) && rc(binR) === 2 && !one(binR));
    eq(ev(E0, nested, { cont: okV }), DR_ERR);
    const hp = perf("op", lit(5n));
    const shadOk = lE("v", hdl("op", "p", hp, res(lit(10n))), res(vVar("v")));
    ok(rc(shadOk) === 1 && one(shadOk));
    eq(ev(E0, shadOk, { cont: (v) => okV(v * 2n) }), okV(20n));
    const badH = hdl("op", "p", hp, lE("a", res(L1), res(lit(2n))));
    const shadBad = lE("v", badH, res(vVar("v")));
    ok(rc(shadBad) === 1 && !lin(shadBad) && !one(shadBad));
    eq([polJoin("const", "anti"), polJoin("anti", "anti")], ["anti", "anti"]);
    ok(polJoin("mono", "anti") === "nonmono" && polNeg("mono") === "anti");
    ok(polNeg("anti") === "mono" && polAgg("const") === "const");
    ok(polAgg("mono") === "nonmono" && isMonoPol("const") && isMonoPol("mono"));
    no(isMonoPol("anti") || isMonoPol("nonmono"));
    const posL = qLfp("x", 4, qU(qRel("e"), qVar("x")));
    const negL = qLfp("x", 4, qNeg(qVar("x")));
    const inN = qLfp("y", 3, qU(qRel("e"), qU(qVar("x"), qVar("y"))));
    const shadBadQ = qLfp("x", 2, qU(qVar("x"), negL));
    ok(pol(posL) === "mono" && calm(posL) && pol(negL) === "nonmono");
    ok(!calm(negL) && calm(qLfp("x", 3, inN)) && !calm(shadBadQ));
    const bL = qLfp("x", 1e6, qU(qRel("e"), qVar("x")));
    const bq = qF((t: S) => Number(t) % 2 === 0, bL);
    const n100 = Array.from({ length: 100 }, (_, i) => i);
    const cOf = (o: number): RelDB =>
      new Map([["e", zFromEntries(n100.map((i) => [`${i + o}`, 1n]))]]);
    const [c0, c1, t0] = [cOf(0), cOf(100), performance.now()];
    const [ab, ba] = [evQ(add(c0, c1), bq), evQ(add(c1, c0), bq)];
    ok(calm(bq) && zEq(ab, ba) && ab.size === 100);
    ok(performance.now() - t0 < 100);
  });
  it("Controls 1-7: double-resume, cap-escalation, record width/closed, negation, refinement, aggCount, if-resume", () => {
    const dr = lE("_", res(L1), res(lit(2n)));
    const w = hdl("op", "x", perf("op", lit(0n)), dr);
    const esc = hdl("okOp", "x", perf("okOp", lit(0n)), perf("bad", lit(0n)));
    ok(rc(dr) === 2 && !one(dr) && !lin(w) && !chk(E0, esc));
    ok(eff(esc).has("bad"));
    eq([ev0(w), ev0(esc)], [DR_ERR, capErr("bad")]);
    const oR = sRec(false, ["a", sInt]);
    const supR = sRec(false, ["a", sInt], ["b", sStr]);
    const partial = rRec(["a", rInt(42n)]);
    ok(!inc(oR, supR) && fitsR(partial, oR) && !fitsR(partial, supR));
    const [negQ, dblQ, db5] = [qNeg(R), qNeg(qNeg(R)), db1("5")];
    const [z0, z5] = [evQ(DB0, negQ, ["5"]), evQ(db5, negQ, ["5"])];
    ok(pol(negQ) === "anti" && !calm(negQ) && relDbLe(DB0, db5));
    ok(zWeight(z0, "5") === 1n && zWeight(z5, "5") === 0n && !zLe(z0, z5));
    ok(pol(dblQ) === "mono" && calm(dblQ));
    ok(zLe(evQ(DB0, dblQ, ["5"]), evQ(db5, dblQ, ["5"])));
    const [nonNeg, m1] = [sRef(sInt, pGe(0n)), rInt(-1n)];
    ok(!inc(sInt, nonNeg) && fitsR(m1, sInt) && !fitsR(m1, nonNeg));
    const cR = sRec(true, ["a", sInt]);
    const leaked = rRec(["a", I1], ["leak", rStr("x")]);
    ok(!inc(oR, cR) && fitsR(leaked, oR) && !fitsR(leaked, cR));
    const cntQ = qAgg(R);
    const [c0, c5] = [eq0(cntQ), evQ(db1("5"), cntQ)];
    ok(pol(cntQ) === "nonmono" && !calm(cntQ) && !zLe(c0, c5));
    ok(zWeight(c0, "0") === 1n && zWeight(c5, "0") === 0n);
    const ifBad = ifE(res(L1), res(lit(2n)), lit(0n));
    const ifOk = ifE(vVar("c"), res(L1), res(lit(2n)));
    ok(rc(ifBad) === 2 && !one(ifBad) && rc(ifOk) === 1 && one(ifOk));
    eq(ev(E0, ifBad, { cont: okV }), DR_ERR);
    const mul10 = (v: bigint) => okV(v * 10n);
    eq(ev(E0, ifOk, { cont: mul10, env: new Map([["c", 1n]]) }), okV(10n));
    eq(ev(E0, ifOk, { cont: mul10, env: new Map([["c", 0n]]) }), okV(20n));
  });
});
describe("W4 Adversarial Fail-Closed, TOCTOU, Cycle & Complexity Regressions", () => {
  const f = (x: unknown) => x as never;
  const gp = Object.defineProperty;
  const gProp = (o: object, k: S, get: () => unknown) =>
    gp(o, k, { enumerable: true, get });
  const cp = (x: object) => (Array.isArray(x) ? [...x] : { ...x });
  const badK = (x: object): unknown[] => [
    Object.assign(cp(x), { extra: 1 }),
    Object.assign(cp(x), { [Symbol("k")]: 1 }),
    gp(cp(x), "h", { value: 1 }),
  ];
  const revOf = <X extends object>(t: X) => {
    const r = Proxy.revocable(t, {});
    r.revoke();
    return r.proxy;
  };
  const rev = revOf({});
  const ef = (s: S) => Function(`return ${s}`)();
  const cyc = (k: S, o: Record<S, unknown>) => f(Object.assign(o, { [k]: o }));
  let traps = 0;
  const boom = () => {
    traps += 1;
    throw new Error("TRAP");
  };
  class FlipSet extends Set<S> {
    override has = () => true;
  }
  class LyingMap<K, X> extends Map<K, X> {}
  class SubArr<X> extends Array<X> {}
  class BaseC {}
  class SubC extends BaseC {}
  const er = (kind: S, x?: Record<S, unknown>) => ({ ...x, kind, tag: "err" });
  const runC = (r: unknown) => ev(E0, res(L1), { cont: () => f(r) });

  it("rejects malformed ASTs, live/revoked/cross-realm Proxies (0 traps), pFn, bad caps, dup keys, lfp", () => {
    const tk =
      "apply,construct,defineProperty,deleteProperty,get,getOwnPropertyDescriptor,getPrototypeOf,has,isExtensible,ownKeys,preventExtensions,set,setPrototypeOf";
    const h = Object.fromEntries(tk.split(",").map((k) => [k, boom]));
    const base = [{}, [], new Set(["io"]), new Map(), () => true] as const;
    const [liveP, revP] = [base.map((x) => new Proxy(x, h)), base.map(revOf)];
    const xS = ["{}", "[]", 'new Set(["io"])', "new Map()", "() => true"];
    const xrP = xS.map((s) => xRun(`new Proxy(${s}, {})`));
    const bTag = ["bogus", "toString", "__proto__", "constructor"];
    const bAst = [null, undefined, 42, rev, liveP[0], xrP[0]];
    for (const b of [...bAst, ...bTag.map((tag) => ({ tag }))]) {
      const m = f(b);
      no(chk(E0, m) || restrictOk(m) || one(m) || lin(m) || calm(m));
      no(evalPred(m, I1) || imp(m, pTrue) || fitsR(m, sTop) || inc(m, sTop));
      thMap([eff, rc, pol, ev0, eq0], (fn) => fn(m));
    }
    const allP = [liveP, revP, xrP].flatMap((a) => a.slice(0, 4));
    allP.push(Object.create(liveP[0] as object));
    for (const r of allP.map(f)) {
      no(capSubset(r, E0) || chk(r, L1) || evalPred(pTrue, r) || imp(pTrue, r));
      no(fitsR(I1, r) || inc(sTop, r) || isMonoPol(r) || relDbLe(r, DB0));
      no(relDbIsPos(r) || fitsIntRangeRat(r, 0n, 10n));
      th(() => capMask(r));
      th(() => ev(r, L1));
      th(() => evQ(r, R));
      th(() => evQ(DB0, qNeg(R), r));
      th(() => add(r, DB0));
      th(() => ev(E0, L1, r));
      th(() => ev(E0, L1, { env: r }));
    }
    const sp = (x: object) => Object.setPrototypeOf(x, Function.prototype);
    const fS = ["async()=>1", "function*(){}", "async function*(){}"];
    const bF = [revP[4], liveP[4], xrP[4], BaseC, SubC, xRun("() => true")];
    bF.push(...fS.map(ef), ...[...fS.map(ef), class extends BaseC {}].map(sp));
    for (const fnP of bF) {
      const [q, fn] = [qF(f(fnP), R), f(fnP)];
      no(calm(q));
      thMap([pol, eqA], (g) => g(q));
      th(() => ev(C_IO, perf("io", L1), { host: fn }));
      th(() => ev(E0, res(L1), { cont: fn }));
    }
    eq(traps, 0);
    const sFn = ef('function(t){return t==="a"}') as (t: S) => boolean;
    for (const p of [(t: S) => t === "a", sFn, sFn.bind(null), Boolean]) {
      ok(calm(qF(p, R)) && eqA(qF(p, R)).size === 1);
    }
    for (const c of ["", " ", "io\t", "a b", "io\n", "bad\u0007"]) {
      th(() => capMask([c]));
      no(chk(new Set([c]), L1) || capSubset(new Set([c]), new Set([c])));
    }
    const dup = sRec(true, ["a", sInt], ["a", sStr]);
    const badL = [-1, Number.NaN, 2 ** 32].map((n) => qLfp("x", n, qVar("x")));
    no(fitsR(rRec(["a", I1]), dup) || inc(dup, dup) || inc(dup, sTop));
    no(relDbLe(f({}), DB0) || badL.some(calm));
    thMap(badL, pol);
    thMap(badL, eq0);
    th(() => evQ(new Map([["r", new Map()]]), qNeg(R)));
  });
  it("rejects non-plain protos, mutated exotics, cross-realm, extra/symbol/hidden keys, SubArr & normalizes -0", () => {
    const exs: object[] = [new Map(), new Set(), new Date(), /a/, []];
    exs.push(new Error("e"), Promise.resolve(), new WeakMap(), new WeakSet());
    exs.push(new Uint8Array(1), new ArrayBuffer(1), new Object("x"));
    exs.push(new Object(1), new Object(true), ef("arguments"));
    exs.push(ef("function*(){}")(), new Map().entries(), new Set().values());
    for (const ex of exs) {
      const m = Object.setPrototypeOf(ex, Object.prototype);
      no(chk(E0, f(Object.assign(m, lit(1n)))));
      th(() => ev(E0, L1, f(m)));
    }
    no(chk(E0, f(Object.assign(new BaseC(), lit(1n)))));
    no(chk(E0, f(xRun('({ tag: "lit", value: 1n })'))));
    ok(chk(E0, f(Object.assign(Object.create(null), lit(1n)))));
    const [xStr, xSet] = [xRun('new String("io")'), xRun('new Set(["io"])')];
    const [xMap, xArr] = [xRun('new Map([["x",1n]])'), xRun('["io"]')];
    const [xObj, subA] = [xRun("({})"), SubArr.from(["io"])];
    const badLen = new Proxy([], { get: () => rvalToCoreInt(f(null)) });
    const spSpoof = Object.assign(new Array<unknown>(2), { 0: "a", extra: 1 });
    const badAs = [...badK(["a"]), spSpoof, new Array<S>(2)];
    const badC: unknown[] = [xStr, xSet, xMap, xArr, subA, badLen, ...badAs];
    badC.push({ [Symbol.iterator]: boom }, new Object("io"), new FlipSet());
    badC.push("io", rev, Object.setPrototypeOf(new Map(), Set.prototype));
    thMap(badC, (b) => capMask(f(b)));
    eq(traps, 0);
    no(chk(f(xSet), L1) || relDbLe(f(xMap), DB0) || calm(qC(f(subA))));
    no(fitsR(f({ fields: xMap, tag: "record" }), sTop));
    no(calm(qC(f(xArr))) || fitsR(rArr(f(subA)), sArr(sStr)));
    const bLit = [...badK(lit(1n)), gp({ tag: "lit" }, "value", { value: 1n })];
    ok(bLit.every((n) => !chk(E0, f(n))));
    const bPred = [...badK(pRng(1n, 5n)), { extra: 1, tag: "pTrue" }];
    ok(bPred.every((p) => !(evalPred(f(p), rInt(3n)) || imp(f(p), pTrue))));
    const sCyc = cyc("pred", sRef(sInt, 0));
    const bRef = [...badK(sRef(sInt, pGe(0n))), sCyc, sRef(sInt, bPred[0])];
    ok(bRef.every((s) => !(inc(f(s), sTop) || fitsR(I1, f(s)))));
    const gR = [okV(7n), capErr("io"), er("unboundVar", { name: "x" })];
    for (const r of [...gR, DR_ERR, er("noHandler"), er("divZero")]) {
      eq(runC(r), r);
      thMap(badK(r), runC);
    }
    const crossE: unknown[] = [er("capViolation", { name: "x" })];
    crossE.push(er("unboundVar", { op: "io" }), er("divZero", { op: "io" }));
    crossE.push({ kind: "divZero", tag: "bogus" }, { tag: "bogus" });
    thMap(crossE, runC);
    thMap(badAs, (a) => eq0(qC(f(a))));
    thMap(badAs, (a) => evQ(DB0, qNeg(R), f(a)));
    const spTup = Object.assign(new Array<unknown>(2), { 1: sInt });
    const badT = [...badK(["a", sInt]), SubArr.from(["a", sInt]), spTup];
    badT.push(xRun('["a", { tag: "sInt" }]'));
    no(badAs.some((a) => calm(qC(f(a)))) || fitsR(rArr(f(badLen)), sArr(sTop)));
    no(badT.some((t) => inc(sRec(false, f(t)), sTop)));
    no(fitsR(rArr(new Array<V>(2)), sArr(sBot)));
    no(inc(sRec(false, ...new Array<[S, T]>(1)), sTop));
    const srcS = new Set(["io"]);
    const cm = capMask(srcS);
    ok(srcS.add("net").size === 2 && cm.has("io") && !cm.has("net"));
    const neg0Q = qLfp("x", -0, R);
    ok(calm(neg0Q) && pol(neg0Q) === "mono" && eqA(neg0Q).size === 0);
    const pSt = mkP<{ tag: "lfp"; steps: number }>("lfp:steps=t");
    const parsed = pSt({ steps: -0, tag: "lfp" });
    ok(Object.is(parsed?.steps, 0) && Object.isFrozen(parsed));
    const m0 = () => new Map();
    const bO: unknown[] = [null, rev, xObj, xMap, m0(), ...badK({})];
    bO.push({ env: null }, { env: new LyingMap() }, gProp({}, "env", m0));
    bO.push({ env: undefined }, { host: undefined }, { cont: undefined });
    bO.push({ hosts: () => 1n }, { host: 123 }, { cont: "x" });
    bO.push({ env: new Map([["x", "bad"]]) }, gp({}, "env", { value: m0() }));
    thMap(bO, (o) => ev(E0, L1, f(o)));
  });
  it("rejects cycles, getter TOCTOU, forged Set/Map, 0n weights, bad scalar/pol/filter & stays O(poly) on 25-deep DAGs", () => {
    const [cE, cS] = [cyc("arg", res(0)), cyc("elem", sArr(0))];
    const [cP, cQ] = [cyc("p2", pAnd(pTrue, 0)), cyc("q", qNeg(0))];
    const cV: { items: unknown[]; tag: S } = rArr([]);
    cV.items.push(cV);
    no(chk(E0, cE) || one(cE) || imp(cP, pTrue) || inc(cS, sTop));
    no(fitsR(f(cV), sTop) || calm(cQ));
    thMap([eff, ev0], (g) => g(cE));
    thMap([pol, eq0], (g) => g(cQ));
    let flips = 0;
    const gE = gProp({ arg: L1, tag: "perform" }, "op", () => {
      flips += 1;
      return flips === 1 ? "io" : "net";
    });
    const gS = gProp({ pred: pGe(0n), tag: "sRefine" }, "base", () => sInt);
    no(chk(C_IO, f(gE)) || inc(f(gS), sInt));
    th(() => ev(C_IO, f(gE)));
    eq(flips, 0);
    const [lm, pn] = [f(new LyingMap()), perf("net", L1)];
    no(chk(new FlipSet(["io"]), pn) || capSubset(new FlipSet(), E0));
    no(chk(gp(new Set(["io"]), "has", { value: () => true }), pn));
    no(chk(Object.create(Set.prototype), L1) || relDbLe(lm, DB0));
    no(fitsR(f({ fields: lm, tag: "record" }), sTop));
    no(relDbLe(new Map([["r", lm]]), DB0));
    const z0Db: RelDB = new Map([["r", new Map([["a", 0n]])]]);
    const [dA, dB, dC] = [db1("x"), db1("x", -1n), db1("y")];
    no(relDbLe(z0Db, DB0) || relDbIsPos(z0Db));
    eq([add(dA, dB).size, add(dB, dA).size], [0, 0]);
    const pIdx = (_: S, i = 0) => i === 0;
    const pLen = (_: S, _i?: number, a?: S[]) => (a?.length ?? 0) <= 1;
    for (const p of [pIdx, pLen]) {
      const q = qF(p, R);
      const z12 = evQ(add(dA, dC), q);
      ok(calm(q) && zLe(evQ(dA, q), z12) && z12.size === 2);
      ok(zEq(z12, evQ(add(dC, dA), q)));
    }
    let seen: unknown = 1;
    function mutP(this: unknown, t: S) {
      seen = this;
      return this ? Boolean(Object.assign(this, { q: qC(["z"]) })) : t === "a";
    }
    const smQ = qLfp("x", 3, qU(qF(mutP, R), qVar("x")));
    ok(calm(smQ) && zEq(eqA(smQ), zSingle("a", 1n)) && seen === undefined);
    for (const v of [1, "yes"]) {
      const q = qF(() => f(v), R);
      th(() => evQ(dA, q));
    }
    no(fitsIntRangeRat(f(null), 0n, 10n) || fitsIntRangeRat(5n, f("0"), 10n));
    no(fitsIntRangeRat(5n, 0n, f(undefined)) || isMonoPol(f("bogus")));
    const bx = f("bogus");
    th(() => add(z0Db, DB0));
    th(() => evQ(z0Db, R));
    th(() => rvalToCoreInt(f(null)));
    th(() => polJoin("const", bx));
    th(() => polJoin(bx, "const"));
    thMap([polNeg, polAgg], (g) => g(bx));
    th(() => ev(C_IO, perf("io", L1), { host: () => f("oops") }));
    let [aP, bP]: [P, P] = [pGe(0n), pGe(100n)];
    let [aS, bS]: [T, T] = [sRef(sInt, pGe(0n)), sUnion(sStr, sBool)];
    let [gE2, bE]: [E, E] = [L1, lit("bad")];
    let [gP, badP]: [P, P] = [pGe(0n), pGe("bad")];
    let [gS2, badS]: [T, T] = [sInt, sArr("bad")];
    let [gV, bV]: [V, V] = [I1, rInt("bad")];
    let [gQ, bQ]: [Q, Q] = [R, qRel(0)];
    for (let i = 0; i < 25; i += 1) {
      [aP, bP] = [pAnd(aP, pGe(BigInt(i))), pOr(bP, pLe(BigInt(-i - 1)))];
      [aS, bS] = [sRef(aS, pGe(BigInt(i))), sUnion(bS, sBool)];
      [gE2, bE] = [bin("add", gE2, gE2), bin("add", bE, bE)];
      [gP, badP] = [pAnd(gP, gP), pAnd(badP, badP)];
      [gS2, badS] = [sUnion(gS2, gS2), sUnion(badS, badS)];
      [gV, bV] = [rArr([gV, gV]), rArr([bV, bV])];
      [gQ, bQ] = [qLfp(`v${i}`, 1, qU(gQ, gQ)), qU(bQ, bQ)];
    }
    const t0 = performance.now();
    no(imp(aP, bP) || inc(aS, bS));
    ok(imp(aP, aP) && inc(aS, aS) && chk(E0, gE2) && lin(gE2) && one(gE2));
    ok(evalPred(gP, I1) && imp(gP, gP) && fitsR(I1, gS2));
    ok(inc(gS2, gS2) && fitsR(gV, sTop) && calm(gQ));
    no(chk(E0, bE) || lin(bE) || evalPred(badP, I1) || imp(badP, pTrue));
    no(fitsR(bV, sTop) || fitsR(I1, badS) || inc(badS, sTop) || calm(bQ));
    ok(performance.now() - t0 < 50);
  });
});
