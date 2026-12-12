// Generated from specs/sat-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified SAT literal algebra, CNF/RUP certificate shape validation, and unit-propagation clause classification kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] litVar agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isNonZeroInt agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isCnfClause agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isCnfMatrix agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isValidHints agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] litSign agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] DIMACS literal algebra: litVar(-x) = litVar(x) and litSign(-x) = -litSign(x) for all nonzero integers x (proved: true, proof/valid?: true)
 * - [prove] classifyClauseStatus soundness for all non-negative unassigned counts (proved: true, proof/valid?: true)
 * - [prove] isValidRupShape requires kind='rup', valid nonzero clauses, and final empty clause [] (proved: true, proof/valid?: true)
 */

import { isPlainObject } from "@/logic/terms";

export type ClauseStatusKind = "conflict" | "open" | "sat" | "unit";

/** Variable index (positive integer) of a nonzero DIMACS literal. */
export const litVar = (lit: number): number =>
  Math.abs(lit);

/** Polarity sign (+1 for positive, -1 for negative) of a nonzero DIMACS literal. */
export const litSign = (lit: number): number =>
  lit > 0 ? 1 : -1;

/** Whether a value is a nonzero integer DIMACS literal. */
export const isNonZeroInt = (v: unknown): v is number =>
  (typeof (v) === "number" && Number.isFinite(v)) && Number.isInteger(v) && (v !== 0);

/** Whether a value is an array of nonzero integer DIMACS literals. */
export const isCnfClause = (v: unknown): v is readonly number[] =>
  Array.isArray(v) && (v).every(((lit) => isNonZeroInt(lit)));

/** Whether a value is a CNF clause list (array of valid DIMACS clauses). */
export const isCnfMatrix = (v: unknown): v is readonly (readonly number[])[] =>
  Array.isArray(v) && (v).every(((c) => isCnfClause(c)));

/** Whether LRAT/RUP clause hints match the proof length with 1-based positive integer clause IDs. */
export const isValidHints = (hints: unknown, expectedLength: number): hints is readonly (readonly number[])[] =>
  Array.isArray(hints) && ((hints).length === expectedLength) && (hints).every(((h) => Array.isArray(h) && (h).every(((id) => (typeof (id) === "number" && Number.isFinite(id)) && Number.isInteger(id) && (id >= 1)))));

/** Validates the structural shape of a `kind: "rup"` UNSAT certificate ending in the empty clause []. */
export const isValidRupShape = (rec: unknown): rec is { readonly clauses: readonly (readonly number[])[]; readonly hints?: unknown; readonly proof: readonly (readonly number[])[] } => {
  if (!(isPlainObject(rec)) || ((Object.hasOwn(rec, "kind") ? (rec).kind : null) !== "rup")) {
    return false;
  }
  const clauseList = Object.hasOwn(rec, "clauses") ? (rec).clauses : null;
  const steps = Object.hasOwn(rec, "proof") ? (rec).proof : null;
  if (!(isCnfMatrix(clauseList) && isCnfMatrix(steps)) || ((steps).length === 0)) {
    return false;
  }
  return (((steps).at(-1) ?? [1])).length === 0;
};

/** Classifies a clause under a partial assignment from its satisfied flag and unassigned literal count. */
export const classifyClauseStatus = (satHit: boolean, unassigned: number): ClauseStatusKind => {
  if (satHit) {
    return "sat";
  }
  if (unassigned === 0) {
    return "conflict";
  }
  if (unassigned === 1) {
    return "unit";
  }
  return "open";
};
