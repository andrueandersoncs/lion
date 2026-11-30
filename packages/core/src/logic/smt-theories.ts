/**
 * Extended SMT theories for `proof/smt`:
 * - Fixed-width bit-vector bit-blasting (`bv/const`, `bv/add`, `bv/sub`,
 *   `bv/and`, `bv/or`, `bv/xor`, `bv/not`, `bv/shl`, `bv/lshr`, `bv/eq`,
 *   `bv/ult`, `bv/ule`) directly into Tseitin SAT clauses (producing RUP/LRAT proofs).
 * - Algebraic Datatype (ADT) theory: constructor injectivity, disjointness,
 *   and acyclicity (occurs-check) with kernel-verifiable `adt-axiom` certificates.
 * - Existential Skolemization (`exists` and negated `forall`).
 * - E-graph-modulo trigger matching for `forall` E-matching.
 */
import { Effect } from "effect";
import { logicError } from "@/errors/evaluation";
import type { EGraph } from "@/logic/euf";
import { isPlainObject, show } from "@/logic/terms";
import type { EvaluationError } from "@/types/evaluation";

export interface AdtAxiomCertificate {
  readonly kind: "adt-axiom";
  readonly lhs: unknown;
  readonly rhs: unknown;
  readonly rule: "acyclicity" | "disjointness" | "injectivity";
}

export interface BvContext {
  readonly clauses: number[][];
  readonly freshVar: () => number;
  readonly varBits: Map<string, readonly number[]>;
  readonly widths: Map<string, number>;
}

const DEFAULT_BV_WIDTH = 8;
const MAX_BV_WIDTH = 64;

const BV_VALUE_OPS = new Set([
  "bv/add",
  "bv/and",
  "bv/const",
  "bv/lshr",
  "bv/not",
  "bv/or",
  "bv/shl",
  "bv/sub",
  "bv/xor",
]);

const BV_PRED_OPS = new Set(["bv/eq", "bv/ule", "bv/ult"]);

export const isBvPredicate = (node: unknown): node is readonly unknown[] =>
  Array.isArray(node) &&
  typeof node[0] === "string" &&
  BV_PRED_OPS.has(node[0]);

export const isBvExpr = (node: unknown): boolean =>
  Array.isArray(node) &&
  typeof node[0] === "string" &&
  BV_VALUE_OPS.has(node[0]);

const constBit = (ctx: BvContext, bit: boolean): number => {
  const v = ctx.freshVar();
  ctx.clauses.push([bit ? v : -v]);
  return v;
};

const gateAnd = (ctx: BvContext, a: number, b: number): number => {
  const out = ctx.freshVar();
  ctx.clauses.push([-out, a], [-out, b], [out, -a, -b]);
  return out;
};

const gateOr = (ctx: BvContext, a: number, b: number): number => {
  const out = ctx.freshVar();
  ctx.clauses.push([out, -a], [out, -b], [-out, a, b]);
  return out;
};

const gateXor = (ctx: BvContext, a: number, b: number): number => {
  const out = ctx.freshVar();
  ctx.clauses.push([-out, a, b], [-out, -a, -b], [out, -a, b], [out, a, -b]);
  return out;
};

const gateIff = (ctx: BvContext, a: number, b: number): number =>
  -gateXor(ctx, a, b);

const gateAll = (ctx: BvContext, lits: readonly number[]): number => {
  const out = ctx.freshVar();
  for (const l of lits) {
    ctx.clauses.push([-out, l]);
  }
  ctx.clauses.push([out, ...lits.map((l) => -l)]);
  return out;
};

const bvConstBits = (
  ctx: BvContext,
  val: number | bigint,
  width: number
): number[] => {
  const modulus = 2n ** BigInt(width);
  let n = ((BigInt(val) % modulus) + modulus) % modulus;
  const bits: number[] = [];
  for (let i = 0; i < width; i += 1) {
    bits.push(constBit(ctx, n % 2n === 1n));
    n /= 2n;
  }
  return bits;
};

const bvVarBits = (
  ctx: BvContext,
  name: string,
  width: number
): readonly number[] => {
  const existing = ctx.varBits.get(name);
  if (existing !== undefined) {
    return existing;
  }
  const bits: number[] = [];
  for (let i = 0; i < width; i += 1) {
    bits.push(ctx.freshVar());
  }
  ctx.varBits.set(name, bits);
  ctx.widths.set(name, width);
  return bits;
};

