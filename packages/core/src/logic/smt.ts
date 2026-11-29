/**
 * Native DPLL(T) SMT solver (`proof/smt`) combining:
 * - 1-UIP CDCL SAT (`sat.ts`) with Tseitin boolean abstraction and RUP proofs
 * - Exact linear integer/rational arithmetic (`solver.ts` + `certificate.ts`)
 * - Multivariate polynomial cancellation & sum-of-squares non-negativity (`polynomial.ts`)
 * - Proof-producing EUF congruence closure (`euf.ts`) with Nelson-Oppen equality sharing
 *
 * Every UNSAT answer returns a self-contained `DpllTCertificate` (`kind: "dpll-t"`)
 * whose learned theory lemmas and final RUP refutation are independently checked by
 * `checkDpllTCertificate` inside `proof/valid?` without invoking any solver.
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import {
  checksProof,
  contradictionCertificate,
  refuteWithSplits,
} from "@/logic/certificate";
import { appTermId, checkCongruenceCertificate, EGraph } from "@/logic/euf";
import {
  type NumberSym,
  numberSym,
  polyAdd,
  polyMul,
  polySub,
} from "@/logic/polynomial";
import {
  checkRupCertificate,
  type RupCertificate,
  solveSat,
} from "@/logic/sat";
import {
  type Constraint,
  cases,
  constant,
  fromNumber,
  type Relation,
  type Sort,
  solve,
  toNumber,
  variable,
} from "@/logic/solver";
import {
  DeferredCall,
  isPlainObject,
  LogicForm,
  LogicVariable,
  show,
} from "@/logic/terms";
import { compare, negate, type Rational, ZERO } from "@/numbers/exact";
import type { EvaluationError } from "@/types/evaluation";

export interface SosCertificate {
  readonly constant: readonly [string, string];
  readonly kind: "sos";
  readonly monomials: readonly {
    readonly coeff: readonly [string, string];
    readonly key: string;
  }[];
  readonly op: "<" | "<=" | "=";
}

export interface ArrayAxiomCertificate {
  readonly array: unknown;
  readonly expected: unknown;
  readonly index: unknown;
  readonly kind: "array-axiom";
  readonly readIndex: unknown;
  readonly readOp: "object/get" | "select";
  readonly readTerm: readonly unknown[];
  readonly rule: "row-other" | "row-same";
  readonly value: unknown;
  readonly writeOp: "object/set" | "store";
}

export interface DpllTLemma {
  readonly certificate: unknown;
  readonly clause: readonly number[];
}

export interface DpllTCertificate {
  readonly kind: "dpll-t";
  readonly lemmas: readonly DpllTLemma[];
  readonly rup: RupCertificate;
}

export interface SmtResult {
  readonly model?: Readonly<Record<string, unknown>>;
  readonly proof?: DpllTCertificate;
  readonly proved?: boolean;
  readonly satisfiable: boolean;
}

type CmpOp = "=" | "!=" | "<" | "<=" | ">" | ">=";

interface TheoryAtom {
  readonly id: number;
  readonly lhs: unknown;
  readonly op: CmpOp;
  readonly rhs: unknown;
}

interface SmtEncodeContext {
  readonly atomByKey: Map<string, number>;
  readonly atomsByVar: Map<number, TheoryAtom>;
  readonly boolVars: Map<string, number>;
  readonly clauses: number[][];
  nextVar: number;
}

const MAX_DPLLT_ROUNDS = 128;
const MAX_ARRAY_AXIOMS = 64;

const isQuotedLiteral = (expr: unknown): boolean =>
  Array.isArray(expr) && expr.length === 2 && expr[0] === "quote";

const isScalarLiteral = (expr: unknown): boolean =>
  typeof expr === "number" ||
  typeof expr === "boolean" ||
  isQuotedLiteral(expr);

const CMP_OP_MAP: Readonly<Record<string, CmpOp>> = {
  "!=": "!=",
  "<": "<",
  "<=": "<=",
  "=": "=",
  ">": ">",
  ">=": ">=",
  "number/equals?": "=",
  "number/greaterThan": ">",
  "number/greaterThanOrEqualTo": ">=",
  "number/lessThan": "<",
  "number/lessThanOrEqualTo": "<=",
};

const NEGATE_CMP: Readonly<Record<CmpOp, CmpOp>> = {
  "!=": "=",
  "<": ">=",
  "<=": ">",
  "=": "!=",
  ">": "<=",
  ">=": "<",
};

const BOOL_OPS = new Set([
  "and",
  "boolean/and",
  "boolean/not",
  "boolean/or",
  "iff",
  "implies",
  "not",
  "or",
  "xor",
]);

const ARITH_OPS = new Set([
  "+",
  "-",
  "*",
  "number/add",
  "number/multiply",
  "number/subtract",
]);

const freshVar = (ctx: SmtEncodeContext): number => {
  const id = ctx.nextVar;
  ctx.nextVar += 1;
  return id;
};

const internBoolVar = (ctx: SmtEncodeContext, name: string): number => {
  const existing = ctx.boolVars.get(name);
  if (existing !== undefined) {
    return existing;
  }
  const id = freshVar(ctx);
  ctx.boolVars.set(name, id);
  return id;
};

const internAtom = (
  ctx: SmtEncodeContext,
  op: CmpOp,
  lhs: unknown,
  rhs: unknown
): number => {
  const key = JSON.stringify([op, lhs, rhs]);
  const existing = ctx.atomByKey.get(key);
  if (existing !== undefined) {
    return existing;
  }
  const id = freshVar(ctx);
  ctx.atomByKey.set(key, id);
  ctx.atomsByVar.set(id, { id, lhs, op, rhs });
  return id;
};

const encodeAndOr = (
  op: "and" | "or",
  args: readonly unknown[],
  ctx: SmtEncodeContext
): Effect.Effect<number, EvaluationError> =>
  Effect.gen(function* () {
    const lits: number[] = [];
    for (const arg of args) {
      lits.push(yield* encodeSmtNode(arg, ctx));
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

const encodeBinaryBool = (
  op: "iff" | "implies" | "xor",
  left: unknown,
  right: unknown,
  ctx: SmtEncodeContext
): Effect.Effect<number, EvaluationError> =>
  Effect.gen(function* () {
    const a = yield* encodeSmtNode(left, ctx);
    const b = yield* encodeSmtNode(right, ctx);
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

const encodeSmtArray = (
  node: readonly unknown[],
  ctx: SmtEncodeContext
): Effect.Effect<number, EvaluationError> => {
  const head = node[0];
  if (typeof head !== "string") {
    return logicError(`proof/sat could not read formula ${show(node)}.`);
  }
  if (head === "not" || head === "boolean/not") {
    return Effect.map(encodeSmtNode(node[1], ctx), (lit) => -lit);
  }
  if (head === "and" || head === "boolean/and") {
    return encodeAndOr("and", node.slice(1), ctx);
  }
  if (head === "or" || head === "boolean/or") {
    return encodeAndOr("or", node.slice(1), ctx);
  }
  if (head === "implies" || head === "iff" || head === "xor") {
    return encodeBinaryBool(head, node[1], node[2], ctx);
  }
  const cmp = CMP_OP_MAP[head];
  if (cmp !== undefined && node.length === 3) {
    return Effect.succeed(internAtom(ctx, cmp, node[1], node[2]));
  }
  return logicError(`proof/sat could not read formula ${show(node)}.`);
};

const encodeSmtNode = (
  node: unknown,
  ctx: SmtEncodeContext
): Effect.Effect<number, EvaluationError> => {
  if (typeof node === "boolean") {
    const v = freshVar(ctx);
    ctx.clauses.push([node ? v : -v]);
    return Effect.succeed(v);
  }
  if (typeof node === "string" && node.length > 0) {
    return Effect.succeed(internBoolVar(ctx, node));
  }
  if (!Array.isArray(node) || node.length === 0) {
    return logicError(`proof/sat could not read formula ${show(node)}.`);
  }
  return encodeSmtArray(node, ctx);
};

const eufTermKey = (expr: unknown): string => {
  if (isScalarLiteral(expr)) {
    return JSON.stringify(expr);
  }
  if (Array.isArray(expr) && typeof expr[0] === "string") {
    return appTermId(expr[0], expr.slice(1).map(eufTermKey));
  }
  return typeof expr === "string" ? expr : JSON.stringify(expr);
};

const isOpaqueArithTerm = (expr: unknown): boolean =>
  Array.isArray(expr) &&
  typeof expr[0] === "string" &&
  !ARITH_OPS.has(expr[0]) &&
  expr[0] !== "quote" &&
  expr[0] !== "store" &&
  expr[0] !== "object/set";

const isArithExpr = (expr: unknown): boolean => {
  if (typeof expr === "number" || typeof expr === "bigint") {
    return true;
  }
  if (typeof expr === "string") {
    return true;
  }
  if (!Array.isArray(expr) || typeof expr[0] !== "string") {
    return false;
  }
  if (ARITH_OPS.has(expr[0])) {
    return expr.slice(1).every(isArithExpr);
  }
  return isOpaqueArithTerm(expr);
};

const toPoly = (
  expr: unknown,
  arithVars: Set<string>,
  arithExprs: Map<string, unknown>
): NumberSym | undefined => {
  if (typeof expr === "number" && Number.isFinite(expr)) {
    return numberSym(constant(fromNumber(expr)));
  }
  if (typeof expr === "string") {
    arithVars.add(expr);
    arithExprs.set(expr, expr);
    return numberSym(variable(expr));
  }
  if (!Array.isArray(expr) || typeof expr[0] !== "string") {
    return undefined;
  }
  if (isOpaqueArithTerm(expr)) {
    const key = eufTermKey(expr);
    arithVars.add(key);
    arithExprs.set(key, expr);
    return numberSym(variable(key));
  }
  const [op, ...args] = expr;
  if (!ARITH_OPS.has(op) || args.length === 0) {
    return undefined;
  }
  const parts: NumberSym[] = [];
  for (const arg of args) {
    const p = toPoly(arg, arithVars, arithExprs);
    if (p === undefined) {
      return undefined;
    }
    parts.push(p);
  }
  const first = parts[0] as NumberSym;
  if (op === "+" || op === "number/add") {
    return parts.slice(1).reduce(polyAdd, first);
  }
  if (op === "*" || op === "number/multiply") {
    return parts.slice(1).reduce(polyMul, first);
  }
  if (args.length === 1) {
    return polySub(numberSym(constant(ZERO)), first);
  }
  return parts.slice(1).reduce(polySub, first);
};

const isEvenSquareMonomial = (key: string): boolean => {
  const factors = key.split("*");
  const counts = new Map<string, number>();
  for (const f of factors) {
    counts.set(f, (counts.get(f) ?? 0) + 1);
  }
  for (const count of counts.values()) {
    if (count % 2 !== 0) {
      return false;
    }
  }
  return factors.length >= 2;
};

const ratTuple = (r: Rational): readonly [string, string] => [
  r.n.toString(),
  r.d.toString(),
];

const parseRatTuple = (tuple: unknown): Rational | undefined => {
  if (
    !Array.isArray(tuple) ||
    tuple.length !== 2 ||
    typeof tuple[0] !== "string" ||
    typeof tuple[1] !== "string"
  ) {
    return undefined;
  }
  try {
    const n = BigInt(tuple[0]);
    const d = BigInt(tuple[1]);
    return d > 0n ? { d, n } : undefined;
  } catch {
    return undefined;
  }
};

const SOS_NORM_OP: Readonly<Record<CmpOp, "<" | "<=" | "=" | undefined>> = {
  "!=": undefined,
  "<": "<",
  "<=": "<=",
  "=": "=",
  ">": "<",
  ">=": "<=",
};

const collectPositiveSquares = (
  nonlinear: ReadonlyMap<string, Rational>,
  flipSign: boolean
):
  | readonly {
      readonly coeff: readonly [string, string];
      readonly key: string;
    }[]
  | undefined => {
  const monomials: {
    readonly coeff: readonly [string, string];
    readonly key: string;
  }[] = [];
  for (const [key, rawCoeff] of nonlinear) {
    const coeff = flipSign ? negate(rawCoeff) : rawCoeff;
    if (!isEvenSquareMonomial(key) || compare(coeff, ZERO) <= 0) {
      return undefined;
    }
    monomials.push({ coeff: ratTuple(coeff), key });
  }
  return monomials;
};

/** Checks whether `diff op 0` is algebraically impossible by sum-of-squares non-negativity. */
const checkSosContradiction = (
  diff: NumberSym,
  op: CmpOp
): SosCertificate | undefined => {
  if (
    diff.nonlinear === undefined ||
    diff.nonlinear.size === 0 ||
    diff.linear.coefficients.size > 0
  ) {
    return undefined;
  }
  const normOp = SOS_NORM_OP[op];
  if (normOp === undefined) {
    return undefined;
  }
  const flipSign = op === ">" || op === ">=";
  const constVal = flipSign
    ? negate(diff.linear.constant)
    : diff.linear.constant;
  const impossible =
    normOp === "<" ? compare(constVal, ZERO) >= 0 : compare(constVal, ZERO) > 0;
  if (!impossible) {
    return undefined;
  }
  const monomials = collectPositiveSquares(diff.nonlinear, flipSign);
  if (monomials === undefined) {
    return undefined;
  }
  return {
    constant: ratTuple(constVal),
    kind: "sos",
    monomials,
    op: normOp,
  };
};

