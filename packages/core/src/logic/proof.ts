/**
 * Unified proof kernel (`proof/valid?`) and CIC-style rule induction
 * (`proof/rules`).
 *
 * - `verifyProof` is a small, self-contained proof checker that never invokes
 *   the solver: it checks linear Farkas / Chvátal-Gomory refutations, integer
 *   dichotomy split trees, case splits, induction proofs (schema, list,
 *   integer, and rule induction), lemma compositions, and `why` derivation
 *   trees using exact arithmetic and structural checks alone.
 * - `proveRules` proves universally over ALL databases whose base relations
 *   fit their declared schemas that every row derived by a relation (or
 *   mutually recursive relations) fits a target schema, treating each rule as
 *   an inductive constructor and returning a kernel-checkable proof object.
 */
import { Effect, Result } from "effect";
import {
  asLogicFailure,
  errorMessage,
  LogicError,
  logicError,
} from "@/errors/evaluation";
import { checkCalcCertificate } from "@/logic/calc-kernel";
import {
  checksProof,
  contradictionCertificate,
  type ProofCertificate,
} from "@/logic/certificate";
import {
  type CompiledRule,
  compiling,
  type Literal,
  questionPlans,
  Solved,
} from "@/logic/compile";
import type { Invariant, LogicDatabase } from "@/logic/database";
import { checkCongruenceCertificate } from "@/logic/euf";
import { whyGoal } from "@/logic/explain";
import { fits } from "@/logic/fit";
import { includes } from "@/logic/inclusion";
import {
  verifyBmcCertificate as verifyBmcKernel,
  verifyInductiveInvariantCertificate as verifyInductiveInvariantKernel,
  verifyKInductionCertificate as verifyKInductionKernel,
} from "@/logic/invariant-cert-kernel";
import { checkLtlCertificate } from "@/logic/ltl";
import {
  certificateOf,
  each,
  term as evalTerm,
  exampleOf,
  type LogicEffect,
  Model,
  NO_VARS,
  stepFormulas,
  type Vars,
} from "@/logic/model";
import { type NumberSym, numberSym, polyIntegral } from "@/logic/polynomial";
import {
  isAbsentProofRecord,
  isRuleHeader,
  verifyCasesProof,
  verifyInductionProof as verifyInductionKernel,
  verifyLemmaProof,
  verifyTrivialProof,
} from "@/logic/proof-kernel";
import { checkRupCertificate } from "@/logic/sat";
import { checkRewriteCertificate } from "@/logic/simp";
import {
  checkArrayAxiomCertificate,
  checkArrayExtCertificate,
  checkDpllTCertificate,
  checkForallInstCertificate,
  checkSosCertificate,
} from "@/logic/smt";
import { checkAdtAxiomCertificate } from "@/logic/smt-theories";
import {
  type BoundEnd,
  type Bounds,
  type BoundsAcc,
  type Constraint,
  constant,
  finishBounds,
  linearBoundsOf,
  makeBoundsAcc,
  mergeBoundsInto,
  minus,
  quadraticBoundsOf,
  ratioBoundsOf,
  type Sort,
  solve,
  sortsFor,
  times,
  type Values,
  variable,
} from "@/logic/solver";
import {
  type Context,
  cloneContext,
  fitsOf,
  formulaOf,
  noEvalContext,
  refuteLinearPieces,
  shapeFor,
  term as symbolicTerm,
  withDefinitions,
} from "@/logic/symbolic";
import { checkSymbolicLivenessCertificate } from "@/logic/symbolic-temporal";
import {
  ANY_REST_SCHEMA,
  and,
  atom as atomFormula,
  type Cases,
  cleanVar,
  concrete,
  equal,
  FALSE,
  type Formula,
  fieldsWithRest,
  leavesOf,
  not,
  one,
  or,
  product,
  type Sym,
  itemsOf as symListItems,
  TRUE,
} from "@/logic/symbols";
import {
  checkLivenessCertificate,
  checkRefinementCertificate,
} from "@/logic/temporal";
import {
  Atom,
  buildOf,
  compareValues,
  DeferredCall,
  isForm,
  isListTerm,
  isPlainObject,
  LogicForm,
  LogicValue,
  LogicVariable,
  nameFunctions,
  nameOf,
  pushMap,
  type RelationInfo,
  recordKeys,
  relationOf,
  replaceVariables,
  sameValue,
  show,
  valueKey,
} from "@/logic/terms";
import { checkTraceCertificate } from "@/logic/trace";
import { module as valueModule } from "@/modules/value";
import {
  add,
  compare,
  fromRational,
  isNumber,
  multiply,
  negate,
  ONE,
  type Rational,
  toRational,
  ZERO,
} from "@/numbers/exact";

/** A single rule-induction case in a proof returned by `proof/rules`. */
export interface RuleProofCase {
  readonly case: string;
  readonly certificates: readonly ProofCertificate[];
}

/** Result of `proof/rules`: either a kernel-checkable induction proof or a counterexample. */
export type RuleInductionResult =
  | {
      readonly basis: "rules";
      readonly cases: readonly RuleProofCase[];
      readonly kind: "induction";
      readonly proved: true;
      readonly target: string | readonly string[];
    }
  | {
      readonly counterexample: Record<string, unknown>;
      readonly proved: false;
      readonly reason: string;
      readonly relation: string;
      readonly rule?: unknown;
    };

const isRecord = isPlainObject;

const verifyAbsentWay = (way: unknown): boolean => {
  if (!isRecord(way)) {
    return false;
  }
  if (
    "because" in way &&
    !(Array.isArray(way.because) && way.because.every(verifyWhyPremise))
  ) {
    return false;
  }
  return !("but" in way) || verifyWhyPremise(way.but);
};

const verifyAbsentNode = (node: Record<string, unknown>): boolean => {
  if ("certificate" in node && !verifyProofValue(node.certificate)) {
    return false;
  }
  if ("induction" in node && !verifyProofValue(node.induction)) {
    return false;
  }
  if ("because" in node) {
    return Array.isArray(node.because) && node.because.every(verifyAbsentWay);
  }
  return true;
};

const isPrimitive = (v: unknown): boolean =>
  v === null ||
  typeof v === "boolean" ||
  typeof v === "number" ||
  typeof v === "string" ||
  isNumber(v);

/** Checks a `why` premise node (fact, check, same, absent, or nested derivation). */
const verifyWhyPremise = (node: unknown): boolean => {
  if (!isRecord(node)) {
    return false;
  }
  if ("check" in node) {
    if (node.check === false) {
      return false;
    }
    if (
      Array.isArray(node.check) &&
      node.check[0] === "=" &&
      node.check.length === 3 &&
      isPrimitive(node.check[1]) &&
      isPrimitive(node.check[2])
    ) {
      return sameValue(node.check[1], node.check[2]);
    }
    return true;
  }
  if ("same" in node) {
    return (
      Array.isArray(node.same) &&
      node.same.length === 2 &&
      sameValue(node.same[0], node.same[1])
    );
  }
  if ("absent" in node) {
    return verifyAbsentNode(node);
  }
  return "fact" in node ? verifyDerivation(node) : false;
};

/** Checks a `why` derivation tree (`{ fact, given | computed | rule + because/matches }`). */
const verifyDerivation = (rec: Record<string, unknown>): boolean => {
  if (
    !Array.isArray(rec.fact) ||
    rec.fact.length === 0 ||
    typeof rec.fact[0] !== "string"
  ) {
    return false;
  }
  if (rec.given === true || rec.computed === true) {
    return true;
  }
  if (!isRuleHeader(rec.rule, rec.fact[0])) {
    return false;
  }
  if (Array.isArray(rec.because)) {
    return rec.because.every(verifyWhyPremise);
  }
  return (
    Array.isArray(rec.matches) &&
    rec.matches.length > 0 &&
    rec.matches.every((m) => Array.isArray(m) && m.every(verifyWhyPremise))
  );
};

const BOUND_VAR = "__bound__";

const lineMatchesBound = (
  line: unknown,
  bound: Rational,
  isMin: boolean,
  inclusive: boolean
): boolean => {
  if (!(isRecord(line) && isRecord(line.sum) && isNumber(line.constant))) {
    return false;
  }
  const keys = Object.keys(line.sum);
  const coeffVal = keys.length === 1 ? line.sum[BOUND_VAR] : undefined;
  if (!isNumber(coeffVal) || line.relation !== (inclusive ? ">" : ">=")) {
    return false;
  }
  const coeff = toRational(coeffVal);
  const sign = compare(coeff, ZERO);
  if (isMin ? sign >= 0 : sign <= 0) {
    return false;
  }
  return (
    compare(add(toRational(line.constant), multiply(coeff, bound)), ZERO) === 0
  );
};

const certMatchesBound = (
  cert: unknown,
  bound: Rational,
  isMin: boolean,
  inclusive: boolean
): boolean => {
  if (!(isRecord(cert) && Array.isArray(cert.constraints))) {
    return true;
  }
  const last = cert.constraints.at(-1);
  if (!(isRecord(last) && isRecord(last.sum) && BOUND_VAR in last.sum)) {
    return true;
  }
  return lineMatchesBound(last, bound, isMin, inclusive);
};

const verifiedEdge = (
  value: unknown,
  proof: unknown,
  isMin?: boolean,
  inclusive?: boolean
): Rational | undefined => {
  if (!(isNumber(value) && verifyProofValue(proof))) {
    return undefined;
  }
  const rat = toRational(value);
  if (isMin !== undefined && inclusive !== undefined) {
    const ok = Array.isArray(proof)
      ? proof.every((c) => certMatchesBound(c, rat, isMin, inclusive))
      : certMatchesBound(proof, rat, isMin, inclusive);
    if (!ok) {
      return undefined;
    }
  }
  return rat;
};

const boundsEdgesValid = (
  rec: Record<string, unknown>,
  minRat: Rational | null,
  maxRat: Rational | null
): boolean =>
  (minRat === null || maxRat === null || compare(minRat, maxRat) <= 0) &&
  (minRat !== null ||
    maxRat !== null ||
    isRecord(rec.witnessMin) ||
    isRecord(rec.witnessMax));

const verifyBoundsResult = (rec: Record<string, unknown>): boolean => {
  if (rec.satisfiable === false) {
    return "proof" in rec && verifyProofValue(rec.proof);
  }
  if (rec.satisfiable !== true || !("min" in rec) || !("max" in rec)) {
    return false;
  }
  const minRat =
    rec.min === null
      ? null
      : verifiedEdge(rec.min, rec.minProof, true, rec.minInclusive === true);
  const maxRat =
    rec.max === null
      ? null
      : verifiedEdge(rec.max, rec.maxProof, false, rec.maxInclusive === true);
  return (
    minRat !== undefined &&
    maxRat !== undefined &&
    boundsEdgesValid(rec, minRat, maxRat)
  );
};

