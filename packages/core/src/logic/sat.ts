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
import {
  classifyClauseStatus,
  isCnfMatrix,
  isValidHints,
  isValidRupShape,
} from "@/logic/sat-kernel";
import { getOrSet, isPlainObject, pushMap, show } from "@/logic/terms";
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

export interface BoolEncodeContext {
  readonly clauses: number[][];
  nextVar: number;
  readonly varByName: Map<string, number>;
}

export const freshSatVar = (ctx: BoolEncodeContext): number => {
  const id = ctx.nextVar;
  ctx.nextVar += 1;
  return id;
};

export const emitConstLit = (
  clauses: number[][],
  fresh: () => number,
  bit: boolean
): number => {
  const v = fresh();
  clauses.push([bit ? v : -v]);
  return v;
};

export const unreadableFormulaError = (node: unknown) =>
  logicError(`proof/sat could not read formula ${show(node)}.`);

export interface BoolEncodeHooks<C extends BoolEncodeContext> {
  readonly allowBooleanPrefix?: boolean;
  readonly onCompound?: (
    head: string,
    node: readonly unknown[],
    ctx: C
  ) => Effect.Effect<number, EvaluationError> | undefined;
  readonly onLeaf?: (
    node: unknown,
    ctx: C
  ) => Effect.Effect<number, EvaluationError> | undefined;
  readonly onUnknownCompound?: (
    node: readonly unknown[]
  ) => Effect.Effect<never, EvaluationError>;
  readonly strictArity?: boolean;
}

const normalizeBoolHead = (head: string, allowPrefix: boolean): string =>
  allowPrefix && head.startsWith("boolean/") ? head.slice(8) : head;

const BINARY_BOOL_OPS = new Set<string>(["implies", "iff", "xor"]);

const encodeStandardBoolOp = <C extends BoolEncodeContext>(
  head: string,
  formula: readonly unknown[],
  ctx: C,
  hooks: BoolEncodeHooks<C>
): Effect.Effect<number, EvaluationError> | undefined => {
  const strict = hooks.strictArity === true;
  if (head === "not" && (!strict || formula.length === 2)) {
    return Effect.map(encodeBoolFormula(formula[1], ctx, hooks), (lit) => -lit);
  }
  if ((head === "and" || head === "or") && (!strict || formula.length >= 2)) {
    return Effect.map(
      Effect.forEach(formula.slice(1), (arg) =>
        encodeBoolFormula(arg, ctx, hooks)
      ),
      (lits) => emitAndOrClauses(head, lits, ctx.clauses, freshSatVar(ctx))
    );
  }
  if (BINARY_BOOL_OPS.has(head) && (!strict || formula.length === 3)) {
    return Effect.map(
      Effect.all([
        encodeBoolFormula(formula[1], ctx, hooks),
        encodeBoolFormula(formula[2], ctx, hooks),
      ]),
      ([a, b]) =>
        emitBinaryBoolClauses(
          head as "iff" | "implies" | "xor",
          a,
          b,
          ctx.clauses,
          freshSatVar(ctx)
        )
    );
  }
  return undefined;
};

export const encodeBoolCompound = <C extends BoolEncodeContext>(
  formula: readonly unknown[],
  ctx: C,
  hooks: BoolEncodeHooks<C>
): Effect.Effect<number, EvaluationError> => {
  const fallback = hooks.onUnknownCompound ?? unreadableFormulaError;
  const rawHead = formula[0];
  if (typeof rawHead !== "string") {
    return fallback(formula);
  }
  const head = normalizeBoolHead(rawHead, hooks.allowBooleanPrefix === true);
  return (
    encodeStandardBoolOp(head, formula, ctx, hooks) ??
    hooks.onCompound?.(rawHead, formula, ctx) ??
    fallback(formula)
  );
};