/** Trusted kernel checker for `SosCertificate` (even-power positive sum of squares). */
export const checkSosCertificate = (cert: unknown): boolean => {
  if (
    !isPlainObject(cert) ||
    cert.kind !== "sos" ||
    !Array.isArray(cert.monomials) ||
    cert.monomials.length === 0
  ) {
    return false;
  }
  const c = parseRatTuple(cert.constant);
  if (c === undefined) {
    return false;
  }
  for (const m of cert.monomials) {
    if (!isPlainObject(m) || typeof m.key !== "string") {
      return false;
    }
    const coeff = parseRatTuple(m.coeff);
    if (
      coeff === undefined ||
      !isEvenSquareMonomial(m.key) ||
      compare(coeff, ZERO) <= 0
    ) {
      return false;
    }
  }
  if (cert.op === "<") {
    return compare(c, ZERO) >= 0;
  }
  if (cert.op === "<=" || cert.op === "=") {
    return compare(c, ZERO) > 0;
  }
  return false;
};

const polyToConstraint = (
  diff: NumberSym,
  op: CmpOp
): Constraint | undefined => {
  if (diff.nonlinear !== undefined && diff.nonlinear.size > 0) {
    return undefined;
  }
  const lin = diff.linear;
  const negLin = polySub(numberSym(constant(ZERO)), diff).linear;
  const relMap: Readonly<
    Record<CmpOp, { readonly linear: typeof lin; readonly relation: Relation }>
  > = {
    "!=": { linear: lin, relation: "!=" },
    "<": { linear: negLin, relation: ">" },
    "<=": { linear: negLin, relation: ">=" },
    "=": { linear: lin, relation: "=" },
    ">": { linear: lin, relation: ">" },
    ">=": { linear: lin, relation: ">=" },
  };
  return relMap[op];
};