const verifyOptimizeCertificate = (proof: Record<string, unknown>): boolean => {
  if (proof.direction !== "min" && proof.direction !== "max") {
    return false;
  }
  if (proof.status === "infeasible") {
    return "proof" in proof && verifyProofValue(proof.proof);
  }
  if (proof.status !== "optimal") {
    return false;
  }
  return (
    verifiedEdge(
      proof.optimal,
      proof.proof,
      proof.direction === "min",
      proof.inclusive === true
    ) !== undefined
  );
};

const KINDED_PROOF_VERIFIERS: Readonly<
  Record<string, (proof: Record<string, unknown>) => boolean>
> = {
  "adt-axiom": checkAdtAxiomCertificate,
  "array-axiom": checkArrayAxiomCertificate,
  "array-ext": checkArrayExtCertificate,
  bmc: (proof) => verifyBmcKernel(proof, verifyProofValue),
  calc: (proof) => checkCalcCertificate(proof, verifyProofValue),
  cases: (proof) => verifyCasesProof(proof, verifyProofValue),
  congruence: checkCongruenceCertificate,
  "dpll-t": checkDpllTCertificate,
  "forall-inst": checkForallInstCertificate,
  "inductive-invariant": (proof) =>
    verifyInductiveInvariantKernel(proof, verifyProofValue),
  induction: (proof) => verifyInductionKernel(proof, verifyProofValue),
  "k-induction": (proof) => verifyKInductionKernel(proof, verifyProofValue),
  lemma: (proof) => verifyLemmaProof(proof, verifyProofValue),
  linear: checksProof,
  liveness: checkLivenessCertificate,
  ltl: checkLtlCertificate,
  optimize: verifyOptimizeCertificate,
  refinement: (proof) => checkRefinementCertificate(proof, verifyProofValue),
  rewrite: checkRewriteCertificate,
  "rewrite-eq": checkRewriteCertificate,
  rup: checkRupCertificate,
  sos: checkSosCertificate,
  split: checksProof,
  "symbolic-liveness": (proof) =>
    checkSymbolicLivenessCertificate(proof, verifyProofValue),
  trace: checkTraceCertificate,
  trivial: verifyTrivialProof,
};

const verifyProofValue = (proof: unknown): boolean => {
  if (Array.isArray(proof)) {
    return proof.length > 0 && proof.every(verifyProofValue);
  }
  if (!isRecord(proof)) {
    return false;
  }
  if (
    typeof proof.kind === "string" &&
    Object.hasOwn(KINDED_PROOF_VERIFIERS, proof.kind)
  ) {
    return KINDED_PROOF_VERIFIERS[proof.kind]?.(proof) ?? false;
  }
  if (typeof proof.satisfiable === "boolean") {
    return verifyBoundsResult(proof);
  }
  if (proof.proved === true && "proof" in proof) {
    return verifyProofValue(proof.proof);
  }
  if ("constraints" in proof && "steps" in proof) {
    return checksProof(proof);
  }
  if ("fact" in proof) {
    return verifyDerivation(proof);
  }
  return isAbsentProofRecord(proof) ? verifyWhyPremise(proof) : false;
};

const BOUND_CLAIM_KEYS = new Set([
  "atLeast",
  "above",
  "atMost",
  "below",
  "min",
  "max",
  "unsat",
]);

const verifySingleBoundClaim = (
  proof: Record<string, unknown>,
  key: string,
  target: unknown
): boolean => {
  if (!isNumber(target)) {
    return false;
  }
  const lower = key === "atLeast" || key === "above" || key === "min";
  const edge = lower
    ? verifiedEdge(proof.min, proof.minProof)
    : verifiedEdge(proof.max, proof.maxProof);
  if (edge === undefined) {
    return false;
  }
  const cmp = (lower ? 1 : -1) * compare(edge, toRational(target));
  if (key === "atLeast" || key === "atMost") {
    return cmp >= 0;
  }
  if (key === "above" || key === "below") {
    const inclusive = lower ? proof.minInclusive : proof.maxInclusive;
    return cmp > 0 || (cmp === 0 && inclusive === false);
  }
  return cmp === 0;
};

const verifyBoundsClaim = (
  proof: Record<string, unknown>,
  claim: Record<string, unknown>
): boolean => {
  const keys = Object.keys(claim);
  if (
    keys.length === 0 ||
    keys.some((k) => !BOUND_CLAIM_KEYS.has(k)) ||
    typeof proof.satisfiable !== "boolean"
  ) {
    return false;
  }
  if ("unsat" in claim) {
    if (typeof claim.unsat !== "boolean") {
      return false;
    }
    if (proof.satisfiable === claim.unsat) {
      return false;
    }
  }
  const numericKeys = keys.filter((k) => k !== "unsat");
  if (numericKeys.length === 0) {
    return true;
  }
  if (proof.satisfiable !== true) {
    return false;
  }
  return numericKeys.every((key) =>
    verifySingleBoundClaim(proof, key, claim[key])
  );
};

const verifyArrayClaimBinding = (
  proof: unknown,
  claim: readonly unknown[]
): boolean => {
  const inner = unwrapInnerProof(proof);
  return (
    inner !== undefined &&
    (("fact" in inner && sameValue(inner.fact, claim)) ||
      ("absent" in inner && sameValue(inner.absent, claim)))
  );
};

const verifyStringClaimBinding = (proof: unknown, claim: string): boolean =>
  isRecord(proof) &&
  proof.kind === "induction" &&
  proof.basis === "rules" &&
  (proof.target === claim ||
    (Array.isArray(proof.target) && proof.target.includes(claim)));

const verifyOptimizeClaim = (
  proof: Record<string, unknown>,
  claim: Record<string, unknown>
): boolean => {
  const isMin = proof.direction === "min";
  const adapted: Record<string, unknown> =
    proof.status === "infeasible"
      ? { proof: proof.proof, satisfiable: false }
      : {
          max: isMin ? null : proof.optimal,
          maxInclusive: isMin ? false : proof.inclusive,
          maxProof: isMin ? undefined : proof.proof,
          min: isMin ? proof.optimal : null,
          minInclusive: isMin ? proof.inclusive : false,
          minProof: isMin ? proof.proof : undefined,
          satisfiable: proof.status === "optimal",
        };
  return verifyBoundsClaim(adapted, claim);
};

const unwrapInnerProof = (
  proof: unknown
): Record<string, unknown> | undefined => {
  if (!isRecord(proof)) {
    return undefined;
  }
  if (proof.proved === true && isRecord(proof.proof)) {
    return proof.proof;
  }
  return proof;
};

const verifyCalcClaim = (
  inner: Record<string, unknown>,
  claim: Record<string, unknown>
): boolean =>
  (!("start" in claim) || sameValue(inner.start, claim.start)) &&
  (!("op" in claim) || inner.op === claim.op) &&
  (!("end" in claim) || sameValue(inner.end, claim.end));

const verifyClaimBinding = (proof: unknown, claim: unknown): boolean => {
  const inner = unwrapInnerProof(proof);
  if (isRecord(claim)) {
    if (!isRecord(proof)) {
      return false;
    }
    if (inner?.kind === "calc") {
      return verifyCalcClaim(inner, claim);
    }
    if (inner?.kind === "dpll-t" && "formula" in claim) {
      return sameValue(inner.formula, claim.formula);
    }
    return proof.kind === "optimize"
      ? verifyOptimizeClaim(proof, claim)
      : verifyBoundsClaim(proof, claim);
  }
  if (typeof claim === "string") {
    return verifyStringClaimBinding(proof, claim);
  }
  if (Array.isArray(claim)) {
    if (inner?.kind === "dpll-t") {
      return sameValue(inner.formula, claim);
    }
    return verifyArrayClaimBinding(proof, claim);
  }
  return false;
};

export const verifyProof = (proof: unknown, claim?: unknown): boolean => {
  if (!verifyProofValue(proof)) {
    return false;
  }
  return claim === undefined ? true : verifyClaimBinding(proof, claim);
};

const matchesWholeRow = (
  rowTerm: unknown,
  cols: readonly string[],
  varNames: readonly string[]
): boolean => {
  if (rowTerm instanceof DeferredCall && rowTerm.args.length === cols.length) {
    return rowTerm.args.every(
      (a, i) => a instanceof LogicVariable && a.name === varNames[i]
    );
  }
  return (
    isPlainObject(rowTerm) &&
    cols.every(
      (col, i) =>
        rowTerm[col] instanceof LogicVariable &&
        (rowTerm[col] as LogicVariable).name === varNames[i]
    )
  );
};

const columnLevelSchema = (
  rowTerm: unknown,
  atomArgs: readonly LogicVariable[],
  cols: readonly string[],
  fn: unknown
): Record<string, unknown> | undefined => {
  if (!(rowTerm instanceof LogicVariable) || rowTerm.anonymous) {
    return undefined;
  }
  const indices = atomArgs.flatMap((v, i) =>
    !v.anonymous && v.name === rowTerm.name ? [i] : []
  );
  if (indices.length !== 1) {
    return undefined;
  }
  const targetIndex = indices[0] as number;
  return Object.fromEntries(
    cols.map((col, i) => [col, i === targetIndex ? fn : ANY_REST_SCHEMA])
  );
};

const invariantRowSchema = (
  inv: Invariant
): readonly [string, unknown] | undefined => {
  if (inv.assert !== "none" || !isForm(inv.goal, "and")) {
    return undefined;
  }
  const parts = (inv.goal as LogicForm).parts;
  if (parts.length !== 2) {
    return undefined;
  }
  const atom = parts.find((p): p is Atom => p instanceof Atom);
  const negated = parts.find((p): p is LogicForm => isForm(p, "not"));
  if (
    atom === undefined ||
    negated === undefined ||
    !atom.args.every((a): a is LogicVariable => a instanceof LogicVariable)
  ) {
    return undefined;
  }
  const inner = negated.parts[0];
  if (
    !(inner instanceof DeferredCall) ||
    typeof inner.fn !== "function" ||
    inner.args.length !== 1
  ) {
    return undefined;
  }
  const rowTerm = inner.args[0];
  const varNames = atom.args.map((v) => v.name);
  const cols = atom.relation.columns;
  if (matchesWholeRow(rowTerm, cols, varNames)) {
    return [atom.relation.name, inner.fn];
  }
  const colSchema = columnLevelSchema(rowTerm, atom.args, cols, inner.fn);
  return colSchema === undefined ? undefined : [atom.relation.name, colSchema];
};

/**
 * Extracts declared row schemas for each relation from `database.invariants`
 * (covering both `{"schema": S}` on `relation` and equivalent hand-written
 * invariants `["and", [rel, ?c1, ...], ["not", [S, { c1: ?c1, ... }]]]`).
 */
const relationSchemasFromInvariants = (
  invariants: readonly Invariant[]
): Map<string, unknown[]> => {
  const out = new Map<string, unknown[]>();
  for (const inv of invariants) {
    const entry = invariantRowSchema(inv);
    if (entry !== undefined) {
      pushMap(out, entry[0], entry[1]);
    }
  }
  return out;
};

