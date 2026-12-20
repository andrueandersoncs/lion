/**
 * Live clause-by-clause Datalog query profiler (`profileQueryExpression`)
 * powering `lion --profile-tree` over `@lionlang/core`'s `DatalogEngine`.
 */

import {
  type BodyGoal,
  buildNegOracle,
  type DatalogEngine,
  type Env,
  encodeWire,
  type GroundAtom,
  type JsonExpr,
  type KernelState,
  keyCmp,
  type LogicArg,
  type MatchState,
  matchBody,
  type RelGoal,
  runEval,
  type Val,
  valKey,
  vObj,
  vStr,
} from "@lionlang/core";
import type {
  ClauseStats,
  QueryStatsEnvelope,
  QueryStatsWarning,
} from "./profiler-tree.ts";

const collectQueryVars = (expr: JsonExpr, out: Set<string>): void => {
  if (typeof expr === "string") {
    if (expr.startsWith("?")) {
      out.add(expr);
    }
  } else if (Array.isArray(expr)) {
    for (const item of expr) {
      collectQueryVars(item as JsonExpr, out);
    }
  } else if (expr !== null && typeof expr === "object") {
    for (const v of Object.values(expr)) {
      collectQueryVars(v, out);
    }
  }
};

const toBodyGoal = (
  spec: JsonExpr,
  env: Env,
  state: KernelState,
  freshWildcard: () => string
): BodyGoal | undefined => {
  if (!Array.isArray(spec) || typeof spec[0] !== "string") {
    return undefined;
  }
  const parseArg = (
    a: JsonExpr,
    allowWildcard: boolean
  ): LogicArg | undefined => {
    if (typeof a === "string" && a.startsWith("?")) {
      if (a === "?_") {
        return allowWildcard
          ? { name: freshWildcard(), tag: "var" }
          : undefined;
      }
      return { name: a, tag: "var" };
    }
    const ev = runEval(a, env, state);
    if (
      ev.tag !== "ok" ||
      ev.value.tag === "closure" ||
      ev.value.tag === "prim" ||
      ev.value.tag === "host" ||
      ev.value.tag === "thunk" ||
      ev.value.tag === "resume"
    ) {
      return undefined;
    }
    return { tag: "val", value: ev.value };
  };
  const parseRel = (
    g: JsonExpr,
    allowWildcard: boolean
  ): RelGoal | undefined => {
    if (!Array.isArray(g) || typeof g[0] !== "string") {
      return undefined;
    }
    const args: LogicArg[] = [];
    for (let i = 1; i < g.length; i += 1) {
      const a = parseArg(g[i] as JsonExpr, allowWildcard);
      if (a === undefined) {
        return undefined;
      }
      args.push(a);
    }
    return { args, rel: g[0] };
  };

  if (spec[0] === "not" && spec.length === 2) {
    const inner = parseRel(spec[1] as JsonExpr, false);
    return inner === undefined ? undefined : { goal: inner, tag: "neg" };
  }
  if (spec[0] === "=" && spec.length === 3) {
    const left = parseArg(spec[1] as JsonExpr, true);
    const right = parseArg(spec[2] as JsonExpr, true);
    return left === undefined || right === undefined
      ? undefined
      : { left, right, tag: "eq" };
  }
  if (spec[0] === "when" || spec[0] === "bind") {
    return undefined;
  }
  const pos = parseRel(spec, true);
  return pos === undefined ? undefined : { goal: pos, tag: "pos" };
};

