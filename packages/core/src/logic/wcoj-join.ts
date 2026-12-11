/**
 * Worst-case optimal variable-at-a-time Generic Join (WCOJ / Free Join) over contiguous plain positive relation blocks in canonical slot order.
 */

import type { ResourceLimitError } from "@/errors/evaluation";
import type { PlanJoinAtom, PlanTupleRows } from "@/logic/planner";
import type { ResourceAccount } from "@/logic/resource";
import {
  type Atom,
  getOrSet,
  LogicVariable,
  sameValue,
  valueKey,
} from "@/logic/terms";

export interface WcojTupleRows extends PlanTupleRows {
  readonly distinctAt: (position: number) => Iterable<unknown>;
}

export interface WcojJoinAtom extends PlanJoinAtom {
  readonly rows: WcojTupleRows;
}

interface Cover {
  readonly boundPos: readonly number[];
  readonly boundVals: readonly unknown[];
  readonly card: number;
  readonly entry: WcojJoinAtom;
  readonly xPos: readonly number[];
}

export const compileJoinAtom = (
  atom: Atom,
  rows: WcojTupleRows
): WcojJoinAtom => {
  const constPos: number[] = [];
  const constVals: unknown[] = [];
  const vars = new Map<string, number[]>();
  for (const [position, arg] of atom.args.entries()) {
    if (arg instanceof LogicVariable) {
      getOrSet(vars, arg.name, () => []).push(position);
    } else {
      constPos.push(position);
      constVals.push(arg);
    }
  }
  return { atom, constPos, constVals, rows, vars };
};

export const hasSharedVariable = (atoms: readonly WcojJoinAtom[]): boolean => {
  const seen = new Set<string>();
  for (const entry of atoms) {
    for (const name of entry.vars.keys()) {
      if (seen.has(name)) {
        return true;
      }
      seen.add(name);
    }
  }
  return false;
};

const boundOfAtom = (
  entry: WcojJoinAtom,
  current: ReadonlyMap<string, unknown>
): { readonly pos: number[]; readonly vals: unknown[] } => {
  const pos = [...entry.constPos];
  const vals = [...entry.constVals];
  for (const [name, positions] of entry.vars) {
    if (current.has(name)) {
      const value = current.get(name);
      for (const p of positions) {
        pos.push(p);
        vals.push(value);
      }
    }
  }
  return { pos, vals };
};

const candidateValues = (
  rows: WcojTupleRows,
  boundPos: readonly number[],
  boundVals: readonly unknown[],
  xPos: readonly number[]
): Iterable<unknown> => {
  if (boundPos.length === 0 && xPos.length === 1) {
    return rows.distinctAt(xPos[0] as number);
  }
  const primary = xPos[0] as number;
  const unique = new Map<string, unknown>();
  for (const tuple of rows.lookup(boundPos, boundVals)) {
    const value = tuple[primary];
    if (xPos.length === 1 || xPos.every((p) => sameValue(tuple[p], value))) {
      const key = valueKey(value);
      if (!unique.has(key)) {
        unique.set(key, value);
      }
    }
  }
  return unique.values();
};

const coversForVar = (
  atoms: readonly WcojJoinAtom[],
  name: string,
  current: ReadonlyMap<string, unknown>
) => {
  const covering: Cover[] = [];
  let minCard = Number.POSITIVE_INFINITY;
  let driverIdx = 0;
  for (const entry of atoms) {
    const xPos = entry.vars.get(name);
    if (xPos === undefined) {
      continue;
    }
    const { pos: boundPos, vals: boundVals } = boundOfAtom(entry, current);
    const card =
      boundPos.length === 0
        ? entry.rows.size
        : entry.rows.count(boundPos, boundVals);
    if (card === 0) {
      return "empty" as const;
    }
    if (card < minCard) {
      minCard = card;
      driverIdx = covering.length;
    }
    covering.push({ boundPos, boundVals, card, entry, xPos });
  }
  return covering.length === 0
    ? ("empty" as const)
    : { card: minCard, covering, driverIdx, isJoin: covering.length >= 2 };
};

const pickJoinVariable = (
  atoms: readonly WcojJoinAtom[],
  remaining: readonly string[],
  current: ReadonlyMap<string, unknown>
) => {
  let best:
    | (Exclude<ReturnType<typeof coversForVar>, "empty"> & {
        readonly variable: string;
      })
    | undefined;
  for (const name of remaining) {
    const found = coversForVar(atoms, name, current);
    if (found === "empty") {
      return "empty" as const;
    }
    if (
      best === undefined ||
      (found.isJoin && !best.isJoin) ||
      (found.isJoin === best.isJoin && found.card < best.card)
    ) {
      best = { ...found, variable: name };
    }
  }
  return best ?? ("empty" as const);
};

const passesCovers = (
  covering: readonly Cover[],
  driverIdx: number,
  value: unknown
): boolean => {
  for (let i = 0; i < covering.length; i += 1) {
    if (i === driverIdx) {
      continue;
    }
    const other = covering[i] as Cover;
    if (
      other.entry.rows.count(
        [...other.boundPos, ...other.xPos],
        [...other.boundVals, ...other.xPos.map(() => value)]
      ) === 0
    ) {
      return false;
    }
  }
  return true;
};

