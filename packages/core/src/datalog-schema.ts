/**
 * Congruence-aware Datalog relation schema checking (`checkRowFitsCong`,
 * `findPeerSchemaViolation`), bidirectional structural EGD closure
 * (`assertEgdValEq`), and global structural EGD conflict detection
 * (`checkEgdStructuralConflict`) backed by path-compressed Robinson unification.
 */
import {
  type CongruenceEngine,
  canonObjMap,
  createValUnifier,
  type FTerm,
  isSkolemVal,
  type UnifyResult,
  valChildren,
} from "./euf-chase.ts";
import { ratToString } from "./rational.ts";
import { containsHole, fits, type Schema, type Val, valKey } from "./value.ts";

const isOpaqueLeaf = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  v.tag === "hole" || (v.tag === "unknown" && !isSkolemVal(v, valToTerm));

const hasSkolemVal = (v: Val, valToTerm: (x: Val) => FTerm): boolean =>
  isSkolemVal(v, valToTerm) ||
  valChildren(v).some((c) => hasSkolemVal(c, valToTerm));

const visitSubVals = (v: Val, fn: (sub: Val) => void): void => {
  fn(v);
  for (const c of valChildren(v)) {
    visitSubVals(c, fn);
  }
};

const objField = (
  v: Extract<Val, { tag: "obj" }>,
  k: string
): Val | undefined => v.fields.find(([fk]) => fk === k)?.[1];

interface EgdClassIndex {
  buckets(): Iterable<ReadonlyMap<string, Val>>;
  get(v: Val): {
    readonly bucket: ReadonlyMap<string, Val> | undefined;
    readonly rep: string;
  };
  nonTrivialVals(): readonly Val[];
}

/** Merge-version-tracked equivalence-class index that auto-reconciles on `cong.register` merges. */
const createEgdClassIndex = (
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm
): EgdClassIndex => {
  let regKeys: (readonly [string, Val])[] | undefined;
  let classes: Map<string, Map<string, Val>> | undefined;
  let cachedVersion = -1;

  const ensure = (): Map<string, Map<string, Val>> => {
    regKeys ??= egdVals.map((v) => [cong.register(valToTerm(v)), v] as const);
    if (classes === undefined || cachedVersion !== cong.mergeVersion) {
      classes = new Map();
      for (const [rk, v] of regKeys) {
        const rep = cong.find(rk);
        const b = classes.get(rep) ?? new Map<string, Val>();
        classes.set(rep, b);
        b.set(valKey(v), v);
      }
      cachedVersion = cong.mergeVersion;
    }
    return classes;
  };

  return {
    buckets: () => ensure().values(),
    get(v) {
      const k = cong.register(valToTerm(v));
      const map = ensure();
      const rep = cong.find(k);
      return { bucket: map.get(rep), rep };
    },
    nonTrivialVals: () =>
      [...ensure().values()].flatMap((b) =>
        b.size > 1 ? [...b.values()] : []
      ),
  };
};

const compoundHeadArgs = (
  v: Val
): readonly [string, readonly Val[]] | undefined => {
  if (v.tag === "arr") {
    return [`arr:${v.items.length}`, v.items];
  }
  if (v.tag === "adt") {
    return [JSON.stringify(["adt", v.ctor, v.args.length]), v.args];
  }
  if (v.tag === "obj") {
    const m = canonObjMap(v.fields);
    const ks = [...m.keys()].sort();
    return [JSON.stringify(["obj", ks]), ks.map((k) => m.get(k) as Val)];
  }
  return undefined;
};

/**
 * Asserts `lv = rv` in `cong` and closes `cong` bidirectionally under free-constructor
 * injectivity (downward) and structural congruence (upward) for `arr`, `adt`, and `obj`.
 */