/** Profiles a `["query", ...]` expression (or trailing query in `["begin", ...]`) clause-by-clause on `db`. */
export const profileQueryExpression = (
  db: DatalogEngine,
  expr: JsonExpr,
  env: Env,
  state: KernelState
): QueryStatsEnvelope | undefined => {
  const target =
    Array.isArray(expr) && expr[0] === "begin" && expr.length > 1
      ? (expr.at(-1) as JsonExpr)
      : expr;
  if (!Array.isArray(target) || target[0] !== "query" || target.length < 2) {
    return undefined;
  }
  const rawGoals = target.slice(1);
  const goals: BodyGoal[] = [];
  const usedVars = new Set<string>();
  const wildcards = new Set<string>();
  collectQueryVars(rawGoals, usedVars);
  let wildCounter = 0;
  const freshWildcard = (): string => {
    let name = `?__w${wildCounter++}`;
    while (usedVars.has(name) || wildcards.has(name)) {
      name = `?__w${wildCounter++}`;
    }
    wildcards.add(name);
    return name;
  };
  for (const g of rawGoals) {
    const parsed = toBodyGoal(g, env, state, freshWildcard);
    if (parsed === undefined) {
      return undefined;
    }
    goals.push(parsed);
  }

  const snap = db.evaluateWFS();
  if (snap.inconsistent || !snap.converged || snap.steering !== undefined) {
    return {
      rows: [],
      stats: {
        clauses: [],
        resultCount: 0,
        topExpansions: [],
        totalMs: 0.01,
        warnings: [
          {
            clause: "WFS",
            message: snap.inconsistent
              ? "Inconsistent EGD database"
              : "WFS evaluation did not converge",
          },
        ],
      },
    };
  }
  const posAtoms: GroundAtom[] = [];
  for (const k of snap.loKeys) {
    const a = snap.atomsByKey.get(k);
    if (a !== undefined) {
      posAtoms.push(a);
    }
  }

  const clauses: ClauseStats[] = [];
  const warnings: QueryStatsWarning[] = [];
  let states: readonly MatchState[] = [
    { env: new Map(), negKeys: [], posKeys: [] },
  ];
  let bindsSoFar: string[] = [];
  const totalStart = performance.now();

  for (let i = 0; i < goals.length; i += 1) {
    const clauseText = JSON.stringify(rawGoals[i]);
    const rowsIn = states.length;
    const t0 = performance.now();
    const res = matchBody(
      goals.slice(0, i + 1),
      posAtoms,
      snap.hiKeys,
      snap.cong,
      db.valToTerm,
      undefined,
      buildNegOracle(snap.hiKeys, snap.atomsByKey, snap.hiCong ?? snap.cong)
    );
    const ms = Math.max(0.01, performance.now() - t0);
    if (res.steering !== undefined && i === goals.length - 1) {
      return undefined;
    }
    states = res.states;
    const rowsOut = states.length;
    const outVars = new Set<string>(bindsSoFar);
    for (const st of states) {
      for (const k of st.env.keys()) {
        if (!wildcards.has(k)) {
          outVars.add(k);
        }
      }
    }
    const bindsOut = [...outVars].sort(keyCmp);
    const expansion = rowsIn > 0 ? rowsOut / rowsIn : 0;
    if (expansion > 5 && rowsOut > 10) {
      warnings.push({
        clause: clauseText,
        message: `High expansion factor (x${expansion.toFixed(1)})`,
      });
    }
    clauses.push({
      bindsIn: bindsSoFar,
      bindsOut,
      clause: clauseText,
      expansion,
      ms,
      rowsIn,
      rowsOut,
    });
    bindsSoFar = bindsOut;
  }

  const totalMs = Math.max(0.01, performance.now() - totalStart);
  const cong = snap.cong.eqs.length > 0 ? snap.cong.clone() : snap.cong;
  if (cong.eqs.length > 0 && wildcards.size > 0) {
    for (const st of states) {
      for (const [k, v] of st.env) {
        if (wildcards.has(k)) {
          cong.register(db.valToTerm(v));
        }
      }
    }
  }
  const seen = new Set<string>();
  const rows: Record<string, unknown>[] = [];
  for (const st of states) {
    const keyFields: [string, Val][] = [];
    const rec: Record<string, unknown> = {};
    for (const [k, v] of [...st.env.entries()].sort(([a], [b]) =>
      keyCmp(a, b)
    )) {
      if (wildcards.has(k)) {
        keyFields.push([
          k,
          cong.eqs.length > 0
            ? vStr(cong.find(cong.register(db.valToTerm(v))))
            : v,
        ]);
      } else {
        keyFields.push([k, v]);
        rec[k] = encodeWire(v);
      }
    }
    const rk = valKey(vObj(keyFields));
    if (!seen.has(rk)) {
      seen.add(rk);
      rows.push(rec);
    }
  }
  const topExpansions = [...clauses]
    .sort((a, b) => b.expansion - a.expansion)
    .slice(0, 3);

  return {
    rows,
    stats: {
      clauses,
      resultCount: rows.length,
      topExpansions,
      totalMs,
      warnings,
    },
  };
};
