/**
 * Verified cost-based bitmask DP join planner, adaptive 4x drift cache, cycle detector, and predicate selectivity estimator.
 */

import {
  clampSampleSelectivityPct,
  estimateProbeOutput,
  MAX_DP_JOIN_ATOMS,
  PREDICATE_SAMPLE_SIZE,
  shouldReplanForDrift,
  shouldUseDpJoinOrder,
} from "@/logic/planner-kernel";
import { type Atom, LogicVariable } from "@/logic/terms";

export interface PlanTupleRows {
  readonly count: (
    positions: readonly number[],
    values: readonly unknown[]
  ) => number;
  readonly lookup: (
    positions: readonly number[],
    values: readonly unknown[]
  ) => Iterable<readonly unknown[]>;
  readonly size: number;
  readonly slotOf: (tuple: readonly unknown[]) => number;
}

export interface PlanJoinAtom {
  readonly atom: Atom;
  readonly constPos: readonly number[];
  readonly constVals: readonly unknown[];
  readonly rows: PlanTupleRows;
  readonly vars: ReadonlyMap<string, readonly number[]>;
}

export interface OrderedJoinPlan {
  readonly estimatedCost: number;
  readonly estimatedRows: number;
  readonly order: readonly number[];
}

interface CachedJoinOrder {
  readonly order: readonly number[];
  readonly plannedCounts: readonly number[];
}

const PLAN_CACHE_MAX = 128;

/** Adaptive join plan cache invalidating automatically when any relation count drifts by >= 4x. */
export class AdaptivePlanCache {
  private readonly cache = new Map<string, CachedJoinOrder>();

  get(
    key: string,
    currentCounts: readonly number[]
  ): readonly number[] | undefined {
    const hit = this.cache.get(key);
    if (
      hit === undefined ||
      hit.plannedCounts.length !== currentCounts.length
    ) {
      return undefined;
    }
    for (let i = 0; i < currentCounts.length; i += 1) {
      if (
        shouldReplanForDrift(
          hit.plannedCounts[i] as number,
          currentCounts[i] as number
        )
      ) {
        this.cache.delete(key);
        return undefined;
      }
    }
    return hit.order;
  }

  set(
    key: string,
    order: readonly number[],
    plannedCounts: readonly number[]
  ): void {
    if (this.cache.size >= PLAN_CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) {
        this.cache.delete(oldest);
      }
    }
    this.cache.set(key, { order, plannedCounts: [...plannedCounts] });
  }

  clear(): void {
    this.cache.clear();
  }
}

export const isAtomKeyCovered = (
  entry: PlanJoinAtom,
  boundVars: ReadonlySet<string>
): boolean => {
  const key = entry.atom.relation.key;
  if (key === undefined || key.length === 0) {
    return false;
  }
  for (const col of key) {
    const arg = entry.atom.args[col];
    if (arg instanceof LogicVariable && !boundVars.has(arg.name)) {
      return false;
    }
  }
  return true;
};

const countSharedVars = (
  entry: PlanJoinAtom,
  boundVars: ReadonlySet<string>
): number => {
  let shared = 0;
  for (const name of entry.vars.keys()) {
    if (boundVars.has(name)) {
      shared += 1;
    }
  }
  return shared;
};

export const atomInitialCard = (
  entry: PlanJoinAtom,
  startVars: ReadonlyMap<string, unknown>
): number => {
  const pos = [...entry.constPos];
  const vals = [...entry.constVals];
  for (const [name, positions] of entry.vars) {
    if (startVars.has(name)) {
      const val = startVars.get(name);
      for (const p of positions) {
        pos.push(p);
        vals.push(val);
      }
    }
  }
  return pos.length === 0 ? entry.rows.size : entry.rows.count(pos, vals);
};

const collectMaskVars = (
  atoms: readonly PlanJoinAtom[],
  mask: number,
  startVars: ReadonlyMap<string, unknown>
): Set<string> => {
  const bound = new Set<string>(startVars.keys());
  for (let i = 0; i < atoms.length; i += 1) {
    if ((mask & (1 << i)) !== 0) {
      for (const name of (atoms[i] as PlanJoinAtom).vars.keys()) {
        bound.add(name);
      }
    }
  }
  return bound;
};

const orderJoinGreedy = (
  atoms: readonly PlanJoinAtom[],
  initCards: readonly number[],
  startVars: ReadonlyMap<string, unknown>
): OrderedJoinPlan => {
  const remaining = new Set<number>(atoms.map((_, i) => i));
  const order: number[] = [];
  const bound = new Set<string>(startVars.keys());
  let currentCard = 1;
  let totalCost = 0;
  while (remaining.size > 0) {
    let bestIdx = -1;
    let bestEst = Number.POSITIVE_INFINITY;
    for (const idx of remaining) {
      const entry = atoms[idx] as PlanJoinAtom;
      const card = initCards[idx] as number;
      const est =
        order.length === 0
          ? card
          : estimateProbeOutput(
              currentCard,
              card,
              isAtomKeyCovered(entry, bound),
              countSharedVars(entry, bound)
            );
      if (est < bestEst) {
        bestEst = est;
        bestIdx = idx;
      }
    }
    remaining.delete(bestIdx);
    order.push(bestIdx);
    currentCard = bestEst;
    totalCost += bestEst;
    for (const name of (atoms[bestIdx] as PlanJoinAtom).vars.keys()) {
      bound.add(name);
    }
  }
  return { estimatedCost: totalCost, estimatedRows: currentCard, order };
};