const anyRowSchema = (relation: RelationInfo): Record<string, unknown> =>
  Object.fromEntries(relation.columns.map((col) => [col, ANY_REST_SCHEMA]));

/** Checks a single rule `R(head) :- body` under schemas & induction hypotheses. */
const rowSchemaForAtom = (
  atom: Atom,
  targets: ReadonlyMap<
    string,
    { readonly relation: RelationInfo; readonly schema: unknown }
  >,
  baseSchemas: ReadonlyMap<string, readonly unknown[]>
): { readonly extra: readonly unknown[]; readonly primary: unknown } => {
  const relName = atom.relation.name;
  const targetEntry = targets.get(relName);
  if (targetEntry !== undefined) {
    return { extra: [], primary: targetEntry.schema };
  }
  const declared = baseSchemas.get(relName);
  if (declared !== undefined && declared.length > 0) {
    return { extra: declared.slice(1), primary: declared[0] };
  }
  return { extra: [], primary: anyRowSchema(atom.relation) };
};

type RuleCtx = Context & { readonly symbols: Map<string, Cases> };

const resolveRecordField = (
  rec: NonNullable<ReturnType<typeof fieldsWithRest>>,
  k: string,
  localCtx: RuleCtx
): Effect.Effect<
  { readonly sym: Sym; readonly when: Formula } | undefined,
  Error
> => {
  const existing = rec.fields.get(k);
  if (existing !== undefined) {
    return Effect.succeed({ sym: existing, when: TRUE });
  }
  if (rec.rest === undefined) {
    return Effect.succeed(undefined);
  }
  return Effect.map(
    shapeFor(`rest_${k}_${localCtx.symbols.size}`, rec.rest, localCtx),
    ({ cases }) => {
      const only = cases.length === 1 ? cases[0] : undefined;
      return only === undefined
        ? undefined
        : { sym: only.sym, when: only.when };
    }
  );
};

const recordKeysAllowed = (
  rec: NonNullable<ReturnType<typeof fieldsWithRest>>,
  keys: ReadonlySet<string>,
  open: boolean
): boolean => {
  if (open) {
    return true;
  }
  if (rec.rest === undefined && rec.fields.size !== keys.size) {
    return false;
  }
  return [...rec.fields.keys()].every((k) => keys.has(k));
};

const andEach = <T>(
  items: readonly T[],
  step: (item: T, at: number) => Effect.Effect<Formula, Error>
): Effect.Effect<Formula, Error> =>
  Effect.gen(function* () {
    let f: Formula = TRUE;
    for (let i = 0; i < items.length; i += 1) {
      f = and(f, yield* step(items[i] as T, i));
      if (f.length === 0) {
        return FALSE;
      }
    }
    return f;
  });

const bindRecordEntries = (
  entries: readonly (readonly [string, unknown])[],
  open: boolean,
  colSym: Sym,
  localCtx: RuleCtx
): Effect.Effect<Formula, Error> => {
  const rec = fieldsWithRest(colSym);
  if (
    rec === undefined ||
    !recordKeysAllowed(rec, new Set(entries.map(([k]) => k)), open)
  ) {
    return Effect.succeed(FALSE);
  }
  return andEach(entries, ([k, pat]) =>
    Effect.flatMap(resolveRecordField(rec, k, localCtx), (resolved) =>
      resolved === undefined
        ? Effect.succeed(FALSE)
        : Effect.map(bindAtomColumn(pat, resolved.sym, localCtx), (f) =>
            and(resolved.when, f)
          )
    )
  );
};

const recordEntriesOf = (
  arg: unknown
):
  | {
      readonly entries: readonly (readonly [string, unknown])[];
      readonly open: boolean;
    }
  | undefined => {
  if (isPlainObject(arg)) {
    return { entries: Object.entries(arg), open: false };
  }
  if (arg instanceof DeferredCall) {
    if (nameOf(arg.fn) === "schema/open" && arg.args.length >= 1) {
      const inner = recordEntriesOf(arg.args[0]);
      if (inner !== undefined) {
        return { entries: inner.entries, open: true };
      }
    }
    const keys = recordKeys(arg.fn);
    if (keys !== undefined && keys.length === arg.args.length) {
      return {
        entries: keys.map((key, i) => [key, arg.args[i]] as const),
        open: false,
      };
    }
  }
  if (typeof arg === "function") {
    const built = buildOf(arg);
    if (
      built !== undefined &&
      nameOf(built.by) === "schema/open" &&
      built.args.length >= 1
    ) {
      const inner = recordEntriesOf(built.args[0]);
      if (inner !== undefined) {
        return { entries: inner.entries, open: true };
      }
    }
  }
  return undefined;
};

const bindVariableColumn = (
  arg: LogicVariable,
  colSym: Sym,
  localCtx: RuleCtx
): Formula => {
  if (arg.anonymous) {
    return TRUE;
  }
  const existing = localCtx.symbols.get(arg.name);
  if (existing === undefined) {
    localCtx.symbols.set(arg.name, one(colSym));
    return TRUE;
  }
  return existing.reduce<Formula>(
    (f, e) => or(f, and(e.when, equal(e.sym, colSym, localCtx.atoms))),
    FALSE
  );
};

const bindListColumn = (
  args: readonly unknown[],
  colSym: Sym,
  localCtx: RuleCtx
): Effect.Effect<Formula, Error> => {
  const items = symListItems(colSym);
  return items === undefined || items.length !== args.length
    ? Effect.succeed(FALSE)
    : andEach(args, (arg, i) => bindAtomColumn(arg, items[i] as Sym, localCtx));
};

const bindAllOfColumn = (
  parts: readonly unknown[],
  colSym: Sym,
  localCtx: RuleCtx
): Effect.Effect<Formula, Error> =>
  andEach(parts, (part) => bindAtomColumn(part, colSym, localCtx));

const bindAtomColumn = (
  arg: unknown,
  colSym: Sym,
  localCtx: RuleCtx
): Effect.Effect<Formula, Error> => {
  if (arg instanceof LogicVariable) {
    return Effect.succeed(bindVariableColumn(arg, colSym, localCtx));
  }
  const recPat = recordEntriesOf(arg);
  if (recPat !== undefined) {
    return bindRecordEntries(recPat.entries, recPat.open, colSym, localCtx);
  }
  if (typeof arg === "function") {
    return fitsOf(colSym, arg, localCtx, 0);
  }
  if (isListTerm(arg) && arg instanceof DeferredCall) {
    return bindListColumn(arg.args, colSym, localCtx);
  }
  if (arg instanceof DeferredCall && nameOf(arg.fn) === "schema/allOf") {
    return bindAllOfColumn(arg.args, colSym, localCtx);
  }
  return Effect.map(symbolicTerm(arg, localCtx), (argCases) =>
    argCases.reduce<Formula>(
      (f, e) => or(f, and(e.when, equal(e.sym, colSym, localCtx.atoms))),
      FALSE
    )
  );
};

const unboundVar = (
  term: unknown,
  localCtx: RuleCtx
): LogicVariable | undefined =>
  term instanceof LogicVariable &&
  !term.anonymous &&
  !localCtx.symbols.has(term.name)
    ? term
    : undefined;

const bindInFilter = (
  filter: Literal,
  elem: LogicVariable,
  listTerm: unknown,
  localCtx: RuleCtx
): Effect.Effect<boolean, Error> =>
  Effect.flatMap(symbolicTerm(listTerm, localCtx), (listCases) => {
    const itemCases: { readonly sym: Sym; readonly when: Formula }[] = [];
    for (const lc of listCases) {
      const items = symListItems(lc.sym);
      if (items === undefined) {
        return logicError(
          `proof/rules cannot enumerate non-fixed list in ${show(filter)}.`
        );
      }
      for (const item of items) {
        itemCases.push({ sym: item, when: lc.when });
      }
    }
    if (itemCases.length === 0) {
      return Effect.succeed(false);
    }
    localCtx.symbols.set(elem.name, itemCases);
    return Effect.succeed(true);
  });

const bindEqSide = (
  left: unknown,
  right: unknown,
  localCtx: RuleCtx
): { readonly name: string; readonly rhs: unknown } | undefined => {
  const lv = unboundVar(left, localCtx);
  if (lv !== undefined) {
    return { name: lv.name, rhs: right };
  }
  const rv = unboundVar(right, localCtx);
  return rv === undefined ? undefined : { name: rv.name, rhs: left };
};

const tryBindFilter = (
  filter: Literal,
  localCtx: RuleCtx
): Effect.Effect<"bound" | "empty" | "unhandled", Error> => {
  if (isForm(filter, "=")) {
    const bound = bindEqSide(filter.parts[0], filter.parts[1], localCtx);
    return bound === undefined
      ? Effect.succeed("unhandled")
      : Effect.map(symbolicTerm(bound.rhs, localCtx), (cases) => {
          localCtx.symbols.set(bound.name, cases);
          return "bound";
        });
  }
  if (isForm(filter, "schema/fits?")) {
    const tv = unboundVar(filter.parts[0], localCtx);
    if (tv !== undefined) {
      return Effect.map(
        shapeFor(tv.name, filter.parts[1], localCtx),
        ({ cases }) => {
          localCtx.symbols.set(tv.name, cases);
          return "bound";
        }
      );
    }
  }
  if (isForm(filter, "in")) {
    const ev = unboundVar(filter.parts[0], localCtx);
    if (ev !== undefined) {
      return Effect.map(
        bindInFilter(filter, ev, filter.parts[1], localCtx),
        (ok) => (ok ? "bound" : "empty")
      );
    }
  }
  return Effect.succeed("unhandled");
};

const applyRuleFilters = (
  filters: readonly Literal[],
  premiseIn: Formula,
  localCtx: RuleCtx
): Effect.Effect<Formula, Error> =>
  Effect.gen(function* () {
    let premise = premiseIn;
    for (const filter of filters) {
      const bound = yield* tryBindFilter(filter, localCtx);
      if (bound === "empty") {
        return FALSE;
      }
      if (bound === "bound") {
        continue;
      }
      const fCases = yield* symbolicTerm(filter, localCtx);
      premise = and(premise, yield* formulaOf(fCases));
      if (premise.length === 0) {
        break;
      }
    }
    return premise;
  });

const bindAtomRows = (
  atomShapes: readonly { readonly atom: Atom; readonly cases: Cases }[],
  rowSyms: readonly Sym[],
  premiseIn: Formula,
  localCtx: RuleCtx
): Effect.Effect<Formula, Error> =>
  Effect.gen(function* () {
    let premise = premiseIn;
    for (const [at, { atom }] of atomShapes.entries()) {
      const rowSym = rowSyms[at] as Sym;
      if (rowSym.kind !== "record") {
        return FALSE;
      }
      for (const [colIdx, colName] of atom.relation.columns.entries()) {
        const colSym =
          rowSym.fields.get(colName) ??
          ({ kind: "value", value: undefined } satisfies Sym);
        premise = and(
          premise,
          yield* bindAtomColumn(atom.args[colIdx], colSym, localCtx)
        );
        if (premise.length === 0) {
          return FALSE;
        }
      }
    }
    return premise;
  });

