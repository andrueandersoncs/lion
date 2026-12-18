/**
 * Trusted De Bruijn Temporal Checkers (Primitives 6, 7, 8 of `DeBruijnKernel.lean`):
 *   6. `checkFinInvariant`  — non-vacuous, serial inductive safety checker
 *   6b. `checkFinKInduction` — non-vacuous, serial k-induction safety checker (`Temporal.k_induction_sound`)
 *   7. `checkFinRanking`    — non-vacuous, act ⊆ step well-founded ranking liveness
 *   8. `checkFinRefinement` — non-vacuous stuttering refinement (with ghost-state guard!)
 */

export interface FinSys {
  readonly init: ReadonlySet<string>;
  readonly states: readonly string[];
  readonly step: ReadonlyMap<string, ReadonlySet<string>>;
}

export const checkFinInvariant = (
  sys: FinSys,
  inv: ReadonlySet<string>,
  prop: ReadonlySet<string>
): boolean => {
  const stateSet = new Set(sys.states);
  if (sys.init.size === 0) {
    return false;
  }
  for (const s0 of sys.init) {
    if (!(stateSet.has(s0) && inv.has(s0))) {
      return false;
    }
  }
  for (const s of inv) {
    if (!(stateSet.has(s) && prop.has(s))) {
      return false;
    }
    const nexts = sys.step.get(s);
    if (nexts === undefined || nexts.size === 0) {
      return false; // Seriality: rejects deadlocked phantom safety!
    }
    for (const t of nexts) {
      if (!(stateSet.has(t) && inv.has(t))) {
        return false;
      }
    }
  }
  return true;
};

/**
 * Executable De Bruijn checker for k-induction safety (`k >= 1`) over finite serial systems.
 * Mirrors `Temporal.k_induction_sound` and `CheckerSoundnessV2.checkKInduction_sound`:
 *   1. Non-vacuous `init` and valid integer `k >= 1`.
 *   2. Every `prop` state in `sys.states` is serial within `sys.states`.
 *   3. Base case: every state reachable in `0 .. k-1` steps from `init` satisfies `prop`.
 *   4. Inductive step: every `k`-step chain `s_0 -> ... -> s_{k-1} -> s_k` with `s_0..s_{k-1} ∈ prop`
 *      satisfies `s_k ∈ prop` (exact O(k * (|V| + |E|)) DP).
 */
export const checkFinKInduction = (
  sys: FinSys,
  prop: ReadonlySet<string>,
  k: number
): boolean => {
  if (!Number.isInteger(k) || k < 1 || sys.init.size === 0) {
    return false;
  }
  const stateSet = new Set(sys.states);
  for (const s of sys.states) {
    if (!prop.has(s)) {
      continue;
    }
    const nexts = sys.step.get(s);
    if (nexts === undefined || nexts.size === 0) {
      return false;
    }
    for (const t of nexts) {
      if (!stateSet.has(t)) {
        return false;
      }
    }
  }
  let front = new Set<string>();
  for (const s0 of sys.init) {
    if (!(stateSet.has(s0) && prop.has(s0))) {
      return false;
    }
    front.add(s0);
  }
  for (let d = 1; d < k; d += 1) {
    const nextFront = new Set<string>();
    for (const s of front) {
      const nexts = sys.step.get(s);
      if (nexts === undefined || nexts.size === 0) {
        return false;
      }
      for (const t of nexts) {
        if (!(stateSet.has(t) && prop.has(t))) {
          return false;
        }
        nextFront.add(t);
      }
    }
    front = nextFront;
  }
  let chain = new Set<string>(sys.states.filter((s) => prop.has(s)));
  for (let d = 1; d < k; d += 1) {
    const nextChain = new Set<string>();
    for (const s of chain) {
      for (const t of sys.step.get(s) ?? []) {
        if (stateSet.has(t) && prop.has(t)) {
          nextChain.add(t);
        }
      }
    }
    chain = nextChain;
  }
  for (const s of chain) {
    for (const t of sys.step.get(s) ?? []) {
      if (!(stateSet.has(t) && prop.has(t))) {
        return false;
      }
    }
  }
  return true;
};

export const checkFinRanking = (
  sys: FinSys,
  inv: ReadonlySet<string>,
  goal: ReadonlySet<string>,
  act: ReadonlyMap<string, ReadonlySet<string>>,
  rank: ReadonlyMap<string, bigint>
): boolean => {
  const allSet = new Set(sys.states);
  if (!checkFinInvariant(sys, inv, allSet)) {
    return false;
  }
  for (const [s, targets] of act) {
    const stepTargets = sys.step.get(s);
    if (stepTargets === undefined) {
      return false;
    }
    for (const t of targets) {
      if (!stepTargets.has(t)) {
        return false;
      }
    }
  }
  for (const s of inv) {
    if (goal.has(s)) {
      continue;
    }
    const rs = rank.get(s);
    if (rs === undefined || rs < 0n) {
      return false;
    }
    const actTargets = act.get(s);
    if (actTargets === undefined || actTargets.size === 0) {
      return false;
    }
    const stepTargets = sys.step.get(s) ?? new Set<string>();
    for (const t of stepTargets) {
      if (goal.has(t)) {
        continue;
      }
      const rt = rank.get(t);
      if (rt === undefined || rt < 0n || rt > rs) {
        return false;
      }
    }
    for (const t of actTargets) {
      if (goal.has(t)) {
        continue;
      }
      const rt = rank.get(t);
      if (rt === undefined || rt < 0n || rt >= rs) {
        return false;
      }
    }
  }
  return true;
};

export const checkFinRefinement = (
  conc: FinSys,
  abs: FinSys,
  map: ReadonlyMap<string, string>
): boolean => {
  if (conc.init.size === 0) {
    return false;
  }
  const concSet = new Set(conc.states);
  const absSet = new Set(abs.states);
  for (const c0 of conc.init) {
    const a0 = map.get(c0);
    if (
      !concSet.has(c0) ||
      a0 === undefined ||
      !absSet.has(a0) ||
      !abs.init.has(a0)
    ) {
      return false;
    }
  }
  for (const c of conc.states) {
    const ac = map.get(c);
    if (ac === undefined || !absSet.has(ac)) {
      return false;
    }
    for (const c2 of conc.step.get(c) ?? []) {
      if (!concSet.has(c2)) {
        return false; // Rejects ghost concrete transitions outside conc.states!
      }
      const ac2 = map.get(c2);
      if (ac2 === undefined || !absSet.has(ac2)) {
        return false;
      }
      const absNexts = abs.step.get(ac);
      const isAbsStep = absNexts?.has(ac2) ?? false;
      if (!isAbsStep && ac !== ac2) {
        return false;
      }
    }
  }
  return true;
};
