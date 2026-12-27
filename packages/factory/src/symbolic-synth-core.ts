/** Core primitives & total copy-normalizing parsers for Workstream W5. */
import {
  type FarkasSplitCert as Crt,
  checkFarkasSplitCert,
  type FinSys,
  type LinResult,
  normalizeLinIneq,
  type LinIneq as Q,
  type Rational as R,
  RAT_ZERO,
  rat,
  ratAdd,
  ratCmp,
  ratIsInt,
  ratIsZero,
  ratMul,
  ratNeg,
  ratSub,
  solveLIA,
} from "@lionlang/core";

type I = bigint;
type Is = readonly I[];
type N = number;
type S = string;
type B = boolean;
type U = unknown;
type Qs = readonly Q[];
type Dnf = readonly Qs[];
type C = SynthCond;
type P = SynthProg;
type Sp = LinearSynthSpec;
type KC = "eqConst" | "geConst" | "ltConst" | "leConst";
export type IntLike = I | N;
export type SynthCond =
  | { readonly tag: "ltZero" | "leZero" }
  | { readonly k: I; readonly tag: KC }
  | { readonly cond: C; readonly tag: "not" }
  | { readonly left: C; readonly right: C; readonly tag: "and" | "or" };
export type SynthProg =
  | { readonly tag: "nop" | "neg" }
  | { readonly k: I; readonly tag: "setConst" | "addConst" | "mulConst" }
  | { readonly first: P; readonly second: P; readonly tag: "seq" }
  | {
      readonly cond: C;
      readonly elseBr: P;
      readonly tag: "ite";
      readonly thenBr: P;
    };
export interface VerifiedLinObligation {
  readonly cert: Crt;
  readonly sys: Qs;
}
export interface AffinePath {
  readonly guards: Qs;
  readonly outCoeff: I;
  readonly outConst: I;
}
export interface LinearSynthSpec {
  readonly post: Dnf;
  readonly pre: Qs;
}
export interface RelSpec {
  readonly rpostNegatedBranches: Dnf;
  readonly rpre: Qs;
  readonly rpreAuxVars?: N;
}
export interface LinearTransitionSystem {
  readonly init: Qs;
  readonly stateDim?: N;
  readonly step: Qs;
}
export interface CloverDocArtifact {
  readonly description: S;
  readonly reconstructed: Sp;
}
export interface CloverArtifact {
  readonly code: P;
  readonly doc: CloverDocArtifact;
  readonly requireFunctionalSpec?: B;
  readonly spec: Sp;
}
export interface VerifiedCerts {
  readonly certs: readonly Crt[];
  readonly obligations: readonly VerifiedLinObligation[];
  readonly status: "verified";
}
export type VerifyOutcome<X> =
  | VerifiedCerts
  | ({ readonly status: "counterexample" } & X)
  | { readonly reason: S; readonly status: "unknown" };

const safe = <T>(fn: () => T): T | undefined => {
  try {
    return fn();
  } catch {
    return undefined;
  }
};
const wrap =
  <A extends U[], T>(fn: (...a: A) => T) =>
  (...a: A): T | undefined =>
    safe(() => fn(...a));
const objOk = (v: U): v is Record<S, U> =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const fnOk = (v: U) => typeof v === "function";
const live = (v: U, ok: (x: U) => B) =>
  Boolean(safe(() => ok(v) && Object.getPrototypeOf(v) !== undefined));
const isObj = (v: U): v is Record<S, U> => live(v, objOk);
const isFn = (v: U): v is (...a: U[]) => U => live(v, fnOk);
const pOptB = (v: U) => v === undefined || typeof v === "boolean";
const pBig = (v: U) => (typeof v === "bigint" ? v : undefined);
const pStr = (v: U) => (typeof v === "string" ? v : undefined);
const pInt = (v: U) =>
  pBig(v) ?? (Number.isSafeInteger(v) ? BigInt(v as N) : undefined);
const die = (m = "Invalid"): never => {
  throw new RangeError(m);
};
const req = <T>(v: T | undefined) => v ?? die();
const chkObj = (v: U) => (isObj(v) ? v : die());
const chkCap = <T>(n: N, c: N | undefined, v: T) =>
  c !== undefined && n > c ? die("cap") : v;
const mkQ = (coeffs: readonly R[], rhs: R, s?: B): Q =>
  s ? { coeffs, rhs, strict: true } : { coeffs, rhs };
