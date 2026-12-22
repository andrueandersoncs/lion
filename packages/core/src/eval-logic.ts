/**
 * Layer 5d: Datalog+- & Logic Special Forms for the 5-in-1 JSON S-expression evaluator.
 * Implements `rel`, `fact`, `retract`, `rule` (with `exists`, EGD `=`, `not`, deferred
 * rule-safe `when` and `bind`), `query`, `truth`, `why`, and non-mutating `assuming`.
 */
import {
  type BodyGoal,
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
import { collectFreeLogicVars, setStateNormVal } from "./eval-context.ts";
import { type MComp, mBindCap, mDone, mPure } from "./eval-match.ts";
import { collectStrings } from "./eval-pattern.ts";
import {
  type Env,
  expectData,
  type JsonExpr,
  KernelState,
  parseSchemaVal,
  type RuntimeVal,
} from "./eval-primitives.ts";
import { inlineLexicalRefs } from "./eval-primitives-extra.ts";
import { decodeWire } from "./format.ts";
import {
  containsHole,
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

const whyToVal = (w: WhyExplanation): Val =>
  vObj([
    ["kind", vStr(w.kind)],
    ["truth", vBel(w.truth)],
    ...(w.kind === "base"
      ? ([
          ["rel", vStr(w.atom.rel)],
          ["args", vArr(w.atom.args)],
        ] as [string, Val][])
      : w.kind === "derived"
        ? ([
            ["ruleId", vStr(w.ruleId)],
            ["premises", vArr(w.premises.map(whyToVal))],
            ["absentNegs", vArr(w.absentNegs.map(vStr))],
          ] as [string, Val][])
        : ([["reason", vStr(w.reason)]] as [string, Val][])),
  ]);

interface WildcardCounter {
  next: number;
  readonly usedVars: ReadonlySet<string>;
  readonly wildcards: Set<string>;
}

const makeWildcardCounter = (expr: JsonExpr): WildcardCounter => {
  const usedVars = new Set<string>();
  collectStrings(expr, usedVars);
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
    if (expr !== "?_") {
      return ok({ tag: "var", name: expr });
    }
    if (wc === undefined) {
      return err(
        wildcardErr ?? 'Anonymous wildcard "?_" is not allowed in rule head'
      );
    }
    let name = `?__w${wc.next++}`;
    while (wc.usedVars.has(name) || wc.wildcards.has(name)) {
      name = `?__w${wc.next++}`;
    }
    wc.wildcards.add(name);
    return ok({ tag: "var", name });
  }
  const ev = cb.runEval(expr, env, state);
  if (ev.tag !== "ok") {
    return ev;
  }
  const d = expectData(ev.value, "logic-arg");
  return d.tag === "ok" ? ok({ tag: "val", value: d.value }) : d;
};

const mapOutcomes = <A, B>(
  xs: readonly A[],
  fn: (x: A) => Outcome<B, string>
): Outcome<B[], string> => {
  const out: B[] = [];
  for (const x of xs) {
    const r = fn(x);
    if (r.tag !== "ok") {
      return r;
    }
    out.push(r.value);
  }
  return ok(out);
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
  const args = mapOutcomes(expr.slice(1), (raw) =>
    parseLogicArg(raw as JsonExpr, env, state, cb, wc, wildcardErr)
  );
  return args.tag === "ok" ? ok({ rel: expr[0], args: args.value }) : args;
};

const evalRuleSafeExpr = (
  expr: JsonExpr,
  baseEnv: Env,
  logicBindings: ReadonlyMap<string, Val>,
  state: KernelState,
  cb: LogicEvalCallbacks,
  normVal?: (v: Val) => Outcome<Val, string>
): Outcome<Val, string> => {
  const nextEnv = new Map([...baseEnv, ...logicBindings]);
  // Strictly attenuate to PURE_RULE_INTERFACE on an isolated empty KernelState (shared fuel only).
  const ruleState = new KernelState({
    caps: PURE_RULE_INTERFACE,
    fuel: state.fuel,
    isSpeculative: true,
  });
  setStateNormVal(ruleState, normVal);
  const res = cb.runEval(expr, nextEnv, ruleState);
  return res.tag === "ok" ? expectData(res.value, "rule-expr") : res;
};

const hasQuotedHole = (raw: unknown): boolean => {
  try {
    return containsHole(decodeWire(raw));
  } catch {
    return true;
  }
};

/** True iff `expr` only applies free constructors (`list`, `adt`, plain `{}`), hole-free `quote`, literals, and `?vars`. */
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
    (head === "quote" &&
      expr.length === 2 &&
      !env.has("quote") &&
      !hasQuotedHole(expr[1])) ||
    (head === "adt" &&
      typeof expr[1] === "string" &&
      !env.has("adt") &&
      expr.slice(2).every((v) => isCongruenceSafeExpr(v as JsonExpr, env))) ||
    (lf?.tag === "prim" &&
      lf.name === "list" &&
      expr.slice(1).every((v) => isCongruenceSafeExpr(v as JsonExpr, env)))
  );
};