function* genericJoinMatches(
  atoms: readonly WcojJoinAtom[],
  start: ReadonlyMap<string, unknown>,
  budget: ResourceAccount | undefined,
  errBox: { error: ResourceLimitError | undefined }
): IterableIterator<ReadonlyMap<string, unknown>> {
  const unbound: string[] = [];
  const seenVar = new Set<string>();
  for (const entry of atoms) {
    let hasFree = false;
    for (const name of entry.vars.keys()) {
      if (!start.has(name)) {
        hasFree = true;
        if (!seenVar.has(name)) {
          seenVar.add(name);
          unbound.push(name);
        }
      }
    }
    if (!hasFree) {
      const { pos, vals } = boundOfAtom(entry, start);
      if (entry.rows.count(pos, vals) === 0) {
        return;
      }
    }
  }
  if (unbound.length === 0) {
    yield start;
    return;
  }
  const current = new Map<string, unknown>(start);
  const search = function* (
    remaining: readonly string[]
  ): IterableIterator<ReadonlyMap<string, unknown>> {
    if (errBox.error !== undefined) {
      return;
    }
    if (remaining.length === 0) {
      yield new Map(current);
      return;
    }
    const picked = pickJoinVariable(atoms, remaining, current);
    if (picked === "empty") {
      return;
    }
    const driver = picked.covering[picked.driverIdx] as Cover;
    const rest = remaining.filter((name) => name !== picked.variable);
    for (const value of candidateValues(
      driver.entry.rows,
      driver.boundPos,
      driver.boundVals,
      driver.xPos
    )) {
      const tickErr = budget?.tick(1);
      if (tickErr !== undefined) {
        errBox.error = tickErr;
        return;
      }
      if (!passesCovers(picked.covering, picked.driverIdx, value)) {
        continue;
      }
      current.set(picked.variable, value);
      yield* search(rest);
      current.delete(picked.variable);
      if (errBox.error !== undefined) {
        return;
      }
    }
  };
  yield* search(unbound);
}

const compareSlots = (a: readonly number[], b: readonly number[]): number => {
  for (let i = 0; i < a.length; i += 1) {
    const diff = (a[i] as number) - (b[i] as number);
    if (diff !== 0) {
      return diff;
    }
  }
  return 0;
};

const resolvePlainTuple = (
  args: readonly unknown[],
  vars: ReadonlyMap<string, unknown>
): readonly unknown[] =>
  args.map((arg) => (arg instanceof LogicVariable ? vars.get(arg.name) : arg));

/** Builds a collision-free canonical plan cache key encoding relation names, join-variable topology, and constant values. */
export const buildJoinPlanKey = (atoms: readonly WcojJoinAtom[]): string => {
  const varIds = new Map<string, number>();
  return atoms
    .map((entry) => {
      const args = entry.atom.args
        .map((arg) => {
          if (arg instanceof LogicVariable) {
            let id = varIds.get(arg.name);
            if (id === undefined) {
              id = varIds.size;
              varIds.set(arg.name, id);
            }
            return `v${id}`;
          }
          return `c:${valueKey(arg)}`;
        })
        .join(",");
      return `${entry.atom.relation.name}(${args})`;
    })
    .join("|");
};

export interface WcojJoinOutcome {
  readonly error?: ResourceLimitError;
  readonly rows: readonly ReadonlyMap<string, unknown>[];
}

/** Runs WCOJ Generic Join for one starting assignment with cooperative budget checks and returns matches in exact canonical `flow` slot order. */
export const orderedJoinMatches = (
  atoms: readonly WcojJoinAtom[],
  start: ReadonlyMap<string, unknown>,
  budget?: ResourceAccount
): WcojJoinOutcome => {
  const found: ReadonlyMap<string, unknown>[] = [];
  const errBox: { error: ResourceLimitError | undefined } = {
    error: undefined,
  };
  for (const vars of genericJoinMatches(atoms, start, budget, errBox)) {
    if (budget !== undefined) {
      const tickErr = budget.tick(1);
      if (tickErr !== undefined) {
        return { error: tickErr, rows: [] };
      }
      const slotErr = budget.chargeSlots(vars.size || 1, 1);
      if (slotErr !== undefined) {
        return { error: slotErr, rows: [] };
      }
    }
    found.push(vars);
  }
  if (errBox.error !== undefined) {
    return { error: errBox.error, rows: [] };
  }
  if (found.length <= 1) {
    return { rows: found };
  }
  const rows = found
    .map((vars) => ({
      slots: atoms.map(({ atom, rows: r }) =>
        r.slotOf(resolvePlainTuple(atom.args, vars))
      ),
      vars,
    }))
    .sort((a, b) => compareSlots(a.slots, b.slots))
    .map((entry) => entry.vars);
  return { rows };
};
