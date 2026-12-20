/** Congruence-aware Datalog relation schema checking (`checkRowFitsCong`, `findPeerSchemaViolation`). */
import {
  compoundHeadArgs,
  createEgdClassIndex,
  type EgdClassIndex,
  hasSkolemVal,
  hasUnknownVal,
  isOpaqueLeaf,
  walkUniqueSubVals,
} from "./datalog-egd.ts";
import type { StepScratch } from "./datalog-ir.ts";
import { createValUnifier } from "./datalog-replay.ts";
import { err } from "./effect.ts";
import {
  type CongruenceEngine,
  canonObjMap,
  type FTerm,
  isSkolemVal,
} from "./euf-chase.ts";
import {
  containsHole,
  fits,
  type Schema,
  type Val,
  vAdt,
  vArr,
  valEq,
  valKey,
  vObj,
} from "./value.ts";

export { assertEgdValEq, compoundHeadArgs } from "./datalog-egd.ts";

const objField = (
  v: Extract<Val, { tag: "obj" }>,
  k: string
): Val | undefined => v.fields.find(([fk]) => fk === k)?.[1];

const schemaKey = (s: Schema): string =>
  JSON.stringify(s, (_k, x) =>
    typeof x === "bigint"
      ? `${x}n`
      : x !== null && typeof x === "object" && x.tag === "unknown"
        ? valKey(x as Val)
        : x
  );

const zipCompoundLit = (
  v: Val,
  lv: Val,
  pred: (a: Val, b: Val) => boolean,
  quant: "every" | "some"
): boolean => {
  const [ha, hb] = [compoundHeadArgs(v), compoundHeadArgs(lv)];
  return Boolean(
    ha &&
      hb &&
      ha[0] === hb[0] &&
      ha[1][quant]((a, i) => pred(a, hb[1][i] as Val))
  );
};

const sameAdt = (
  v: Val,
  s: Extract<Schema, { tag: "adt" }>
): v is Extract<Val, { tag: "adt" }> =>
  v.tag === "adt" && v.ctor === s.ctor && v.args.length === s.args.length;

const mapArr = <T>(xs: readonly T[], fn: (x: T) => T | undefined) => {
  const r = xs.map(fn);
  return r.includes(undefined) ? undefined : (r as T[]);
};

const mapSchemaVals = (
  s: Schema,
  fn: (v: Val) => Val | undefined
): Schema | undefined => {
  const rec = (x: Schema) => mapSchemaVals(x, fn);
  const ok = <T>(x: T | undefined, mk: (v: T) => Schema) =>
    x === undefined ? undefined : mk(x);
  const pair = ([k, x]: readonly [string, Schema]) => {
    const m = rec(x);
    return m && ([k, m] as const);
  };
  if (s.tag === "and" || s.tag === "or") {
    const [left, right] = [rec(s.left), rec(s.right)];
    return left && right && { left, right, tag: s.tag };
  }
  if (s.tag === "obj") {
    const [fields, opt] = [
      mapArr(s.fields, pair),
      s.optionalFields && mapArr(s.optionalFields, pair),
    ];
    return fields && (!s.optionalFields || opt)
      ? { fields, ...(opt ? { optionalFields: opt } : {}), tag: "obj" }
      : undefined;
  }
  return s.tag === "lit"
    ? ok(fn(s.value), (value) => ({ tag: "lit", value }))
    : s.tag === "enum"
      ? ok(mapArr(s.values, fn), (values) => ({ tag: "enum", values }))
      : s.tag === "arr"
        ? ok(rec(s.elem), (elem) => ({ elem, tag: "arr" }))
        : s.tag === "not"
          ? ok(rec(s.inner), (inner) => ({ inner, tag: "not" }))
          : s.tag === "adt"
            ? ok(mapArr(s.args, rec), (args) => ({
                args,
                ctor: s.ctor,
                tag: "adt",
              }))
            : s;
};

