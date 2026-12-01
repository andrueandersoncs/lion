// Generated from specs/calm-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified CALM (Consistency As Logical Monotonicity) join-semilattice and coordination-point classification kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] All 4 join-semilattice aggregates (min, max, shortest, union) are monotone; non-lattice aggregates (count, sum, average, median, collect) require coordination (proved: true, proof/valid?: true)
 * - [prove] not and assuming are flagged as coordination points while positive forms (and, or, exists) are monotone (proved: true, proof/valid?: true)
 * - [prove] CALM theorem database confluence: coordinationFree holds iff coordinatedCount = 0 and invariantCount = 0 for all non-negative integers (proved: true, proof/valid?: true)
 */

const IS_BUILTIN_LATTICE_AGGREGATE_TABLE: Readonly<Record<string, boolean>> = {
  "max": true,
  "min": true,
  "shortest": true,
  "union": true,
};

/** Whether a built-in aggregate forms an associative, commutative, idempotent join-semilattice. */
export const isBuiltinLatticeAggregate = (kind: string): boolean =>
  IS_BUILTIN_LATTICE_AGGREGATE_TABLE[kind] ?? false;

const CLASSIFY_NON_MONOTONIC_FORM_TABLE: Readonly<Record<string, "assuming" | "negation" | undefined>> = {
  "assuming": "assuming",
  "not": "negation",
};

/** Classifies a logic form head as a CALM coordination point (`negation` or `assuming`) or undefined if monotone. */
export const classifyNonMonotonicForm = (head: string): "assuming" | "negation" | undefined =>
  CLASSIFY_NON_MONOTONIC_FORM_TABLE[head];

/** By the CALM theorem, a database converges without coordination iff it has zero coordinated relations and zero global invariants. */
export const isDatabaseCoordinationFree = (coordinatedCount: number, invariantCount: number): boolean =>
  (coordinatedCount === 0) && (invariantCount === 0);
