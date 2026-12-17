/**
 * Linear arithmetic & Boolean S-expression compiler targeting `@lionlang/core`'s
 * lazy DPLL(T) SMT solver (`solveSmt`) and 9-primitive De Bruijn proof kernel (`verifyProof`).
 */

import {
  type Clause,
  type Lit,
  makeIntLinAtom,
  negLit,
  type ProofCert,
  type ProofClaim,
  parseRational,
  RAT_NEG_ONE,
  RAT_ONE,
  RAT_ZERO,
  type Rational,
  rat,
  ratAdd,
  ratCmp,
  ratEq,
  ratFromNumber,
  ratMul,
  ratNeg,
  ratSub,
  ratToNumber,
  type SmtProblem,
  solveSmt,
  type TheoryAtom,
  verifyProof,
} from "@lionlang/core";

export type FormulaSmtResult =
  | {
      readonly cert: ProofCert;
      readonly claim: ProofClaim;
      readonly kernelValid: boolean;
      readonly status: "unsat";
    }
  | {
      readonly model: Readonly<Record<string, number>>;
      readonly status: "sat";
    }
  | {
      readonly reason: string;
      readonly status: "unknown";
    };

interface LinForm {
  readonly coeffs: readonly Rational[];
  readonly constant: Rational;
}

const zeroForm = (nVars: number, constant: Rational = RAT_ZERO): LinForm => ({
  coeffs: Array.from({ length: nVars }, () => RAT_ZERO),
  constant,
});

const varForm = (nVars: number, idx: number): LinForm => {
  const coeffs: Rational[] = Array.from({ length: nVars }, () => RAT_ZERO);
  coeffs[idx] = RAT_ONE;
  return { coeffs, constant: RAT_ZERO };
};

const addForm = (a: LinForm, b: LinForm): LinForm => ({
  coeffs: a.coeffs.map((c, i) => ratAdd(c, b.coeffs[i] ?? RAT_ZERO)),
  constant: ratAdd(a.constant, b.constant),
});

const subForm = (a: LinForm, b: LinForm): LinForm => ({
  coeffs: a.coeffs.map((c, i) => ratSub(c, b.coeffs[i] ?? RAT_ZERO)),
  constant: ratSub(a.constant, b.constant),
});

const scaleForm = (f: LinForm, k: Rational): LinForm => ({
  coeffs: f.coeffs.map((c) => ratMul(c, k)),
  constant: ratMul(f.constant, k),
});

const isConstForm = (f: LinForm): boolean =>
  f.coeffs.every((c) => ratEq(c, RAT_ZERO));

const parseLinear = (
  expr: unknown,
  varIndex: ReadonlyMap<string, number>,
  statePrefixes: Readonly<Record<string, string>>
): LinForm => {
  const nVars = varIndex.size;
  if (typeof expr === "number") {
    return zeroForm(nVars, ratFromNumber(expr));
  }
  if (typeof expr === "boolean") {
    return zeroForm(nVars, expr ? RAT_ONE : RAT_ZERO);
  }
  if (typeof expr === "string") {
    const idx = varIndex.get(expr);
    if (idx === undefined) {
      throw new Error(`Unknown SMT linear variable "${expr}"`);
    }
    return varForm(nVars, idx);
  }
  if (!Array.isArray(expr) || expr.length === 0) {
    throw new Error(`Unsupported linear expression: ${JSON.stringify(expr)}`);
  }
  const op = expr[0];
  if (op === "rat") {
    if (typeof expr[1] === "string" && expr[2] === undefined) {
      return zeroForm(nVars, parseRational(expr[1]));
    }
    if (typeof expr[1] === "number") {
      return zeroForm(
        nVars,
        rat(expr[1], typeof expr[2] === "number" ? expr[2] : 1)
      );
    }
  }
  if (op === "get" && typeof expr[1] === "string") {
    const prefix = statePrefixes[expr[1]];
    const rawField = expr[2];
    const field =
      typeof rawField === "string"
        ? rawField
        : Array.isArray(rawField) &&
            rawField[0] === "quote" &&
            typeof rawField[1] === "string"
          ? rawField[1]
          : undefined;
    if (prefix !== undefined && field !== undefined) {
      const fullName = `${prefix}${field}`;
      const idx = varIndex.get(fullName);
      if (idx === undefined) {
        throw new Error(`Unknown state variable "${fullName}"`);
      }
      return varForm(nVars, idx);
    }
  }
  if (op === "+") {
    let acc = zeroForm(nVars);
    for (let i = 1; i < expr.length; i += 1) {
      acc = addForm(acc, parseLinear(expr[i], varIndex, statePrefixes));
    }
    return acc;
  }
  if (op === "-") {
    if (expr.length === 2) {
      return scaleForm(
        parseLinear(expr[1], varIndex, statePrefixes),
        RAT_NEG_ONE
      );
    }
    let acc = parseLinear(expr[1], varIndex, statePrefixes);
    for (let i = 2; i < expr.length; i += 1) {
      acc = subForm(acc, parseLinear(expr[i], varIndex, statePrefixes));
    }
    return acc;
  }
  if (op === "*") {
    let acc = zeroForm(nVars, RAT_ONE);
    for (let i = 1; i < expr.length; i += 1) {
      const term = parseLinear(expr[i], varIndex, statePrefixes);
      if (isConstForm(acc)) {
        acc = scaleForm(term, acc.constant);
      } else if (isConstForm(term)) {
        acc = scaleForm(acc, term.constant);
      } else {
        throw new Error("Nonlinear multiplication is not supported in LRA/LIA");
      }
    }
    return acc;
  }
  throw new Error(`Unsupported linear operator "${String(op)}"`);
};