const walkSchemaVals = (s: Schema, fn: (v: Val) => void): void => {
  mapSchemaVals(s, (v) => {
    fn(v);
    return v;
  });
};

const schemaHasSkolem = (s: Schema, valToTerm: (x: Val) => FTerm): boolean => {
  let has = false;
  walkSchemaVals(s, (v) => {
    has ||= hasSkolemVal(v, valToTerm);
  });
  return has;
};

/** Monotone, Leibniz-invariant `T_P` admissibility (`strictPeers = false`) via exact memoized recursion. */
const admissibleLoose = (
  root: Val,
  rootSchema: Schema,
  egdIndex: EgdClassIndex,
  valToTerm: (x: Val) => FTerm
): boolean => {
  const memo = new Map<string, boolean>();
  const notS = (inner: Schema): Schema => ({ tag: "not", inner });
  const litS = (value: Val): Schema => ({ tag: "lit", value });

  const go = (v: Val, s: Schema, canHop: boolean): boolean => {
    if (containsHole(v)) {
      return false;
    }
    if (fits(v, s)) {
      return true;
    }
    if (!(hasSkolemVal(v, valToTerm) || schemaHasSkolem(s, valToTerm))) {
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

  const checkCompound = (v: Val, s: Schema, neg: boolean): boolean => {
    const wrap = (inner: Schema): Schema => (neg ? notS(inner) : inner);
    const q = neg ? "some" : "every";
    if (s.tag === "arr" && v.tag === "arr") {
      return v.items[q]((it) => go(it, wrap(s.elem), true));
    }
    if (s.tag === "adt" && sameAdt(v, s)) {
      return v.args[q]((a, i) => go(a, wrap(s.args[i] as Schema), true));
    }
    if (s.tag === "obj" && v.tag === "obj") {
      const checkOpt = (k: string, fs: Schema, req: boolean): boolean => {
        const fv = objField(v, k);
        return neg
          ? fv !== undefined && go(fv, notS(fs), true)
          : fv === undefined
            ? !req
            : go(fv, fs, true);
      };
      return neg
        ? [...s.fields, ...(s.optionalFields ?? [])].some(([k, fs]) =>
            checkOpt(k, fs, false)
          )
        : s.fields.every(([k, fs]) => checkOpt(k, fs, true)) &&
            (s.optionalFields ?? []).every(([k, fs]) => checkOpt(k, fs, false));
    }
    return (
      s.tag === "lit" &&
      zipCompoundLit(v, s.value, (a, b) => go(a, wrap(litS(b)), true), q)
    );
  };

  const checkNeg = (v: Val, inner: Schema, canHop: boolean): boolean => {
    if (inner.tag === "not") {
      return go(v, inner.inner, canHop);
    }
    if (inner.tag === "and" || inner.tag === "or") {
      const l = go(v, notS(inner.left), canHop);
      return inner.tag === "and"
        ? l || go(v, notS(inner.right), canHop)
        : l && go(v, notS(inner.right), canHop);
    }
    return inner.tag === "enum"
      ? inner.values.every((ev) => go(v, notS(litS(ev)), canHop))
      : checkCompound(v, inner, true);
  };

  const evalGo = (v: Val, s: Schema, canHop: boolean): boolean => {
    if (s.tag === "or" || s.tag === "and") {
      const l = go(v, s.left, canHop);
      return s.tag === "or"
        ? l || go(v, s.right, canHop)
        : l && go(v, s.right, canHop);
    }
    if (s.tag === "enum") {
      return s.values.some((ev) => go(v, litS(ev), canHop));
    }
    if (
      (s.tag === "not" && checkNeg(v, s.inner, canHop)) ||
      checkCompound(v, s, false)
    ) {
      return true;
    }
    const bucket = canHop ? egdIndex.get(v).bucket : undefined;
    return (
      bucket !== undefined &&
      [...bucket].some(
        ([pk, peer]) =>
          pk !== valKey(v) &&
          (isSkolemVal(v, valToTerm) || !isOpaqueLeaf(peer, valToTerm)) &&
          go(peer, s, false)
      )
    );
  };

  return go(root, rootSchema, true);
};

/** Post-fixpoint strict peer verification (`strictPeers = true`) with concrete & opaque-foreign checks. */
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
  const enqueue = (v: Val): void =>
    walkUniqueSubVals([v], (sub) => queue.push(sub), queuedKeys);
  enqueue(arg);
  let colHasSk = false;
  walkSchemaVals(col, (v) => {
    if (hasUnknownVal(v)) {
      colHasSk ||= hasSkolemVal(v, valToTerm);
      enqueue(v);
    }
  });
  const u = createValUnifier(valToTerm, 4096, true);
  let sawForeign = false;
  const isForeign = (v: Val) =>
    v.tag === "unknown" && isOpaqueLeaf(v, valToTerm);
  let steps = 0;
  for (;;) {
    while (queue.length > 0) {
      const cur = queue.shift() as Val;
      if (++steps > 2048 || containsHole(cur)) {
        return false;
      }
      const { rep, bucket } = egdIndex.get(cur);
      sawForeign ||= isForeign(cur);
      const curKey = valKey(cur);
      if (bucket !== undefined && !(bucket.size === 1 && bucket.has(curKey))) {
        for (const [mk, member] of bucket) {
          sawForeign ||= isForeign(member);
          if (
            containsHole(member) ||
            (mk !== curKey && u.unify(cur, member) !== "ok")
          ) {
            return false;
          }
        }
        if (!visitedReps.has(rep)) {
          visitedReps.add(rep);
          bucket.forEach(enqueue);
        }
      }
    }
    const resolved = ++steps > 2048 ? undefined : u.apply(arg);
    const rCol =
      resolved && !containsHole(resolved)
        ? colHasSk
          ? mapSchemaVals(col, (v) =>
              hasSkolemVal(v, valToTerm) ? u.apply(v, true) : v
            )
          : col
        : undefined;
    if (resolved === undefined || rCol === undefined) {
      return false;
    }
    const subMap = new Map<string, Val>();
    const track = (rv: Val): void =>
      walkUniqueSubVals([rv], (sv, sk) => {
        subMap.set(sk, sv);
        enqueue(sv);
      });
    track(resolved);
    if (colHasSk) {
      walkSchemaVals(rCol, track);
    }
    for (const ev of egdIndex.nonTrivialVals()) {
      if (
        !queuedKeys.has(valKey(ev)) &&
        compoundHeadArgs(ev) !== undefined &&
        hasSkolemVal(ev, valToTerm) &&
        !containsHole(ev)
      ) {
        const evNorm = u.apply(ev);
        const matchSub = evNorm ? subMap.get(valKey(evNorm)) : undefined;
        if (
          evNorm === undefined ||
          (matchSub !== undefined && u.unify(ev, matchSub) !== "ok")
        ) {
          return false;
        }
        if (matchSub !== undefined) {
          enqueue(ev);
        }
      }
    }
    if (queue.length === 0) {
      const okFit = rCol.tag === "any" || fits(resolved, rCol);
      if (!(okFit && sawForeign)) {
        return okFit;
      }
      const foreignPeersOf = (v: Val): Val[] =>
        [...(egdIndex.get(v).bucket?.values() ?? [])].filter(isForeign);
      const expandForeign = (
        v: Val,
        includeSelfPeers = true
      ): Val[] | undefined => {
        const out = new Map<string, Val>();
        const add = (x: Val): boolean => {
          out.set(valKey(x), x);
          return out.size <= 64;
        };
        const combine = (
          children: readonly Val[],
          build: (xs: readonly Val[]) => Val
        ): boolean => {
          let tuples: Val[][] = [[]];
          for (const ch of children) {
            const opts = expandForeign(ch, true);
            if (opts === undefined || tuples.length * opts.length > 64) {
              return false;
            }
            tuples = tuples.flatMap((t) => opts.map((o) => [...t, o]));
          }
          return tuples.every((t) => add(build(t)));
        };
        const expandObj = (ov: Extract<Val, { tag: "obj" }>) => {
          const es = [...canonObjMap(ov.fields)];
          return combine(
            es.map(([, mv]) => mv),
            (xs) => vObj(es.map(([k], i) => [k, xs[i] as Val]))
          );
        };
        const ok =
          v.tag === "arr"
            ? combine(v.items, vArr)
            : v.tag === "adt"
              ? combine(v.args, (xs) => vAdt(v.ctor, xs))
              : v.tag === "obj"
                ? expandObj(v)
                : add(v);
        return ok && (!includeSelfPeers || foreignPeersOf(v).every(add))
          ? [...out.values()]
          : undefined;
      };
      const objConstraints = (
        s: Extract<Schema, { tag: "obj" }>,
        v: Extract<Val, { tag: "obj" }>
      ): Map<string, Schema> | undefined => {
        const byKey = new Map<string, Schema>();
        const put = (k: string, fs: Schema) => {
          const prev = byKey.get(k);
          byKey.set(k, prev ? { left: prev, right: fs, tag: "and" } : fs);
        };
        for (const [k, fs] of s.fields) {
          if (objField(v, k) === undefined) {
            return undefined;
          }
          put(k, fs);
        }
        for (const [k, fs] of s.optionalFields ?? []) {
          if (objField(v, k) !== undefined) {
            put(k, fs);
          }
        }
        return byKey;
      };
      const litCompound = (v: Val, w: Val, all: boolean): boolean =>
        compoundHeadArgs(v) === undefined
          ? valEq(v, w)
          : zipCompoundLit(
              v,
              w,
              (c, cw) => fitAll(c, { tag: "lit", value: cw }, all),
              "every"
            );
      const allForeignFit = (v: Val, s: Schema): boolean =>
        fits(v, s) &&
        Boolean(expandForeign(v, false)?.every((x) => fits(x, s)));
      const fitCompound = (v: Val, s: Schema, all: boolean): boolean => {
        switch (s.tag) {
          case "any":
            return true;
          case "not":
            return !fitCompound(v, s.inner, !all);
          case "and":
            return all
              ? fitCompound(v, s.left, true) && fitCompound(v, s.right, true)
              : fitCompound(v, s.left, false) &&
                  fitCompound(v, s.right, false) &&
                  (compoundHeadArgs(v) === undefined ||
                    fitCompound(v, s.left, true) ||
                    fitCompound(v, s.right, true) ||
                    (expandForeign(v, false)?.some((vv) => fits(vv, s)) ??
                      true));
          case "or":
            return all
              ? fitCompound(v, s.left, true) ||
                  fitCompound(v, s.right, true) ||
                  allForeignFit(v, s)
              : fitCompound(v, s.left, false) || fitCompound(v, s.right, false);
          case "lit":
            return litCompound(v, s.value, all);
          case "enum":
            return (
              s.values.some((w) => litCompound(v, w, all)) ||
              (all && allForeignFit(v, s))
            );
          case "arr":
            return (
              v.tag === "arr" && v.items.every((it) => fitAll(it, s.elem, all))
            );
          case "adt":
            return (
              sameAdt(v, s) &&
              v.args.every((a, i) => fitAll(a, s.args[i] as Schema, all))
            );
          case "obj": {
            const req = v.tag === "obj" ? objConstraints(s, v) : undefined;
            return (
              req !== undefined &&
              [...req].every(([k, fs]) =>
                fitAll(
                  objField(v as Extract<Val, { tag: "obj" }>, k) as Val,
                  fs,
                  all
                )
              )
            );
          }
          default:
            return fits(v, s);
        }
      };
      const fitAll = (v: Val, s: Schema, all: boolean): boolean =>
        all
          ? foreignPeersOf(v).every((f) => fits(f, s)) &&
            fitCompound(v, s, true)
          : foreignPeersOf(v).some((f) => fits(f, s)) ||
            fitCompound(v, s, false);
      return fitAll(resolved, rCol, true);
    }
  }
};

/** Congruence-aware schema check over DB Skolems, compounds, and EGD congruence classes. */
export const checkRowFitsCong = (
  args: readonly Val[],
  cols: readonly Schema[],
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (v: Val) => FTerm,
  strictPeers = false
): "ok" | "cong" | "defer" | "fail" => {
  if (args.length !== cols.length) {
    return "fail";
  }
  let egdIndex: EgdClassIndex | undefined;
  const getIndex = () => {
    if (cong.eqs.length > 0 && egdIndex === undefined) {
      egdIndex = createEgdClassIndex(cong, egdVals, valToTerm);
    }
    return egdIndex;
  };
  let [usedCong, needsDefer] = [false, false];
  for (let i = 0; i < args.length; i += 1) {
    const [arg, col] = [args[i] as Val, cols[i] as Schema];
    if (containsHole(arg)) {
      return "fail";
    }
    const baseFits = fits(arg, col);
    if (strictPeers) {
      const idx = getIndex();
      if (idx ? !verifyStrictArg(arg, col, idx, valToTerm) : !baseFits) {
        return "fail";
      }
      usedCong ||= !baseFits;
    } else if (!baseFits) {
      if (!(hasSkolemVal(arg, valToTerm) || schemaHasSkolem(col, valToTerm))) {
        return "fail";
      }
      const idx = getIndex();
      if (idx && admissibleLoose(arg, col, idx, valToTerm)) {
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
  atomsByKey: ReadonlyMap<string, { rel: string; args: readonly Val[] }>,
  schemas: ReadonlyMap<string, readonly Schema[]>,
  cong: CongruenceEngine,
  egdVals: readonly Val[],
  valToTerm: (v: Val) => FTerm
): string | undefined => {
  if (cong.eqs.length === 0 || schemas.size === 0) {
    return undefined;
  }
  const idx = createEgdClassIndex(cong, egdVals, valToTerm);
  for (const ak of derived) {
    const a = atomsByKey.get(ak);
    const cols = a && schemas.get(a.rel);
    if (
      a &&
      cols &&
      (a.args.length !== cols.length ||
        a.args.some(
          (v, i) => !verifyStrictArg(v, cols[i] as Schema, idx, valToTerm)
        ))
    ) {
      return `Derived row does not fit schema for relation "${a.rel}" under EGD equivalence`;
    }
  }
  return undefined;
};

/** Evaluates a derived head row against its relation schema, distinguishing fail-fast, deferred, untainted-cong, and full-cong fits. */
export const checkHeadSchemaFit = (
  ruleId: string,
  rel: string,
  headArgs: readonly Val[],
  cols: readonly Schema[] | undefined,
  s: StepScratch,
  hasActiveEgd: boolean,
  mTainted: boolean,
  valToTerm: (v: Val) => FTerm
) => {
  const fit = cols
    ? checkRowFitsCong(headArgs, cols, s.cong, s.egdVals, valToTerm)
    : "ok";
  if (fit === "ok") {
    return { egd: "none" as const, tag: "ok" as const };
  }
  if (fit !== "cong") {
    return {
      err: err(
        `Rule "${ruleId}" derived row that does not fit schema for relation "${rel}"`
      ),
      fast: !(hasActiveEgd || mTainted),
      tag: "reject" as const,
    };
  }
  const posOk =
    s.posState !== undefined &&
    checkRowFitsCong(
      headArgs,
      cols as readonly Schema[],
      s.posState.cong,
      s.posState.vals,
      valToTerm
    ) === "cong";
  return {
    egd: (posOk ? "pos" : "full") as "pos" | "full",
    tag: "ok" as const,
  };
};
