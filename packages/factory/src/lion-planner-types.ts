/**
 * Shared types and strict input validation for bounded counterfactual planning
 * (`lion-planner.ts` / `lion-realize.ts`).
 */

import { atomKey, valFromJson, type WfsSnapshot } from "@lionlang/core";
import { valToJs } from "./lion-bindings.ts";
import { type FactoryDatabase, loadFactoryDb } from "./lion-runtime.ts";

export type Atom = readonly [string, ...unknown[]];
export type Goal =
  | Atom
  | readonly ["not", Goal]
  | readonly ["and", ...Goal[]]
  | readonly ["or", ...Goal[]];

export interface AllowedChange {
  readonly cost: number;
  readonly edit: readonly ["fact" | "retract", Atom];
  readonly id: string;
}

export interface PreserveSpec {
  readonly atom: Atom;
  readonly holds: boolean;
}

export interface ProtectSpec {
  readonly except: readonly Atom[];
  readonly relation: string;
}

export interface MakeTrueProblem {
  readonly actions: readonly AllowedChange[];
  readonly budget: number;
  readonly goal: Goal;
  readonly observe?: readonly Atom[];
  readonly preserve: readonly PreserveSpec[];
  readonly program: readonly unknown[];
  readonly protect?: readonly ProtectSpec[];
  readonly revision: string;
}

export interface PlanDelta {
  readonly added: readonly (readonly unknown[])[];
  readonly removed: readonly (readonly unknown[])[];
}

export interface PlanStep {
  readonly action: AllowedChange;
  readonly delta: PlanDelta;
  readonly invariants: readonly unknown[];
  readonly observed: readonly boolean[];
}

export interface PlanWitness {
  readonly delta: PlanDelta;
  readonly initial: readonly boolean[];
  readonly initialProofs: readonly unknown[];
  readonly relations: readonly string[];
  readonly steps: readonly PlanStep[];
}

export interface VisitRecord {
  readonly conflict?: readonly (readonly [number, boolean])[];
  readonly failed?: number;
  readonly path: readonly number[];
  readonly rejection?: string;
  readonly state: "blocked" | "goal" | "open";
}

export interface CoverageCertificate {
  readonly cuts?: {
    readonly lowerBounds?: number;
    readonly nodes: readonly unknown[];
  };
  readonly obligations: number;
  readonly valid: boolean;
}

export interface ChangeProposal {
  readonly cost: number | null;
  readonly coverage: CoverageCertificate | null;
  readonly digest: string;
  readonly status: "impossible" | "incomplete" | "optimal";
  readonly visits: readonly VisitRecord[];
  readonly witness: PlanWitness | null;
}

export type CutClause = readonly (readonly [number, boolean])[];

const ALLOWED_PROBLEM_KEYS = new Set([
  "actions",
  "budget",
  "goal",
  "observe",
  "preserve",
  "program",
  "protect",
  "revision",
]);

export const isGroundAtom = (a: unknown): a is Atom =>
  Array.isArray(a) &&
  a.length >= 1 &&
  typeof a[0] === "string" &&
  a[0].length > 0 &&
  !a.slice(1).some((x) => typeof x === "string" && x.startsWith("?"));

export const atomKeyFromRaw = (atom: Atom): string =>
  atomKey(
    atom[0],
    atom.slice(1).map((a) => valFromJson(a ?? null))
  );

export const holdsAtom = (snap: WfsSnapshot, atom: Atom): boolean =>
  snap.loKeys.has(atomKeyFromRaw(atom));

export const holdsGoal = (snap: WfsSnapshot, goal: Goal): boolean => {
  if (goal[0] === "not" && Array.isArray(goal[1])) {
    return !holdsGoal(snap, goal[1] as unknown as Goal);
  }
  if (goal[0] === "and") {
    return (goal.slice(1) as Goal[]).every((sub) => holdsGoal(snap, sub));
  }
  if (goal[0] === "or") {
    return (goal.slice(1) as Goal[]).some((sub) => holdsGoal(snap, sub));
  }
  return holdsAtom(snap, goal as Atom);
};

export const observeState = (
  snap: WfsSnapshot,
  observe: readonly Atom[] | undefined
): boolean[] => (observe ?? []).map((a) => holdsAtom(snap, a));

export const snapAtomsMap = (
  snap: WfsSnapshot
): ReadonlyMap<string, readonly unknown[]> => {
  const out = new Map<string, readonly unknown[]>();
  for (const k of snap.loKeys) {
    const atom = snap.atomsByKey.get(k);
    if (atom !== undefined && !atom.rel.startsWith("$")) {
      out.set(k, [atom.rel, ...atom.args.map(valToJs)]);
    }
  }
  return out;
};

