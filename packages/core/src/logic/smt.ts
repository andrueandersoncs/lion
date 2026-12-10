/**
 * DPLL(T) SMT solver combining CDCL SAT with LIA/LRA, EUF, ADTs, arrays, and E-matching theories.
 */

import { Effect } from "effect";
import { checksProof, refuteCases } from "@/logic/certificate";
import {
  checkAdtAtomBinding,
  checkArrayAtomBinding,
  checkAxiomMembership,
  clauseKey,
  isDisequalityConstraint,
  isFalseConstantConstraint,
  isLinearDisequalityViolated,
  isValidDpllTLemmaShape,
} from "@/logic/dpll-t-kernel";
import {
  appTermId,
  type CongruenceCertificate,
  checkCongruenceCertificate,
  EGraph,
  exprToPatternTerm,
  type PatternTerm,
  type RewriteRule,
} from "@/logic/euf";
import {
  type NumberSym,
  numberSym,
  polyAdd,
  polyMul,
  polySub,
} from "@/logic/polynomial";
import { evaluateCmp } from "@/logic/polynomial-ops";
import { checkOptionKeys } from "@/logic/query-options";
import { normalizeComparisonOp } from "@/logic/range-index-kernel";
import {
  type BoolEncodeContext,
  type BoolEncodeHooks,
  checkRupCertificate,
  encodeBoolFormula,
  freshSatVar,
  type RupCertificate,
  solveSat,
} from "@/logic/sat";
import {
  arenaNextSize,
  isValidRlimit,
  nextRlimitUsed,
  rlimitExceeded,
} from "@/logic/smt-arena-kernel";
import {
  type BvContext,
  blastBvPredicate,
  checkAdtAxiomCertificate,
  checkAdtEqualities,
  decodeBvModel,
  isBvExpr,
  isBvPredicate,
  isValidBvWidth,
  skolemizeFormula,
} from "@/logic/smt-theories";
import {
  checkArrayAxiomCertificate as checkArrayAxiomKernel,
  checkArrayExtCertificate as checkArrayExtKernel,
  checkForallInstCertificate as checkForallInstKernel,
  substituteBoundVars,
} from "@/logic/smt-theory-kernel";
import {
  type Constraint,
  constant,
  fromNumber,
  type Relation,
  type Sort,
  solve,
  times,
  toNumber,
  variable,
} from "@/logic/solver";
import {
  checkSosCertificate as checkSosKernel,
  isEvenSquareMonomial,
  sosConstantProvesUnsat,
  sosNormOp,
} from "@/logic/sos-kernel";
import {
  buildOf,
  DeferredCall,
  getOrSet,
  isPlainObject,
  LogicForm,
  LogicVariable,
  nameOf,
  schemaOf,
} from "@/logic/terms";
import {
  add,
  compare,
  multiply,
  negate,
  ONE,
  type Rational,
  ZERO,
} from "@/numbers/exact";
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

export interface ForallInstCertificate {
  readonly body: unknown;
  readonly instance: unknown;
  readonly kind: "forall-inst";
  readonly subst: Readonly<Record<string, unknown>>;
  readonly vars: readonly string[];
}

export interface ArrayExtCertificate {
  readonly kind: "array-ext";
  readonly lhs: unknown;
  readonly readOp: "object/get" | "select";
  readonly rhs: unknown;
  readonly witness: string;
}

export interface DpllTLemma {
  readonly certificate: unknown;
  readonly clause: readonly number[];
}

export interface DpllTCertificate {
  readonly atoms?: Readonly<Record<string, readonly [CmpOp, unknown, unknown]>>;
  readonly axioms?: readonly {
    readonly body: unknown;
    readonly vars: readonly string[];
  }[];
  readonly formula?: unknown;
  readonly kind: "dpll-t";
  readonly lemmas: readonly DpllTLemma[];
  readonly rup: RupCertificate;
}

export interface SmtResult {
  readonly arenaNodes?: number;
  readonly constantOnly?: boolean;
  readonly model?: Readonly<Record<string, unknown>>;
  readonly proof?: DpllTCertificate;
  readonly proved?: boolean;
  readonly reason?:
    | "decision-limit"
    | "incomplete-theory"
    | "quantifiers"
    | "rlimit"
    | "round-limit"
    | "uncertified";
  readonly rlimitUsed?: number;
  readonly satisfiable: boolean;
  readonly unknown?: boolean;
  readonly vacuous?: boolean;
}

interface TheoryAtom {
  readonly id: number;
  readonly lhs: unknown;
  readonly op: CmpOp;
  readonly rhs: unknown;
}

interface SmtEncodeContext extends BoolEncodeContext {
  readonly atomByKey: Map<string, number>;
  readonly atomsByVar: Map<number, TheoryAtom>;
  readonly boolVars: Map<string, number>;
  readonly bv: BvContext;
}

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

interface AssertedLiteral {
  readonly atom: TheoryAtom;
  readonly effOp: CmpOp;
  readonly satLit: number;
}

interface LinearEntry {
  readonly atom?: TheoryAtom;
  readonly constraint: Constraint;
  readonly satLit: number;
}

interface DpllTState {
  readonly arrayTerms: Map<string, "object/get" | "select">;
  readonly axioms: readonly ForallAxiom[];
  readonly constructors: ReadonlySet<string>;
  readonly ctx: SmtEncodeContext;
  eprComplete: boolean;
  readonly extUsed: Set<string>;
  readonly lemmas: DpllTLemma[];
  readonly rawFormula: unknown;
  readonly seenInstances: Set<string>;
  readonly varSorts: ReadonlyMap<string, Sort>;
}

interface ForallAxiom {
  readonly body: unknown;
  readonly triggers?: readonly unknown[];
  readonly vars: readonly string[];
}

type CmpOp = "=" | "!=" | "<" | "<=" | ">" | ">=";

const MAX_DPLLT_ROUNDS = 512;

const MAX_ARRAY_AXIOMS = 64;

const MAX_FORALL_INSTANCES = 256;

const isQuotedLiteral = (expr: unknown): boolean =>
  Array.isArray(expr) && expr.length === 2 && expr[0] === "quote";

const isScalarLiteral = (expr: unknown): boolean =>
  typeof expr === "number" ||
  typeof expr === "boolean" ||
  isQuotedLiteral(expr);

const pairKey = (a: string, b: string): string =>
  a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;

const isFormulaHead = (head: string): boolean =>
  BOOL_OPS.has(head) || normalizeComparisonOp(head) !== undefined;

const isFormulaCompound = (expr: unknown): boolean =>
  Array.isArray(expr) &&
  expr.length > 0 &&
  typeof expr[0] === "string" &&
  isFormulaHead(expr[0]);

const isBoolEquality = (cmp: CmpOp, lhs: unknown, rhs: unknown): boolean =>
  (cmp === "=" || cmp === "!=") &&
  (isFormulaCompound(lhs) || typeof lhs === "boolean") &&
  (isFormulaCompound(rhs) || typeof rhs === "boolean");

const internAtom = (
  ctx: SmtEncodeContext,
  op: CmpOp,
  lhs: unknown,
  rhs: unknown
): number =>
  getOrSet(ctx.atomByKey, JSON.stringify([op, lhs, rhs]), () => {
    const id = freshSatVar(ctx);
    ctx.atomsByVar.set(id, { id, lhs, op, rhs });
    return id;
  });

const usesBvOperand = (expr: unknown, ctx: SmtEncodeContext): boolean =>
  isBvExpr(expr) || (typeof expr === "string" && ctx.bv.widths.has(expr));

const isPredicateAtom = (head: string, node: readonly unknown[]): boolean =>
  node.length >= 2 &&
  head !== "quote" &&
  head !== "forall" &&
  head !== "exists" &&
  !(ARITH_OPS.has(head) || isBvExpr(node));

const exprHasArith = (expr: unknown): boolean =>
  typeof expr === "number" ||
  typeof expr === "bigint" ||
  (Array.isArray(expr) &&
    typeof expr[0] === "string" &&
    ARITH_OPS.has(expr[0]));

const encodeSmtNode = (
  node: unknown,
  ctx: SmtEncodeContext
): Effect.Effect<number, EvaluationError> =>
  encodeBoolFormula(node, ctx, SMT_ENCODE_HOOKS);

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

const combinePolyParts = (
  op: string,
  parts: readonly NumberSym[]
): NumberSym => {
  const first = parts[0] as NumberSym;
  if (op === "+" || op === "number/add") {
    return parts.slice(1).reduce(polyAdd, first);
  }
  if (op === "*" || op === "number/multiply") {
    return parts.slice(1).reduce(polyMul, first);
  }
  return parts.length === 1
    ? polySub(numberSym(constant(ZERO)), first)
    : parts.slice(1).reduce(polySub, first);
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
  return combinePolyParts(op, parts);
};