type EncodedLit =
  | { readonly kind: "const"; readonly value: boolean }
  | { readonly kind: "lit"; readonly lit: Lit };

interface TseitinBuilder {
  readonly atomCache: Map<string, number>;
  readonly atoms: Map<number, TheoryAtom>;
  readonly cnf: Clause[];
  nextVar: number;
}

const allocVar = (b: TseitinBuilder): number => {
  const id = b.nextVar;
  b.nextVar += 1;
  return id;
};

const linAtomKey = (
  coeffs: readonly Rational[],
  bound: Rational,
  strict: boolean
): string =>
  `${coeffs.map((c) => `${c.num}/${c.den}`).join(",")}|${bound.num}/${bound.den}|${strict ? "<" : "<="}`;

const negateEncoded = (e: EncodedLit): EncodedLit =>
  e.kind === "const"
    ? { kind: "const", value: !e.value }
    : { kind: "lit", lit: negLit(e.lit) };

const encodeLinCmp = (
  op: "<" | "<=" | ">" | ">=",
  lhs: LinForm,
  rhs: LinForm,
  b: TseitinBuilder
): EncodedLit => {
  // Rewrite into `coeffs · x <= bound` (or `< bound` if strict)
  const diff =
    op === "<" || op === "<=" ? subForm(lhs, rhs) : subForm(rhs, lhs);
  const strict = op === "<" || op === ">";
  const bound = ratNeg(diff.constant);
  if (isConstForm(diff)) {
    const cmp = ratCmp(RAT_ZERO, bound);
    return { kind: "const", value: strict ? cmp < 0 : cmp <= 0 };
  }
  const posKey = linAtomKey(diff.coeffs, bound, strict);
  const existingPos = b.atomCache.get(posKey);
  if (existingPos !== undefined) {
    return { kind: "lit", lit: { v: existingPos, pos: true } };
  }
  const negKey = linAtomKey(
    diff.coeffs.map((c) => ratNeg(c)),
    ratNeg(bound),
    !strict
  );
  const existingNeg = b.atomCache.get(negKey);
  if (existingNeg !== undefined) {
    return { kind: "lit", lit: { v: existingNeg, pos: false } };
  }
  const v = allocVar(b);
  b.atoms.set(v, makeIntLinAtom(diff.coeffs, bound, strict));
  b.atomCache.set(posKey, v);
  return { kind: "lit", lit: { v, pos: true } };
};

const encodeAnd = (
  items: readonly EncodedLit[],
  b: TseitinBuilder
): EncodedLit => {
  const lits: Lit[] = [];
  for (const item of items) {
    if (item.kind === "const") {
      if (!item.value) {
        return { kind: "const", value: false };
      }
    } else {
      lits.push(item.lit);
    }
  }
  if (lits.length === 0) {
    return { kind: "const", value: true };
  }
  if (lits.length === 1) {
    return { kind: "lit", lit: lits[0] as Lit };
  }
  const z = allocVar(b);
  for (const l of lits) {
    b.cnf.push([{ v: z, pos: false }, l]);
  }
  b.cnf.push([{ v: z, pos: true }, ...lits.map(negLit)]);
  return { kind: "lit", lit: { v: z, pos: true } };
};

const encodeOr = (
  items: readonly EncodedLit[],
  b: TseitinBuilder
): EncodedLit => {
  const lits: Lit[] = [];
  for (const item of items) {
    if (item.kind === "const") {
      if (item.value) {
        return { kind: "const", value: true };
      }
    } else {
      lits.push(item.lit);
    }
  }
  if (lits.length === 0) {
    return { kind: "const", value: false };
  }
  if (lits.length === 1) {
    return { kind: "lit", lit: lits[0] as Lit };
  }
  const z = allocVar(b);
  for (const l of lits) {
    b.cnf.push([negLit(l), { v: z, pos: true }]);
  }
  b.cnf.push([{ v: z, pos: false }, ...lits]);
  return { kind: "lit", lit: { v: z, pos: true } };
};

