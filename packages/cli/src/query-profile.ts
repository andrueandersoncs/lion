/**
 * Live clause-by-clause Datalog query profiler (`profileQueryExpression`)
 * powering `lion --profile-tree` over `@lionlang/core`'s `DatalogEngine`.
 */

import {
  type BodyGoal,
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
} from "@lionlang/core";
import type {
  ClauseStats,
  QueryStatsEnvelope,
  QueryStatsWarning,
} from "./profiler-tree.ts";

const toBodyGoal = (
  spec: JsonExpr,
  env: Env,
  state: KernelState
): BodyGoal | undefined => {
  if (!Array.isArray(spec) || typeof spec[0] !== "string") {
    return undefined;
  }
  const parseArg = (a: JsonExpr): LogicArg | undefined => {
    if (typeof a === "string" && a.startsWith("?")) {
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
  const parseRel = (g: JsonExpr): RelGoal | undefined => {
    if (!Array.isArray(g) || typeof g[0] !== "string") {
      return undefined;
    }
    const args: LogicArg[] = [];
    for (let i = 1; i < g.length; i += 1) {
      const a = parseArg(g[i] as JsonExpr);
      if (a === undefined) {
        return undefined;
      }
      args.push(a);
    }
    return { args, rel: g[0] };
  };

  if (spec[0] === "not" && spec.length === 2) {
    const inner = parseRel(spec[1] as JsonExpr);
    return inner === undefined ? undefined : { goal: inner, tag: "neg" };
  }
  if (spec[0] === "=" && spec.length === 3) {
    const left = parseArg(spec[1] as JsonExpr);
    const right = parseArg(spec[2] as JsonExpr);
    return left === undefined || right === undefined
      ? undefined
      : { left, right, tag: "eq" };
  }
  if (spec[0] === "when" || spec[0] === "bind") {
    return undefined;
  }
  const pos = parseRel(spec);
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
  for (const g of rawGoals) {
    const parsed = toBodyGoal(g, env, state);
    if (parsed === undefined) {
      return undefined;
    }
    goals.push(parsed);
  }

  const snap = db.evaluateWFS();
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
      db.valToTerm
    );
    const ms = Math.max(0.01, performance.now() - t0);
    states = res.states;
    const rowsOut = states.length;
    const outVars = new Set<string>(bindsSoFar);
    for (const st of states) {
      for (const k of st.env.keys()) {
        if (!k.startsWith("?__w")) {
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
  const rows = states.map((st) => {
    const rec: Record<string, unknown> = {};
    for (const [k, v] of [...st.env.entries()].sort(([a], [b]) =>
      keyCmp(a, b)
    )) {
      if (!k.startsWith("?__w")) {
        rec[k] = encodeWire(v);
      }
    }
    return rec;
  });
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
