/**
 * Sound provenance-cut lower-bound analyzer for `@lionlang/factory` counterfactual planning.
 *
 * Computes admissible lower bounds (`h(S)`) and disjoint hitting-set cuts from
 * verified Datalog monotonicity and `why` provenance trees:
 * - Shrinking-only relations (monotone, no base relation added by any action):
 *   any holding derivation tree remains valid until at least one of its base leaves is retracted.
 * - Immutable-guarded negated growing-only relations (e.g. `unfilled(?s) :- vacancy(?s), not filled(?s)`):
 *   every holding instance remains true until an action adds a base support for its negated growing atom.
 */

import type { JsonExpr, WfsSnapshot } from "@lionlang/core";
import { quoteFactTuple, valToJs } from "./lion-bindings.ts";
import type { FactoryDatabase } from "./lion-db.ts";
import {
  type AllowedChange,
  atomKeyFromRaw,
  holdsGoal,
  type MakeTrueProblem,
} from "./lion-planner-types.ts";
import { whyDb } from "./lion-runtime.ts";
import { extractWhyBaseFacts } from "./lion-why.ts";

interface SimpleRuleInfo {
  readonly body: readonly JsonExpr[];
  readonly head: readonly JsonExpr[];
  readonly headRel: string;
}

export interface PlannerCutContext {
  readonly addedRels: ReadonlySet<string>;
  readonly allRulesByHead: ReadonlyMap<string, readonly SimpleRuleInfo[]>;
  readonly growingOnlyRels: ReadonlySet<string>;
  readonly immutableRels: ReadonlySet<string>;
  readonly retractedRels: ReadonlySet<string>;
  readonly retractIndexByKey: ReadonlyMap<string, readonly number[]>;
  readonly shrinkingOnlyRels: ReadonlySet<string>;
  readonly trackedAtomKeys: readonly string[];
}

const isVar = (x: unknown): x is string =>
  typeof x === "string" && x.startsWith("?");

const literalValue = (expr: JsonExpr): unknown => {
  if (Array.isArray(expr) && expr.length === 2 && expr[0] === "quote") {
    return expr[1];
  }
  return expr;
};

const isRelAtom = (expr: JsonExpr): expr is readonly JsonExpr[] =>
  Array.isArray(expr) &&
  expr.length >= 1 &&
  typeof expr[0] === "string" &&
  expr[0] !== "not" &&
  expr[0] !== "when" &&
  expr[0] !== "bind" &&
  expr[0] !== "exists" &&
  expr[0] !== "=";

