/**
 * Stratified cone-of-influence Datalog evaluator and declarative `$derive`
 * (`unnest` / `aggregate`) processor built directly on `@lionlang/core`'s
 * `DatalogEngine`, `runEval`, and canonical value algebra.
 */

import {
  atomKey,
  type Env,
  type GroundAtom,
  type JsonExpr,
  keyCmp,
  RAT_ZERO,
  rat,
  ratAdd,
  ratCmp,
  type Val,
  vArr,
  valEq,
  valKey,
  vRat,
  type WfsSnapshot,
} from "@lionlang/core";
import { evalPureExpr, memoPureExprEval } from "./lion-hof.ts";

export interface UnnestDeriveSpec {
  readonly body: readonly JsonExpr[];
  readonly expr: JsonExpr;
  readonly head: readonly [string, ...JsonExpr[]];
  readonly kind: "unnest";
  readonly postBody?: readonly JsonExpr[];
  readonly var: string;
}

export interface AggEntry {
  readonly body?: readonly JsonExpr[];
  readonly expr: JsonExpr;
  readonly op: "count" | "countUnique" | "max" | "min" | "sum" | "unique";
  readonly var: string;
}

export interface AggregateDeriveSpec {
  readonly aggs: readonly AggEntry[];
  readonly baseBody?: readonly JsonExpr[];
  readonly body?: readonly JsonExpr[];
  readonly groupBy: readonly string[];
  readonly having?: JsonExpr;
  readonly head: readonly [string, ...JsonExpr[]];
  readonly kind: "aggregate";
}

export type DeriveSpec = AggregateDeriveSpec | UnnestDeriveSpec;

export interface PosIndex {
  readonly byRel: ReadonlyMap<string, readonly GroundAtom[]>;
  readonly byRelArg: ReadonlyMap<string, readonly GroundAtom[]>;
}

/** Builds an indexed lookup table over all true atoms in a WFS snapshot. */
export const buildSnapIndex = (snap: WfsSnapshot): PosIndex => {
  const byRel = new Map<string, GroundAtom[]>();
  const byRelArg = new Map<string, GroundAtom[]>();
  for (const k of snap.loKeys) {
    const atom = snap.atomsByKey.get(k);
    if (atom === undefined) {
      continue;
    }
    let list = byRel.get(atom.rel);
    if (list === undefined) {
      list = [];
      byRel.set(atom.rel, list);
    }
    list.push(atom);
    for (let i = 0; i < atom.args.length; i += 1) {
      const ak = `${atom.rel}#${i}=${valKey(atom.args[i] as Val)}`;
      let bucket = byRelArg.get(ak);
      if (bucket === undefined) {
        bucket = [];
        byRelArg.set(ak, bucket);
      }
      bucket.push(atom);
    }
  }
  return { byRel, byRelArg };
};

const isVar = (x: unknown): x is string =>
  typeof x === "string" && x.startsWith("?");

const resolveGoalArg = (
  arg: JsonExpr,
  bindings: ReadonlyMap<string, Val>,
  baseEnv: Env
): Val | undefined => {
  if (isVar(arg)) {
    return arg === "?_" ? undefined : bindings.get(arg);
  }
  return evalPureExpr(arg, bindings, baseEnv);
};

const collectExprVars = (
  expr: JsonExpr,
  out = new Set<string>()
): Set<string> => {
  if (isVar(expr)) {
    if (expr !== "?_") {
      out.add(expr);
    }
    return out;
  }
  if (Array.isArray(expr)) {
    if (expr[0] === "quote") {
      return out;
    }
    for (const item of expr) {
      collectExprVars(item, out);
    }
  } else if (expr !== null && typeof expr === "object") {
    for (const v of Object.values(expr)) {
      collectExprVars(v, out);
    }
  }
  return out;
};