const maxVars = (s: Qs) => s.reduce((n, q) => Math.max(n, q.coeffs.length), 0);
const isNat = (v: U) => Number.isSafeInteger(v) && (v as N) >= 0;
export const parseNonNegInt = (v: U, m = 0) =>
  isNat(m) && isNat(v) && (v as N) >= m ? (v as N) || 0 : undefined;
const pNat = parseNonNegInt;
const optOk = (v: U, m = 0) => v === undefined || pNat(v, m) !== undefined;
export const parseDenseArray = <T>(raw: U, f: (v: U, i: N) => T | undefined) =>
  safe(() => {
    const a: U[] = Array.isArray(raw) && isFn(f) ? raw : die("arr");
    const out: T[] = [];
    for (let i = 0, n = a.length; i < n; i += 1) {
      out.push(req(Object.hasOwn(a, i) ? f(a[i], i) : undefined));
    }
    return out;
  });
const pArr = parseDenseArray;
export const parseRat = wrap((raw: U): R => {
  const o = chkObj(raw);
  const [n, d] = [req(pBig(o.num)), req(pBig(o.den))];
  const c = d > 0n ? rat(n, d) : die("r");
  return c.num === n && c.den === d ? c : die("r");
});
const pR = parseRat;
export const parseIneq = wrap((raw: U, a?: N): Q => {
  const o = optOk(a) ? chkObj(raw) : die("q");
  const [s, r, c] = [o.strict, req(pR(o.rhs)), req(pArr(o.coeffs, pR))];
  return pOptB(s) && c.length <= (a ?? c.length) ? mkQ(c, r, s as B) : die("q");
});
export const parseSys = (v: U, a?: N) =>
  optOk(a) ? pArr(v, (q) => parseIneq(q, a)) : undefined;
export const parseDnf = (v: U, a?: N) =>
  optOk(a) ? pArr(v, (b) => parseSys(b, a)) : undefined;
function pCert(raw: U, sl?: N, vb?: N, seen = new Set<object>()): Crt {
  const o = optOk(sl, 1) && optOk(vb) ? chkObj(raw) : die("c");
  const [t, capV] = seen.has(o) ? die("c") : [o.tag, vb ?? 65_536];
  seen.add(o);
  if (t === "farkas") {
    const w = req(pArr(o.weights, pR));
    const ok = (!sl || w.length === sl) && w.every((x) => x.num >= 0n);
    return ok && w.length ? { tag: t, weights: w } : die("f");
  }
  const v = t === "split" ? pNat(o.varIdx) : undefined;
  const cs = t === "linSplit" ? pArr(o.coeffs, pBig) : undefined;
  const [nx, okS] = [sl ? sl + 1 : undefined, v !== undefined && v < capV];
  const okL = Boolean(cs && cs.length <= capV && cs.some((c) => c !== 0n));
  const bound = req(okS || okL ? pBig(o.bound) : undefined);
  const left = pCert(o.left, nx, vb, seen);
  const right = pCert(o.right, nx, vb, seen);
  return okS
    ? { tag: "split", varIdx: v as N, bound, left, right }
    : { tag: "linSplit", coeffs: cs as I[], bound, left, right };
}
export const parseCert = wrap((raw: U, sl?: N, vb?: N) => pCert(raw, sl, vb));
const AST = new Map(
  "c:ltZero=,c:leZero=,c:eqConst=b.k,c:geConst=b.k,c:ltConst=b.k,c:leConst=b.k,c:not=c.cond,c:and=c.left;c.right,c:or=c.left;c.right,p:nop=,p:neg=,p:setConst=b.k,p:addConst=b.k,p:mulConst=b.k,p:seq=p.first;p.second,p:ite=c.cond;p.thenBr;p.elseBr"
    .split(",")
    .map((x) => x.split("=") as [S, S])
);
type AMemo = Map<object, [S, U]>;
function pAst(raw: U, k: S, seen = new Set<object>(), m: AMemo = new Map()): U {
  const o = chkObj(raw);
  const h = seen.has(o) ? die("ast") : m.get(o);
  if (h) {
    return h[0] === k ? h[1] : die("ast");
  }
  const t = req(pStr(o.tag));
  const sh = req(AST.get(`${k}:${t}`));
  const cmp = sh.length > 3 && Boolean(seen.add(o));
  const out: Record<S, U> = { tag: t };
  for (const f of sh ? sh.split(";") : []) {
    const [ck, key] = f.split(".") as [S, S];
    out[key] = req(ck === "b" ? pBig(o[key]) : pAst(o[key], ck, seen, m));
  }
  return cmp ? out : m.set(o, [k, out]) && out;
}
export const parseCond = wrap((raw: U) => pAst(raw, "c") as C);
export const parseProg = wrap((raw: U) => pAst(raw, "p") as P);
export const parseLinearSpec = wrap((raw: U): Sp => {
  const o = chkObj(raw);
  return { pre: req(parseSys(o.pre, 1)), post: req(parseDnf(o.post, 2)) };
});
const pSp = parseLinearSpec;
export const parseRelSpec = wrap((raw: U) => {
  const o = chkObj(raw);
  const [rpre, ra] = [req(parseSys(o.rpre)), o.rpreAuxVars];
  const rnb = req(parseDnf(o.rpostNegatedBranches));
  const preAux = Math.max(0, maxVars(rpre) - 2);
  const ok = (ra === undefined ? preAux : pNat(ra)) === preAux;
  return ok ? { rpre, rpostNegatedBranches: rnb, preAux } : die("aux");
});
export const parseTransitionSys = wrap((raw: U) => {
  const o = chkObj(raw);
  const rd = o.stateDim;
  const d = rd === undefined ? 1 : req(pNat(rd, 1));
  const n = d <= 4096 ? d : die("dim");
  const [init, step] = [req(parseSys(o.init, n)), req(parseSys(o.step, 2 * n))];
  return { stateDim: n, init, step };
});
const isPlain = (v: U, p: object) =>
  objOk(v) && Object.getPrototypeOf(v) === p && !Reflect.ownKeys(v).length;