const bvRippleAdd = (
  ctx: BvContext,
  a: readonly number[],
  b: readonly number[],
  carryIn: number
): number[] => {
  const sum: number[] = [];
  let carry = carryIn;
  for (let i = 0; i < a.length; i += 1) {
    const ai = a[i] as number;
    const bi = b[i] as number;
    const abXor = gateXor(ctx, ai, bi);
    sum.push(gateXor(ctx, abXor, carry));
    carry = gateOr(ctx, gateAnd(ctx, ai, bi), gateAnd(ctx, abXor, carry));
  }
  return sum;
};

const inferBvWidth = (expr: unknown, ctx: BvContext): number => {
  if (typeof expr === "string") {
    return ctx.widths.get(expr) ?? DEFAULT_BV_WIDTH;
  }
  if (!Array.isArray(expr) || typeof expr[0] !== "string") {
    return DEFAULT_BV_WIDTH;
  }
  if (
    expr[0] === "bv/const" &&
    typeof expr[2] === "number" &&
    Number.isInteger(expr[2]) &&
    expr[2] >= 1 &&
    expr[2] <= MAX_BV_WIDTH
  ) {
    return expr[2];
  }
  for (let i = 1; i < expr.length; i += 1) {
    const w = inferBvWidth(expr[i], ctx);
    if (w !== DEFAULT_BV_WIDTH) {
      return w;
    }
  }
  return DEFAULT_BV_WIDTH;
};

const blastBvBinary = (
  op: string,
  a: readonly number[],
  b: readonly number[],
  ctx: BvContext
): readonly number[] => {
  if (op === "bv/and") {
    return a.map((ai, i) => gateAnd(ctx, ai, b[i] as number));
  }
  if (op === "bv/or") {
    return a.map((ai, i) => gateOr(ctx, ai, b[i] as number));
  }
  if (op === "bv/xor") {
    return a.map((ai, i) => gateXor(ctx, ai, b[i] as number));
  }
  if (op === "bv/add") {
    return bvRippleAdd(ctx, a, b, constBit(ctx, false));
  }
  return bvRippleAdd(
    ctx,
    a,
    b.map((bi) => -bi),
    constBit(ctx, true)
  );
};

const blastBvShift = (
  op: "bv/lshr" | "bv/shl",
  bits: readonly number[],
  shift: number,
  ctx: BvContext
): readonly number[] => {
  const zero = constBit(ctx, false);
  const w = bits.length;
  return bits.map((_, i) => {
    const src = op === "bv/shl" ? i - shift : i + shift;
    return src >= 0 && src < w ? (bits[src] as number) : zero;
  });
};

const BV_BINARY_OPS = new Set([
  "bv/add",
  "bv/and",
  "bv/or",
  "bv/sub",
  "bv/xor",
]);

const isValidShift = (op: string, expr: readonly unknown[]): boolean =>
  (op === "bv/shl" || op === "bv/lshr") &&
  expr.length === 3 &&
  typeof expr[2] === "number" &&
  Number.isInteger(expr[2]) &&
  expr[2] >= 0;

const blastBvCompound = (
  op: string,
  expr: readonly unknown[],
  width: number,
  ctx: BvContext
): Effect.Effect<readonly number[], EvaluationError> => {
  if (op === "bv/const" && typeof expr[1] === "number") {
    const rawW = expr[2];
    const w =
      typeof rawW === "number" && rawW >= 1 && rawW <= MAX_BV_WIDTH
        ? rawW
        : width;
    return Effect.succeed(bvConstBits(ctx, expr[1], w));
  }
  if (op === "bv/not" && expr.length === 2) {
    return Effect.map(blastBvExpr(expr[1], width, ctx), (bits) =>
      bits.map((b) => -b)
    );
  }
  if (isValidShift(op, expr)) {
    const shift = expr[2] as number;
    return Effect.map(blastBvExpr(expr[1], width, ctx), (bits) =>
      blastBvShift(op as "bv/lshr" | "bv/shl", bits, shift, ctx)
    );
  }
  if (BV_BINARY_OPS.has(op) && expr.length === 3) {
    return Effect.gen(function* () {
      const a = yield* blastBvExpr(expr[1], width, ctx);
      const b = yield* blastBvExpr(expr[2], width, ctx);
      return blastBvBinary(op, a, b, ctx);
    });
  }
  return logicError(`proof/sat could not read formula ${show(expr)}.`);
};

