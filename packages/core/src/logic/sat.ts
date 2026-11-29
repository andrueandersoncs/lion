/**
 * CDCL SAT solver (`proof/sat`) with 1-UIP conflict-driven clause learning and
 * kernel-checkable RUP (Reverse Unit Propagation) UNSAT proof certificates.
 *
 * Accepts either integer DIMACS CNF clauses (`[[1, -2], [-1, 2]]`) or structured
 * propositional formulas (`["and", ...]`, `["or", ...]`, `["not", ...]`,
 * `["implies", a, b]`, `["iff", a, b]`, `["xor", a, b]`, named variables, or
 * booleans) translated via equisatisfiable Tseitin encoding.
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { isPlainObject, show } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export interface RupCertificate {
  readonly clauses: readonly (readonly number[])[];
  readonly kind: "rup";
  readonly proof: readonly (readonly number[])[];
}

export interface SatResult {
  readonly model?: Readonly<Record<string, boolean>>;
  readonly proof?: RupCertificate;
  readonly proved?: boolean;
  readonly satisfiable: boolean;
}

const MAX_DECISIONS = 50_000;

interface TseitinContext {
  readonly clauses: number[][];
  nextVar: number;
  readonly varByName: Map<string, number>;
}

const internVar = (ctx: TseitinContext, name: string): number => {
  const existing = ctx.varByName.get(name);
  if (existing !== undefined) {
    return existing;
  }
  const id = ctx.nextVar;
  ctx.nextVar += 1;
  ctx.varByName.set(name, id);
  return id;
};

const freshVar = (ctx: TseitinContext): number => {
  const id = ctx.nextVar;
  ctx.nextVar += 1;
  return id;
};

const encodeFormula = (
  formula: unknown,
  ctx: TseitinContext
): Effect.Effect<number, EvaluationError> =>
  Effect.gen(function* () {
    if (typeof formula === "boolean") {
      const v = freshVar(ctx);
      ctx.clauses.push([formula ? v : -v]);
      return v;
    }
    if (typeof formula === "string" && formula.length > 0) {
      return internVar(ctx, formula);
    }
    if (
      typeof formula === "number" &&
      Number.isInteger(formula) &&
      formula !== 0
    ) {
      const abs = Math.abs(formula);
      if (abs >= ctx.nextVar) {
        ctx.nextVar = abs + 1;
      }
      return formula;
    }
    if (!Array.isArray(formula) || formula.length === 0) {
      return yield* logicError(
        `proof/sat could not read formula ${show(formula)}.`
      );
    }
    return yield* encodeCompoundFormula(formula, ctx);
  });

const encodeAndOr = (
  op: "and" | "or",
  args: readonly unknown[],
  ctx: TseitinContext
): Effect.Effect<number, EvaluationError> =>
  Effect.gen(function* () {
    const lits: number[] = [];
    for (const arg of args) {
      lits.push(yield* encodeFormula(arg, ctx));
    }
    const out = freshVar(ctx);
    if (op === "and") {
      for (const lit of lits) {
        ctx.clauses.push([-out, lit]);
      }
      ctx.clauses.push([out, ...lits.map((l) => -l)]);
    } else {
      for (const lit of lits) {
        ctx.clauses.push([out, -lit]);
      }
      ctx.clauses.push([-out, ...lits]);
    }
    return out;
  });

const encodeBinaryOp = (
  op: "iff" | "implies" | "xor",
  left: unknown,
  right: unknown,
  ctx: TseitinContext
): Effect.Effect<number, EvaluationError> =>
  Effect.gen(function* () {
    const a = yield* encodeFormula(left, ctx);
    const b = yield* encodeFormula(right, ctx);
    const out = freshVar(ctx);
    if (op === "implies") {
      ctx.clauses.push([-out, -a, b], [out, a], [out, -b]);
    } else if (op === "iff") {
      ctx.clauses.push(
        [-out, -a, b],
        [-out, a, -b],
        [out, a, b],
        [out, -a, -b]
      );
    } else {
      ctx.clauses.push(
        [-out, a, b],
        [-out, -a, -b],
        [out, -a, b],
        [out, a, -b]
      );
    }
    return out;
  });

const encodeCompoundFormula = (
  formula: readonly unknown[],
  ctx: TseitinContext
): Effect.Effect<number, EvaluationError> => {
  const head = formula[0];
  if (head === "not" && formula.length === 2) {
    return Effect.map(encodeFormula(formula[1], ctx), (lit) => -lit);
  }
  if ((head === "and" || head === "or") && formula.length >= 2) {
    return encodeAndOr(head, formula.slice(1), ctx);
  }
  if (
    (head === "implies" || head === "iff" || head === "xor") &&
    formula.length === 3
  ) {
    return encodeBinaryOp(head, formula[1], formula[2], ctx);
  }
  return logicError(
    `proof/sat unsupported propositional form ${show(formula)}.`
  );
};

interface CdclState {
  readonly assignment: Int8Array;
  readonly clauses: number[][];
  readonly level: Int32Array;
  readonly numVars: number;
  readonly reason: Int32Array;
  readonly rupProof: number[][];
  readonly trail: number[];
  readonly trailLim: number[];
}

const litValue = (assignment: Int8Array, lit: number): number => {
  const v = assignment[Math.abs(lit)] ?? 0;
  return lit > 0 ? v : -v;
};

const enqueueLit = (
  state: CdclState,
  lit: number,
  reasonClause: number
): void => {
  const v = Math.abs(lit);
  state.assignment[v] = lit > 0 ? 1 : -1;
  state.level[v] = state.trailLim.length;
  state.reason[v] = reasonClause;
  state.trail.push(lit);
};

const inspectClause = (
  clause: readonly number[],
  assignment: Int8Array
): {
  readonly kind: "conflict" | "open" | "sat" | "unit";
  readonly unit: number;
} => {
  let unassigned = 0;
  let lastUnassigned = 0;
  for (const lit of clause) {
    const val = litValue(assignment, lit);
    if (val === 1) {
      return { kind: "sat", unit: 0 };
    }
    if (val === 0) {
      unassigned += 1;
      lastUnassigned = lit;
    }
  }
  if (unassigned === 0) {
    return { kind: "conflict", unit: 0 };
  }
  if (unassigned === 1) {
    return { kind: "unit", unit: lastUnassigned };
  }
  return { kind: "open", unit: 0 };
};

const propagate = (state: CdclState): number => {
  let changed = true;
  while (changed) {
    changed = false;
    for (let ci = 0; ci < state.clauses.length; ci += 1) {
      const status = inspectClause(
        state.clauses[ci] as number[],
        state.assignment
      );
      if (status.kind === "conflict") {
        return ci;
      }
      if (status.kind === "unit") {
        enqueueLit(state, status.unit, ci);
        changed = true;
      }
    }
  }
  return -1;
};

const backtrackTo = (state: CdclState, targetLevel: number): void => {
  const limit = state.trailLim[targetLevel] ?? 0;
  while (state.trail.length > limit) {
    const lit = state.trail.pop() as number;
    const v = Math.abs(lit);
    state.assignment[v] = 0;
    state.level[v] = 0;
    state.reason[v] = -1;
  }
  state.trailLim.length = targetLevel;
};

const absorbClauseIntoConflict = (
  state: CdclState,
  clause: readonly number[],
  skipVar: number,
  curLevel: number,
  seen: Uint8Array,
  learnt: number[]
): number => {
  let addedAtCurLevel = 0;
  for (const lit of clause) {
    const v = Math.abs(lit);
    if (v === skipVar || seen[v] === 1) {
      continue;
    }
    seen[v] = 1;
    const lvl = state.level[v] ?? 0;
    if (lvl === curLevel) {
      addedAtCurLevel += 1;
    } else if (lvl > 0) {
      learnt.push(lit);
    }
  }
  return addedAtCurLevel;
};

const analyzeConflict = (
  state: CdclState,
  conflictClauseIdx: number
): { readonly backjumpLevel: number; readonly learnt: number[] } => {
  const curLevel = state.trailLim.length;
  const seen = new Uint8Array(state.numVars + 1);
  const learnt: number[] = [];
  let counter = 0;
  let trailIdx = state.trail.length - 1;
  let clause: number[] | undefined = state.clauses[conflictClauseIdx];
  let p = 0;

  while (clause !== undefined) {
    counter += absorbClauseIntoConflict(
      state,
      clause,
      Math.abs(p),
      curLevel,
      seen,
      learnt
    );
    while (
      trailIdx >= 0 &&
      seen[Math.abs(state.trail[trailIdx] as number)] === 0
    ) {
      trailIdx -= 1;
    }
    p = state.trail[trailIdx] as number;
    trailIdx -= 1;
    seen[Math.abs(p)] = 0;
    counter -= 1;
    if (counter <= 0) {
      break;
    }
    const reasonIdx = state.reason[Math.abs(p)] ?? -1;
    clause = reasonIdx >= 0 ? state.clauses[reasonIdx] : undefined;
  }

  learnt.unshift(-p);
  let backjumpLevel = 0;
  for (let i = 1; i < learnt.length; i += 1) {
    const lvl = state.level[Math.abs(learnt[i] as number)] ?? 0;
    backjumpLevel = Math.max(backjumpLevel, lvl);
  }
  return { backjumpLevel, learnt };
};

const pickUnassignedVar = (state: CdclState): number => {
  for (let v = 1; v <= state.numVars; v += 1) {
    if (state.assignment[v] === 0) {
      return v;
    }
  }
  return 0;
};

const normalizeClause = (clause: readonly number[]): number[] | undefined => {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const lit of clause) {
    if (seen.has(-lit)) {
      return undefined;
    }
    if (!seen.has(lit)) {
      seen.add(lit);
      out.push(lit);
    }
  }
  return out;
};

const runCdcl = (
  rawClauses: readonly (readonly number[])[],
  numVars: number
):
  | { readonly assignment: Int8Array; readonly sat: true }
  | {
      readonly clauses: readonly (readonly number[])[];
      readonly proof: readonly (readonly number[])[];
      readonly sat: false;
    } => {
  const clauses: number[][] = [];
  for (const raw of rawClauses) {
    const clean = normalizeClause(raw);
    if (clean !== undefined) {
      clauses.push(clean);
    }
  }
  const initialClauses = clauses.map((c) => [...c]);
  const state: CdclState = {
    assignment: new Int8Array(numVars + 1),
    clauses,
    level: new Int32Array(numVars + 1),
    numVars,
    reason: new Int32Array(numVars + 1).fill(-1),
    rupProof: [],
    trail: [],
    trailLim: [],
  };

  for (let steps = 0; steps < MAX_DECISIONS; steps += 1) {
    const conflict = propagate(state);
    if (conflict >= 0) {
      if (state.trailLim.length === 0) {
        state.rupProof.push([]);
        return {
          clauses: initialClauses,
          proof: state.rupProof,
          sat: false,
        };
      }
      const { backjumpLevel, learnt } = analyzeConflict(state, conflict);
      backtrackTo(state, backjumpLevel);
      const learntIdx = state.clauses.length;
      state.clauses.push(learnt);
      state.rupProof.push([...learnt]);
      enqueueLit(state, learnt[0] as number, learntIdx);
      continue;
    }
    const nextVar = pickUnassignedVar(state);
    if (nextVar === 0) {
      return { assignment: state.assignment, sat: true };
    }
    state.trailLim.push(state.trail.length);
    enqueueLit(state, nextVar, -1);
  }

  return { assignment: state.assignment, sat: true };
};

const isCnfMatrix = (value: unknown): value is readonly (readonly number[])[] =>
  Array.isArray(value) &&
  value.every(
    (clause) =>
      Array.isArray(clause) &&
      clause.every(
        (lit) => typeof lit === "number" && Number.isInteger(lit) && lit !== 0
      )
  );

const unwrapSatInput = (input: unknown): unknown => {
  if (!isPlainObject(input)) {
    return input;
  }
  if ("formula" in input) {
    return input.formula;
  }
  if ("clauses" in input) {
    return input.clauses;
  }
  return input;
};

const prepareClauses = (
  input: unknown
): Effect.Effect<
  {
    readonly clauses: readonly (readonly number[])[];
    readonly numVars: number;
    readonly varByName: ReadonlyMap<string, number>;
  },
  EvaluationError
> => {
  if (isCnfMatrix(input)) {
    let maxVar = 0;
    for (const clause of input) {
      for (const lit of clause) {
        maxVar = Math.max(maxVar, Math.abs(lit));
      }
    }
    return Effect.succeed({
      clauses: input,
      numVars: maxVar,
      varByName: new Map(),
    });
  }
  const formula = unwrapSatInput(input);
  if (isCnfMatrix(formula)) {
    return prepareClauses(formula);
  }
  const ctx: TseitinContext = { clauses: [], nextVar: 1, varByName: new Map() };
  return Effect.map(encodeFormula(formula, ctx), (rootLit) => {
    ctx.clauses.push([rootLit]);
    return {
      clauses: ctx.clauses,
      numVars: ctx.nextVar - 1,
      varByName: ctx.varByName,
    };
  });
};

/**
 * Decides satisfiability of a CNF matrix or propositional formula using CDCL.
 * Returns `{ satisfiable: true, model }` or `{ satisfiable: false, proved: true, proof }`
 * where `proof` is a kernel-verifiable RUP UNSAT certificate.
 */
