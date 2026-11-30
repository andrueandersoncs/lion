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

/** Checks whether variable `needle` occurs strictly inside an ADT constructor term `haystack` (occurs-check). */
export const occursStrictlyInside = (
  needle: string,
  haystack: unknown
): boolean =>
  (!Array.isArray(haystack) ||
  ((haystack as unknown as readonly unknown[]).length as unknown as number) <
    (2 as unknown as number)
    ? false
    : (
        (haystack as unknown as readonly unknown[]).slice(
          1 as unknown as number
        ) as unknown as readonly unknown[]
      ).some(
        (arg: unknown) => arg === needle || occursStrictlyInside(needle, arg)
      )) as unknown as boolean;

/** Whether a value is a constructor application array `[ctorName, ...args]`. */
const isCtorArray = (v: unknown): boolean =>
  (Array.isArray(v) &&
    typeof (
      (v as unknown as readonly unknown[]).at(0 as unknown as number) ?? null
    ) === "string") as unknown as boolean;

/** Checks ADT constructor disjointness (different head tag or arity). */
const checkAdtDisjoint = (lhsTerm: unknown, rhsTerm: unknown): boolean =>
  (isCtorArray(lhsTerm) &&
    isCtorArray(rhsTerm) &&
    (((lhsTerm as unknown as readonly unknown[]).at(0 as unknown as number) ??
      null) !==
      ((rhsTerm as unknown as readonly unknown[]).at(0 as unknown as number) ??
        null) ||
      (lhsTerm as unknown as readonly unknown[]).length !==
        (rhsTerm as unknown as readonly unknown[])
          .length)) as unknown as boolean;

/** Checks ADT constructor injectivity (matching head tag and arity >= 2). */
const checkAdtInjective = (lhsTerm: unknown, rhsTerm: unknown): boolean =>
  (isCtorArray(lhsTerm) &&
    isCtorArray(rhsTerm) &&
    ((lhsTerm as unknown as readonly unknown[]).at(0 as unknown as number) ??
      null) ===
      ((rhsTerm as unknown as readonly unknown[]).at(0 as unknown as number) ??
        null) &&
    (lhsTerm as unknown as readonly unknown[]).length ===
      (rhsTerm as unknown as readonly unknown[]).length &&
    ((lhsTerm as unknown as readonly unknown[]).length as unknown as number) >=
      (2 as unknown as number)) as unknown as boolean;

/** Checks ADT acyclicity (strict occurs-check in either direction). */
const checkAdtAcyclic = (lhsTerm: unknown, rhsTerm: unknown): boolean =>
  ((typeof lhsTerm === "string" && occursStrictlyInside(lhsTerm, rhsTerm)) ||
    (typeof rhsTerm === "string" &&
      occursStrictlyInside(rhsTerm, lhsTerm))) as unknown as boolean;

/** Trusted kernel checker for `adt-axiom` (disjointness, injectivity, acyclicity) certificates. */
export const checkAdtAxiomCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false as unknown as boolean;
  }
  if (
    (Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "kind" as unknown as string
    )
      ? (cert as unknown as Record<string, unknown>).kind
      : null) !== "adt-axiom"
  ) {
    return false as unknown as boolean;
  }
  const r = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "rule" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).rule
    : null;
  const lhsTerm = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "lhs" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).lhs
    : null;
  const rhsTerm = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "rhs" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).rhs
    : null;
  if (r === "disjointness") {
    return checkAdtDisjoint(lhsTerm, rhsTerm) as unknown as boolean;
  }
  if (r === "injectivity") {
    return checkAdtInjective(lhsTerm, rhsTerm) as unknown as boolean;
  }
  if (r === "acyclicity") {
    return checkAdtAcyclic(lhsTerm, rhsTerm) as unknown as boolean;
  }
  return false as unknown as boolean;
};

/** Checks that a read/write operator pair is either (select, store) or (object/get, object/set). */
const hasValidArrayOps = (readOp: unknown, writeOp: unknown): boolean =>
  ((readOp === "select" && writeOp === "store") ||
    (readOp === "object/get" &&
      writeOp === "object/set")) as unknown as boolean;

/** Checks that all 6 McCarthy array-axiom payload fields exist on the certificate. */
const hasArrayAxiomFields = (cert: unknown): boolean =>
  (Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "array" as unknown as string
  ) &&
    Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "expected" as unknown as string
    ) &&
    Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "index" as unknown as string
    ) &&
    Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "readIndex" as unknown as string
    ) &&
    Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "readTerm" as unknown as string
    ) &&
    Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "value" as unknown as string
    )) as unknown as boolean;

