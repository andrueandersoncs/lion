/**
 * Stuttering Refinement & Safety-Only Scalarset Symmetry Quotient (`Refinement.lean`).
 * Strictly rejects liveness claims under symmetry reduction per the symmetric
 * 3-state `{a, b, done}` counterexample.
 */
import {
  checkFinInvariant,
  checkFinRefinement,
  type FinSys,
  type ProofCert,
} from "./proof-kernel.ts";

export const reconstructPath = (
  parent: ReadonlyMap<string, string | null>,
  target: string
): string[] => {
  const path: string[] = [];
  let cur: string | null | undefined = target;
  while (cur !== undefined && cur !== null) {
    path.push(cur);
    cur = parent.get(cur);
  }
  path.reverse();
  return path;
};

export const tarjanSCCs = (
  nodes: readonly string[],
  adj: ReadonlyMap<string, ReadonlySet<string>>
): string[][] => {
  const index = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];
  let curIdx = 0;

  const strongConnect = (v: string): void => {
    index.set(v, curIdx);
    lowlink.set(v, curIdx);
    curIdx += 1;
    stack.push(v);
    onStack.add(v);

    for (const w of adj.get(v) ?? []) {
      if (!index.has(w)) {
        strongConnect(w);
        lowlink.set(
          v,
          Math.min(lowlink.get(v) as number, lowlink.get(w) as number)
        );
      } else if (onStack.has(w)) {
        lowlink.set(
          v,
          Math.min(lowlink.get(v) as number, index.get(w) as number)
        );
      }
    }

    if (lowlink.get(v) === index.get(v)) {
      const comp: string[] = [];
      while (true) {
        const w = stack.pop() as string;
        onStack.delete(w);
        comp.push(w);
        if (w === v) {
          break;
        }
      }
      sccs.push(comp);
    }
  };

  for (const n of nodes) {
    if (!index.has(n)) {
      strongConnect(n);
    }
  }
  return sccs;
};

export type RefinementResult =
  | { readonly status: "refines"; readonly cert: ProofCert }
  | { readonly status: "failed"; readonly reason: string };

export const checkRefinement = (
  conc: FinSys,
  abs: FinSys,
  map: ReadonlyMap<string, string>
): RefinementResult => {
  if (checkFinRefinement(conc, abs, map)) {
    return { status: "refines", cert: { tag: "refine", map } };
  }
  return {
    status: "failed",
    reason:
      "Concrete system violates non-vacuous stuttering refinement of abstract system",
  };
};

export type SymmetryCheckResult =
  | {
      readonly status: "safe";
      readonly cert: ProofCert;
      readonly quotientSize: number;
    }
  | { readonly status: "rejected"; readonly reason: string }
  | { readonly status: "counterexample"; readonly trace: readonly string[] };

export type SafetyCheckerFn = (
  sys: FinSys,
  prop: ReadonlySet<string>
) =>
  | { readonly status: "safe"; readonly reachable: ReadonlySet<string> }
  | { readonly status: "counterexample"; readonly trace: readonly string[] };

/**
 * Scalarset symmetry quotient reduction — STRICTLY restricted to SAFETY properties!
 * Hard-rejects liveness per `Refinement.lean` (symmetric 3-state `{a, b, done}` counterexample).
 */
export const checkSymmetryWithSafety = (
  sys: FinSys,
  canon: (state: string) => string,
  claim:
    | { readonly kind: "safety"; readonly prop: ReadonlySet<string> }
    | { readonly kind: "liveness"; readonly goal: ReadonlySet<string> },
  runSafety: SafetyCheckerFn
): SymmetryCheckResult => {
  if (claim.kind === "liveness") {
    return {
      status: "rejected",
      reason:
        "Symmetry quotient reduction is sound ONLY for safety, never for liveness (violates fairness orbit distinction)",
    };
  }
  const propByOrbit = new Map<string, boolean>();
  for (const s of sys.states) {
    const o = canon(s);
    const inP = claim.prop.has(s);
    const prev = propByOrbit.get(o);
    if (prev !== undefined && prev !== inP) {
      return {
        status: "rejected",
        reason: `Safety property is not orbit-invariant on representative "${o}"`,
      };
    }
    propByOrbit.set(o, inP);
  }
  const qStates = [...propByOrbit.keys()];
  const qInit = new Set<string>();
  for (const s0 of sys.init) {
    qInit.add(canon(s0));
  }
  const qStep = new Map<string, Set<string>>();
  for (const o of qStates) {
    qStep.set(o, new Set());
  }
  for (const s of sys.states) {
    const os = canon(s);
    const out = qStep.get(os) as Set<string>;
    for (const t of sys.step.get(s) ?? []) {
      out.add(canon(t));
    }
  }
  const qProp = new Set<string>(
    qStates.filter((o) => propByOrbit.get(o) === true)
  );
  const qSys: FinSys = { states: qStates, init: qInit, step: qStep };
  const qRes = runSafety(qSys, qProp);
  if (qRes.status === "counterexample") {
    return { status: "counterexample", trace: qRes.trace };
  }
  const liftedInv = new Set<string>(
    sys.states.filter((s) => qRes.reachable.has(canon(s)))
  );
  if (!checkFinInvariant(sys, liftedInv, claim.prop)) {
    return {
      status: "rejected",
      reason:
        "Quotient invariant failed serial concrete De Bruijn check (non-serial concrete state)",
    };
  }
  return {
    status: "safe",
    cert: { tag: "inv", inv: liftedInv },
    quotientSize: qStates.length,
  };
};