export const blastBvExpr = (
  expr: unknown,
  width: number,
  ctx: BvContext
): Effect.Effect<readonly number[], EvaluationError> => {
  if (typeof expr === "number" && Number.isInteger(expr)) {
    return Effect.succeed(bvConstBits(ctx, expr, width));
  }
  if (typeof expr === "string" && expr.length > 0) {
    return Effect.succeed(bvVarBits(ctx, expr, width));
  }
  if (!Array.isArray(expr) || typeof expr[0] !== "string") {
    return logicError(`proof/sat could not read formula ${show(expr)}.`);
  }
  return blastBvCompound(expr[0], expr, width, ctx);
};

const blastBvUlt = (
  a: readonly number[],
  b: readonly number[],
  ctx: BvContext
): number => {
  let lt = constBit(ctx, false);
  for (let i = 0; i < a.length; i += 1) {
    const ai = a[i] as number;
    const bi = b[i] as number;
    const strictAtI = gateAnd(ctx, -ai, bi);
    const sameAtI = gateIff(ctx, ai, bi);
    lt = gateOr(ctx, strictAtI, gateAnd(ctx, sameAtI, lt));
  }
  return lt;
};

/** Bit-blasts `bv/eq`, `bv/ult`, `bv/ule`, or `=/!=` over bit-vector expressions. */
export const blastBvPredicate = (
  op: "=" | "!=" | "bv/eq" | "bv/ult" | "bv/ule",
  lhs: unknown,
  rhs: unknown,
  ctx: BvContext
): Effect.Effect<number, EvaluationError> =>
  Effect.gen(function* () {
    const width = Math.max(inferBvWidth(lhs, ctx), inferBvWidth(rhs, ctx));
    const a = yield* blastBvExpr(lhs, width, ctx);
    const b = yield* blastBvExpr(rhs, width, ctx);
    if (op === "=" || op === "bv/eq" || op === "!=") {
      const eq = gateAll(
        ctx,
        a.map((ai, i) => gateIff(ctx, ai, b[i] as number))
      );
      return op === "!=" ? -eq : eq;
    }
    if (op === "bv/ult") {
      return blastBvUlt(a, b, ctx);
    }
    return -blastBvUlt(b, a, ctx);
  });

/** Decodes bit-vector variable values from a SAT boolean model. */
export const decodeBvModel = (
  ctx: BvContext,
  satModel: Readonly<Record<string, boolean>>
): Readonly<Record<string, number>> => {
  const out: Record<string, number> = {};
  for (const [name, bits] of ctx.varBits) {
    let val = 0n;
    let power = 1n;
    for (const bitVar of bits) {
      if (satModel[String(bitVar)] === true) {
        val += power;
      }
      power *= 2n;
    }
    out[name] = Number(val);
  }
  return out;
};

/** Checks whether `needle` occurs strictly inside `haystack` (ADT occurs-check). */
const occursStrictlyInside = (needle: string, haystack: unknown): boolean => {
  if (!Array.isArray(haystack) || haystack.length < 2) {
    return false;
  }
  for (let i = 1; i < haystack.length; i += 1) {
    const arg = haystack[i];
    if (arg === needle || occursStrictlyInside(needle, arg)) {
      return true;
    }
  }
  return false;
};

/** Checks whether an expression is an application of one of the declared ADT constructors. */
const isCtorApp = (
  expr: unknown,
  constructors: ReadonlySet<string>
): expr is readonly [string, ...unknown[]] =>
  Array.isArray(expr) &&
  typeof expr[0] === "string" &&
  constructors.has(expr[0]);

export interface AdtConflict {
  readonly certificate: AdtAxiomCertificate;
  readonly injectivityEqualities?: readonly (readonly [unknown, unknown])[];
  readonly kind: "contradiction" | "injectivity";
  readonly satLit: number;
}

