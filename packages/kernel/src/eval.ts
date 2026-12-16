/**
 * Layer 5c: Unified 5-in-1 JSON S-Expression Evaluator.
 * Handles Lisp core, pattern matching, nested one-shot linear algebraic effect handlers,
 * cycle-detecting thunks, capability-gated eval, and delegates to Datalog+-, Proof Kernel,
 * TLA+ Temporal Checker, and Active Disambiguation.
 */
import {
  blocked,
  type Capability,
  compBind,
  compCatch,
  compDone,
  compPerform,
  compPure,
  err,
  type Outcome,
  requireCap,
  runLinear,
  tickFuel,
} from "./effect.ts";
import { evalLogicForm } from "./eval-logic.ts";
import {
  forceLazyThunk,
  type HandlerClause,
  handleComp,
  matchPattern,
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
import {
  evalCheckSystem,
  evalDisambiguate,
  evalProve,
  evalVerify,
} from "./eval-verify.ts";
import { parseRational, rat, ratFromNumber } from "./rational.ts";
import {
  V_NULL,
  type Val,
  vAdt,
  vArr,
  valFromJson,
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
): EvalComp<readonly RuntimeVal[]> => {
  const step = (
    idx: number,
    acc: RuntimeVal[]
  ): EvalComp<readonly RuntimeVal[]> => {
    if (idx >= exprs.length) {
      return compPure(acc);
    }
    return compBind(evalComp(exprs[idx] as JsonExpr, env, state), (v) =>
      step(idx + 1, [...acc, v])
    );
  };
  return step(0, []);
};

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
): EvalComp<RuntimeVal> => {
  const fuel = tickFuel(state.fuel);
  if (fuel.tag !== "ok") {
    return compDone(fuel);
  }
  if (fnVal.tag === "prim") {
    return applyPrimitive(fnVal.name, args, state);
  }
  if (fnVal.tag === "resume") {
    return fnVal.fn(args[0] ?? V_NULL);
  }
  if (fnVal.tag === "closure") {
    const { params, body, env, name } = fnVal.closure;
    if (args.length !== params.length) {
      return compDone(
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
    return evalComp(body, nextEnv, state);
  }
  return compDone(err(`Cannot apply value of kind "${fnVal.tag}"`));
};

/* ── 2. Core Effectful S-Expression Evaluator (`evalComp`) ─────────────── */

export const evalComp = (
  expr: JsonExpr,
  env: Env,
  state: KernelState
): EvalComp<RuntimeVal> => {
  const fuel = tickFuel(state.fuel);
  if (fuel.tag !== "ok") {
    return compDone(fuel);
  }
  if (expr === null) {
    return compPure(V_NULL);
  }
  if (typeof expr === "boolean") {
    return compPure(vBool(expr));
  }
  if (typeof expr === "number") {
    try {
      return compPure(vRat(ratFromNumber(expr)));
    } catch (e) {
      return compDone(err(String(e)));
    }
  }
  if (typeof expr === "string") {
    const found = env.get(expr);
    return found === undefined
      ? compDone(err(`Unbound symbol "${expr}"`))
      : compPure(found);
  }
  if (!Array.isArray(expr)) {
    const entries = Object.entries(expr);
    return compBind(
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
            return compDone(d);
          }
          fields.push([(entries[i] as [string, JsonExpr])[0], d.value]);
        }
        return compPure(vObj(fields));
      }
    );
  }
  if (expr.length === 0) {
    return compPure(vArr([]));
  }

  const head = expr[0];
  if (typeof head === "string" && !env.has(head)) {
    const logicHandled = evalLogicForm(head, expr, env, state, {
      evalComp,
      evalList,
      runEval,
    });
    if (logicHandled !== undefined) {
      return logicHandled;
    }

    switch (head) {
      case "quote":
        if (expr.length !== 2) {
          return compDone(err("quote: expected 1 argument"));
        }
        try {
          return compPure(valFromJson(expr[1]));
        } catch (e) {
          return compDone(err(e instanceof Error ? e.message : String(e)));
        }

      case "rat": {
        const a = expr[1];
        const b = expr[2];
        try {
          if (typeof a === "string" && b === undefined) {
            return compPure(vRat(parseRational(a)));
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
            return compDone(err("rat: expected integer num and optional den"));
          }
          return compPure(vRat(rat(num, den)));
        } catch (e) {
          return compDone(err(String(e)));
        }
      }

      case "adt": {
        if (typeof expr[1] !== "string") {
          return compDone(err("adt: expected constructor string"));
        }
        const ctor = expr[1];
        return compBind(evalList(expr.slice(2), env, state), (vals) => {
          const data: Val[] = [];
          for (const v of vals) {
            const d = expectData(v, "adt");
            if (d.tag !== "ok") {
              return compDone(d);
            }
            data.push(d.value);
          }
          return compPure(vAdt(ctor, data));
        });
      }

      case "hole":
        return typeof expr[1] === "string"
          ? compPure(vHole(expr[1]))
          : compDone(err("hole: expected label string"));

      case "begin": {
        if (expr.length <= 1) {
          return compPure(V_NULL);
        }
        const runSeq = (i: number): EvalComp<RuntimeVal> => {
          const cur = evalComp(expr[i] as JsonExpr, env, state);
          return i === expr.length - 1
            ? cur
            : compBind(cur, () => runSeq(i + 1));
        };
        return runSeq(1);
      }

      case "let": {
        const bindings = expr[1];
        const body = expr[2];
        if (!Array.isArray(bindings) || body === undefined) {
          return compDone(
            err('let: expected ["let", [[name, expr], ...], body]')
          );
        }
        const stepBind = (idx: number, curEnv: Env): EvalComp<RuntimeVal> => {
          if (idx >= bindings.length) {
            return evalComp(body, curEnv, state);
          }
          const pair = bindings[idx];
          if (
            !Array.isArray(pair) ||
            typeof pair[0] !== "string" ||
            pair.length !== 2
          ) {
            return compDone(err("let: each binding must be [name, expr]"));
          }
          const bName = pair[0];
          const isFnLit = Array.isArray(pair[1]) && pair[1][0] === "fn";
          return compBind(
            evalComp(pair[1] as JsonExpr, curEnv, state),
            (val) => {
              const nextEnv = new Map(curEnv);
              nextEnv.set(
                bName,
                val.tag === "closure" && isFnLit
                  ? { tag: "closure", closure: { ...val.closure, name: bName } }
                  : val
              );
              return stepBind(idx + 1, nextEnv);
            }
          );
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
          return compDone(err('fn: expected ["fn", [paramNames...], body]'));
        }
        return compPure({ tag: "closure", closure: { params, body, env } });
      }

      case "if":
        if (expr.length !== 4) {
          return compDone(err('if: expected ["if", cond, then, else]'));
        }
        return compBind(evalComp(expr[1] as JsonExpr, env, state), (cond) =>
          cond.tag === "bool"
            ? evalComp((cond.value ? expr[2] : expr[3]) as JsonExpr, env, state)
            : compDone(err(`if: condition must be bool, got "${cond.tag}"`))
        );

      case "match":
        if (expr.length < 3) {
          return compDone(err("match: expected scrutinee and branches"));
        }
        return compBind(evalComp(expr[1] as JsonExpr, env, state), (scrut) => {
          const d = expectData(scrut, "match");
          if (d.tag !== "ok") {
            return compDone(d);
          }
          for (let i = 2; i < expr.length; i++) {
            const branch = expr[i];
            if (!Array.isArray(branch) || branch.length !== 2) {
              return compDone(err("match: branch must be [pattern, body]"));
            }
            const bindings = new Map<string, RuntimeVal>();
            if (matchPattern(branch[0] as JsonExpr, d.value, bindings)) {
              const nextEnv = new Map(env);
              for (const [k, v] of bindings) {
                nextEnv.set(k, v);
              }
              return evalComp(branch[1] as JsonExpr, nextEnv, state);
            }
          }
          return compDone(err("match: non-exhaustive pattern match"));
        });

      case "perform": {
        if (typeof expr[1] !== "string" || expr.length !== 3) {
          return compDone(err('perform: expected ["perform", opName, arg]'));
        }
        const opName = expr[1];
        if (KNOWN_CAPS.has(opName)) {
          const cap = requireCap(state.caps, opName as Capability);
          if (cap.tag !== "ok") {
            return compDone(cap);
          }
        }
        return compBind(evalComp(expr[2] as JsonExpr, env, state), (argVal) => {
          const d = expectData(argVal, "perform");
          if (d.tag !== "ok") {
            return compDone(d);
          }
          return compPerform<EffOp, RuntimeVal, string>({
            op: opName,
            arg: d.value,
          });
        });
      }

      case "handle": {
        const bodyExpr = expr[1];
        const clauses = expr[2];
        if (bodyExpr === undefined || !Array.isArray(clauses)) {
          return compDone(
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
            return compDone(
              err("handle: clause must be [op, argVar, resumeVar, body]")
            );
          }
          clauseMap.set(c[0], {
            argVar: c[1],
            resumeVar: c[2],
            handlerBody: c[3] as JsonExpr,
          });
        }
        return handleComp(
          evalComp(bodyExpr, env, state),
          clauseMap,
          env,
          state,
          evalComp
        );
      }

      case "raise":
        return compBind(
          evalComp((expr[1] ?? null) as JsonExpr, env, state),
          (v) =>
            compDone(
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
          return compDone(
            err('catch: expected ["catch", body, errVar, handler]')
          );
        }
        const errVar = expr[2];
        const handlerExpr = expr[3] as JsonExpr;
        return compCatch(evalComp(expr[1] as JsonExpr, env, state), (e) => {
          const nextEnv = new Map(env);
          nextEnv.set(errVar, vStr(e));
          return evalComp(handlerExpr, nextEnv, state);
        });
      }

      case "delay":
        return expr.length === 2
          ? compPure({
              tag: "thunk",
              thunk: {
                body: expr[1] as JsonExpr,
                env,
                ownerCaps: state.caps,
                state: { tag: "unforced" },
              },
            })
          : compDone(err("delay: expected 1 expression"));

      case "force":
        return compBind(
          evalComp((expr[1] ?? null) as JsonExpr, env, state),
          (v) =>
            v.tag === "thunk"
              ? compDone(forceLazyThunk(v.thunk, state, runEval))
              : compDone(err(`force: expected thunk, got "${v.tag}"`))
        );

      case "eval": {
        const cap = requireCap(state.caps, "eval");
        if (cap.tag !== "ok") {
          return compDone(cap);
        }
        return compBind(
          evalComp((expr[1] ?? null) as JsonExpr, env, state),
          (codeVal) => {
            const d = expectData(codeVal, "eval");
            return d.tag === "ok"
              ? evalComp(valToExpr(d.value), env, state)
              : compDone(d);
          }
        );
      }

      case "prove":
      case "verify":
      case "check-system":
      case "disambiguate": {
        const cap = requireCap(state.caps, "prove");
        if (cap.tag !== "ok") {
          return compDone(cap);
        }
        return compBind(
          evalComp((expr[1] ?? null) as JsonExpr, env, state),
          (v) => {
            const d = expectData(v, head);
            if (d.tag !== "ok") {
              return compDone(d);
            }
            if (head === "prove") {
              return compDone(evalProve(d.value, state));
            }
            if (head === "verify") {
              return compDone(evalVerify(d.value, state));
            }
            if (head === "check-system") {
              return compDone(evalCheckSystem(d.value, state));
            }
            return compDone(evalDisambiguate(d.value));
          }
        );
      }

      default:
        break;
    }
  }

  return compBind(evalComp(expr[0] as JsonExpr, env, state), (fnVal) =>
    compBind(evalList(expr.slice(1), env, state), (argVals) =>
      applyVal(fnVal, argVals, state)
    )
  );
};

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
