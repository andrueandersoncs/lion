// Generated from specs/smt-theory-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified SMT theory axiom proof-kernel checkers: ADT (disjointness/injectivity/acyclicity), McCarthy Array Read-over-Write, Array Extensionality, and bounded Forall Instantiation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] McCarthy Read-over-Write row-same and row-other soundness and tamper rejection (proved: true, proof/valid?: true)
 * - [prove] ADT disjointness, injectivity, and acyclicity soundness and false-claim rejection (proved: true, proof/valid?: true)
 * - [prove] Array extensionality rejects empty witness or invalid readOp and accepts valid witnesses (proved: true, proof/valid?: true)
 * - [prove] Forall instantiation verifies exact substitution and rejects tampered instances for all integers v (proved: true, proof/valid?: true)
 */

import { isPlainObject, sameValue } from "@/logic/terms";

const __get = (o: unknown, k: string, fb: unknown): unknown =>
  Object.hasOwn(o as Record<string, unknown>, k)
    ? (o as Record<string, unknown>)[k]
    : fb;

/** Checks whether variable `needle` occurs strictly inside an ADT constructor term `haystack` (occurs-check). */
export const occursStrictlyInside = (
  needle: string,
  haystack: unknown
): boolean =>
  (!Array.isArray(haystack) ||
  (haystack as unknown as readonly unknown[]).length < 2
    ? false
    : (
        (haystack as unknown as readonly unknown[]).slice(
          1
        ) as unknown as readonly unknown[]
      ).some(
        (arg: unknown) => arg === needle || occursStrictlyInside(needle, arg)
      )) as unknown as boolean;

/** Whether a value is a constructor application array `[ctorName, ...args]`. */
const isCtorArray = (v: unknown): boolean =>
  (Array.isArray(v) &&
    typeof ((v as unknown as readonly unknown[]).at(0) ?? null) ===
      "string") as unknown as boolean;

/** Checks ADT constructor disjointness (different head tag or arity). */
const checkAdtDisjoint = (lhsTerm: unknown, rhsTerm: unknown): boolean =>
  (isCtorArray(lhsTerm) &&
    isCtorArray(rhsTerm) &&
    (((lhsTerm as unknown as readonly unknown[]).at(0) ?? null) !==
      ((rhsTerm as unknown as readonly unknown[]).at(0) ?? null) ||
      (lhsTerm as unknown as readonly unknown[]).length !==
        (rhsTerm as unknown as readonly unknown[])
          .length)) as unknown as boolean;

/** Checks ADT constructor injectivity (matching head tag and arity >= 2). */
const checkAdtInjective = (lhsTerm: unknown, rhsTerm: unknown): boolean =>
  (isCtorArray(lhsTerm) &&
    isCtorArray(rhsTerm) &&
    ((lhsTerm as unknown as readonly unknown[]).at(0) ?? null) ===
      ((rhsTerm as unknown as readonly unknown[]).at(0) ?? null) &&
    (lhsTerm as unknown as readonly unknown[]).length ===
      (rhsTerm as unknown as readonly unknown[]).length &&
    (lhsTerm as unknown as readonly unknown[]).length >=
      2) as unknown as boolean;

/** Checks ADT acyclicity (strict occurs-check in either direction). */
const checkAdtAcyclic = (lhsTerm: unknown, rhsTerm: unknown): boolean =>
  ((typeof lhsTerm === "string" && occursStrictlyInside(lhsTerm, rhsTerm)) ||
    (typeof rhsTerm === "string" &&
      occursStrictlyInside(rhsTerm, lhsTerm))) as unknown as boolean;

/** Trusted kernel checker for `adt-axiom` (disjointness, injectivity, acyclicity) certificates. */
export const checkAdtAxiomCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  if (__get(cert, "kind", null) !== "adt-axiom") {
    return false;
  }
  const r = __get(cert, "rule", null);
  const lhsTerm = __get(cert, "lhs", null);
  const rhsTerm = __get(cert, "rhs", null);
  if (r === "disjointness") {
    return checkAdtDisjoint(lhsTerm, rhsTerm) as unknown as boolean;
  }
  if (r === "injectivity") {
    return checkAdtInjective(lhsTerm, rhsTerm) as unknown as boolean;
  }
  if (r === "acyclicity") {
    return checkAdtAcyclic(lhsTerm, rhsTerm) as unknown as boolean;
  }
  return false;
};

/** Checks that a read/write operator pair is either (select, store) or (object/get, object/set). */
const hasValidArrayOps = (readOp: unknown, writeOp: unknown): boolean =>
  ((readOp === "select" && writeOp === "store") ||
    (readOp === "object/get" &&
      writeOp === "object/set")) as unknown as boolean;

