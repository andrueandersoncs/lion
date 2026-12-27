/**
 * Workstream W7: Live Schema/Rule Evolution & Upgrade Safety (`S-08`).
 * 1:1 strict TypeScript mirror of `.lion/proofs/kernel-v2/SchemaEvolution.lean`.
 */
import {
  canonFields,
  parseRational,
  prollyRoot,
  rat,
  ratDiv,
  ratIsInt,
  ratMul,
  V_FALSE,
  V_NULL,
  V_TRUE,
  type Val,
  valKey,
  vObj,
  vRat,
  vUnknown,
  type ZSet,
  zAdd,
  zFromEntries,
  zSingle,
} from "@lionlang/core";

const frz = Object.freeze;
const fail = (m: string): never => {
  throw new RangeError(m);
};
function check(c: boolean, m: string): asserts c {
  if (!c) {
    fail(m);
  }
}
const runRange = <T>(m: string, fn: () => T): T => {
  try {
    return fn();
  } catch (err) {
    throw new RangeError(m, { cause: err });
  }
};
type ObjRec = Record<PropertyKey, unknown>;
const isStr = (x: unknown): x is string => typeof x === "string";
const isObj = (x: unknown): x is ObjRec => x !== null && typeof x === "object";
const isFn = (x: unknown): x is (...a: never[]) => unknown =>
  typeof x === "function";
const reqObj = (x: unknown, m = "obj"): ObjRec => (isObj(x) ? x : fail(m));
const reqStr = (x: unknown, m = "str"): string => (isStr(x) ? x : fail(m));
const reqBool = (x: unknown, m = "bool"): boolean =>
  typeof x === "boolean" ? x : fail(m);
const reqFns = <T>(x: T, a: string, b: string, m = "lens"): T => {
  const o = reqObj(x, m);
  check(isFn(o[a]) && isFn(o[b]), m);
  return x;
};
const reqIter = <T>(x: unknown): Iterable<T> =>
  isObj(x) && isFn(x[Symbol.iterator])
    ? (x as unknown as Iterable<T>)
    : fail("iterable");

/* ── 1. Canonical Values & Sealed Records (`CanonRec`) ─────────────────── */

declare const CANON_REC_BRAND: unique symbol;
export interface CanonRec extends ReadonlyMap<string, Val> {
  readonly [CANON_REC_BRAND]: true;
}
type R = CanonRec;
type Z = ZSet<string>;
type Entry = readonly [string, Val];
type ValFn = (v: Val) => Val;
interface SealedRec {
  readonly entries: readonly Entry[];
  readonly key: string;
  readonly map: ReadonlyMap<string, Val>;
}

const SEALED = new WeakMap<object, SealedRec>();
const denseArr = (xs: unknown): readonly unknown[] => {
  check(Array.isArray(xs), "array");
  return Array.from({ length: xs.length }, (_, i) =>
    Object.hasOwn(xs, i) ? xs[i] : fail("sparse")
  );
};
const pair2 = (e: unknown, m = "entry"): readonly [unknown, unknown] => {
  const p = denseArr(e);
  check(p.length === 2, m);
  return [p[0], p[1]];
};
const valEntry = (e: unknown, s: Set<object>): Entry => {
  const [k, v] = pair2(e);
  return [reqStr(k), strictCanonVal(v as Val, s)];
};
const cList = (xs: unknown, s: Set<object>): readonly Val[] =>
  frz(denseArr(xs).map((x) => strictCanonVal(x as Val, s)));
const cEntries = (es: readonly unknown[], s: Set<object>): readonly Entry[] =>
  frz(canonFields(es.map((e) => valEntry(e, s))).map((p) => frz(p)));