const ratTuple = (r: Rational): readonly [string, string] => [
  r.n.toString(),
  r.d.toString(),
];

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
  const normOp = sosNormOp(op);
  if (normOp === undefined) {
    return undefined;
  }
  const flipSign = op === ">" || op === ">=";
  const constVal = flipSign
    ? negate(diff.linear.constant)
    : diff.linear.constant;
  if (!sosConstantProvesUnsat(normOp, compare(constVal, ZERO))) {
    return undefined;
  }
  const monomials = collectPositiveSquares(diff.nonlinear, flipSign);
  if (monomials === undefined) {
    return undefined;
  }
  return { constant: ratTuple(constVal), kind: "sos", monomials, op: normOp };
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
): unknown | undefined => {
  const certs = refuteCases(constraints, sorts);
  if (certs === undefined) {
    return undefined;
  }
  return certs.length === 1 ? certs[0] : { cases: certs, kind: "cases" };
};

const registerEufTerm = (
  graph: EGraph,
  expr: unknown,
  seenTerms: Set<string>,
  literalIds: Set<string>,
  exprById?: Map<string, unknown>
): string => {
  let id: string;
  if (isScalarLiteral(expr)) {
    id = JSON.stringify(expr);
    graph.intern(id);
    literalIds.add(id);
  } else if (Array.isArray(expr) && typeof expr[0] === "string") {
    const argIds = expr
      .slice(1)
      .map((a) => registerEufTerm(graph, a, seenTerms, literalIds, exprById));
    id = graph.internApp(expr[0], argIds);
  } else {
    id = typeof expr === "string" ? expr : JSON.stringify(expr);
    graph.intern(id);
  }
  seenTerms.add(id);
  if (exprById !== undefined && !exprById.has(id)) {
    exprById.set(id, expr);
  }
  return id;
};

const walkSmtExpr = (
  node: unknown,
  visit: (node: unknown) => boolean | undefined
): void => {
  if (visit(node) === false || !Array.isArray(node) || isQuotedLiteral(node)) {
    return;
  }
  for (let i = 1; i < node.length; i += 1) {
    walkSmtExpr(node[i], visit);
  }
};

const collectArrayTerms = (
  root: unknown,
  writes: Map<string, ArrayWriteTerm>,
  reads: Map<string, ArrayReadSite>,
  arrayTerms: Map<string, "object/get" | "select">
): void => {
  walkSmtExpr(root, (node) => {
    if (!Array.isArray(node)) {
      return undefined;
    }
    const head = node[0];
    if ((head === "store" || head === "object/set") && node.length === 4) {
      const readOp = head === "store" ? "select" : "object/get";
      const key = JSON.stringify(node);
      arrayTerms.set(key, readOp);
      arrayTerms.set(JSON.stringify(node[1]), readOp);
      if (!writes.has(key)) {
        writes.set(key, {
          array: node[1],
          index: node[2],
          readOp,
          term: node,
          value: node[3],
          writeOp: head,
        });
      }
    } else if (
      (head === "select" || head === "object/get") &&
      node.length === 3
    ) {
      arrayTerms.set(JSON.stringify(node[1]), head);
      const key = JSON.stringify([head, node[2]]);
      if (!reads.has(key)) {
        reads.set(key, { readIndex: node[2], readOp: head });
      }
    }
    return undefined;
  });
};

const registerArrayTerms = (formula: unknown, state: DpllTState): void => {
  const writes = new Map<string, ArrayWriteTerm>();
  const reads = new Map<string, ArrayReadSite>();
  collectArrayTerms(formula, writes, reads, state.arrayTerms);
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
      const eqIdx = internAtom(state.ctx, "=", w.index, r.readIndex);
      const eqSame = internAtom(state.ctx, "=", readTerm, w.value);
      const eqOther = internAtom(state.ctx, "=", readTerm, readBase);
      const baseCert = {
        array: w.array,
        index: w.index,
        kind: "array-axiom" as const,
        readIndex: r.readIndex,
        readOp: w.readOp,
        readTerm,
        value: w.value,
        writeOp: w.writeOp,
      };
      const sameClause = [-eqIdx, eqSame];
      const otherClause = [eqIdx, eqOther];
      state.ctx.clauses.push(sameClause, otherClause);
      state.lemmas.push(
        {
          certificate: { ...baseCert, expected: w.value, rule: "row-same" },
          clause: sameClause,
        },
        {
          certificate: { ...baseCert, expected: readBase, rule: "row-other" },
          clause: otherClause,
        }
      );
      added += 2;
    }
  }
};

const shrinkLinearCore = (
  entries: readonly LinearEntry[],
  sorts: ReadonlyMap<string, Sort>
): readonly LinearEntry[] => {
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

const negateUniqueLits = (lits: readonly number[]): number[] =>
  [...new Set(lits)].map((l) => -l);

const findPairwiseEufRefutation = (
  graph: EGraph,
  equalities: readonly (readonly [string, string])[],
  keys: readonly string[],
  onHit: (
    u: string,
    v: string,
    cert: ReturnType<EGraph["refute"]>
  ) => DpllTLemma,
  skipPair?: (u: string, v: string) => boolean
): DpllTLemma | undefined => {
  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      const u = keys[i] as string;
      const v = keys[j] as string;
      if (skipPair?.(u, v)) {
        continue;
      }
      const cert = graph.refute(equalities, [[u, v]]);
      if (cert !== undefined) {
        return onHit(u, v, cert);
      }
    }
  }
  return undefined;
};