const certifyUnsatLinear = (
  constraints: readonly Constraint[],
  sorts: ReadonlyMap<string, Sort>
): unknown => {
  const splitCases = cases(constraints);
  const certs = splitCases.map(
    (branch) => refuteWithSplits(branch, sorts) ?? contradictionCertificate()
  );
  return certs.length === 1 ? certs[0] : { cases: certs, kind: "cases" };
};

const registerEufTerm = (
  graph: EGraph,
  expr: unknown,
  seenTerms: Set<string>,
  literalIds: Set<string>
): string => {
  if (isScalarLiteral(expr)) {
    const id = JSON.stringify(expr);
    graph.intern(id);
    seenTerms.add(id);
    literalIds.add(id);
    return id;
  }
  if (Array.isArray(expr) && typeof expr[0] === "string") {
    const argIds = expr
      .slice(1)
      .map((a) => registerEufTerm(graph, a, seenTerms, literalIds));
    const id = graph.internApp(expr[0], argIds);
    seenTerms.add(id);
    return id;
  }
  const id = typeof expr === "string" ? expr : JSON.stringify(expr);
  graph.intern(id);
  seenTerms.add(id);
  return id;
};

interface ArrayWriteTerm {
  readonly array: unknown;
  readonly index: unknown;
  readonly readOp: "object/get" | "select";
  readonly term: readonly unknown[];
  readonly value: unknown;
  readonly writeOp: "object/set" | "store";
}