export const encodeBoolFormula = <C extends BoolEncodeContext>(
  formula: unknown,
  ctx: C,
  hooks: BoolEncodeHooks<C>
): Effect.Effect<number, EvaluationError> => {
  if (typeof formula === "boolean") {
    return Effect.succeed(
      emitConstLit(ctx.clauses, () => freshSatVar(ctx), formula)
    );
  }
  if (typeof formula === "string" && formula.length > 0) {
    return Effect.succeed(
      getOrSet(ctx.varByName, formula, () => freshSatVar(ctx))
    );
  }
  const leaf = hooks.onLeaf?.(formula, ctx);
  if (leaf !== undefined) {
    return leaf;
  }
  if (!Array.isArray(formula) || formula.length === 0) {
    return unreadableFormulaError(formula);
  }
  return encodeBoolCompound(formula, ctx, hooks);
};

const SAT_ENCODE_HOOKS: BoolEncodeHooks<BoolEncodeContext> = {
  onLeaf: (formula, ctx) => {
    if (
      typeof formula === "number" &&
      Number.isInteger(formula) &&
      formula !== 0
    ) {
      ctx.nextVar = Math.max(ctx.nextVar, Math.abs(formula) + 1);
      return Effect.succeed(formula);
    }
    return undefined;
  },
  onUnknownCompound: (formula) =>
    logicError(`proof/sat unsupported propositional form ${show(formula)}.`),
  strictArity: true,
};

/** Emits Tseitin CNF clauses defining `out <=> (lits[0] op lits[1] op ...)`. */
export const emitAndOrClauses = (
  op: "and" | "or",
  lits: readonly number[],
  clauses: number[][],
  out: number
): number => {
  const s = op === "and" ? 1 : -1;
  for (const lit of lits) {
    clauses.push([-s * out, s * lit]);
  }
  clauses.push([s * out, ...lits.map((l) => -s * l)]);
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

const addWatch = pushMap<number, number>;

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

const maxVarIn = (clauses: readonly (readonly number[])[]): number => {
  let maxVar = 0;
  for (const clause of clauses) {
    for (const lit of clause) {
      maxVar = Math.max(maxVar, Math.abs(lit));
    }
  }
  return maxVar;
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
      return {
        clauses: body,
        maxDecisions,
        numVars: maxVarIn(body),
        varByName: new Map(),
      };
    }
    const ctx: BoolEncodeContext = {
      clauses: [],
      nextVar: 1,
      varByName: new Map(),
    };
    ctx.clauses.push([yield* encodeBoolFormula(body, ctx, SAT_ENCODE_HOOKS)]);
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
      return { kind: classifyClauseStatus(true, unassigned), unit: 0 };
    }
    if (val === 0) {
      unassigned += 1;
      lastUnassigned = lit;
    }
  }
  const kind = classifyClauseStatus(false, unassigned);
  return { kind, unit: kind === "unit" ? lastUnassigned : 0 };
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

const applyRupClause = (
  clause: readonly number[],
  assignment: Int8Array
): "conflict" | "none" | "unit" => {
  const status = inspectClause(clause, assignment);
  if (status.kind === "unit") {
    assignment[Math.abs(status.unit)] = status.unit > 0 ? 1 : -1;
    return "unit";
  }
  return status.kind === "conflict" ? "conflict" : "none";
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
    if (
      applyRupClause(db[id - 1] as readonly number[], assignment) === "conflict"
    ) {
      return true;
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
      const outcome = applyRupClause(clause, assignment);
      if (outcome === "conflict") {
        return true;
      }
      if (outcome === "unit") {
        changed = true;
      }
    }
  }
  return false;
};

/** Small trusted kernel checker for RUP / LRAT-hinted UNSAT certificates. */
export const checkRupCertificate = (proof: unknown): boolean => {
  if (!isValidRupShape(proof)) {
    return false;
  }
  const hasHints = "hints" in proof && proof.hints !== undefined;
  if (hasHints && !isValidHints(proof.hints, proof.proof.length)) {
    return false;
  }
  const maxVar = Math.max(maxVarIn(proof.clauses), maxVarIn(proof.proof));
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
