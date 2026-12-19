/**
 * Congruence-aware Datalog relation schema checking (`checkRowFitsCong`,
 * `findPeerSchemaViolation`) backed by single-environment Robinson unification
 * over branded DB Skolems and memoized De Morgan schema factorization.
 */
import {
  type CongruenceEngine,
  createEgdClassIndex,
  createValUnifier,
  type EgdClassIndex,
  type FTerm,
  isSkolemVal,
  valChildren,
} from "./euf-chase.ts";
import { ratToString } from "./rational.ts";
import { containsHole, fits, type Schema, type Val, valKey } from "./value.ts";

const isCompound = (v: Val): boolean =>
  v.tag === "arr" || v.tag === "obj" || v.tag === "adt";

const hasSubVal = (v: Val, pred: (x: Val) => boolean): boolean =>
  pred(v) || valChildren(v).some((c) => hasSubVal(c, pred));

const visitSubVals = (v: Val, fn: (sub: Val) => void): void => {
  fn(v);
  for (const c of valChildren(v)) {
    visitSubVals(c, fn);
  }
};

const hasSkolemVal = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  hasSubVal(v, (x) => isSkolemVal(x, valToTerm));

const hasForeignUnknown = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  hasSubVal(v, (x) => x.tag === "unknown" && !isSkolemVal(x, valToTerm));

const objField = (
  v: Extract<Val, { tag: "obj" }>,
  k: string
): Val | undefined => v.fields.find(([fk]) => fk === k)?.[1];

const unifyPair = (
  a: Val,
  b: Val,
  valToTerm: (x: Val) => FTerm
): Val | undefined => {
  const u = createValUnifier(valToTerm);
  return u.unify(a, b) ? u.apply(a) : undefined;
};

const schemaKey = (s: Schema): string => {
  switch (s.tag) {
    case "any":
    case "null":
    case "bool":
    case "int":
    case "rat":
    case "str":
      return s.tag;
    case "range":
      return JSON.stringify(["range", ratToString(s.lo), ratToString(s.hi)]);
    case "lit":
      return JSON.stringify(["lit", valKey(s.value)]);
    case "arr":
      return JSON.stringify(["arr", schemaKey(s.elem)]);
    case "obj":
      return JSON.stringify([
        "obj",
        s.fields.map(([k, fs]) => [k, schemaKey(fs)]),
        (s.optionalFields ?? []).map(([k, fs]) => [k, schemaKey(fs)]),
      ]);
    case "adt":
      return JSON.stringify(["adt", s.ctor, s.args.map(schemaKey)]);
    case "and":
    case "or":
      return JSON.stringify([s.tag, schemaKey(s.left), schemaKey(s.right)]);
    case "not":
      return JSON.stringify(["not", schemaKey(s.inner)]);
    case "enum":
      return JSON.stringify(["enum", s.values.map(valKey)]);
    default: {
      const _exhaustive: never = s;
      return _exhaustive;
    }
  }
};

const zipCompoundLit = (
  v: Val,
  lv: Val,
  pred: (a: Val, b: Val) => boolean,
  quant: "every" | "some"
): boolean => {
  const run = (pairs: readonly (readonly [Val, Val])[]): boolean =>
    quant === "every"
      ? pairs.every(([a, b]) => pred(a, b))
      : pairs.some(([a, b]) => pred(a, b));
  if (
    v.tag === "arr" &&
    lv.tag === "arr" &&
    v.items.length === lv.items.length
  ) {
    return run(v.items.map((it, i) => [it, lv.items[i] as Val] as const));
  }
  if (
    v.tag === "adt" &&
    lv.tag === "adt" &&
    v.ctor === lv.ctor &&
    v.args.length === lv.args.length
  ) {
    return run(v.args.map((a, i) => [a, lv.args[i] as Val] as const));
  }
  if (
    v.tag === "obj" &&
    lv.tag === "obj" &&
    v.fields.length === lv.fields.length
  ) {
    const pairs: (readonly [Val, Val])[] = [];
    for (const [k, fv] of v.fields) {
      const lfv = objField(lv, k);
      if (lfv === undefined) {
        return false;
      }
      pairs.push([fv, lfv]);
    }
    return run(pairs);
  }
  return false;
};

