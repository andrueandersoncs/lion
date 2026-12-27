/** Boundary copy-normalizing parsers & memoization helpers for W4 static analysis. */
import { types } from "node:util";

type B = boolean;
type S = string;
type U = unknown;
type Obj = Record<S, U>;
type Vis = Set<object>;
type Fn = (...a: U[]) => U;
type FFn = (v: U, s: Vis, g: (x: U, s: Vis) => U) => U;
export type Memo = WeakMap<object, WeakMap<object, B>>;
export type Opt<X> = X | undefined;
export type P<X> = (v: U) => Opt<X>;
export type T<K extends S, D = object> = K extends S
  ? { readonly tag: K } & Readonly<D>
  : never;
export type MkP<X> = (v: U, s?: Vis, d?: Map<object, U>, b?: Vis) => Opt<X>;
export interface MkPOpts<X> {
  readonly disc?: S;
  readonly map?: Readonly<Record<S, (r: Obj) => Opt<X>>>;
  readonly sub?: Readonly<Record<S, MkP<U>>>;
}
const O = Object;
const [proto, has, keys] = [O.getPrototypeOf, O.hasOwn, Reflect.ownKeys];
const [isInt, isProxy] = [Number.isSafeInteger, types.isProxy];
const [SET_V, MAP_E] = [Set.prototype.values, Map.prototype.entries];
const FN_S = Function.prototype.toString;
const BIN_OPS = new Set(["add", "sub", "mul", "div", "eq"]);
const BAD_FN = /^(?:class\b|async\b|function\s*\*|\*)/;
const UT = types as unknown as Record<S, (v: U) => B>;
const EX_S =
  "isMap,isSet,isDate,isRegExp,isBoxedPrimitive,isNativeError,isPromise,isWeakMap,isWeakSet,isArrayBufferView,isAnyArrayBuffer,isArgumentsObject,isGeneratorObject,isMapIterator,isSetIterator,isModuleNamespaceObject,isExternal,isEventTarget,isCryptoKey,isKeyObject";
const EX = EX_S.split(",");
const okCh = (c: S) => c > " " && c.charCodeAt(0) !== 127;
const isS = (v: U): v is S => typeof v === "string";
const isObj0 = (v: U): v is object =>
  typeof v === "object" && v !== null && !isProxy(v);
const safe = <X>(f: () => Opt<X>): Opt<X> => {
  try {
    return f();
  } catch {
    return undefined;
  }
};
const isPlainObj = (v: U): v is Obj => {
  const p = isObj0(v) && !Array.isArray(v) ? proto(v) : 0;
  return (p === O.prototype || p === null) && !EX.some((k) => UT[k]?.(v));
};
const ownP = <X>(o: object, k: S, f: (v: U) => Opt<X>): Opt<X> => {
  const d = O.getOwnPropertyDescriptor(o, k);
  return d?.enumerable && has(d, "value") ? f(d.value) : undefined;
};
export const pStr: P<S> = (v) => (isS(v) ? v : undefined);
export const pBI: P<bigint> = (v) => (typeof v === "bigint" ? v : undefined);
export const pBool: P<B> = (v) => (typeof v === "boolean" ? v : undefined);
export const pNz: P<bigint> = (v) => (v === 0n ? undefined : pBI(v));
export const pName: P<S> = (v) =>
  isS(v) && v && !/\s/.test(v) && [...v].every(okCh) ? v : undefined;
const pOp: P<S> = (v) => (isS(v) && BIN_OPS.has(v) ? v : undefined);
const pStep: P<number> = (v) =>
  typeof v === "number" && isInt(v) && v >= 0 && v <= 1e6 ? v || 0 : undefined;
const okFn = (v: Fn) =>
  proto(v) === Function.prototype &&
  !(types.isAsyncFunction(v) || types.isGeneratorFunction(v)) &&
  !BAD_FN.test(FN_S.call(v));
export const pFn: P<Fn> = (v) =>
  safe(() =>
    typeof v === "function" && !isProxy(v) && okFn(v as Fn)
      ? (v as Fn)
      : undefined
  );
const pTup = <X>(v: U, f: (e: U, i: number) => Opt<X>, n?: number) =>
  safe(() => {
    const ok = !isProxy(v) && Array.isArray(v) && proto(v) === Array.prototype;
    const l = ok ? v.length : -1;
    const q = n === undefined ? isInt(l) && l >= 0 : l === n;
    const r: Opt<X[]> = q && keys(v as Obj).length === l + 1 ? [] : undefined;
    for (let i = 0; r && i < l; i += 1) {
      const x = ownP(v as Obj, String(i), (e) => f(e, i));
      if (x === undefined) {
        return undefined;
      }
      r.push(x);
    }
    return r;
  });
export const pArr = <X>(v: U, f: P<X>): Opt<X[]> => pTup(v, f);
export const pPair = <A, C>(v: U, f0: P<A>, f1: P<C>): Opt<readonly [A, C]> =>
  pTup<A | C>(v, (e, i) => (i ? f1(e) : f0(e)), 2) as Opt<readonly [A, C]>;