/** Precomputes monotonicity and action-impact metadata once per `makeTrue` call. */
export const buildCutContext = (
  baseDb: FactoryDatabase,
  problem: MakeTrueProblem
): PlannerCutContext => {
  const addedRels = new Set<string>();
  const retractedRels = new Set<string>();
  const retractIndexByKey = new Map<string, number[]>();
  const trackedSet = new Set<string>();

  for (let i = 0; i < problem.actions.length; i += 1) {
    const act = problem.actions[i] as AllowedChange;
    const rel = act.edit[1][0];
    const key = atomKeyFromRaw(act.edit[1]);
    trackedSet.add(key);
    if (act.edit[0] === "fact") {
      addedRels.add(rel);
    } else {
      retractedRels.add(rel);
      let list = retractIndexByKey.get(key);
      if (!list) {
        list = [];
        retractIndexByKey.set(key, list);
      }
      list.push(i);
    }
  }

  const allRulesByHead = new Map<string, SimpleRuleInfo[]>();
  const directPos = new Map<string, Set<string>>();
  const directNeg = new Map<string, Set<string>>();
  const hasAgg = new Set<string>();

  for (const rExpr of baseDb.ruleExprs) {
    if (!Array.isArray(rExpr) || rExpr[0] !== "rule" || rExpr.length < 3) {
      continue;
    }
    const head = rExpr[2] as readonly JsonExpr[];
    if (!Array.isArray(head) || typeof head[0] !== "string") {
      continue;
    }
    const headRel = head[0];
    const body = rExpr.slice(3) as readonly JsonExpr[];
    let list = allRulesByHead.get(headRel);
    if (!list) {
      list = [];
      allRulesByHead.set(headRel, list);
    }
    list.push({ body, head, headRel });

    let pos = directPos.get(headRel);
    if (!pos) {
      pos = new Set();
      directPos.set(headRel, pos);
    }
    let neg = directNeg.get(headRel);
    if (!neg) {
      neg = new Set();
      directNeg.set(headRel, neg);
    }
    for (const g of body) {
      if (Array.isArray(g) && g[0] === "not" && Array.isArray(g[1])) {
        if (typeof g[1][0] === "string") {
          neg.add(g[1][0]);
        }
      } else if (isRelAtom(g)) {
        pos.add(g[0] as string);
      }
    }
  }
  for (const spec of baseDb.derives.values()) {
    if (spec.kind === "aggregate") {
      hasAgg.add(spec.head[0]);
    }
  }

  const allRels = new Set<string>([
    ...baseDb.relations.keys(),
    ...allRulesByHead.keys(),
    ...addedRels,
    ...retractedRels,
  ]);

  const coneCache = new Map<
    string,
    { readonly deps: Set<string>; readonly monotone: boolean }
  >();
  const analyzeCone = (rel: string) => {
    const cached = coneCache.get(rel);
    if (cached) {
      return cached;
    }
    const deps = new Set<string>([rel]);
    const queue = [rel];
    let monotone = !hasAgg.has(rel);
    while (queue.length > 0) {
      const cur = queue.pop() as string;
      if (hasAgg.has(cur) || (directNeg.get(cur)?.size ?? 0) > 0) {
        monotone = false;
      }
      for (const nxt of [
        ...(directPos.get(cur) ?? []),
        ...(directNeg.get(cur) ?? []),
      ]) {
        if (!deps.has(nxt)) {
          deps.add(nxt);
          queue.push(nxt);
        }
      }
    }
    const res = { deps, monotone };
    coneCache.set(rel, res);
    return res;
  };

  const shrinkingOnlyRels = new Set<string>();
  const growingOnlyRels = new Set<string>();
  const immutableRels = new Set<string>();
  for (const rel of allRels) {
    const { deps, monotone } = analyzeCone(rel);
    let touchesAdded = false;
    let touchesRetracted = false;
    for (const d of deps) {
      if (addedRels.has(d)) {
        touchesAdded = true;
      }
      if (retractedRels.has(d)) {
        touchesRetracted = true;
      }
    }
    if (!(touchesAdded || touchesRetracted) && monotone) {
      immutableRels.add(rel);
    }
    if (monotone && !touchesAdded) {
      shrinkingOnlyRels.add(rel);
    }
    if (monotone && !touchesRetracted) {
      growingOnlyRels.add(rel);
    }
  }

  return {
    addedRels,
    allRulesByHead,
    growingOnlyRels,
    immutableRels,
    retractIndexByKey,
    retractedRels,
    shrinkingOnlyRels,
    trackedAtomKeys: [...trackedSet].sort(),
  };
};

/** Exact base-state signature over all action-touched atoms (O(|actions|)). */
export const actionStateSignature = (
  ctx: PlannerCutContext,
  db: FactoryDatabase
): string => {
  let sig = "";
  for (const k of ctx.trackedAtomKeys) {
    sig += db.engine.baseFacts.has(k) ? "1" : "0";
  }
  return sig;
};

const matchHeadPattern = (
  head: readonly JsonExpr[],
  targetArgs: readonly unknown[]
): Map<string, unknown> | null => {
  if (head.length - 1 !== targetArgs.length) {
    return null;
  }
  const env = new Map<string, unknown>();
  for (let i = 1; i < head.length; i += 1) {
    const h = head[i] as JsonExpr;
    const tv = targetArgs[i - 1];
    if (isVar(h)) {
      if (h !== "?_") {
        const prev = env.get(h);
        if (prev !== undefined && JSON.stringify(prev) !== JSON.stringify(tv)) {
          return null;
        }
        env.set(h, tv);
      }
    } else if (JSON.stringify(literalValue(h)) !== JSON.stringify(tv)) {
      return null;
    }
  }
  return env;
};

const substituteAtom = (
  atom: readonly JsonExpr[],
  env: ReadonlyMap<string, unknown>
): readonly unknown[] | null => {
  const out: unknown[] = [atom[0]];
  for (let i = 1; i < atom.length; i += 1) {
    const arg = atom[i] as JsonExpr;
    if (isVar(arg)) {
      if (!env.has(arg)) {
        return null;
      }
      out.push(env.get(arg));
    } else {
      out.push(literalValue(arg));
    }
  }
  return out;
};