/**
 * Monotone `T_P` admissibility (`strictPeers = false`): checks whether `v` can fit `s`
 * via branded Skolems and congruence peers using well-founded `(schemaSize(s), canHop)`
 * recursion with exact memoization (zero cartesian product, zero cap, strictly monotone in `cong`).
 */
const admissibleLoose = (
  root: Val,
  rootSchema: Schema,
  egdIndex: EgdClassIndex,
  valToTerm: (x: Val) => FTerm
): boolean => {
  const memo = new Map<string, boolean>();
  const go = (v: Val, s: Schema, canHop: boolean): boolean => {
    if (containsHole(v)) {
      return false;
    }
    if (fits(v, s)) {
      return true;
    }
    if (!hasSkolemVal(v, valToTerm)) {
      return false;
    }
    const mk = `${valKey(v)}\0${canHop ? 1 : 0}\0${schemaKey(s)}`;
    const cached = memo.get(mk);
    if (cached !== undefined) {
      return cached;
    }
    const res = evalGo(v, s, canHop);
    memo.set(mk, res);
    return res;
  };

  const checkNeg = (v: Val, inner: Schema, canHop: boolean): boolean => {
    if (inner.tag === "not") {
      return go(v, inner.inner, canHop);
    }
    if (inner.tag === "and") {
      return (
        go(v, { tag: "not", inner: inner.left }, canHop) ||
        go(v, { tag: "not", inner: inner.right }, canHop)
      );
    }
    if (inner.tag === "or") {
      return (
        go(v, { tag: "not", inner: inner.left }, canHop) &&
        go(v, { tag: "not", inner: inner.right }, canHop)
      );
    }
    if (inner.tag === "enum") {
      return inner.values.every((ev) =>
        go(v, { tag: "not", inner: { tag: "lit", value: ev } }, canHop)
      );
    }
    if (inner.tag === "arr" && v.tag === "arr") {
      return v.items.some((it) =>
        go(it, { tag: "not", inner: inner.elem }, true)
      );
    }
    if (
      inner.tag === "adt" &&
      v.tag === "adt" &&
      v.ctor === inner.ctor &&
      v.args.length === inner.args.length
    ) {
      return v.args.some((a, i) =>
        go(a, { tag: "not", inner: inner.args[i] as Schema }, true)
      );
    }
    if (inner.tag === "obj" && v.tag === "obj") {
      return [...inner.fields, ...(inner.optionalFields ?? [])].some(
        ([k, fs]) => {
          const fv = objField(v, k);
          return fv !== undefined && go(fv, { tag: "not", inner: fs }, true);
        }
      );
    }
    return (
      inner.tag === "lit" &&
      zipCompoundLit(
        v,
        inner.value,
        (a, b) => go(a, { tag: "not", inner: { tag: "lit", value: b } }, true),
        "some"
      )
    );
  };

  const checkStruct = (v: Val, s: Schema): boolean => {
    if (s.tag === "arr" && v.tag === "arr") {
      return v.items.every((it) => go(it, s.elem, true));
    }
    if (
      s.tag === "adt" &&
      v.tag === "adt" &&
      v.ctor === s.ctor &&
      v.args.length === s.args.length
    ) {
      return v.args.every((a, i) => go(a, s.args[i] as Schema, true));
    }
    if (s.tag === "obj" && v.tag === "obj") {
      return (
        s.fields.every(([k, fs]) => {
          const fv = objField(v, k);
          return fv !== undefined && go(fv, fs, true);
        }) &&
        (s.optionalFields ?? []).every(([k, fs]) => {
          const fv = objField(v, k);
          return fv === undefined || go(fv, fs, true);
        })
      );
    }
    return (
      s.tag === "lit" &&
      zipCompoundLit(
        v,
        s.value,
        (a, b) => go(a, { tag: "lit", value: b }, true),
        "every"
      )
    );
  };

  const checkGroupJoin = (cands: readonly Val[], s: Schema): boolean => {
    if (s.tag === "arr") {
      const byLen = new Map<number, Extract<Val, { tag: "arr" }>[]>();
      for (const c of cands) {
        if (c.tag === "arr") {
          const g = byLen.get(c.items.length) ?? [];
          g.push(c);
          byLen.set(c.items.length, g);
        }
      }
      return [...byLen.entries()].some(
        ([len, g]) =>
          g.length >= 2 &&
          Array.from({ length: len }, (_, i) => i).every((i) =>
            g.some((p) => go(p.items[i] as Val, s.elem, true))
          )
      );
    }
    if (s.tag === "adt") {
      const g = cands.filter(
        (c): c is Extract<Val, { tag: "adt" }> =>
          c.tag === "adt" &&
          c.ctor === s.ctor &&
          c.args.length === s.args.length
      );
      return (
        g.length >= 2 &&
        s.args.every((as, i) => g.some((p) => go(p.args[i] as Val, as, true)))
      );
    }
    if (s.tag === "obj") {
      const byKeys = new Map<string, Extract<Val, { tag: "obj" }>[]>();
      for (const c of cands) {
        if (c.tag === "obj") {
          const sig = JSON.stringify(c.fields.map(([k]) => k).sort());
          const g = byKeys.get(sig) ?? [];
          g.push(c);
          byKeys.set(sig, g);
        }
      }
      return [...byKeys.values()].some((g) => {
        if (g.length < 2) {
          return false;
        }
        const keys = new Set(
          (g[0] as Extract<Val, { tag: "obj" }>).fields.map(([k]) => k)
        );
        return (
          s.fields.every(
            ([k, fs]) =>
              keys.has(k) && g.some((p) => go(objField(p, k) as Val, fs, true))
          ) &&
          (s.optionalFields ?? []).every(
            ([k, fs]) =>
              !keys.has(k) || g.some((p) => go(objField(p, k) as Val, fs, true))
          )
        );
      });
    }
    return false;
  };

  const evalGo = (v: Val, s: Schema, canHop: boolean): boolean => {
    if (s.tag === "or") {
      return go(v, s.left, canHop) || go(v, s.right, canHop);
    }
    if (s.tag === "and") {
      return go(v, s.left, canHop) && go(v, s.right, canHop);
    }
    if (s.tag === "enum") {
      return s.values.some((ev) => go(v, { tag: "lit", value: ev }, canHop));
    }
    if (
      (s.tag === "not" && checkNeg(v, s.inner, canHop)) ||
      checkStruct(v, s)
    ) {
      return true;
    }
    if (!canHop || (isCompound(v) && hasForeignUnknown(v, valToTerm))) {
      return false;
    }
    const { bucket } = egdIndex.get(v);
    if (bucket === undefined) {
      return false;
    }
    const vk = valKey(v);
    const compound = isCompound(v);
    const validPeers: Val[] = [v];
    for (const [pk, peer] of bucket) {
      if (
        pk === vk ||
        containsHole(peer) ||
        (peer.tag === "unknown" && !isSkolemVal(peer, valToTerm))
      ) {
        continue;
      }
      validPeers.push(peer);
      if (go(peer, s, false)) {
        return true;
      }
      if (compound && isCompound(peer)) {
        const merged = unifyPair(v, peer, valToTerm);
        if (merged !== undefined && go(merged, s, false)) {
          return true;
        }
      }
    }
    return checkGroupJoin(validPeers, s);
  };

  return go(root, rootSchema, true);
};

