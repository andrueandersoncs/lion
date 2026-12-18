/**
 * Layer 3: Temporal Model Checking, Fairness (WF/SF), Stuttering Refinement,
 * Safety-Only Scalarset Symmetry, Symbolic Safety, and Active Disambiguation.
 * Mirrors `.lion/proofs/kernel-v2/{Temporal,Fairness,Refinement,ActiveDisambiguation}.lean`.
 *
 * Positive proofs emit De Bruijn certificates checked by `proof-kernel.ts`.
 */
import {
  checkFinInvariant,
  checkFinRanking,
  checkProof,
  type FinSys,
  type ProofCert,
  type ProofClaim,
} from "./proof-kernel.ts";
import { type SmtProblem, solveSmt } from "./solvers.ts";
import {
  checkSymmetryWithSafety,
  reconstructPath,
  type SymmetryCheckResult,
  tarjanSCCs,
} from "./temporal-refinement.ts";

export {
  type DisambiguationResult,
  findDistinguishingProbe,
  type Hypothesis,
  type Observation,
} from "./disambiguate.ts";
export {
  checkKInduction,
  checkRefinement,
  type KInductionResult,
  type RefinementResult,
  type SymmetryCheckResult,
} from "./temporal-refinement.ts";

/* ── 1. Explicit-State Safety & Shortest Counterexample Trace ──────────── */

export type SafetyResult =
  | {
      readonly status: "safe";
      readonly cert: ProofCert;
      readonly reachable: ReadonlySet<string>;
    }
  | {
      readonly status: "counterexample";
      readonly kind: "vacuous" | "unsafe" | "deadlock";
      readonly trace: readonly string[];
    };

/** Checks non-vacuous, serial safety `□prop`; emits verified `inv` cert or shortest trace. */
export const checkSafety = (
  sys: FinSys,
  prop: ReadonlySet<string>
): SafetyResult => {
  if (sys.init.size === 0) {
    return { status: "counterexample", kind: "vacuous", trace: [] };
  }
  const stateSet = new Set(sys.states);
  const visited = new Set<string>();
  const parent = new Map<string, string | null>();
  const queue: string[] = [];

  for (const s0 of sys.init) {
    if (!stateSet.has(s0)) {
      return { status: "counterexample", kind: "unsafe", trace: [s0] };
    }
    visited.add(s0);
    parent.set(s0, null);
    queue.push(s0);
  }

  let head = 0;
  while (head < queue.length) {
    const s = queue[head] as string;
    head += 1;
    if (!prop.has(s)) {
      return {
        status: "counterexample",
        kind: "unsafe",
        trace: reconstructPath(parent, s),
      };
    }
    const nexts = sys.step.get(s);
    if (nexts === undefined || nexts.size === 0) {
      return {
        status: "counterexample",
        kind: "deadlock",
        trace: reconstructPath(parent, s),
      };
    }
    for (const t of nexts) {
      if (!stateSet.has(t)) {
        return {
          status: "counterexample",
          kind: "unsafe",
          trace: [...reconstructPath(parent, s), t],
        };
      }
      if (!visited.has(t)) {
        visited.add(t);
        parent.set(t, s);
        queue.push(t);
      }
    }
  }

  const cert: ProofCert = { tag: "inv", inv: visited };
  if (!checkFinInvariant(sys, visited, prop)) {
    throw new Error("Internal safety invariant verification failure");
  }
  return { status: "safe", cert, reachable: visited };
};

/* ── 2. Symbolic Inductive Safety via Proof-Producing DPLL(T) ──────────── */

export interface SymbolicSafetyProblem {
  /** Must be UNSAT: `Inv(x) /\ Step(x, x') /\ ¬Inv(x')` */
  readonly consecution: SmtProblem;
  /** Must be UNSAT: `Init(x) /\ ¬Inv(x)` */
  readonly initiation: SmtProblem;
  /** Must be SAT: `Init(x)` (enforces non-vacuity!) */
  readonly nonVacuousInit: SmtProblem;
  /** Must be UNSAT: `Inv(x) /\ ¬Prop(x)` */
  readonly property: SmtProblem;
}