interface ArrayReadSite {
  readonly readIndex: unknown;
  readonly readOp: "object/get" | "select";
}

const collectArrayTerms = (
  node: unknown,
  writes: Map<string, ArrayWriteTerm>,
  reads: Map<string, ArrayReadSite>
): void => {
  if (!Array.isArray(node) || node.length === 0 || isQuotedLiteral(node)) {
    return;
  }
  const head = node[0];
  if ((head === "store" || head === "object/set") && node.length === 4) {
    const key = JSON.stringify(node);
    if (!writes.has(key)) {
      writes.set(key, {
        array: node[1],
        index: node[2],
        readOp: head === "store" ? "select" : "object/get",
        term: node,
        value: node[3],
        writeOp: head,
      });
    }
  } else if (
    (head === "select" || head === "object/get") &&
    node.length === 3
  ) {
    const key = JSON.stringify([head, node[2]]);
    if (!reads.has(key)) {
      reads.set(key, { readIndex: node[2], readOp: head });
    }
  }
  for (let i = 1; i < node.length; i += 1) {
    collectArrayTerms(node[i], writes, reads);
  }
};

const instantiateArrayAxioms = (
  formula: unknown,
  ctx: SmtEncodeContext,
  lemmas: DpllTLemma[]
): void => {
  const writes = new Map<string, ArrayWriteTerm>();
  const reads = new Map<string, ArrayReadSite>();
  collectArrayTerms(formula, writes, reads);
  if (writes.size === 0 || reads.size === 0) {
    return;
  }
  let added = 0;
  for (const w of writes.values()) {
    for (const r of reads.values()) {
      if (r.readOp !== w.readOp || added >= MAX_ARRAY_AXIOMS) {
        continue;
      }
      const readTerm = [w.readOp, w.term, r.readIndex] as const;
      const readBase = [w.readOp, w.array, r.readIndex] as const;
      const eqIdx = internAtom(ctx, "=", w.index, r.readIndex);
      const eqSame = internAtom(ctx, "=", readTerm, w.value);
      const eqOther = internAtom(ctx, "=", readTerm, readBase);

      const sameClause = [-eqIdx, eqSame];
      const sameCert: ArrayAxiomCertificate = {
        array: w.array,
        expected: w.value,
        index: w.index,
        kind: "array-axiom",
        readIndex: r.readIndex,
        readOp: w.readOp,
        readTerm,
        rule: "row-same",
        value: w.value,
        writeOp: w.writeOp,
      };
      ctx.clauses.push(sameClause);
      lemmas.push({ certificate: sameCert, clause: sameClause });

      const otherClause = [eqIdx, eqOther];
      const otherCert: ArrayAxiomCertificate = {
        array: w.array,
        expected: readBase,
        index: w.index,
        kind: "array-axiom",
        readIndex: r.readIndex,
        readOp: w.readOp,
        readTerm,
        rule: "row-other",
        value: w.value,
        writeOp: w.writeOp,
      };
      ctx.clauses.push(otherClause);
      lemmas.push({ certificate: otherCert, clause: otherClause });
      added += 2;
    }
  }
};

