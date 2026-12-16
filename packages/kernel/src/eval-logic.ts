/**
 * Layer 5d: Datalog+- & Logic Special Forms for the 5-in-1 JSON S-expression evaluator.
 * Implements `rel`, `fact`, `retract`, `rule` (with `exists`, EGD `=`, `not`, deferred
 * rule-safe `when` and `bind`), `query`, `truth`, `why`, and non-mutating `assuming`.
 */
import {
  type BodyGoal,
  type DatalogRule,
  type LogicArg,
  makeDeferredFilter,
  type RelGoal,
  type WhyExplanation,
} from "./datalog.ts";
import {
  compBind,
  compDone,
  compPure,
  err,
  type Outcome,
  ok,
  PURE_RULE_INTERFACE,
  requireCap,
} from "./effect.ts";
import {
  type Env,
  type EvalComp,
  expectData,
  type JsonExpr,
  type KernelState,
  parseSchemaVal,
  type RuntimeVal,
} from "./eval-primitives.ts";
import {
  type Schema,
  V_TRUE,
  type Val,
  vArr,
  vBel,
  vObj,
  vStr,
} from "./value.ts";

export interface LogicEvalCallbacks {
  readonly evalComp: (
    expr: JsonExpr,
    env: Env,
    state: KernelState
  ) => EvalComp<RuntimeVal>;
  readonly evalList: (
    exprs: readonly JsonExpr[],
    env: Env,
    state: KernelState
  ) => EvalComp<readonly RuntimeVal[]>;
  readonly runEval: (
    expr: JsonExpr,
    env: Env,
    state: KernelState
  ) => Outcome<RuntimeVal, string>;
}

const collectLogicVars = (expr: JsonExpr, out: Set<string>): void => {
  if (typeof expr === "string") {
    if (expr.startsWith("?")) {
      out.add(expr);
    }
    return;
  }
  if (Array.isArray(expr)) {
    if (expr[0] === "quote") {
      return;
    }
    for (const item of expr) {
      collectLogicVars(item as JsonExpr, out);
    }
    return;
  }
  if (expr !== null && typeof expr === "object") {
    for (const v of Object.values(expr)) {
      collectLogicVars(v, out);
    }
  }
};

const whyToVal = (w: WhyExplanation): Val => {
  switch (w.kind) {
    case "base":
      return vObj([
        ["kind", vStr("base")],
        ["truth", vBel(w.truth)],
        ["rel", vStr(w.atom.rel)],
        ["args", vArr(w.atom.args)],
      ]);
    case "derived":
      return vObj([
        ["kind", vStr("derived")],
        ["truth", vBel(w.truth)],
        ["ruleId", vStr(w.ruleId)],
        ["premises", vArr(w.premises.map(whyToVal))],
        ["absentNegs", vArr(w.absentNegs.map(vStr))],
      ]);
    case "absent":
    case "undecided":
      return vObj([
        ["kind", vStr(w.kind)],
        ["truth", vBel(w.truth)],
        ["reason", vStr(w.reason)],
      ]);
    default: {
      const _exhaustive: never = w;
      return _exhaustive;
    }
  }
};

const parseLogicArg = (
  expr: JsonExpr,
  env: Env,
  state: KernelState,
  cb: LogicEvalCallbacks
): Outcome<LogicArg, string> => {
  if (typeof expr === "string" && expr.startsWith("?")) {
    return ok({ tag: "var", name: expr });
  }
  const evaluated = cb.runEval(expr, env, state);
  if (evaluated.tag !== "ok") {
    return evaluated;
  }
  const d = expectData(evaluated.value, "logic-arg");
  return d.tag === "ok" ? ok({ tag: "val", value: d.value }) : d;
};

const parseRelGoal = (
  expr: JsonExpr,
  env: Env,
  state: KernelState,
  cb: LogicEvalCallbacks
): Outcome<RelGoal, string> => {
  if (!Array.isArray(expr) || typeof expr[0] !== "string") {
    return err("expected relation goal [relName, ...args]");
  }
  const args: LogicArg[] = [];
  for (let i = 1; i < expr.length; i++) {
    const a = parseLogicArg(expr[i] as JsonExpr, env, state, cb);
    if (a.tag !== "ok") {
      return a;
    }
    args.push(a.value);
  }
  return ok({ rel: expr[0], args });
};

const evalRuleSafeExpr = (
  expr: JsonExpr,
  baseEnv: Env,
  logicBindings: ReadonlyMap<string, Val>,
  state: KernelState,
  cb: LogicEvalCallbacks
): Outcome<Val, string> => {
  const nextEnv = new Map(baseEnv);
  for (const [k, v] of logicBindings) {
    nextEnv.set(k, v);
  }
  // Strictly attenuate to PURE_RULE_INTERFACE (pure computation only: no read-db, write-db, eval, prove!)
  const ruleState = state.forkSpeculative(PURE_RULE_INTERFACE);
  const res = cb.runEval(expr, nextEnv, ruleState);
  if (res.tag !== "ok") {
    return res;
  }
  return expectData(res.value, "rule-expr");
};