const checkHeadRecord = (
  rule: CompiledRule,
  headRecord: Extract<Sym, { readonly kind: "record" }>,
  targetSchema: unknown,
  premiseAndHead: Formula,
  localCtx: Context,
  allCerts: ProofCertificate[]
): Effect.Effect<
  | { readonly counterexample: Record<string, unknown>; readonly ok: false }
  | { readonly ok: true },
  Error
> =>
  Effect.gen(function* () {
    const headFits = yield* fitsOf(headRecord, targetSchema, localCtx, 0);
    const violation = and(premiseAndHead, not(headFits));
    for (const conj of violation) {
      const full = withDefinitions(conj, localCtx.definitions);
      const ans = solve(full, sortsFor(full, localCtx.sorts));
      if (ans !== undefined) {
        return {
          counterexample: Object.fromEntries(
            [...headRecord.fields].map(([col, sym]) => {
              const val = concrete(sym, ans);
              return [col, val === undefined ? `<${sym.kind}>` : val];
            })
          ),
          ok: false,
        } as const;
      }
      if (!refuteLinearPieces(full, localCtx.sorts, allCerts)) {
        return yield* logicError(
          `proof/rules could not construct a certificate for rule ${show(rule.source)}.`
        );
      }
    }
    return { ok: true } as const;
  });

const SUPPORTED_RULE_AGGREGATES = new Set([
  "min",
  "max",
  "count",
  "countUnique",
  "sum",
  "mean",
  "median",
  "unique",
  "collect",
  "argMin",
  "argMax",
]);

/** Projects sound bounds of a linear numeric sym under `premise` across disjuncts. */
const numericBoundsUnder = (
  sym: Extract<Sym, { readonly kind: "number" }>,
  premise: Formula,
  localCtx: Context
): Bounds | undefined => {
  if (sym.nonlinear !== undefined || sym.denominator !== undefined) {
    return undefined;
  }
  const acc = makeBoundsAcc();
  for (const conj of premise) {
    const full = withDefinitions(conj, localCtx.definitions);
    const b = linearBoundsOf(full, sortsFor(full, localCtx.sorts), sym.linear);
    if (b !== undefined) {
      mergeBoundsInto(acc, b.low, b.high);
    }
  }
  return finishBounds(acc);
};

const aggregateBoundFormula = (
  vName: string,
  kind: "sum" | "mean" | "median",
  bounds: Bounds | undefined
): Formula => {
  if (bounds === undefined) {
    return TRUE;
  }
  let when: Formula = TRUE;
  const keepLow =
    bounds.low !== undefined &&
    (kind !== "sum" || compare(bounds.low.value, ZERO) >= 0);
  if (keepLow && bounds.low !== undefined) {
    when = and(
      when,
      atomFormula({
        linear: minus(variable(vName), constant(bounds.low.value)),
        relation: bounds.low.strict ? ">" : ">=",
      })
    );
  }
  const keepHigh =
    bounds.high !== undefined &&
    (kind !== "sum" || compare(bounds.high.value, ZERO) <= 0);
  if (keepHigh && bounds.high !== undefined) {
    when = and(
      when,
      atomFormula({
        linear: minus(constant(bounds.high.value), variable(vName)),
        relation: bounds.high.strict ? ">" : ">=",
      })
    );
  }
  return when;
};

const abstractNumericAggregate = (
  kind: "sum" | "mean" | "median",
  at: number,
  elemCases: Cases,
  premise: Formula,
  localCtx: Context
): Effect.Effect<Cases, Error> => {
  const out: { readonly sym: Sym; readonly when: Formula }[] = [];
  for (const ec of elemCases) {
    if (ec.sym.kind !== "number") {
      return logicError(
        `proof/rules expects a numeric argument for aggregate/${kind}.`
      );
    }
    const vName = `__agg_${kind}_${at}_${localCtx.sorts.size}`;
    const isInt = kind === "sum" && polyIntegral(ec.sym, localCtx.sorts);
    localCtx.sorts.set(vName, isInt ? "integer" : "real");
    const bounds = numericBoundsUnder(ec.sym, and(premise, ec.when), localCtx);
    out.push({
      sym: numberSym(variable(vName)),
      when: and(ec.when, aggregateBoundFormula(vName, kind, bounds)),
    });
  }
  return Effect.succeed(out);
};

const abstractArgExtremum = (
  kind: "argMin" | "argMax",
  elemCases: Cases
): Effect.Effect<Cases, Error> => {
  const out: { readonly sym: Sym; readonly when: Formula }[] = [];
  for (const ec of elemCases) {
    const items = symListItems(ec.sym);
    if (items === undefined || items.length !== 2) {
      return logicError(
        `proof/rules expects a 2-element pair for aggregate/${kind}.`
      );
    }
    out.push({ sym: items[0] as Sym, when: ec.when });
  }
  return Effect.succeed(out);
};

/** Sound abstract symbolic output for an aggregate in a rule head. */
const abstractAggregateHead = (
  aggCall: DeferredCall,
  at: number,
  premise: Formula,
  localCtx: Context
): Effect.Effect<Cases, Error> => {
  const kind = aggCall.aggregate;
  const arg = aggCall.args[0];
  if (kind === "min" || kind === "max") {
    return symbolicTerm(arg, localCtx);
  }
  if (kind === "count" || kind === "countUnique") {
    const vName = `__agg_count_${at}_${localCtx.sorts.size}`;
    localCtx.sorts.set(vName, "integer");
    return Effect.succeed([
      {
        sym: numberSym(variable(vName)),
        when: atomFormula({
          linear: minus(variable(vName), constant(ONE)),
          relation: ">=",
        }),
      },
    ]);
  }
  return Effect.flatMap(symbolicTerm(arg, localCtx), (elemCases) => {
    if (kind === "argMin" || kind === "argMax") {
      return abstractArgExtremum(kind, elemCases);
    }
    if (kind === "unique" || kind === "collect") {
      return Effect.succeed(
        elemCases.map((ec) => ({
          sym: { items: [ec.sym], kind: "list" } as Sym,
          when: ec.when,
        }))
      );
    }
    if (kind === "sum" || kind === "mean" || kind === "median") {
      return abstractNumericAggregate(kind, at, elemCases, premise, localCtx);
    }
    return logicError(
      `proof/rules cannot prove aggregate/${kind ?? "unknown"}.`
    );
  });
};

const checkRuleCombo = (
  rule: CompiledRule,
  targetSchema: unknown,
  atomShapes: readonly { readonly atom: Atom; readonly cases: Cases }[],
  filters: readonly Literal[],
  rowSyms: readonly Sym[],
  baseWhen: Formula,
  context: Context,
  allCerts: ProofCertificate[]
): Effect.Effect<
  | { readonly counterexample: Record<string, unknown>; readonly ok: false }
  | { readonly ok: true },
  Error
> =>
  Effect.gen(function* () {
    const localCtx = cloneContext(context, {
      symbols: new Map<string, Cases>(),
    }) as RuleCtx;
    const afterAtoms = yield* bindAtomRows(
      atomShapes,
      rowSyms,
      baseWhen,
      localCtx
    );
    if (afterAtoms.length === 0) {
      return { ok: true } as const;
    }
    const premise = yield* applyRuleFilters(filters, afterAtoms, localCtx);
    if (premise.length === 0) {
      return { ok: true } as const;
    }
    const headArgCases: Cases[] = [];
    for (const [at, arg] of rule.head.args.entries()) {
      headArgCases.push(
        rule.aggregates.includes(at) &&
          arg instanceof DeferredCall &&
          arg.aggregate !== undefined
          ? yield* abstractAggregateHead(arg, at, premise, localCtx)
          : yield* symbolicTerm(arg, localCtx)
      );
    }
    const headCols = rule.head.relation.columns;
    for (const { syms: headVals, when: headWhen } of product(headArgCases)) {
      const headRecord: Extract<Sym, { readonly kind: "record" }> = {
        fields: new Map(headCols.map((col, i) => [col, headVals[i] as Sym])),
        kind: "record",
      };
      const res = yield* checkHeadRecord(
        rule,
        headRecord,
        targetSchema,
        and(premise, headWhen),
        localCtx,
        allCerts
      );
      if (!res.ok) {
        return res;
      }
    }
    return { ok: true } as const;
  });

const pruneUnusedAnyColumns = (atom: Atom, schema: unknown): unknown => {
  if (!isPlainObject(schema)) {
    return schema;
  }
  const cols = atom.relation.columns;
  let changed = false;
  const out: Record<string, unknown> = { ...schema };
  for (let i = 0; i < cols.length; i += 1) {
    const col = cols[i] as string;
    const arg = atom.args[i];
    if (
      out[col] === ANY_REST_SCHEMA &&
      arg instanceof LogicVariable &&
      arg.anonymous
    ) {
      out[col] = null;
      changed = true;
    }
  }
  return changed ? out : schema;
};

const shapeBodyAtoms = (
  atoms: readonly Atom[],
  targets: ReadonlyMap<
    string,
    { readonly relation: RelationInfo; readonly schema: unknown }
  >,
  baseSchemas: ReadonlyMap<string, readonly unknown[]>,
  caseIndex: number,
  context: Context
): Effect.Effect<
  readonly { readonly atom: Atom; readonly cases: Cases }[],
  Error
> =>
  Effect.gen(function* () {
    const atomShapes: { readonly atom: Atom; readonly cases: Cases }[] = [];
    for (const [at, atom] of atoms.entries()) {
      const { primary, extra } = rowSchemaForAtom(atom, targets, baseSchemas);
      let cases = (yield* shapeFor(
        `r${caseIndex}_a${at}`,
        pruneUnusedAnyColumns(atom, primary),
        context
      )).cases;
      for (const extraSchema of extra) {
        const next: { readonly sym: Sym; readonly when: Formula }[] = [];
        for (const c of cases) {
          const both = and(
            c.when,
            yield* fitsOf(c.sym, extraSchema, context, 0)
          );
          if (both.length > 0) {
            next.push({ sym: c.sym, when: both });
          }
        }
        cases = next;
      }
      atomShapes.push({ atom, cases });
    }
    return atomShapes;
  });

const checkRuleByInduction = (
  rule: CompiledRule,
  targetSchema: unknown,
  targets: ReadonlyMap<
    string,
    { readonly relation: RelationInfo; readonly schema: unknown }
  >,
  baseSchemas: ReadonlyMap<string, readonly unknown[]>,
  caseIndex: number
): Effect.Effect<
  | { readonly ok: true; readonly proof: RuleProofCase }
  | { readonly counterexample: Record<string, unknown>; readonly ok: false },
  LogicError