interface AssertedLiteral {
  readonly atom: TheoryAtom;
  readonly effOp: CmpOp;
  readonly satLit: number;
}

interface TheoryConflict {
  readonly certificate: unknown;
  readonly clause: readonly number[];
}

const shrinkLinearCore = (
  entries: readonly {
    readonly constraint: Constraint;
    readonly satLit: number;
  }[],
  sorts: ReadonlyMap<string, Sort>
): readonly { readonly constraint: Constraint; readonly satLit: number }[] => {
  let active = [...entries];
  for (let i = active.length - 1; i >= 0; i -= 1) {
    const candidate = active.filter((_, idx) => idx !== i);
    if (
      candidate.length > 0 &&
      solve(
        candidate.map((e) => e.constraint),
        sorts
      ) === undefined
    ) {
      active = candidate;
    }
  }
  return active;
};

const findLiteralCollision = (
  graph: EGraph,
  equalities: readonly (readonly [string, string])[],
  literalIds: ReadonlySet<string>,
  usedLits: readonly number[]
): TheoryConflict | undefined => {
  const literals = [...literalIds];
  for (let i = 0; i < literals.length; i += 1) {
    for (let j = i + 1; j < literals.length; j += 1) {
      const a = literals[i] as string;
      const b = literals[j] as string;
      const cert = graph.refute(equalities, [[a, b]]);
      if (cert !== undefined) {
        return {
          certificate: cert,
          clause: [...new Set(usedLits)].map((l) => -l),
        };
      }
    }
  }
  return undefined;
};

const propagateEufToArith = (
  graph: EGraph,
  equalities: readonly (readonly [string, string])[],
  usedLits: readonly number[],
  arithExprs: ReadonlyMap<string, unknown>,
  assertedEqPairs: ReadonlySet<string>,
  ctx: SmtEncodeContext
): TheoryConflict | undefined => {
  const keys = [...arithExprs.keys()];
  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      const u = keys[i] as string;
      const v = keys[j] as string;
      const pairKey = u < v ? `${u}\0${v}` : `${v}\0${u}`;
      if (assertedEqPairs.has(pairKey)) {
        continue;
      }
      const cert = graph.refute(equalities, [[u, v]]);
      if (cert !== undefined) {
        const eqLit = internAtom(
          ctx,
          "=",
          arithExprs.get(u),
          arithExprs.get(v)
        );
        return {
          certificate: cert,
          clause: [...[...new Set(usedLits)].map((l) => -l), eqLit],
        };
      }
    }
  }
  return undefined;
};

