/**
 * Pattern matching and deep one-shot linear algebraic effect handler helpers
 * for the 5-in-1 JSON S-expression evaluator.
 */
import { attenuate, compDone, err, type Outcome, ok } from "./effect.ts";
import {
  type Env,
  type EvalComp,
  type JsonExpr,
  type KernelState,
  type LazyThunk,
  parseSchemaVal,
  type RuntimeVal,
} from "./eval-context.ts";
import { ratFromNumber, ratToString } from "./rational.ts";
import { fits, type Val, valEq, valFromJson, vRat } from "./value.ts";

export interface HandlerClause {
  readonly argVar: string;
  readonly handlerBody: JsonExpr;
  readonly resumeVar: string;
}

/**
 * Deep one-shot linear algebraic effect handler over the free monad `EvalComp`:
 * - Intercepts matching `op` with strictly single-shot `resume`
 * - Transparently re-performs unmatched `op` so nested handlers compose cleanly.
 */
export const handleComp = (
  comp: EvalComp<RuntimeVal>,
  clauses: ReadonlyMap<string, HandlerClause>,
  env: Env,
  state: KernelState,
  evalFn: (expr: JsonExpr, env: Env, state: KernelState) => EvalComp<RuntimeVal>
): EvalComp<RuntimeVal> => {
  if (comp.tag === "done") {
    return comp;
  }
  const cl = clauses.get(comp.op.op);
  if (cl === undefined) {
    return {
      tag: "perform",
      op: comp.op,
      k: (reply) => handleComp(comp.k(reply), clauses, env, state, evalFn),
    };
  }
  let resumed = false;
  const oneShotResume = (reply: RuntimeVal): EvalComp<RuntimeVal> => {
    if (resumed) {
      return compDone(
        err("Linearity violation: one-shot continuation resumed more than once")
      );
    }
    resumed = true;
    return handleComp(comp.k(reply), clauses, env, state, evalFn);
  };
  const hEnv = new Map(env);
  hEnv.set(cl.argVar, comp.op.arg);
  hEnv.set(cl.resumeVar, { tag: "resume", fn: oneShotResume });
  return evalFn(cl.handlerBody, hEnv, state);
};

/**
 * Forces a `LazyThunk` under the intersection of active and creation-time capabilities
 * directly against `activeState` (preserving certs/claims/handles and speculative isolation).
 */
export const forceLazyThunk = (
  thunk: LazyThunk,
  activeState: KernelState,
  runEvalFn: (
    expr: JsonExpr,
    env: Env,
    state: KernelState
  ) => Outcome<RuntimeVal, string>
): Outcome<RuntimeVal, string> => {
  if (thunk.state.tag === "forced") {
    return ok(thunk.state.value);
  }
  if (thunk.state.tag === "forcing") {
    return err("Thunk cycle detected");
  }
  thunk.state = { tag: "forcing" };
  const prevCaps = activeState.caps;
  activeState.caps = attenuate(prevCaps, thunk.ownerCaps.allowed);
  let res: Outcome<RuntimeVal, string>;
  try {
    res = runEvalFn(thunk.body, thunk.env, activeState);
  } catch (e) {
    thunk.state = { tag: "unforced" };
    return err(e instanceof Error ? e.message : String(e));
  } finally {
    activeState.caps = prevCaps;
  }
  if (res.tag === "ok" && !activeState.isSpeculative) {
    thunk.state = { tag: "forced", value: res.value };
  } else {
    thunk.state = { tag: "unforced" };
  }
  return res;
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
        out[k] = valToExpr(fv);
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
    if (pat !== "_") {
      bindings.set(pat, val);
    }
    return true;
  }
  if (Array.isArray(pat)) {
    const head = pat[0];
    if (head === "quote" && pat.length === 2) {
      try {
        return valEq(val, valFromJson(pat[1]));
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
      return val.args.every((a, i) =>
        matchPattern(pat[i + 2] as JsonExpr, a, bindings)
      );
    }
    if (head === "list") {
      if (val.tag !== "arr" || val.items.length !== pat.length - 1) {
        return false;
      }
      return val.items.every((item, i) =>
        matchPattern(pat[i + 1] as JsonExpr, item, bindings)
      );
    }
    if (head === "fits" && pat.length === 2) {
      try {
        const s = parseSchemaVal(valFromJson(pat[1]));
        return s.tag === "ok" && fits(val, s.value);
      } catch {
        return false;
      }
    }
  }
  return false;
};