export const assertEgdValEq = (
  cong: CongruenceEngine,
  egdVals: Val[],
  lv: Val,
  rv: Val,
  valToTerm: (x: Val) => FTerm
): "changed" | "unchanged" | "overflow" => {
  const linkPair = (a: Val, b: Val): boolean => {
    const at = valToTerm(a);
    const bt = valToTerm(b);
    if (cong.areEqual(at, bt)) {
      return false;
    }
    cong.assertEq(at, bt);
    egdVals.push(a, b);
    return true;
  };
  if (!linkPair(lv, rv)) {
    return "unchanged";
  }

  for (let round = 0; round < 512; round++) {
    let changed = false;
    for (const bucket of createEgdClassIndex(
      cong,
      egdVals,
      valToTerm
    ).buckets()) {
      if (bucket.size <= 1) {
        continue;
      }
      const repByHead = new Map<string, readonly Val[]>();
      for (const v of bucket.values()) {
        const ha = compoundHeadArgs(v);
        if (ha === undefined) {
          continue;
        }
        const first = repByHead.get(ha[0]);
        if (first === undefined) {
          repByHead.set(ha[0], ha[1]);
        } else {
          for (let i = 0; i < ha[1].length; i++) {
            if (linkPair(first[i] as Val, ha[1][i] as Val)) {
              changed = true;
            }
          }
        }
      }
    }
    const seenSub = new Set<string>();
    const byCongSig = new Map<string, Val>();
    for (const root of [...egdVals]) {
      visitSubVals(root, (sub) => {
        const ha = compoundHeadArgs(sub);
        const sk = ha === undefined ? "" : valKey(sub);
        if (ha === undefined || seenSub.has(sk)) {
          return;
        }
        seenSub.add(sk);
        const sig = JSON.stringify([
          ha[0],
          ...ha[1].map((c) => cong.find(cong.register(valToTerm(c)))),
        ]);
        const prev = byCongSig.get(sig);
        if (prev === undefined) {
          byCongSig.set(sig, sub);
        } else if (linkPair(prev, sub)) {
          changed = true;
        }
      });
    }
    if (!changed) {
      return "changed";
    }
  }
  return "overflow";
};

/**
 * Global first-order EGD consistency check across all congruence classes: detects rigid
 * conflicts, constructor tag/arity/key mismatches, and occurs-check cycles even without schemas.
 */
export const checkEgdStructuralConflict = (
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (x: Val) => FTerm
): UnifyResult => {
  if (cong.findRigidConflict() !== undefined) {
    return "conflict";
  }
  if (cong.eqs.length === 0) {
    return "ok";
  }
  const u = createValUnifier(valToTerm, 4096, true);
  for (const bucket of createEgdClassIndex(
    cong,
    egdVals,
    valToTerm
  ).buckets()) {
    const members = [...bucket.values()].filter(
      (m) => !isOpaqueLeaf(m, valToTerm)
    );
    const first = members[0];
    if (first === undefined) {
      continue;
    }
    for (let i = 1; i < members.length; i++) {
      const r = u.unify(first, members[i] as Val);
      if (r !== "ok") {
        return r;
      }
    }
  }
  return "ok";
};

const schemaKey = (s: Schema): string =>
  s.tag === "range"
    ? `R:${ratToString(s.lo)}:${ratToString(s.hi)}`
    : s.tag === "lit"
      ? `L:${valKey(s.value)}`
      : s.tag === "arr"
        ? `A:${schemaKey(s.elem)}`
        : s.tag === "adt"
          ? JSON.stringify(["D", s.ctor, s.args.map(schemaKey)])
          : s.tag === "obj"
            ? JSON.stringify([
                "O",
                s.fields.map(([k, f]) => [k, schemaKey(f)]),
                (s.optionalFields ?? []).map(([k, f]) => [k, schemaKey(f)]),
              ])
            : s.tag === "and" || s.tag === "or"
              ? JSON.stringify([s.tag, schemaKey(s.left), schemaKey(s.right)])
              : s.tag === "not"
                ? `N:${schemaKey(s.inner)}`
                : s.tag === "enum"
                  ? JSON.stringify(["E", s.values.map(valKey)])
                  : s.tag;

