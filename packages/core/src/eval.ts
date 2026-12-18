/**
 * Layer 5c: Unified 5-in-1 JSON S-Expression Evaluator.
 * Handles Lisp core, pattern matching, nested one-shot linear algebraic effect handlers,
 * cycle-detecting thunks, capability-gated eval, and delegates to Datalog+-, Proof Kernel,
 * TLA+ Temporal Checker, and Active Disambiguation.
 */
import {
  blocked,
  type Capability,
  err,
  type Outcome,
  requireCap,
  runLinear,
  tickFuel,
} from "./effect.ts";
import { evalLogicForm } from "./eval-logic.ts";
import {
  applyResumeVal,
  drainMComp,
  evalListIter,
  evalShortCircuitBool,
  forceLazyThunk,
  type HandlerClause,
  invokeHostVal,
  type MComp,
  matchPattern,
  mBind,
  mDone,
  mPerform,
  mPure,
  valToExpr,
} from "./eval-match.ts";
import {
  applyPrimitive,
  defaultEnv,
  type EffOp,
  type Env,
  type EvalComp,
  expectData,
  isDataVal,
  type JsonExpr,
  KernelState,
  type RuntimeVal,
} from "./eval-primitives.ts";
import { applyHigherOrderPrimitive } from "./eval-primitives-extra.ts";
import {
  evalCheckSystem,
  evalDisambiguate,
  evalProve,
  evalVerify,
} from "./eval-verify.ts";
import { decodeWire } from "./format.ts";
import { parseRational, rat, ratFromNumber } from "./rational.ts";
import {
  V_NULL,
  type Val,
  vAdt,
  vArr,
  valKey,
  vBool,
  vHole,
  vObj,
  vRat,
  vStr,
} from "./value.ts";

/* ── 1. Sequence Evaluation & Function Application ───────────────────────── */

const evalList = (
  exprs: readonly JsonExpr[],
  env: Env,
  state: KernelState
): MComp<readonly RuntimeVal[]> =>
  evalListIter(exprs, 0, [], env, state, evalMComp);

const KNOWN_CAPS = new Set<string>([
  "pure",
  "read-db",
  "write-db",
  "state",
  "eval",
  "prove",
  "clock",
]);

const applyVal = (
  fnVal: RuntimeVal,
  args: readonly RuntimeVal[],
  state: KernelState
): MComp<RuntimeVal> => {
  const fuel = tickFuel(state.fuel);
  if (fuel.tag !== "ok") {
    return mDone(fuel);
  }
  if (fnVal.tag === "prim") {
    const ho = applyHigherOrderPrimitive(fnVal.name, args, state, applyVal);
    return ho ?? applyPrimitive(fnVal.name, args, state);
  }
  if (fnVal.tag === "host") {
    return mDone(invokeHostVal(fnVal, args, state));
  }
  if (fnVal.tag === "resume") {
    return applyResumeVal(fnVal, args[0] ?? V_NULL);
  }
  if (fnVal.tag === "closure") {
    const { params, body, env, name } = fnVal.closure;
    if (args.length !== params.length) {
      return mDone(
        err(`Arity mismatch: expected ${params.length}, got ${args.length}`)
      );
    }
    const nextEnv = new Map(env);
    if (name !== undefined) {
      nextEnv.set(name, fnVal);
    }
    for (let i = 0; i < params.length; i++) {
      nextEnv.set(params[i] as string, args[i] as RuntimeVal);
    }
    return { tag: "thunk", run: () => evalMComp(body, nextEnv, state) };
  }
  return mDone(err(`Cannot apply value of kind "${fnVal.tag}"`));
};

/* ── 2. Core Effectful S-Expression Evaluator (`evalMComp` / `evalComp`) ── */