> =>
  Effect.gen(function* () {
    const supportedAggregates = rule.aggregates.every((at) => {
      const arg = rule.head.args[at];
      return (
        arg instanceof DeferredCall &&
        typeof arg.aggregate === "string" &&
        SUPPORTED_RULE_AGGREGATES.has(arg.aggregate) &&
        arg.args.length === 1
      );
    });
    if (!supportedAggregates || rule.invents !== undefined) {
      return yield* logicError(
        `proof/rules cannot prove a rule with this aggregate or existential head: ${show(rule.source)}.`
      );
    }

    const sorts = new Map<string, Sort>();
    const context = noEvalContext(sorts, includes);

    const atoms = rule.body.filter((lit): lit is Atom => lit instanceof Atom);
    const filters = rule.body.filter(
      (lit) =>
        !(
          lit instanceof Atom ||
          (isForm(lit, "not") && lit.parts[0] instanceof Atom)
        )
    );
    const atomShapes = yield* shapeBodyAtoms(
      atoms,
      targets,
      baseSchemas,
      caseIndex,
      context
    );

    const allCerts: ProofCertificate[] = [];
    const combos =
      atomShapes.length === 0
        ? [{ syms: [] as Sym[], when: TRUE }]
        : product(atomShapes.map((a) => a.cases));

    for (const { syms: rowSyms, when: baseWhen } of combos) {
      const res = yield* checkRuleCombo(
        rule,
        targetSchema,
        atomShapes,
        filters,
        rowSyms,
        baseWhen,
        context,
        allCerts
      );
      if (!res.ok) {
        return res;
      }
    }

    return {
      ok: true as const,
      proof: {
        case: `rule ${caseIndex + 1}: ${show(rule.source)}`,
        certificates:
          allCerts.length === 0 ? [contradictionCertificate()] : allCerts,
      },
    };
  }).pipe(
    Effect.mapError((e) =>
      e instanceof LogicError
        ? e
        : new LogicError({
            message: `proof/rules could not prove rule ${show(rule.source)}: ${errorMessage(e)}`,
          })
    )
  );

const parseRuleTargets = (
  database: LogicDatabase,
  target: unknown,
  schema?: unknown
): Effect.Effect<
  Map<string, { readonly relation: RelationInfo; readonly schema: unknown }>,
  LogicError
> => {
  const targets = new Map<
    string,
    { readonly relation: RelationInfo; readonly schema: unknown }
  >();
  const expects = (found: unknown) =>
    logicError(
      `proof/rules expects a relation and a schema, or a non-empty record of relation names to schemas, but found ${show(found)}.`
    );
  if (schema !== undefined) {
    const rel = relationOf(target);
    if (rel === undefined) {
      return expects(target);
    }
    targets.set(rel.name, { relation: rel, schema });
    return Effect.succeed(targets);
  }
  if (!isPlainObject(target)) {
    return expects(target);
  }
  const entries = Object.entries(target);
  if (entries.length === 0) {
    return expects(target);
  }
  for (const [name, relSchema] of entries) {
    const rel = database.relations.get(name);
    if (rel === undefined) {
      return logicError(
        `proof/rules found no declared relation named "${name}".`
      );
    }
    targets.set(name, { relation: rel, schema: relSchema });
  }
  return Effect.succeed(targets);
};

const checkExistingFacts = (
  database: LogicDatabase,
  targets: ReadonlyMap<
    string,
    { readonly relation: RelationInfo; readonly schema: unknown }
  >
): Effect.Effect<RuleInductionResult | undefined, LogicError> =>
  Effect.gen(function* () {
    for (const [name, { relation, schema: targetSchema }] of targets) {
      const facts = database.facts.get(name);
      if (facts === undefined) {
        continue;
      }
      for (const tuple of facts.values()) {
        const row = Object.fromEntries(
          relation.columns.map((col, i) => [col, tuple[i]])
        );
        const ok = yield* (
          fits(targetSchema, row) as unknown as Effect.Effect<unknown, Error>
        ).pipe(Effect.mapError(asLogicFailure));
        if (ok !== true) {
          return {
            counterexample: row,
            proved: false,
            reason: `existing fact in "${name}" does not fit schema`,
            relation: name,
          } satisfies RuleInductionResult;
        }
      }
    }
    return undefined;
  });

const checkBaseRelationTarget = (
  name: string,
  targetSchema: unknown,
  baseSchemas: ReadonlyMap<string, readonly unknown[]>
): Effect.Effect<RuleProofCase | RuleInductionResult, LogicError> => {
  const declared = baseSchemas.get(name);
  if (declared === undefined || declared.length === 0) {
    return logicError(
      `proof/rules cannot prove "${name}": it has no rules and no declared row schema.`
    );
  }
  return Effect.map(includes(declared[0], targetSchema), (ok) =>
    ok
      ? ({
          case: `base(${name})`,
          certificates: [contradictionCertificate()],
        } satisfies RuleProofCase)
      : ({
          counterexample: {},
          proved: false,
          reason: `declared schema of "${name}" is not included in target schema`,
          relation: name,
        } satisfies RuleInductionResult)
  );
};

/**
 * CIC-style rule induction (`proof/rules`): proves that every row derived in
 * a relation (or mutually recursive map of relations) satisfies its target
 * schema across ALL databases whose base relations fit their declared schemas.
 */
export const proveRules = (
  database: LogicDatabase,
  target: unknown,
  schema?: unknown
): Effect.Effect<RuleInductionResult, LogicError> =>
  Effect.gen(function* () {
    const targets = yield* parseRuleTargets(database, target, schema);
    const baseSchemas = relationSchemasFromInvariants(database.invariants);
    const cases: RuleProofCase[] = [];

    const badFact = yield* checkExistingFacts(database, targets);
    if (badFact !== undefined) {
      return badFact;
    }

    let ruleIndex = 0;
    for (const [name, { schema: targetSchema }] of targets) {
      const rules = database.rules.filter(
        (r) => !r.given && r.head.relation.name === name
      );
      if (rules.length === 0) {
        const baseRes = yield* checkBaseRelationTarget(
          name,
          targetSchema,
          baseSchemas
        );
        if ("proved" in baseRes) {
          return baseRes;
        }
        cases.push(baseRes);
        continue;
      }
      for (const rule of rules) {
        const res = yield* checkRuleByInduction(
          rule,
          targetSchema,
          targets,
          baseSchemas,
          ruleIndex
        );
        ruleIndex += 1;
        if (!res.ok) {
          return {
            counterexample: res.counterexample,
            proved: false,
            reason: `rule for "${name}" can produce a row outside the target schema`,
            relation: name,
            rule: rule.source,
          };
        }
        cases.push(res.proof);
      }
    }

    const names = [...targets.keys()];
    return {
      basis: "rules",
      cases,
      kind: "induction",
      proved: true,
      target: names.length === 1 ? (names[0] as string) : names,
    };
  });

/** Walks structural explanation fields (`because`, `matches`, `but`) of a `why` tree. */
const walkExplanation = (
  node: unknown,
  visit: (record: Record<string, unknown>) => void
) => {
  if (!isRecord(node)) {
    return;
  }
  visit(node);
  if (Array.isArray(node.because)) {
    for (const child of node.because) {
      walkExplanation(child, visit);
    }
  }
  if (Array.isArray(node.matches)) {
    for (const group of node.matches) {
      if (Array.isArray(group)) {
        for (const child of group) {
          walkExplanation(child, visit);
        }
      }
    }
  }
  if ("but" in node) {
    walkExplanation(node.but, visit);
  }
};

const collectWhyNodes = (
  explanation: Record<string, unknown>,
  pick: (node: Record<string, unknown>) => unknown
): readonly unknown[] => {
  const found = new Map<string, unknown>();
  walkExplanation(explanation, (node) => {
    const item = pick(node);
    if (item !== undefined) {
      found.set(valueKey(item), item);
    }
  });
  return [...found.values()].sort(compareValues);
};

/** Sorted unique list of every `given: true` base fact in a `why` tree. */
export const extractExplanationFacts = (
  explanation: Record<string, unknown>
): readonly unknown[] =>
  collectWhyNodes(explanation, (node) =>
    node.given === true && Array.isArray(node.fact) ? node.fact : undefined
  );

/** Sorted unique list of every leaf absent goal in a `why` tree (excluding solver-proved impossibilities). */
export const extractExplanationAssumptions = (
  explanation: Record<string, unknown>
): readonly unknown[] =>
  collectWhyNodes(explanation, (node) =>
    "absent" in node &&
    !("certificate" in node || "induction" in node) &&
    (!Array.isArray(node.because) || node.because.length === 0)
      ? node.absent
      : undefined
  );

const formatWitnessVars = (
  found: Vars,
  ownNames: readonly string[],
  outerVars: Vars
): Record<string, unknown> => {
  const picked =
    ownNames.length > 0
      ? ownNames
      : [...found.keys()].filter((name) => !outerVars.has(name));
  return Object.fromEntries(
    picked
      .filter((name) => found.has(name))
      .map((name) => [cleanVar(name), found.get(name)])
  );
};

const firstBodyWitness = (
  model: Model,
  body: readonly Literal[],
  ownNames: readonly string[],
  vars: Vars
): LogicEffect<Record<string, unknown> | undefined> =>
  Effect.gen(function* () {
    const [only, ...rest] = body;
    if (rest.length === 0 && only instanceof Solved) {
      return yield* exampleOf(model, only, vars);
    }
    let first: Vars | undefined;
    yield* each(
      model,
      body,
      (answers) =>
        Effect.sync(() => {
          if (first === undefined && answers.length > 0) {
            first = answers[0];
          }
        }),
      vars
    );
    return first === undefined
      ? undefined
      : formatWitnessVars(first, ownNames, vars);
  });

/** Finds one concrete witness matching `goal` (unwrapping top-level `exists`), if any. */
const witnessOf = (
  model: Model,
  goal: unknown,
  vars: Vars
): LogicEffect<Record<string, unknown> | undefined> =>
  Effect.gen(function* () {
    const ownNames = isForm(goal, "exists")
      ? (goal.parts[0] as readonly string[])
      : [];
    const inner = isForm(goal, "exists") ? goal.parts[1] : goal;
    const plans = yield* compiling(() =>
      questionPlans(inner as LogicForm, (name) => vars.has(name))
    );
    for (const { body } of plans) {
      const found = yield* firstBodyWitness(model, body, ownNames, vars);
      if (found !== undefined) {
        return found;
      }
    }
    return undefined;
  });

/**
 * Normalizes a `whyGoal` tree for the kernel without ever masking an invalid
 * certificate, induction proof, or derivation with `{ kind: "trivial" }`.
 */
const ensureKernelProof = (tree: unknown): unknown => {
  if (!isRecord(tree)) {
    return tree;
  }
  if (Array.isArray(tree.certificate) && tree.certificate.length === 0) {
    return { ...tree, certificate: [contradictionCertificate()] };
  }
  if (
    "absent" in tree &&
    !("certificate" in tree || "induction" in tree || "because" in tree)
  ) {
    return { ...tree, because: [] };
  }
  return tree;
};