const runBitmaskDp = (
  atoms: readonly PlanJoinAtom[],
  initCards: readonly number[],
  startVars: ReadonlyMap<string, unknown>
): OrderedJoinPlan => {
  const n = atoms.length;
  const size = 1 << n;
  const dpCost = new Float64Array(size).fill(Number.POSITIVE_INFINITY);
  const dpCard = new Float64Array(size);
  const dpLast = new Int8Array(size).fill(-1);
  for (let i = 0; i < n; i += 1) {
    const m = 1 << i;
    dpCost[m] = initCards[i] as number;
    dpCard[m] = initCards[i] as number;
    dpLast[m] = i;
  }
  for (let mask = 1; mask < size; mask += 1) {
    if ((mask & (mask - 1)) === 0) {
      continue;
    }
    for (let i = 0; i < n; i += 1) {
      if ((mask & (1 << i)) === 0) {
        continue;
      }
      const prev = mask ^ (1 << i);
      const prevCost = dpCost[prev] as number;
      if (!Number.isFinite(prevCost)) {
        continue;
      }
      const prevVars = collectMaskVars(atoms, prev, startVars);
      const entry = atoms[i] as PlanJoinAtom;
      const outCard = estimateProbeOutput(
        dpCard[prev] as number,
        initCards[i] as number,
        isAtomKeyCovered(entry, prevVars),
        countSharedVars(entry, prevVars)
      );
      const nextCost = prevCost + outCard;
      if (nextCost < (dpCost[mask] as number)) {
        dpCost[mask] = nextCost;
        dpCard[mask] = outCard;
        dpLast[mask] = i;
      }
    }
  }
  const order: number[] = [];
  let cur = size - 1;
  while (cur > 0) {
    const last = dpLast[cur] as number;
    order.push(last);
    cur ^= 1 << last;
  }
  order.reverse();
  return {
    estimatedCost: dpCost[size - 1] as number,
    estimatedRows: dpCard[size - 1] as number,
    order,
  };
};

/** Computes optimal join order using exact bitmask DP (`n <= 12`, verified via `shouldUseDpJoinOrder`) or greedy fallback (`n > 12`). */
export const orderJoinAtoms = (
  atoms: readonly PlanJoinAtom[],
  startVars: ReadonlyMap<string, unknown> = new Map()
): OrderedJoinPlan => {
  const n = atoms.length;
  if (n === 0) {
    return { estimatedCost: 0, estimatedRows: 0, order: [] };
  }
  const initCards = atoms.map((a) => atomInitialCard(a, startVars));
  if (n === 1) {
    const c = initCards[0] as number;
    return { estimatedCost: c, estimatedRows: c, order: [0] };
  }
  return shouldUseDpJoinOrder(n, MAX_DP_JOIN_ATOMS)
    ? runBitmaskDp(atoms, initCards, startVars)
    : orderJoinGreedy(atoms, initCards, startVars);
};

/** True when a join block forms an unanchored cycle (no constants, >= 3 atoms, every variable shared >= 2x) where WCOJ Generic Join beats binary probe joins. */
export const isUnanchoredCycle = (
  atoms: readonly PlanJoinAtom[],
  startVars: ReadonlyMap<string, unknown>
): boolean => {
  if (atoms.length < 3 || startVars.size > 0) {
    return false;
  }
  const varDegrees = new Map<string, number>();
  let totalIncidences = 0;
  for (const entry of atoms) {
    if (entry.constPos.length > 0) {
      return false;
    }
    for (const name of entry.vars.keys()) {
      varDegrees.set(name, (varDegrees.get(name) ?? 0) + 1);
      totalIncidences += 1;
    }
  }
  let sharedVars = 0;
  for (const deg of varDegrees.values()) {
    if (deg >= 2) {
      sharedVars += 1;
    }
  }
  return sharedVars >= 3 && totalIncidences >= atoms.length + varDegrees.size;
};

/** Samples up to 64 prefix rows to estimate selectivity percentage `[1, 100]` for a filter predicate. */
export const estimateSampleSelectivity = (
  rows: Iterable<readonly unknown[]>,
  test: (row: readonly unknown[]) => boolean
): number => {
  let seen = 0;
  let matched = 0;
  for (const row of rows) {
    if (seen >= PREDICATE_SAMPLE_SIZE) {
      break;
    }
    seen += 1;
    if (test(row)) {
      matched += 1;
    }
  }
  return seen === 0
    ? 100
    : clampSampleSelectivityPct(
        Math.round((matched * PREDICATE_SAMPLE_SIZE) / seen)
      );
};