const evalMComp = (
  expr: JsonExpr,
  env: Env,
  state: KernelState
): MComp<RuntimeVal> => {
  const fuel = tickFuel(state.fuel);
  if (fuel.tag !== "ok") {
    return mDone(fuel);
  }
  if (expr === null) {
    return mPure(V_NULL);
  }
  if (typeof expr === "boolean") {
    return mPure(vBool(expr));
  }
  if (typeof expr === "number") {
    try {
      return mPure(vRat(ratFromNumber(expr)));
    } catch (e) {
      return mDone(err(String(e)));
    }
  }
  if (typeof expr === "string") {
    const found = env.get(expr);
    return found === undefined
      ? mDone(err(`Unbound symbol "${expr}"`))
      : mPure(found);
  }
  if (!Array.isArray(expr)) {
    const entries = Object.entries(expr);
    return mBind(
      evalList(
        entries.map(([, v]) => v),
        env,
        state
      ),
      (vals) => {
        const fields: [string, Val][] = [];
        for (let i = 0; i < entries.length; i++) {
          const d = expectData(vals[i] as RuntimeVal, "object-field");
          if (d.tag !== "ok") {
            return mDone(d);
          }
          fields.push([(entries[i] as [string, JsonExpr])[0], d.value]);
        }
        return mPure(vObj(fields));
      }
    );
  }
  if (expr.length === 0) {
    return mPure(vArr([]));
  }

  const head = expr[0];
  if (typeof head === "string" && !env.has(head)) {
    const logicHandled = evalLogicForm(head, expr, env, state, {
      evalComp: evalMComp,
      evalList,
      runEval,
    });
    if (logicHandled !== undefined) {
      return logicHandled;
    }

    switch (head) {
      case "quote":
        if (expr.length !== 2) {
          return mDone(err("quote: expected 1 argument"));
        }
        try {
          return mPure(decodeWire(expr[1]));
        } catch (e) {
          return mDone(err(e instanceof Error ? e.message : String(e)));
        }

      case "rat": {
        const a = expr[1];
        const b = expr[2];
        try {
          if (typeof a === "string" && b === undefined) {
            return mPure(vRat(parseRational(a)));
          }
          const num =
            typeof a === "string"
              ? BigInt(a)
              : typeof a === "number"
                ? BigInt(a)
                : undefined;
          const den =
            b === undefined
              ? 1n
              : typeof b === "string"
                ? BigInt(b)
                : typeof b === "number"
                  ? BigInt(b)
                  : undefined;
          if (num === undefined || den === undefined) {
            return mDone(err("rat: expected integer num and optional den"));
          }
          return mPure(vRat(rat(num, den)));
        } catch (e) {
          return mDone(err(String(e)));
        }
      }

      case "adt": {
        if (typeof expr[1] !== "string") {
          return mDone(err("adt: expected constructor string"));
        }
        const ctor = expr[1];
        return mBind(evalList(expr.slice(2), env, state), (vals) => {
          const data: Val[] = [];
          for (const v of vals) {
            const d = expectData(v, "adt");
            if (d.tag !== "ok") {
              return mDone(d);
            }
            data.push(d.value);
          }
          return mPure(vAdt(ctor, data));
        });
      }

      case "hole":
        return typeof expr[1] === "string"
          ? mPure(vHole(expr[1]))
          : mDone(err("hole: expected label string"));

      case "begin": {
        if (expr.length <= 1) {
          return mPure(V_NULL);
        }
        const runSeq = (startIdx: number): MComp<RuntimeVal> => {
          for (let i = startIdx; i < expr.length; i += 1) {
            const cur = evalMComp(expr[i] as JsonExpr, env, state);
            if (i === expr.length - 1) {
              return cur;
            }
            if (cur.tag === "done") {
              if (cur.outcome.tag !== "ok") {
                return cur;
              }
            } else {
              const nextIdx = i + 1;
              return mBind(cur, () => runSeq(nextIdx));
            }
          }
          return mPure(V_NULL);
        };
        return runSeq(1);
      }

      case "let": {
        const bindings = expr[1];
        const body = expr[2];
        if (!Array.isArray(bindings) || body === undefined) {
          return mDone(err('let: expected ["let", [[name, expr], ...], body]'));
        }
        const stepBind = (
          startIdx: number,
          startEnv: Env
        ): MComp<RuntimeVal> => {
          let curEnv = startEnv;
          for (let idx = startIdx; idx < bindings.length; idx += 1) {
            const pair = bindings[idx];
            if (
              !Array.isArray(pair) ||
              typeof pair[0] !== "string" ||
              pair.length !== 2
            ) {
              return mDone(err("let: each binding must be [name, expr]"));
            }
            const bName = pair[0];
            const isFnLit =
              !curEnv.has("fn") &&
              Array.isArray(pair[1]) &&
              pair[1][0] === "fn";
            const rhs = evalMComp(pair[1] as JsonExpr, curEnv, state);
            const bindVal = (val: RuntimeVal): Map<string, RuntimeVal> => {
              const nextEnv = new Map(curEnv);
              nextEnv.set(
                bName,
                val.tag === "closure" && isFnLit
                  ? { tag: "closure", closure: { ...val.closure, name: bName } }
                  : val
              );
              return nextEnv;
            };
            if (rhs.tag === "done") {
              if (rhs.outcome.tag !== "ok") {
                return rhs;
              }
              curEnv = bindVal(rhs.outcome.value);
            } else {
              const nextIdx = idx + 1;
              return mBind(rhs, (val) => stepBind(nextIdx, bindVal(val)));
            }
          }
          return evalMComp(body, curEnv, state);
        };
        return stepBind(0, env);
      }

      case "fn": {
        const params = expr[1];
        const body = expr[2];
        if (
          !(
            Array.isArray(params) && params.every((p) => typeof p === "string")
          ) ||
          body === undefined
        ) {
          return mDone(err('fn: expected ["fn", [paramNames...], body]'));
        }
        return mPure({ tag: "closure", closure: { params, body, env } });
      }

      case "if":
        if (expr.length !== 4) {
          return mDone(err('if: expected ["if", cond, then, else]'));
        }
        return mBind(evalMComp(expr[1] as JsonExpr, env, state), (cond) =>
          cond.tag === "bool"
            ? evalMComp(
                (cond.value ? expr[2] : expr[3]) as JsonExpr,
                env,
                state
              )
            : mDone(err(`if: condition must be bool, got "${cond.tag}"`))
        );

      case "and":
      case "or":
        return evalShortCircuitBool(head, expr, 1, env, state, evalMComp);

      case "match":
        if (expr.length < 3) {
          return mDone(err("match: expected scrutinee and branches"));
        }
        return mBind(evalMComp(expr[1] as JsonExpr, env, state), (scrut) => {
          const d = expectData(scrut, "match");
          if (d.tag !== "ok") {
            return mDone(d);
          }
          for (let i = 2; i < expr.length; i++) {
            const branch = expr[i];
            if (!Array.isArray(branch) || branch.length !== 2) {
              return mDone(err("match: branch must be [pattern, body]"));
            }
            const bindings = new Map<string, RuntimeVal>();
            if (matchPattern(branch[0] as JsonExpr, d.value, bindings)) {
              const nextEnv = new Map(env);
              for (const [k, v] of bindings) {
                nextEnv.set(k, v);
              }
              return evalMComp(branch[1] as JsonExpr, nextEnv, state);
            }
          }
          return mDone(err("match: non-exhaustive pattern match"));
        });

      case "perform": {
        if (typeof expr[1] !== "string" || expr.length !== 3) {
          return mDone(err('perform: expected ["perform", opName, arg]'));
        }
        const opName = expr[1];
        if (KNOWN_CAPS.has(opName)) {
          const cap = requireCap(state.caps, opName as Capability);
          if (cap.tag !== "ok") {
            return mDone(cap);
          }
        }
        return mBind(evalMComp(expr[2] as JsonExpr, env, state), (argVal) => {
          const d = expectData(argVal, "perform");
          if (d.tag !== "ok") {
            return mDone(d);
          }
          return mPerform({
            op: opName,
            arg: d.value,
          });
        });
      }

      case "handle": {
        const bodyExpr = expr[1];
        const clauses = expr[2];
        if (bodyExpr === undefined || !Array.isArray(clauses)) {
          return mDone(
            err(
              'handle: expected ["handle", body, [[op, argVar, kVar, body], ...]]'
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
            return mDone(
              err("handle: clause must be [op, argVar, resumeVar, body]")
            );
          }
          clauseMap.set(c[0], {
            argVar: c[1],
            resumeVar: c[2],
            handlerBody: c[3] as JsonExpr,
          });
        }
        return {
          tag: "handle",
          m: { tag: "thunk", run: () => evalMComp(bodyExpr, env, state) },
          clauses: clauseMap,
          env,
          state,
        };
      }

      case "raise":
        return mBind(
          evalMComp((expr[1] ?? null) as JsonExpr, env, state),
          (v) =>
            mDone(
              err(
                v.tag === "str"
                  ? v.value
                  : isDataVal(v)
                    ? valKey(v)
                    : `<${v.tag}>`
              )
            )
        );

      case "catch": {
        if (expr.length !== 4 || typeof expr[2] !== "string") {
          return mDone(err('catch: expected ["catch", body, errVar, handler]'));
        }
        const errVar = expr[2];
        const handlerExpr = expr[3] as JsonExpr;
        return {
          tag: "catch",
          m: {
            tag: "thunk",
            run: () => evalMComp(expr[1] as JsonExpr, env, state),
          },
          h: (e) => {
            const nextEnv = new Map(env);
            nextEnv.set(errVar, vStr(e));
            return evalMComp(handlerExpr, nextEnv, state);
          },
        };
      }

      case "delay":
        return expr.length === 2
          ? mPure({
              tag: "thunk",
              thunk: {
                body: expr[1] as JsonExpr,
                env,
                ownerCaps: state.caps,
                state: { tag: "unforced" },
              },
            })
          : mDone(err("delay: expected 1 expression"));

      case "force":
        return mBind(
          evalMComp((expr[1] ?? null) as JsonExpr, env, state),
          (v) =>
            v.tag === "thunk"
              ? mDone(forceLazyThunk(v.thunk, state, runEval))
              : mDone(err(`force: expected thunk, got "${v.tag}"`))
        );

      case "eval": {
        const cap = requireCap(state.caps, "eval");
        if (cap.tag !== "ok") {
          return mDone(cap);
        }
        return mBind(
          evalMComp((expr[1] ?? null) as JsonExpr, env, state),
          (codeVal) => {
            const d = expectData(codeVal, "eval");
            return d.tag === "ok"
              ? evalMComp(valToExpr(d.value), env, state)
              : mDone(d);
          }
        );
      }

      case "prove":
      case "verify":
      case "check-system":
      case "disambiguate": {
        const cap = requireCap(state.caps, "prove");
        if (cap.tag !== "ok") {
          return mDone(cap);
        }
        return mBind(
          evalMComp((expr[1] ?? null) as JsonExpr, env, state),
          (v) => {
            const d = expectData(v, head);
            if (d.tag !== "ok") {
              return mDone(d);
            }
            if (head === "prove") {
              return mDone(evalProve(d.value, state));
            }
            if (head === "verify") {
              return mDone(evalVerify(d.value, state));
            }
            if (head === "check-system") {
              return mDone(evalCheckSystem(d.value, state));
            }
            return mDone(evalDisambiguate(d.value));
          }
        );
      }

      default:
        break;
    }
  }

  return mBind(evalMComp(expr[0] as JsonExpr, env, state), (fnVal) =>
    mBind(evalList(expr.slice(1), env, state), (argVals) =>
      applyVal(fnVal, argVals, state)
    )
  );
};

export const evalComp = (
  expr: JsonExpr,
  env: Env,
  state: KernelState
): EvalComp<RuntimeVal> => drainMComp(evalMComp(expr, env, state), evalMComp);

/** Evaluates a JSON S-expression to a 5-way `Outcome<RuntimeVal, string>`. */
export const runEval = (
  expr: JsonExpr,
  env: Env = defaultEnv(),
  state: KernelState = new KernelState()
): Outcome<RuntimeVal, string> =>
  runLinear<EffOp, RuntimeVal, undefined, RuntimeVal, string>(
    evalComp(expr, env, state),
    {
      onOp: (op, s) => ({
        tag: "abort",
        outcome: blocked(`unhandled:${op.op}`),
        state: s,
      }),
    },
    undefined,
    state.fuel
  ).outcome;
