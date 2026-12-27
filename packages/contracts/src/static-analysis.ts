/** Workstream W4 (`T-04`, `P-01`, `P-02`, `P-04`, `S-06`): `StaticAnalysis.lean` 1:1. */
import {
  rat,
  ratLe,
  type Val,
  vRat,
  type ZSet,
  zAdd,
  zEq,
  zFromEntries,
  zIsPos,
  zLe,
  zZero,
} from "@lionlang/core";
import {
  type Memo,
  match,
  memo,
  memo1,
  mkP,
  must,
  type Opt,
  ok1,
  ok2,
  type P,
  pArr,
  pBI,
  pBool,
  pCap,
  pFn,
  pMap,
  pName,
  pNz,
  pOptRec,
  pStr,
  type T,
} from "./static-analysis-parse.ts";

type Env = ReadonlyMap<string, bigint>;
type Z = ZSet<string>;
type Dom = readonly string[];
const POLS = new Set<unknown>(["const", "mono", "anti", "nonmono"]);
const ID_H = (_: string, a: bigint) => a;
const pPol: P<Polarity> = (v) =>
  typeof v === "string" && POLS.has(v) ? (v as Polarity) : undefined;

/* ── 1. Static Capability & 2. One-Shot Linear `resume` (`T-04`, `P-01`) ── */
export type CapMask = ReadonlySet<string>;
export type SBinOp = "add" | "sub" | "mul" | "div" | "eq";
export type ResumeToken = "available" | "consumed";
export type EvalErrResult =
  | T<"err", { kind: "capViolation"; op: string }>
  | T<"err", { kind: "unboundVar"; name: string }>
  | T<"err", { kind: "doubleResume" | "noHandler" | "divZero" }>;
export type EvalErrKind = EvalErrResult["kind"];
export type EvalResult = T<"ok", { value: bigint }> | EvalErrResult;
export type SExpr =
  | T<"lit", { value: bigint }>
  | T<"var", { name: string }>
  | T<"binOp", { op: SBinOp; a: SExpr; b: SExpr }>
  | T<"letE", { name: string; rhs: SExpr; body: SExpr }>
  | T<"ifE", { cond: SExpr; thn: SExpr; els: SExpr }>
  | T<"perform", { op: string; arg: SExpr }>
  | T<"handle", { op: string; param: string; body: SExpr; hBody: SExpr }>
  | T<"restrict", { caps: CapMask; body: SExpr }>
  | T<"resume", { arg: SExpr }>;
export interface EvalWithCapsOptions {
  readonly cont?: (reply: bigint) => EvalResult;
  readonly env?: Env;
  readonly host?: (op: string, arg: bigint) => bigint;
}
type E = SExpr;
type M = CapMask;
type EOpts = EvalWithCapsOptions;
const BIN: Record<SBinOp, (a: bigint, b: bigint) => EvalResult> = {
  add: (a, b) => ({ tag: "ok", value: a + b }),
  div: (a, b) =>
    b ? { tag: "ok", value: a / b } : { kind: "divZero", tag: "err" },
  eq: (a, b) => ({ tag: "ok", value: a === b ? 1n : 0n }),
  mul: (a, b) => ({ tag: "ok", value: a * b }),
  sub: (a, b) => ({ tag: "ok", value: a - b }),
};
const capAdd = (m: M, op: string) => new Set([...m, op]);
const capInt = (a: M, b: M) => new Set([...a].filter((x) => b.has(x)));
const capSub = (a: M, b: M) => [...a].every((op) => b.has(op));
export function capMask(ops: readonly string[] | ReadonlySet<string>): CapMask {
  const s = pCap(ops);
  return s ?? new Set(must(pArr(ops, pName), "Invalid cap"));
}
export const capSubset = (a: M, b: M) => ok2(pCap(a), pCap(b), capSub);
const pE = mkP<E>(
  "lit:value=i|var:name=n|binOp:op=o,a=*,b=*|letE:name=n,rhs=*,body=*|ifE:cond=*,thn=*,els=*|perform:op=n,arg=*|handle:op=n,param=n,body=*,hBody=*|restrict:caps=c,body=*|resume:arg=*"
);
const kids = (e: E): readonly E[] =>
  match<E, readonly E[]>(e, {
    binOp: (n) => [n.a, n.b],
    handle: (n) => [n.body, n.hBody],
    ifE: (n) => [n.cond, n.thn, n.els],
    letE: (n) => [n.rhs, n.body],
    lit: () => [],
    perform: (n) => [n.arg],
    restrict: (n) => [n.body],
    resume: (n) => [n.arg],
    var: () => [],
  });
