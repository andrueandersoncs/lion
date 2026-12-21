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
  matchBody,
  type RelGoal,
  type WhyExplanation,
} from "./datalog.ts";
import { projectQueryRows } from "./datalog-cert.ts";
import { buildNegOracle } from "./datalog-egd.ts";
import {
  err,
  type Outcome,
  ok,
  PURE_RULE_INTERFACE,
  requireCap,
} from "./effect.ts";
import { collectFreeLogicVars } from "./eval-context.ts";
import { type MComp, mBind, mDone, mPure } from "./eval-match.ts";
import {
  type Env,
  expectData,
  type JsonExpr,
  KernelState,
  parseSchemaVal,
  type RuntimeVal,
} from "./eval-primitives.ts";
import { inlineLexicalRefs } from "./eval-primitives-extra.ts";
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
  ) => MComp<RuntimeVal>;
  readonly evalList: (
    exprs: readonly JsonExpr[],
    env: Env,
    state: KernelState
  ) => MComp<readonly RuntimeVal[]>;
  readonly runEval: (
    expr: JsonExpr,
    env: Env,
    state: KernelState
  ) => Outcome<RuntimeVal, string>;
}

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

interface WildcardCounter {
  next: number;
  readonly usedVars: ReadonlySet<string>;
  readonly wildcards: Set<string>;
}

const makeWildcardCounter = (expr: JsonExpr): WildcardCounter => {
  const usedVars = new Set<string>();
  const visit = (node: JsonExpr): void => {
    if (typeof node === "string") {
      if (node.startsWith("?")) {
        usedVars.add(node);
      }
    } else if (Array.isArray(node)) {
      for (const item of node) {
        visit(item as JsonExpr);
      }
    } else if (node !== null && typeof node === "object") {
      for (const v of Object.values(node)) {
        visit(v);
      }
    }
  };
  visit(expr);
  return { next: 0, usedVars, wildcards: new Set() };
};