const orderGoalsByBinding = (
  goals: readonly JsonExpr[],
  initialBound: ReadonlySet<string>
): readonly JsonExpr[] => {
  const bound = new Set(initialBound);
  const pending = [...goals];
  const ordered: JsonExpr[] = [];
  let progress = true;
  while (pending.length > 0 && progress) {
    progress = false;
    for (let i = 0; i < pending.length; i += 1) {
      const g = pending[i];
      if (!Array.isArray(g) || typeof g[0] !== "string") {
        ordered.push(g as JsonExpr);
        pending.splice(i, 1);
        i -= 1;
        progress = true;
        continue;
      }
      const op = g[0];
      if (op !== "not" && op !== "when" && op !== "bind" && op !== "=") {
        ordered.push(g);
        for (const v of collectExprVars(g)) {
          bound.add(v);
        }
        pending.splice(i, 1);
        i -= 1;
        progress = true;
      } else if (op === "bind" && g.length === 3 && typeof g[1] === "string") {
        const rhsVars = collectExprVars(g[2] as JsonExpr);
        if ([...rhsVars].every((v) => bound.has(v))) {
          ordered.push(g);
          bound.add(g[1]);
          pending.splice(i, 1);
          i -= 1;
          progress = true;
        }
      } else if (op === "=" && g.length === 3) {
        const lv = collectExprVars(g[1] as JsonExpr);
        const rv = collectExprVars(g[2] as JsonExpr);
        const leftReady = [...lv].every((v) => bound.has(v));
        const rightReady = [...rv].every((v) => bound.has(v));
        if (leftReady || rightReady) {
          ordered.push(g);
          for (const v of lv) {
            bound.add(v);
          }
          for (const v of rv) {
            bound.add(v);
          }
          pending.splice(i, 1);
          i -= 1;
          progress = true;
        }
      } else if (op === "when" || op === "not") {
        const gVars = collectExprVars(g);
        if ([...gVars].every((v) => bound.has(v))) {
          ordered.push(g);
          pending.splice(i, 1);
          i -= 1;
          progress = true;
        }
      }
    }
  }
  ordered.push(...pending);
  return ordered;
};

/** Evaluates a list of canonical 5-in-1 Datalog body goals against an indexed snapshot. */
export const matchGoalsIndexed = (
  goals: readonly JsonExpr[],
  index: PosIndex,
  snap: WfsSnapshot,
  baseEnv: Env,
  seeds: readonly Map<string, Val>[] = [new Map()]
): Map<string, Val>[] => {
  const initialBound = new Set<string>();
  if (seeds.length > 0 && seeds[0] !== undefined) {
    for (const k of seeds[0].keys()) {
      initialBound.add(k);
    }
  }
  const orderedGoals = orderGoalsByBinding(goals, initialBound);
  let states: Map<string, Val>[] = seeds.map((s) => new Map(s));
  for (const rawGoal of orderedGoals) {
    if (states.length === 0) {
      return [];
    }
    if (!Array.isArray(rawGoal) || typeof rawGoal[0] !== "string") {
      return [];
    }
    const op = rawGoal[0];
    const next: Map<string, Val>[] = [];
    if (op === "not" && rawGoal.length === 2 && Array.isArray(rawGoal[1])) {
      const inner = rawGoal[1] as readonly JsonExpr[];
      const rel = String(inner[0] ?? "");
      for (const st of states) {
        const args: Val[] = [];
        let okAll = true;
        for (let i = 1; i < inner.length; i += 1) {
          const val = resolveGoalArg(inner[i] as JsonExpr, st, baseEnv);
          if (val === undefined) {
            okAll = false;
            break;
          }
          args.push(val);
        }
        if (okAll && !snap.hiKeys.has(atomKey(rel, args))) {
          next.push(st);
        }
      }
      states = next;
      continue;
    }
    if (op === "=" && rawGoal.length === 3) {
      const leftExpr = rawGoal[1] as JsonExpr;
      const rightExpr = rawGoal[2] as JsonExpr;
      for (const st of states) {
        const lv = resolveGoalArg(leftExpr, st, baseEnv);
        const rv = resolveGoalArg(rightExpr, st, baseEnv);
        if (lv !== undefined && rv !== undefined) {
          if (valEq(lv, rv)) {
            next.push(st);
          }
        } else if (lv !== undefined && isVar(rightExpr) && rightExpr !== "?_") {
          const copy = new Map(st);
          copy.set(rightExpr, lv);
          next.push(copy);
        } else if (rv !== undefined && isVar(leftExpr) && leftExpr !== "?_") {
          const copy = new Map(st);
          copy.set(leftExpr, rv);
          next.push(copy);
        }
      }
      states = next;
      continue;
    }
    if (op === "when" && rawGoal.length === 2) {
      for (const st of states) {
        const val = evalPureExpr(rawGoal[1] as JsonExpr, st, baseEnv);
        if (val?.tag === "bool" && val.value) {
          next.push(st);
        }
      }
      states = next;
      continue;
    }
    if (
      op === "bind" &&
      rawGoal.length === 3 &&
      typeof rawGoal[1] === "string"
    ) {
      const target = rawGoal[1];
      for (const st of states) {
        const val = evalPureExpr(rawGoal[2] as JsonExpr, st, baseEnv);
        if (val === undefined) {
          continue;
        }
        const existing = st.get(target);
        if (existing === undefined) {
          const copy = new Map(st);
          copy.set(target, val);
          next.push(copy);
        } else if (valEq(existing, val)) {
          next.push(st);
        }
      }
      states = next;
      continue;
    }
    // Positive relation goal
    const rel = op;
    const rawArgs = rawGoal.slice(1) as readonly JsonExpr[];
    for (const st of states) {
      let candidates = index.byRel.get(rel) ?? [];
      if (candidates.length > 8) {
        for (let j = 0; j < rawArgs.length; j += 1) {
          const bound = resolveGoalArg(rawArgs[j] as JsonExpr, st, baseEnv);
          if (bound !== undefined) {
            const bucket =
              index.byRelArg.get(`${rel}#${j}=${valKey(bound)}`) ?? [];
            if (bucket.length < candidates.length) {
              candidates = bucket;
            }
          }
        }
      }
      for (const atom of candidates) {
        if (atom.args.length !== rawArgs.length) {
          continue;
        }
        const copy = new Map(st);
        let matched = true;
        for (let j = 0; j < rawArgs.length; j += 1) {
          const argExpr = rawArgs[j] as JsonExpr;
          const av = atom.args[j] as Val;
          if (argExpr === "?_") {
            continue;
          }
          if (isVar(argExpr)) {
            const cur = copy.get(argExpr);
            if (cur === undefined) {
              copy.set(argExpr, av);
            } else if (!valEq(cur, av)) {
              matched = false;
              break;
            }
          } else {
            const expected = evalPureExpr(argExpr, copy, baseEnv);
            if (expected === undefined || !valEq(expected, av)) {
              matched = false;
              break;
            }
          }
        }
        if (matched) {
          next.push(copy);
        }
      }
    }
    states = next;
  }
  return states;
};