export type SymbolicSafetyResult =
  | {
      readonly status: "proved";
      readonly cert: ProofCert;
      readonly claim: ProofClaim;
    }
  | {
      readonly status: "failed";
      readonly stage: string;
      readonly detail: string;
    };

export const checkSymbolicSafety = (
  p: SymbolicSafetyProblem
): SymbolicSafetyResult => {
  const nv = solveSmt(p.nonVacuousInit);
  if (nv.status !== "sat") {
    return {
      status: "failed",
      stage: "nonVacuousInit",
      detail: "Initial predicate is not satisfiable",
    };
  }
  const initRes = solveSmt(p.initiation);
  if (initRes.status !== "unsat") {
    return {
      status: "failed",
      stage: "initiation",
      detail: "Init does not imply Inv",
    };
  }
  const consRes = solveSmt(p.consecution);
  if (consRes.status !== "unsat") {
    return {
      status: "failed",
      stage: "consecution",
      detail: "Inv is not inductive under Step",
    };
  }
  const propRes = solveSmt(p.property);
  if (propRes.status !== "unsat") {
    return {
      status: "failed",
      stage: "property",
      detail: "Inv does not imply Prop",
    };
  }
  const cert: ProofCert = {
    tag: "combineAnd",
    left: { tag: "combineAnd", left: initRes.cert, right: consRes.cert },
    right: propRes.cert,
  };
  const claim: ProofClaim = {
    tag: "conj",
    left: { tag: "conj", left: initRes.claim, right: consRes.claim },
    right: propRes.claim,
  };
  if (!checkProof(cert, claim)) {
    throw new Error(
      "Internal symbolic safety certificate verification failure"
    );
  }
  return { status: "proved", cert, claim };
};

/* ── 3. Tarjan SCC Generalized Büchi WF/SF Fair-Lasso & Ranking Liveness ─ */

export interface FairnessConstraint {
  readonly act: ReadonlyMap<string, ReadonlySet<string>>;
  readonly kind: "WF" | "SF";
  readonly name: string;
}

export type LivenessResult =
  | {
      readonly status: "live";
      readonly cert?: ProofCert;
      readonly verifiedRanking: boolean;
    }
  | {
      readonly status: "counterexample";
      readonly kind:
        | "vacuous"
        | "out-of-domain"
        | "phantom-action"
        | "deadlock"
        | "fair-lasso";
      readonly prefix: readonly string[];
      readonly cycle: readonly string[];
      readonly detail?: string;
    };

const isActionSubsetOfStep = (
  act: ReadonlyMap<string, ReadonlySet<string>>,
  step: ReadonlyMap<string, ReadonlySet<string>>
): boolean => {
  for (const [s, targets] of act) {
    const st = step.get(s);
    if (st === undefined) {
      return false;
    }
    for (const t of targets) {
      if (!st.has(t)) {
        return false;
      }
    }
  }
  return true;
};

/**
 * Checks eventual liveness `◇goal` under arbitrary Weak (`WF`) and Strong (`SF`) fairness.
 * Rejects phantom actions (`act ⊄ step`). Finds exact fair-lasso counterexamples via
 * Generalized Büchi SCC pruning, or emits a De Bruijn `ranking` certificate when certified!
 */
