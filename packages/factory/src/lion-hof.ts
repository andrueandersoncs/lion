/**
 * Fast-path pure expression evaluator and bounded memoization for `@lionlang/factory`
 * `$derive` unnest/aggregate expressions over large databases.
 */

import {
  decodeWire,
  type Env,
  expectData,
  type JsonExpr,
  KernelState,
  PURE_RULE_INTERFACE,
  rat,
  ratCmp,
  runEval,
  V_FALSE,
  V_NULL,
  V_TRUE,
  type Val,
  vArr,
  valEq,
  valKey,
  vRat,
} from "@lionlang/core";

export const FAST_MISS = Symbol("FAST_MISS");
export const EMPTY_BINDINGS: ReadonlyMap<string, Val> = new Map();
const quoteValCache = new WeakMap<object, Val>();

/** Fast-path evaluator for literals, quoted data, variables, and simple comparisons without allocating a `KernelState`. */
export const evalFastPureExpr = (
  expr: JsonExpr,
  bindings: ReadonlyMap<string, Val>
): Val | undefined | typeof FAST_MISS => {
  if (expr === null) {
    return V_NULL;
  }
  if (typeof expr === "boolean") {
    return expr ? V_TRUE : V_FALSE;
  }
  if (typeof expr === "number") {
    return Number.isSafeInteger(expr) ? vRat(rat(BigInt(expr), 1n)) : FAST_MISS;
  }
  if (typeof expr === "string") {
    return expr.startsWith("?") ? bindings.get(expr) : FAST_MISS;
  }
  if (!Array.isArray(expr)) {
    return FAST_MISS;
  }
  if (expr.length === 0) {
    return vArr([]);
  }
  const op = expr[0];
  if (op === "quote" && expr.length === 2) {
    const cached = quoteValCache.get(expr);
    if (cached !== undefined) {
      return cached;
    }
    try {
      const v = decodeWire(expr[1]);
      quoteValCache.set(expr, v);
      return v;
    } catch {
      return FAST_MISS;
    }
  }
  if (op === "=" && expr.length === 3) {
    const a = evalFastPureExpr(expr[1] as JsonExpr, bindings);
    if (a === FAST_MISS) {
      return FAST_MISS;
    }
    if (a === undefined) {
      return undefined;
    }
    const b = evalFastPureExpr(expr[2] as JsonExpr, bindings);
    if (b === FAST_MISS) {
      return FAST_MISS;
    }
    if (b === undefined) {
      return undefined;
    }
    return valEq(a, b) ? V_TRUE : V_FALSE;
  }
  if (op === "not" && expr.length === 2) {
    const a = evalFastPureExpr(expr[1] as JsonExpr, bindings);
    if (a === FAST_MISS) {
      return FAST_MISS;
    }
    return a?.tag === "bool" ? (a.value ? V_FALSE : V_TRUE) : FAST_MISS;
  }
  if (op === "and" && expr.length >= 2) {
    for (let i = 1; i < expr.length; i += 1) {
      const a = evalFastPureExpr(expr[i] as JsonExpr, bindings);
      if (a === FAST_MISS) {
        return FAST_MISS;
      }
      if (a === undefined || a.tag !== "bool") {
        return FAST_MISS;
      }
      if (!a.value) {
        return V_FALSE;
      }
    }
    return V_TRUE;
  }
  if (op === "or" && expr.length >= 2) {
    for (let i = 1; i < expr.length; i += 1) {
      const a = evalFastPureExpr(expr[i] as JsonExpr, bindings);
      if (a === FAST_MISS) {
        return FAST_MISS;
      }
      if (a === undefined || a.tag !== "bool") {
        return FAST_MISS;
      }
      if (a.value) {
        return V_TRUE;
      }
    }
    return V_FALSE;
  }
  if (
    (op === "<" || op === "<=" || op === ">" || op === ">=") &&
    expr.length === 3
  ) {
    const a = evalFastPureExpr(expr[1] as JsonExpr, bindings);
    const b = evalFastPureExpr(expr[2] as JsonExpr, bindings);
    if (a === FAST_MISS || b === FAST_MISS) {
      return FAST_MISS;
    }
    if (a?.tag !== "rat" || b?.tag !== "rat") {
      return FAST_MISS;
    }
    const c = ratCmp(a.value, b.value);
    const okCmp =
      op === "<" ? c < 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : c >= 0;
    return okCmp ? V_TRUE : V_FALSE;
  }
  if (op === "str/includes?" && expr.length === 3) {
    const a = evalFastPureExpr(expr[1] as JsonExpr, bindings);
    const b = evalFastPureExpr(expr[2] as JsonExpr, bindings);
    if (a === FAST_MISS || b === FAST_MISS) {
      return FAST_MISS;
    }
    if (a?.tag !== "str" || b?.tag !== "str") {
      return FAST_MISS;
    }
    return a.value.includes(b.value) ? V_TRUE : V_FALSE;
  }
  if (op === "len" && expr.length === 2) {
    const a = evalFastPureExpr(expr[1] as JsonExpr, bindings);
    if (a === FAST_MISS) {
      return FAST_MISS;
    }
    if (a?.tag === "arr") {
      return vRat(rat(BigInt(a.items.length), 1n));
    }
    if (a?.tag === "str") {
      return vRat(rat(BigInt(a.value.length), 1n));
    }
    return FAST_MISS;
  }
  return FAST_MISS;
};

