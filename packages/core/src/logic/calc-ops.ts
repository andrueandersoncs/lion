// Generated from specs/calc-ops.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified transitive operator composition, validation, and negation for proof/calc.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] composeCalcOp left identity (= is left unit) (proved: true, proof/valid?: true)
 * - [prove] composeCalcOp right identity (= is right unit) (proved: true, proof/valid?: true)
 * - [prove] composeCalcOp strictness absorption (< with <= yields <, > with >= yields >) (proved: true, proof/valid?: true)
 * - [prove] composeCalcOp rejects all clashing directions (<,<= vs >,>=) (proved: true, proof/valid?: true)
 * - [prove] composeCalcOp associativity across all 125 triples (proved: true, proof/valid?: true)
 * - [prove] negateCalcOp maps every CalcOp to a distinct complement operator (proved: true, proof/valid?: true)
 */

export type CalcOp = "<" | "<=" | "=" | ">" | ">=";

/** Whether a value is one of the 5 supported transitive proof/calc operators. */
export const isValidCalcOp = (op: unknown): op is CalcOp =>
  op === "=" || op === "<=" || op === "<" || op === ">=" || op === ">";

const NEGATE_CALC_OP_TABLE: Readonly<Record<string, string>> = {
  "<": ">=",
  "<=": ">",
  "=": "!=",
  ">=": "<",
};

/** Returns the logical negation operator for a CalcOp. */
export const negateCalcOp = (op: CalcOp): string =>
  NEGATE_CALC_OP_TABLE[op] ?? "<=";

const COMPOSE_NON_EQ_PAIR_TABLE: Readonly<Record<string, CalcOp | undefined>> =
  {
    "<:<": "<",
    "<:<=": "<",
    "<=:<": "<",
    "<=:<=": "<=",
    ">:>": ">",
    ">:>=": ">",
    ">=:>": ">",
    ">=:>=": ">=",
  };

/** Lookup table for composing two non-equality transitive operators. */
const composeNonEqPair = (pair: string): CalcOp | undefined =>
  COMPOSE_NON_EQ_PAIR_TABLE[pair];

/** Composes two transitive relations, or returns undefined if directions clash. */
export const composeCalcOp = (a: CalcOp, b: CalcOp): CalcOp | undefined => {
  if (a === "=") {
    return b;
  }
  if (b === "=") {
    return a;
  }
  return composeNonEqPair(`${a}${":"}${b}`);
};