const shareArithEqualitiesToEuf = (
  linearEntries: readonly LinearEntry[],
  sorts: ReadonlyMap<string, Sort>,
  sharedVars: readonly string[]
): {
  readonly equalities: (readonly [string, string])[];
  readonly lits: number[];
} => {
  if (linearEntries.length === 0 || sharedVars.length < 2) {
    return { equalities: [], lits: [] };
  }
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

const minimalEufConflictLits = (
  cert: CongruenceCertificate | undefined,
  eqLitByPair: ReadonlyMap<string, number>,
  sharedLits: readonly number[],
  extraLit: number | undefined = undefined
): number[] => {
  const used: number[] = [];
  if (extraLit !== undefined) {
    used.push(extraLit);
  }
  if (cert === undefined) {
    used.push(...sharedLits);
    return negateUniqueLits(used);
  }
  for (const step of cert.steps) {
    if (step.kind === "given") {
      const lit = eqLitByPair.get(pairKey(step.left, step.right));
      if (lit === undefined) {
        used.push(...sharedLits);
      } else {
        used.push(lit);
      }
    }
  }
  return negateUniqueLits(used);
};

const collectPatternVars = (pattern: PatternTerm, out: Set<string>): void => {
  if (pattern.kind === "pvar") {
    out.add(pattern.name);
    return;
  }
  if (pattern.kind === "papp") {
    for (const arg of pattern.args) {
      collectPatternVars(arg, out);
    }
  }
};

const isUnitEqBody = (
  body: unknown
): body is readonly ["=", unknown, unknown] =>
  Array.isArray(body) && body.length === 3 && body[0] === "=";

const extractUeqRules = (axioms: readonly ForallAxiom[]): RewriteRule[] => {
  const rules: RewriteRule[] = [];
  for (let i = 0; i < axioms.length; i += 1) {
    const ax = axioms[i] as ForallAxiom;
    if (!isUnitEqBody(ax.body)) {
      continue;
    }
    const bound = new Set(ax.vars);
    const lhs = exprToPatternTerm(ax.body[1], bound);
    const rhs = exprToPatternTerm(ax.body[2], bound);
    const lv = new Set<string>();
    const rv = new Set<string>();
    collectPatternVars(lhs, lv);
    collectPatternVars(rhs, rv);
    if (lhs.kind === "papp" && isVarSuperset(lv, rv)) {
      rules.push({ lhs, name: `ueq$${i}$fwd`, rhs });
    }
    if (rhs.kind === "papp" && isVarSuperset(rv, lv)) {
      rules.push({ lhs: rhs, name: `ueq$${i}$rev`, rhs: lhs });
    }
  }
  return rules;
};

const refuteWithUeqSaturation = (
  graph: EGraph,
  allEqualities: readonly (readonly [string, string])[],
  disequalities: readonly {
    readonly a: string;
    readonly b: string;
    readonly satLit: number;
  }[],
  ueqRules: readonly RewriteRule[],
  eqLitByPair: ReadonlyMap<string, number>,
  sharedLits: readonly number[]
): DpllTLemma | undefined => {
  if (ueqRules.length === 0 || disequalities.length === 0) {
    return undefined;
  }
  const pairs = disequalities.map((d) => [d.a, d.b] as const);
  const cert = graph.refute(allEqualities, pairs, ueqRules);
  if (cert === undefined) {
    return undefined;
  }
  const hit = disequalities.find(
    (d) => d.a === cert.disequality[0] && d.b === cert.disequality[1]
  );
  if (hit === undefined) {
    return undefined;
  }
  return {
    certificate: cert,
    clause: minimalEufConflictLits(cert, eqLitByPair, sharedLits, hit.satLit),
  };
};

const checkEufAndNelsonOppen = (
  eufLits: readonly AssertedLiteral[],
  linearEntries: readonly LinearEntry[],
  sorts: ReadonlyMap<string, Sort>,
  arithVars: ReadonlySet<string>,
  arithExprs: ReadonlyMap<string, unknown>,
  ctx: SmtEncodeContext,
  ueqRules: readonly RewriteRule[]
): DpllTLemma | undefined => {
  if (eufLits.length === 0) {
    return undefined;
  }
  const graph = new EGraph();
  const seenTerms = new Set<string>();
  const literalIds = new Set<string>();
  const eufEqualities: (readonly [string, string])[] = [];
  const eqLitByPair = new Map<string, number>();
  const disequalities: {
    readonly a: string;
    readonly b: string;
    readonly satLit: number;
  }[] = [];
  for (const expr of arithExprs.values()) {
    registerEufTerm(graph, expr, seenTerms, literalIds);
  }
  for (const item of eufLits) {
    const a = registerEufTerm(graph, item.atom.lhs, seenTerms, literalIds);
    const b = registerEufTerm(graph, item.atom.rhs, seenTerms, literalIds);
    if (item.effOp === "=") {
      eufEqualities.push([a, b]);
      eqLitByPair.set(pairKey(a, b), item.satLit);
    } else if (item.effOp === "!=") {
      disequalities.push({ a, b, satLit: item.satLit });
    }
  }
  const sharedVars = [...arithVars].filter((v) => seenTerms.has(v));
  const shared = shareArithEqualitiesToEuf(linearEntries, sorts, sharedVars);
  const allEqualities = [...eufEqualities, ...shared.equalities];
  for (const d of disequalities) {
    const cert = graph.refute(allEqualities, [[d.a, d.b]]);
    if (cert !== undefined) {
      return {
        certificate: cert,
        clause: minimalEufConflictLits(
          cert,
          eqLitByPair,
          shared.lits,
          d.satLit
        ),
      };
    }
  }
  const satHit = refuteWithUeqSaturation(
    graph,
    allEqualities,
    disequalities,
    ueqRules,
    eqLitByPair,
    shared.lits
  );
  if (satHit !== undefined) {
    return satHit;
  }
  const literalHit = findPairwiseEufRefutation(
    graph,
    allEqualities,
    [...literalIds],
    (_u, _v, cert) => ({
      certificate: cert,
      clause: minimalEufConflictLits(cert, eqLitByPair, shared.lits),
    })
  );
  if (literalHit !== undefined) {
    return literalHit;
  }
  return findPairwiseEufRefutation(
    graph,
    eufEqualities,
    [...arithExprs.keys()],
    (u, v, cert) => ({
      certificate: cert,
      clause: [
        ...minimalEufConflictLits(cert, eqLitByPair, []),
        internAtom(ctx, "=", arithExprs.get(u), arithExprs.get(v)),
      ],
    }),
    (u, v) => eqLitByPair.has(pairKey(u, v))
  );
};

const isArithRelation = (effOp: CmpOp, lhs: unknown, rhs: unknown): boolean =>
  (effOp !== "=" && effOp !== "!=") || exprHasArith(lhs) || exprHasArith(rhs);

const collectArithAndEuf = (
  asserted: readonly AssertedLiteral[]
):
  | { readonly conflict: DpllTLemma; readonly ok: false }
  | {
      readonly arithExprs: Map<string, unknown>;
      readonly arithVars: Set<string>;
      readonly eufLits: AssertedLiteral[];
      readonly hasAnyArith: boolean;
      readonly hasSkippedNonlinear: boolean;
      readonly linearEntries: LinearEntry[];
      readonly nelsonOppenVars: Set<string>;
      readonly ok: true;
    } => {
  const arithVars = new Set<string>();
  const arithExprs = new Map<string, unknown>();
  const linearEntries: LinearEntry[] = [];
  const eufLits: AssertedLiteral[] = [];
  const nelsonOppenVars = new Set<string>();
  let hasAnyArith = false;
  let hasSkippedNonlinear = false;
  for (const item of asserted) {
    const { lhs, rhs } = item.atom;
    if (item.effOp === "=" || item.effOp === "!=") {
      eufLits.push(item);
    }
    if (!(isArithExpr(lhs) && isArithExpr(rhs))) {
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
    if (c === undefined) {
      hasSkippedNonlinear = true;
    } else {
      linearEntries.push({
        atom: item.atom,
        constraint: c,
        satLit: item.satLit,
      });
      if (isArithRelation(item.effOp, lhs, rhs)) {
        hasAnyArith = true;
        for (const v of c.linear.coefficients.keys()) {
          nelsonOppenVars.add(v);
        }
      }
    }
  }
  return {
    arithExprs,
    arithVars,
    eufLits,
    hasAnyArith,
    hasSkippedNonlinear,
    linearEntries,
    nelsonOppenVars,
    ok: true,
  };
};

const checkAdtTheory = (
  eufLits: readonly AssertedLiteral[],
  constructors: ReadonlySet<string>,
  ctx: SmtEncodeContext
): DpllTLemma | undefined => {
  const eqs: {
    readonly lhs: unknown;
    readonly rhs: unknown;
    readonly satLit: number;
  }[] = [];
  const eqKeys = new Set<string>();
  for (const item of eufLits) {
    if (item.effOp === "=") {
      eqs.push({ lhs: item.atom.lhs, rhs: item.atom.rhs, satLit: item.satLit });
      eqKeys.add(JSON.stringify([item.atom.lhs, item.atom.rhs]));
    }
  }
  const hit = checkAdtEqualities(eqs, constructors, eqKeys);
  if (hit === undefined) {
    return undefined;
  }
  if (hit.kind === "contradiction") {
    return { certificate: hit.certificate, clause: [-hit.satLit] };
  }
  const first = hit.injectivityEqualities?.[0];
  if (first === undefined) {
    return undefined;
  }
  const argEq = internAtom(ctx, "=", first[0], first[1]);
  return { certificate: hit.certificate, clause: [-hit.satLit, argEq] };
};

const checkArrayExtensionality = (
  eufLits: readonly AssertedLiteral[],
  state: DpllTState
): DpllTLemma | undefined => {
  for (const item of eufLits) {
    if (item.effOp !== "!=") {
      continue;
    }
    const lk = JSON.stringify(item.atom.lhs);
    const rk = JSON.stringify(item.atom.rhs);
    const readOp = state.arrayTerms.get(lk) ?? state.arrayTerms.get(rk);
    if (readOp === undefined) {
      continue;
    }
    const key = pairKey(lk, rk);
    if (state.extUsed.has(key)) {
      continue;
    }
    state.extUsed.add(key);
    const witness = `ext$${state.extUsed.size}`;
    const selEq = internAtom(
      state.ctx,
      "=",
      [readOp, item.atom.lhs, witness],
      [readOp, item.atom.rhs, witness]
    );
    const cert: ArrayExtCertificate = {
      kind: "array-ext",
      lhs: item.atom.lhs,
      readOp,
      rhs: item.atom.rhs,
      witness,
    };
    return { certificate: cert, clause: [-item.satLit, -selEq] };
  }
  return undefined;
};

const evalLinearAtModel = (
  constraint: Constraint,
  solution: ReadonlyMap<string, Rational>
): Rational => {
  let total: Rational = constraint.linear.constant;
  for (const [v, coeff] of constraint.linear.coefficients) {
    total = add(total, multiply(coeff, solution.get(v) ?? ZERO));
  }
  return total;
};

/** Emits a certified DPLL(T) trichotomy splitting lemma `[-(e.satLit), (lhs < rhs), (lhs > rhs)]` when a convex linear model satisfies `lhs = rhs` while `lhs != rhs` is asserted. */
const emitDisequalityTrichotomyLemma = (
  entry: LinearEntry,
  sorts: ReadonlyMap<string, Sort>,
  state: DpllTState
): DpllTLemma | undefined => {
  const atom = entry.atom;
  if (atom === undefined) {
    return undefined;
  }
  const ltLit = internAtom(state.ctx, "<", atom.lhs, atom.rhs);
  const gtLit = internAtom(state.ctx, ">", atom.lhs, atom.rhs);
  const lin = entry.constraint.linear;
  const ge: Constraint = { linear: lin, relation: ">=" as const };
  const le: Constraint = {
    linear: times(lin, negate(ONE)),
    relation: ">=" as const,
  };
  const cert = certifyUnsatLinear([entry.constraint, ge, le], sorts);
  return { certificate: cert, clause: [-entry.satLit, ltLit, gtLit] };
};

const isIntegerSchema = (
  schema: unknown,
  seen: Set<unknown> = new Set()
): boolean => {
  if (seen.has(schema)) {
    return false;
  }
  if (nameOf(schema) === "value/integer?") {
    return true;
  }
  seen.add(schema);
  const built = buildOf(schema);
  if (built !== undefined && nameOf(built.by) === "schema/allOf") {
    return built.args.some((part) => isIntegerSchema(part, seen));
  }
  const named = schemaOf(schema);
  return named !== undefined && isIntegerSchema(named.definition, seen);
};

const collectGuardInfo = (
  node: unknown,
  sorts: Record<string, "integer" | "real">
): boolean => {
  if (!(node instanceof LogicForm)) {
    return true;
  }
  if (node.form === "and") {
    let allPlain = true;
    for (const part of node.parts) {
      if (!collectGuardInfo(part, sorts)) {
        allPlain = false;
      }
    }
    return allPlain;
  }
  if (node.form === "schema/fits?" && node.parts[0] instanceof LogicVariable) {
    const schema = node.parts[1];
    sorts[(node.parts[0] as LogicVariable).name] = isIntegerSchema(schema)
      ? "integer"
      : "real";
    const sn = nameOf(schema);
    return sn === "value/integer?" || sn === "value/number?";
  }
  return true;
};

/** Converts a symbolic `LogicForm` body and its `schema/fits?` guard nodes into a canonical `solveSmt` input plus `exactPureSmt` soundness flag (shared by `bmc.ts` and `proof.ts`). */
export const buildSmtInputFromGuards = (
  body: unknown,
  guardNodes: readonly unknown[]
): { readonly exactPureSmt: boolean; readonly smtInput: unknown } => {
  const smtVars: Record<string, "integer" | "real"> = {};
  let plainGuards = true;
  for (const g of guardNodes) {
    if (!collectGuardInfo(g, smtVars)) {
      plainGuards = false;
    }
  }
  const smtFormula = logicFormToSmtExpr(body);
  const smtInput =
    Object.keys(smtVars).length > 0
      ? { formula: smtFormula, vars: smtVars }
      : smtFormula;
  return {
    exactPureSmt: plainGuards && isPureInterpretedSmtExpr(smtFormula),
    smtInput,
  };
};

const isPureSmtArithTerm = (node: unknown): boolean => {
  if (typeof node === "number") {
    return Number.isFinite(node);
  }
  if (typeof node === "string") {
    return true;
  }
  if (!Array.isArray(node) || node.length < 2 || typeof node[0] !== "string") {
    return false;
  }
  const head = node[0];
  const args = node.slice(1);
  if (
    head === "+" ||
    head === "number/add" ||
    head === "-" ||
    head === "number/subtract"
  ) {
    return args.every(isPureSmtArithTerm);
  }
  if (head === "*" || head === "number/multiply") {
    return (
      args.every(isPureSmtArithTerm) &&
      args.filter((a) => typeof a !== "number").length <= 1
    );
  }
  return false;
};

/** Returns true iff an SMT formula uses only exact interpreted boolean operators, linear arithmetic comparisons, and boolean biconditionals/xors (no uninterpreted calls, nonlinear products, Datalog predicates, or quantifiers), so SAT counterexamples from `solveSmt` are sound without fallback. */
export const isPureInterpretedSmtExpr = (node: unknown): boolean => {
  if (typeof node === "boolean") {
    return true;
  }
  if (
    !Array.isArray(node) ||
    node.length === 0 ||
    typeof node[0] !== "string"
  ) {
    return false;
  }
  const head = node[0];
  if (BOOL_OPS.has(head)) {
    return node.slice(1).every(isPureInterpretedSmtExpr);
  }
  const cmp = normalizeComparisonOp(head);
  if (cmp === undefined || node.length !== 3) {
    return false;
  }
  if (isPureSmtArithTerm(node[1]) && isPureSmtArithTerm(node[2])) {
    return true;
  }
  return (
    (cmp === "=" || cmp === "!=") &&
    isPureInterpretedSmtExpr(node[1]) &&
    isPureInterpretedSmtExpr(node[2])
  );
};

const findViolatedDisequalityLemma = (
  diseqEntries: readonly LinearEntry[],
  arithSolution: ReadonlyMap<string, Rational>,
  sorts: ReadonlyMap<string, Sort>,
  state: DpllTState
): DpllTLemma | undefined => {
  for (const de of diseqEntries) {
    if (
      isLinearDisequalityViolated(
        compare(evalLinearAtModel(de.constraint, arithSolution), ZERO)
      )
    ) {
      const splitLemma = emitDisequalityTrichotomyLemma(de, sorts, state);
      if (splitLemma !== undefined) {
        return splitLemma;
      }
    }
  }
  return undefined;
};

const checkTheoryConjunction = (
  asserted: readonly AssertedLiteral[],
  state: DpllTState
):
  | { readonly conflict: DpllTLemma; readonly ok: false }
  | {
      readonly eufLits: readonly AssertedLiteral[];
      readonly hasSkippedNonlinear: boolean;
      readonly model: Readonly<Record<string, unknown>>;
      readonly ok: true;
    } => {
  const collected = collectArithAndEuf(asserted);
  if (!collected.ok) {
    return collected;
  }
  const {
    arithExprs,
    arithVars,
    eufLits,
    hasAnyArith,
    hasSkippedNonlinear,
    linearEntries,
    nelsonOppenVars,
  } = collected;
  const adtConflict = checkAdtTheory(eufLits, state.constructors, state.ctx);
  if (adtConflict !== undefined) {
    return { conflict: adtConflict, ok: false };
  }
  const sorts = new Map<string, Sort>();
  for (const name of arithVars) {
    sorts.set(name, state.varSorts.get(name) ?? "integer");
  }
  const convexEntries = linearEntries.filter(
    (e) => !isDisequalityConstraint(e.constraint.relation)
  );
  const diseqEntries = linearEntries.filter((e) =>
    isDisequalityConstraint(e.constraint.relation)
  );
  const convexConstraints = convexEntries.map((e) => e.constraint);
  const arithSolution =
    hasAnyArith && convexConstraints.length > 0
      ? solve(convexConstraints, sorts)
      : new Map<string, Rational>();
  if (arithSolution === undefined) {
    const core = shrinkLinearCore(convexEntries, sorts);
    const cert = certifyUnsatLinear(
      core.map((e) => e.constraint),
      sorts
    );
    return {
      conflict: { certificate: cert, clause: core.map((e) => -e.satLit) },
      ok: false,
    };
  }
  const diseqConflict = hasAnyArith
    ? findViolatedDisequalityLemma(diseqEntries, arithSolution, sorts, state)
    : undefined;
  if (diseqConflict !== undefined) {
    return { conflict: diseqConflict, ok: false };
  }
  const conflict =
    checkEufAndNelsonOppen(
      eufLits,
      convexEntries,
      sorts,
      nelsonOppenVars,
      arithExprs,
      state.ctx,
      extractUeqRules(state.axioms)
    ) ?? checkArrayExtensionality(eufLits, state);
  if (conflict !== undefined) {
    return { conflict, ok: false };
  }
  const model: Record<string, unknown> = {};
  for (const [name, rat] of arithSolution) {
    model[name] = toNumber(rat);
  }
  return { eufLits, hasSkippedNonlinear, model, ok: true };
};

const parseBvWidthSpec = (spec: string): number | undefined => {
  const m = BV_WIDTH_RE.exec(spec);
  const w = m === null ? Number.NaN : Number(m[1]);
  return isValidBvWidth(w) ? w : undefined;
};

const parseVarSortsAndBv = (
  vars: unknown
): {
  readonly bvWidths: Map<string, number>;
  readonly sorts: Map<string, Sort>;
} => {
  const sorts = new Map<string, Sort>();
  const bvWidths = new Map<string, number>();
  if (!isPlainObject(vars)) {
    return { bvWidths, sorts };
  }
  for (const [name, spec] of Object.entries(vars)) {
    const s = String(spec);
    const bw = parseBvWidthSpec(s);
    if (bw !== undefined) {
      bvWidths.set(name, bw);
      continue;
    }
    sorts.set(
      name,
      s === "real" || s === "value/number?" || s === "number"
        ? "real"
        : "integer"
    );
  }
  return { bvWidths, sorts };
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

const isForallForm = (
  node: unknown
): node is readonly ["forall", readonly string[], unknown, ...unknown[]] =>
  Array.isArray(node) &&
  (node.length === 3 || node.length === 4) &&
  node[0] === "forall" &&
  Array.isArray(node[1]) &&
  node[1].every((v) => typeof v === "string" && v.length > 0);

const toForallAxiom = (
  node: readonly ["forall", readonly string[], unknown, ...unknown[]]
): ForallAxiom => {
  const opts = node[3];
  const triggers =
    isPlainObject(opts) && Array.isArray(opts.triggers)
      ? opts.triggers
      : undefined;
  return triggers === undefined
    ? { body: node[2], vars: node[1] }
    : { body: node[2], triggers, vars: node[1] };
};

const splitForallAxioms = (
  formula: unknown,
  axioms: ForallAxiom[]
): unknown => {
  if (isForallForm(formula)) {
    axioms.push(toForallAxiom(formula));
    return true;
  }
  if (
    Array.isArray(formula) &&
    (formula[0] === "and" || formula[0] === "boolean/and")
  ) {
    const rest = formula
      .slice(1)
      .map((part) => splitForallAxioms(part, axioms))
      .filter((part) => part !== true);
    if (rest.length === 0) {
      return true;
    }
    return rest.length === 1 ? rest[0] : ["and", ...rest];
  }
  return formula;
};

const collectGroundTerms = (root: unknown, out: Map<string, unknown>): void => {
  walkSmtExpr(root, (node) => {
    if (
      typeof node === "number" ||
      typeof node === "string" ||
      isQuotedLiteral(node)
    ) {
      out.set(JSON.stringify(node), node);
      return false;
    }
    if (!Array.isArray(node) || typeof node[0] !== "string") {
      return false;
    }
    if (!isFormulaHead(node[0])) {
      out.set(JSON.stringify(node), node);
    }
    return undefined;
  });
};

const hasBoundVar = (expr: unknown, bound: ReadonlySet<string>): boolean => {
  let found = false;
  walkSmtExpr(expr, (node) => {
    if (typeof node === "string" && bound.has(node)) {
      found = true;
      return false;
    }
    return !found && undefined;
  });
  return found;
};

const triggersForAxiom = (
  axiom: ForallAxiom,
  bound: ReadonlySet<string>
): readonly unknown[] => {
  if (axiom.triggers !== undefined && axiom.triggers.length > 0) {
    return axiom.triggers;
  }
  const triggers: unknown[] = [];
  walkSmtExpr(axiom.body, (node) => {
    if (!Array.isArray(node) || typeof node[0] !== "string") {
      return false;
    }
    if (!isFormulaHead(node[0]) && hasBoundVar(node, bound)) {
      triggers.push(node);
    }
    return undefined;
  });
  return pruneSubTriggers(triggers, bound);
};

const collectTriggerVars = (
  expr: unknown,
  bound: ReadonlySet<string>
): Set<string> => {
  const vars = new Set<string>();
  walkSmtExpr(expr, (node) => {
    if (typeof node === "string" && bound.has(node)) {
      vars.add(node);
    }
    return undefined;
  });
  return vars;
};

const isProperSubterm = (needleKey: string, haystack: unknown): boolean => {
  if (!Array.isArray(haystack)) {
    return false;
  }
  for (let i = 1; i < haystack.length; i += 1) {
    const child = haystack[i];
    if (
      JSON.stringify(child) === needleKey ||
      isProperSubterm(needleKey, child)
    ) {
      return true;
    }
  }
  return false;
};

const isVarSuperset = (
  sup: ReadonlySet<string>,
  sub: ReadonlySet<string>
): boolean => {
  for (const v of sub) {
    if (!sup.has(v)) {
      return false;
    }
  }
  return true;
};

const pruneSubTriggers = (
  triggers: readonly unknown[],
  bound: ReadonlySet<string>
): readonly unknown[] => {
  const unique = new Map<
    string,
    { readonly expr: unknown; readonly key: string; readonly vars: Set<string> }
  >();
  for (const t of triggers) {
    const key = JSON.stringify(t);
    if (!unique.has(key)) {
      unique.set(key, { expr: t, key, vars: collectTriggerVars(t, bound) });
    }
  }
  const items = [...unique.values()];
  return items
    .filter(
      (item) =>
        !items.some(
          (other) =>
            other.key !== item.key &&
            isVarSuperset(other.vars, item.vars) &&
            isProperSubterm(item.key, other.expr)
        )
    )
    .map((item) => item.expr);
};

const selectMultiTriggerCover = (
  triggers: readonly unknown[],
  bound: ReadonlySet<string>
): readonly unknown[] => {
  const covered = new Set<string>();
  const cover: unknown[] = [];
  const entries = triggers.map((expr) => ({
    expr,
    vars: collectTriggerVars(expr, bound),
  }));
  while (covered.size < bound.size && cover.length < 3) {
    let best:
      | { readonly expr: unknown; readonly vars: Set<string> }
      | undefined;
    let bestScore = 0;
    for (const entry of entries) {
      let fresh = 0;
      let shared = 0;
      for (const v of entry.vars) {
        if (covered.has(v)) {
          shared += 1;
        } else {
          fresh += 1;
        }
      }
      const score = fresh === 0 ? 0 : fresh * 10 + shared;
      if (score > bestScore) {
        bestScore = score;
        best = entry;
      }
    }
    if (best === undefined) {
      break;
    }
    cover.push(best.expr);
    for (const v of best.vars) {
      covered.add(v);
    }
  }
  return covered.size === bound.size ? cover : [];
};

const matchMultiTriggerCover = (
  cover: readonly unknown[],
  bound: ReadonlySet<string>,
  roots: readonly string[],
  graph: EGraph
): readonly ReadonlyMap<string, string>[] => {
  let current: readonly ReadonlyMap<string, string>[] = [
    new Map<string, string>(),
  ];
  for (const trig of cover) {
    const pattern = exprToPatternTerm(trig, bound);
    const next: ReadonlyMap<string, string>[] = [];
    for (const subst of current) {
      for (const root of roots) {
        next.push(...graph.matchPattern(pattern, root, subst));
        if (next.length >= MAX_FORALL_INSTANCES) {
          break;
        }
      }
      if (next.length >= MAX_FORALL_INSTANCES) {
        break;
      }
    }
    current = next;
    if (current.length === 0) {
      break;
    }
  }
  return current;
};

const cartesianSubsts = (
  vars: readonly string[],
  terms: readonly unknown[],
  limit: number
): Record<string, unknown>[] => {
  let acc: Record<string, unknown>[] = [{}];
  for (const v of vars) {
    const next: Record<string, unknown>[] = [];
    for (const s of acc) {
      for (const t of terms) {
        next.push({ ...s, [v]: t });
        if (next.length >= limit) {
          return next;
        }
      }
    }
    acc = next;
  }
  return acc;
};

const emitForallInstance = (
  axiom: ForallAxiom,
  subst: Readonly<Record<string, unknown>>,
  state: DpllTState
): Effect.Effect<unknown | undefined, EvaluationError> =>
  Effect.gen(function* () {
    const instance = substituteBoundVars(axiom.body, axiom.vars, subst);
    const key = JSON.stringify(instance);
    if (state.seenInstances.has(key)) {
      return undefined;
    }
    state.seenInstances.add(key);
    const lit = yield* encodeSmtNode(instance, state.ctx);
    const cert: ForallInstCertificate = {
      body: axiom.body,
      instance,
      kind: "forall-inst",
      subst,
      vars: axiom.vars,
    };
    state.ctx.clauses.push([lit]);
    state.lemmas.push({ certificate: cert, clause: [lit] });
    return instance;
  });

const emitAxiomSubsts = (
  axiom: ForallAxiom,
  substs: readonly Readonly<Record<string, unknown>>[],
  state: DpllTState,
  added: unknown[]
): Effect.Effect<void, EvaluationError> =>
  Effect.gen(function* () {
    for (const subst of substs) {
      if (state.seenInstances.size >= MAX_FORALL_INSTANCES) {
        return;
      }
      const inst = yield* emitForallInstance(axiom, subst, state);
      if (inst !== undefined) {
        added.push(inst);
      }
    }
  });

const isEprTerm = (expr: unknown): boolean =>
  typeof expr === "string" ||
  typeof expr === "number" ||
  typeof expr === "boolean" ||
  isQuotedLiteral(expr);

const recordEprConstant = (
  term: unknown,
  bound: ReadonlySet<string>,
  constants: Set<unknown>
): void => {
  if (typeof term === "string" && !bound.has(term)) {
    constants.add(term);
  } else if (typeof term === "number" || isQuotedLiteral(term)) {
    constants.add(term);
  }
};

const isEprPredicateHead = (head: string, node: readonly unknown[]): boolean =>
  isPredicateAtom(head, node) &&
  normalizeComparisonOp(head) === undefined &&
  !isBvPredicate(node) &&
  head !== "store" &&
  head !== "select" &&
  head !== "object/get" &&
  head !== "object/set";

const isEprFormula = (
  node: unknown,
  bound: ReadonlySet<string>,
  constants: Set<unknown>
): boolean => {
  if (typeof node === "boolean" || typeof node === "string") {
    return true;
  }
  if (
    !Array.isArray(node) ||
    node.length === 0 ||
    typeof node[0] !== "string"
  ) {
    return false;
  }
  const head = node[0];
  if (BOOL_OPS.has(head)) {
    return node.slice(1).every((c) => isEprFormula(c, bound, constants));
  }
  const isEq = (head === "=" || head === "!=") && node.length === 3;
  if (!(isEq || isEprPredicateHead(head, node))) {
    return false;
  }
  for (let i = 1; i < node.length; i += 1) {
    const arg = node[i];
    if (!isEprTerm(arg)) {
      return false;
    }
    recordEprConstant(arg, bound, constants);
  }
  return true;
};

const collectEprHerbrandDomain = (
  formula: unknown,
  axioms: readonly ForallAxiom[]
): readonly unknown[] | undefined => {
  if (axioms.length === 0) {
    return undefined;
  }
  const constants = new Set<unknown>();
  if (!isEprFormula(formula, new Set(), constants)) {
    return undefined;
  }
  for (const axiom of axioms) {
    if (!isEprFormula(axiom.body, new Set(axiom.vars), constants)) {
      return undefined;
    }
  }
  const domain: unknown[] = [...constants];
  if (domain.length === 0) {
    domain.push("dom$0");
  }
  let total = 0;
  for (const axiom of axioms) {
    total += domain.length ** axiom.vars.length;
    if (total > MAX_FORALL_INSTANCES) {
      return undefined;
    }
  }
  return domain;
};

const instantiateForallAxioms = (
  groundFormula: unknown,
  state: DpllTState
): Effect.Effect<readonly unknown[], EvaluationError> =>
  Effect.gen(function* () {
    if (state.axioms.length === 0) {
      return [];
    }
    const eprDomain = collectEprHerbrandDomain(groundFormula, state.axioms);
    if (eprDomain !== undefined) {
      const eprInstances: unknown[] = [];
      for (const axiom of state.axioms) {
        yield* emitAxiomSubsts(
          axiom,
          cartesianSubsts(axiom.vars, eprDomain, MAX_FORALL_INSTANCES),
          state,
          eprInstances
        );
      }
      state.eprComplete = true;
      return eprInstances;
    }
    const termMap = new Map<string, unknown>();
    collectGroundTerms(groundFormula, termMap);
    const groundTerms = [...termMap.values()];
    if (groundTerms.length === 0) {
      groundTerms.push("dom$0");
    }
    const groundConstants = groundTerms.filter(
      (t) => typeof t === "string" || typeof t === "number"
    );
    if (groundConstants.length === 0) {
      groundConstants.push("dom$0");
    }
    const graph = new EGraph();
    const seen = new Set<string>();
    const lits = new Set<string>();
    const exprById = new Map<string, unknown>();
    for (const t of groundTerms) {
      registerEufTerm(graph, t, seen, lits, exprById);
    }
    const roots = graph.getRoots();
    const instances: unknown[] = [];
    for (const axiom of state.axioms) {
      const before = instances.length;
      yield* ematchSingleAxiom(axiom, roots, graph, exprById, state, instances);
      if (
        instances.length === before &&
        (groundFormula === true ||
          triggersForAxiom(axiom, new Set(axiom.vars)).length === 0)
      ) {
        yield* emitAxiomSubsts(
          axiom,
          cartesianSubsts(axiom.vars, groundConstants, 32),
          state,
          instances
        );
      }
    }
    return instances;
  });

const buildActiveEGraph = (
  eufLits: readonly AssertedLiteral[]
): { readonly exprById: Map<string, unknown>; readonly graph: EGraph } => {
  const graph = new EGraph();
  const seen = new Set<string>();
  const lits = new Set<string>();
  const exprById = new Map<string, unknown>();
  for (const item of eufLits) {
    const a = registerEufTerm(graph, item.atom.lhs, seen, lits, exprById);
    const b = registerEufTerm(graph, item.atom.rhs, seen, lits, exprById);
    if (item.effOp === "=") {
      graph.merge(a, b, { kind: "given" });
    }
  }
  graph.propagate();
  return { exprById, graph };
};

const materializeSubsts = (
  matches: readonly ReadonlyMap<string, string>[],
  vars: readonly string[],
  exprById: ReadonlyMap<string, unknown>
): Record<string, unknown>[] => {
  const substs: Record<string, unknown>[] = [];
  for (const raw of matches) {
    if (!vars.every((v) => raw.has(v))) {
      continue;
    }
    const subst: Record<string, unknown> = {};
    for (const v of vars) {
      const id = raw.get(v) as string;
      subst[v] = exprById.get(id) ?? id;
    }
    substs.push(subst);
  }
  return substs;
};

const ematchSingleAxiom = (
  axiom: ForallAxiom,
  roots: readonly string[],
  graph: EGraph,
  exprById: ReadonlyMap<string, unknown>,
  state: DpllTState,
  added: unknown[]
): Effect.Effect<void, EvaluationError> =>
  Effect.gen(function* () {
    const bound = new Set(axiom.vars);
    const triggers = triggersForAxiom(axiom, bound);
    let hasSingleCover = false;
    for (const trigger of triggers) {
      if (collectTriggerVars(trigger, bound).size < bound.size) {
        continue;
      }
      hasSingleCover = true;
      const pattern = exprToPatternTerm(trigger, bound);
      for (const root of roots) {
        if (state.seenInstances.size >= MAX_FORALL_INSTANCES) {
          return;
        }
        const matches = graph.matchPattern(pattern, root, new Map());
        yield* emitAxiomSubsts(
          axiom,
          materializeSubsts(matches, axiom.vars, exprById),
          state,
          added
        );
      }
    }
    if (!hasSingleCover && axiom.vars.length > 1) {
      const cover = selectMultiTriggerCover(triggers, bound);
      if (cover.length > 0) {
        const multiMatches = matchMultiTriggerCover(cover, bound, roots, graph);
        yield* emitAxiomSubsts(
          axiom,
          materializeSubsts(multiMatches, axiom.vars, exprById),
          state,
          added
        );
      }
    }
  });

const ematchAxiomsModuloEGraph = (
  eufLits: readonly AssertedLiteral[],
  state: DpllTState
): Effect.Effect<boolean, EvaluationError> =>
  Effect.gen(function* () {
    if (
      state.axioms.length === 0 ||
      state.seenInstances.size >= MAX_FORALL_INSTANCES
    ) {
      return false;
    }
    const { exprById, graph } = buildActiveEGraph(eufLits);
    const roots = graph.getRoots();
    const added: unknown[] = [];
    for (const axiom of state.axioms) {
      yield* ematchSingleAxiom(axiom, roots, graph, exprById, state, added);
      if (state.seenInstances.size >= MAX_FORALL_INSTANCES) {
        break;
      }
    }
    for (const inst of added) {
      registerArrayTerms(inst, state);
    }
    return added.length > 0;
  });

const collectInputAxioms = (
  rawAxioms: unknown,
  axioms: ForallAxiom[]
): unknown[] => {
  const ground: unknown[] = [];
  if (!Array.isArray(rawAxioms)) {
    return ground;
  }
  for (const ax of rawAxioms) {
    if (isForallForm(ax)) {
      axioms.push(toForallAxiom(ax));
    } else {
      ground.push(ax);
    }
  }
  return ground;
};

const parseSmtInput = (
  input: unknown
): {
  readonly axioms: readonly ForallAxiom[];
  readonly bvWidths: Map<string, number>;
  readonly constructors: Set<string>;
  readonly formula: unknown;
  readonly rawFormula: unknown;
  readonly varSorts: Map<string, Sort>;
} => {
  const isSpec = isPlainObject(input) && "formula" in input;
  const rawFormula = isSpec ? input.formula : input;
  const { bvWidths, sorts: varSorts } = isSpec
    ? parseVarSortsAndBv(input.vars)
    : { bvWidths: new Map<string, number>(), sorts: new Map<string, Sort>() };
  const constructors = new Set<string>(DEFAULT_ADT_CONSTRUCTORS);
  if (isSpec && Array.isArray(input.constructors)) {
    for (const item of input.constructors) {
      if (typeof item === "string" && item.length > 0) {
        constructors.add(item);
      }
    }
  }
  const axioms: ForallAxiom[] = [];
  const groundAxioms = isSpec ? collectInputAxioms(input.axioms, axioms) : [];
  const baseFormula = splitForallAxioms(skolemizeFormula(rawFormula), axioms);
  const formula =
    groundAxioms.length > 0
      ? ["and", baseFormula, ...groundAxioms]
      : baseFormula;
  return { axioms, bvWidths, constructors, formula, rawFormula, varSorts };
};

const unknownSmtResult = (
  reason:
    | "decision-limit"
    | "incomplete-theory"
    | "quantifiers"
    | "round-limit"
    | "uncertified"
): SmtResult => ({ proved: false, reason, satisfiable: false, unknown: true });

const buildUnsatSmtResult = (
  state: DpllTState,
  rup: RupCertificate
): SmtResult => ({
  proof: {
    atoms: Object.fromEntries(
      [...state.ctx.atomsByVar].map(([id, a]) => [
        String(id),
        [a.op, a.lhs, a.rhs] as const,
      ])
    ),
    ...(state.axioms.length > 0
      ? { axioms: state.axioms.map((a) => ({ body: a.body, vars: a.vars })) }
      : {}),
    formula: state.rawFormula,
    kind: "dpll-t",
    lemmas: state.lemmas,
    rup,
  },
  proved: true,
  satisfiable: false,
});

const buildSatSmtModel = (
  state: DpllTState,
  theoryModel: Readonly<Record<string, unknown>>,
  satModel: Readonly<Record<string, boolean>>
): Record<string, unknown> => {
  const model: Record<string, unknown> = {
    ...theoryModel,
    ...decodeBvModel(state.ctx.bv, satModel),
  };
  for (const [name, id] of state.ctx.boolVars) {
    model[name] = satModel[String(id)] === true;
  }
  for (const [varId, atom] of state.ctx.atomsByVar) {
    if (atom.op === "=" && atom.rhs === true && Array.isArray(atom.lhs)) {
      model[eufTermKey(atom.lhs)] = satModel[String(varId)] === true;
    }
  }
  return model;
};

const assertedLiterals = (
  atomsByVar: ReadonlyMap<number, TheoryAtom>,
  satModel: Readonly<Record<string, boolean>>
): AssertedLiteral[] =>
  [...atomsByVar].map(([varId, atom]) => {
    const truth = satModel[String(varId)] === true;
    return {
      atom,
      effOp: truth ? atom.op : NEGATE_CMP[atom.op],
      satLit: truth ? varId : -varId,
    };
  });

const runDpllTLoop = (
  state: DpllTState
): Effect.Effect<SmtResult, EvaluationError> =>
  Effect.gen(function* () {
    for (let round = 0; round < MAX_DPLLT_ROUNDS; round += 1) {
      const satRes = yield* solveSat(state.ctx.clauses);
      if (satRes.unknown === true) {
        return unknownSmtResult("decision-limit");
      }
      if (!satRes.satisfiable && satRes.proof !== undefined) {
        return buildUnsatSmtResult(state, satRes.proof);
      }
      const satModel = satRes.model ?? {};
      const checked = checkTheoryConjunction(
        assertedLiterals(state.ctx.atomsByVar, satModel),
        state
      );
      if (!checked.ok) {
        if (checked.conflict.certificate === undefined) {
          return unknownSmtResult("uncertified");
        }
        state.lemmas.push(checked.conflict);
        state.ctx.clauses.push([...checked.conflict.clause]);
        continue;
      }
      if (yield* ematchAxiomsModuloEGraph(checked.eufLits, state)) {
        continue;
      }
      if (checked.hasSkippedNonlinear) {
        return unknownSmtResult("incomplete-theory");
      }
      if (state.axioms.length > 0 && !state.eprComplete) {
        return unknownSmtResult("quantifiers");
      }
      return {
        model: buildSatSmtModel(state, checked.model, satModel),
        satisfiable: true,
      };
    }
    return unknownSmtResult("round-limit");
  });

const walkArena = (
  x: unknown,
  seen: Set<string>,
  state: { size: number }
): void => {
  const key = JSON.stringify(x);
  const present = seen.has(key);
  state.size = arenaNextSize(state.size, present);
  if (present) {
    return;
  }
  seen.add(key);
  if (Array.isArray(x)) {
    for (const item of x) {
      walkArena(item, seen, state);
    }
  }
};

/** Interns every sub-expression of an SMT formula into a hash-consed arena and returns its deduplicated node count. */
const countArenaNodes = (node: unknown): number => {
  const seen = new Set<string>();
  const state = { size: 0 };
  walkArena(node, seen, state);
  return state.size;
};

const SMT_OPTION_KEYS: readonly string[] = [
  "mode",
  "formula",
  "vars",
  "axioms",
  "constructors",
  "rlimit",
];

/** True when an SMT formula AST contains at least one symbolic variable or propositional symbol. */
const hasSymbolicSymbol = (node: unknown): boolean => {
  if (typeof node === "string") {
    return node.length > 0;
  }
  if (!Array.isArray(node) || node.length === 0) {
    return false;
  }
  const head = node[0];
  if ((head === "forall" || head === "exists") && node.length >= 3) {
    return Array.isArray(node[1]) && node[1].length > 0;
  }
  for (let i = 1; i < node.length; i += 1) {
    if (hasSymbolicSymbol(node[i])) {
      return true;
    }
  }
  return false;
};

const expandAxiomForProbe = (ax: unknown): readonly unknown[] => {
  if (!isForallForm(ax)) {
    return [ax];
  }
  const subst: Record<string, unknown> = {};
  for (let i = 0; i < ax[1].length; i += 1) {
    subst[ax[1][i] as string] = `__vac_${i}`;
  }
  return [ax, substituteBoundVars(ax[2], ax[1], subst)];
};

const checkAxiomsContradictory = (
  input: Record<string, unknown>,
  rlimit: number
): Effect.Effect<boolean, never> => {
  if (!Array.isArray(input.axioms) || input.axioms.length === 0) {
    return Effect.succeed(false);
  }
  const expanded = input.axioms.flatMap(expandAxiomForProbe);
  const axOnlyFormula = ["and", ["=", "__vac_0", "__vac_0"], ...expanded];
  const probe = {
    ...(input.constructors === undefined
      ? {}
      : { constructors: input.constructors }),
    ...(input.vars === undefined ? {} : { vars: input.vars }),
    formula: axOnlyFormula,
    rlimit,
  };
  return solveSmtInternal(probe, false).pipe(
    Effect.map(
      (axCheck) => !axCheck.satisfiable && axCheck.proof !== undefined
    ),
    Effect.catch(() => Effect.succeed(false))
  );
};

const readSmtRlimit = (input: unknown): number =>
  isPlainObject(input) &&
  typeof input.rlimit === "number" &&
  isValidRlimit(input.rlimit)
    ? input.rlimit
    : 2_000_000;

const rlimitUnknown = (arenaNodes: number, rlimitUsed: number): SmtResult => ({
  arenaNodes,
  reason: "rlimit",
  rlimitUsed,
  satisfiable: false,
  unknown: true,
});

const solveSmtInternal = (
  input: unknown,
  checkAxioms: boolean
): Effect.Effect<SmtResult, EvaluationError> =>
  Effect.gen(function* () {
    if (isPlainObject(input)) {
      yield* checkOptionKeys("proof/prove (smt)", SMT_OPTION_KEYS, input);
    }
    const rlimit = readSmtRlimit(input);
    const { axioms, bvWidths, constructors, formula, rawFormula, varSorts } =
      parseSmtInput(input);
    const clauses: number[][] = [];
    const boolVars = new Map<string, number>();
    const ctx: SmtEncodeContext = {
      atomByKey: new Map(),
      atomsByVar: new Map(),
      boolVars,
      bv: {
        clauses,
        freshVar: () => freshSatVar(ctx),
        varBits: new Map(),
        widths: bvWidths,
      },
      clauses,
      nextVar: 1,
      varByName: boolVars,
    };
    ctx.clauses.push([yield* encodeSmtNode(formula, ctx)]);
    const state: DpllTState = {
      arrayTerms: new Map(),
      axioms,
      constructors,
      ctx,
      eprComplete: false,
      extUsed: new Set(),
      lemmas: [],
      rawFormula,
      seenInstances: new Set(),
      varSorts,
    };
    const forallInstances = yield* instantiateForallAxioms(formula, state);
    const combinedFormula =
      forallInstances.length > 0
        ? ["and", formula, ...forallInstances]
        : formula;
    registerArrayTerms(combinedFormula, state);
    const arenaNodes = countArenaNodes(combinedFormula);
    const initialUsed = nextRlimitUsed(arenaNodes, state.ctx.clauses.length);
    if (rlimitExceeded(initialUsed, rlimit)) {
      return rlimitUnknown(arenaNodes, initialUsed);
    }
    const res = yield* runDpllTLoop(state);
    const used = nextRlimitUsed(initialUsed, (state.lemmas.length + 1) * 100);
    if (rlimitExceeded(used, rlimit)) {
      return rlimitUnknown(arenaNodes, used);
    }
    if (
      checkAxioms &&
      !res.satisfiable &&
      res.proof !== undefined &&
      isPlainObject(input) &&
      (yield* checkAxiomsContradictory(input, rlimit))
    ) {
      return {
        arenaNodes,
        proved: false,
        rlimitUsed: used,
        satisfiable: false,
        vacuous: true,
      };
    }
    const constantOnly = !hasSymbolicSymbol(rawFormula) && varSorts.size === 0;
    return {
      ...res,
      arenaNodes,
      ...(constantOnly ? { constantOnly: true } : {}),
      rlimitUsed: used,
    };
  });

/** Solves an SMT formula via lazy DPLL(T) over SAT + LIA/LRA + polynomial SOS + EUF congruence closure + Theory of Arrays with Extensionality + Bit-Vectors + Algebraic Datatypes + iterative E-graph `forall` E-matching + Skolemization, returning a model, a kernel-verifiable `DpllTCertificate`, or `unknown` with deterministic `rlimitUsed` and hash-consed `arenaNodes`. */
export const solveSmt = (
  input: unknown
): Effect.Effect<SmtResult, EvaluationError> => solveSmtInternal(input, true);

const checkTheoryLemmaCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  const checker =
    typeof cert.kind === "string" &&
    Object.hasOwn(THEORY_CERT_VERIFIERS, cert.kind)
      ? THEORY_CERT_VERIFIERS[cert.kind]
      : undefined;
  if (checker !== undefined) {
    return checker(cert);
  }
  if (cert.kind === "cases" && Array.isArray(cert.cases)) {
    return cert.cases.length > 0 && cert.cases.every(checksProof);
  }
  return checksProof(cert);
};

const isConstantFalsePoly = (
  op: CmpOp,
  lhs: NumberSym,
  rhs: NumberSym
): boolean => {
  const diff = polySub(lhs, rhs);
  return (
    diff.nonlinear === undefined &&
    diff.denominator === undefined &&
    diff.linear.coefficients.size === 0 &&
    !evaluateCmp(op, compare(diff.linear.constant, ZERO))
  );
};

const checkLinearCertAtomBinding = (
  clause: readonly number[],
  cert: Record<string, unknown>,
  atoms: Readonly<Record<string, unknown>>
): boolean => {
  if (cert.kind === "cases" && Array.isArray(cert.cases)) {
    return cert.cases.every(
      (c) => isPlainObject(c) && checkLinearCertAtomBinding(clause, c, atoms)
    );
  }
  if (!Array.isArray(cert.constraints)) {
    return true;
  }
  const clauseSymbols = new Set<string>();
  const exprs = new Map<string, unknown>();
  let hasConstantFalseAtom = false;
  for (const lit of clause) {
    const atom = atoms[String(Math.abs(lit))];
    if (!Array.isArray(atom)) {
      continue;
    }
    const lhs = toPoly(atom[1], clauseSymbols, exprs);
    const rhs = toPoly(atom[2], clauseSymbols, exprs);
    if (
      typeof atom[0] === "string" &&
      lhs !== undefined &&
      rhs !== undefined &&
      isConstantFalsePoly(
        (lit < 0 ? atom[0] : NEGATE_CMP[atom[0] as CmpOp]) as CmpOp,
        lhs,
        rhs
      )
    ) {
      hasConstantFalseAtom = true;
    }
  }
  return cert.constraints.every((line) => {
    if (isFalseConstantConstraint(line) && !hasConstantFalseAtom) {
      return false;
    }
    return isPlainObject(line) && isPlainObject(line.sum)
      ? Object.keys(line.sum).every((name) => clauseSymbols.has(name))
      : true;
  });
};

const checkAtomBinding = (
  clause: readonly number[],
  cert: Record<string, unknown>,
  atoms: Readonly<Record<string, unknown>>
): boolean => {
  if (cert.kind === "array-axiom") {
    return checkArrayAtomBinding(clause, cert, atoms);
  }
  if (cert.kind === "adt-axiom") {
    return checkAdtAtomBinding(clause, cert, atoms);
  }
  if (
    cert.kind === "cases" ||
    cert.kind === "split" ||
    ("constraints" in cert && "steps" in cert)
  ) {
    return checkLinearCertAtomBinding(clause, cert, atoms);
  }
  return true;
};

const axiomMatchesRewriteRule = (
  axiom: unknown,
  fwdKey: string,
  revKey: string
): boolean => {
  if (!(isPlainObject(axiom) && Array.isArray(axiom.vars))) {
    return false;
  }
  if (
    !(
      axiom.vars.every((v) => typeof v === "string") && isUnitEqBody(axiom.body)
    )
  ) {
    return false;
  }
  const bound = new Set(axiom.vars as readonly string[]);
  const key = JSON.stringify([
    exprToPatternTerm(axiom.body[1], bound),
    exprToPatternTerm(axiom.body[2], bound),
  ]);
  return key === fwdKey || key === revKey;
};

const checkCongruenceRuleBinding = (
  cert: Record<string, unknown>,
  axioms: readonly unknown[] | undefined
): boolean => {
  const hasDefs = Array.isArray(cert.ruleDefs) && cert.ruleDefs.length > 0;
  const hasRules = Array.isArray(cert.rules) && cert.rules.length > 0;
  if (!(hasDefs || hasRules)) {
    return true;
  }
  if (axioms === undefined || !hasDefs) {
    return false;
  }
  for (const raw of cert.ruleDefs as readonly unknown[]) {
    if (!isPlainObject(raw)) {
      return false;
    }
    const fwdKey = JSON.stringify([raw.lhs, raw.rhs]);
    const revKey = JSON.stringify([raw.rhs, raw.lhs]);
    if (!axioms.some((ax) => axiomMatchesRewriteRule(ax, fwdKey, revKey))) {
      return false;
    }
  }
  return true;
};

const checkSingleDpllTLemma = (
  lemma: unknown,
  rupClauses: ReadonlySet<string>,
  atoms: Readonly<Record<string, unknown>> | undefined,
  axioms: readonly unknown[] | undefined
): boolean => {
  if (!isValidDpllTLemmaShape(lemma)) {
    return false;
  }
  const clause = lemma.clause;
  if (!rupClauses.has(clauseKey(clause))) {
    return false;
  }
  if (!checkTheoryLemmaCertificate(lemma.certificate)) {
    return false;
  }
  if (!isPlainObject(lemma.certificate)) {
    return true;
  }
  if (
    lemma.certificate.kind === "forall-inst" &&
    axioms !== undefined &&
    !checkAxiomMembership(lemma.certificate, axioms)
  ) {
    return false;
  }
  if (
    lemma.certificate.kind === "congruence" &&
    !checkCongruenceRuleBinding(lemma.certificate, axioms)
  ) {
    return false;
  }
  return (
    atoms === undefined || checkAtomBinding(clause, lemma.certificate, atoms)
  );
};

/** Independent kernel checker for `DpllTCertificate`: verifies every learned theory lemma certificate (EUF congruence, polynomial SOS, linear/split Farkas proof, array RoW/extensionality, ADT axiom, or `forall-inst`), checks axiom/atom bindings when present, verifies every lemma clause is in the RUP clause base, and verifies the final RUP/LRAT UNSAT derivation. */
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
  const atoms = isPlainObject(proof.atoms) ? proof.atoms : undefined;
  const axioms = Array.isArray(proof.axioms) ? proof.axioms : undefined;
  return proof.lemmas.every((lemma) =>
    checkSingleDpllTLemma(lemma, rupClauses, atoms, axioms)
  );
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

const SMT_ENCODE_HOOKS: BoolEncodeHooks<SmtEncodeContext> = {
  allowBooleanPrefix: true,
  onCompound: (head, node, ctx) => {
    if (isBvPredicate(node) && node.length === 3) {
      return blastBvPredicate(
        head as "bv/eq" | "bv/ule" | "bv/ult",
        node[1],
        node[2],
        ctx.bv
      );
    }
    const cmp = normalizeComparisonOp(head);
    if (cmp !== undefined && node.length === 3) {
      if (
        (cmp === "=" || cmp === "!=") &&
        (usesBvOperand(node[1], ctx) || usesBvOperand(node[2], ctx))
      ) {
        return blastBvPredicate(cmp, node[1], node[2], ctx.bv);
      }
      if (isBoolEquality(cmp, node[1], node[2])) {
        return encodeSmtNode(
          [cmp === "=" ? "iff" : "xor", node[1], node[2]],
          ctx
        );
      }
      return Effect.succeed(internAtom(ctx, cmp, node[1], node[2]));
    }
    if (isPredicateAtom(head, node)) {
      return Effect.succeed(internAtom(ctx, "=", node, true));
    }
    return undefined;
  },
};

/** Trusted kernel checker for `SosCertificate` (even-power positive sum of squares). */
export const checkSosCertificate = checkSosKernel;

const DEFAULT_ADT_CONSTRUCTORS = [
  "cons",
  "left",
  "nil",
  "none",
  "pair",
  "right",
  "some",
] as const;

const BV_WIDTH_RE = /^bv(\d+)$/i;

/** Independent kernel checker for McCarthy `array-axiom` (Read-over-Write) certificates. */
export const checkArrayAxiomCertificate = checkArrayAxiomKernel;

/** Independent kernel checker for `array-ext` (extensionality witness) certificates. */
export const checkArrayExtCertificate = checkArrayExtKernel;

/** Independent kernel checker for bounded `forall-inst` E-matching certificates. */
export const checkForallInstCertificate = checkForallInstKernel;

/** Single-source kinded verifier registry for all zero-recursion theory, SAT, and linear proof certificates; shared by DPLL(T) lemma verification and top-level `proof/valid?`. */
export const THEORY_CERT_VERIFIERS: Readonly<
  Record<string, (cert: Record<string, unknown>) => boolean>
> = {
  "adt-axiom": checkAdtAxiomCertificate,
  "array-axiom": checkArrayAxiomCertificate,
  "array-ext": checkArrayExtCertificate,
  congruence: checkCongruenceCertificate,
  "dpll-t": checkDpllTCertificate,
  "forall-inst": checkForallInstCertificate,
  linear: checksProof,
  rup: checkRupCertificate,
  sos: checkSosCertificate,
  split: checksProof,
};

export { BOOL_OPS };