const del = (s: Set<string>, k: string) => [...s].filter((x) => x !== k);
const eff = (e: E, em: Map<E, Set<string>>): Set<string> =>
  memo1(em, e, () =>
    e.tag === "perform"
      ? capAdd(eff(e.arg, em), e.op)
      : e.tag === "handle"
        ? new Set([...del(eff(e.body, em), e.op), ...eff(e.hBody, em)])
        : new Set(kids(e).flatMap((c) => [...eff(c, em)]))
  );
const resOk = (e: E, rm: Map<E, boolean>, em: Map<E, Set<string>>): boolean =>
  memo1(
    rm,
    e,
    () =>
      kids(e).every((c) => resOk(c, rm, em)) &&
      (e.tag !== "restrict" || capSub(eff(e.body, em), e.caps))
  );
const chk = (m: CapMask, e: E): boolean => {
  const em = new Map<E, Set<string>>();
  return resOk(e, new Map(), em) && capSub(eff(e, em), m);
};
const rCnt = (e: E, cm: Map<E, number>): number =>
  memo1(cm, e, () =>
    e.tag === "handle"
      ? 0
      : e.tag === "ifE"
        ? rCnt(e.cond, cm) + Math.max(rCnt(e.thn, cm), rCnt(e.els, cm))
        : e.tag === "resume"
          ? rCnt(e.arg, cm) + 1
          : kids(e).reduce((acc, c) => acc + rCnt(c, cm), 0)
  );
const linOk = (e: E, lm: Map<E, boolean>, cm: Map<E, number>): boolean =>
  memo1(
    lm,
    e,
    () =>
      kids(e).every((c) => linOk(c, lm, cm)) &&
      (e.tag !== "handle" || rCnt(e.hBody, cm) <= 1)
  );
export const inferEffects = (e: E): CapMask => eff(must(pE(e)), new Map());
export const restrictOk = (e: E) =>
  ok1(pE(e), (x) => resOk(x, new Map(), new Map()));
export const staticCheckCaps = (a: M, e: E) => ok2(pCap(a), pE(e), chk);
export const resumeCount = (e: E): number => rCnt(must(pE(e)), new Map());
export const checkHandlersLinear = (e: E) =>
  ok1(pE(e), (x) => linOk(x, new Map(), new Map()));
const oneOk = (s: E) => {
  const cm = new Map<E, number>();
  return linOk(s, new Map(), cm) && rCnt(s, cm) <= 1;
};
export const checkOneShotResume = (h: E) => ok1(pE(h), oneOk);

type Out<A> = T<"ok", { value: A }> | EvalErrResult;
type Comp<A> =
  | T<"done", { v: Out<A> }>
  | T<"perform", { op: string; arg: bigint; next: (r: bigint) => Comp<A> }>;
type C = Comp<bigint>;
type Cont = (reply: bigint) => C;
type Ctx = readonly [CapMask, Env, Opt<Cont>];
type Step = readonly [bigint, ResumeToken];
const dn = <A>(v: Out<A>): Comp<A> => ({ tag: "done", v });
const er = (kind: EvalErrKind, p?: Record<string, string>): Comp<Step> =>
  dn({ ...p, kind, tag: "err" } as EvalErrResult);
const okC = <A>(value: A): Comp<A> => dn({ tag: "ok", value });
const bind = <A, B>(t: Comp<A>, f: (a: A) => Comp<B>): Comp<B> =>
  t.tag === "perform"
    ? { ...t, next: (r) => bind(t.next(r), f) }
    : t.v.tag === "ok"
      ? f(t.v.value)
      : dn(t.v);
const hComp = (op: string, rh: (a: bigint, k: Cont) => C, t: C): C =>
  t.tag === "done"
    ? t
    : t.op === op
      ? rh(t.arg, (r) => hComp(op, rh, t.next(r)))
      : { ...t, next: (r) => hComp(op, rh, t.next(r)) };