const parseLogicArg = (
  expr: JsonExpr,
  env: Env,
  state: KernelState,
  cb: LogicEvalCallbacks,
  wc?: WildcardCounter,
  wildcardErr?: string
): Outcome<LogicArg, string> => {
  if (typeof expr === "string" && expr.startsWith("?")) {
    if (expr === "?_") {
      if (wc === undefined) {
        return err(
          wildcardErr ?? 'Anonymous wildcard "?_" is not allowed in rule head'
        );
      }
      let name = `?__w${wc.next}`;
      wc.next += 1;
      while (wc.usedVars.has(name) || wc.wildcards.has(name)) {
        name = `?__w${wc.next}`;
        wc.next += 1;
      }
      wc.wildcards.add(name);
      return ok({ tag: "var", name });
    }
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
  cb: LogicEvalCallbacks,
  wc?: WildcardCounter,
  wildcardErr?: string
): Outcome<RelGoal, string> => {
  if (!Array.isArray(expr) || typeof expr[0] !== "string") {
    return err("expected relation goal [relName, ...args]");
  }
  const args: LogicArg[] = [];
  for (let i = 1; i < expr.length; i++) {
    const a = parseLogicArg(
      expr[i] as JsonExpr,
      env,
      state,
      cb,
      wc,
      wildcardErr
    );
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
  // Strictly attenuate to PURE_RULE_INTERFACE on an isolated empty KernelState (shared fuel only).
  const ruleState = new KernelState({
    caps: PURE_RULE_INTERFACE,
    fuel: state.fuel,
    isSpeculative: true,
  });
  const res = cb.runEval(expr, nextEnv, ruleState);
  if (res.tag !== "ok") {
    return res;
  }
  return expectData(res.value, "rule-expr");
};

/** True iff `expr` only applies free constructors (`list`, `adt`, plain `{}`), `quote`, literals, and `?vars`. */
const isCongruenceSafeExpr = (expr: JsonExpr, env: Env): boolean => {
  if (expr === null || typeof expr === "number" || typeof expr === "boolean") {
    return true;
  }
  if (typeof expr === "string") {
    return expr.startsWith("?");
  }
  if (!Array.isArray(expr)) {
    return Object.values(expr).every((v) => isCongruenceSafeExpr(v, env));
  }
  const head = expr[0];
  const lf = head === "list" ? env.get("list") : undefined;
  return (
    expr.length === 0 ||
    (head === "quote" && expr.length === 2 && !env.has("quote")) ||
    (head === "adt" &&
      typeof expr[1] === "string" &&
      !env.has("adt") &&
      expr.slice(2).every((v) => isCongruenceSafeExpr(v as JsonExpr, env))) ||
    (lf?.tag === "prim" &&
      lf.name === "list" &&
      expr.slice(1).every((v) => isCongruenceSafeExpr(v as JsonExpr, env)))
  );
};

const parseBodyGoal = (
  spec: JsonExpr,
  env: Env,
  state: KernelState,
  cb: LogicEvalCallbacks,
  wc: WildcardCounter
): Outcome<BodyGoal, string> => {
  if (!Array.isArray(spec) || typeof spec[0] !== "string") {
    return err("rule body goal must be a JSON S-expression");
  }
  const op = spec[0];
  if (op === "not" && spec.length === 2) {
    const inner = parseRelGoal(
      spec[1] as JsonExpr,
      env,
      state,
      cb,
      undefined,
      'Anonymous wildcard "?_" is not allowed inside "not" goal'
    );
    return inner.tag === "ok" ? ok({ tag: "neg", goal: inner.value }) : inner;
  }
  if (op === "=" && spec.length === 3) {
    const l = parseLogicArg(spec[1] as JsonExpr, env, state, cb, wc);
    const r = parseLogicArg(spec[2] as JsonExpr, env, state, cb, wc);
    if (l.tag !== "ok") {
      return l;
    }
    if (r.tag !== "ok") {
      return r;
    }
    return ok({ tag: "eq", left: l.value, right: r.value });
  }
  if (op === "when" && spec.length === 2) {
    const cond = spec[1] as JsonExpr;
    const vars = new Set<string>();
    collectFreeLogicVars(cond, vars, env);
    return ok(
      makeDeferredFilter(
        [...vars],
        (bindings) => {
          const out = evalRuleSafeExpr(cond, env, bindings, state, cb);
          return out.tag === "ok"
            ? out.value.tag === "bool"
              ? ok(out.value.value)
              : err("rule when predicate must evaluate to boolean")
            : out;
        },
        ["when", inlineLexicalRefs(cond, env)]
      )
    );
  }
  if (op === "bind" && spec.length === 3) {
    if (typeof spec[1] !== "string" || !spec[1].startsWith("?")) {
      return err('bind: target variable must start with "?"');
    }
    let targetVar = spec[1];
    if (targetVar === "?_") {
      const arg = parseLogicArg("?_", env, state, cb, wc);
      if (arg.tag !== "ok") {
        return arg;
      }
      targetVar = (arg.value as { readonly name: string }).name;
    }
    const rhs = spec[2] as JsonExpr;
    const vars = new Set<string>();
    collectFreeLogicVars(rhs, vars, env);
    return ok({
      tag: "compute",
      targetVar,
      freeVars: [...vars],
      ...(isCongruenceSafeExpr(rhs, env) ? { congruenceSafe: true } : {}),
      sourceExpr: ["bind", targetVar, inlineLexicalRefs(rhs, env)],
      evalFn: (bindings) => evalRuleSafeExpr(rhs, env, bindings, state, cb),
    });
  }
  const relGoal = parseRelGoal(spec, env, state, cb, wc);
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
): MComp<RuntimeVal> | undefined => {
  switch (head) {
    case "rel": {
      const cap = requireCap(state.caps, "write-db");
      if (cap.tag !== "ok") {
        return mDone(cap);
      }
      if (typeof expr[1] !== "string") {
        return mDone(err('rel: expected ["rel", name, schemas]'));
      }
      const relName = expr[1];
      return mBind(
        cb.evalComp((expr[2] ?? ["quote", []]) as JsonExpr, env, state),
        (sv) => {
          const d = expectData(sv, "rel");
          if (d.tag !== "ok" || d.value.tag !== "arr") {
            return mDone(err("rel: expected schema array"));
          }
          const cols: Schema[] = [];
          for (const item of d.value.items) {
            const p = parseSchemaVal(item);
            if (p.tag !== "ok") {
              return mDone(p);
            }
            cols.push(p.value);
          }
          state.db.declareRelation(relName, cols);
          return mPure(V_TRUE);
        }
      );
    }

    case "fact":
    case "retract": {
      const cap = requireCap(state.caps, "write-db");
      if (cap.tag !== "ok") {
        return mDone(cap);
      }
      if (typeof expr[1] !== "string") {
        return mDone(err(`${head}: expected relation name`));
      }
      const relName = expr[1];
      return mBind(cb.evalList(expr.slice(2), env, state), (vals) => {
        const args: Val[] = [];
        for (const v of vals) {
          const d = expectData(v, head);
          if (d.tag !== "ok") {
            return mDone(d);
          }
          args.push(d.value);
        }
        if (head === "fact") {
          const res = state.db.assertFact(relName, args);
          return mDone(res.tag === "ok" ? ok(V_TRUE) : res);
        }
        state.db.retractFact(relName, args);
        return mPure(V_TRUE);
      });
    }

    case "rule": {
      const cap = requireCap(state.caps, "write-db");
      if (cap.tag !== "ok") {
        return mDone(cap);
      }
      if (typeof expr[1] !== "string" || expr.length < 3) {
        return mDone(err('rule: expected ["rule", id, head, ...body]'));
      }
      const id = expr[1];
      if (id === "$egd_cong" || id === "$cong_refl") {
        return mDone(
          err(
            `rule: id "${id}" is reserved for internal EGD congruence bridges`
          )
        );
      }
      const headSpec = expr[2] as JsonExpr;
      let headGoal: RelGoal | undefined;
      let existsVars: readonly string[] | undefined;
      let egdEq: readonly [LogicArg, LogicArg] | undefined;

      if (Array.isArray(headSpec) && headSpec[0] === "exists") {
        const evs = headSpec[1];
        if (!(Array.isArray(evs) && evs.every((s) => typeof s === "string"))) {
          return mDone(err("rule exists: expected variable array"));
        }
        existsVars = evs;
        const hg = parseRelGoal(headSpec[2] as JsonExpr, env, state, cb);
        if (hg.tag !== "ok") {
          return mDone(hg);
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
          return mDone(l);
        }
        if (r.tag !== "ok") {
          return mDone(r);
        }
        egdEq = [l.value, r.value];
      } else {
        const hg = parseRelGoal(headSpec, env, state, cb);
        if (hg.tag !== "ok") {
          return mDone(hg);
        }
        headGoal = hg.value;
      }

      const wc = makeWildcardCounter(expr);
      const bodyGoals: BodyGoal[] = [];
      for (let i = 3; i < expr.length; i++) {
        const bg = parseBodyGoal(expr[i] as JsonExpr, env, state, cb, wc);
        if (bg.tag !== "ok") {
          return mDone(bg);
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
      return mPure(V_TRUE);
    }

    case "query": {
      const cap = requireCap(state.caps, "read-db");
      if (cap.tag !== "ok") {
        return mDone(cap);
      }
      if (expr.length < 2) {
        return mDone(err('query: expected ["query", goal, ...moreGoals]'));
      }
      const wc = makeWildcardCounter(expr);
      const snap = state.db.evaluateWFS();
      if (snap.steering !== undefined) {
        return mDone(snap.steering);
      }
      if (snap.inconsistent || !snap.converged) {
        return mPure(vArr([]));
      }
      if (expr.length === 2) {
        const gSpec = expr[1] as JsonExpr;
        if (
          Array.isArray(gSpec) &&
          typeof gSpec[0] === "string" &&
          gSpec[0] !== "not" &&
          gSpec[0] !== "=" &&
          gSpec[0] !== "when" &&
          gSpec[0] !== "bind"
        ) {
          const goal = parseRelGoal(gSpec, env, state, cb, wc);
          if (goal.tag !== "ok") {
            return mDone(goal);
          }
          const rows = state.db.query(goal.value, snap);
          return mPure(
            projectQueryRows(rows, wc.wildcards, snap, state.db.valToTerm)
          );
        }
      }
      const goals: BodyGoal[] = [];
      for (let i = 1; i < expr.length; i++) {
        const bg = parseBodyGoal(expr[i] as JsonExpr, env, state, cb, wc);
        if (bg.tag !== "ok") {
          return mDone(bg);
        }
        goals.push(bg.value);
      }
      const posAtoms = [...snap.loKeys].flatMap((k) => {
        const atom = snap.atomsByKey.get(k);
        return atom ? [atom] : [];
      });
      const matches = matchBody(
        goals,
        posAtoms,
        snap.hiKeys,
        snap.cong,
        state.db.valToTerm,
        undefined,
        buildNegOracle(snap.hiKeys, snap.atomsByKey, snap.hiCong ?? snap.cong)
      );
      if (matches.steering !== undefined) {
        return mDone(matches.steering);
      }
      return mPure(
        projectQueryRows(
          matches.states.map((m) => m.env),
          wc.wildcards,
          snap,
          state.db.valToTerm
        )
      );
    }

    case "truth":
    case "why": {
      const cap = requireCap(state.caps, "read-db");
      if (cap.tag !== "ok") {
        return mDone(cap);
      }
      const goalSpec = expr[1];
      if (!Array.isArray(goalSpec) || typeof goalSpec[0] !== "string") {
        return mDone(err(`${head}: expected [rel, ...args]`));
      }
      const rel = goalSpec[0];
      return mBind(cb.evalList(goalSpec.slice(1), env, state), (vals) => {
        const args: Val[] = [];
        for (const v of vals) {
          const d = expectData(v, head);
          if (d.tag !== "ok") {
            return mDone(d);
          }
          args.push(d.value);
        }
        const snap = state.db.evaluateWFS();
        if (snap.steering !== undefined) {
          return mDone(snap.steering);
        }
        return head === "truth"
          ? mPure(vBel(state.db.truthOf(rel, args, snap)))
          : mPure(whyToVal(state.db.why(rel, args, snap)));
      });
    }

    case "assuming": {
      const cap = requireCap(state.caps, "read-db");
      if (cap.tag !== "ok") {
        return mDone(cap);
      }
      const tempFacts = expr[1];
      const body = expr[2];
      if (!Array.isArray(tempFacts) || body === undefined) {
        return mDone(
          err('assuming: expected ["assuming", [[rel, ...args], ...], body]')
        );
      }
      const forked = state.forkSpeculative();
      for (const f of tempFacts) {
        if (!Array.isArray(f) || typeof f[0] !== "string") {
          return mDone(err("assuming: each assumption must be [rel, ...args]"));
        }
        const args: Val[] = [];
        for (let i = 1; i < f.length; i++) {
          const r = cb.runEval(f[i] as JsonExpr, env, forked);
          if (r.tag !== "ok") {
            return mDone(r);
          }
          const d = expectData(r.value, "assuming");
          if (d.tag !== "ok") {
            return mDone(d);
          }
          args.push(d.value);
        }
        const assertRes = forked.db.assertFact(f[0], args);
        if (assertRes.tag !== "ok") {
          return mDone(assertRes);
        }
      }
      return cb.evalComp(body, env, forked);
    }

    default:
      return undefined;
  }
};