const computeAggValue = (
  op: AggEntry["op"],
  vals: readonly Val[]
): Val | undefined => {
  switch (op) {
    case "count":
      return vRat(rat(BigInt(vals.length)));
    case "countUnique": {
      const seen = new Set<string>();
      for (const v of vals) {
        seen.add(valKey(v));
      }
      return vRat(rat(BigInt(seen.size)));
    }
    case "unique": {
      const seen = new Map<string, Val>();
      for (const v of vals) {
        const k = valKey(v);
        if (!seen.has(k)) {
          seen.set(k, v);
        }
      }
      const sortedKeys = [...seen.keys()].sort(keyCmp);
      return vArr(sortedKeys.map((k) => seen.get(k) as Val));
    }
    case "sum": {
      let total = RAT_ZERO;
      for (const v of vals) {
        if (v.tag !== "rat") {
          return undefined;
        }
        total = ratAdd(total, v.value);
      }
      return vRat(total);
    }
    case "min":
    case "max": {
      let best: Val | undefined;
      for (const v of vals) {
        if (v.tag !== "rat") {
          continue;
        }
        if (best === undefined) {
          best = v;
        } else if (best.tag === "rat") {
          const cmp = ratCmp(v.value, best.value);
          if ((op === "min" && cmp < 0) || (op === "max" && cmp > 0)) {
            best = v;
          }
        }
      }
      return best;
    }
    default: {
      const _exhaustive: never = op;
      return _exhaustive;
    }
  }
};

const emitHeadTuple = (
  head: readonly [string, ...JsonExpr[]],
  bindings: ReadonlyMap<string, Val>,
  baseEnv: Env
): GroundAtom | undefined => {
  const rel = head[0];
  const args: Val[] = [];
  for (let i = 1; i < head.length; i += 1) {
    const val = evalPureExpr(head[i] as JsonExpr, bindings, baseEnv);
    if (val === undefined) {
      return undefined;
    }
    args.push(val);
  }
  return { rel, args };
};

