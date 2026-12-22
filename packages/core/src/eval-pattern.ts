/**
 * Pattern matching (`matchPattern`, guarded `evalMatchArms`), mutual recursion
 * (`evalLetRec`), and homoiconic `valToExpr` for Lion's 5-in-1 evaluator.
 */
import { err, type Outcome } from "./effect.ts";
import {
  collectPatVars,
  type Env,
  getStateNormVal,
  isDataVal,
  type JsonExpr,
  type KernelState,
  parseSchemaVal,
  type RuntimeVal,
} from "./eval-context.ts";
import type { MComp } from "./eval-match.ts";
import { decodeWire, isPlainObject } from "./format.ts";
import { ratFromNumber, ratToString } from "./rational.ts";
import { fits, objGet, type Val, valEq, vRat } from "./value.ts";

export const setOwnProp = (
  obj: Record<string, JsonExpr>,
  key: string,
  value: JsonExpr
): void => {
  Object.defineProperty(obj, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
};

export const mapObj = <T>(
  entries: Iterable<readonly [string, T]>,
  fn: (v: T) => JsonExpr
): Record<string, JsonExpr> => {
  const out: Record<string, JsonExpr> = {};
  for (const [k, v] of entries) {
    setOwnProp(out, k, fn(v));
  }
  return out;
};

/** Homoiconic conversion from canonical `Val` to evaluable `JsonExpr` (preserves rationals, ADTs, holes, Bels). */
export const valToExpr = (v: Val): JsonExpr => {
  switch (v.tag) {
    case "null":
      return null;
    case "bool":
    case "str":
      return v.value;
    case "rat":
      return v.value.den === 1n &&
        v.value.num >= -9007199254740991n &&
        v.value.num <= 9007199254740991n
        ? Number(v.value.num)
        : ["rat", ratToString(v.value)];
    case "arr":
      return v.items.map(valToExpr);
    case "obj":
      return mapObj(v.fields, valToExpr);
    case "adt":
      return ["adt", v.ctor, ...v.args.map(valToExpr)];
    case "hole":
      return ["hole", v.label];
    case "bel":
      return v.value.lo
        ? v.value.hi
          ? "bel/T"
          : "bel/C"
        : v.value.hi
          ? "bel/U"
          : "bel/F";
    case "unknown":
      return ["quote", { $unknown: v.id }];
    default: {
      const _exhaustive: never = v;
      return _exhaustive;
    }
  }
};

const bindPatVar = (
  name: string,
  val: Val,
  bindings: Map<string, RuntimeVal>
): boolean => {
  if (name === "_") {
    return true;
  }
  const prev = bindings.get(name);
  if (prev !== undefined) {
    return isDataVal(prev) && valEq(prev, val);
  }
  bindings.set(name, val);
  return true;
};

const firstPatErr = (ps: readonly JsonExpr[]): string | undefined =>
  ps.map(validatePattern).find((e) => e !== undefined);

const validatePattern = (pat: JsonExpr): string | undefined => {
  if (!Array.isArray(pat)) {
    return undefined;
  }
  const h = pat[0];
  if (
    h === "list" ||
    (h === "adt" && typeof pat[1] === "string") ||
    (h === "as" && pat.length === 3 && typeof pat[1] === "string")
  ) {
    return firstPatErr(pat.slice(h === "list" ? 1 : 2) as JsonExpr[]);
  }
  if (h === "obj" && pat.length === 2 && isPlainObject(pat[1])) {
    return firstPatErr(Object.values(pat[1]) as JsonExpr[]);
  }
  if (h !== "or") {
    return undefined;
  }
  if (pat.length < 2) {
    return 'match: "or" pattern requires at least one alternative';
  }
  const subErr = firstPatErr(pat.slice(1) as JsonExpr[]);
  if (subErr !== undefined) {
    return subErr;
  }
  const varsOf = (p: JsonExpr) => {
    const s = new Set<string>();
    collectPatVars(p, s);
    return s;
  };
  const base = varsOf(pat[1] as JsonExpr);
  return pat.slice(2).some((p) => {
    const av = varsOf(p as JsonExpr);
    return av.size !== base.size || ![...base].every((v) => av.has(v));
  })
    ? 'match: "or" pattern alternatives must bind the exact same variables'
    : undefined;
};

const doneErr = (msg: string): MComp<RuntimeVal> => ({
  outcome: err(msg),
  tag: "done",
});

/**
 * Matches `val` against a canonical Lion pattern:
 * literals (`null`, bool, number, `["quote", v]`), wildcards (`"_"`),
 * non-linear variables (duplicate variable names require structural `valEq`),
 * `["adt", ctor, ...pats]`, `["list", ...pats]`, `["obj", { k: pat, ... }]`,
 * `["as", varName, pat]`, `["or", pat1, ...]`, and `["fits", schema]`.
 */
export const matchPattern = (
  pat: JsonExpr,
  val: Val,
  bindings: Map<string, RuntimeVal>,
  normVal?: (v: Val) => Outcome<Val, string>,
  abort?: { out?: Outcome<RuntimeVal, string> }
): boolean => {
  if (pat === null || typeof pat === "boolean") {
    return pat === null
      ? val.tag === "null"
      : val.tag === "bool" && val.value === pat;
  }
  if (typeof pat === "number") {
    try {
      return val.tag === "rat" && valEq(val, vRat(ratFromNumber(pat)));
    } catch {
      return false;
    }
  }
  if (typeof pat === "string") {
    return bindPatVar(pat, val, bindings);
  }
  if (!Array.isArray(pat)) {
    return false;
  }
  const withSnap = (fn: (s: Map<string, RuntimeVal>) => boolean): boolean => {
    const snap = new Map(bindings);
    if (!fn(snap)) {
      return false;
    }
    bindings.clear();
    for (const [k, v] of snap) {
      bindings.set(k, v);
    }
    return true;
  };
  const h = pat[0];
  if ((h === "quote" || h === "fits") && pat.length === 2) {
    let dec: Val;
    try {
      dec = decodeWire(pat[1]);
    } catch {
      return false;
    }
    if (normVal !== undefined) {
      const nr = normVal(dec);
      if (nr.tag !== "ok") {
        if (abort) {
          abort.out = nr;
        }
        return false;
      }
      dec = nr.value;
    }
    if (h === "quote") {
      return valEq(val, dec);
    }
    const s = parseSchemaVal(dec);
    return s.tag === "ok" && fits(val, s.value);
  }
  if (h === "list" || (h === "adt" && typeof pat[1] === "string")) {
    const [okTag, xs, off] =
      h === "list"
        ? [val.tag === "arr", val.tag === "arr" ? val.items : [], 1]
        : [
            val.tag === "adt" && val.ctor === pat[1],
            val.tag === "adt" ? val.args : [],
            2,
          ];
    return (
      okTag &&
      xs.length === pat.length - off &&
      withSnap((s) =>
        xs.every((x, i) =>
          matchPattern(pat[i + off] as JsonExpr, x, s, normVal, abort)
        )
      )
    );
  }
  if (h === "obj" && pat.length === 2 && isPlainObject(pat[1])) {
    return (
      val.tag === "obj" &&
      withSnap((s) =>
        Object.entries(pat[1] as Record<string, JsonExpr>).every(([k, sp]) => {
          const fv = objGet(val, k);
          return fv !== undefined && matchPattern(sp, fv, s, normVal, abort);
        })
      )
    );
  }
  if (h === "as" && pat.length === 3 && typeof pat[1] === "string") {
    return withSnap(
      (s) =>
        matchPattern(pat[2] as JsonExpr, val, s, normVal, abort) &&
        bindPatVar(pat[1] as string, val, s)
    );
  }
  if (h === "or" && pat.length >= 2 && validatePattern(pat) === undefined) {
    return pat
      .slice(1)
      .some(
        (alt) =>
          !abort?.out &&
          withSnap((s) => matchPattern(alt as JsonExpr, val, s, normVal, abort))
      );
  }
  return false;
};

/** Evaluates `match` arms sequentially, supporting `[pat, body]` and guarded `[pat, ["when", guard], body]`. */
export const evalMatchArms = (
  arms: readonly JsonExpr[],
  idx: number,
  scrut: Val,
  env: Env,
  state: KernelState,
  evalFn: (expr: JsonExpr, env: Env, state: KernelState) => MComp<RuntimeVal>,
  bindFn: <A, B>(m: MComp<A>, f: (a: A) => MComp<B>) => MComp<B>,
  validated = false
): MComp<RuntimeVal> => {
  if (!validated) {
    const pe = firstPatErr(
      arms
        .slice(idx)
        .filter((b) => Array.isArray(b) && (b.length === 2 || b.length === 3))
        .map((b) => (b as JsonExpr[])[0] as JsonExpr)
    );
    if (pe !== undefined) {
      return doneErr(pe);
    }
  }
  for (let i = idx; i < arms.length; i++) {
    const br = arms[i];
    if (!Array.isArray(br) || (br.length !== 2 && br.length !== 3)) {
      return doneErr(
        'match: branch must be [pattern, body] or [pattern, ["when", guard], body]'
      );
    }
    const gs = br.length === 3 ? br[1] : undefined;
    if (
      gs !== undefined &&
      (!Array.isArray(gs) || gs.length !== 2 || gs[0] !== "when")
    ) {
      return doneErr('match: 3-element arm guard must be ["when", guardExpr]');
    }
    const [guardExpr, bodyExpr] = [
      gs ? (gs[1] as JsonExpr) : undefined,
      br[gs ? 2 : 1] as JsonExpr,
    ];
    const bindings = new Map<string, RuntimeVal>();
    const abort: { out?: Outcome<RuntimeVal, string> } = {};
    if (
      !matchPattern(
        br[0] as JsonExpr,
        scrut,
        bindings,
        getStateNormVal(state),
        abort
      )
    ) {
      if (abort.out !== undefined) {
        return { outcome: abort.out, tag: "done" };
      }
      continue;
    }
    const nextEnv = new Map([...env, ...bindings]);
    if (guardExpr === undefined) {
      return evalFn(bodyExpr, nextEnv, state);
    }
    return bindFn(evalFn(guardExpr, nextEnv, state), (gv) =>
      gv.tag === "bool"
        ? gv.value
          ? evalFn(bodyExpr, nextEnv, state)
          : evalMatchArms(arms, i + 1, scrut, env, state, evalFn, bindFn, true)
        : doneErr(`match guard must evaluate to bool, got "${gv.tag}"`)
    );
  }
  return doneErr("match: non-exhaustive pattern match");
};

/** Evaluates `["letrec", [[name, ["fn", params, body]], ...], body]` with mutually recursive closures. */
export const evalLetRec = (
  expr: readonly JsonExpr[],
  env: Env,
  state: KernelState,
  evalFn: (expr: JsonExpr, env: Env, state: KernelState) => MComp<RuntimeVal>
): MComp<RuntimeVal> => {
  const [bindings, body] = [expr[1], expr[2]];
  if (expr.length !== 3 || !Array.isArray(bindings) || body === undefined) {
    return doneErr(
      'letrec: expected ["letrec", [[name, ["fn", params, body]], ...], body]'
    );
  }
  if (env.has("fn")) {
    return doneErr(
      'letrec: cannot bind recursive functions while "fn" is shadowed'
    );
  }
  const recEnv = new Map<string, RuntimeVal>(env);
  for (const p of bindings) {
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== "string") {
      return doneErr("letrec: each binding must be [name, fnExpr]");
    }
    const r = p[1];
    if (
      !Array.isArray(r) ||
      r.length !== 3 ||
      r[0] !== "fn" ||
      !Array.isArray(r[1]) ||
      !r[1].every((x) => typeof x === "string") ||
      r[2] === undefined
    ) {
      return doneErr(
        `letrec: binding "${p[0]}" must be a ["fn", [params...], body] literal`
      );
    }
    recEnv.set(p[0], {
      closure: {
        body: r[2] as JsonExpr,
        env: recEnv,
        name: p[0],
        params: r[1] as readonly string[],
      },
      tag: "closure",
    });
  }
  return evalFn(body, recEnv, state);
};

export interface CaptureHoist {
  readonly bindings: [string, JsonExpr][];
  readonly byObj: Map<object, string>;
  nextId: number;
  readonly used: Set<string>;
}

export const collectStrings = (expr: JsonExpr, out: Set<string>): void => {
  if (typeof expr === "string") {
    out.add(expr);
  } else if (Array.isArray(expr)) {
    for (const item of expr) {
      collectStrings(item as JsonExpr, out);
    }
  } else if (expr !== null && typeof expr === "object") {
    for (const [k, v] of Object.entries(expr)) {
      out.add(k);
      collectStrings(v, out);
    }
  }
};

export const hoistRef = (h: CaptureHoist, rhs: JsonExpr): string => {
  let sym = `__cap${h.nextId++}`;
  while (h.used.has(sym)) {
    sym = `__cap${h.nextId++}`;
  }
  h.used.add(sym);
  h.bindings.push([sym, rhs]);
  return sym;
};