/**
 * Post-fixpoint strict peer verification (`strictPeers = true`):
 * Computes the transitive closure of congruence classes reachable from ANY sub-value
 * of `arg` (including rigid sub-elements and structural-congruence-matched EGD compounds),
 * unifies them in one Robinson unifier with strict occurs check, and verifies `fits(apply(arg), col)`.
 */
const verifyStrictArg = (
  arg: Val,
  col: Schema,
  egdIndex: EgdClassIndex,
  valToTerm: (x: Val) => FTerm
): boolean => {
  if (containsHole(arg)) {
    return false;
  }
  const visitedReps = new Set<string>();
  const queuedKeys = new Set<string>();
  const queue: Val[] = [];
  const enqueueSubVals = (v: Val): void => {
    visitSubVals(v, (sub) => {
      const k = valKey(sub);
      if (!queuedKeys.has(k)) {
        queuedKeys.add(k);
        queue.push(sub);
      }
    });
  };
  enqueueSubVals(arg);
  const u = createValUnifier(valToTerm);
  let steps = 0;
  let resolved: Val | undefined;
  for (;;) {
    while (queue.length > 0) {
      if (++steps > 2048) {
        return false;
      }
      const cur = queue.shift() as Val;
      if (containsHole(cur)) {
        return false;
      }
      const { rep, bucket } = egdIndex.get(cur);
      const curKey = valKey(cur);
      if (bucket === undefined || (bucket.size === 1 && bucket.has(curKey))) {
        continue;
      }
      for (const [mk, member] of bucket) {
        if (containsHole(member) || (mk !== curKey && !u.unify(cur, member))) {
          return false;
        }
      }
      if (!visitedReps.has(rep)) {
        visitedReps.add(rep);
        for (const member of bucket.values()) {
          enqueueSubVals(member);
        }
      }
    }
    if (++steps > 2048) {
      return false;
    }
    resolved = u.apply(arg);
    if (resolved === undefined || containsHole(resolved)) {
      return false;
    }
    const subMap = new Map<string, Val>();
    visitSubVals(resolved, (sv) => {
      const sk = valKey(sv);
      if (!subMap.has(sk)) {
        subMap.set(sk, sv);
      }
    });
    for (const sv of subMap.values()) {
      enqueueSubVals(sv);
    }
    for (const ev of egdIndex.nonTrivialVals()) {
      if (
        queuedKeys.has(valKey(ev)) ||
        !isCompound(ev) ||
        !hasSkolemVal(ev, valToTerm) ||
        containsHole(ev)
      ) {
        continue;
      }
      const evNorm = u.apply(ev);
      const matchSub =
        evNorm === undefined ? undefined : subMap.get(valKey(evNorm));
      if (matchSub !== undefined) {
        if (!u.unify(ev, matchSub)) {
          return false;
        }
        enqueueSubVals(ev);
      }
    }
    if (queue.length === 0) {
      break;
    }
  }
  return fits(resolved, col);
};