const zipCompoundLit = (
  v: Val,
  lv: Val,
  pred: (a: Val, b: Val) => boolean,
  quant: "every" | "some"
): boolean => {
  const ha = compoundHeadArgs(v);
  const hb = compoundHeadArgs(lv);
  if (ha === undefined || hb === undefined || ha[0] !== hb[0]) {
    return false;
  }
  return quant === "every"
    ? ha[1].every((a, i) => pred(a, hb[1][i] as Val))
    : ha[1].some((a, i) => pred(a, hb[1][i] as Val));
};

/**
 * Monotone, Leibniz-invariant `T_P` admissibility (`strictPeers = false`): checks whether
 * `v`'s congruence class can fit `s` using well-founded `(schemaSize(s), canHop)` recursion
 * with exact memoization (zero caps, strictly monotone in `cong`).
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
    if (inner.tag === "and" || inner.tag === "or") {
      const l = go(v, { tag: "not", inner: inner.left }, canHop);
      const r = () => go(v, { tag: "not", inner: inner.right }, canHop);
      return inner.tag === "and" ? l || r() : l && r();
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
    const bucket = canHop ? egdIndex.get(v).bucket : undefined;
    if (bucket === undefined) {
      return false;
    }
    const vk = valKey(v);
    for (const [pk, peer] of bucket) {
      if (pk !== vk && !isOpaqueLeaf(peer, valToTerm) && go(peer, s, false)) {
        return true;
      }
    }
    return false;
  };

  return go(root, rootSchema, true);
};

/**
 * Post-fixpoint strict peer verification (`strictPeers = true`):
 * Computes the transitive closure of congruence classes reachable from ANY sub-value
 * of `arg`, unifies them in one path-compressed Robinson unifier with fail-closed budget,
 * and verifies `fits(apply(arg), col)`.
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
  const enqueue = (v: Val): void => {
    visitSubVals(v, (sub) => {
      const k = valKey(sub);
      if (!queuedKeys.has(k)) {
        queuedKeys.add(k);
        queue.push(sub);
      }
    });
  };
  enqueue(arg);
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
        if (
          containsHole(member) ||
          (mk !== curKey && u.unify(cur, member) !== "ok")
        ) {
          return false;
        }
      }
      if (!visitedReps.has(rep)) {
        visitedReps.add(rep);
        for (const member of bucket.values()) {
          enqueue(member);
        }
      }
    }
    resolved = ++steps > 2048 ? undefined : u.apply(arg);
    if (resolved === undefined || containsHole(resolved)) {
      return false;
    }
    const subMap = new Map<string, Val>();
    visitSubVals(resolved, (sv) => {
      const sk = valKey(sv);
      if (!subMap.has(sk)) {
        subMap.set(sk, sv);
      }
      enqueue(sv);
    });
    for (const ev of egdIndex.nonTrivialVals()) {
      if (
        queuedKeys.has(valKey(ev)) ||
        compoundHeadArgs(ev) === undefined ||
        !hasSkolemVal(ev, valToTerm) ||
        containsHole(ev)
      ) {
        continue;
      }
      const evNorm = u.apply(ev);
      if (evNorm === undefined) {
        return false;
      }
      const matchSub = subMap.get(valKey(evNorm));
      if (matchSub !== undefined) {
        if (u.unify(ev, matchSub) !== "ok") {
          return false;
        }
        enqueue(ev);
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
      if (
        idx === undefined
          ? !baseFits
          : !verifyStrictArg(arg, col, idx, valToTerm)
      ) {
        return "fail";
      }
      usedCong ||= !baseFits;
    } else if (!baseFits) {
      if (!hasSkolemVal(arg, valToTerm)) {
        return "fail";
      }
      const idx = getIndex();
      if (idx !== undefined && admissibleLoose(arg, col, idx, valToTerm)) {
        usedCong = true;
      } else {
        needsDefer = true;
      }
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
    const cols = a && schemas.get(a.rel);
    if (
      a &&
      cols &&
      (a.args.length !== cols.length ||
        a.args.some(
          (arg, i) =>
            !verifyStrictArg(arg, cols[i] as Schema, egdIndex, valToTerm)
        ))
    ) {
      return `Derived row does not fit schema for relation "${a.rel}" under EGD equivalence`;
    }
  }
  return undefined;
};