const r0 = (c: Ctx, n: E): C => bind(evalC(c, "available", n), ([v]) => okC(v));
const evalC = (c: Ctx, tok: ResumeToken, x: E): Comp<Step> => {
  const [m, e, k] = c;
  const go = (n: E, f: (a: bigint, t: ResumeToken) => Comp<Step>, t = tok) =>
    bind(evalC(c, t, n), ([a, u]) => f(a, u));
  const put = (key: string, v: bigint) => new Map(e).set(key, v);
  const ret = (v: bigint, t = tok): Comp<Step> => okC([v, t]);
  return match<E, Comp<Step>>(x, {
    binOp: (n) =>
      go(n.a, (a, t1) =>
        go(n.b, (b, t2) => bind(dn(BIN[n.op](a, b)), (v) => ret(v, t2)), t1)
      ),
    handle: (n) => {
      const b = r0([capAdd(m, n.op), e, undefined], n.body);
      const h = (a: bigint, ki: Cont) => r0([m, put(n.param, a), ki], n.hBody);
      return bind(hComp(n.op, h, b), ret);
    },
    ifE: (n) => go(n.cond, (v, t) => evalC(c, t, v === 0n ? n.els : n.thn)),
    letE: (n) => go(n.rhs, (v, t) => evalC([m, put(n.name, v), k], t, n.body)),
    lit: (n) => ret(n.value),
    perform: (n) =>
      go(n.arg, (a, t) =>
        m.has(n.op)
          ? { arg: a, next: (r) => ret(r, t), op: n.op, tag: "perform" }
          : er("capViolation", { op: n.op })
      ),
    restrict: (n) => evalC([capInt(m, n.caps), e, k], tok, n.body),
    resume: (n) =>
      go(n.arg, (a, t) =>
        t === "consumed"
          ? er("doubleResume")
          : k
            ? bind(k(a), (v) => ret(v, "consumed"))
            : er("noHandler")
      ),
    var: (n) =>
      e.has(n.name)
        ? ret(e.get(n.name) as bigint)
        : er("unboundVar", { name: n.name }),
  });
};
const pOk = mkP<Extract<EvalResult, { readonly tag: "ok" }>>("ok:value=i");
const pErr = mkP<EvalErrResult>(
  "capViolation:tag=e,op=n|unboundVar:tag=e,name=n|doubleResume:tag=e|noHandler:tag=e|divZero:tag=e",
  { disc: "kind" }
);
const pRes = (v: unknown): Opt<EvalResult> => pOk(v) ?? pErr(v);
const parseOpts = (o: unknown) => {
  const r = pOptRec(o, {
    cont: pFn,
    env: (v) => pMap(v, pStr, pBI),
    host: pFn,
  });
  if (!r) {
    return undefined;
  }
  const { cont: k, env = new Map<string, bigint>(), host: h } = r;
  const host = h ? (op: string, a: bigint) => must(pBI(h(op, a))) : ID_H;
  const cont = k && ((reply: bigint) => dn(must(pRes(k(reply)))));
  return { cont, env, host };
};
export const evalWithCaps = (m: M, e: E, o?: EOpts): EvalResult => {
  const [pm, pe, po] = [must(pCap(m)), must(pE(e)), must(parseOpts(o))];
  let cur = evalC([pm, po.env, po.cont], "available", pe);
  while (cur.tag === "perform") {
    cur = cur.next(po.host(cur.op, cur.arg));
  }
  return cur.v.tag === "ok" ? { tag: "ok", value: cur.v.value[0] } : cur.v;
};

/* ── 3. Structural Subtyping (`schemaIncludes`) & Refinement Schemas ────── */
export type RField = readonly [string, RSchema];
export type RVal =
  | T<"int", { value: bigint }>
  | T<"bool", { value: boolean }>
  | T<"str", { value: string }>
  | T<"arr", { items: readonly RVal[] }>
  | T<"record", { fields: ReadonlyMap<string, RVal> }>;
export type RPred =
  | T<"pTrue" | "pFalse" | "strNonEmpty">
  | T<"intGe", { lo: bigint }>
  | T<"intLe", { hi: bigint }>
  | T<"intEq", { value: bigint }>
  | T<"intRange", { lo: bigint; hi: bigint }>
  | T<"pAnd" | "pOr", { p1: RPred; p2: RPred }>;
export type RSchema =
  | T<"sBot" | "sTop" | "sInt" | "sBool" | "sStr">
  | T<"sArr", { elem: RSchema }>
  | T<"sRec", { fields: readonly RField[]; closed: boolean }>
  | T<"sUnion", { a: RSchema; b: RSchema }>
  | T<"sRefine", { base: RSchema; pred: RPred }>;
