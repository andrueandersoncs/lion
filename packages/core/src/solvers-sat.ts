/**
 * UNTRUSTED CDCL SAT Solver with 2-Watched Literals, 1-UIP Conflict Learning,
 * VSIDS Activity Branching, and Luby Restarts emitting exact LRAT-hinted
 * `RupStep[]` UNSAT proofs (`QueryAndSolverOpt.lean`).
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
  readonly reasonIdx: number | undefined;
}

const litId = (l: Lit): string => `${l.pos ? "+" : "-"}${l.v}`;
const litEval = (
  a: ReadonlyMap<number, boolean>,
  l: Lit
): boolean | undefined => {
  const v = a.get(l.v);
  return v === undefined ? undefined : l.pos ? v : !v;
};
const luby = (i: number): number => {
  let k = 1;
  while ((1 << k) - 1 < i) {
    k += 1;
  }
  return i === (1 << k) - 1 ? 1 << (k - 1) : luby(i - (1 << (k - 1)) + 1);
};

export const solveSat = (cnf: CNF, maxConflicts = 20_000): SatResult => {
  if (cnf.length === 0) {
    return { status: "sat", model: new Map() };
  }
  const wClauses: (Lit[] | undefined)[] = Array.from({ length: cnf.length });
  const steps: RupStep[] = [];
  const watches = new Map<string, number[]>();
  const vars = new Set<number>();
  const assign = new Map<number, boolean>();
  const levelOf = new Map<number, number>();
  const activity = new Map<number, number>();
  const trail: TrailEntry[] = [];
  let [qHead, level, actInc] = [0, 0, 1];

  const addWatch = (l: Lit, ci: number): void => {
    const k = litId(l);
    const ws = watches.get(k);
    ws ? ws.push(ci) : watches.set(k, [ci]);
  };
  const enqueue = (lit: Lit, reasonIdx: number | undefined): boolean => {
    const cur = litEval(assign, lit);
    if (cur !== undefined) {
      return cur;
    }
    assign.set(lit.v, lit.pos);
    levelOf.set(lit.v, level);
    trail.push({ level, lit, reasonIdx });
    return true;
  };
  const finishUnsat = (): SatResult => {
    if (!checkRupCert(cnf, steps)) {
      throw new Error("Internal SAT solver RUP verification failure");
    }
    return { status: "unsat", steps };
  };
  const analyze = (conflictIdx: number) => {
    const [seen, resolved, learned]: [Set<number>, Set<number>, Lit[]] = [
      new Set(),
      new Set(),
      [],
    ];
    let countAtLevel = 0;
    const touch = (cl: readonly Lit[]): void => {
      for (const l of cl) {
        if (seen.has(l.v)) {
          continue;
        }
        seen.add(l.v);
        const nextAct = (activity.get(l.v) ?? 0) + actInc;
        activity.set(l.v, nextAct);
        if (nextAct > 1e100) {
          for (const [k, a] of activity) {
            activity.set(k, a * 1e-100);
          }
          actInc *= 1e-100;
        }
        const lv = levelOf.get(l.v) ?? 0;
        if (level > 0 && lv === level) {
          countAtLevel += 1;
        } else if (lv > 0) {
          learned.push(l);
        }
      }
    };
    touch(wClauses[conflictIdx] ?? (cnf[conflictIdx] as Clause));
    let uipLit: Lit | undefined;
    let i = trail.length - 1;
    for (; level > 0 && i >= 0; i--) {
      const e = trail[i] as TrailEntry;
      if (!seen.has(e.lit.v) || e.level !== level) {
        continue;
      }
      if (countAtLevel === 1) {
        uipLit = negLit(e.lit);
        i -= 1;
        break;
      }
      countAtLevel -= 1;
      if (e.reasonIdx !== undefined) {
        resolved.add(i);
        touch(wClauses[e.reasonIdx] ?? (cnf[e.reasonIdx] as Clause));
      }
    }
    for (; i >= 0; i--) {
      const e = trail[i] as TrailEntry;
      if (e.level === 0 && seen.has(e.lit.v) && e.reasonIdx !== undefined) {
        resolved.add(i);
        for (const l of wClauses[e.reasonIdx] ?? (cnf[e.reasonIdx] as Clause)) {
          if (l.v !== e.lit.v) {
            seen.add(l.v);
          }
        }
      }
    }
    const hints = trail
      .flatMap((e, t) =>
        resolved.has(t) && e.reasonIdx !== undefined ? [e.reasonIdx] : []
      )
      .concat(conflictIdx);
    const clause = uipLit ? [uipLit, ...learned] : learned;
    let [backLevel, bestPos] = [0, 1];
    for (let k = 1; k < clause.length; k++) {
      const lv = levelOf.get((clause[k] as Lit).v) ?? 0;
      if (lv > backLevel) {
        [backLevel, bestPos] = [lv, k];
      }
    }
    if (clause.length >= 2 && bestPos !== 1) {
      [clause[1], clause[bestPos]] = [clause[bestPos] as Lit, clause[1] as Lit];
    }
    actInc /= 0.95;
    return { backLevel, hints, learned: clause };
  };
  const install = (
    cl: Lit[],
    ci: number,
    assertFirst: boolean
  ): SatResult | undefined => {
    if (cl.length === 1) {
      if (!enqueue(cl[0] as Lit, ci)) {
        steps.push({ clause: [], hints: analyze(ci).hints });
        return finishUnsat();
      }
    } else {
      addWatch(cl[0] as Lit, ci);
      addWatch(cl[1] as Lit, ci);
      if (assertFirst) {
        enqueue(cl[0] as Lit, ci);
      }
    }
    return undefined;
  };

  for (let i = 0; i < cnf.length; i++) {
    const raw = cnf[i] as Clause;
    if (raw.length === 0) {
      steps.push({ clause: [], hints: [i] });
      return finishUnsat();
    }
    const [seen, dedup]: [Set<string>, Lit[]] = [new Set(), []];
    let taut = false;
    for (const l of raw) {
      vars.add(l.v);
      const k = litId(l);
      if (seen.has(litId(negLit(l)))) {
        taut = true;
      }
      if (!seen.has(k)) {
        seen.add(k);
        dedup.push(l);
      }
    }
    if (taut) {
      continue;
    }
    const ci = dedup.length < raw.length ? wClauses.length : i;
    if (dedup.length < raw.length) {
      steps.push({ clause: [...dedup], hints: [i] });
      wClauses.push(dedup);
    } else {
      wClauses[i] = dedup;
    }
    const stop = install(dedup, ci, false);
    if (stop) {
      return stop;
    }
  }

  const varList = [...vars].sort((a, b) => a - b);
  const backtrack = (target: number): void => {
    while (trail.length > 0 && (trail.at(-1) as TrailEntry).level > target) {
      const v = (trail.pop() as TrailEntry).lit.v;
      assign.delete(v);
      levelOf.delete(v);
    }
    [qHead, level] = [Math.min(qHead, trail.length), target];
  };
  const propagate = (): number | undefined => {
    while (qHead < trail.length) {
      const fLit = negLit((trail[qHead++] as TrailEntry).lit);
      const list = watches.get(litId(fLit));
      if (!list?.length) {
        continue;
      }
      let [w, conflict]: [number, number | undefined] = [0, undefined];
      for (const ci of list) {
        if (conflict !== undefined) {
          list[w++] = ci;
          continue;
        }
        const cl = wClauses[ci] as Lit[];
        if ((cl[0] as Lit).v === fLit.v && (cl[0] as Lit).pos === fLit.pos) {
          [cl[0], cl[1]] = [cl[1] as Lit, cl[0] as Lit];
        }
        const first = cl[0] as Lit;
        if (litEval(assign, first) === true) {
          list[w++] = ci;
          continue;
        }
        const k = cl.findIndex(
          (c, j) => j >= 2 && litEval(assign, c) !== false
        );
        if (k !== -1) {
          const cand = cl[k] as Lit;
          [cl[1], cl[k]] = [cand, cl[1] as Lit];
          addWatch(cand, ci);
          continue;
        }
        list[w++] = ci;
        if (litEval(assign, first) === false) {
          conflict = ci;
        } else {
          enqueue(first, ci);
        }
      }
      list.length = w;
      if (conflict !== undefined) {
        qHead = trail.length;
        return conflict;
      }
    }
    return undefined;
  };

  let [conflicts, restartNum, nextRestart] = [0, 1, 64];
  while (conflicts <= maxConflicts) {
    const conflictIdx = propagate();
    if (conflictIdx !== undefined) {
      conflicts += 1;
      if (conflicts > maxConflicts) {
        break;
      }
      const { backLevel, hints, learned } = analyze(conflictIdx);
      const newIdx = wClauses.length;
      steps.push({ clause: [...learned], hints });
      wClauses.push(learned);
      if (learned.length === 0) {
        return finishUnsat();
      }
      backtrack(backLevel);
      const stop = install(learned, newIdx, true);
      if (stop) {
        return stop;
      }
      if (backLevel > 0 && conflicts >= nextRestart) {
        restartNum += 1;
        nextRestart = conflicts + luby(restartNum) * 64;
        backtrack(0);
      }
      continue;
    }
    let [nextVar, bestAct]: [number | undefined, number] = [undefined, -1];
    for (const v of varList) {
      const a = assign.has(v) ? -2 : (activity.get(v) ?? 0);
      if (a > bestAct) {
        [nextVar, bestAct] = [v, a];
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
