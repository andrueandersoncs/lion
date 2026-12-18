/**
 * Pattern matching and deep one-shot linear algebraic effect handler helpers
 * for the 5-in-1 JSON S-expression evaluator.
 */
import { attenuate, err, type Outcome, ok, requireCap } from "./effect.ts";
import {
  type EffOp,
  type Env,
  type EvalComp,
  type JsonExpr,
  KernelState,
  type LazyThunk,
  parseSchemaVal,
  type RuntimeVal,
} from "./eval-context.ts";
import { decodeWire } from "./format.ts";
import { ratFromNumber, ratToString } from "./rational.ts";
import { fits, V_FALSE, V_TRUE, type Val, valEq, vRat } from "./value.ts";

export interface HandlerClause {
  readonly argVar: string;
  readonly handlerBody: JsonExpr;
  readonly resumeVar: string;
}

export type MFrame =
  | { readonly tag: "bind"; readonly f: (v: unknown) => MComp<unknown> }
  | { readonly tag: "catch"; readonly h: (e: string) => MComp<RuntimeVal> }
  | {
      readonly tag: "handle";
      readonly clauses: ReadonlyMap<string, HandlerClause>;
      readonly env: Env;
      readonly state: KernelState;
    };

export type MComp<V = RuntimeVal> =
  | { readonly tag: "done"; readonly outcome: Outcome<V, string> }
  | {
      readonly tag: "perform";
      readonly op: EffOp;
      readonly k: (reply: RuntimeVal) => MComp<V>;
    }
  | {
      readonly tag: "bind";
      readonly m: MComp<unknown>;
      readonly f: (v: unknown) => MComp<V>;
    }
  | {
      readonly tag: "catch";
      readonly m: MComp<V>;
      readonly h: (e: string) => MComp<V>;
    }
  | {
      readonly tag: "handle";
      readonly m: MComp<V>;
      readonly clauses: ReadonlyMap<string, HandlerClause>;
      readonly env: Env;
      readonly state: KernelState;
    }
  | {
      readonly tag: "reinstall";
      readonly captured: readonly MFrame[];
      readonly next: () => MComp<V>;
    }
  | { readonly tag: "thunk"; readonly run: () => MComp<V> };

export const mPure = <V>(value: V): MComp<V> => ({
  tag: "done",
  outcome: ok(value),
});

export const mDone = <V>(outcome: Outcome<V, string>): MComp<V> => ({
  tag: "done",
  outcome,
});

export const mPerform = (op: EffOp): MComp<RuntimeVal> => ({
  tag: "perform",
  op,
  k: (r) => mPure(r),
});

export const mBind = <A, B>(m: MComp<A>, f: (a: A) => MComp<B>): MComp<B> => {
  if (m.tag === "done") {
    return m.outcome.tag === "ok"
      ? f(m.outcome.value)
      : { tag: "done", outcome: m.outcome };
  }
  return {
    tag: "bind",
    m: m as MComp<unknown>,
    f: f as (v: unknown) => MComp<B>,
  };
};

const MRESUME_SYM = Symbol("lion.mResume");

type ResumeRuntimeVal = Extract<RuntimeVal, { tag: "resume" }> & {
  readonly [MRESUME_SYM]?: (reply: RuntimeVal) => MComp<RuntimeVal>;
};

export const applyResumeVal = (
  fnVal: Extract<RuntimeVal, { tag: "resume" }>,
  arg: RuntimeVal
): MComp<RuntimeVal> => {
  const tagged = (fnVal as ResumeRuntimeVal)[MRESUME_SYM];
  return tagged === undefined ? fnVal.fn(arg) : tagged(arg);
};

/** Iteratively evaluates an expression list, suspending via `mBind` only on non-done steps. */
export const evalListIter = (
  exprs: readonly JsonExpr[],
  startIdx: number,
  acc: RuntimeVal[],
  env: Env,
  state: KernelState,
  evalFn: (expr: JsonExpr, env: Env, state: KernelState) => MComp<RuntimeVal>
): MComp<readonly RuntimeVal[]> => {
  for (let idx = startIdx; idx < exprs.length; idx += 1) {
    const c = evalFn(exprs[idx] as JsonExpr, env, state);
    if (c.tag === "done") {
      if (c.outcome.tag !== "ok") {
        return mDone(c.outcome);
      }
      acc.push(c.outcome.value);
    } else {
      const nextIdx = idx + 1;
      return mBind(c, (v) => {
        acc.push(v);
        return evalListIter(exprs, nextIdx, acc, env, state, evalFn);
      });
    }
  }
  return mPure(acc);
};

/** Short-circuiting strict-boolean evaluation for `and` (stops on false) and `or` (stops on true). */
export const evalShortCircuitBool = (
  op: "and" | "or",
  exprs: readonly JsonExpr[],
  startIdx: number,
  env: Env,
  state: KernelState,
  evalFn: (expr: JsonExpr, env: Env, state: KernelState) => MComp<RuntimeVal>
): MComp<RuntimeVal> => {
  const stopOn = op === "or";
  const stopVal = stopOn ? V_TRUE : V_FALSE;
  for (let idx = startIdx; idx < exprs.length; idx += 1) {
    const c = evalFn(exprs[idx] as JsonExpr, env, state);
    if (c.tag === "done") {
      if (c.outcome.tag !== "ok") {
        return c;
      }
      const v = c.outcome.value;
      if (v.tag !== "bool") {
        return mDone(err(`${op}: expected bool, got "${v.tag}"`));
      }
      if (v.value === stopOn) {
        return mPure(stopVal);
      }
    } else {
      const nextIdx = idx + 1;
      return mBind(c, (v) => {
        if (v.tag !== "bool") {
          return mDone(err(`${op}: expected bool, got "${v.tag}"`));
        }
        return v.value === stopOn
          ? mPure(stopVal)
          : evalShortCircuitBool(op, exprs, nextIdx, env, state, evalFn);
      });
    }
  }
  return mPure(stopOn ? V_FALSE : V_TRUE);
};

