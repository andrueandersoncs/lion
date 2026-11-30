/**
 * CDCL SAT solver (`proof/sat`) with two-watched-literals, VSIDS activity
 * heuristics, phase saving, Luby restarts, 1-UIP conflict-driven clause
 * learning, and kernel-checkable RUP/LRAT UNSAT proof certificates.
 *
 * Accepts either integer DIMACS CNF clauses (`[[1, -2], [-1, 2]]`), an options
 * object `{ formula | clauses, maxDecisions? }`, or structured propositional
 * formulas (`["and", ...]`, `["or", ...]`, `["not", ...]`, `["implies", a, b]`,
 * `["iff", a, b]`, `["xor", a, b]`, named variables, or booleans) translated
 * via equisatisfiable Tseitin encoding.
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import { isPlainObject, show } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export interface RupCertificate {
  readonly clauses: readonly (readonly number[])[];
  readonly hints?: readonly (readonly number[])[];
  readonly kind: "rup";
  readonly proof: readonly (readonly number[])[];
}

export interface SatResult {
  readonly model?: Readonly<Record<string, boolean>>;
  readonly proof?: RupCertificate;
  readonly proved?: boolean;
  readonly reason?: "decision-limit";
  readonly satisfiable: boolean;
  readonly unknown?: boolean;
}

const DEFAULT_MAX_DECISIONS = 50_000;
const RESTART_BASE = 64;
const VSIDS_DECAY = 0.95;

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

/** Emits Tseitin CNF clauses defining `out <=> (lits[0] op lits[1] op ...)`. */
export const emitAndOrClauses = (
  op: "and" | "or",
  lits: readonly number[],
  clauses: number[][],
  out: number
): number => {
  if (op === "and") {
    for (const lit of lits) {
      clauses.push([-out, lit]);
    }
    clauses.push([out, ...lits.map((l) => -l)]);
  } else {
    for (const lit of lits) {
      clauses.push([out, -lit]);
    }
    clauses.push([-out, ...lits]);
  }
  return out;
};

/** Emits Tseitin CNF clauses defining `out <=> (a op b)` for `implies`, `iff`, or `xor`. */
export const emitBinaryBoolClauses = (
  op: "iff" | "implies" | "xor",
  a: number,
  b: number,
  clauses: number[][],
  out: number
): number => {
  if (op === "implies") {
    clauses.push([-out, -a, b], [out, a], [out, -b]);
  } else if (op === "iff") {
    clauses.push([-out, -a, b], [-out, a, -b], [out, a, b], [out, -a, -b]);
  } else {
    clauses.push([-out, a, b], [-out, -a, -b], [out, -a, b], [out, a, -b]);
  }
  return out;
};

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
    return emitAndOrClauses(op, lits, ctx.clauses, freshVar(ctx));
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
    return emitBinaryBoolClauses(op, a, b, ctx.clauses, freshVar(ctx));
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
  readonly activity: Float64Array;
  readonly assignment: Int8Array;
  readonly clauses: number[][];
  readonly level: Int32Array;
  readonly numVars: number;
  propHead: number;
  readonly reason: Int32Array;
  readonly rupHints: number[][];
  readonly rupProof: number[][];
  readonly savedPhase: Int8Array;
  readonly trail: number[];
  readonly trailLim: number[];
  varInc: number;
  readonly watches: Map<number, number[]>;
}

const litValue = (assignment: Int8Array, lit: number): number => {
  const v = assignment[Math.abs(lit)] ?? 0;
  return lit > 0 ? v : -v;
};

const addWatch = (
  watches: Map<number, number[]>,
  lit: number,
  ci: number
): void => {
  let list = watches.get(lit);
  if (list === undefined) {
    list = [];
    watches.set(lit, list);
  }
  list.push(ci);
};

const enqueueLit = (
  state: CdclState,
  lit: number,
  reasonClause: number
): boolean => {
  const cur = litValue(state.assignment, lit);
  if (cur === 1) {
    return true;
  }
  if (cur === -1) {
    return false;
  }
  const v = Math.abs(lit);
  const val = lit > 0 ? 1 : -1;
  state.assignment[v] = val;
  state.savedPhase[v] = val;
  state.level[v] = state.trailLim.length;
  state.reason[v] = reasonClause;
  state.trail.push(lit);
  return true;
};