type S = RSchema;
type RecS = Extract<S, { readonly tag: "sRec" }>;
type SCmp = (x: S, y: S) => boolean;
const P_TRUE: RPred = { tag: "pTrue" };
const pV = mkP<RVal>(
  "int:value=i|bool:value=b|str:value=s|arr:items=a*|record:fields=m*"
);
const pP = mkP<RPred>(
  "pTrue|pFalse|strNonEmpty|intEq:value=i|intGe:lo=i|intLe:hi=i|intRange:lo=i,hi=i|pAnd:p1=*,p2=*|pOr:p1=*,p2=*",
  {
    map: {
      intRange: (r) => {
        const [lo, hi] = [r.lo as bigint, r.hi as bigint];
        return lo > hi
          ? { tag: "pFalse" }
          : { p1: { lo, tag: "intGe" }, p2: { hi, tag: "intLe" }, tag: "pAnd" };
      },
    },
  }
);
const pS = mkP<S>(
  "sBot|sTop|sInt|sBool|sStr|sArr:elem=*|sRec:closed=b,fields=fs*|sUnion:a=*,b=*|sRefine:base=*,pred=p",
  { sub: { p: pP } }
);
const evalP = (p: RPred, v: RVal, pm: Memo): boolean =>
  memo(pm, p, v, () =>
    match<RPred, boolean>(p, {
      intEq: (n) => v.tag === "int" && v.value === n.value,
      intGe: (n) => v.tag === "int" && v.value >= n.lo,
      intLe: (n) => v.tag === "int" && v.value <= n.hi,
      intRange: (n) => v.tag === "int" && v.value >= n.lo && v.value <= n.hi,
      pAnd: (n) => evalP(n.p1, v, pm) && evalP(n.p2, v, pm),
      pFalse: () => false,
      pOr: (n) => evalP(n.p1, v, pm) || evalP(n.p2, v, pm),
      pTrue: () => true,
      strNonEmpty: () => v.tag === "str" && v.value.length > 0,
    })
  );
export const evalPred = (p: RPred, v: RVal) =>
  ok2(pP(p), pV(v), (x, y) => evalP(x, y, new WeakMap()));
const atomImp = (a: RPred, b: RPred): boolean =>
  (a.tag === "intGe" && b.tag === "intGe" && b.lo <= a.lo) ||
  (a.tag === "intLe" && b.tag === "intLe" && a.hi <= b.hi) ||
  (a.tag === "intEq" &&
    ((b.tag === "intEq" && a.value === b.value) ||
      (b.tag === "intGe" && b.lo <= a.value) ||
      (b.tag === "intLe" && a.value <= b.hi))) ||
  (a.tag === "strNonEmpty" && b.tag === "strNonEmpty");
const impRec = (a: RPred, b: RPred, m: Memo): boolean =>
  memo(m, a, b, () => {
    const g = (x: RPred, y: RPred) => impRec(x, y, m);
    return b.tag === "pTrue" || a.tag === "pFalse"
      ? true
      : a.tag === "pOr"
        ? g(a.p1, b) && g(a.p2, b)
        : b.tag === "pAnd"
          ? g(a, b.p1) && g(a, b.p2)
          : (a.tag === "pAnd" && (g(a.p1, b) || g(a.p2, b))) ||
            (b.tag === "pOr" && (g(a, b.p1) || g(a, b.p2))) ||
            atomImp(a, b);
  });
const imp0 = (x: RPred, y: RPred) => impRec(x, y, new WeakMap());
export const predImplies = (a: RPred, b: RPred) => ok2(pP(a), pP(b), imp0);
const fitRec = (f: ReadonlyMap<string, RVal>, n: RecS, fm: Memo, pm: Memo) =>
  (!n.closed || f.size === n.fields.length) &&
  n.fields.every(([k, t]) => f.has(k) && fitsRec(f.get(k) as RVal, t, fm, pm));
const fitsRec = (v: RVal, s: S, fm: Memo, pm: Memo): boolean =>
  memo(fm, v, s, () =>
    match<S, boolean>(s, {
      sArr: (n) =>
        v.tag === "arr" && v.items.every((x) => fitsRec(x, n.elem, fm, pm)),
      sBool: () => v.tag === "bool",
      sBot: () => false,
      sInt: () => v.tag === "int",
      sRec: (n) => v.tag === "record" && fitRec(v.fields, n, fm, pm),
      sRefine: (n) => fitsRec(v, n.base, fm, pm) && evalP(n.pred, v, pm),
      sStr: () => v.tag === "str",
      sTop: () => true,
      sUnion: (n) => fitsRec(v, n.a, fm, pm) || fitsRec(v, n.b, fm, pm),
    })
  );