type ValHandler = (o: ObjRec, v: Val, s: Set<object>) => Val;
const VAL_CANON: Record<Val["tag"], ValHandler> = {
  adt: (o, _, s) =>
    frz({ args: cList(o.args, s), ctor: reqStr(o.ctor), tag: "adt" }),
  arr: (o, _, s) => frz({ items: cList(o.items, s), tag: "arr" }),
  bel: (o) => {
    const b = reqObj(o.value, "bel");
    const value = frz({ hi: reqBool(b.hi), lo: reqBool(b.lo) });
    return frz({ tag: "bel", value });
  },
  bool: (o) => (reqBool(o.value) ? V_TRUE : V_FALSE),
  hole: (o) => frz({ label: reqStr(o.label), tag: "hole" }),
  null: () => V_NULL,
  obj: (o, _, s) =>
    frz({ fields: cEntries(denseArr(o.fields), s), tag: "obj" }),
  rat: (o) => {
    const { num: n, den: d } = reqObj(o.value, "rat");
    check(typeof n === "bigint" && typeof d === "bigint" && d > 0n, "rat");
    return frz({ tag: "rat", value: frz(rat(n, d)) });
  },
  str: (o) => frz({ tag: "str", value: reqStr(o.value) }),
  unknown: (o, v) => {
    const id = o.id;
    check(typeof id === "number" && Number.isSafeInteger(id), "unknown");
    const n = id === 0 ? 0 : id;
    check(runRange("unknown", () => valKey(v)) === `u:${n}`, "unknown");
    return frz(vUnknown(n));
  },
};

const strictCanonVal = (v: Val, seen = new Set<object>()): Val => {
  const o = reqObj(v, "strictCanonVal");
  check(!seen.has(o), "strictCanonVal: cycle");
  const t = o.tag;
  const fn =
    (isStr(t) && Object.hasOwn(VAL_CANON, t)
      ? VAL_CANON[t as Val["tag"]]
      : undefined) ?? fail(`tag ${isStr(t) ? t : typeof t}`);
  seen.add(o);
  try {
    return fn(o, v, seen);
  } finally {
    seen.delete(o);
  }
};
const unwrap = (r: R): SealedRec =>
  (isObj(r) ? SEALED.get(r) : undefined) ??
  fail("CanonRec: unsealed/forged record");
const sealEntries = (es: readonly Entry[]): R => {
  const entries = cEntries(es, new Set<object>());
  const [key, map] = [valKey(vObj(entries)), new Map<string, Val>(entries)];
  const rec: R = frz({
    entries: () => map.entries(),
    forEach: ((cb, thisArg) => {
      for (const [k, v] of entries) {
        cb.call(thisArg, v, k, rec);
      }
    }) as ReadonlyMap<string, Val>["forEach"],
    get: (k: string) => map.get(k),
    has: (k: string) => map.has(k),
    keys: () => map.keys(),
    size: map.size,
    [Symbol.iterator]: () => map.entries(),
    values: () => map.values(),
  }) as unknown as R;
  SEALED.set(rec, frz({ entries, key, map }));
  return rec;
};

export const canonOfEntries = (es: Iterable<Entry>) =>
  sealEntries([...reqIter<Entry>(es)]);
export const canonGet = (r: R, k: string) => unwrap(r).map.get(reqStr(k));
export const canonSet = (r: R, k: string, v: Val) =>
  sealEntries([[k, v], ...unwrap(r).entries]);
export const canonDel = (r: R, k: string): R => {
  const [s, key] = [unwrap(r), reqStr(k)];
  return s.map.has(key)
    ? sealEntries(s.entries.filter(([ek]) => ek !== key))
    : r;
};
export const canonRecEq = (a: R, b: R) => unwrap(a).key === unwrap(b).key;
export const canonRecKey = (r: R) => unwrap(r).key;
export const canonRecProllyHash = (r: R) => prollyRoot(unwrap(r).entries);