const findReplacementLit = (
  clause: number[],
  assignment: Int8Array
): number => {
  for (let i = 2; i < clause.length; i += 1) {
    if (litValue(assignment, clause[i] as number) !== -1) {
      return i;
    }
  }
  return -1;
};

const propagateWatchedClause = (
  state: CdclState,
  ci: number,
  falseLit: number,
  kept: number[]
): number => {
  const clause = state.clauses[ci] as number[];
  if (clause[0] === falseLit) {
    const tmp = clause[0];
    clause[0] = clause[1] as number;
    clause[1] = tmp;
  }
  const first = clause[0] as number;
  if (litValue(state.assignment, first) === 1) {
    kept.push(ci);
    return -1;
  }
  const repl = findReplacementLit(clause, state.assignment);
  if (repl >= 0) {
    const newLit = clause[repl] as number;
    clause[repl] = clause[1] as number;
    clause[1] = newLit;
    addWatch(state.watches, newLit, ci);
    return -1;
  }
  kept.push(ci);
  if (litValue(state.assignment, first) === -1) {
    return ci;
  }
  enqueueLit(state, first, ci);
  return -1;
};

const propagate = (state: CdclState): number => {
  while (state.propHead < state.trail.length) {
    const lit = state.trail[state.propHead] as number;
    state.propHead += 1;
    const falseLit = -lit;
    const list = state.watches.get(falseLit);
    if (list === undefined || list.length === 0) {
      continue;
    }
    const kept: number[] = [];
    let conflict = -1;
    for (const ci of list) {
      if (conflict >= 0) {
        kept.push(ci);
        continue;
      }
      conflict = propagateWatchedClause(state, ci, falseLit, kept);
    }
    state.watches.set(falseLit, kept);
    if (conflict >= 0) {
      return conflict;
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
  state.propHead = state.trail.length;
};

const bumpVar = (state: CdclState, v: number): void => {
  const next = (state.activity[v] ?? 0) + state.varInc;
  state.activity[v] = next;
  if (next > 1e100) {
    for (let i = 1; i <= state.numVars; i += 1) {
      state.activity[i] = (state.activity[i] ?? 0) * 1e-100;
    }
    state.varInc *= 1e-100;
  }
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
    bumpVar(state, v);
    const lvl = state.level[v] ?? 0;
    if (lvl === curLevel) {
      addedAtCurLevel += 1;
    } else if (lvl > 0) {
      learnt.push(lit);
    }
  }
  return addedAtCurLevel;
};

const collectLevelZeroHints = (
  state: CdclState,
  clauseIndices: readonly number[]
): number[] => {
  const hints: number[] = [];
  const visitedVars = new Set<number>();
  const seenClauses = new Set<number>();
  const addClause = (ci: number) => {
    if (ci >= 0 && !seenClauses.has(ci)) {
      seenClauses.add(ci);
      hints.push(ci + 1);
    }
  };
  const visitVar = (v: number) => {
    if (visitedVars.has(v)) {
      return;
    }
    visitedVars.add(v);
    const r = state.reason[v] ?? -1;
    if (r < 0) {
      return;
    }
    for (const lit of state.clauses[r] ?? []) {
      const lv = Math.abs(lit);
      if (lv !== v && (state.level[lv] ?? 0) === 0) {
        visitVar(lv);
      }
    }
    addClause(r);
  };
  for (const ci of clauseIndices) {
    for (const lit of state.clauses[ci] ?? []) {
      const lv = Math.abs(lit);
      if ((state.level[lv] ?? 0) === 0) {
        visitVar(lv);
      }
    }
  }
  for (let i = clauseIndices.length - 1; i >= 0; i -= 1) {
    addClause(clauseIndices[i] as number);
  }
  return hints;
};

const placeSecondWatch = (state: CdclState, learnt: number[]): number => {
  let backjumpLevel = 0;
  let watchIdx = 1;
  for (let i = 1; i < learnt.length; i += 1) {
    const lvl = state.level[Math.abs(learnt[i] as number)] ?? 0;
    if (lvl > backjumpLevel) {
      backjumpLevel = lvl;
      watchIdx = i;
    }
  }
  if (learnt.length >= 2 && watchIdx !== 1) {
    const tmp = learnt[1] as number;
    learnt[1] = learnt[watchIdx] as number;
    learnt[watchIdx] = tmp;
  }
  return backjumpLevel;
};

const analyzeConflict = (
  state: CdclState,
  conflictClauseIdx: number
): {
  readonly backjumpLevel: number;
  readonly hints: number[];
  readonly learnt: number[];
} => {
  const curLevel = state.trailLim.length;
  const seen = new Uint8Array(state.numVars + 1);
  const learnt: number[] = [];
  const usedClauses: number[] = [];
  let counter = 0;
  let trailIdx = state.trail.length - 1;
  let clauseIdx = conflictClauseIdx;
  let p = 0;

  while (clauseIdx >= 0) {
    const clause = state.clauses[clauseIdx];
    if (clause === undefined) {
      break;
    }
    usedClauses.push(clauseIdx);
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
    clauseIdx = state.reason[Math.abs(p)] ?? -1;
  }

  learnt.unshift(-p);
  state.varInc /= VSIDS_DECAY;
  const backjumpLevel = placeSecondWatch(state, learnt);
  const hints = collectLevelZeroHints(state, usedClauses);
  return { backjumpLevel, hints, learnt };
};

const pickDecisionLit = (state: CdclState): number => {
  let bestVar = 0;
  let bestScore = -1;
  for (let v = 1; v <= state.numVars; v += 1) {
    if (state.assignment[v] === 0) {
      const score = state.activity[v] ?? 0;
      if (score > bestScore) {
        bestScore = score;
        bestVar = v;
      }
    }
  }
  if (bestVar === 0) {
    return 0;
  }
  return (state.savedPhase[bestVar] ?? 1) >= 0 ? bestVar : -bestVar;
};

const luby = (i: number): number => {
  let size = 1;
  let seq = 0;
  while (size < i + 1) {
    seq += 1;
    size = 2 * size + 1;
  }
  let idx = i;
  while (size - 1 !== idx) {
    size = Math.floor((size - 1) / 2);
    seq -= 1;
    idx %= size;
  }
  return 2 ** seq;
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

type CdclOutcome =
  | { readonly assignment: Int8Array; readonly sat: "sat" }
  | { readonly sat: "unknown" }
  | {
      readonly clauses: readonly (readonly number[])[];
      readonly hints: readonly (readonly number[])[];
      readonly proof: readonly (readonly number[])[];
      readonly sat: "unsat";
    };

const initCdclState = (
  rawClauses: readonly (readonly number[])[],
  numVars: number
): {
  readonly immediateConflict: number;
  readonly initialClauses: number[][];
  readonly state: CdclState;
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
    activity: new Float64Array(numVars + 1),
    assignment: new Int8Array(numVars + 1),
    clauses,
    level: new Int32Array(numVars + 1),
    numVars,
    propHead: 0,
    reason: new Int32Array(numVars + 1).fill(-1),
    rupHints: [],
    rupProof: [],
    savedPhase: new Int8Array(numVars + 1).fill(1),
    trail: [],
    trailLim: [],
    varInc: 1,
    watches: new Map(),
  };

  let immediateConflict = -1;
  for (let ci = 0; ci < clauses.length; ci += 1) {
    const clause = clauses[ci] as number[];
    if (clause.length === 0) {
      immediateConflict = ci;
      break;
    }
    if (clause.length === 1) {
      if (!enqueueLit(state, clause[0] as number, ci)) {
        immediateConflict = ci;
        break;
      }
    } else {
      addWatch(state.watches, clause[0] as number, ci);
      addWatch(state.watches, clause[1] as number, ci);
    }
  }
  return { immediateConflict, initialClauses, state };
};

const finishUnsat = (
  state: CdclState,
  initialClauses: readonly (readonly number[])[],
  conflict: number
): CdclOutcome => {
  const hints = collectLevelZeroHints(state, [conflict]);
  state.rupProof.push([]);
  state.rupHints.push(hints);
  return {
    clauses: initialClauses,
    hints: state.rupHints,
    proof: state.rupProof,
    sat: "unsat",
  };
};

const runCdcl = (
  rawClauses: readonly (readonly number[])[],
  numVars: number,
  maxDecisions = DEFAULT_MAX_DECISIONS
): CdclOutcome => {
  const { immediateConflict, initialClauses, state } = initCdclState(
    rawClauses,
    numVars
  );
  if (immediateConflict >= 0) {
    return finishUnsat(state, initialClauses, immediateConflict);
  }

  let conflicts = 0;
  let restartCount = 0;
  let nextRestart = RESTART_BASE * luby(restartCount);

  for (let steps = 0; steps < maxDecisions; steps += 1) {
    const conflict = propagate(state);
    if (conflict >= 0) {
      if (state.trailLim.length === 0) {
        return finishUnsat(state, initialClauses, conflict);
      }
      conflicts += 1;
      const { backjumpLevel, hints, learnt } = analyzeConflict(state, conflict);
      backtrackTo(state, backjumpLevel);
      const learntIdx = state.clauses.length;
      state.clauses.push(learnt);
      if (learnt.length >= 2) {
        addWatch(state.watches, learnt[0] as number, learntIdx);
        addWatch(state.watches, learnt[1] as number, learntIdx);
      }
      state.rupProof.push([...learnt]);
      state.rupHints.push(hints);
      enqueueLit(state, learnt[0] as number, learntIdx);
      if (conflicts >= nextRestart) {
        restartCount += 1;
        nextRestart = conflicts + RESTART_BASE * luby(restartCount);
        backtrackTo(state, 0);
      }
      continue;
    }
    const nextLit = pickDecisionLit(state);
    if (nextLit === 0) {
      return { assignment: state.assignment, sat: "sat" };
    }
    state.trailLim.push(state.trail.length);
    enqueueLit(state, nextLit, -1);
  }

  return { sat: "unknown" };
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

const parseMaxDecisions = (
  input: unknown
): Effect.Effect<number, EvaluationError> => {
  if (!isPlainObject(input) || input.maxDecisions === undefined) {
    return Effect.succeed(DEFAULT_MAX_DECISIONS);
  }
  const raw = input.maxDecisions;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1) {
    return logicError(`proof/sat could not read formula ${show(input)}.`);
  }
  return Effect.succeed(raw);
};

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
    readonly maxDecisions: number;
    readonly numVars: number;
    readonly varByName: ReadonlyMap<string, number>;
  },
  EvaluationError