/** Evaluates a pure rule/derive expression with fast-path bypass before falling back to `runEval`. */
export const evalPureExpr = (
  expr: JsonExpr,
  bindings: ReadonlyMap<string, Val>,
  baseEnv: Env
): Val | undefined => {
  const fast = evalFastPureExpr(expr, bindings);
  if (fast !== FAST_MISS) {
    return fast;
  }
  const env = new Map(baseEnv);
  for (const [k, v] of bindings) {
    env.set(k, v);
  }
  const state = new KernelState({ caps: PURE_RULE_INTERFACE });
  state.fuel.remaining = 2_000_000;
  const res = runEval(expr, env, state);
  if (res.tag !== "ok") {
    return undefined;
  }
  const data = expectData(res.value, "derive");
  return data.tag === "ok" ? data.value : undefined;
};

const MAX_PURE_EXPR_CACHE = 16_384;
const pureExprCache = new Map<string, Val | undefined>();
const exprVarsCache = new WeakMap<object, readonly string[]>();
const exprTagCache = new WeakMap<object, string>();

const collectExprVars = (expr: unknown, out: Set<string>): void => {
  if (typeof expr === "string") {
    if (expr.startsWith("?")) {
      out.add(expr);
    }
    return;
  }
  if (expr === null || typeof expr !== "object") {
    return;
  }
  if (Array.isArray(expr)) {
    if (expr[0] === "quote") {
      return;
    }
    for (const item of expr) {
      collectExprVars(item, out);
    }
    return;
  }
  for (const v of Object.values(expr)) {
    collectExprVars(v, out);
  }
};

/** Bounded pure-expression memoization for `$derive` unnest expressions (e.g. regex tokenization). */
export const memoPureExprEval = (
  expr: JsonExpr,
  bindings: ReadonlyMap<string, Val>,
  evalFn: () => Val | undefined
): Val | undefined => {
  if (expr === null || typeof expr !== "object") {
    return evalFn();
  }
  let vars = exprVarsCache.get(expr);
  let tag = exprTagCache.get(expr);
  if (vars === undefined || tag === undefined) {
    const s = new Set<string>();
    collectExprVars(expr, s);
    vars = [...s].sort();
    tag = JSON.stringify(expr);
    exprVarsCache.set(expr, vars);
    exprTagCache.set(expr, tag);
  }
  let key = tag;
  for (const name of vars) {
    const v = bindings.get(name);
    key += `\0${v === undefined ? "" : valKey(v)}`;
  }
  if (pureExprCache.has(key)) {
    return pureExprCache.get(key);
  }
  const computed = evalFn();
  if (pureExprCache.size >= MAX_PURE_EXPR_CACHE) {
    pureExprCache.clear();
  }
  pureExprCache.set(key, computed);
  return computed;
};