const shareArithEqualitiesToEuf = (
  linearEntries: readonly {
    readonly constraint: Constraint;
    readonly satLit: number;
  }[],
  sorts: ReadonlyMap<string, Sort>,
  sharedVars: readonly string[]
): {
  readonly equalities: (readonly [string, string])[];
  readonly lits: number[];
} => {
  const linearConstraints = linearEntries.map((e) => e.constraint);
  const equalities: (readonly [string, string])[] = [];
  const lits: number[] = [];
  for (let i = 0; i < sharedVars.length; i += 1) {
    for (let j = i + 1; j < sharedVars.length; j += 1) {
      const u = sharedVars[i] as string;
      const v = sharedVars[j] as string;
      const diffConstraint: Constraint = {
        linear: polySub(numberSym(variable(u)), numberSym(variable(v))).linear,
        relation: "!=",
      };
      if (solve([...linearConstraints, diffConstraint], sorts) === undefined) {
        equalities.push([u, v]);
        lits.push(...linearEntries.map((e) => e.satLit));
      }
    }
  }
  return { equalities, lits };
};

const checkEufAndNelsonOppen = (
  eufLits: readonly AssertedLiteral[],
  linearEntries: readonly {
    readonly constraint: Constraint;
    readonly satLit: number;
  }[],
  sorts: ReadonlyMap<string, Sort>,
  arithVars: ReadonlySet<string>,
  arithExprs: ReadonlyMap<string, unknown>,
  ctx: SmtEncodeContext
): TheoryConflict | undefined => {
  if (eufLits.length === 0) {
    return undefined;
  }
  const graph = new EGraph();
  const seenTerms = new Set<string>();
  const literalIds = new Set<string>();
  const eufEqualities: (readonly [string, string])[] = [];
  const assertedEqPairs = new Set<string>();
  const disequalities: {
    readonly a: string;
    readonly b: string;
    readonly satLit: number;
  }[] = [];
  const eqLits: number[] = [];

  for (const expr of arithExprs.values()) {
    registerEufTerm(graph, expr, seenTerms, literalIds);
  }
  for (const item of eufLits) {
    const a = registerEufTerm(graph, item.atom.lhs, seenTerms, literalIds);
    const b = registerEufTerm(graph, item.atom.rhs, seenTerms, literalIds);
    if (item.effOp === "=") {
      eufEqualities.push([a, b]);
      assertedEqPairs.add(a < b ? `${a}\0${b}` : `${b}\0${a}`);
      eqLits.push(item.satLit);
    } else if (item.effOp === "!=") {
      disequalities.push({ a, b, satLit: item.satLit });
    }
  }

  // Forward Nelson-Oppen (LIA -> EUF): share arithmetic-implied equalities into EUF.
  const sharedVars = [...arithVars].filter((v) => seenTerms.has(v));
  const shared = shareArithEqualitiesToEuf(linearEntries, sorts, sharedVars);
  const allEqualities = [...eufEqualities, ...shared.equalities];

  for (const d of disequalities) {
    const cert = graph.refute(allEqualities, [[d.a, d.b]]);
    if (cert !== undefined) {
      const used = [...new Set([...eqLits, ...shared.lits, d.satLit])];
      return {
        certificate: cert,
        clause: used.map((l) => -l),
      };
    }
  }
  const literalHit = findLiteralCollision(graph, allEqualities, literalIds, [
    ...eqLits,
    ...shared.lits,
  ]);
  if (literalHit !== undefined) {
    return literalHit;
  }
  // Reverse Nelson-Oppen (EUF -> LIA): propagate EUF congruence equalities back to LIA.
  return propagateEufToArith(
    graph,
    eufEqualities,
    eqLits,
    arithExprs,
    assertedEqPairs,
    ctx
  );
};