/** Checks that the McCarthy readTerm and expected value match the rule and array fields. */
const checkArrayAxiomPayload = (
  cert: unknown,
  r: unknown,
  rOp: unknown,
  wOp: unknown
): boolean => {
  const arr = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "array" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).array
    : null;
  const idx = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "index" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).index
    : null;
  const val = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "value" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).value
    : null;
  const rIdx = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "readIndex" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).readIndex
    : null;
  const expectedRead = [rOp, [wOp, arr, idx, val], rIdx];
  const expectedVal = r === "row-same" ? val : [rOp, arr, rIdx];
  return (sameValue(
    Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "readTerm" as unknown as string
    )
      ? (cert as unknown as Record<string, unknown>).readTerm
      : null,
    expectedRead
  ) &&
    sameValue(
      Object.hasOwn(
        cert as unknown as Record<string, unknown>,
        "expected" as unknown as string
      )
        ? (cert as unknown as Record<string, unknown>).expected
        : null,
      expectedVal
    )) as unknown as boolean;
};

/** Independent kernel checker for McCarthy `array-axiom` (Read-over-Write) certificates. */
export const checkArrayAxiomCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false as unknown as boolean;
  }
  if (
    (Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "kind" as unknown as string
    )
      ? (cert as unknown as Record<string, unknown>).kind
      : null) !== "array-axiom"
  ) {
    return false as unknown as boolean;
  }
  const r = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "rule" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).rule
    : null;
  const rOp = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "readOp" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).readOp
    : null;
  const wOp = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "writeOp" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).writeOp
    : null;
  if (!(r === "row-same" || r === "row-other")) {
    return false as unknown as boolean;
  }
  if (!hasValidArrayOps(rOp, wOp)) {
    return false as unknown as boolean;
  }
  if (!hasArrayAxiomFields(cert)) {
    return false as unknown as boolean;
  }
  if (
    !Array.isArray(
      Object.hasOwn(
        cert as unknown as Record<string, unknown>,
        "readTerm" as unknown as string
      )
        ? (cert as unknown as Record<string, unknown>).readTerm
        : null
    )
  ) {
    return false as unknown as boolean;
  }
  return checkArrayAxiomPayload(cert, r, rOp, wOp) as unknown as boolean;
};

/** Independent kernel checker for `array-ext` (extensionality witness) certificates. */
export const checkArrayExtCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false as unknown as boolean;
  }
  if (
    (Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "kind" as unknown as string
    )
      ? (cert as unknown as Record<string, unknown>).kind
      : null) !== "array-ext"
  ) {
    return false as unknown as boolean;
  }
  const rOp = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "readOp" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).readOp
    : null;
  const wit = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "witness" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).witness
    : null;
  return ((rOp === "select" || rOp === "object/get") &&
    Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "lhs" as unknown as string
    ) &&
    Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "rhs" as unknown as string
    ) &&
    typeof wit === "string" &&
    ((wit as unknown as string).length as unknown as number) >
      (0 as unknown as number)) as unknown as boolean;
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
    return Object.hasOwn(
      subst as unknown as Record<string, unknown>,
      expr as unknown as string
    )
      ? (subst as unknown as Record<string, unknown>)[expr as unknown as string]
      : null;
  }
  if (
    !Array.isArray(expr) ||
    ((expr as unknown as readonly unknown[]).length === 2 &&
      ((expr as unknown as readonly unknown[]).at(0 as unknown as number) ??
        null) === "quote")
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
        ((v as unknown as string).length as unknown as number) >
          (0 as unknown as number) &&
        Object.hasOwn(
          substMap as unknown as Record<string, unknown>,
          v as unknown as string
        )
    )) as unknown as boolean;

/** Independent kernel checker for bounded `forall-inst` E-matching certificates. */
export const checkForallInstCertificate = (cert: unknown): boolean => {
  if (!isPlainObject(cert)) {
    return false as unknown as boolean;
  }
  if (
    (Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "kind" as unknown as string
    )
      ? (cert as unknown as Record<string, unknown>).kind
      : null) !== "forall-inst"
  ) {
    return false as unknown as boolean;
  }
  const varList = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "vars" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).vars
    : null;
  const substMap = Object.hasOwn(
    cert as unknown as Record<string, unknown>,
    "subst" as unknown as string
  )
    ? (cert as unknown as Record<string, unknown>).subst
    : null;
  if (!isValidForallSubst(varList, substMap)) {
    return false as unknown as boolean;
  }
  if (
    !(
      Object.hasOwn(
        cert as unknown as Record<string, unknown>,
        "body" as unknown as string
      ) &&
      Object.hasOwn(
        cert as unknown as Record<string, unknown>,
        "instance" as unknown as string
      )
    )
  ) {
    return false as unknown as boolean;
  }
  return sameValue(
    Object.hasOwn(
      cert as unknown as Record<string, unknown>,
      "instance" as unknown as string
    )
      ? (cert as unknown as Record<string, unknown>).instance
      : null,
    substituteBoundVarsDyn(
      Object.hasOwn(
        cert as unknown as Record<string, unknown>,
        "body" as unknown as string
      )
        ? (cert as unknown as Record<string, unknown>).body
        : null,
      varList,
      substMap
    )
  ) as unknown as boolean;
};
