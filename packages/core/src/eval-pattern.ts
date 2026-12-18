/**
 * Pattern matching (`matchPattern`, guarded `evalMatchArms`), mutual recursion
 * (`evalLetRec`), and homoiconic `valToExpr` for Lion's 5-in-1 evaluator.
 */
import { err } from "./effect.ts";
import {
  type Env,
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

/** Homoiconic conversion from canonical `Val` to evaluable `JsonExpr` (preserves rationals, ADTs, holes, Bels). */
export const valToExpr = (v: Val): JsonExpr => {
  switch (v.tag) {
    case "null":
      return null;
    case "bool":
      return v.value;
    case "rat":
      if (
        v.value.den === 1n &&
        v.value.num >= -9007199254740991n &&
        v.value.num <= 9007199254740991n
      ) {
        return Number(v.value.num);
      }
      return ["rat", ratToString(v.value)];
    case "str":
      return v.value;
    case "arr":
      return v.items.map(valToExpr);
    case "obj": {
      const out: Record<string, JsonExpr> = {};
      for (const [k, fv] of v.fields) {
        setOwnProp(out, k, valToExpr(fv));
      }
      return out;
    }
    case "adt":
      return ["adt", v.ctor, ...v.args.map(valToExpr)];
    case "hole":
      return ["hole", v.label];
    case "bel":
      if (v.value.lo && v.value.hi) {
        return "bel/T";
      }
      if (!(v.value.lo || v.value.hi)) {
        return "bel/F";
      }
      if (!v.value.lo && v.value.hi) {
        return "bel/U";
      }
      return "bel/C";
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
  bindings: Map<string, RuntimeVal>
): boolean => {
  if (pat === null) {
    return val.tag === "null";
  }
  if (typeof pat === "boolean") {
    return val.tag === "bool" && val.value === pat;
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
  if (Array.isArray(pat)) {
    const head = pat[0];
    if (head === "quote" && pat.length === 2) {
      try {
        return valEq(val, decodeWire(pat[1]));
      } catch {
        return false;
      }
    }
    if (head === "adt" && typeof pat[1] === "string") {
      if (
        val.tag !== "adt" ||
        val.ctor !== pat[1] ||
        val.args.length !== pat.length - 2
      ) {
        return false;
      }
      const snap = new Map(bindings);
      if (
        !val.args.every((a, i) => matchPattern(pat[i + 2] as JsonExpr, a, snap))
      ) {
        return false;
      }
      bindings.clear();
      for (const [k, v] of snap) {
        bindings.set(k, v);
      }
      return true;
    }
    if (head === "list") {
      if (val.tag !== "arr" || val.items.length !== pat.length - 1) {
        return false;
      }
      const snap = new Map(bindings);
      if (
        !val.items.every((item, i) =>
          matchPattern(pat[i + 1] as JsonExpr, item, snap)
        )
      ) {
        return false;
      }
      bindings.clear();
      for (const [k, v] of snap) {
        bindings.set(k, v);
      }
      return true;
    }
    if (head === "obj" && pat.length === 2 && isPlainObject(pat[1])) {
      if (val.tag !== "obj") {
        return false;
      }
      const snap = new Map(bindings);
      for (const [k, subPat] of Object.entries(pat[1])) {
        const fv = objGet(val, k);
        if (fv === undefined || !matchPattern(subPat as JsonExpr, fv, snap)) {
          return false;
        }
      }
      bindings.clear();
      for (const [k, v] of snap) {
        bindings.set(k, v);
      }
      return true;
    }
    if (head === "as" && pat.length === 3 && typeof pat[1] === "string") {
      const snap = new Map(bindings);
      if (
        !(
          matchPattern(pat[2] as JsonExpr, val, snap) &&
          bindPatVar(pat[1], val, snap)
        )
      ) {
        return false;
      }
      bindings.clear();
      for (const [k, v] of snap) {
        bindings.set(k, v);
      }
      return true;
    }
    if (head === "or" && pat.length >= 2) {
      for (let i = 1; i < pat.length; i++) {
        const snap = new Map(bindings);
        if (matchPattern(pat[i] as JsonExpr, val, snap)) {
          bindings.clear();
          for (const [k, v] of snap) {
            bindings.set(k, v);
          }
          return true;
        }
      }
      return false;
    }
    if (head === "fits" && pat.length === 2) {
      try {
        const s = parseSchemaVal(decodeWire(pat[1]));
        return s.tag === "ok" && fits(val, s.value);
      } catch {
        return false;
      }
    }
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
  bindFn: <A, B>(m: MComp<A>, f: (a: A) => MComp<B>) => MComp<B>
): MComp<RuntimeVal> => {
  for (let i = idx; i < arms.length; i++) {
    const branch = arms[i];
    if (
      !Array.isArray(branch) ||
      (branch.length !== 2 && branch.length !== 3)
    ) {
      return {
        tag: "done",
        outcome: err(
          'match: branch must be [pattern, body] or [pattern, ["when", guard], body]'
        ),
      };
    }
    let guardExpr: JsonExpr | undefined;
    let bodyExpr: JsonExpr;
    if (branch.length === 3) {
      const guardSpec = branch[1];
      if (
        !Array.isArray(guardSpec) ||
        guardSpec.length !== 2 ||
        guardSpec[0] !== "when"
      ) {
        return {
          tag: "done",
          outcome: err(
            'match: 3-element arm guard must be ["when", guardExpr]'
          ),
        };
      }
      guardExpr = guardSpec[1] as JsonExpr;
      bodyExpr = branch[2] as JsonExpr;
    } else {
      bodyExpr = branch[1] as JsonExpr;
    }
    const bindings = new Map<string, RuntimeVal>();
    if (!matchPattern(branch[0] as JsonExpr, scrut, bindings)) {
      continue;
    }
    const nextEnv = new Map(env);
    for (const [k, v] of bindings) {
      nextEnv.set(k, v);
    }
    if (guardExpr === undefined) {
      return evalFn(bodyExpr, nextEnv, state);
    }
    const nextIdx = i + 1;
    return bindFn(evalFn(guardExpr, nextEnv, state), (gv) => {
      if (gv.tag !== "bool") {
        return {
          tag: "done",
          outcome: err(`match guard must evaluate to bool, got "${gv.tag}"`),
        };
      }
      return gv.value
        ? evalFn(bodyExpr, nextEnv, state)
        : evalMatchArms(arms, nextIdx, scrut, env, state, evalFn, bindFn);
    });
  }
  return { tag: "done", outcome: err("match: non-exhaustive pattern match") };
};

/** Evaluates `["letrec", [[name, ["fn", params, body]], ...], body]` with mutually recursive closures. */
export const evalLetRec = (
  expr: readonly JsonExpr[],
  env: Env,
  state: KernelState,
  evalFn: (expr: JsonExpr, env: Env, state: KernelState) => MComp<RuntimeVal>
): MComp<RuntimeVal> => {
  const bindings = expr[1];
  const body = expr[2];
  if (expr.length !== 3 || !Array.isArray(bindings) || body === undefined) {
    return {
      tag: "done",
      outcome: err(
        'letrec: expected ["letrec", [[name, ["fn", params, body]], ...], body]'
      ),
    };
  }
  if (env.has("fn")) {
    return {
      tag: "done",
      outcome: err(
        'letrec: cannot bind recursive functions while "fn" is shadowed'
      ),
    };
  }
  const recEnv = new Map<string, RuntimeVal>(env);
  for (const pair of bindings) {
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      typeof pair[0] !== "string"
    ) {
      return {
        tag: "done",
        outcome: err("letrec: each binding must be [name, fnExpr]"),
      };
    }
    const rhs = pair[1];
    if (
      !Array.isArray(rhs) ||
      rhs.length !== 3 ||
      rhs[0] !== "fn" ||
      !Array.isArray(rhs[1]) ||
      !rhs[1].every((p) => typeof p === "string") ||
      rhs[2] === undefined
    ) {
      return {
        tag: "done",
        outcome: err(
          `letrec: binding "${pair[0]}" must be a ["fn", [params...], body] literal`
        ),
      };
    }
    recEnv.set(pair[0], {
      tag: "closure",
      closure: {
        params: rhs[1] as readonly string[],
        body: rhs[2] as JsonExpr,
        env: recEnv,
        name: pair[0],
      },
    });
  }
  return evalFn(body, recEnv, state);
};