/** Invokes a host binding with fail-closed capability checks, pure-state isolation, and exception safety. */
export const invokeHostVal = (
  fnVal: Extract<RuntimeVal, { tag: "host" }>,
  args: readonly RuntimeVal[],
  state: KernelState
): Outcome<RuntimeVal, string> => {
  const cap = requireCap(state.caps, fnVal.requiredCap);
  if (cap.tag !== "ok") {
    return cap;
  }
  const isPureOnly = !(
    state.caps.allowed.has("state") ||
    state.caps.allowed.has("read-db") ||
    state.caps.allowed.has("write-db")
  );
  const callState = isPureOnly
    ? new KernelState({
        caps: state.caps,
        fuel: state.fuel,
        isSpeculative: true,
      })
    : state;
  try {
    return fnVal.fn(args, callState);
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
};

/**
 * Explicit-frame CEK trampoline for deep one-shot linear algebraic effect handlers and `catch`:
 * - O(1) JS call stack across arbitrarily deep `bind`, `catch`, `handle`, and `perform`/resume steps
 * - Exact delimited continuation capture (supports non-tail `catch`, `handle`-around-`k`, and escaped `k`)
 * - Zero sentinel op names and strictly uncatchable steering signals (`wait`/`outOfFuel`/`blocked`).
 */
export const drainMComp = (
  initialComp: MComp<RuntimeVal>,
  evalFn: (expr: JsonExpr, env: Env, state: KernelState) => MComp<RuntimeVal>,
  initialFrames: MFrame[] = []
): EvalComp<RuntimeVal> => {
  const frames = initialFrames;
  let cur: MComp<unknown> = initialComp;
  while (true) {
    if (cur.tag === "thunk") {
      cur = cur.run();
      continue;
    }
    if (cur.tag === "bind") {
      frames.push({ tag: "bind", f: cur.f });
      cur = cur.m;
      continue;
    }
    if (cur.tag === "catch") {
      frames.push({
        tag: "catch",
        h: cur.h as (e: string) => MComp<RuntimeVal>,
      });
      cur = cur.m;
      continue;
    }
    if (cur.tag === "handle") {
      frames.push({
        tag: "handle",
        clauses: cur.clauses,
        env: cur.env,
        state: cur.state,
      });
      cur = cur.m;
      continue;
    }
    if (cur.tag === "reinstall") {
      for (const f of cur.captured) {
        frames.push(f);
      }
      cur = cur.next();
      continue;
    }
    if (cur.tag === "done") {
      if (frames.length === 0) {
        return {
          tag: "done",
          outcome: cur.outcome as Outcome<RuntimeVal, string>,
        };
      }
      const frame = frames.pop() as MFrame;
      if (cur.outcome.tag === "ok") {
        if (frame.tag === "bind") {
          cur = frame.f(cur.outcome.value);
        }
        continue;
      }
      if (cur.outcome.tag === "err") {
        if (frame.tag === "catch") {
          cur = frame.h(cur.outcome.error);
        }
        continue;
      }
      // Steering signals (`wait`/`outOfFuel`/`blocked`) are strictly uncatchable.
      return {
        tag: "done",
        outcome: cur.outcome as Outcome<RuntimeVal, string>,
      };
    }

    // `cur.tag === "perform"`: find the nearest enclosing matching `handle` frame.
    let hIdx = -1;
    for (let i = frames.length - 1; i >= 0; i -= 1) {
      const f = frames[i] as MFrame;
      if (f.tag === "handle" && f.clauses.has(cur.op.op)) {
        hIdx = i;
        break;
      }
    }
    if (hIdx < 0) {
      const savedFrames = frames.slice();
      const origK = cur.k as (reply: RuntimeVal) => MComp<RuntimeVal>;
      let extResumed = false;
      return {
        tag: "perform",
        op: cur.op,
        k: (reply) => {
          if (extResumed) {
            return {
              tag: "done",
              outcome: err(
                "Linearity violation: one-shot continuation resumed more than once"
              ),
            };
          }
          extResumed = true;
          return drainMComp(origK(reply), evalFn, savedFrames.slice());
        },
      };
    }

    const captured = frames.slice(hIdx);
    frames.length = hIdx;
    const handlerFrame = captured[0] as Extract<MFrame, { tag: "handle" }>;
    const cl = handlerFrame.clauses.get(cur.op.op) as HandlerClause;
    const origK = cur.k as (reply: RuntimeVal) => MComp<RuntimeVal>;
    let resumed = false;
    const resumeM = (reply: RuntimeVal): MComp<RuntimeVal> => {
      if (resumed) {
        return mDone(
          err(
            "Linearity violation: one-shot continuation resumed more than once"
          )
        );
      }
      resumed = true;
      return { tag: "reinstall", captured, next: () => origK(reply) };
    };
    const resumeVal: ResumeRuntimeVal = {
      tag: "resume",
      fn: (reply) => drainMComp(resumeM(reply), evalFn, []),
      [MRESUME_SYM]: resumeM,
    };
    const hEnv = new Map(handlerFrame.env);
    hEnv.set(cl.argVar, cur.op.arg);
    hEnv.set(cl.resumeVar, resumeVal);
    cur = {
      tag: "thunk",
      run: () => evalFn(cl.handlerBody, hEnv, handlerFrame.state),
    };
  }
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
        const s = parseSchemaVal(decodeWire(pat[1]));
        return s.tag === "ok" && fits(val, s.value);
      } catch {
        return false;
      }
    }
  }
  return false;
};