const checkCtorVsCtor = (
  lhs: readonly [string, ...unknown[]],
  rhs: readonly [string, ...unknown[]],
  satLit: number,
  assertedEqKeys: ReadonlySet<string>
): AdtConflict | undefined => {
  if (lhs[0] !== rhs[0] || lhs.length !== rhs.length) {
    return {
      certificate: { kind: "adt-axiom", lhs, rhs, rule: "disjointness" },
      kind: "contradiction",
      satLit,
    };
  }
  const missing: [unknown, unknown][] = [];
  for (let i = 1; i < lhs.length; i += 1) {
    const a = lhs[i];
    const b = rhs[i];
    const same = JSON.stringify(a) === JSON.stringify(b);
    const known =
      assertedEqKeys.has(JSON.stringify([a, b])) ||
      assertedEqKeys.has(JSON.stringify([b, a]));
    if (!(same || known)) {
      missing.push([a, b]);
    }
  }
  return missing.length > 0
    ? {
        certificate: { kind: "adt-axiom", lhs, rhs, rule: "injectivity" },
        injectivityEqualities: missing,
        kind: "injectivity",
        satLit,
      }
    : undefined;
};

const checkAdtAcyclicity = (
  lhs: unknown,
  rhs: unknown,
  leftCtor: boolean,
  rightCtor: boolean,
  satLit: number
): AdtConflict | undefined => {
  const cyclic =
    (typeof lhs === "string" && rightCtor && occursStrictlyInside(lhs, rhs)) ||
    (typeof rhs === "string" && leftCtor && occursStrictlyInside(rhs, lhs));
  return cyclic
    ? {
        certificate: { kind: "adt-axiom", lhs, rhs, rule: "acyclicity" },
        kind: "contradiction",
        satLit,
      }
    : undefined;
};

/**
 * Checks ADT axioms (disjointness, acyclicity, injectivity) over asserted equalities.
 * `constructors` contains user-declared ADT constructors plus built-in `cons`/`nil`/`pair`.
 */
export const checkAdtEqualities = (
  equalities: readonly {
    readonly lhs: unknown;
    readonly rhs: unknown;
    readonly satLit: number;
  }[],
  constructors: ReadonlySet<string>,
  assertedEqKeys: ReadonlySet<string>
): AdtConflict | undefined => {
  for (const eq of equalities) {
    const leftCtor = isCtorApp(eq.lhs, constructors);
    const rightCtor = isCtorApp(eq.rhs, constructors);
    if (leftCtor && rightCtor) {
      const hit = checkCtorVsCtor(eq.lhs, eq.rhs, eq.satLit, assertedEqKeys);
      if (hit !== undefined) {
        return hit;
      }
    }
    const cyc = checkAdtAcyclicity(
      eq.lhs,
      eq.rhs,
      leftCtor,
      rightCtor,
      eq.satLit
    );
    if (cyc !== undefined) {
      return cyc;
    }
  }
  return undefined;
};

const isCtorArray = (v: unknown): v is readonly [string, ...unknown[]] =>
  Array.isArray(v) && typeof v[0] === "string";

const checkAdtDisjoint = (lhs: unknown, rhs: unknown): boolean =>
  isCtorArray(lhs) &&
  isCtorArray(rhs) &&
  (lhs[0] !== rhs[0] || lhs.length !== rhs.length);

const checkAdtInjective = (lhs: unknown, rhs: unknown): boolean =>
  isCtorArray(lhs) &&
  isCtorArray(rhs) &&
  lhs[0] === rhs[0] &&
  lhs.length === rhs.length &&
  lhs.length >= 2;

const checkAdtAcyclic = (lhs: unknown, rhs: unknown): boolean =>
  (typeof lhs === "string" && occursStrictlyInside(lhs, rhs)) ||
  (typeof rhs === "string" && occursStrictlyInside(rhs, lhs));

/** Trusted kernel checker for `adt-axiom` (disjointness, injectivity, acyclicity) certificates. */
export const checkAdtAxiomCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert) || cert.kind !== "adt-axiom") {
    return false;
  }
  if (cert.rule === "disjointness") {
    return checkAdtDisjoint(cert.lhs, cert.rhs);
  }
  if (cert.rule === "injectivity") {
    return checkAdtInjective(cert.lhs, cert.rhs);
  }
  return cert.rule === "acyclicity" && checkAdtAcyclic(cert.lhs, cert.rhs);
};

const buildSkolemSubst = (
  vars: readonly unknown[],
  counter: { value: number }
): Record<string, string> => {
  const subst: Record<string, string> = {};
  for (const v of vars) {
    if (typeof v === "string") {
      counter.value += 1;
      subst[v] = `sk$${v}_${counter.value}`;
    }
  }
  return subst;
};

