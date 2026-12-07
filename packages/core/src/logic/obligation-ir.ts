// Generated from specs/obligation-ir.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Staged ObligationIR and proof-producing EGraph congruence propagation replacing exponential DNF Ackermannization while preserving Pugh Omega completeness.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isCongruenceViolationPair holds iff sameFn, sameArgs, and not sameResult (proved: true, proof/valid?: true)
 * - [prove] nextConjunctionBudget never exceeds limit for non-negative integer inputs (proved: true, proof/valid?: true)
 */

import { LogicError } from "@/errors/evaluation";
import { EGraph } from "@/logic/euf";
import { numberSym } from "@/logic/polynomial";
import { type Constraint, minus, satisfiable, solve, type Sort, sortsFor, valueAt, type Values, variable } from "@/logic/solver";
import { type EufApplication, withDefinitions } from "@/logic/symbolic";
import { and, equal, type Formula, linearText, MOST_WAYS, not, or, type Sym, symKey, TRUE } from "@/logic/symbols";
import { add, compare, divide, negate, ONE, type Rational, ZERO } from "@/numbers/exact";

export interface CongruenceViolation {
  readonly a: EufApplication;
  readonly b: EufApplication;
}

export interface ObligationIR {
  readonly definitions: ReadonlyMap<string, readonly Constraint[]>;
  readonly eufApps: readonly EufApplication[];
  readonly formula: Formula;
  readonly sorts: ReadonlyMap<string, Sort>;
}

/** True when two EUF applications invoke the same function on equal argument tuples yet disagree on result values. */
export const isCongruenceViolationPair = (sameFn: boolean, sameArgs: boolean, sameResult: boolean): boolean =>
  sameFn && sameArgs && !(sameResult);

/** Clamps the expanded conjunction count at the solver's `limit` budget. */
export const nextConjunctionBudget = (current: number, added: number, limit: number): number =>
  (current + added) <= limit ? (current + added) : limit;

/** Constructs a normalized ObligationIR carrying DNF conjunctions, recorded EUF applications, Skolem definitions, and variable sorts. */
export const buildObligationIR = (formula: Formula, apps: ReadonlyMap<string, EufApplication> | readonly EufApplication[], definitions: ReadonlyMap<string, readonly Constraint[]>, sorts: ReadonlyMap<string, Sort>): ObligationIR => {
  const eufApps = Array.isArray(apps) ? apps : [...(((apps as ReadonlyMap<string, EufApplication>)).values())];
  return { definitions, eufApps, formula, sorts };
};

const rationalKey = (r: Rational): string =>
  ([r.n.toString(), r.d.toString()]).join("/");

const symTermId = (sym: Sym): string => {
  if ((sym.kind === "number") && (sym.nonlinear === undefined) && (sym.denominator === undefined)) {
    const lin = sym.linear;
    if (lin.coefficients.size === 0) {
      return (["const", rationalKey(lin.constant)]).join(":");
    }
    if ((lin.coefficients.size === 1) && (compare(lin.constant, ZERO) === 0)) {
      for (const [name, coeff] of lin.coefficients) {
        if (compare(coeff, ONE) === 0) {
          return name;
        }
      }
    }
    return (["lin", linearText(lin)]).join(":");
  }
  return (["sym", symKey(sym)]).join(":");
};

const extractDirectEquality = (c: Constraint): readonly [string, string] | undefined => {
  if (c.relation !== "=") {
    return undefined;
  }
  const entries = [...(c.linear.coefficients)];
  if (entries.length === 1) {
    const [name, coeff] = entries[0] as readonly [string, Rational];
    const val = negate(divide(c.linear.constant, coeff));
    return [name, (["const", rationalKey(val)]).join(":")];
  }
  if ((entries.length === 2) && (compare(c.linear.constant, ZERO) === 0)) {
    const [nameA, coeffA] = entries[0] as readonly [string, Rational];
    const [nameB, coeffB] = entries[1] as readonly [string, Rational];
    if (compare(add(coeffA, coeffB), ZERO) === 0) {
      return [nameA, nameB];
    }
  }
  return undefined;
};

const evalSymUnderValues = (sym: Sym, values: Values): string | undefined => {
  if ((sym.kind === "number") && (sym.nonlinear === undefined) && (sym.denominator === undefined)) {
    const v = valueAt(sym.linear, values);
    return v === undefined ? undefined : (["num", rationalKey(v)]).join(":");
  }
  if (sym.kind === "opaque") {
    const v = valueAt(sym.id, values);
    return v === undefined ? undefined : (["opq", sym.of, rationalKey(v)]).join(":");
  }
  return (["sym", symKey(sym)]).join(":");
};