const parseBodyGoal = (
  spec: JsonExpr,
  env: Env,
  state: KernelState,
  cb: LogicEvalCallbacks
): Outcome<BodyGoal, string> => {
  if (!Array.isArray(spec) || typeof spec[0] !== "string") {
    return err("rule body goal must be a JSON S-expression");
  }
  const op = spec[0];
  if (op === "not" && spec.length === 2) {
    const inner = parseRelGoal(spec[1] as JsonExpr, env, state, cb);
    return inner.tag === "ok" ? ok({ tag: "neg", goal: inner.value }) : inner;
  }
  if (op === "=" && spec.length === 3) {
    const l = parseLogicArg(spec[1] as JsonExpr, env, state, cb);
    const r = parseLogicArg(spec[2] as JsonExpr, env, state, cb);
    if (l.tag !== "ok") {
      return l;
    }
    if (r.tag !== "ok") {
      return r;
    }
    return ok({ tag: "eq", left: l.value, right: r.value });
  }
  if (op === "when" && spec.length === 2) {
    const vars = new Set<string>();
    collectLogicVars(spec[1] as JsonExpr, vars);
    return ok(
      makeDeferredFilter([...vars], (bindings) => {
        const out = evalRuleSafeExpr(
          spec[1] as JsonExpr,
          env,
          bindings,
          state,
          cb
        );
        if (out.tag !== "ok") {
          return out;
        }
        return out.value.tag === "bool"
          ? ok(out.value.value)
          : err("rule when predicate must evaluate to boolean");
      })
    );
  }
  if (op === "bind" && spec.length === 3 && typeof spec[1] === "string") {
    const targetVar = spec[1];
    const vars = new Set<string>();
    collectLogicVars(spec[2] as JsonExpr, vars);
    vars.delete(targetVar);
    return ok({
      tag: "compute",
      targetVar,
      freeVars: [...vars],
      evalFn: (bindings) =>
        evalRuleSafeExpr(spec[2] as JsonExpr, env, bindings, state, cb),
    });
  }
  const relGoal = parseRelGoal(spec, env, state, cb);
  return relGoal.tag === "ok"
    ? ok({ tag: "pos", goal: relGoal.value })
    : relGoal;
};