/** Checks that all 6 McCarthy array-axiom payload fields exist on the certificate. */
const hasArrayAxiomFields = (cert: unknown): boolean =>
  (Object.hasOwn(cert as unknown as Record<string, unknown>, "array") &&
    Object.hasOwn(cert as unknown as Record<string, unknown>, "expected") &&
    Object.hasOwn(cert as unknown as Record<string, unknown>, "index") &&
    Object.hasOwn(cert as unknown as Record<string, unknown>, "readIndex") &&
    Object.hasOwn(cert as unknown as Record<string, unknown>, "readTerm") &&
    Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "value"
    )) as unknown as boolean;

/** Checks that the McCarthy readTerm and expected value match the rule and array fields. */
const checkArrayAxiomPayload = (
  cert: unknown,
  r: unknown,
  rOp: unknown,
  wOp: unknown
): boolean => {
  const arr = __get(cert, "array", null);
  const idx = __get(cert, "index", null);
  const val = __get(cert, "value", null);
  const rIdx = __get(cert, "readIndex", null);
  const expectedRead = [rOp, [wOp, arr, idx, val], rIdx];
  const expectedVal = r === "row-same" ? val : [rOp, arr, rIdx];
  return (sameValue(__get(cert, "readTerm", null), expectedRead) &&
    sameValue(
      __get(cert, "expected", null),
      expectedVal
    )) as unknown as boolean;
};

/** Independent kernel checker for McCarthy `array-axiom` (Read-over-Write) certificates. */
export const checkArrayAxiomCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  if (__get(cert, "kind", null) !== "array-axiom") {
    return false;
  }
  const r = __get(cert, "rule", null);
  const rOp = __get(cert, "readOp", null);
  const wOp = __get(cert, "writeOp", null);
  if (!(r === "row-same" || r === "row-other")) {
    return false;
  }
  if (!hasValidArrayOps(rOp, wOp)) {
    return false;
  }
  if (!hasArrayAxiomFields(cert)) {
    return false;
  }
  if (!Array.isArray(__get(cert, "readTerm", null))) {
    return false;
  }
  return checkArrayAxiomPayload(cert, r, rOp, wOp) as unknown as boolean;
};

/** Independent kernel checker for `array-ext` (extensionality witness) certificates. */
export const checkArrayExtCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  if (__get(cert, "kind", null) !== "array-ext") {
    return false;
  }
  const rOp = __get(cert, "readOp", null);
  const wit = __get(cert, "witness", null);
  return ((rOp === "select" || rOp === "object/get") &&
    Object.hasOwn(cert as unknown as Record<string, unknown>, "lhs") &&
    Object.hasOwn(cert as unknown as Record<string, unknown>, "rhs") &&
    typeof wit === "string" &&
    (wit as unknown as string).length > 0) as unknown as boolean;
};

/** Dynamic-typed helper substituting bound quantifier variables while skipping `quote` literals. */
const substituteBoundVarsDyn = (
  expr: unknown,
  bound: unknown,
  subst: unknown
): unknown => {
  if (
    typeof expr === "string" &&
    (bound as unknown as readonly unknown[]).includes(expr) &&
    Object.hasOwn(
      subst as unknown as Record<string, unknown>,
      expr as unknown as string
    )
  ) {
    return __get(subst, expr as unknown as string, null);
  }
  if (
    !Array.isArray(expr) ||
    ((expr as unknown as readonly unknown[]).length === 2 &&
      ((expr as unknown as readonly unknown[]).at(0) ?? null) === "quote")
  ) {
    return expr;
  }
  return (expr as unknown as readonly unknown[]).map((item: unknown) =>
    substituteBoundVarsDyn(item, bound, subst)
  );
};

/** Substitutes bound quantifier variables in an AST expression while skipping `quote` literals. */
export const substituteBoundVars = (
  expr: unknown,
  bound: readonly string[],
  subst: Readonly<Record<string, unknown>>
): unknown => substituteBoundVarsDyn(expr, bound, subst);

/** Checks that varList is an array of non-empty variable names all covered by substMap. */
const isValidForallSubst = (varList: unknown, substMap: unknown): boolean =>
  (Array.isArray(varList) &&
    isPlainObject(substMap) &&
    (varList as unknown as readonly unknown[]).every(
      (v: unknown) =>
        typeof v === "string" &&
        (v as unknown as string).length > 0 &&
        Object.hasOwn(
          substMap as unknown as Record<string, unknown>,
          v as unknown as string
        )
    )) as unknown as boolean;

/** Independent kernel checker for bounded `forall-inst` E-matching certificates. */
export const checkForallInstCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false;
  }
  if (__get(cert, "kind", null) !== "forall-inst") {
    return false;
  }
  const varList = __get(cert, "vars", null);
  const substMap = __get(cert, "subst", null);
  if (!isValidForallSubst(varList, substMap)) {
    return false;
  }
  if (
    !(
      Object.hasOwn(cert as unknown as Record<string, unknown>, "body") &&
      Object.hasOwn(cert as unknown as Record<string, unknown>, "instance")
    )
  ) {
    return false;
  }
  return sameValue(
    __get(cert, "instance", null),
    substituteBoundVarsDyn(__get(cert, "body", null), varList, substMap)
  ) as unknown as boolean;
};