const SKOLEM_DISTRIBUTE_OPS = new Set([
  "and",
  "boolean/and",
  "boolean/or",
  "or",
]);

const isSkolemizableQuantifier = (
  node: readonly unknown[],
  polarity: 1 | -1
): boolean => {
  const head = node[0];
  if (!Array.isArray(node[1])) {
    return false;
  }
  return polarity === 1
    ? head === "exists" && node.length === 3
    : head === "forall" && node.length >= 3;
};

/** Skolemizes positive `exists` and negated `forall` subformulas into fresh Skolem constants. */
export const skolemizeFormula = (
  node: unknown,
  counter: { value: number } = { value: 0 },
  polarity: 1 | -1 = 1
): unknown => {
  if (!Array.isArray(node) || node.length === 0 || node[0] === "quote") {
    return node;
  }
  const head = node[0];
  const flipped: 1 | -1 = polarity === 1 ? -1 : 1;
  if (head === "not" || head === "boolean/not") {
    return [head, skolemizeFormula(node[1], counter, flipped)];
  }
  if (isSkolemizableQuantifier(node, polarity)) {
    const subst = buildSkolemSubst(node[1] as readonly unknown[], counter);
    return skolemizeFormula(
      replaceBoundVars(node[2], subst),
      counter,
      polarity
    );
  }
  if (typeof head === "string" && SKOLEM_DISTRIBUTE_OPS.has(head)) {
    return [
      head,
      ...node.slice(1).map((c) => skolemizeFormula(c, counter, polarity)),
    ];
  }
  if (head === "implies" && node.length === 3) {
    return [
      head,
      skolemizeFormula(node[1], counter, flipped),
      skolemizeFormula(node[2], counter, polarity),
    ];
  }
  return node;
};

const replaceBoundVars = (
  expr: unknown,
  subst: Readonly<Record<string, string>>
): unknown => {
  if (typeof expr === "string" && Object.hasOwn(subst, expr)) {
    return subst[expr];
  }
  if (!Array.isArray(expr) || expr[0] === "quote") {
    return expr;
  }
  return expr.map((item) => replaceBoundVars(item, subst));
};

const matchAppArgs = (
  pArgs: readonly unknown[],
  tArgs: readonly string[],
  bound: ReadonlySet<string>,
  graph: EGraph,
  exprById: ReadonlyMap<string, unknown>,
  subst: ReadonlyMap<string, string>
): readonly ReadonlyMap<string, string>[] => {
  let cur: readonly ReadonlyMap<string, string>[] = [subst];
  for (let i = 0; i < pArgs.length; i += 1) {
    const pArg = pArgs[i];
    const tArg = tArgs[i] as string;
    cur = cur.flatMap((s) =>
      matchTriggerModuloEGraph(pArg, tArg, bound, graph, exprById, s)
    );
    if (cur.length === 0) {
      break;
    }
  }
  return cur;
};

/**
 * Matches a trigger pattern against terms in an active `EGraph` modulo congruence
 * equivalence classes, returning substitutions mapping bound vars to concrete AST expressions.
 */
export const matchTriggerModuloEGraph = (
  pattern: unknown,
  termId: string,
  bound: ReadonlySet<string>,
  graph: EGraph,
  exprById: ReadonlyMap<string, unknown>,
  subst: ReadonlyMap<string, string>
): readonly ReadonlyMap<string, string>[] => {
  if (typeof pattern === "string" && bound.has(pattern)) {
    const existing = subst.get(pattern);
    if (existing !== undefined) {
      return graph.areEqual(existing, termId) ? [subst] : [];
    }
    const next = new Map(subst);
    next.set(pattern, termId);
    return [next];
  }
  if (!Array.isArray(pattern) || typeof pattern[0] !== "string") {
    const key = typeof pattern === "string" ? pattern : JSON.stringify(pattern);
    return graph.areEqual(key, termId) ? [subst] : [];
  }
  const fn = pattern[0];
  const pArgs = pattern.slice(1);
  const out: ReadonlyMap<string, string>[] = [];
  for (const member of graph.getClassMembers(termId)) {
    const app = graph.getApp(member);
    if (
      app !== undefined &&
      app.fn === fn &&
      app.args.length === pArgs.length
    ) {
      out.push(...matchAppArgs(pArgs, app.args, bound, graph, exprById, subst));
    }
  }
  return out;
};