const prepareRuleExpr = (
  expr: JsonExpr,
  env: Env,
  state: KernelState,
  cb: LogicEvalCallbacks
) => {
  const vars = new Set<string>();
  collectFreeLogicVars(expr, vars, env);
  return {
    evalFn: (
      bindings: ReadonlyMap<string, Val>,
      normVal?: (v: Val) => Outcome<Val, string>
    ) => evalRuleSafeExpr(expr, env, bindings, state, cb, normVal),
    freeVars: [...vars],
    sourceExpr: inlineLexicalRefs(expr, env),
  };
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
    if (l.tag !== "ok") {
      return l;
    }
    const r = parseLogicArg(spec[2] as JsonExpr, env, state, cb, wc);
    return r.tag === "ok"
      ? ok({ tag: "eq", left: l.value, right: r.value })
      : r;
  }
  if (op === "when" && spec.length === 2) {
    const p = prepareRuleExpr(spec[1] as JsonExpr, env, state, cb);
    return ok(
      makeDeferredFilter(
        p.freeVars,
        (b, normVal) => {
          const out = p.evalFn(b, normVal);
          return out.tag === "ok"
            ? out.value.tag === "bool"
              ? ok(out.value.value)
              : err("rule when predicate must evaluate to boolean")
            : out;
        },
        ["when", p.sourceExpr]
      )
    );
  }
  if (op === "bind" && spec.length === 3) {
    if (typeof spec[1] !== "string" || !spec[1].startsWith("?")) {
      return err('bind: target variable must start with "?"');
    }
    const arg =
      spec[1] === "?_" ? parseLogicArg("?_", env, state, cb, wc) : undefined;
    if (arg && arg.tag !== "ok") {
      return arg;
    }
    const targetVar = arg
      ? (arg.value as { readonly name: string }).name
      : spec[1];
    const rhs = spec[2] as JsonExpr;
    const p = prepareRuleExpr(rhs, env, state, cb);
    return ok({
      tag: "compute",
      targetVar,
      freeVars: p.freeVars,
      ...(isCongruenceSafeExpr(rhs, env) ? { congruenceSafe: true } : {}),
      sourceExpr: ["bind", targetVar, p.sourceExpr],
      evalFn: p.evalFn,
    });
  }
  const relGoal = parseRelGoal(spec, env, state, cb, wc);
  return relGoal.tag === "ok"
    ? ok({ tag: "pos", goal: relGoal.value })
    : relGoal;
};

const expectDataList = (vals: readonly RuntimeVal[], ctx: string) =>
  mapOutcomes(vals, (v) => expectData(v, ctx));