function pSet(raw: U, ok?: ReadonlySet<S>) {
  const out = isPlain(raw, Set.prototype) ? new Set<S>() : die("set");
  const f = (s: U) => out.add(req(!ok || ok.has(s as S) ? pStr(s) : undefined));
  Set.prototype.forEach.call(raw, f);
  return out;
}
export const parseFinSys = wrap((sys: U, prop: U) => {
  const o = chkObj(sys);
  const states = req(pArr(o.states, pStr));
  const ss = new Set(states);
  const [init, p, rst] = [pSet(o.init, ss), pSet(prop), o.step];
  const step = isPlain(rst, Map.prototype) ? new Map<S, Set<S>>() : die("map");
  Map.prototype.forEach.call(rst, (v: U, k: U) =>
    step.set(req(ss.has(k as S) ? pStr(k) : undefined), pSet(v, ss))
  );
  return { sys: { states, init, step } as FinSys, prop: p };
});
export const parseCloverDoc = wrap((raw: U): CloverDocArtifact => {
  const o = chkObj(raw);
  const [d, r] = [req(pStr(o.description)), req(pSp(o.reconstructed))];
  return { description: d, reconstructed: r };
});
export const parseCloverArtifact = wrap((raw: U): CloverArtifact => {
  const o = chkObj(raw);
  const [rf, code] = [o.requireFunctionalSpec, req(parseProg(o.code))];
  const [spec, doc] = [req(pSp(o.spec)), req(parseCloverDoc(o.doc))];
  const f = rf === undefined ? {} : { requireFunctionalSpec: rf as B };
  return pOptB(rf) ? { code, spec, doc, ...f } : die("rf");
});
export const isCanonRat = (r: R) => parseRat(r) !== undefined;
export const isCanonIneq = (q: Q) => parseIneq(q) !== undefined;
export const isCanonSys = (s: Qs) => parseSys(s) !== undefined;
export const isCanonCert = (c: Crt, l?: N, b?: N) =>
  parseCert(c, l, b) !== undefined;
export function linIneq(cs: readonly IntLike[], rhs: IntLike, s?: B): Q {
  const [pcs, pr] = [req(pArr(cs, pInt)), req(pInt(rhs))];
  return mkQ(pOptB(s) ? pcs.map((c) => rat(c)) : die("linIneq"), rat(pr), s);
}
export function linEq(cs: readonly IntLike[], rhs: IntLike) {
  const q = linIneq(cs, rhs);
  return [q, mkQ(q.coeffs.map(ratNeg), ratNeg(q.rhs))] as const;
}
function leafAff(p: Exclude<P, { tag: "seq" | "ite" }>): readonly [I, I] {
  const [t, k] = [p.tag, "k" in p ? p.k : 0n];
  const m = t === "mulConst" ? k : t === "setConst" ? 0n : 1n;
  return [t === "neg" ? -1n : m, t === "setConst" || t === "addConst" ? k : 0n];
}
function evCond(c: C, x: I): B {
  if (c.tag === "not") {
    return !evCond(c.cond, x);
  }
  if (c.tag === "and" || c.tag === "or") {
    const [l, r] = [evCond(c.left, x), evCond(c.right, x)];
    return c.tag === "and" ? l && r : l || r;
  }
  const k = "k" in c ? c.k : 0n;
  const eg = c.tag === "eqConst" ? x === k : x >= k;
  const le = c.tag === "ltZero" || c.tag === "ltConst" ? x < k : x <= k;
  return c.tag === "eqConst" || c.tag === "geConst" ? eg : le;
}
function exProg(p: P, x: I): I {
  if (p.tag === "seq" || p.tag === "ite") {
    return p.tag === "seq"
      ? exProg(p.second, exProg(p.first, x))
      : exProg(evCond(p.cond, x) ? p.thenBr : p.elseBr, x);
  }
  const [c, k] = leafAff(p);
  return c * x + k;
}
const pV = (v: U) => req(pArr(v, pBig));
export const evalCond = (c: C, x: I) => evCond(req(parseCond(c)), req(pBig(x)));
export const execSynth = (p: P, x: I) =>
  exProg(req(parseProg(p)), req(pBig(x)));