/** Evaluates a single declarative `$derive` (`unnest` or `aggregate`) spec against `snap`. */
export const evalDeriveSpec = (
  spec: DeriveSpec,
  index: PosIndex,
  snap: WfsSnapshot,
  baseEnv: Env
): GroundAtom[] => {
  const out: GroundAtom[] = [];
  if (spec.kind === "unnest") {
    const preRows = matchGoalsIndexed(spec.body, index, snap, baseEnv);
    for (const row of preRows) {
      const arrVal = memoPureExprEval(spec.expr, row, () =>
        evalPureExpr(spec.expr, row, baseEnv)
      );
      if (arrVal?.tag !== "arr") {
        continue;
      }
      for (const item of arrVal.items) {
        const bound = new Map(row);
        const existing = bound.get(spec.var);
        if (existing !== undefined && !valEq(existing, item)) {
          continue;
        }
        bound.set(spec.var, item);
        const postRows =
          spec.postBody && spec.postBody.length > 0
            ? matchGoalsIndexed(spec.postBody, index, snap, baseEnv, [bound])
            : [bound];
        for (const finalRow of postRows) {
          const atom = emitHeadTuple(spec.head, finalRow, baseEnv);
          if (atom !== undefined) {
            out.push(atom);
          }
        }
      }
    }
    return out;
  }

  if (spec.baseBody !== undefined) {
    const outerRows = matchGoalsIndexed(spec.baseBody, index, snap, baseEnv);
    for (const outer of outerRows) {
      const combined = new Map(outer);
      let okAgg = true;
      for (const agg of spec.aggs) {
        const innerRows = agg.body
          ? matchGoalsIndexed(agg.body, index, snap, baseEnv, [outer])
          : [outer];
        const vals: Val[] = [];
        for (const ir of innerRows) {
          const val = evalPureExpr(agg.expr, ir, baseEnv);
          if (val !== undefined) {
            vals.push(val);
          }
        }
        const computed = computeAggValue(agg.op, vals);
        if (computed === undefined) {
          okAgg = false;
          break;
        }
        combined.set(agg.var, computed);
      }
      if (!okAgg) {
        continue;
      }
      if (spec.having !== undefined) {
        const hv = evalPureExpr(spec.having, combined, baseEnv);
        if (hv?.tag !== "bool" || !hv.value) {
          continue;
        }
      }
      const atom = emitHeadTuple(spec.head, combined, baseEnv);
      if (atom !== undefined) {
        out.push(atom);
      }
    }
    return out;
  }

  const rows = matchGoalsIndexed(spec.body ?? [], index, snap, baseEnv);
  if (rows.length === 0) {
    return out;
  }
  const groups = new Map<string, Map<string, Val>[]>();
  for (const row of rows) {
    const gk = spec.groupBy
      .map((gv) => {
        const v = row.get(gv);
        return v === undefined ? "" : valKey(v);
      })
      .join("\0");
    let bucket = groups.get(gk);
    if (bucket === undefined) {
      bucket = [];
      groups.set(gk, bucket);
    }
    bucket.push(row);
  }
  for (const bucket of groups.values()) {
    const first = bucket[0] as Map<string, Val>;
    const groupEnv = new Map<string, Val>();
    for (const gv of spec.groupBy) {
      const v = first.get(gv);
      if (v !== undefined) {
        groupEnv.set(gv, v);
      }
    }
    // Preserve any functional head dependencies shared across the group
    for (const [k, v] of first) {
      if (!groupEnv.has(k)) {
        groupEnv.set(k, v);
      }
    }
    let okAgg = true;
    for (const agg of spec.aggs) {
      const vals: Val[] = [];
      for (const r of bucket) {
        const val = evalPureExpr(agg.expr, r, baseEnv);
        if (val !== undefined) {
          vals.push(val);
        }
      }
      const computed = computeAggValue(agg.op, vals);
      if (computed === undefined) {
        okAgg = false;
        break;
      }
      groupEnv.set(agg.var, computed);
    }
    if (!okAgg) {
      continue;
    }
    if (spec.having !== undefined) {
      const hv = evalPureExpr(spec.having, groupEnv, baseEnv);
      if (hv?.tag !== "bool" || !hv.value) {
        continue;
      }
    }
    const atom = emitHeadTuple(spec.head, groupEnv, baseEnv);
    if (atom !== undefined) {
      out.push(atom);
    }
  }
  return out;
};