const parseValKey = (src: string): Val => {
  let pos = 0;
  const eat = (lit: string): boolean => {
    if (!src.startsWith(lit, pos)) {
      return false;
    }
    pos += lit.length;
    return true;
  };
  const after = <T>(lit: string, fn: () => T): T => {
    check(eat(lit), `Expected ${lit} at ${pos}`);
    return fn();
  };
  const re = (pat: RegExp): string => {
    pat.lastIndex = pos;
    const m = pat.exec(src) ?? fail(`Invalid token at ${pos}`);
    pos = pat.lastIndex;
    return m[0];
  };
  const str = () =>
    runRange("str", () => JSON.parse(re(/"(?:\\.|[^"\\])*"/y)) as string);
  const list = <T>(end: string, fn: () => T): T[] => {
    const out: T[] = [];
    if (!eat(end)) {
      do {
        out.push(fn());
      } while (eat(","));
      check(eat(end), `Expected ${end} at ${pos}`);
    }
    return out;
  };
  const read = (): Val =>
    (readers[src[pos] ?? ""] ?? (() => fail(`Invalid token at ${pos}`)))();
  const readers: Record<string, () => Val> = {
    "[": () => after("[", () => ({ items: list("]", read), tag: "arr" })),
    "{": () =>
      after("{", () => vObj(list("}", (): Entry => [str(), after(":", read)]))),
    a: () => {
      const ctor = after("adt:", str);
      return { args: after("(", () => list(")", read)), ctor, tag: "adt" };
    },
    b: () => {
      const b = after("bel:", () => re(/[01]{2}/y));
      return { tag: "bel", value: { hi: b[1] === "1", lo: b[0] === "1" } };
    },
    f: () => after("false", () => V_FALSE),
    h: () => after("hole:", () => ({ label: str(), tag: "hole" })),
    n: () => after("null", () => V_NULL),
    q: () => after("q:", () => vRat(parseRational(re(/[+-]?\d+(?:\/\d+)?/y)))),
    s: () => after("s:", () => ({ tag: "str", value: str() })),
    t: () => after("true", () => V_TRUE),
    u: () => after("u:", () => vUnknown(Number(re(/-?\d+/y)))),
  };
  const val = read();
  check(pos === src.length, `Trailing key input at ${pos}`);
  return val;
};
export const canonRecFromKey = (key: string): R => {
  const p = parseValKey(reqStr(key));
  check(p.tag === "obj", `Expected obj, got ${p.tag}`);
  const rec = canonOfEntries(p.fields);
  return canonRecKey(rec) === key ? rec : fail(`Non-canonical key: ${key}`);
};

/* ── 2. Cambria Bidirectional Very-Well-Behaved Lenses ─────────────────── */

export interface Lens<S, V> {
  readonly get: (s: S) => V;
  readonly put: (v: V, s: S) => S;
}
export interface BijLens<S, V> {
  readonly bwd: (v: V) => S;
  readonly fwd: (s: S) => V;
}
type RecLens = Lens<R, R>;
type RecBij = BijLens<R, R>;
type OptLens = RecLens & { readonly defaultVal: Val };

export const bijToLens = <S, V>(b: BijLens<S, V>): Lens<S, V> => {
  reqFns(b, "fwd", "bwd");
  return { get: (s) => b.fwd(s), put: (v) => b.bwd(v) };
};
export const idLens = <S>(): Lens<S, S> => ({ get: (s) => s, put: (v) => v });
export const composeLens = <A, B, C>(l1: Lens<A, B>, l2: Lens<B, C>) => ({
  get: (a: A) => l2.get(l1.get(a)),
  put: (c: C, a: A) => l1.put(l2.put(c, l1.get(a)), a),
});
export const composeBijLens = <A, B, C>(
  l1: BijLens<A, B>,
  l2: BijLens<B, C>
) => ({
  bwd: (c: C) => l1.bwd(l2.bwd(c)),
  fwd: (a: A) => l2.fwd(l1.fwd(a)),
});
export const renameFieldBij = (from: string, to: string): RecBij => {
  check(reqStr(from) !== reqStr(to), `renameFieldBij: ${from}`);
  const move = (r: R, src: string, dst: string): R => {
    const s = unwrap(r);
    check(!s.map.has(dst), `collision: ${dst}`);
    const v = s.map.get(src);
    return v === undefined ? r : canonSet(canonDel(r, src), dst, v);
  };
  return { bwd: (v) => move(v, to, from), fwd: (s) => move(s, from, to) };
};
export const swapFieldBij = (a: string, b: string): RecBij => {
  const [ka, kb] = [reqStr(a), reqStr(b)];
  const swap = (r: R): R => {
    const [va, vb] = [unwrap(r).map.get(ka), unwrap(r).map.get(kb)];
    if (ka === kb || (va === undefined && vb === undefined)) {
      return r;
    }
    const r1 = vb === undefined ? canonDel(r, ka) : canonSet(r, ka, vb);
    return va === undefined ? canonDel(r1, kb) : canonSet(r1, kb, va);
  };
  return { bwd: swap, fwd: swap };
};
export const createWithDefault = (v: R, k: string, d: Val): R => {
  const [s, key, cd] = [unwrap(v), reqStr(k), strictCanonVal(d)];
  return s.map.has(key) ? fail(`exists: ${key}`) : canonSet(v, key, cd);
};
export const addOptionalWithDefaultLens = (k: string, d: Val): OptLens => {
  const [key, defaultVal] = [reqStr(k), strictCanonVal(d)];
  return {
    defaultVal,
    get: (s) => canonDel(s, key),
    put: (v, s) => {
      const [sv, ss] = [unwrap(v), unwrap(s)];
      check(!sv.map.has(key), `view has ${key}`);
      const h = ss.map.get(key);
      return h === undefined ? v : canonSet(v, key, h);
    },
  };
};
export const normalizeDefaultField = (r: R, k: string, d: Val): R => {
  const [s, key, dKey] = [unwrap(r), reqStr(k), valKey(strictCanonVal(d))];
  const cur = s.map.get(key);
  return cur !== undefined && valKey(cur) === dKey ? canonDel(r, key) : r;
};
export const defaultMaterializeLens = (k: string, d: Val): RecLens => {
  const [key, dVal] = [reqStr(k), strictCanonVal(d)];
  const dKey = valKey(dVal);
  return {
    get: (s) => {
      const cur = unwrap(s).map.get(key);
      if (cur === undefined) {
        return canonSet(s, key, dVal);
      }
      return valKey(cur) === dKey ? fail(`non-canonical ${key}`) : s;
    },
    put: (v, s) => {
      unwrap(s);
      const cur = unwrap(v).map.get(key) ?? fail(`missing ${key}`);
      return valKey(cur) === dKey ? canonDel(v, key) : v;
    },
  };
};
export const convertFieldValueBij = (k: string, enc: ValFn, dec: ValFn) => {
  const key = reqStr(k);
  check(isFn(enc) && isFn(dec), "fn");
  const map = (r: R, fn: ValFn): R => {
    const cur = unwrap(r).map.get(key);
    return cur === undefined ? r : canonSet(r, key, fn(cur));
  };
  return { bwd: (v: R) => map(v, dec), fwd: (s: R) => map(s, enc) };
};

const HUNDRED = rat(100n, 1n);
const reqRat = (v: Val) => {
  const c = strictCanonVal(v);
  return c.tag === "rat" ? c.value : fail("rat");
};
export const centsToDollarsBij: BijLens<Val, Val> = {
  bwd: (d) => {
    const q = ratMul(reqRat(d), HUNDRED);
    return ratIsInt(q) ? strictCanonVal(vRat(q)) : fail("non-whole-cent");
  },
  fwd: (c) => {
    const q = reqRat(c);
    return ratIsInt(q) ? strictCanonVal(vRat(ratDiv(q, HUNDRED))) : fail("int");
  },
};

/* ── 3. Zero-Loss Signed Z-Set Delta Transport ─────────────────────────── */

export const rowUpdateDelta = (a: R, b: R): Z =>
  zAdd(zSingle(unwrap(b).key, 1n), zSingle(unwrap(a).key, -1n));
export const editLensBwdDelta = (l: RecLens, s: R, v: R): Z => {
  reqFns(l, "get", "put");
  unwrap(s);
  unwrap(v);
  return rowUpdateDelta(s, l.put(v, s));
};
export const liftBijLensZSet = (l: RecBij, z: Z): Z => {
  const [bij, seen] = [reqFns(l, "fwd", "bwd"), new Set<string>()];
  const out: [string, bigint][] = [];
  for (const entry of reqIter<unknown>(z)) {
    const [rawK, w] = pair2(entry, "zset entry");
    check(typeof w === "bigint", "zset weight");
    const rec = canonRecFromKey(rawK as string);
    const key = rawK as string;
    if (w === 0n) {
      continue;
    }
    const [outRec, outKey] = runRange(`fwd ${key}`, () => {
      const r = bij.fwd(rec);
      return [r, unwrap(r).key] as const;
    });
    check(!seen.has(outKey), `collision ${outKey}`);
    seen.add(outKey);
    const [bk, fk, bk2] = runRange(`bwd ${key}`, () => {
      const br = bij.bwd(outRec);
      const fr = bij.fwd(br);
      return [unwrap(br).key, unwrap(fr).key, unwrap(bij.bwd(fr)).key] as const;
    });
    check(bk === key && fk === outKey && bk2 === key, `non-bijective ${key}`);
    out.push([outKey, w]);
  }
  return zFromEntries(out);
};
export const unliftBijLensZSet = (l: RecBij, z: Z): Z => {
  const b = reqFns(l, "fwd", "bwd");
  return liftBijLensZSet({ bwd: (s) => b.fwd(s), fwd: (v) => b.bwd(v) }, z);
};

/* ── 4. F1 / DDaM Multi-Stage Online Schema Change State Machine ───────── */

const STAGES = ["absent", "deleteOnly", "writeOnly", "public"] as const;
export type F1Stage = (typeof STAGES)[number];
const isStage = (s: unknown): s is F1Stage =>
  isStr(s) && (STAGES as readonly string[]).includes(s);
export const stageRank = (s: F1Stage): 0 | 1 | 2 | 3 => {
  const r = STAGES.indexOf(s);
  return r >= 0 ? (r as 0 | 1 | 2 | 3) : fail("stageRank: invalid stage");
};
export const stageDist = (a: F1Stage, b: F1Stage): number =>
  Math.abs(stageRank(a) - stageRank(b));

type IdxMap = Map<string, Set<string>>;
export interface F1Cluster {
  readonly backfilled: boolean;
  readonly idx: ReadonlyMap<string, ReadonlySet<string>>;
  readonly nodeStages: ReadonlyMap<string, F1Stage>;
  readonly tbl: ReadonlyMap<string, string>;
}
type F1 = F1Cluster;
export interface F1InvariantReport {
  readonly emptyWhenAbsent: boolean;
  readonly indexConsistent: boolean;
  readonly noDanglingRead: boolean;
  readonly noOrphanWrite: boolean;
  readonly ok: boolean;
  readonly twoVersionLease: boolean;
  readonly violations: readonly string[];
}

const hasRow = (c: F1, pk: unknown, k: unknown): boolean =>
  isStr(pk) && isStr(k) && c.tbl.has(pk) && c.tbl.get(pk) === k;
const cloneF1 = (c: F1) => {
  reqBool(c.backfilled, "backfilled");
  check([...c.nodeStages.values()].every(isStage), "invalid stage");
  const es = [...c.idx].filter(([, s]) => s.size > 0);
  return {
    backfilled: c.backfilled,
    idx: new Map(es.map(([k, s]) => [k, new Set(s)])),
    nodeStages: new Map(c.nodeStages),
    tbl: new Map(c.tbl),
  };
};
const reqStage = (c: F1, id: string): F1Stage => {
  const s = c.nodeStages.get(reqStr(id, "nodeId"));
  return isStage(s) ? s : fail(`Unknown/bad node: ${id}`);
};
const addIdx = (idx: IdxMap, k: string, pk: string) =>
  idx.set(k, (idx.get(k) ?? new Set<string>()).add(pk));
const leaseHolds = (ns: ReadonlyMap<string, F1Stage>) => {
  const vs = [...ns.values()];
  return (
    vs.length > 0 &&
    vs.every(isStage) &&
    vs.every((a) => vs.every((b) => stageDist(a, b) <= 1))
  );
};
const reqF1Ok = (c: F1) =>
  check(checkF1Invariants(c).ok, "f1: invariant violated");

export const createF1Cluster = (
  nodeIds: readonly string[],
  initialTbl?: ReadonlyMap<string, string>
): F1 => {
  const ids = denseArr(nodeIds).map((id) => reqStr(id, "nodeId"));
  check(ids.length > 0 && new Set(ids).size === ids.length, "unique nodeIds");
  const toRow = (e: unknown): [string, string] =>
    pair2(e, "tbl entry").map((x) => reqStr(x, "tbl")) as [string, string];
  const tbl = new Map(
    initialTbl === undefined ? [] : [...reqIter<unknown>(initialTbl)].map(toRow)
  );
  return {
    backfilled: false,
    idx: new Map(),
    nodeStages: new Map(ids.map((id) => [id, "absent" as const])),
    tbl,
  };
};
export const f1Read = (c: F1, id: string, k: string, pk: string) => {
  const [st, key, row] = [reqStage(c, id), reqStr(k, "k"), reqStr(pk, "pk")];
  return st === "public"
    ? (c.idx.get(key)?.has(row) ?? false)
    : hasRow(c, row, key);
};
const mutateF1 = (c: F1, id: string, pk: string, k?: string): F1 => {
  const [st, row, next] = [reqStage(c, id), reqStr(pk, "pk"), cloneF1(c)];
  if (k === undefined) {
    next.tbl.delete(row);
  } else {
    next.tbl.set(row, k);
  }
  if (st !== "absent") {
    for (const [ik, pks] of next.idx) {
      if (pks.delete(row) && pks.size === 0) {
        next.idx.delete(ik);
      }
    }
  }
  if (k !== undefined && stageRank(st) >= 2) {
    addIdx(next.idx, k, row);
  }
  return next;
};
export const f1Upsert = (c: F1, id: string, pk: string, k: string) =>
  mutateF1(c, id, pk, reqStr(k, "k"));
export const f1Delete = (c: F1, id: string, pk: string) => mutateF1(c, id, pk);
export const f1Backfill = (c: F1): F1 => {
  reqF1Ok(c);
  const ready = [...c.nodeStages.values()].every((s) => stageRank(s) >= 2);
  check(c.nodeStages.size > 0 && ready, "nodes >= writeOnly");
  const next = cloneF1(c);
  next.idx.clear();
  for (const [pk, k] of next.tbl) {
    addIdx(next.idx, k, pk);
  }
  return { ...next, backfilled: true };
};
const setStage = (c: F1, id: string, st: F1Stage) => {
  const next = cloneF1(c);
  next.nodeStages.set(id, st);
  check(leaseHolds(next.nodeStages), "2-version lease");
  return next;
};
export const f1AdvanceNode = (c: F1, id: string, target: F1Stage): F1 => {
  const [cur, tRank] = [reqStage(c, id), stageRank(target)];
  reqF1Ok(c);
  check(tRank - stageRank(cur) === 1, `jump ${cur}->${target}`);
  check(target === "public" ? c.backfilled : !c.backfilled, "backfill guard");
  return setStage(c, id, target);
};
export const f1RollbackStage = (c: F1, id: string): F1 => {
  const ord = stageRank(reqStage(c, id));
  reqF1Ok(c);
  check(ord > 0, `${id} already absent`);
  const prev = STAGES[ord - 1] as F1Stage;
  const next = setStage(c, id, prev);
  if (prev === "absent") {
    next.idx.clear();
  }
  return prev === "writeOnly" ? next : { ...next, backfilled: false };
};
export const checkF1Invariants = (c: F1): F1InvariantReport => {
  const vs = [...c.nodeStages.values()];
  const [vSt, vBf] = [vs.every(isStage), typeof c.backfilled === "boolean"];
  const twoVersionLease = vSt && leaseHolds(c.nodeStages);
  const tbl = [...c.tbl];
  const idx = [...c.idx].flatMap(([k, s]) =>
    [...s].map((p) => [k, p] as const)
  );
  const noOrphanWrite = idx.every(([k, pk]) => hasRow(c, pk, k));
  const emptyWhenAbsent = !(vs.includes("absent") && idx.length > 0);
  const indexConsistent =
    vSt &&
    vBf &&
    (!(c.backfilled || vs.includes("public")) ||
      (noOrphanWrite &&
        tbl.every(([pk, k]) => c.idx.get(k)?.has(pk) ?? false) &&
        vs.every((s) => stageRank(s) >= 2)));
  const noDanglingRead =
    vSt &&
    [...c.nodeStages.keys()].every(
      (id) =>
        isStr(id) &&
        tbl.every(([p, k]) => isStr(p) && isStr(k) && f1Read(c, id, k, p)) &&
        idx.every(
          ([k, p]) =>
            isStr(k) && isStr(p) && f1Read(c, id, k, p) === hasRow(c, p, k)
        )
    );
  const violations = [
    !vSt && "invalidStage",
    !vBf && "invalidBackfilled",
    !twoVersionLease && "2-version lease violated",
    !noOrphanWrite && "orphan index entry",
    !emptyWhenAbsent && "non-empty index with absent node",
    !indexConsistent && "index inconsistent while backfilled/public",
    !noDanglingRead && "dangling read detected",
  ].filter(isStr);
  return {
    emptyWhenAbsent,
    indexConsistent,
    noDanglingRead,
    noOrphanWrite,
    ok: violations.length === 0,
    twoVersionLease,
    violations,
  };
};