const encodeBool = (
  expr: unknown,
  varIndex: ReadonlyMap<string, number>,
  statePrefixes: Readonly<Record<string, string>>,
  b: TseitinBuilder
): EncodedLit => {
  if (typeof expr === "boolean") {
    return { kind: "const", value: expr };
  }
  if (!Array.isArray(expr) || expr.length === 0) {
    throw new Error(`Unsupported Boolean formula: ${JSON.stringify(expr)}`);
  }
  const op = expr[0];
  if (op === "and") {
    return encodeAnd(
      expr.slice(1).map((e) => encodeBool(e, varIndex, statePrefixes, b)),
      b
    );
  }
  if (op === "or") {
    return encodeOr(
      expr.slice(1).map((e) => encodeBool(e, varIndex, statePrefixes, b)),
      b
    );
  }
  if (op === "not" && expr.length === 2) {
    return negateEncoded(encodeBool(expr[1], varIndex, statePrefixes, b));
  }
  if (op === "implies" && expr.length === 3) {
    return encodeOr(
      [
        negateEncoded(encodeBool(expr[1], varIndex, statePrefixes, b)),
        encodeBool(expr[2], varIndex, statePrefixes, b),
      ],
      b
    );
  }
  if (op === "=" && expr.length === 3) {
    const lhs = parseLinear(expr[1], varIndex, statePrefixes);
    const rhs = parseLinear(expr[2], varIndex, statePrefixes);
    return encodeAnd(
      [encodeLinCmp("<=", lhs, rhs, b), encodeLinCmp(">=", lhs, rhs, b)],
      b
    );
  }
  if (
    (op === "<" || op === "<=" || op === ">" || op === ">=") &&
    expr.length === 3
  ) {
    const lhs = parseLinear(expr[1], varIndex, statePrefixes);
    const rhs = parseLinear(expr[2], varIndex, statePrefixes);
    return encodeLinCmp(op, lhs, rhs, b);
  }
  throw new Error(`Unsupported Boolean operator "${String(op)}"`);
};

const assertTopLevel = (
  expr: unknown,
  varIndex: ReadonlyMap<string, number>,
  statePrefixes: Readonly<Record<string, string>>,
  b: TseitinBuilder
): boolean => {
  if (Array.isArray(expr) && expr[0] === "and") {
    for (let i = 1; i < expr.length; i += 1) {
      if (!assertTopLevel(expr[i], varIndex, statePrefixes, b)) {
        return false;
      }
    }
    return true;
  }
  const encoded = encodeBool(expr, varIndex, statePrefixes, b);
  if (encoded.kind === "const") {
    return encoded.value;
  }
  b.cnf.push([encoded.lit]);
  return true;
};

/**
 * Compiles a Boolean + linear arithmetic formula into an `SmtProblem`,
 * solves it with `@lionlang/core`'s `solveSmt`, and checks UNSAT certificates
 * independently via `verifyProof`.
 */
export const solveFormulaSmt = (
  formula: unknown,
  varNames: readonly string[],
  domain: "real" | "int",
  statePrefixes: Readonly<Record<string, string>> = {}
): FormulaSmtResult => {
  const varIndex = new Map<string, number>();
  for (let i = 0; i < varNames.length; i += 1) {
    varIndex.set(varNames[i] as string, i);
  }
  const builder: TseitinBuilder = {
    atomCache: new Map(),
    atoms: new Map(),
    cnf: [],
    nextVar: 1,
  };
  const consistent = assertTopLevel(formula, varIndex, statePrefixes, builder);
  if (!consistent) {
    // Emit an explicit propositional contradiction so `solveSmt` + `verifyProof` produce a real De Bruijn RUP cert.
    const v = allocVar(builder);
    builder.cnf.push([{ v, pos: true }], [{ v, pos: false }]);
  }
  if (builder.cnf.length === 0) {
    const model: Record<string, number> = {};
    for (const name of varNames) {
      model[name] = 0;
    }
    return { model, status: "sat" };
  }
  const problem: SmtProblem = {
    atoms: builder.atoms,
    cnf: builder.cnf,
    domain,
  };
  const res = solveSmt(problem);
  if (res.status === "unsat") {
    const verdict = verifyProof(res.cert, res.claim);
    return {
      cert: res.cert,
      claim: res.claim,
      kernelValid: verdict.ok,
      status: "unsat",
    };
  }
  if (res.status === "sat") {
    const model: Record<string, number> = {};
    for (let i = 0; i < varNames.length; i += 1) {
      const name = varNames[i] as string;
      const val = res.arithModel[i];
      model[name] = val === undefined ? 0 : ratToNumber(val);
    }
    return { model, status: "sat" };
  }
  return { reason: res.reason, status: "unknown" };
};
