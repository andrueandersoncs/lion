// Generated from specs/dpll-t-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified DPLL(T) proof-kernel checkers: canonical clause keys, constant-false constraint guard, forall-inst axiom membership, theory atom binding, and lemma shape validation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isFalseConstantConstraint soundness across all integers c for >, >=, =, and non-empty sums (proved: true, proof/valid?: true)
 * - [prove] clauseKey is permutation-invariant for pair clauses (proved: true, proof/valid?: true)
 * - [prove] checkAxiomMembership accepts declared axioms and rejects forged axioms (proved: true, proof/valid?: true)
 * - [prove] checkArrayAtomBinding and checkAdtAtomBinding accept matching clause atoms and reject forged clauses (proved: true, proof/valid?: true)
 */

import { isPlainObject, sameValue } from "@/logic/terms";

const __get = (o: unknown, k: string, fb: unknown): unknown =>
  Object.hasOwn(o as Record<string, unknown>, k)
    ? (o as Record<string, unknown>)[k]
    : fb;

/** Canonical permutation-invariant string key for an integer DIMACS clause. */
export const clauseKey = (clause: readonly number[]): string =>
  (
    (
      [...(clause as unknown as readonly unknown[])].sort((__a, __b) => {
        const __before = (a: unknown, b: unknown) =>
          (a as unknown as number) < (b as unknown as number);
        if (__before(__a, __b)) {
          return -1;
        }
        return __before(__b, __a) ? 1 : 0;
      }) as unknown as readonly unknown[]
    ).map((lit: unknown) => String(lit)) as unknown as readonly unknown[]
  ).join(",") as unknown as string;

/** Validates that a DPLL(T) lemma entry is a plain object carrying an integer DIMACS clause. */
export const isValidDpllTLemmaShape = (
  lemma: unknown
): lemma is {
  readonly certificate: unknown;
  readonly clause: readonly number[];
} =>
  isPlainObject(lemma) &&
  Array.isArray(__get(lemma, "clause", null)) &&
  (__get(lemma, "clause", []) as unknown as readonly unknown[]).every(
    (lit: unknown) =>
      typeof lit === "number" && Number.isFinite(lit) && Number.isInteger(lit)
  );

/** Checks that a `forall-inst` lemma's `(vars, body)` pair belongs to the declared SMT axioms. */
export const checkAxiomMembership = (
  cert: Record<string, unknown>,
  axioms: readonly unknown[]
): boolean => {
  const cVars = __get(cert, "vars", null);
  const cBody = __get(cert, "body", null);
  return (axioms as unknown as readonly unknown[]).some(
    (ax: unknown) =>
      isPlainObject(ax) &&
      sameValue(__get(ax, "vars", null), cVars) &&
      sameValue(__get(ax, "body", null), cBody)
  ) as unknown as boolean;
};

/** Checks whether a linear constraint line is a zero-variable contradiction (`0 > c` with `c <= 0`, `0 >= c` with `c < 0`, or `0 = c` with `c !== 0`). */
export const isFalseConstantConstraint = (line: unknown): boolean => {
  if (!isPlainObject(line)) {
    return false;
  }
  const sumObj = __get(line, "sum", null);
  const cVal = __get(line, "constant", null);
  const rel = __get(line, "relation", null);
  if (
    !isPlainObject(sumObj) ||
    Object.keys(sumObj as unknown as Record<string, unknown>).length > 0 ||
    !(typeof cVal === "number" && Number.isFinite(cVal))
  ) {
    return false;
  }
  if (rel === ">") {
    return ((cVal as unknown as number) <= 0) as unknown as boolean;
  }
  if (rel === ">=") {
    return ((cVal as unknown as number) < 0) as unknown as boolean;
  }
  if (rel === "=") {
    return (cVal !== 0) as unknown as boolean;
  }
  return false;
};

/** Verifies that an `array-axiom` lemma's `readTerm` matches an atom in its clause. */
export const checkArrayAtomBinding = (
  clause: readonly number[],
  cert: Record<string, unknown>,
  atoms: Readonly<Record<string, unknown>>
): boolean => {
  const rTerm = __get(cert, "readTerm", null);
  return (clause as unknown as readonly unknown[]).some((lit: unknown) => {
    const atom = __get(atoms, String(Math.abs(lit as unknown as number)), null);
    return (Array.isArray(atom) &&
      sameValue(
        (atom as unknown as readonly unknown[]).at(1) ?? null,
        rTerm
      )) as unknown as boolean;
  }) as unknown as boolean;
};

/** Verifies that an `adt-axiom` lemma's `(lhs, rhs)` pair matches an equality atom in its clause. */
export const checkAdtAtomBinding = (
  clause: readonly number[],
  cert: Record<string, unknown>,
  atoms: Readonly<Record<string, unknown>>
): boolean => {
  const cLhs = __get(cert, "lhs", null);
  const cRhs = __get(cert, "rhs", null);
  return (clause as unknown as readonly unknown[]).some((lit: unknown) => {
    const atom = __get(atoms, String(Math.abs(lit as unknown as number)), null);
    return (Array.isArray(atom) &&
      sameValue((atom as unknown as readonly unknown[]).at(1) ?? null, cLhs) &&
      sameValue(
        (atom as unknown as readonly unknown[]).at(2) ?? null,
        cRhs
      )) as unknown as boolean;
  }) as unknown as boolean;
};