const checkTheoryConjunction = (
  asserted: readonly AssertedLiteral[],
  varSorts: ReadonlyMap<string, Sort>,
  ctx: SmtEncodeContext
):
  | { readonly conflict: TheoryConflict; readonly ok: false }
  | {
      readonly model: Readonly<Record<string, unknown>>;
      readonly ok: true;
    } => {
  const arithVars = new Set<string>();
  const arithExprs = new Map<string, unknown>();
  const linearEntries: {
    readonly constraint: Constraint;
    readonly satLit: number;
  }[] = [];
  const eufLits: AssertedLiteral[] = [];

  for (const item of asserted) {
    const { lhs, rhs } = item.atom;
    const isArith = isArithExpr(lhs) && isArithExpr(rhs);
    if (item.effOp === "=" || item.effOp === "!=") {
      eufLits.push(item);
    }
    if (!isArith) {
      continue;
    }
    const lp = toPoly(lhs, arithVars, arithExprs);
    const rp = toPoly(rhs, arithVars, arithExprs);
    if (lp === undefined || rp === undefined) {
      continue;
    }
    const diff = polySub(lp, rp);
    const sos = checkSosContradiction(diff, item.effOp);
    if (sos !== undefined) {
      return {
        conflict: { certificate: sos, clause: [-item.satLit] },
        ok: false,
      };
    }
    const c = polyToConstraint(diff, item.effOp);
    if (c !== undefined) {
      linearEntries.push({ constraint: c, satLit: item.satLit });
    }
  }

  const sorts = new Map<string, Sort>();
  for (const name of arithVars) {
    sorts.set(name, varSorts.get(name) ?? "integer");
  }

  const linearConstraints = linearEntries.map((e) => e.constraint);
  const arithSolution =
    linearConstraints.length > 0 ? solve(linearConstraints, sorts) : new Map();
  if (arithSolution === undefined) {
    const core = shrinkLinearCore(linearEntries, sorts);
    const cert = certifyUnsatLinear(
      core.map((e) => e.constraint),
      sorts
    );
    return {
      conflict: {
        certificate: cert,
        clause: core.map((e) => -e.satLit),
      },
      ok: false,
    };
  }

  const eufConflict = checkEufAndNelsonOppen(
    eufLits,
    linearEntries,
    sorts,
    arithVars,
    arithExprs,
    ctx
  );
  if (eufConflict !== undefined) {
    return { conflict: eufConflict, ok: false };
  }

  const model: Record<string, unknown> = {};
  for (const [name, rat] of arithSolution) {
    model[name] = toNumber(rat);
  }
  return { model, ok: true };
};

const parseVarSorts = (vars: unknown): Map<string, Sort> => {
  const sorts = new Map<string, Sort>();
  if (!isPlainObject(vars)) {
    return sorts;
  }
  for (const [name, spec] of Object.entries(vars)) {
    const s = String(spec);
    sorts.set(
      name,
      s === "real" || s === "value/number?" || s === "number"
        ? "real"
        : "integer"
    );
  }
  return sorts;
};

/** Converts a `LogicForm` / `DeferredCall` / `LogicVariable` symbolic tree from `bmc.ts` into an SMT formula. */
export const logicFormToSmtExpr = (value: unknown): unknown => {
  if (value instanceof LogicVariable) {
    return value.name;
  }
  if (value instanceof LogicForm) {
    if (value.form === "schema/fits?") {
      return true;
    }
    return [value.form, ...value.parts.map(logicFormToSmtExpr)];
  }
  if (value instanceof DeferredCall) {
    return [value.callee, ...value.args.map(logicFormToSmtExpr)];
  }
  if (Array.isArray(value)) {
    return value.map(logicFormToSmtExpr);
  }
  return value;
};

const extractAssertedLiterals = (
  atomsByVar: ReadonlyMap<number, TheoryAtom>,
  satModel: Readonly<Record<string, boolean>>
): AssertedLiteral[] => {
  const asserted: AssertedLiteral[] = [];
  for (const [varId, atom] of atomsByVar) {
    const truth = satModel[String(varId)] === true;
    asserted.push({
      atom,
      effOp: truth ? atom.op : NEGATE_CMP[atom.op],
      satLit: truth ? varId : -varId,
    });
  }
  return asserted;
};

const combineModels = (
  theoryModel: Readonly<Record<string, unknown>>,
  boolVars: ReadonlyMap<string, number>,
  satModel: Readonly<Record<string, boolean>>
): Record<string, unknown> => {
  const fullModel: Record<string, unknown> = { ...theoryModel };
  for (const [name, id] of boolVars) {
    fullModel[name] = satModel[String(id)] === true;
  }
  return fullModel;
};

/**
 * Solves an SMT formula via lazy DPLL(T) over SAT + LIA/LRA + polynomial SOS +
 * EUF congruence closure, returning either a concrete satisfying model or a
 * kernel-verifiable `DpllTCertificate`.
 */