/** Checks a candidate rational assignment against recorded EUF applications in linear time, returning the first pair `(a, b)` that shares `fn` and evaluated arguments yet assigns distinct result values. */
export const findCongruenceViolation = (apps: readonly EufApplication[], values: Values): CongruenceViolation | undefined => {
  const seen = new Map<string, { readonly app: EufApplication; readonly resKey: string }>();
  for (const app of apps) {
    const res = values.get(app.varName);
    if (res === undefined) {
      continue;
    }
    const argKeys = [] as string[];
    let complete = true;
    for (const arg of app.args) {
      const k = evalSymUnderValues(arg, values);
      if (k === undefined) {
        complete = false;
        break;
      }
      argKeys.push(k);
    }
    if (!(complete)) {
      continue;
    }
    const sig = ([app.fn, argKeys.length.toString(), argKeys.join("\u001f")]).join("|");
    const resKey = rationalKey(res);
    const prev = seen.get(sig);
    if ((prev !== undefined) && isCongruenceViolationPair(true, true, (prev.resKey === resKey))) {
      return { "a": prev.app, "b": app };
    }
    if (prev === undefined) {
      seen.set(sig, { app, resKey });
    }
  }
  return undefined;
};

const safeSolve = (conj: readonly Constraint[], sorts: ReadonlyMap<string, Sort>): Values | undefined => {
  try {
    return solve(conj, sortsFor(conj, sorts));
  } catch (error) {
    if (error instanceof LogicError) {
      return undefined;
    }
    throw error;
  }
};

const safeSatisfiable = (conj: readonly Constraint[], sorts: ReadonlyMap<string, Sort>): boolean => {
  try {
    return satisfiable(conj, sortsFor(conj, sorts));
  } catch (error) {
    if (error instanceof LogicError) {
      return true;
    }
    throw error;
  }
};

const entailsEqual = (full: readonly Constraint[], sorts: ReadonlyMap<string, Sort>, a: Sym, b: Sym): boolean => {
  try {
    const neq = not(equal(a, b));
    for (const branch of neq) {
      const combined = [...(full), ...(branch)];
      if (safeSatisfiable(combined, sorts)) {
        return false;
      }
    }
    return true;
  } catch (error) {
    if (error instanceof LogicError) {
      return false;
    }
    throw error;
  }
};

const argsEqualFormula = (a: EufApplication, b: EufApplication): Formula => {
  let argsEq: Formula = TRUE;
  for (let k = 0; k < a.args.length; k += 1) {
    argsEq = and(argsEq, equal((a.args[k] as Sym), (b.args[k] as Sym)));
  }
  return argsEq;
};

const appendEGraphEqualities = (conj: readonly Constraint[], apps: readonly EufApplication[], graph: EGraph, emitted: Set<string>): readonly Constraint[] => {
  const rootVar = new Map<string, string>();
  const extra = [] as Constraint[];
  for (const app of apps) {
    const root = graph.find(app.varName);
    const rep = rootVar.get(root);
    if (rep === undefined) {
      rootVar.set(root, app.varName);
      continue;
    }
    const pairKey = ([rep, app.varName]).join("=");
    if (emitted.has(pairKey)) {
      continue;
    }
    emitted.add(pairKey);
    extra.push({ "linear": minus(variable(app.varName), variable(rep)), "relation": "=" });
  }
  return extra.length === 0 ? conj : [...(conj), ...(extra)];
};

const mergeEntailedArgPairs = (full: readonly Constraint[], apps: readonly EufApplication[], argIds: readonly (readonly string[])[], graph: EGraph, sorts: ReadonlyMap<string, Sort>): boolean => {
  let merged = false;
  for (let i = 0; i < apps.length; i += 1) {
    const a = apps[i] as EufApplication;
    const idsA = argIds[i] as readonly string[];
    for (let j = i + 1; j < apps.length; j += 1) {
      const b = apps[j] as EufApplication;
      if ((a.fn !== b.fn) || (a.args.length !== b.args.length) || graph.areEqual(a.varName, b.varName)) {
        continue;
      }
      const idsB = argIds[j] as readonly string[];
      let allEqual = true;
      for (let k = 0; k < a.args.length; k += 1) {
        const idA = idsA[k] as string;
        const idB = idsB[k] as string;
        if (graph.areEqual(idA, idB)) {
          continue;
        }
        if (!(entailsEqual(full, sorts, (a.args[k] as Sym), (b.args[k] as Sym)))) {
          allEqual = false;
          break;
        }
      }
      if (allEqual) {
        for (let k = 0; k < idsA.length; k += 1) {
          if (graph.merge((idsA[k] as string), (idsB[k] as string))) {
            merged = true;
          }
        }
      }
    }
  }
  return merged;
};