/** Collects all unused `fact` action indices that can contribute to growing-only ground atom `target`. */
const collectGrowingSupportActions = (
  ctx: PlannerCutContext,
  targetRel: string,
  targetArgs: readonly (unknown | undefined)[],
  used: ReadonlySet<number>,
  problem: MakeTrueProblem,
  visited = new Set<string>()
): number[] => {
  const sig = `${targetRel}:${JSON.stringify(targetArgs)}`;
  if (visited.has(sig)) {
    return [];
  }
  visited.add(sig);
  const out = new Set<number>();
  for (let i = 0; i < problem.actions.length; i += 1) {
    if (used.has(i)) {
      continue;
    }
    const act = problem.actions[i] as AllowedChange;
    if (act.edit[0] !== "fact" || act.edit[1][0] !== targetRel) {
      continue;
    }
    const actArgs = act.edit[1].slice(1);
    if (actArgs.length !== targetArgs.length) {
      continue;
    }
    let ok = true;
    for (let j = 0; j < targetArgs.length; j += 1) {
      if (
        targetArgs[j] !== undefined &&
        JSON.stringify(actArgs[j]) !== JSON.stringify(targetArgs[j])
      ) {
        ok = false;
        break;
      }
    }
    if (ok) {
      out.add(i);
    }
  }
  for (const r of ctx.allRulesByHead.get(targetRel) ?? []) {
    if (r.head.length - 1 !== targetArgs.length) {
      continue;
    }
    const env = new Map<string, unknown>();
    let matched = true;
    for (let i = 1; i < r.head.length; i += 1) {
      const h = r.head[i] as JsonExpr;
      const tv = targetArgs[i - 1];
      if (tv === undefined) {
        continue;
      }
      if (isVar(h)) {
        if (h !== "?_") {
          env.set(h, tv);
        }
      } else if (JSON.stringify(literalValue(h)) !== JSON.stringify(tv)) {
        matched = false;
        break;
      }
    }
    if (!matched) {
      continue;
    }
    for (const g of r.body) {
      if (!isRelAtom(g)) {
        continue;
      }
      const gRel = g[0] as string;
      const gArgs = g
        .slice(1)
        .map((a) =>
          isVar(a) ? (env.has(a) ? env.get(a) : undefined) : literalValue(a)
        );
      for (const idx of collectGrowingSupportActions(
        ctx,
        gRel,
        gArgs,
        used,
        problem,
        visited
      )) {
        out.add(idx);
      }
    }
  }
  return [...out].sort((a, b) => a - b);
};

const atomsInRel = (
  snap: WfsSnapshot,
  rel: string
): readonly (readonly unknown[])[] => {
  const out: (readonly unknown[])[] = [];
  for (const k of snap.loKeys) {
    const a = snap.atomsByKey.get(k);
    if (a && a.rel === rel) {
      out.push([a.rel, ...a.args.map(valToJs)]);
    }
  }
  return out;
};

const addShrinkingCutsForAtom = (
  ctx: PlannerCutContext,
  db: FactoryDatabase,
  snap: WfsSnapshot,
  negAtom: readonly unknown[],
  used: ReadonlySet<number>,
  cuts: number[][]
): void => {
  const rel = negAtom[0] as string;
  const rules = ctx.allRulesByHead.get(rel) ?? [];
  // If 0-ary wrapper over a single positive shrinking relation (e.g. has_bypass :- bypass(?_, ?_)),
  // extract one independent cut per holding instance of the inner relation!
  if (
    negAtom.length === 1 &&
    rules.length === 1 &&
    rules[0]?.body.length === 1 &&
    isRelAtom(rules[0].body[0] as JsonExpr)
  ) {
    const innerRel = (rules[0].body[0] as readonly JsonExpr[])[0] as string;
    if (ctx.shrinkingOnlyRels.has(innerRel)) {
      for (const inst of atomsInRel(snap, innerRel)) {
        const tree = whyDb(db, quoteFactTuple(inst));
        const leaves = extractWhyBaseFacts(tree);
        const cut = new Set<number>();
        for (const leaf of leaves) {
          const leafKey = atomKeyFromRaw(
            leaf as readonly [string, ...unknown[]]
          );
          for (const idx of ctx.retractIndexByKey.get(leafKey) ?? []) {
            if (!used.has(idx)) {
              cut.add(idx);
            }
          }
        }
        cuts.push([...cut].sort((a, b) => a - b));
      }
      return;
    }
  }
  const tree = whyDb(db, quoteFactTuple(negAtom));
  const leaves = extractWhyBaseFacts(tree);
  const cut = new Set<number>();
  for (const leaf of leaves) {
    const leafKey = atomKeyFromRaw(leaf as readonly [string, ...unknown[]]);
    for (const idx of ctx.retractIndexByKey.get(leafKey) ?? []) {
      if (!used.has(idx)) {
        cut.add(idx);
      }
    }
  }
  cuts.push([...cut].sort((a, b) => a - b));
};