export const fitsR = (v: RVal, s: S) =>
  ok2(pV(v), pS(s), (x, y) => fitsRec(x, y, new WeakMap(), new WeakMap()));
const recInc = (a: RecS, b: RecS, g: SCmp) => {
  const m = new Map(a.fields);
  const eq = !b.closed || (a.closed && a.fields.length === b.fields.length);
  return eq && b.fields.every(([k, t]) => m.has(k) && g(m.get(k) as S, t));
};
const incRec = (a: S, b: S, sm: Memo, pm: Memo): boolean =>
  memo(sm, a, b, () => {
    const g: SCmp = (x, y) => incRec(x, y, sm, pm);
    const r = (x: RPred, y: RPred) => impRec(x, y, pm);
    return b.tag === "sTop" || a.tag === "sBot"
      ? true
      : a.tag === "sUnion"
        ? g(a.a, b) && g(a.b, b)
        : a.tag === "sRefine"
          ? g(a.base, b) ||
            (b.tag === "sRefine" && g(a.base, b.base) && r(a.pred, b.pred)) ||
            (b.tag === "sUnion" && (g(a, b.a) || g(a, b.b)))
          : b.tag === "sUnion"
            ? g(a, b.a) || g(a, b.b)
            : b.tag === "sRefine"
              ? g(a, b.base) && r(P_TRUE, b.pred)
              : a.tag === "sArr" && b.tag === "sArr"
                ? g(a.elem, b.elem)
                : a.tag === "sRec" && b.tag === "sRec"
                  ? recInc(a, b, g)
                  : a.tag === b.tag && a.tag !== "sArr" && a.tag !== "sRec";
  });
const inc0 = (x: S, y: S) => incRec(x, y, new WeakMap(), new WeakMap());
export const schemaIncludes = (a: S, b: S) => ok2(pS(a), pS(b), inc0);
export const rvalToCoreInt = (n: bigint): Val => vRat(rat(must(pBI(n))));
const isB = (x: unknown) => typeof x === "bigint";
export const fitsIntRangeRat = (n: bigint, lo: bigint, hi: bigint) =>
  [n, lo, hi].every(isB) && ratLe(rat(lo), rat(n)) && ratLe(rat(n), rat(hi));

/* ── 4. Datafun-Style Static CALM Monotonicity Typing (`S-06`) ──────────── */
export type Polarity = "const" | "mono" | "anti" | "nonmono";
export type RelDB = ReadonlyMap<string, Z>;
export type RQuery =
  | T<"constSet", { values: readonly string[] }>
  | T<"baseRel" | "recVar", { name: string }>
  | T<"union" | "posJoin", { q1: RQuery; q2: RQuery }>
  | T<"filter", { pred: (tuple: string) => boolean; q: RQuery }>
  | T<"neg" | "aggCount", { q: RQuery }>
  | T<"lfp", { varName: string; steps: number; body: RQuery }>;
type Q = RQuery;
export const polJoin = (a: Polarity, b: Polarity): Polarity => {
  const [x, y] = [must(pPol(a)), must(pPol(b))];
  return x === "const" ? y : y === "const" ? x : x === y ? x : "nonmono";
};
export const polNeg = (p: Polarity): Polarity => {
  const x = must(pPol(p));
  return x === "mono" ? "anti" : x === "anti" ? "mono" : x;
};
export const polAgg = (p: Polarity): Polarity =>
  must(pPol(p)) === "const" ? "const" : "nonmono";