function evIneq(q: Q, v: Is) {
  const f = (a: R, c: R, i: N) =>
    ratIsZero(c) ? a : ratAdd(a, ratMul(c, rat(v[i] ?? 0n)));
  const d = ratCmp(q.coeffs.reduce(f, RAT_ZERO), q.rhs);
  return q.strict ? d < 0 : d <= 0;
}
const evConj = (qs: Qs, v: Is) => qs.every((q) => evIneq(q, v));
export const evalLinIneq = (q: Q, v: Is) => evIneq(req(parseIneq(q)), pV(v));
export const evalLinConj = (s: Qs, v: Is) => evConj(req(parseSys(s)), pV(v));
export const satisfiesLinearSpecAt = (s: Sp, x: I, y: I) => {
  const ps = typeof x === "bigint" && typeof y === "bigint" ? pSp(s) : 0;
  return ps ? !evConj(ps.pre, [x]) || w5.evDnf(ps.post, [x, y]) : false;
};
const negDnf = wrap((dnf: Dnf, va: N, bc?: N): Q[][] => {
  const [a, cap] = [req(pNat(va)), req(w5.pOpts([bc]))[0]];
  const p = req(parseDnf(dnf, a));
  const init: Q[][] = p.some((c) => !c.length) ? [] : [[]];
  let acc = p.length ? init : chkCap(1, cap, init);
  for (const conj of acc.length ? p : []) {
    const ns = conj.map((q) => normalizeLinIneq(q, "int", true));
    const nxt = chkCap(acc.length * ns.length, cap, acc);
    acc = nxt.flatMap((prev) => ns.map((nl) => [...prev, nl]));
  }
  return acc;
});
export const negateDnfInt = (d: Dnf, a: N, b?: N): Dnf => req(negDnf(d, a, b));
function chkCert(s: Qs, raw: U): Crt | undefined {
  const c = s.length ? parseCert(raw, s.length, maxVars(s)) : undefined;
  return c && checkFarkasSplitCert(s, c, "int") ? c : undefined;
}
export function solveLIACertified(sys: Qs, mn?: N): LinResult {
  const [pSys, ps] = [parseSys(sys), w5.pOpts([mn])];
  if (!(pSys && ps)) {
    return w5.unk("Malformed input");
  }
  try {
    const r = solveLIA(pSys, ps[0]);
    if (r.status !== "sat") {
      const c = r.status === "unsat" ? chkCert(pSys, r.cert) : undefined;
      const u = c ? { status: "unsat" as const, cert: c } : w5.unk("Cert");
      return r.status === "unknown" ? r : u;
    }
    const m = pArr(r.model, pR);
    const vs = m?.every(ratIsInt) ? m.map((v) => v.num) : undefined;
    const ok = vs && evConj(pSys, vs);
    return ok ? { status: "sat", model: m as R[] } : w5.unk("Model");
  } catch (e) {
    return w5.unk(e instanceof Error ? e.message : "LIA failed");
  }
}
function subAff(q: Q, a: AffinePath, b?: AffinePath, pad: readonly R[] = []) {
  const mul = (c: R, k: I) => ratMul(c, rat(k));
  const [c0, c1] = [q.coeffs[0] ?? RAT_ZERO, q.coeffs[1] ?? RAT_ZERO];
  const [a0, r0] = [mul(c0, a.outCoeff), ratSub(q.rhs, mul(c0, a.outConst))];
  const tl = b && q.coeffs.length > 2 ? [...pad, ...q.coeffs.slice(2)] : [];
  const cs = b ? [a0, mul(c1, b.outCoeff), ...tl] : [a0];
  return mkQ(cs, b ? ratSub(r0, mul(c1, b.outConst)) : r0, q.strict);
}
const q1 = (c: I, r: I) => linIneq([c], r);
const prepG = (gs: Dnf, ps: readonly AffinePath[]) =>
  gs.flatMap((g) => ps.map((a) => ({ ...a, guards: [...g, ...a.guards] })));