const addNegGrowingCutsForAtom = (
  ctx: PlannerCutContext,
  snap: WfsSnapshot,
  negAtom: readonly unknown[],
  used: ReadonlySet<number>,
  problem: MakeTrueProblem,
  cuts: number[][]
): void => {
  const rel = negAtom[0] as string;
  const rules = ctx.allRulesByHead.get(rel) ?? [];
  if (
    negAtom.length === 1 &&
    rules.length === 1 &&
    rules[0]?.body.length === 1
  ) {
    const body0 = rules[0].body[0] as JsonExpr;
    if (isRelAtom(body0)) {
      const innerRel = body0[0] as string;
      const innerRules = ctx.allRulesByHead.get(innerRel) ?? [];
      if (innerRules.length === 1) {
        const ir = innerRules[0] as SimpleRuleInfo;
        const posGoals = ir.body.filter(isRelAtom);
        const negGoals = ir.body.filter(
          (g): g is readonly ["not", readonly JsonExpr[]] =>
            Array.isArray(g) && g[0] === "not" && Array.isArray(g[1])
        );
        if (
          negGoals.length === 1 &&
          posGoals.length + negGoals.length === ir.body.length &&
          posGoals.every((g) => ctx.immutableRels.has(g[0] as string)) &&
          ctx.growingOnlyRels.has(negGoals[0]?.[1][0] as string)
        ) {
          const targetNeg = negGoals[0]?.[1] as readonly JsonExpr[];
          for (const inst of atomsInRel(snap, innerRel)) {
            const env = matchHeadPattern(ir.head, inst.slice(1));
            if (!env) {
              continue;
            }
            const mRel = targetNeg[0] as string;
            const mArgs = targetNeg
              .slice(1)
              .map((a) =>
                isVar(a)
                  ? env.has(a)
                    ? env.get(a)
                    : undefined
                  : literalValue(a)
              );
            cuts.push(
              collectGrowingSupportActions(ctx, mRel, mArgs, used, problem)
            );
          }
        }
      }
    }
  }
};

/** Computes verified sound hitting-set cuts and an admissible remaining-cost lower bound. */
export const computeSoundCuts = (
  ctx: PlannerCutContext,
  db: FactoryDatabase,
  snap: WfsSnapshot,
  used: ReadonlySet<number>,
  problem: MakeTrueProblem
): {
  readonly cuts: readonly (readonly number[])[];
  readonly lowerBound: number;
} => {
  if (holdsGoal(snap, problem.goal)) {
    return { cuts: [], lowerBound: 0 };
  }
  const goal = problem.goal;
  if (goal[0] === "not" || goal[0] === "and" || goal[0] === "or") {
    return { cuts: [], lowerBound: 0 };
  }
  const goalRel = goal[0] as string;
  const goalArgs = goal.slice(1);
  const rules = ctx.allRulesByHead.get(goalRel) ?? [];
  const rawCuts: number[][] = [];

  if (rules.length === 1) {
    const r = rules[0] as SimpleRuleInfo;
    const env = matchHeadPattern(r.head, goalArgs);
    if (env) {
      for (const g of r.body) {
        if (Array.isArray(g) && g[0] === "not" && Array.isArray(g[1])) {
          const negAtom = substituteAtom(g[1] as readonly JsonExpr[], env);
          if (!negAtom) {
            continue;
          }
          const holds = snap.loKeys.has(
            atomKeyFromRaw(negAtom as readonly [string, ...unknown[]])
          );
          if (!holds) {
            continue;
          }
          const negRel = negAtom[0] as string;
          if (ctx.shrinkingOnlyRels.has(negRel)) {
            addShrinkingCutsForAtom(ctx, db, snap, negAtom, used, rawCuts);
          } else {
            addNegGrowingCutsForAtom(
              ctx,
              snap,
              negAtom,
              used,
              problem,
              rawCuts
            );
          }
        }
      }
    }
  }

  // Deduplicate cuts and detect immediate dead-ends (empty cut).
  const uniqueMap = new Map<string, number[]>();
  for (const cut of rawCuts) {
    if (cut.length === 0) {
      return { cuts: [[]], lowerBound: Number.POSITIVE_INFINITY };
    }
    uniqueMap.set(cut.join(","), cut);
  }
  const cuts = [...uniqueMap.values()];
  if (cuts.length === 0) {
    return { cuts: [], lowerBound: 0 };
  }

  // Greedy pairwise-disjoint packing for a 100% admissible lower bound.
  const minCostOf = (cut: readonly number[]): number =>
    Math.min(...cut.map((i) => (problem.actions[i] as AllowedChange).cost));

  cuts.sort((a, b) => a.length - b.length || minCostOf(b) - minCostOf(a));
  const claimed = new Set<number>();
  let lowerBound = 0;
  for (const cut of cuts) {
    if (cut.some((i) => claimed.has(i))) {
      continue;
    }
    for (const i of cut) {
      claimed.add(i);
    }
    lowerBound += minCostOf(cut);
  }
  return { cuts, lowerBound };
};
