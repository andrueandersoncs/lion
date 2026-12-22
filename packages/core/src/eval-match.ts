/**
 * Deep one-shot linear algebraic effect handler trampoline (with optional return
 * clause and O(1)-stack effectful thunks) for the 5-in-1 JSON S-expression evaluator.
 */
import {
  attenuate,
  blocked,
  type Capability,
  type CapInterface,
  err,
  type Outcome,
  ok,
  requireCap,
} from "./effect.ts";
import {
  type EffOp,
  type Env,
  type EvalComp,
  getStateNormVal,
  isDataVal,
  type JsonExpr,
  KernelState,
  type LazyThunk,
  type RuntimeVal,
  setStateNormVal,
} from "./eval-context.ts";
import { V_FALSE, V_TRUE } from "./value.ts";

export {
  evalLetRec,
  evalMatchArms,
  matchPattern,
  setOwnProp,
  valToExpr,
} from "./eval-pattern.ts";

export interface HandlerClause {
  readonly argVar: string;
  readonly handlerBody: JsonExpr;
  readonly resumeVar: string;
}

export interface HandleReturnClause {
  readonly body: JsonExpr;
  readonly retVar: string;
}

export type MFrame =
  | { readonly tag: "bind"; readonly f: (v: unknown) => MComp<unknown> }
  | { readonly tag: "catch"; readonly h: (e: string) => MComp<RuntimeVal> }
  | {
      readonly tag: "handle";
      readonly clauses: ReadonlyMap<string, HandlerClause>;
      readonly env: Env;
      readonly ownerCaps: CapInterface;
      readonly returnClause?: HandleReturnClause;
    }
  | {
      readonly tag: "thunk_exit";
      readonly alreadyForced?: boolean;
      readonly ownerCaps: CapInterface;
      readonly prevCaps: CapInterface;
      readonly thunk?: LazyThunk;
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
      readonly returnClause?: HandleReturnClause;
    }
  | {
      readonly tag: "force_thunk";
      readonly thunk: LazyThunk;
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

/** Checks `cap` before evaluating `mkComp()` and re-checks at time-of-use inside `mBind` (prevents TOCTOU). */
export const mBindCap = <A, B>(
  state: KernelState,
  cap: Capability,
  mkComp: () => MComp<A>,
  f: (a: A) => MComp<B>
): MComp<B> => {
  const pre = requireCap(state.caps, cap);
  return pre.tag === "ok"
    ? mBind(mkComp(), (a) => {
        const use = requireCap(state.caps, cap);
        return use.tag === "ok" ? f(a) : mDone(use);
      })
    : mDone(pre);
};

const LINEARITY_ERR =
  "Linearity violation: one-shot continuation resumed more than once";

const MRESUME_SYM = Symbol("lion.mResume");

type ResumeRuntimeVal = Extract<RuntimeVal, { tag: "resume" }> & {
  readonly [MRESUME_SYM]?: {
    readonly fn: (reply: RuntimeVal) => MComp<RuntimeVal>;
    readonly owner: KernelState;
  };
};

export const applyResumeVal = (
  fnVal: Extract<RuntimeVal, { tag: "resume" }>,
  arg: RuntimeVal,
  state: KernelState
): MComp<RuntimeVal> => {
  const tagged = (fnVal as ResumeRuntimeVal)[MRESUME_SYM];
  return tagged?.owner === state ? tagged.fn(arg) : mDone(blocked("pure"));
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
  if (callState !== state) {
    setStateNormVal(callState, getStateNormVal(state));
  }
  try {
    return fnVal.fn(args, callState);
  } catch (e) {
    return err(e instanceof Error ? e.message : String(e));
  }
};

/** Restores capabilities and reverts forcing thunks when unwinding frames (steering or handler suspension). */
const unwindThunkFrames = (
  slice: readonly MFrame[],
  state: KernelState
): void => {
  for (let i = slice.length - 1; i >= 0; i -= 1) {
    const f = slice[i] as MFrame;
    if (f.tag === "thunk_exit") {
      state.caps = f.prevCaps;
      if (f.thunk && !f.alreadyForced && f.thunk.state.tag === "forcing") {
        f.thunk.state = { tag: "unforced" };
      }
    }
  }
};

/**
 * Forces a `LazyThunk` directly inside the O(1)-stack Single-State CEK trampoline:
 * - Preserves monotonic capability attenuation (`active ∩ ownerCaps`) and speculative isolation.
 * - Supports deep thunk chains without JS call-stack overflow.
 * - Allows delayed thunks to `perform` algebraic effects caught by outer `handle`rs.
 */
export const forceLazyThunk = (thunk: LazyThunk): MComp<RuntimeVal> => ({
  tag: "force_thunk",
  thunk,
});

/** Evaluates `["handle", body, [[op, argVar, kVar, body], ...], [retVar, retBody]?]`. */
export const evalHandleForm = (
  expr: readonly JsonExpr[],
  env: Env,
  state: KernelState,
  evalFn: (expr: JsonExpr, env: Env, state: KernelState) => MComp<RuntimeVal>
): MComp<RuntimeVal> => {
  const [bodyExpr, clauses, retSpec] = [expr[1], expr[2], expr[3]];
  if (bodyExpr === undefined || !Array.isArray(clauses) || expr.length > 4) {
    return mDone(
      err(
        'handle: expected ["handle", body, [[op, argVar, kVar, body], ...], [retVar, retBody]?]'
      )
    );
  }
  const clauseMap = new Map<string, HandlerClause>();
  for (const c of clauses) {
    if (
      !Array.isArray(c) ||
      c.length !== 4 ||
      typeof c[0] !== "string" ||
      typeof c[1] !== "string" ||
      typeof c[2] !== "string"
    ) {
      return mDone(err("handle: clause must be [op, argVar, resumeVar, body]"));
    }
    clauseMap.set(c[0], {
      argVar: c[1],
      resumeVar: c[2],
      handlerBody: c[3] as JsonExpr,
    });
  }
  let returnClause: HandleReturnClause | undefined;
  if (retSpec !== undefined) {
    if (
      !Array.isArray(retSpec) ||
      retSpec.length !== 2 ||
      typeof retSpec[0] !== "string"
    ) {
      return mDone(err("handle: return clause must be [retVar, retBody]"));
    }
    returnClause = { retVar: retSpec[0], body: retSpec[1] as JsonExpr };
  }
  return {
    tag: "handle",
    m: { tag: "thunk", run: () => evalFn(bodyExpr, env, state) },
    clauses: clauseMap,
    env,
    ...(returnClause === undefined ? {} : { returnClause }),
  };
};

/**
 * Explicit-frame Single-State CEK trampoline for deep one-shot linear algebraic effect handlers,
 * `catch`, and O(1)-stack capability-attenuated lazy thunks (`CapCek.lean`).
 */
export const drainMComp = (
  initialComp: MComp<RuntimeVal>,
  state: KernelState,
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
        ownerCaps: state.caps,
        ...(cur.returnClause === undefined
          ? {}
          : { returnClause: cur.returnClause }),
      });
      cur = cur.m;
      continue;
    }
    if (cur.tag === "force_thunk") {
      if (cur.thunk.state.tag === "forced") {
        const fv = cur.thunk.state.value;
        const nv = getStateNormVal(state);
        cur = nv && isDataVal(fv) ? mDone(nv(fv)) : mPure(fv);
        continue;
      }
      if (cur.thunk.state.tag === "forcing") {
        cur = mDone(err("Thunk cycle detected"));
        continue;
      }
      cur.thunk.state = { tag: "forcing" };
      const prevCaps = state.caps;
      state.caps = attenuate(prevCaps, cur.thunk.ownerCaps.allowed);
      frames.push({
        tag: "thunk_exit",
        ownerCaps: cur.thunk.ownerCaps,
        prevCaps,
        thunk: cur.thunk,
      });
      cur = evalFn(cur.thunk.body, cur.thunk.env, state);
      continue;
    }
    if (cur.tag === "reinstall") {
      const pushedBase = frames.length;
      let cycleHit = false;
      const reentered: Extract<MFrame, { tag: "thunk_exit" }>[] = [];
      for (const f of cur.captured) {
        if (f.tag === "thunk_exit") {
          if (f.thunk?.state.tag === "forcing") {
            cycleHit = true;
            break;
          }
          const savedCaps = state.caps;
          const alreadyForced = f.thunk?.state.tag === "forced";
          if (f.thunk && !alreadyForced) {
            f.thunk.state = { tag: "forcing" };
          }
          state.caps = attenuate(savedCaps, f.ownerCaps.allowed);
          const nextFrame: Extract<MFrame, { tag: "thunk_exit" }> = {
            tag: "thunk_exit",
            ...(alreadyForced ? { alreadyForced } : {}),
            ownerCaps: f.ownerCaps,
            prevCaps: savedCaps,
            ...(f.thunk ? { thunk: f.thunk } : {}),
          };
          reentered.push(nextFrame);
          frames.push(nextFrame);
        } else if (f.tag === "handle") {
          frames.push({
            ...f,
            ownerCaps: attenuate(f.ownerCaps, state.caps.allowed),
          });
        } else {
          frames.push(f);
        }
      }
      if (cycleHit) {
        unwindThunkFrames(reentered, state);
        frames.length = pushedBase;
        cur = mDone(err("Thunk cycle detected"));
        continue;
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
        } else if (frame.tag === "handle" && frame.returnClause !== undefined) {
          const rEnv = new Map(frame.env);
          rEnv.set(frame.returnClause.retVar, cur.outcome.value as RuntimeVal);
          cur = evalFn(frame.returnClause.body, rEnv, state);
        } else if (frame.tag === "thunk_exit") {
          state.caps = frame.prevCaps;
          if (frame.thunk && !frame.alreadyForced) {
            if (state.isSpeculative) {
              frame.thunk.state = { tag: "unforced" };
            } else if (frame.thunk.state.tag === "forcing") {
              frame.thunk.state = {
                tag: "forced",
                value: cur.outcome.value as RuntimeVal,
              };
            }
          }
        }
        continue;
      }
      if (cur.outcome.tag === "err") {
        if (frame.tag === "thunk_exit") {
          unwindThunkFrames([frame], state);
        } else if (frame.tag === "catch") {
          cur = frame.h(cur.outcome.error);
        }
        continue;
      }
      // Steering signals (`wait`/`outOfFuel`/`blocked`) are strictly uncatchable.
      unwindThunkFrames([frame], state);
      unwindThunkFrames(frames, state);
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
      const rawSaved = frames.slice();
      unwindThunkFrames(rawSaved, state);
      const rootCaps = state.caps;
      const savedFrames: readonly MFrame[] = [
        { tag: "thunk_exit", ownerCaps: rootCaps, prevCaps: rootCaps },
        ...rawSaved,
      ];
      const origK = cur.k as (reply: RuntimeVal) => MComp<RuntimeVal>;
      let extResumed = false;
      return {
        tag: "perform",
        op: cur.op,
        k: (reply) => {
          if (extResumed) {
            return { tag: "done", outcome: err(LINEARITY_ERR) };
          }
          extResumed = true;
          return drainMComp(
            {
              tag: "reinstall",
              captured: savedFrames,
              next: () => origK(reply),
            },
            state,
            evalFn
          );
        },
      };
    }

    const rawCaptured = frames.slice(hIdx);
    frames.length = hIdx;
    unwindThunkFrames(rawCaptured, state);
    const handlerFrame = rawCaptured[0] as Extract<MFrame, { tag: "handle" }>;
    const captured: readonly MFrame[] = [
      {
        tag: "thunk_exit",
        ownerCaps: handlerFrame.ownerCaps,
        prevCaps: handlerFrame.ownerCaps,
      },
      ...rawCaptured,
    ];
    const cl = handlerFrame.clauses.get(cur.op.op) as HandlerClause;
    const origK = cur.k as (reply: RuntimeVal) => MComp<RuntimeVal>;
    let resumed = false;
    const resumeM = (reply: RuntimeVal): MComp<RuntimeVal> => {
      if (resumed) {
        return mDone(err(LINEARITY_ERR));
      }
      resumed = true;
      return { tag: "reinstall", captured, next: () => origK(reply) };
    };
    const resumeVal: ResumeRuntimeVal = {
      tag: "resume",
      [MRESUME_SYM]: { fn: resumeM, owner: state },
    };
    const hEnv = new Map(handlerFrame.env);
    hEnv.set(cl.argVar, cur.op.arg);
    hEnv.set(cl.resumeVar, resumeVal);
    cur = { tag: "thunk", run: () => evalFn(cl.handlerBody, hEnv, state) };
  }
};