const col = <Y, R>(v: U, c: new (a: Y[]) => U, f: P<Y>): Opt<R> =>
  safe(() => {
    const s = c === (Set as U);
    const ok = isObj0(v) && proto(v) === c.prototype;
    const good = ok && (s ? types.isSet(v) : types.isMap(v)) && !keys(v).length;
    const ys = good ? pArr([...(s ? SET_V : MAP_E).call(v)], f) : undefined;
    return ys && (new c(ys) as R);
  });
export const pCap = (v: U): Opt<Set<S>> => col(v, Set, pName);
export const pMap = <K, V>(v: U, kf: P<K>, vf: P<V>): Opt<Map<K, V>> =>
  col(v, Map, (e) => pPair(e, kf, vf));
export const pOptRec = <F extends Record<S, P<U>>>(r: U, f: F) =>
  safe(() => {
    const o: Opt<Obj> = r === undefined || isPlainObj(r) ? {} : undefined;
    for (const k of o && r !== undefined ? keys(r as Obj) : []) {
      const v =
        isS(k) && has(f, k) ? ownP(r as Obj, k, f[k] as P<U>) : undefined;
      if (v === undefined) {
        return undefined;
      }
      (o as Obj)[k as S] = v;
    }
    return o as Opt<{ [K in keyof F]?: Exclude<ReturnType<F[K]>, undefined> }>;
  });
export const match = <A extends { readonly tag: S }, R>(
  a: A,
  d: { readonly [K in A["tag"]]: (n: Extract<A, { readonly tag: K }>) => R }
) => (d[a.tag as A["tag"]] as (n: A) => R)(a);
export const must = <X>(x: Opt<X>, msg = "Malformed input"): X => {
  if (x === undefined) {
    throw new RangeError(msg);
  }
  return x;
};
export const ok1 = <A>(a: Opt<A>, f: (x: A) => B) => a !== undefined && f(a);
export const ok2 = <A, C>(a: Opt<A>, b: Opt<C>, f: (x: A, y: C) => B) =>
  a !== undefined && b !== undefined && f(a, b);
export const memo1 = <K, V>(
  m: { get(k: K): Opt<V>; set(k: K, v: V): { get(k: K): Opt<V> } },
  k: K,
  f: () => V
): V => m.get(k) ?? (m.set(k, f()).get(k) as V);
const wm = () => new WeakMap<object, B>();
export const memo = (m: Memo, a: object, b: object, f: () => B) =>
  memo1(memo1(m, a, wm), b, f);
const pRecFs: FFn = (v, s, g) => {
  const fs = pArr(v, (e) => pPair(e, pStr, (t) => g(t, s)));
  return fs && new Set(fs.map(([k]) => k)).size === fs.length ? fs : undefined;
};
const FP: Record<S, FFn> = O.create(null);
O.assign(FP, { b: pBool, c: pCap, f: pFn, i: pBI, n: pName, o: pOp, s: pStr });
O.assign(FP, { "fs*": pRecFs, sa: (v: U) => pArr(v, pStr), t: pStep });
FP.e = (v) => (v === "err" ? v : undefined);
FP["*"] = (v, s, g) => g(v, s);
FP["a*"] = (v, s, g) => pArr(v, (e) => g(e, s));
FP["m*"] = (v, s, g) => pMap(v, pStr, (e) => g(e, s));
const sp = (f?: S) => f?.split(",").map((q) => q.split("=") as [S, S]) ?? [];
const kv = (r: S): [S, [S, S][]] => [r.split(":")[0] as S, sp(r.split(":")[1])];
export const mkP = <X>(spec: S, o: MkPOpts<X> = {}): MkP<X> => {
  const [disc, sub, m] = [o.disc ?? "tag", o.sub, o.map];
  const vars = new Map(spec.split("|").map(kv));
  return (v, v0 = new Set(), dn = new Map(), bad = new Set()) => {
    const fs: Record<S, FFn> = sub ? O.assign(O.create(null), FP) : FP;
    for (const [k, p] of O.entries(sub ?? {})) {
      const [sd, sb]: [Map<object, U>, Vis] = [new Map(), new Set()];
      fs[k] = (val, s) => p(val, s, sd, sb);
    }
    const fail = (z: object) => {
      bad.add(z);
      return undefined;
    };
    const go = (x: U, s: Vis): Opt<X> =>
      safe(() => {
        const xo = isPlainObj(x) && !s.has(x) && !bad.has(x) ? x : undefined;
        const hit = xo && (dn.get(xo) as Opt<X>);
        const t = xo && hit === undefined ? ownP(xo, disc, pStr) : undefined;
        const ps = vars.get(t as S);
        if (!(xo && ps && keys(xo).length === ps.length + 1)) {
          return xo && hit === undefined ? fail(xo) : hit;
        }
        s.add(xo);
        try {
          const u: Obj = { [disc]: t as S };
          for (const [k, y] of ps) {
            const q = ownP(xo, k, (e) => fs[y]?.(e, s, go));
            if (q === undefined) {
              return fail(xo);
            }
            u[k] = q;
          }
          const r = (m && has(m, t as S) ? m[t as S]?.(u) : u) as Opt<X>;
          return r === undefined
            ? fail(xo)
            : (dn.set(xo, O.freeze(r)).get(xo) as X);
        } finally {
          s.delete(xo);
        }
      });
    return go(v, v0);
  };
};