const heldProofRecord = (
  proof: unknown,
  treeRecord: Record<string, unknown> | undefined,
  facts: readonly unknown[],
  assumptions: readonly unknown[],
  example: Record<string, unknown> | undefined
): Record<string, unknown> => ({
  proved: true,
  proof,
  ...(treeRecord?.vacuous === true ? { vacuous: true } : {}),
  ...(Array.isArray(treeRecord?.contradicting)
    ? { contradicting: treeRecord.contradicting }
    : {}),
  ...(facts.length > 0 ? { facts } : {}),
  ...(assumptions.length > 0 ? { assumptions } : {}),
  ...(example === undefined ? {} : { example }),
});

const unprovedRecord = (
  counterexample: Record<string, unknown> | undefined,
  treeRecord: Record<string, unknown> | undefined,
  assumptions: readonly unknown[]
): Record<string, unknown> => ({
  proved: false,
  ...(counterexample === undefined ? {} : { counterexample }),
  ...(treeRecord === undefined ? {} : { reason: treeRecord }),
  ...(assumptions.length > 0 ? { assumptions } : {}),
});

/** Registry mapping genuine kernel-verified `proof/prove` results to their proven goals. */
const provedGoals = new WeakMap<Record<string, unknown>, unknown>();
let cachedLemmaNumberSchema: unknown;
const lemmaNumberSchema = (): unknown => {
  if (cachedLemmaNumberSchema === undefined) {
    cachedLemmaNumberSchema = valueModule["number?"];
    nameFunctions({ "value/number?": cachedLemmaNumberSchema });
  }
  return cachedLemmaNumberSchema;
};

interface VerifiedLemma {
  readonly body: unknown;
  readonly params: readonly string[];
  readonly proof: unknown;
}

const paramNameOf = (p: unknown): string | undefined => {
  if (typeof p === "string") {
    return p;
  }
  return p instanceof LogicVariable ? p.name : undefined;
};

const existsParts = (
  form: unknown
):
  | { readonly body: unknown; readonly params: readonly string[] }
  | undefined => {
  if (!isForm(form, "exists") || form.parts.length !== 2) {
    return undefined;
  }
  const head = form.parts[0];
  if (!Array.isArray(head)) {
    return undefined;
  }
  const params = head
    .map(paramNameOf)
    .filter((p): p is string => p !== undefined);
  return params.length > 0 ? { body: form.parts[1], params } : undefined;
};

const extractVerifiedLemmas = (
  options: unknown
): Effect.Effect<readonly VerifiedLemma[], LogicError> => {
  if (!isPlainObject(options)) {
    return logicError(
      `proof/prove options must be a record, such as {"using": [lemma]}, but found ${show(options)}.`
    );
  }
  const allowed = new Set(["using"]);
  for (const key of Object.keys(options)) {
    if (!allowed.has(key)) {
      return logicError(`Unknown proof/prove option "${key}".`);
    }
  }
  const rawUsing = options.using;
  if (rawUsing === undefined) {
    return Effect.succeed([]);
  }
  if (!Array.isArray(rawUsing)) {
    return logicError(
      `The proof/prove option "using" must be a list of proved values, but found ${show(rawUsing)}.`
    );
  }
  const lemmas: VerifiedLemma[] = [];
  for (const item of rawUsing) {
    const goal = isRecord(item) ? provedGoals.get(item) : undefined;
    if (
      !isRecord(item) ||
      item.proved !== true ||
      !verifyProof(item) ||
      goal === undefined
    ) {
      return logicError(
        `The proof/prove option "using" expects verified proofs returned by proof/prove, but found ${show(item)}.`
      );
    }
    const exists = isForm(goal, "not") ? existsParts(goal.parts[0]) : undefined;
    if (exists !== undefined) {
      lemmas.push({
        body: exists.body,
        params: exists.params,
        proof: item.proof,
      });
    }
  }
  return Effect.succeed(lemmas);
};

const collectNonlinearCalls = (
  term: unknown,
  out: Map<string, DeferredCall>
): void => {
  if (term instanceof DeferredCall) {
    if (
      nameOf(term.fn) === "number/multiply" &&
      term.args.filter((a) => a instanceof LogicValue && a.variables.length > 0)
        .length >= 2
    ) {
      out.set(show(term), term);
    }
    for (const arg of term.args) {
      collectNonlinearCalls(arg, out);
    }
    return;
  }
  if (term instanceof LogicValue) {
    for (const part of term.parts) {
      collectNonlinearCalls(part, out);
    }
  }
};

const replaceCalls = (
  term: unknown,
  subs: ReadonlyMap<string, LogicVariable>
): unknown => {
  if (term instanceof DeferredCall) {
    const hit = subs.get(show(term));
    if (hit !== undefined) {
      return hit;
    }
    return new DeferredCall(
      replaceCalls(term.fn, subs),
      term.callee,
      term.args.map((a) => replaceCalls(a, subs)),
      term.aggregate
    );
  }
  if (term instanceof LogicForm) {
    return new LogicForm(
      term.form,
      term.parts.map((p) => replaceCalls(p, subs))
    );
  }
  if (term instanceof Atom) {
    return new Atom(
      term.relation,
      term.args.map((a) => replaceCalls(a, subs))
    );
  }
  return term;
};

const instantiateLemmaOnTargets = (
  lemma: VerifiedLemma,
  targets: readonly string[]
): readonly unknown[] => {
  const instantiateWith = (mapping: ReadonlyMap<string, LogicVariable>) =>
    new LogicForm("not", [
      replaceVariables(lemma.body, (v) => mapping.get(v.name)),
    ]);
  if (lemma.params.length === 1) {
    const p0 = lemma.params[0] as string;
    return targets.map((t) =>
      instantiateWith(new Map([[p0, new LogicVariable(t)]]))
    );
  }
  if (lemma.params.length === 2 && targets.length <= 6) {
    const [p0, p1] = lemma.params as [string, string];
    return targets.flatMap((t0) =>
      targets.map((t1) =>
        instantiateWith(
          new Map([
            [p0, new LogicVariable(t0)],
            [p1, new LogicVariable(t1)],
          ])
        )
      )
    );
  }
  return [];
};

const enrichGoalWithLemmas = (
  goal: unknown,
  lemmas: readonly VerifiedLemma[]
): unknown | undefined => {
  const exists = isForm(goal, "not") ? existsParts(goal.parts[0]) : undefined;
  if (lemmas.length === 0 || exists === undefined) {
    return undefined;
  }
  const targetParams = exists.params;
  const targetBody = exists.body;
  const instantiated = lemmas.flatMap((lemma) =>
    instantiateLemmaOnTargets(lemma, targetParams)
  );
  if (instantiated.length === 0) {
    return undefined;
  }
  const targetCalls = new Map<string, DeferredCall>();
  collectNonlinearCalls(targetBody, targetCalls);
  const lemmaCalls = new Map<string, DeferredCall>();
  for (const form of instantiated) {
    collectNonlinearCalls(form, lemmaCalls);
  }
  const subs = new Map<string, LogicVariable>();
  const extraParams: string[] = [];
  const extraTyping: LogicForm[] = [];
  let idx = 0;
  for (const key of targetCalls.keys()) {
    if (lemmaCalls.has(key)) {
      idx += 1;
      const name = `lem$${idx}`;
      const fresh = new LogicVariable(name);
      subs.set(key, fresh);
      extraParams.push(name);
      extraTyping.push(
        new LogicForm("schema/fits?", [fresh, lemmaNumberSchema()])
      );
    }
  }
  const rewrittenBody =
    subs.size > 0 ? replaceCalls(targetBody, subs) : targetBody;
  const rewrittenInst =
    subs.size > 0
      ? instantiated.map((form) => replaceCalls(form, subs))
      : instantiated;
  const combined = new LogicForm("and", [
    ...extraTyping,
    rewrittenBody,
    ...rewrittenInst,
  ]);
  return new LogicForm("not", [
    new LogicForm("exists", [[...targetParams, ...extraParams], combined]),
  ]);
};

const cleanCounterexample = (
  witness: Record<string, unknown> | undefined
): Record<string, unknown> | undefined => {
  if (witness === undefined) {
    return undefined;
  }
  const cleaned: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(witness)) {
    if (val !== undefined) {
      cleaned[key] = val;
    }
  }
  return cleaned;
};

const tryProveWithOptions = (
  model: Model,
  goal: unknown,
  vars: Vars,
  options: unknown
): LogicEffect<Record<string, unknown> | undefined> =>
  Effect.gen(function* () {
    const lemmas = yield* extractVerifiedLemmas(options);
    const enriched = enrichGoalWithLemmas(goal, lemmas);
    if (enriched === undefined) {
      return undefined;
    }
    const res = yield* Effect.result(whyGoal(model, enriched, vars));
    if (!(Result.isSuccess(res) && res.success.held)) {
      return undefined;
    }
    const innerProof = ensureKernelProof(res.success.tree);
    const lemmaProof = {
      claim: show(goal),
      in: innerProof,
      kind: "lemma" as const,
      proof:
        lemmas.length === 1 ? lemmas[0]?.proof : lemmas.map((l) => l.proof),
    };
    const record = heldProofRecord(lemmaProof, undefined, [], [], undefined);
    provedGoals.set(record, goal);
    return record;
  });

const proveGoalDirect = (
  model: Model,
  goal: unknown,
  vars: Vars
): LogicEffect<Record<string, unknown>> =>
  Effect.gen(function* () {
    const { held, tree } = yield* whyGoal(model, goal, vars);
    const treeRecord = isRecord(tree) ? tree : undefined;
    const facts =
      treeRecord === undefined ? [] : extractExplanationFacts(treeRecord);
    const assumptions =
      treeRecord === undefined ? [] : extractExplanationAssumptions(treeRecord);

    if (held) {
      const example = isForm(goal, "exists")
        ? yield* witnessOf(model, goal, vars)
        : undefined;
      const record = heldProofRecord(
        ensureKernelProof(tree),
        treeRecord,
        facts,
        assumptions,
        example
      );
      provedGoals.set(record, goal);
      return record;
    }
    const counterexample = isForm(goal, "not")
      ? cleanCounterexample(yield* witnessOf(model, goal.parts[0], vars))
      : undefined;
    return unprovedRecord(counterexample, treeRecord, assumptions);
  });

const proveConjunction = (
  model: Model,
  parts: readonly unknown[],
  vars: Vars
): LogicEffect<Record<string, unknown> | undefined> =>
  Effect.gen(function* () {
    const subProofs: unknown[] = [];
    for (const part of parts) {
      const sub = yield* proveGoal(model, part, vars);
      if (sub.proved !== true || !verifyProofValue(sub.proof)) {
        return undefined;
      }
      subProofs.push(sub.proof);
    }
    return {
      proof:
        subProofs.length === 1
          ? subProofs[0]
          : { cases: subProofs, kind: "cases" as const },
      proved: true,
    };
  });

/**
 * First-class goal prover (`proof/prove`): proves or refutes any closed goal,
 * returning a kernel-verifiable `proof` (linear/split certificate, induction
 * proof, lemma composition, or `why` derivation), ground `facts`, closed-world
 * `assumptions`, `vacuous` / `contradicting` metadata, or a concrete
 * `counterexample` witness.
 */