export const checkFairLiveness = (
  sys: FinSys,
  goal: ReadonlySet<string>,
  fairness: readonly FairnessConstraint[]
): LivenessResult => {
  if (sys.init.size === 0) {
    return { status: "counterexample", kind: "vacuous", prefix: [], cycle: [] };
  }
  for (const f of fairness) {
    if (!isActionSubsetOfStep(f.act, sys.step)) {
      return {
        status: "counterexample",
        kind: "phantom-action",
        prefix: [],
        cycle: [],
        detail: `Fairness action "${f.name}" contains transition not in sys.step`,
      };
    }
  }

  // Verify all init & reachable states belong to sys.states (rejects ghost states!)
  const stateSet = new Set(sys.states);
  const reachable = new Set<string>();
  const parent = new Map<string, string | null>();
  const queue: string[] = [];
  for (const s0 of sys.init) {
    if (!stateSet.has(s0)) {
      return {
        status: "counterexample",
        kind: "out-of-domain",
        prefix: [s0],
        cycle: [],
        detail: `Initial state "${s0}" is not in sys.states`,
      };
    }
    reachable.add(s0);
    parent.set(s0, null);
    queue.push(s0);
  }
  let head = 0;
  while (head < queue.length) {
    const s = queue[head] as string;
    head += 1;
    const nexts = sys.step.get(s);
    if (nexts === undefined || nexts.size === 0) {
      return {
        status: "counterexample",
        kind: "deadlock",
        prefix: reconstructPath(parent, s),
        cycle: [],
      };
    }
    for (const t of nexts) {
      if (!stateSet.has(t)) {
        return {
          status: "counterexample",
          kind: "out-of-domain",
          prefix: [...reconstructPath(parent, s), t],
          cycle: [],
          detail: `Target state "${t}" is not in sys.states`,
        };
      }
      if (!reachable.has(t)) {
        reachable.add(t);
        parent.set(t, s);
        queue.push(t);
      }
    }
  }

  // Build ¬goal subgraph reachable without passing through goal
  const nonGoalReach = new Set<string>();
  const ngParent = new Map<string, string | null>();
  const ngQueue: string[] = [];
  for (const s0 of sys.init) {
    if (!goal.has(s0)) {
      nonGoalReach.add(s0);
      ngParent.set(s0, null);
      ngQueue.push(s0);
    }
  }
  let ngHead = 0;
  while (ngHead < ngQueue.length) {
    const s = ngQueue[ngHead] as string;
    ngHead += 1;
    for (const t of sys.step.get(s) ?? []) {
      if (!(goal.has(t) || nonGoalReach.has(t))) {
        nonGoalReach.add(t);
        ngParent.set(t, s);
        ngQueue.push(t);
      }
    }
  }

  // Iteratively prune SCCs violating any SF constraint (Emerson-Lei fair SCC fixpoint!)
  const findFairSCC = (candidateNodes: Set<string>): string[] | undefined => {
    const worklist: Set<string>[] = [candidateNodes];
    while (worklist.length > 0) {
      const sub = worklist.pop() as Set<string>;
      const adj = new Map<string, Set<string>>();
      for (const u of sub) {
        const outs = new Set<string>();
        for (const v of sys.step.get(u) ?? []) {
          if (sub.has(v)) {
            outs.add(v);
          }
        }
        adj.set(u, outs);
      }
      const sccs = tarjanSCCs([...sub], adj);
      for (const scc of sccs) {
        const sccSet = new Set(scc);
        // Must have at least one internal edge (nontrivial cycle)
        let hasEdge = false;
        for (const u of scc) {
          for (const v of adj.get(u) ?? []) {
            if (sccSet.has(v)) {
              hasEdge = true;
              break;
            }
          }
          if (hasEdge) {
            break;
          }
        }
        if (!hasEdge) {
          continue;
        }
        // Check WF & SF satisfaction on this SCC
        let allFair = true;
        let sfPruneStates: Set<string> | undefined;
        for (const f of fairness) {
          let internalActEdge = false;
          for (const u of scc) {
            for (const v of f.act.get(u) ?? []) {
              if (sccSet.has(v)) {
                internalActEdge = true;
                break;
              }
            }
            if (internalActEdge) {
              break;
            }
          }
          if (internalActEdge) {
            continue;
          }
          if (f.kind === "WF") {
            // WF satisfied without firing iff SOME state in SCC has f.act disabled!
            const continuouslyEnabled = scc.every(
              (u) => (f.act.get(u)?.size ?? 0) > 0
            );
            if (continuouslyEnabled) {
              allFair = false;
              break; // No sub-SCC of `scc` can disable f.act either since EVERY state enables it!
            }
          } else {
            // SF satisfied without firing iff NO state in SCC enables f.act!
            const enabledHere = scc.filter(
              (u) => (f.act.get(u)?.size ?? 0) > 0
            );
            if (enabledHere.length > 0) {
              allFair = false;
              // Sub-SCCs avoiding enabledHere could still be SF-fair!
              sfPruneStates = new Set(
                scc.filter((u) => (f.act.get(u)?.size ?? 0) === 0)
              );
              break;
            }
          }
        }
        if (allFair) {
          return scc;
        }
        if (sfPruneStates !== undefined && sfPruneStates.size > 0) {
          worklist.push(sfPruneStates);
        }
      }
    }
    return undefined;
  };

  const badScc = findFairSCC(nonGoalReach);
  if (badScc !== undefined) {
    const sccSet = new Set(badScc);
    const bfsPathInScc = (from: string, to: string): string[] => {
      const p = new Map<string, string | null>([[from, null]]);
      const q = [from];
      let h = 0;
      while (h < q.length) {
        const u = q[h] as string;
        h += 1;
        for (const v of sys.step.get(u) ?? []) {
          if (!sccSet.has(v)) {
            continue;
          }
          if (v === to) {
            return [...reconstructPath(p, u), to];
          }
          if (!p.has(v)) {
            p.set(v, u);
            q.push(v);
          }
        }
      }
      return [from, to];
    };
    const entry = badScc[0] as string;
    const prefix = reconstructPath(ngParent, entry);
    // Build a true directed transition cycle visiting every state AND one internal fair edge per active constraint
    const cycle: string[] = [entry];
    let cur = entry;
    for (let i = 1; i < badScc.length; i++) {
      const nextTarget = badScc[i] as string;
      const seg = bfsPathInScc(cur, nextTarget);
      cycle.push(...seg.slice(1));
      cur = nextTarget;
    }
    for (const f of fairness) {
      let witness: readonly [string, string] | undefined;
      for (const u of badScc) {
        for (const v of f.act.get(u) ?? []) {
          if (sccSet.has(v)) {
            witness = [u, v];
            break;
          }
        }
        if (witness !== undefined) {
          break;
        }
      }
      if (witness !== undefined) {
        const [wu, wv] = witness;
        let alreadyTraversed = false;
        for (let i = 0; i + 1 < cycle.length; i++) {
          if (cycle[i] === wu && cycle[i + 1] === wv) {
            alreadyTraversed = true;
            break;
          }
        }
        if (!alreadyTraversed) {
          if (cur !== wu) {
            const toU = bfsPathInScc(cur, wu);
            cycle.push(...toU.slice(1));
          }
          cycle.push(wv);
          cur = wv;
        }
      }
    }
    const closing = bfsPathInScc(cur, entry);
    cycle.push(...closing.slice(1));
    return {
      status: "counterexample",
      kind: "fair-lasso",
      prefix,
      cycle,
    };
  }

  // Try to synthesize a De Bruijn `ranking` certificate when a single WF action proves progress
  if (fairness.length === 1 && fairness[0]?.kind === "WF") {
    const wfAct = fairness[0].act;
    const rank = new Map<string, bigint>();
    // Compute shortest backward distance to `goal` along `wfAct` edges
    const rev = new Map<string, Set<string>>();
    for (const u of reachable) {
      for (const v of wfAct.get(u) ?? []) {
        let s = rev.get(v);
        if (s === undefined) {
          s = new Set();
          rev.set(v, s);
        }
        s.add(u);
      }
    }
    const q: string[] = [];
    for (const s of reachable) {
      if (goal.has(s)) {
        rank.set(s, 0n);
        q.push(s);
      }
    }
    let qh = 0;
    while (qh < q.length) {
      const cur = q[qh] as string;
      qh += 1;
      const curR = rank.get(cur) as bigint;
      for (const prev of rev.get(cur) ?? []) {
        if (!rank.has(prev)) {
          rank.set(prev, curR + 1n);
          q.push(prev);
        }
      }
    }
    if (checkFinRanking(sys, reachable, goal, wfAct, rank)) {
      return {
        status: "live",
        cert: { tag: "ranking", inv: reachable, rank },
        verifiedRanking: true,
      };
    }
  }
  return { status: "live", verifiedRanking: false };
};

/**
 * Scalarset symmetry quotient reduction — STRICTLY restricted to SAFETY properties!
 * Hard-rejects liveness per `Refinement.lean` (symmetric 3-state `{a, b, done}` counterexample).
 */
export const checkSymmetrySafety = (
  sys: FinSys,
  canon: (state: string) => string,
  claim:
    | { readonly kind: "safety"; readonly prop: ReadonlySet<string> }
    | { readonly kind: "liveness"; readonly goal: ReadonlySet<string> }
): SymmetryCheckResult =>
  checkSymmetryWithSafety(sys, canon, claim, checkSafety);
