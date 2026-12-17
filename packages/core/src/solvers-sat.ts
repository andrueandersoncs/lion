/**
 * UNTRUSTED CDCL-style SAT Solver emitting LRAT-hinted `RupStep[]` UNSAT proofs
 * (or exact satisfying Boolean assignments).
 *
 * Every UNSAT result is verified mechanically by `checkRupCert` in `proof-kernel.ts`
 * before being reported as proved.
 */
import {
  type Clause,
  type CNF,
  checkRupCert,
  type Lit,
  negLit,
  type RupStep,
} from "./proof-kernel.ts";

export type SatResult =
  | { readonly status: "sat"; readonly model: ReadonlyMap<number, boolean> }
  | { readonly status: "unsat"; readonly steps: readonly RupStep[] };

interface TrailEntry {
  readonly level: number;
  readonly lit: Lit;
  readonly reasonIdx: number | undefined; // undefined for decision literals
}

const litEval = (
  assign: ReadonlyMap<number, boolean>,
  l: Lit
): boolean | undefined => {
  const v = assign.get(l.v);
  if (v === undefined) {
    return undefined;
  }
  return l.pos ? v : !v;
};

/**
 * Solves CNF with unit propagation, conflict-driven clause learning,
 * and exact LRAT hint replay verified against `checkRupCert`.
 */
export const solveSat = (cnf: CNF, maxConflicts = 20_000): SatResult => {
  if (cnf.length === 0) {
    return { status: "sat", model: new Map() };
  }
  const clauses: Clause[] = [...cnf];
  const steps: RupStep[] = [];
  const vars = new Set<number>();
  for (let i = 0; i < clauses.length; i++) {
    const cl = clauses[i] as Clause;
    if (cl.length === 0) {
      return { status: "unsat", steps: [{ clause: [], hints: [i] }] };
    }
    for (const l of cl) {
      vars.add(l.v);
    }
  }
  const varList = [...vars].sort((a, b) => a - b);

  const assign = new Map<number, boolean>();
  const levelOf = new Map<number, number>();
  const trail: TrailEntry[] = [];
  let level = 0;

  const enqueue = (lit: Lit, reasonIdx: number | undefined): boolean => {
    const cur = litEval(assign, lit);
    if (cur !== undefined) {
      return cur;
    }
    assign.set(lit.v, lit.pos);
    levelOf.set(lit.v, level);
    trail.push({ lit, level, reasonIdx });
    return true;
  };

  const backtrack = (targetLevel: number): void => {
    while (trail.length > 0) {
      const top = trail.at(-1) as TrailEntry;
      if (top.level <= targetLevel) {
        break;
      }
      trail.pop();
      assign.delete(top.lit.v);
      levelOf.delete(top.lit.v);
    }
    level = targetLevel;
  };

  /** Runs unit propagation; returns conflicting clause index or undefined. */
  const propagate = (): number | undefined => {
    let changed = true;
    while (changed) {
      changed = false;
      for (let i = 0; i < clauses.length; i++) {
        const cl = clauses[i] as Clause;
        let sat = false;
        let unassignedCount = 0;
        let lastUnassigned: Lit | undefined;
        for (const l of cl) {
          const ev = litEval(assign, l);
          if (ev === true) {
            sat = true;
            break;
          }
          if (ev === undefined) {
            unassignedCount += 1;
            lastUnassigned = l;
          }
        }
        if (sat) {
          continue;
        }
        if (unassignedCount === 0) {
          return i;
        }
        if (unassignedCount === 1 && lastUnassigned !== undefined) {
          enqueue(lastUnassigned, i);
          changed = true;
        }
      }
    }
    return undefined;
  };

  /**
   * Builds a learned clause (negation of active decision literals involved in the conflict)
   * and exact topological LRAT hints that replay from `¬learned` to `conflictIdx`.
   */
  const analyzeConflict = (
    conflictIdx: number
  ): { learned: Clause; hints: number[]; backLevel: number } => {
    const neededVars = new Set<number>();
    const reasonSet = new Set<number>();
    const decisions = new Map<number, Lit>();
    const trailPosByVar = new Map<number, number>();
    for (let i = 0; i < trail.length; i++) {
      const e = trail[i] as TrailEntry;
      trailPosByVar.set(e.lit.v, i);
    }
    for (const l of clauses[conflictIdx] as Clause) {
      neededVars.add(l.v);
    }
    for (let i = trail.length - 1; i >= 0; i--) {
      const e = trail[i] as TrailEntry;
      if (!neededVars.has(e.lit.v)) {
        continue;
      }
      if (e.reasonIdx === undefined) {
        decisions.set(e.lit.v, e.lit);
      } else {
        reasonSet.add(i);
        for (const l of clauses[e.reasonIdx] as Clause) {
          if (l.v !== e.lit.v) {
            neededVars.add(l.v);
          }
        }
      }
    }
    // Topological forward order of propagation hints, ending with conflictIdx
    const hints: number[] = [];
    for (let i = 0; i < trail.length; i++) {
      if (reasonSet.has(i)) {
        const rIdx = (trail[i] as TrailEntry).reasonIdx;
        if (rIdx !== undefined) {
          hints.push(rIdx);
        }
      }
    }
    hints.push(conflictIdx);

    const learned: Lit[] = [];
    const levels: number[] = [];
    for (const [v, dLit] of decisions) {
      learned.push(negLit(dLit));
      levels.push(levelOf.get(v) ?? 0);
    }
    levels.sort((a, b) => b - a);
    const backLevel = levels.length <= 1 ? 0 : (levels[1] as number);
    return { learned, hints, backLevel };
  };

  let conflicts = 0;
  while (conflicts < maxConflicts) {
    const conflictIdx = propagate();
    if (conflictIdx !== undefined) {
      conflicts += 1;
      const { learned, hints, backLevel } = analyzeConflict(conflictIdx);
      const step: RupStep = { clause: learned, hints };
      steps.push(step);
      clauses.push(learned);
      if (learned.length === 0) {
        if (!checkRupCert(cnf, steps)) {
          throw new Error("Internal SAT solver RUP verification failure");
        }
        return { status: "unsat", steps };
      }
      backtrack(backLevel);
      continue;
    }
    // Pick next unassigned variable
    let nextVar: number | undefined;
    for (const v of varList) {
      if (!assign.has(v)) {
        nextVar = v;
        break;
      }
    }
    if (nextVar === undefined) {
      return { status: "sat", model: new Map(assign) };
    }
    level += 1;
    enqueue({ v: nextVar, pos: true }, undefined);
  }
  throw new Error(`SAT solver exceeded conflict budget (${maxConflicts})`);
};