export const proveGoal = (
  model: Model,
  goal: unknown,
  vars: Vars = NO_VARS,
  options?: unknown
): LogicEffect<Record<string, unknown>> =>
  Effect.gen(function* () {
    if (options !== undefined) {
      const viaLemmas = yield* tryProveWithOptions(model, goal, vars, options);
      if (viaLemmas !== undefined) {
        return viaLemmas;
      }
    }
    if (typeof goal === "boolean") {
      return goal
        ? { proof: { kind: "trivial", value: true }, proved: true }
        : { proved: false };
    }
    const direct = yield* proveGoalDirect(model, goal, vars);
    if (
      direct.proved === true &&
      !verifyProofValue(direct.proof) &&
      isForm(goal, "and") &&
      goal.parts.length >= 1
    ) {
      const split = yield* proveConjunction(model, goal.parts, vars);
      if (split !== undefined) {
        provedGoals.set(split, goal);
        return split;
      }
    }
    return direct;
  });

const witnessRecord = (
  symbols: ReadonlyMap<string, Cases>,
  values: Values | undefined,
  outerVars: Vars
): Record<string, unknown> | undefined => {
  if (values === undefined) {
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [name, symCases] of symbols) {
    const first = symCases[0];
    if (first === undefined) {
      continue;
    }
    const v = concrete(first.sym, values);
    if (v !== undefined) {
      out[cleanVar(name)] = v;
    }
  }
  for (const [name, v] of outerVars) {
    const key = cleanVar(name);
    if (!(key in out)) {
      out[key] = v;
    }
  }
  return out;
};

type WitnessRecord = Record<string, unknown>;
type BoundEntry = BoundEnd<WitnessRecord>;
type BoundAccumulator = BoundsAcc<WitnessRecord>;

interface SymbolicBoundCase {
  readonly constraints: readonly Constraint[];
  readonly den?: ReturnType<typeof constant>;
  readonly num: ReturnType<typeof constant>;
  readonly sorts: ReadonlyMap<string, Sort>;
}

const boundViolationBranches = (
  item: SymbolicBoundCase,
  bound: Rational,
  inclusive: boolean,
  isMin: boolean
): readonly (readonly Constraint[])[] => {
  if (item.den === undefined) {
    const defEq: Constraint = {
      linear: minus(item.num, variable(BOUND_VAR)),
      relation: "=",
    };
    const boundLine: Constraint = {
      linear: isMin
        ? minus(constant(bound), variable(BOUND_VAR))
        : minus(variable(BOUND_VAR), constant(bound)),
      relation: inclusive ? ">" : ">=",
    };
    return [[...item.constraints, defEq, boundLine]];
  }
  const rhs = times(item.den, bound);
  const violation: Constraint = {
    linear: isMin ? minus(rhs, item.num) : minus(item.num, rhs),
    relation: inclusive ? ">" : ">=",
  };
  return [
    [...item.constraints, { linear: item.den, relation: ">" }, violation],
    [
      ...item.constraints,
      { linear: times(item.den, negate(ONE)), relation: ">" },
      {
        linear: times(violation.linear, negate(ONE)),
        relation: violation.relation,
      },
    ],
  ];
};

const proveSymbolicBound = (
  casesList: readonly SymbolicBoundCase[],
  bound: Rational,
  inclusive: boolean,
  isMin: boolean
): readonly ProofCertificate[] | undefined => {
  const certs: ProofCertificate[] = [];
  for (const item of casesList) {
    for (const branch of boundViolationBranches(
      item,
      bound,
      inclusive,
      isMin
    )) {
      if (!refuteLinearPieces(branch, item.sorts, certs)) {
        return undefined;
      }
    }
  }
  return certs.length > 0 ? certs : undefined;
};

interface BoundsRunState {
  readonly acc: BoundAccumulator;
  allSymbolic: boolean;
  readonly symbolicCases: SymbolicBoundCase[];
  unsatCertComplete: boolean;
  readonly unsatCerts: ProofCertificate[];
}

const collectMatches = (
  model: Model,
  body: readonly Literal[],
  vars: Vars
): LogicEffect<readonly Vars[]> => {
  if (body.length === 0) {
    return Effect.succeed([vars]);
  }
  const found: Vars[] = [];
  return each(
    model,
    body,
    (batch) =>
      Effect.sync(() => {
        found.push(...batch);
      }),
    vars
  ).pipe(Effect.as(found));
};

const accumulateGroundBounds = (
  model: Model,
  target: unknown,
  body: readonly Literal[],
  vars: Vars,
  state: BoundsRunState
): LogicEffect<void> =>
  Effect.gen(function* () {
    state.allSymbolic = false;
    const foundAnswers = yield* collectMatches(model, body, vars);
    for (const ans of foundAnswers) {
      const val = yield* evalTerm(model, target, ans);
      if (!isNumber(val)) {
        return yield* logicError(
          `proof/bounds expects a numeric target, but found ${show(val)}.`
        );
      }
      const r = toRational(val);
      const witness = Object.fromEntries(
        [...ans.entries()].map(([k, v]) => [cleanVar(k), v])
      );
      mergeBoundsInto(
        state.acc,
        { strict: false, value: r, witness },
        { strict: false, value: r, witness }
      );
    }
  });

const toBoundEntry = (
  end: BoundEnd | undefined,
  symbols: ReadonlyMap<string, Cases>,
  bVars: Vars
): BoundEntry | undefined =>
  end === undefined
    ? undefined
    : {
        strict: end.strict,
        value: end.value,
        ...(end.witness === undefined
          ? {}
          : { witness: witnessRecord(symbols, end.witness, bVars) }),
      };

interface BoundsChoiceCtx {
  readonly bVars: Vars;
  readonly evalCtx: Context;
  readonly formula: Formula;
  readonly state: BoundsRunState;
  readonly symbols: ReadonlyMap<string, Cases>;
}

const boundsOfSym = (
  full: readonly Constraint[],
  fullSorts: ReadonlyMap<string, Sort>,
  { nonlinear, linear, denominator }: NumberSym
): Bounds<Values> | undefined => {
  if (nonlinear !== undefined) {
    return quadraticBoundsOf(full, fullSorts, linear, nonlinear);
  }
  return denominator === undefined
    ? linearBoundsOf(full, fullSorts, linear)
    : ratioBoundsOf(full, fullSorts, linear, denominator);
};

const solveBoundsConjunctions = (
  when: Formula,
  sym: NumberSym,
  ctx: BoundsChoiceCtx
): void => {
  const { nonlinear, linear, denominator } = sym;
  if (nonlinear !== undefined) {
    ctx.state.allSymbolic = false;
  }
  for (const conj of ctx.formula) {
    for (const tConj of when) {
      const full = withDefinitions(
        [...conj, ...tConj],
        ctx.evalCtx.definitions
      );
      const fullSorts = sortsFor(full, ctx.evalCtx.sorts, [...leavesOf(sym)]);
      const res = boundsOfSym(full, fullSorts, sym);
      if (res === undefined) {
        if (!refuteLinearPieces(full, fullSorts, ctx.state.unsatCerts)) {
          ctx.state.unsatCertComplete = false;
        }
        continue;
      }
      if (nonlinear === undefined) {
        ctx.state.symbolicCases.push({
          constraints: full,
          ...(denominator === undefined ? {} : { den: denominator }),
          num: linear,
          sorts: fullSorts,
        });
      }
      mergeBoundsInto(
        ctx.state.acc,
        toBoundEntry(res.low, ctx.symbols, ctx.bVars),
        toBoundEntry(res.high, ctx.symbols, ctx.bVars)
      );
    }
  }
};

const processSymbolicChoice = (
  model: Model,
  target: unknown,
  choice: {
    readonly definitions: ReadonlyMap<string, readonly Constraint[]>;
    readonly formula: Formula;
    readonly symbols: ReadonlyMap<string, Cases>;
    readonly waiting: readonly {
      readonly goal: unknown;
      readonly why: string;
    }[];
  },
  sorts: ReadonlyMap<string, Sort>,
  bVars: Vars,
  state: BoundsRunState
): LogicEffect<void> =>
  Effect.gen(function* () {
    if (choice.waiting.length > 0) {
      return yield* logicError(
        `proof/bounds cannot solve waiting goal ${show(choice.waiting[0]?.goal)}: ${choice.waiting[0]?.why ?? ""}`
      );
    }
    const evalCtx: Context = {
      definitions: new Map(choice.definitions),
      evaluate: (part) =>
        evalTerm(model, part, bVars) as unknown as Effect.Effect<
          unknown,
          Error
        >,
      floors: new Map(),
      sorts: new Map(sorts),
      symbols: new Map(choice.symbols),
    };
    const targetCases = yield* symbolicTerm(target, evalCtx).pipe(
      Effect.mapError(asLogicFailure)
    );
    const choiceCtx: BoundsChoiceCtx = {
      bVars,
      evalCtx,
      formula: choice.formula,
      state,
      symbols: choice.symbols,
    };
    for (const tc of targetCases) {
      if (tc.sym.kind !== "number") {
        return yield* logicError(
          `proof/bounds expects a numeric target, but found a ${tc.sym.kind}.`
        );
      }
      if (tc.sym.nonlinear !== undefined && tc.sym.denominator !== undefined) {
        return yield* logicError(
          "proof/bounds does not support nonlinear fractions with both a nonlinear numerator and symbolic denominator."
        );
      }
      solveBoundsConjunctions(tc.when, tc.sym, choiceCtx);
    }
  });

const accumulateSolvedPlan = (
  model: Model,
  target: unknown,
  prefix: readonly Literal[],
  step: Solved,
  hasSuffix: boolean,
  vars: Vars,
  state: BoundsRunState
): LogicEffect<void> =>
  Effect.gen(function* () {
    if (hasSuffix) {
      state.allSymbolic = false;
    }
    const prefixAnswers = yield* collectMatches(model, prefix, vars);
    for (const bVars of prefixAnswers) {
      const { choices, sorts } = yield* stepFormulas(model, step, bVars).pipe(
        Effect.mapError(asLogicFailure)
      );
      for (const choice of choices) {
        yield* processSymbolicChoice(
          model,
          target,
          choice,
          sorts,
          bVars,
          state
        );
      }
      if (!state.acc.anySat && state.unsatCerts.length === 0) {
        const fallback = yield* certificateOf(model, step, bVars);
        if (fallback !== undefined) {
          state.unsatCerts.push(...fallback);
        }
      }
    }
  });

const boundEdge = (
  state: BoundsRunState,
  endpoint: BoundsRunState["acc"]["low"],
  unbounded: boolean,
  isMin: boolean
) => {
  const bounded = !unbounded && endpoint !== undefined;
  const inclusive = bounded && !endpoint.strict;
  return {
    inclusive,
    proof:
      bounded && state.allSymbolic
        ? proveSymbolicBound(
            state.symbolicCases,
            endpoint.value,
            inclusive,
            isMin
          )
        : undefined,
    value: bounded ? fromRational(endpoint.value) : null,
    witness: endpoint?.witness,
  };
};