/** Congruence-aware schema check over DB Skolems, compounds, and EGD congruence classes. */
export const checkRowFitsCong = (
  args: readonly Val[],
  cols: readonly Schema[],
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (v: Val) => FTerm,
  strictPeers = false,
  precomputedIndex?: EgdClassIndex
): "ok" | "cong" | "defer" | "fail" => {
  if (args.length !== cols.length) {
    return "fail";
  }
  let egdIndex = precomputedIndex;
  const getIndex = (): EgdClassIndex | undefined => {
    if (cong.eqs.length === 0) {
      return undefined;
    }
    egdIndex ??= createEgdClassIndex(cong, egdVals, valToTerm);
    return egdIndex;
  };
  let usedCong = false;
  let needsDefer = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] as Val;
    const col = cols[i] as Schema;
    if (containsHole(arg)) {
      return "fail";
    }
    const baseFits = fits(arg, col);
    if (strictPeers) {
      const idx = getIndex();
      if (idx === undefined) {
        if (!baseFits) {
          return "fail";
        }
        continue;
      }
      if (!verifyStrictArg(arg, col, idx, valToTerm)) {
        return "fail";
      }
      usedCong ||= !baseFits;
      continue;
    }
    if (baseFits) {
      continue;
    }
    if (!hasSkolemVal(arg, valToTerm)) {
      return "fail";
    }
    const idx = getIndex();
    if (idx === undefined) {
      needsDefer = true;
      continue;
    }
    if (admissibleLoose(arg, col, idx, valToTerm)) {
      usedCong = true;
    } else {
      needsDefer = true;
    }
  }
  return needsDefer ? "defer" : usedCong ? "cong" : "ok";
};

/** Post-fixpoint check for EGD peer schema violations (including under undecided hiStep conflicts). */
export const findPeerSchemaViolation = (
  derived: ReadonlySet<string>,
  atomsByKey: ReadonlyMap<
    string,
    { readonly rel: string; readonly args: readonly Val[] }
  >,
  schemas: ReadonlyMap<string, readonly Schema[]>,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (v: Val) => FTerm
): string | undefined => {
  if (cong.eqs.length === 0 || schemas.size === 0) {
    return undefined;
  }
  const egdIndex = createEgdClassIndex(cong, egdVals, valToTerm);
  for (const ak of derived) {
    const a = atomsByKey.get(ak);
    const cols = a ? schemas.get(a.rel) : undefined;
    if (
      a !== undefined &&
      cols !== undefined &&
      checkRowFitsCong(
        a.args,
        cols,
        cong,
        egdVals,
        valToTerm,
        true,
        egdIndex
      ) === "fail"
    ) {
      return `Derived row does not fit schema for relation "${a.rel}" under EGD equivalence`;
    }
  }
  return undefined;
};