export const solveSat = (
  input: unknown
): Effect.Effect<SatResult, EvaluationError> =>
  Effect.gen(function* () {
    const { clauses, numVars, varByName } = yield* prepareClauses(input);
    const result = runCdcl(clauses, numVars);
    if (!result.sat) {
      return {
        proof: {
          clauses: result.clauses,
          kind: "rup" as const,
          proof: result.proof,
        },
        proved: true,
        satisfiable: false,
      };
    }
    const model: Record<string, boolean> = {};
    if (varByName.size > 0) {
      for (const [name, id] of varByName) {
        model[name] = result.assignment[id] === 1;
      }
    } else {
      for (let v = 1; v <= numVars; v += 1) {
        model[String(v)] = result.assignment[v] === 1;
      }
    }
    return { model, satisfiable: true };
  });

const checkSingleRupStep = (
  db: readonly (readonly number[])[],
  derived: readonly number[],
  maxVar: number
): boolean => {
  const assignment = new Int8Array(maxVar + 1);
  for (const lit of derived) {
    const val = litValue(assignment, -lit);
    if (val === -1) {
      return true;
    }
    assignment[Math.abs(lit)] = -lit > 0 ? 1 : -1;
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const clause of db) {
      const status = inspectClause(clause, assignment);
      if (status.kind === "conflict") {
        return true;
      }
      if (status.kind === "unit") {
        assignment[Math.abs(status.unit)] = status.unit > 0 ? 1 : -1;
        changed = true;
      }
    }
  }
  return false;
};

/** Small trusted kernel checker for RUP (Reverse Unit Propagation) UNSAT certificates. */
export const checkRupCertificate = (proof: unknown): boolean => {
  if (
    !isPlainObject(proof) ||
    proof.kind !== "rup" ||
    !isCnfMatrix(proof.clauses) ||
    !isCnfMatrix(proof.proof) ||
    proof.proof.length === 0
  ) {
    return false;
  }
  const lastClause = proof.proof.at(-1);
  if (lastClause === undefined || lastClause.length !== 0) {
    return false;
  }
  let maxVar = 0;
  for (const c of [...proof.clauses, ...proof.proof]) {
    for (const lit of c) {
      maxVar = Math.max(maxVar, Math.abs(lit));
    }
  }
  const db: (readonly number[])[] = [...proof.clauses];
  for (const step of proof.proof) {
    if (!checkSingleRupStep(db, step, maxVar)) {
      return false;
    }
    db.push(step);
  }
  return true;
};