/** Evaluates Datalog+- special forms (`rel`, `fact`, `retract`, `rule`, `query`, `truth`, `why`, `assuming`). */
export const evalLogicForm = (
  head: string,
  expr: readonly JsonExpr[],
  env: Env,
  state: KernelState,
  cb: LogicEvalCallbacks
): MComp<RuntimeVal> | undefined => {
  const needCap =
    head === "rel" || head === "fact" || head === "retract" || head === "rule"
      ? "write-db"
      : head === "query" ||
          head === "truth" ||
          head === "why" ||
          head === "assuming"
        ? "read-db"
        : undefined;
  if (!needCap) {
    return undefined;
  }
  const capDenied = (): MComp<RuntimeVal> | undefined => {
    const c = requireCap(state.caps, needCap);
    return c.tag === "ok" ? undefined : mDone(c);
  };
  const denied = capDenied();
  if (denied !== undefined) {
    return denied;
  }
  const bindDataArgs = (
    argExprs: readonly JsonExpr[],
    f: (args: readonly Val[]) => MComp<RuntimeVal>
  ): MComp<RuntimeVal> =>
    mBindCap(
      state,
      needCap,
      () => cb.evalList(argExprs, env, state),
      (vals) => {
        const d = expectDataList(vals, head);
        return d.tag === "ok" ? f(d.value) : mDone(d);
      }
    );
  switch (head) {
    case "rel": {
      if (typeof expr[1] !== "string") {
        return mDone(err('rel: expected ["rel", name, schemas]'));
      }
      const relName = expr[1];
      return mBindCap(
        state,
        needCap,
        () => cb.evalComp((expr[2] ?? ["quote", []]) as JsonExpr, env, state),
        (sv) => {
          const d = expectData(sv, "rel");
          if (d.tag !== "ok" || d.value.tag !== "arr") {
            return mDone(err("rel: expected schema array"));
          }
          const cols = mapOutcomes(d.value.items, parseSchemaVal);
          if (cols.tag !== "ok") {
            return mDone(cols);
          }
          state.db.declareRelation(relName, cols.value);
          return mPure(V_TRUE);
        }
      );
    }

    case "fact":
    case "retract": {
      if (typeof expr[1] !== "string") {
        return mDone(err(`${head}: expected relation name`));
      }
      const relName = expr[1];
      return bindDataArgs(expr.slice(2), (args) => {
        if (head === "retract") {
          state.db.retractFact(relName, args);
          return mPure(V_TRUE);
        }
        const res = state.db.assertFact(relName, args);
        return mDone(res.tag === "ok" ? ok(V_TRUE) : res);
      });
    }

    case "rule": {
      if (typeof expr[1] !== "string" || expr.length < 3) {
        return mDone(err('rule: expected ["rule", id, head, ...body]'));
      }
      const id = expr[1];
      if (id === "$egd_cong" || id === "$cong_refl" || id === "$opaque_liar") {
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
        const [l, r] = [
          parseLogicArg(headSpec[1] as JsonExpr, env, state, cb),
          parseLogicArg(headSpec[2] as JsonExpr, env, state, cb),
        ];
        if (l.tag !== "ok" || r.tag !== "ok") {
          return mDone(l.tag === "ok" ? (r as Outcome<never, string>) : l);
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
      const bodyGoals = mapOutcomes(expr.slice(3), (raw) =>
        parseBodyGoal(raw as JsonExpr, env, state, cb, wc)
      );
      if (bodyGoals.tag !== "ok") {
        return mDone(bodyGoals);
      }
      const useDenied = capDenied();
      if (useDenied !== undefined) {
        return useDenied;
      }
      state.db.addRule({
        id,
        body: bodyGoals.value,
        ...(headGoal === undefined ? {} : { head: headGoal }),
        ...(existsVars === undefined ? {} : { existsVars }),
        ...(egdEq === undefined ? {} : { egdEq }),
      });
      return mPure(V_TRUE);
    }

    case "query": {
      if (expr.length < 2) {
        return mDone(err('query: expected ["query", goal, ...moreGoals]'));
      }
      const wc = makeWildcardCounter(expr);
      const isSingleRel =
        expr.length === 2 &&
        Array.isArray(expr[1]) &&
        typeof expr[1][0] === "string" &&
        !["not", "=", "when", "bind"].includes(expr[1][0]);
      let goals: BodyGoal[] = [];
      let singleGoal: RelGoal | undefined;
      if (isSingleRel) {
        const g = parseRelGoal(expr[1] as JsonExpr, env, state, cb, wc);
        if (g.tag !== "ok") {
          return mDone(g);
        }
        singleGoal = g.value;
      } else {
        const gs = mapOutcomes(expr.slice(1), (item) =>
          parseBodyGoal(item, env, state, cb, wc)
        );
        if (gs.tag !== "ok") {
          return mDone(gs);
        }
        goals = gs.value;
      }
      const useDenied = capDenied();
      if (useDenied !== undefined) {
        return useDenied;
      }
      const snap = state.db.evaluateWFS();
      if (snap.steering !== undefined || snap.inconsistent || !snap.converged) {
        return snap.steering ? mDone(snap.steering) : mPure(vArr([]));
      }
      const rows = singleGoal
        ? state.db.query(singleGoal, snap)
        : (() => {
            const matches = matchBody(
              goals,
              [...snap.loKeys].flatMap((k) => {
                const a = snap.atomsByKey.get(k);
                return a ? [a] : [];
              }),
              snap.hiKeys,
              snap.cong,
              state.db.valToTerm,
              { egdVals: snap.egdVals ?? [], negKeys: [], posKeys: [] },
              buildNegOracle(
                snap.hiKeys,
                snap.atomsByKey,
                snap.hiCong ?? snap.cong
              ),
              state.db.rules.some((r) => r.egdEq !== undefined)
            );
            return matches.steering === undefined
              ? matches.states.map((m) => m.env)
              : matches.steering;
          })();
      return Array.isArray(rows)
        ? mPure(projectQueryRows(rows, wc.wildcards, snap, state.db.valToTerm))
        : mDone(rows as Outcome<never, string>);
    }

    case "truth":
    case "why": {
      const goalSpec = expr[1];
      if (!Array.isArray(goalSpec) || typeof goalSpec[0] !== "string") {
        return mDone(err(`${head}: expected [rel, ...args]`));
      }
      const rel = goalSpec[0];
      return bindDataArgs(goalSpec.slice(1), (args) => {
        const snap = state.db.evaluateWFS();
        return snap.steering === undefined
          ? mPure(
              head === "truth"
                ? vBel(state.db.truthOf(rel, args, snap))
                : whyToVal(state.db.why(rel, args, snap))
            )
          : mDone(snap.steering);
      });
    }

    case "assuming": {
      const [tempFacts, body] = [expr[1], expr[2]];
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
        const d = mapOutcomes(f.slice(1), (a) => {
          const r = cb.runEval(a as JsonExpr, env, forked);
          return r.tag === "ok" ? expectData(r.value, "assuming") : r;
        });
        if (d.tag !== "ok") {
          return mDone(d);
        }
        const assertRes = forked.db.assertFact(f[0], d.value);
        if (assertRes.tag !== "ok") {
          return mDone(assertRes);
        }
      }
      return mDone(cb.runEval(body, env, forked));
    }

    default:
      return undefined;
  }
};
