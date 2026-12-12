// Generated from specs/dpll-t-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified DPLL(T) proof-kernel checkers: canonical clause keys, constant-false constraint guard, forall-inst axiom membership, theory atom binding, and lemma shape validation.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clauseKey agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isValidDpllTLemmaShape agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isFalseConstantConstraint soundness across all integers c for >, >=, =, and non-empty sums (proved: true, proof/valid?: true)
 * - [prove] clauseKey is permutation-invariant for pair clauses (proved: true, proof/valid?: true)
 * - [prove] checkAxiomMembership accepts declared axioms and rejects forged axioms (proved: true, proof/valid?: true)
 * - [prove] checkArrayAtomBinding and checkAdtAtomBinding accept matching clause atoms and reject forged clauses (proved: true, proof/valid?: true)
 * - [prove] isDisequalityConstraint and isLinearDisequalityViolated classify != and zero residual exactly (proved: true, proof/valid?: true)
 */

import { isPlainObject, ownGet, sameValue } from "@/logic/terms";

/** Canonical permutation-invariant string key for an integer DIMACS clause. */
export const clauseKey = (clause: readonly number[]): string =>
  (((([...(clause)].sort((__a, __b) => { const __before = ((a: unknown, b: unknown) => (a as unknown as number) < (b as unknown as number)); if (__before(__a, __b)) { return -1; } return __before(__b, __a) ? 1 : 0; }) as unknown as readonly unknown[])).map(((lit: unknown) => String(lit))) as unknown as readonly unknown[])).join(",");

/** Validates that a DPLL(T) lemma entry is a plain object carrying an integer DIMACS clause. */
export const isValidDpllTLemmaShape = (lemma: unknown): lemma is { readonly certificate: unknown; readonly clause: readonly number[] } =>
  isPlainObject(lemma) && Array.isArray(ownGet(lemma, "clause", null)) && ((ownGet(lemma, "clause", []) as unknown as readonly unknown[])).every(((lit: unknown) => (typeof (lit) === "number" && Number.isFinite(lit)) && Number.isInteger(lit)));

/** Checks that a `forall-inst` lemma's `(vars, body)` pair belongs to the declared SMT axioms. */
export const checkAxiomMembership = (cert: Record<string, unknown>, axioms: readonly unknown[]): boolean => {
  const cVars = ownGet(cert, "vars", null);
  const cBody = ownGet(cert, "body", null);
  return (axioms).some(((ax: unknown) => isPlainObject(ax) && sameValue(ownGet(ax, "vars", null), cVars) && sameValue(ownGet(ax, "body", null), cBody)));
};

/** Checks whether a linear constraint line is a zero-variable contradiction (`0 > c` with `c <= 0`, `0 >= c` with `c < 0`, or `0 = c` with `c !== 0`). */
export const isFalseConstantConstraint = (line: unknown): boolean => {
  if (!(isPlainObject(line))) {
    return false;
  }
  const sumObj = ownGet(line, "sum", null);
  const cVal = ownGet(line, "constant", null);
  const rel = ownGet(line, "relation", null);
  if (!(isPlainObject(sumObj)) || ((Object.keys((sumObj as unknown as Record<string, unknown>))).length > 0) || !((typeof (cVal) === "number" && Number.isFinite(cVal)))) {
    return false;
  }
  if (rel === ">") {
    return (cVal as unknown as number) <= 0;
  }
  if (rel === ">=") {
    return (cVal as unknown as number) < 0;
  }
  if (rel === "=") {
    return cVal !== 0;
  }
  return false;
};

/** Verifies that an `array-axiom` lemma's `readTerm` matches an atom in its clause. */
export const checkArrayAtomBinding = (clause: readonly number[], cert: Record<string, unknown>, atoms: Readonly<Record<string, unknown>>): boolean => {
  const rTerm = ownGet(cert, "readTerm", null);
  return (clause).some(((lit: unknown) => {
  const atom = ownGet(atoms, String(Math.abs((lit as unknown as number))), null);
  return Array.isArray(atom) && sameValue((((atom as unknown as readonly unknown[])).at(1) ?? null), rTerm);
}));
};

/** Verifies that an `adt-axiom` lemma's `(lhs, rhs)` pair matches an equality atom in its clause. */
export const checkAdtAtomBinding = (clause: readonly number[], cert: Record<string, unknown>, atoms: Readonly<Record<string, unknown>>): boolean => {
  const cLhs = ownGet(cert, "lhs", null);
  const cRhs = ownGet(cert, "rhs", null);
  return (clause).some(((lit: unknown) => {
  const atom = ownGet(atoms, String(Math.abs((lit as unknown as number))), null);
  return Array.isArray(atom) && sameValue((((atom as unknown as readonly unknown[])).at(1) ?? null), cLhs) && sameValue((((atom as unknown as readonly unknown[])).at(2) ?? null), cRhs);
}));
};

/** Returns true iff a linear constraint relation is a non-convex disequality (`!=`) that should be split lazily in DPLL(T). */
export const isDisequalityConstraint = (relation: string): boolean =>
  relation === "!=";

/** Returns true iff a candidate convex model evaluates `lhs - rhs` to exact zero (`evalSign === 0`), violating `lhs != rhs`. */
export const isLinearDisequalityViolated = (evalSign: number): boolean =>
  evalSign === 0;