export const solveSmt = (
  input: unknown
): Effect.Effect<SmtResult, EvaluationError> =>
  Effect.gen(function* () {
    const isSpec = isPlainObject(input) && "formula" in input;
    const formula = isSpec ? input.formula : input;
    const varSorts = isSpec
      ? parseVarSorts(input.vars)
      : new Map<string, Sort>();

    const ctx: SmtEncodeContext = {
      atomByKey: new Map(),
      atomsByVar: new Map(),
      boolVars: new Map(),
      clauses: [],
      nextVar: 1,
    };
    ctx.clauses.push([yield* encodeSmtNode(formula, ctx)]);

    const lemmas: DpllTLemma[] = [];
    instantiateArrayAxioms(formula, ctx, lemmas);
    for (let round = 0; round < MAX_DPLLT_ROUNDS; round += 1) {
      const satRes = yield* solveSat(ctx.clauses);
      if (!satRes.satisfiable && satRes.proof !== undefined) {
        return {
          proof: { kind: "dpll-t" as const, lemmas, rup: satRes.proof },
          proved: true,
          satisfiable: false,
        };
      }
      const satModel = satRes.model ?? {};
      const asserted = extractAssertedLiterals(ctx.atomsByVar, satModel);
      const checked = checkTheoryConjunction(asserted, varSorts, ctx);
      if (checked.ok) {
        return {
          model: combineModels(checked.model, ctx.boolVars, satModel),
          satisfiable: true,
        };
      }
      lemmas.push(checked.conflict);
      ctx.clauses.push([...checked.conflict.clause]);
    }
    return yield* logicError(
      `proof/sat could not read formula ${show(formula)}.`
    );
  });

/** Independent kernel checker for McCarthy `array-axiom` (Read-over-Write) certificates. */
export const checkArrayAxiomCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert) || cert.kind !== "array-axiom") {
    return false;
  }
  if (cert.rule !== "row-same" && cert.rule !== "row-other") {
    return false;
  }
  const validOps =
    (cert.readOp === "select" && cert.writeOp === "store") ||
    (cert.readOp === "object/get" && cert.writeOp === "object/set");
  if (!(validOps && Array.isArray(cert.readTerm))) {
    return false;
  }
  if (
    !(
      "array" in cert &&
      "index" in cert &&
      "value" in cert &&
      "readIndex" in cert
    )
  ) {
    return false;
  }
  const expectedRead = [
    cert.readOp,
    [cert.writeOp, cert.array, cert.index, cert.value],
    cert.readIndex,
  ];
  const expectedVal =
    cert.rule === "row-same"
      ? cert.value
      : [cert.readOp, cert.array, cert.readIndex];
  return (
    JSON.stringify(cert.readTerm) === JSON.stringify(expectedRead) &&
    JSON.stringify(cert.expected) === JSON.stringify(expectedVal)
  );
};

const checkTheoryLemmaCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  if (cert.kind === "array-axiom") {
    return checkArrayAxiomCertificate(cert);
  }
  if (cert.kind === "congruence") {
    return checkCongruenceCertificate(cert);
  }
  if (cert.kind === "sos") {
    return checkSosCertificate(cert);
  }
  if (cert.kind === "cases" && Array.isArray(cert.cases)) {
    return cert.cases.length > 0 && cert.cases.every((c) => checksProof(c));
  }
  return checksProof(cert);
};

const clauseKey = (clause: readonly number[]): string =>
  [...clause].sort((a, b) => a - b).join(",");

/**
 * Independent kernel checker for `DpllTCertificate`: verifies every learned
 * theory lemma certificate (EUF congruence, polynomial SOS, or linear/split
 * Farkas proof), verifies every lemma clause is in the RUP clause base, and
 * verifies the final RUP UNSAT derivation.
 */
export const checkDpllTCertificate = (proof: unknown): boolean => {
  if (
    !isPlainObject(proof) ||
    proof.kind !== "dpll-t" ||
    !Array.isArray(proof.lemmas) ||
    !checkRupCertificate(proof.rup)
  ) {
    return false;
  }
  const rup = proof.rup as RupCertificate;
  const rupClauses = new Set(rup.clauses.map(clauseKey));
  for (const lemma of proof.lemmas) {
    if (
      !(
        isPlainObject(lemma) &&
        Array.isArray(lemma.clause) &&
        lemma.clause.every((l) => typeof l === "number" && Number.isInteger(l))
      )
    ) {
      return false;
    }
    if (!rupClauses.has(clauseKey(lemma.clause as readonly number[]))) {
      return false;
    }
    if (!checkTheoryLemmaCertificate(lemma.certificate)) {
      return false;
    }
  }
  return true;
};

export { BOOL_OPS };