export const diffMaps = (
  before: ReadonlyMap<string, readonly unknown[]>,
  after: ReadonlyMap<string, readonly unknown[]>
): PlanDelta => {
  const added: (readonly unknown[])[] = [];
  const removed: (readonly unknown[])[] = [];
  for (const [k, row] of after) {
    if (!before.has(k)) {
      added.push(row);
    }
  }
  for (const [k, row] of before) {
    if (!after.has(k)) {
      removed.push(row);
    }
  }
  return { added, removed };
};

const collectGoalRels = (g: Goal, rels: Set<string>): void => {
  if (g[0] === "not" && Array.isArray(g[1])) {
    collectGoalRels(g[1] as unknown as Goal, rels);
  } else if (g[0] === "and" || g[0] === "or") {
    for (const sub of g.slice(1) as Goal[]) {
      collectGoalRels(sub, rels);
    }
  } else {
    rels.add(g[0]);
  }
};

export const collectProblemRels = (problem: MakeTrueProblem): Set<string> => {
  const rels = new Set<string>();
  collectGoalRels(problem.goal, rels);
  for (const p of problem.preserve) {
    rels.add(p.atom[0]);
  }
  for (const o of problem.observe ?? []) {
    rels.add(o[0]);
  }
  for (const pr of problem.protect ?? []) {
    rels.add(pr.relation);
  }
  for (const act of problem.actions) {
    rels.add(act.edit[1][0]);
  }
  return rels;
};

const programDeclaresReserved = (program: readonly unknown[]): boolean => {
  for (const form of program.slice(1)) {
    if (!Array.isArray(form)) {
      continue;
    }
    const [op, a, b] = form;
    if ((op === "rel" || op === "relation") && a === "make_true_observation") {
      return true;
    }
    if (op === "rule") {
      const head = typeof a === "string" ? b : a;
      if (Array.isArray(head) && head[0] === "make_true_observation") {
        return true;
      }
    }
  }
  return false;
};

export const validatePlanProblem = (
  problem: MakeTrueProblem
): FactoryDatabase => {
  if (
    typeof problem !== "object" ||
    problem === null ||
    Array.isArray(problem)
  ) {
    throw new Error("Expected MakeTrueProblem object");
  }
  for (const k of Object.keys(problem)) {
    if (!ALLOWED_PROBLEM_KEYS.has(k)) {
      throw new Error(`Unexpected MakeTrueProblem field "${k}"`);
    }
  }
  if (
    typeof problem.revision !== "string" ||
    !Array.isArray(problem.program) ||
    problem.program[0] !== "begin"
  ) {
    throw new Error("Invalid MakeTrueProblem program or revision");
  }
  if (programDeclaresReserved(problem.program)) {
    throw new Error('Reserved relation "make_true_observation" is forbidden');
  }
  if (
    !Number.isSafeInteger(problem.budget) ||
    problem.budget < 0 ||
    problem.budget > 2048
  ) {
    throw new Error("Plan budget must be an integer between 0 and 2048");
  }
  if (!(Array.isArray(problem.actions) && Array.isArray(problem.preserve))) {
    throw new Error("Plan requires actions and preserve arrays");
  }
  const seenIds = new Set<string>();
  for (const act of problem.actions) {
    if (
      typeof act.id !== "string" ||
      act.id.length === 0 ||
      seenIds.has(act.id) ||
      !Number.isSafeInteger(act.cost) ||
      act.cost <= 0 ||
      !Array.isArray(act.edit) ||
      act.edit.length !== 2 ||
      (act.edit[0] !== "fact" && act.edit[0] !== "retract") ||
      !isGroundAtom(act.edit[1])
    ) {
      throw new Error(`Invalid plan action "${String(act?.id)}"`);
    }
    seenIds.add(act.id);
  }
  for (const p of problem.preserve) {
    if (!isGroundAtom(p.atom) || typeof p.holds !== "boolean") {
      throw new Error("Invalid preserve specification");
    }
  }
  const db = loadFactoryDb(problem.program);
  const rels = collectProblemRels(problem);
  for (const rel of db.relations.keys()) {
    rels.add(rel);
  }
  const { snap } = db.materializeCone(rels);
  for (const p of problem.preserve) {
    if (holdsAtom(snap, p.atom) !== p.holds) {
      throw new Error(
        `Initial state violates preserve condition ${JSON.stringify(p.atom)}`
      );
    }
  }
  return db;
};