function cBr(c: C, neg: B, cap?: N): Dnf {
  if (c.tag === "not") {
    return cBr(c.cond, !neg, cap);
  }
  if (c.tag === "and" || c.tag === "or") {
    const [l, r] = [cBr(c.left, neg, cap), cBr(c.right, neg, cap)];
    const d = (c.tag === "and") === neg;
    const n = d ? l.length + r.length : l.length * r.length;
    return chkCap(n, cap, d)
      ? [...l, ...r]
      : l.flatMap((a) => r.map((b) => [...a, ...b]));
  }
  const k = "k" in c ? c.k : 0n;
  const ub = c.tag === "leZero" || c.tag === "leConst" ? k : k - 1n;
  const fl = neg !== (c.tag === "geConst");
  const lit = [[q1(fl ? -1n : 1n, fl ? -ub - 1n : ub)]];
  const eqB = neg ? [[q1(1n, k - 1n)], [q1(-1n, -k - 1n)]] : [linEq([1n], k)];
  const res = c.tag === "eqConst" ? eqB : lit;
  return chkCap(res.length, cap, res);
}
const seqP = (a: AffinePath, b: AffinePath): AffinePath => ({
  guards: [...a.guards, ...b.guards.map((q) => subAff(q, a))],
  outCoeff: b.outCoeff * a.outCoeff,
  outConst: b.outCoeff * a.outConst + b.outConst,
});
function dPaths(p: P, cap?: N): readonly AffinePath[] {
  if (p.tag === "ite") {
    const [gt, gf] = [cBr(p.cond, false, cap), cBr(p.cond, true, cap)];
    const [t, e] = [dPaths(p.thenBr, cap), dPaths(p.elseBr, cap)];
    const n = gt.length * t.length + gf.length * e.length;
    return chkCap(n, cap, 1) && prepG(gt, t).concat(prepG(gf, e));
  }
  if (p.tag === "seq") {
    const [l, r] = [dPaths(p.first, cap), dPaths(p.second, cap)];
    const nxt = chkCap(l.length * r.length, cap, l);
    return nxt.flatMap((a) => r.map((b) => seqP(a, b)));
  }
  const [outCoeff, outConst] = leafAff(p);
  return chkCap(1, cap, [{ guards: [], outCoeff, outConst }]);
}
export const decomposeSynthPaths = wrap((p: P, mp?: N) =>
  dPaths(req(parseProg(p)), req(w5.pOpts([mp]))[0])
);
const pOpt1 = (v: U) => (v === undefined ? -1 : pNat(v));
const zPad = (n: N) => new Array<R>(n).fill(RAT_ZERO);
export const w5 = Object.freeze({
  safe,
  wrap,
  isObj,
  isFn,
  pOptB,
  pBig,
  pSpec: parseLinearSpec,
  pProg: parseProg,
  evC: evalLinConj,
  ex: execSynth,
  mkQ,
  negDnf,
  subAff,
  chkCert,
  zPad,
  unk: (reason: S) => ({ status: "unknown" as const, reason }),
  evDnf: (d: Dnf, v: Is) => d.some((b) => evConj(b, v)),
  negLits: (qs: Qs) => qs.map((q) => [normalizeLinIneq(q, "int", true)]),
  toInts: (m: readonly R[], n: N) =>
    Array.from({ length: Math.max(n, m.length) }, (_, i) => m[i]?.num ?? 0n),
  pOpts: (xs: readonly U[]) =>
    pArr(xs, pOpt1)?.map((n) => (n < 0 ? undefined : n)),
  mkOk: (o: readonly VerifiedLinObligation[]): VerifiedCerts => ({
    status: "verified",
    certs: o.map((x) => x.cert),
    obligations: o,
  }),
  shiftAll: (qs: Qs, n: N) =>
    qs.map((q) => mkQ([...zPad(n), ...q.coeffs], q.rhs, q.strict)),
  ineqKey: (q: Q) => {
    const i = q.coeffs.findLastIndex((c) => !ratIsZero(c));
    const cs = q.coeffs.slice(0, i + 1).map((c) => `${c.num}/${c.den}`);
    return `${cs}|${q.rhs.num}/${q.rhs.den}|${q.strict ? 1 : 0}`;
  },
});
