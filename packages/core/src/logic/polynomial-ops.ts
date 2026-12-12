// Generated from specs/polynomial-ops.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified comparison operator reversal and sign-negation evaluation for polynomial & SMT solvers.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] evaluateCmp agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] flipOp is an involution: flipOp(flipOp(op)) = op for all operators (proved: true, proof/valid?: true)
 * - [prove] flipOp preserves equality (proved: true, proof/valid?: true)
 * - [prove] Sign-negation equivalence: evaluateCmp(op, x) <=> evaluateCmp(flipOp(op), -x) for all op and all integers x (proved: true, proof/valid?: true)
 */

export type CmpOp = "<" | "<=" | "=" | "!=" | ">" | ">=";

export type PolyComparison = "=" | ">" | ">=" | "<" | "<=";

const FLIP_OP_TABLE: Readonly<Record<string, PolyComparison>> = {
  "<": ">",
  "<=": ">=",
  ">": "<",
  ">=": "<=",
};

/** Reverses a comparison operator when both sides are multiplied by a negative scalar. */
export const flipOp = (op: PolyComparison): PolyComparison =>
  FLIP_OP_TABLE[op] ?? "=";

/** Evaluates a comparison operator against a signed comparison result (cmp vs 0). */
export const evaluateCmp = (op: CmpOp, cmp: number): boolean => {
  if (op === "=") {
    return cmp === 0;
  }
  if (op === "!=") {
    return cmp !== 0;
  }
  if (op === ">") {
    return cmp > 0;
  }
  if (op === ">=") {
    return cmp >= 0;
  }
  if (op === "<") {
    return cmp < 0;
  }
  return cmp <= 0;
};