/** Evaluates Datalog+- special forms (`rel`, `fact`, `retract`, `rule`, `query`, `truth`, `why`, `assuming`). */
export const evalLogicForm = (
  head: string,
  expr: readonly JsonExpr[],
  env: Env,
  state: KernelState,
  cb: LogicEvalCallbacks
): EvalComp<RuntimeVal> | undefined => {
  switch (head) {
    case "rel": {
      const cap = requireCap(state.caps, "write-db");
      if (cap.tag !== "ok") {
        return compDone(cap);
      }
      if (typeof expr[1] !== "string") {
        return compDone(err('rel: expected ["rel", name, schemas]'));
      }
      const relName = expr[1];
      return compBind(
        cb.evalComp((expr[2] ?? ["quote", []]) as JsonExpr, env, state),
        (sv) => {
          const d = expectData(sv, "rel");
          if (d.tag !== "ok" || d.value.tag !== "arr") {
            return compDone(err("rel: expected schema array"));
          }
          const cols: Schema[] = [];
          for (const item of d.value.items) {
            const p = parseSchemaVal(item);
            if (p.tag !== "ok") {
              return compDone(p);
            }
            cols.push(p.value);
          }
          state.db.declareRelation(relName, cols);
          return compPure(V_TRUE);
        }
      );
    }

    case "fact":
    case "retract": {
      const cap = requireCap(state.caps, "write-db");
      if (cap.tag !== "ok") {
        return compDone(cap);
      }
      if (typeof expr[1] !== "string") {
        return compDone(err(`${head}: expected relation name`));
      }
      const relName = expr[1];
      return compBind(cb.evalList(expr.slice(2), env, state), (vals) => {
        const args: Val[] = [];
        for (const v of vals) {
          const d = expectData(v, head);
          if (d.tag !== "ok") {
            return compDone(d);
          }
          args.push(d.value);
        }
        if (head === "fact") {
          const res = state.db.assertFact(relName, args);
          return compDone(res.tag === "ok" ? ok(V_TRUE) : res);
        }
        state.db.retractFact(relName, args);
        return compPure(V_TRUE);
      });
    }

    case "rule": {
      const cap = requireCap(state.caps, "write-db");
      if (cap.tag !== "ok") {
        return compDone(cap);
      }
      if (typeof expr[1] !== "string" || expr.length < 3) {
        return compDone(err('rule: expected ["rule", id, head, ...body]'));
      }
      const id = expr[1];
      const headSpec = expr[2] as JsonExpr;
      let headGoal: RelGoal | undefined;
      let existsVars: readonly string[] | undefined;
      let egdEq: readonly [LogicArg, LogicArg] | undefined;

      if (Array.isArray(headSpec) && headSpec[0] === "exists") {
        const evs = headSpec[1];
        if (!(Array.isArray(evs) && evs.every((s) => typeof s === "string"))) {
          return compDone(err("rule exists: expected variable array"));
        }
        existsVars = evs;
        const hg = parseRelGoal(headSpec[2] as JsonExpr, env, state, cb);
        if (hg.tag !== "ok") {
          return compDone(hg);
        }
        headGoal = hg.value;
      } else if (
        Array.isArray(headSpec) &&
        headSpec[0] === "=" &&
        headSpec.length === 3
      ) {
        const l = parseLogicArg(headSpec[1] as JsonExpr, env, state, cb);
        const r = parseLogicArg(headSpec[2] as JsonExpr, env, state, cb);
        if (l.tag !== "ok") {
          return compDone(l);
        }
        if (r.tag !== "ok") {
          return compDone(r);
        }
        egdEq = [l.value, r.value];
      } else {
        const hg = parseRelGoal(headSpec, env, state, cb);
        if (hg.tag !== "ok") {
          return compDone(hg);
        }
        headGoal = hg.value;
      }

      const bodyGoals: BodyGoal[] = [];
      for (let i = 3; i < expr.length; i++) {
        const bg = parseBodyGoal(expr[i] as JsonExpr, env, state, cb);
        if (bg.tag !== "ok") {
          return compDone(bg);
        }
        bodyGoals.push(bg.value);
      }
      const rule: DatalogRule = {
        id,
        body: bodyGoals,
        ...(headGoal === undefined ? {} : { head: headGoal }),
        ...(existsVars === undefined ? {} : { existsVars }),
        ...(egdEq === undefined ? {} : { egdEq }),
      };
      state.db.addRule(rule);
      return compPure(V_TRUE);
    }

    case "query": {
      const cap = requireCap(state.caps, "read-db");
      if (cap.tag !== "ok") {
        return compDone(cap);
      }
      const goal = parseRelGoal(expr[1] as JsonExpr, env, state, cb);
      if (goal.tag !== "ok") {
        return compDone(goal);
      }
      const snap = state.db.evaluateWFS();
      if (snap.steering !== undefined) {
        return compDone(snap.steering);
      }
      const rows = state.db.query(goal.value, snap);
      return compPure(vArr(rows.map((m) => vObj([...m.entries()]))));
    }

    case "truth":
    case "why": {
      const cap = requireCap(state.caps, "read-db");
      if (cap.tag !== "ok") {
        return compDone(cap);
      }
      const goalSpec = expr[1];
      if (!Array.isArray(goalSpec) || typeof goalSpec[0] !== "string") {
        return compDone(err(`${head}: expected [rel, ...args]`));
      }
      const rel = goalSpec[0];
      return compBind(cb.evalList(goalSpec.slice(1), env, state), (vals) => {
        const args: Val[] = [];
        for (const v of vals) {
          const d = expectData(v, head);
          if (d.tag !== "ok") {
            return compDone(d);
          }
          args.push(d.value);
        }
        const snap = state.db.evaluateWFS();
        if (snap.steering !== undefined) {
          return compDone(snap.steering);
        }
        return head === "truth"
          ? compPure(vBel(state.db.truthOf(rel, args, snap)))
          : compPure(whyToVal(state.db.why(rel, args, snap)));
      });
    }

    case "assuming": {
      const tempFacts = expr[1];
      const body = expr[2];
      if (!Array.isArray(tempFacts) || body === undefined) {
        return compDone(
          err('assuming: expected ["assuming", [[rel, ...args], ...], body]')
        );
      }
      const forked = state.forkSpeculative();
      for (const f of tempFacts) {
        if (!Array.isArray(f) || typeof f[0] !== "string") {
          return compDone(
            err("assuming: each assumption must be [rel, ...args]")
          );
        }
        const args: Val[] = [];
        for (let i = 1; i < f.length; i++) {
          const r = cb.runEval(f[i] as JsonExpr, env, forked);
          if (r.tag !== "ok") {
            return compDone(r);
          }
          const d = expectData(r.value, "assuming");
          if (d.tag !== "ok") {
            return compDone(d);
          }
          args.push(d.value);
        }
        const assertRes = forked.db.assertFact(f[0], args);
        if (assertRes.tag !== "ok") {
          return compDone(assertRes);
        }
      }
      return cb.evalComp(body, env, forked);
    }

    default:
      return undefined;
  }
};