const seedAndPropagateEGraph = (conj: readonly Constraint[], apps: readonly EufApplication[], definitions: ReadonlyMap<string, readonly Constraint[]>, sorts: ReadonlyMap<string, Sort>): { readonly conj: readonly Constraint[]; readonly graph: EGraph } => {
  const graph = new EGraph();
  const argIds = apps.map(((app) => app.args.map(symTermId)));
  for (let i = 0; i < apps.length; i += 1) {
    const app = apps[i] as EufApplication;
    graph.internApp(app.fn, (argIds[i] as readonly string[]), app.varName);
  }
  let current = conj;
  const emitted = new Set<string>();
  for (const c of withDefinitions(current, definitions)) {
    const pair = extractDirectEquality(c);
    if (pair !== undefined) {
      graph.merge(pair[0], pair[1]);
    }
  }
  for (let round = 0; round <= apps.length; round += 1) {
    graph.propagate();
    current = appendEGraphEqualities(current, apps, graph, emitted);
    const full = withDefinitions(current, definitions);
    if (!(safeSatisfiable(full, sorts))) {
      break;
    }
    if (!(mergeEntailedArgPairs(full, apps, argIds, graph, sorts))) {
      break;
    }
  }
  return { "conj": current, graph };
};

const hasFeasiblePairViolation = (full: readonly Constraint[], a: EufApplication, b: EufApplication, sorts: ReadonlyMap<string, Sort>): boolean => {
  try {
    const argsEq = argsEqualFormula(a, b);
    const resNeq = not(equal(numberSym(variable(a.varName)), numberSym(variable(b.varName))));
    const viol = and([full], and(argsEq, resNeq));
    return viol.some(((branch) => safeSatisfiable(branch, sorts)));
  } catch (error) {
    if (error instanceof LogicError) {
      return false;
    }
    throw error;
  }
};

const findFeasibleViolation = (conj: readonly Constraint[], apps: readonly EufApplication[], graph: EGraph, definitions: ReadonlyMap<string, readonly Constraint[]>, sorts: ReadonlyMap<string, Sort>): CongruenceViolation | undefined => {
  const full = withDefinitions(conj, definitions);
  const sol = safeSolve(full, sorts);
  if (sol === undefined) {
    return undefined;
  }
  const direct = findCongruenceViolation(apps, sol);
  if (direct !== undefined) {
    return direct;
  }
  for (let i = 0; i < apps.length; i += 1) {
    const a = apps[i] as EufApplication;
    for (let j = i + 1; j < apps.length; j += 1) {
      const b = apps[j] as EufApplication;
      if ((a.fn !== b.fn) || (a.args.length !== b.args.length) || graph.areEqual(a.varName, b.varName)) {
        continue;
      }
      if (hasFeasiblePairViolation(full, a, b, sorts)) {
        return { a, b };
      }
    }
  }
  return undefined;
};

const splitOnViolation = (conj: readonly Constraint[], violation: CongruenceViolation): Formula | undefined => {
  try {
    const argsEq = argsEqualFormula(violation.a, violation.b);
    const resEq = equal(numberSym(variable(violation.a.varName)), numberSym(variable(violation.b.varName)));
    const lemma = or(not(argsEq), resEq);
    return and([conj], lemma);
  } catch (error) {
    if (error instanceof LogicError) {
      return undefined;
    }
    throw error;
  }
};

/** Propagates EUF congruence across an ObligationIR formula via `EGraph` closure without eager exponential DNF Ackermannization, lazily refining only pairs with feasible congruence violations. */
export const propagateEGraphCongruence = (formula: Formula, apps: ReadonlyMap<string, EufApplication> | readonly EufApplication[], definitions: ReadonlyMap<string, readonly Constraint[]>, sorts: ReadonlyMap<string, Sort>): Formula => {
  const ir = buildObligationIR(formula, apps, definitions, sorts);
  if ((ir.eufApps.length < 2) || (formula.length === 0)) {
    return formula;
  }
  const queue = [...(formula)] as (readonly Constraint[])[];
  const out = [] as (readonly Constraint[])[];
  while (queue.length > 0) {
    const conj = queue.shift() as readonly Constraint[];
    const step = seedAndPropagateEGraph(conj, ir.eufApps, definitions, sorts);
    const violation = findFeasibleViolation(step.conj, ir.eufApps, step.graph, definitions, sorts);
    if (violation === undefined) {
      out.push(step.conj);
      continue;
    }
    const children = splitOnViolation(step.conj, violation);
    const currentCount = out.length + queue.length;
    if ((children === undefined) || ((currentCount + children.length) > nextConjunctionBudget(currentCount, children.length, MOST_WAYS))) {
      out.push(step.conj);
      continue;
    }
    for (const child of children) {
      queue.push(child);
    }
  }
  return out;
};