const formatBoundsResult = (state: BoundsRunState): Record<string, unknown> => {
  const { acc } = state;
  if (!acc.anySat) {
    return {
      satisfiable: false,
      ...(state.unsatCertComplete && state.unsatCerts.length > 0
        ? { proof: state.unsatCerts }
        : {}),
    };
  }
  const low = boundEdge(state, acc.low, acc.lowUnbounded, true);
  const high = boundEdge(state, acc.high, acc.highUnbounded, false);
  return {
    max: high.value,
    maxInclusive: high.inclusive,
    min: low.value,
    minInclusive: low.inclusive,
    satisfiable: true,
    ...(low.witness === undefined ? {} : { witnessMin: low.witness }),
    ...(high.witness === undefined ? {} : { witnessMax: high.witness }),
    ...(low.proof === undefined ? {} : { minProof: low.proof }),
    ...(high.proof === undefined ? {} : { maxProof: high.proof }),
  };
};

/**
 * Exact symbolic & relational interval bounds (`proof/bounds`): projects Lion's
 * Fourier-Motzkin / Omega / Charnes-Cooper solver onto `target` under `goal`,
 * returning tight `[min, max]` bounds, endpoint witnesses, and kernel-checkable
 * bound or unsat certificates.
 */
export const boundsGoal = (
  model: Model,
  target: unknown,
  goal: unknown,
  vars: Vars = NO_VARS
): LogicEffect<Record<string, unknown>> =>
  Effect.gen(function* () {
    const plans = yield* compiling(() =>
      questionPlans(goal as LogicForm, (name) => vars.has(name))
    );
    const state: BoundsRunState = {
      acc: makeBoundsAcc<WitnessRecord>(),
      allSymbolic: true,
      symbolicCases: [],
      unsatCertComplete: true,
      unsatCerts: [],
    };

    for (const { body } of plans) {
      const solvedIdx = body.findIndex((lit) => lit instanceof Solved);
      if (solvedIdx === -1) {
        yield* accumulateGroundBounds(model, target, body, vars, state);
      } else {
        yield* accumulateSolvedPlan(
          model,
          target,
          body.slice(0, solvedIdx),
          body[solvedIdx] as Solved,
          solvedIdx + 1 < body.length,
          vars,
          state
        );
      }
    }
    return formatBoundsResult(state);
  });

const MAX_SENSITIVITY_PAIRS = 64;

const factToAtom = (
  database: LogicDatabase,
  fact: unknown
): Atom | undefined => {
  if (
    !Array.isArray(fact) ||
    fact.length === 0 ||
    typeof fact[0] !== "string"
  ) {
    return undefined;
  }
  const rel = database.relations.get(fact[0]);
  if (rel === undefined || rel.columns.length !== fact.length - 1) {
    return undefined;
  }
  return new Atom(rel, fact.slice(1));
};

const substituteGoalVars = (goal: unknown, vars: Vars): unknown =>
  vars.size === 0
    ? goal
    : replaceVariables(goal, (v) =>
        vars.has(v.name) ? vars.get(v.name) : undefined
      );

const classifySingleFactSensitivity = (
  database: LogicDatabase,
  assume: NonNullable<Model["assume"]>,
  instantiated: unknown,
  facts: readonly unknown[]
): LogicEffect<{
  readonly altDerivations: Map<string, readonly unknown[]>;
  readonly critical: unknown[];
  readonly redundant: unknown[];
}> =>
  Effect.gen(function* () {
    const critical: unknown[] = [];
    const redundant: unknown[] = [];
    const altDerivations = new Map<string, readonly unknown[]>();

    for (const fact of facts) {
      const atom = factToAtom(database, fact);
      if (atom === undefined) {
        continue;
      }
      const change = new LogicForm("retract", [atom]);
      const probe = (yield* assume(
        [change],
        new LogicForm("proof/prove", [instantiated])
      )) as { readonly facts?: readonly unknown[]; readonly proved?: boolean };
      if (probe.proved === true) {
        redundant.push(fact);
        altDerivations.set(valueKey(fact), probe.facts ?? []);
      } else {
        critical.push(fact);
      }
    }
    critical.sort(compareValues);
    redundant.sort(compareValues);
    return { altDerivations, critical, redundant };
  });

const collectCandidatePairs = (
  redundant: readonly unknown[],
  altDerivations: ReadonlyMap<string, readonly unknown[]>
): (readonly [unknown, unknown])[] => {
  const seen = new Set<string>();
  const pairs: (readonly [unknown, unknown])[] = [];
  for (const f1 of redundant) {
    const k1 = valueKey(f1);
    for (const f2 of altDerivations.get(k1) ?? []) {
      if (pairs.length >= MAX_SENSITIVITY_PAIRS) {
        return pairs;
      }
      if (valueKey(f2) === k1) {
        continue;
      }
      const pair = ([f1, f2] as [unknown, unknown]).sort(compareValues) as [
        unknown,
        unknown,
      ];
      const key = valueKey(pair);
      if (!seen.has(key)) {
        seen.add(key);
        pairs.push(pair);
      }
    }
  }
  return pairs;
};

const findSizeTwoCuts = (
  database: LogicDatabase,
  assume: NonNullable<Model["assume"]>,
  instantiated: unknown,
  redundant: readonly unknown[],
  altDerivations: ReadonlyMap<string, readonly unknown[]>
): LogicEffect<unknown[][]> =>
  Effect.gen(function* () {
    const minimalCuts: unknown[][] = [];
    for (const [f1, f2] of collectCandidatePairs(redundant, altDerivations)) {
      const atom1 = factToAtom(database, f1);
      const atom2 = factToAtom(database, f2);
      if (atom1 === undefined || atom2 === undefined) {
        continue;
      }
      const stillHolds = yield* assume(
        [new LogicForm("retract", [atom1, atom2])],
        instantiated
      );
      if (stillHolds === false) {
        minimalCuts.push([f1, f2]);
      }
    }
    minimalCuts.sort(compareValues);
    return minimalCuts;
  });

const sensitivityTrivial = (holds: boolean): Record<string, unknown> => ({
  critical: [],
  holds,
  minCutSize: holds ? null : 0,
  minimalCuts: [],
  redundant: [],
  resilient: holds,
});

/**
 * All-derivations epistemic sensitivity analysis (`proof/sensitivity`):
 * tests which base facts in the derivation are single points of failure
 * (`critical`), which have surviving alternative derivations (`redundant`),
 * and discovers minimal size-1 and size-2 retraction cut-sets (`minimalCuts`).
 */
export const sensitivityGoal = (
  database: LogicDatabase,
  model: Model,
  goal: unknown,
  vars: Vars = NO_VARS
): LogicEffect<Record<string, unknown>> =>
  Effect.gen(function* () {
    if (typeof goal === "boolean") {
      return sensitivityTrivial(goal);
    }
    const { held, tree } = yield* whyGoal(model, goal, vars);
    if (!held) {
      return sensitivityTrivial(false);
    }
    const assume = (model.base ?? model).assume;
    const facts = isRecord(tree) ? extractExplanationFacts(tree) : [];
    if (facts.length === 0 || assume === undefined) {
      return sensitivityTrivial(true);
    }
    const instantiated = substituteGoalVars(goal, vars);
    const { altDerivations, critical, redundant } =
      yield* classifySingleFactSensitivity(
        database,
        assume,
        instantiated,
        facts
      );
    if (critical.length > 0) {
      return {
        critical,
        holds: true,
        minCutSize: 1,
        minimalCuts: critical.map((f) => [f]),
        redundant,
        resilient: false,
      };
    }
    const minimalCuts = yield* findSizeTwoCuts(
      database,
      assume,
      instantiated,
      redundant,
      altDerivations
    );
    return {
      critical,
      holds: true,
      minCutSize: minimalCuts.length > 0 ? 2 : null,
      minimalCuts,
      redundant,
      resilient: true,
    };
  });

const TYPE_PREDICATES = new Set([
  "value/number?",
  "value/integer?",
  "value/string?",
  "value/boolean?",
  "value/array?",
  "value/object?",
  "value/null?",
  "value/function?",
  "schema/fits?",
]);

const mentionsTypePredicate = (expr: unknown): boolean => {
  if (typeof expr === "string") {
    return TYPE_PREDICATES.has(expr);
  }
  if (typeof expr !== "object" || expr === null) {
    return false;
  }
  return Object.values(expr).some(mentionsTypePredicate);
};

const proveAciOver = (model: Model, fn: unknown, domain: unknown) =>
  Effect.gen(function* () {
    const [a, b, c] = ["a", "b", "c"].map((n) => new LogicVariable(n)) as [
      LogicVariable,
      LogicVariable,
      LogicVariable,
    ];
    const call = (x: unknown, y: unknown) =>
      new DeferredCall(fn, undefined, [x, y]);
    const forAllEqLaw = (
      vars: readonly LogicVariable[],
      lhs: unknown,
      rhs: unknown
    ) =>
      new LogicForm("not", [
        new LogicForm("exists", [
          vars.map((v) => v.name),
          new LogicForm("and", [
            ...vars.map((v) => new LogicForm("schema/fits?", [v, domain])),
            new LogicForm("not", [new LogicForm("=", [lhs, rhs])]),
          ]),
        ]),
      ]);
    const laws: readonly LogicForm[] = [
      forAllEqLaw([a], call(a, a), a),
      forAllEqLaw([a, b], call(a, b), call(b, a)),
      forAllEqLaw([a, b, c], call(call(a, b), c), call(a, call(b, c))),
    ];
    for (const law of laws) {
      const result = yield* proveGoal(model, law).pipe(
        Effect.catch(() => Effect.succeed(undefined))
      );
      if (result === undefined) {
        return "unknown";
      }
      if (result.proved !== true) {
        return "refuted";
      }
    }
    return "proved";
  });

/**
 * Certifies whether a user-defined two-argument merge lambda forms a
 * join-semilattice (associative, commutative, and idempotent) using Lion's
 * symbolic solver. When an explicit `domain` schema is enforced (via parameter
 * contracts or the relation's row schema), ACI is proved over that schema;
 * otherwise, monomorphic unannotated lambdas are checked over `fallbacks`.
 */
export const certifyMergeAci = (
  fn: unknown,
  body: unknown,
  domain: unknown,
  fallbacks: readonly unknown[]
) =>
  Effect.gen(function* () {
    const empty = new Model(new Map(), []);
    if (domain !== undefined) {
      return (yield* proveAciOver(empty, fn, domain)) === "proved";
    }
    if (mentionsTypePredicate(body) || fallbacks.length === 0) {
      return false;
    }
    let provedAny = false;
    for (const fallback of fallbacks) {
      const status = yield* proveAciOver(empty, fn, fallback);
      if (status === "refuted") {
        return false;
      }
      if (status === "proved") {
        provedAny = true;
      }
    }
    return provedAny;
  });