export const isMonoPol = (p: Polarity) => p === "const" || p === "mono";
const pQ = mkP<Q>(
  "constSet:values=sa|baseRel:name=n|recVar:name=n|union:q1=*,q2=*|posJoin:q1=*,q2=*|filter:pred=f,q=*|neg:q=*|aggCount:q=*|lfp:varName=n,steps=t,body=*"
);
const pD = (v: unknown) => pMap(v, pName, (z) => pMap(z, pStr, pNz));
const keys2 = (a: RelDB, b: RelDB) => [...new Set([...a.keys(), ...b.keys()])];
const zGet = (db: RelDB, r: string) => db.get(r) ?? zZero();
const inferPol = (
  ctx: string,
  q: Q,
  cache: Map<string, Map<Q, Polarity>>
): Polarity =>
  memo1(
    memo1(cache, ctx, () => new Map<Q, Polarity>()),
    q,
    () => {
      const go = (x: Q, c = ctx) => inferPol(c, x, cache);
      return match<Q, Polarity>(q, {
        aggCount: (n) => polAgg(go(n.q)),
        baseRel: () => (ctx === "D" ? "mono" : "const"),
        constSet: () => "const",
        filter: (n) => go(n.q),
        lfp: (n) => {
          const vk = `V:${n.varName}`;
          return isMonoPol(go(n.body, vk))
            ? go(n.body, ctx === vk ? "" : ctx)
            : "nonmono";
        },
        neg: (n) => polNeg(go(n.q)),
        posJoin: (n) => polJoin(go(n.q1), go(n.q2)),
        recVar: (n) => (ctx === `V:${n.name}` ? "mono" : "const"),
        union: (n) => polJoin(go(n.q1), go(n.q2)),
      });
    }
  );
const pol0 = (q: Q) => inferPol("D", q, new Map());
export const inferPolarity = (q: Q): Polarity => pol0(must(pQ(q)));
export const isStaticCalmMonotone = (q: Q) =>
  ok1(pQ(q), (x) => isMonoPol(pol0(x)));
const dbLe = (x: RelDB, y: RelDB) =>
  keys2(x, y).every((r) => zLe(zGet(x, r), zGet(y, r)));
export const relDbLe = (a: RelDB, b: RelDB) => ok2(pD(a), pD(b), dbLe);
export const relDbAdd = (a: RelDB, b: RelDB): RelDB => {
  const [pa, pb] = [must(pD(a)), must(pD(b))];
  const z = (r: string) => zFromEntries(zAdd(zGet(pa, r), zGet(pb, r)));
  const es = keys2(pa, pb).map((r): [string, Z] => [r, z(r)]);
  return new Map(es.filter(([, v]) => v.size > 0));
};
const dbPos = (p: RelDB) => [...p.values()].every(zIsPos);
export const relDbIsPos = (db: RelDB) => ok1(pD(db), dbPos);
const indZ = (ks: Iterable<string>) =>
  zFromEntries([...new Set(ks)].map((t): [string, bigint] => [t, 1n]));
const posK = (z: Z) => [...z].flatMap(([k, w]) => (w > 0n ? [k] : []));
const has1 = (z: Z, k: string) => (z.get(k) ?? 0n) > 0n;
const negQ = (z: Z, d?: Dom) =>
  indZ(must(d, "neg requires domain").filter((t) => !has1(z, t)));
const joinQ = (a: Z, b: Z) => indZ(posK(a).filter((k) => has1(b, k)));
const evalQ = (db: RelDB, env: ReadonlyMap<string, Z>, q: Q, dom?: Dom): Z => {
  const ev = (x: Q, e = env) => evalQ(db, e, x, dom);
  const lfp = (k: string, s: number, b: Q): Z => {
    let [a, prev]: [Z, Opt<Z>] = [zZero(), undefined];
    for (let i = 0; i < s && !(prev && zEq(a, prev)); i += 1) {
      [prev, a] = [a, ev(b, new Map(env).set(k, a))];
    }
    return a;
  };
  return match<Q, Z>(q, {
    aggCount: (n) => indZ([String(posK(ev(n.q)).length)]),
    baseRel: (n) => indZ(posK(zGet(db, n.name))),
    constSet: (n) => indZ(n.values),
    filter: ({ pred, q }) =>
      indZ(posK(ev(q)).filter((t) => must(pBool(pred(t))))),
    lfp: (n) => lfp(n.varName, n.steps, n.body),
    neg: (n) => negQ(ev(n.q), dom),
    posJoin: (n) => joinQ(ev(n.q1), ev(n.q2)),
    recVar: (n) => env.get(n.name) ?? zZero(),
    union: (n) => indZ([...posK(ev(n.q1)), ...posK(ev(n.q2))]),
  });
};
export const evalQuery = (db: RelDB, q: Q, dom?: Dom): Z => {
  const d = dom === undefined ? undefined : must(pArr(dom, pStr));
  return evalQ(must(pD(db)), new Map(), must(pQ(q)), d);
};