> =>
  Effect.gen(function* () {
    const maxDecisions = yield* parseMaxDecisions(input);
    const body = unwrapSatInput(input);
    if (isCnfMatrix(body)) {
      let maxVar = 0;
      for (const clause of body) {
        for (const lit of clause) {
          maxVar = Math.max(maxVar, Math.abs(lit));
        }
      }
      return {
        clauses: body,
        maxDecisions,
        numVars: maxVar,
        varByName: new Map(),
      };
    }
    const ctx: TseitinContext = {
      clauses: [],
      nextVar: 1,
      varByName: new Map(),
    };
    const rootLit = yield* encodeFormula(body, ctx);
    ctx.clauses.push([rootLit]);
    return {
      clauses: ctx.clauses,
      maxDecisions,
      numVars: ctx.nextVar - 1,
      varByName: ctx.varByName,
    };
  });

/**
 * Decides satisfiability of a CNF matrix or propositional formula using CDCL.
 * Returns `{ satisfiable: true, model }`, `{ satisfiable: false, proved: true, proof }`
 * (with kernel-verifiable RUP/LRAT certificate), or `{ satisfiable: false, proved: false, unknown: true, reason: "decision-limit" }`.
 */
export const solveSat = (
  input: unknown
): Effect.Effect<SatResult, EvaluationError> =>
  Effect.gen(function* () {
    const { clauses, maxDecisions, numVars, varByName } =
      yield* prepareClauses(input);
    const result = runCdcl(clauses, numVars, maxDecisions);
    if (result.sat === "unknown") {
      return {
        proved: false,
        reason: "decision-limit" as const,
        satisfiable: false,
        unknown: true,
      };
    }
    if (result.sat === "unsat") {
      return {
        proof: {
          clauses: result.clauses,
          hints: result.hints,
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

const seedNegatedClause = (
  derived: readonly number[],
  maxVar: number
): Int8Array | undefined => {
  const assignment = new Int8Array(maxVar + 1);
  for (const lit of derived) {
    const val = litValue(assignment, -lit);
    if (val === -1) {
      return undefined;
    }
    assignment[Math.abs(lit)] = -lit > 0 ? 1 : -1;
  }
  return assignment;
};

const checkHintedRupStep = (
  db: readonly (readonly number[])[],
  derived: readonly number[],
  hint: readonly number[],
  maxVar: number
): boolean => {
  const assignment = seedNegatedClause(derived, maxVar);
  if (assignment === undefined) {
    return true;
  }
  for (const id of hint) {
    if (!Number.isInteger(id) || id < 1 || id > db.length) {
      return false;
    }
    const status = inspectClause(db[id - 1] as readonly number[], assignment);
    if (status.kind === "conflict") {
      return true;
    }
    if (status.kind === "unit") {
      assignment[Math.abs(status.unit)] = status.unit > 0 ? 1 : -1;
    }
  }
  return false;
};

const checkSingleRupStep = (
  db: readonly (readonly number[])[],
  derived: readonly number[],
  maxVar: number
): boolean => {
  const assignment = seedNegatedClause(derived, maxVar);
  if (assignment === undefined) {
    return true;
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

const isValidHints = (
  hints: unknown,
  expectedLength: number
): hints is readonly (readonly number[])[] =>
  Array.isArray(hints) &&
  hints.length === expectedLength &&
  hints.every(
    (h) =>
      Array.isArray(h) &&
      h.every((id) => typeof id === "number" && Number.isInteger(id) && id >= 1)
  );

const maxVarInClauses = (
  clauses: readonly (readonly number[])[],
  steps: readonly (readonly number[])[]
): number => {
  let maxVar = 0;
  for (const c of clauses) {
    for (const lit of c) {
      maxVar = Math.max(maxVar, Math.abs(lit));
    }
  }
  for (const c of steps) {
    for (const lit of c) {
      maxVar = Math.max(maxVar, Math.abs(lit));
    }
  }
  return maxVar;
};

const isValidRupShape = (
  proof: unknown
): proof is {
  readonly clauses: readonly (readonly number[])[];
  readonly hints?: unknown;
  readonly proof: readonly (readonly number[])[];
} =>
  isPlainObject(proof) &&
  proof.kind === "rup" &&
  isCnfMatrix(proof.clauses) &&
  isCnfMatrix(proof.proof) &&
  proof.proof.length > 0 &&
  proof.proof.at(-1)?.length === 0;

/** Small trusted kernel checker for RUP / LRAT-hinted UNSAT certificates. */
export const checkRupCertificate = (proof: unknown): boolean => {
  if (!isValidRupShape(proof)) {
    return false;
  }
  const hasHints = "hints" in proof && proof.hints !== undefined;
  if (hasHints && !isValidHints(proof.hints, proof.proof.length)) {
    return false;
  }
  const maxVar = maxVarInClauses(proof.clauses, proof.proof);
  const db: (readonly number[])[] = [...proof.clauses];
  const hints = hasHints
    ? (proof.hints as readonly (readonly number[])[])
    : undefined;
  for (let i = 0; i < proof.proof.length; i += 1) {
    const step = proof.proof[i] as readonly number[];
    const ok =
      hints === undefined
        ? checkSingleRupStep(db, step, maxVar)
        : checkHintedRupStep(db, step, hints[i] as readonly number[], maxVar);
    if (!ok) {
      return false;
    }
    db.push(step);
  }
  return true;
};
