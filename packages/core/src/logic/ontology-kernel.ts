// Generated from specs/ontology-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified ontology profiling, foreign-key confidence, relation search scoring, answerability coverage, and filter-operator flip kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] answerabilityCoverage agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] containmentRatio agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] distinctRatio agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] fkConfidence agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] flipFilterOp agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isColumnUnique agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isSmallDenseValue agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] shouldSkipSelfRef agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] fkConfidence stays within [0, containment] <= 1 and named targets always score >= unnamed targets for all containment in [0, 1] (proved: true, proof/valid?: true)
 * - [prove] scoreRelationParts is non-negative, returns 0 on zero matches even when certified, and adds exactly +2 when certified on positive matches (proved: true, proof/valid?: true)
 * - [prove] isColumnUnique holds for all single-column keys and for all non-key columns iff nonNull >= 2 and distinctCount === nonNull (proved: true, proof/valid?: true)
 * - [prove] flipFilterOp is an involution across all five comparison operators (proved: true, proof/valid?: true)
 */

/** Distinct-to-non-null ratio in `[0, 1]`, or `0` when all values are null. */
export const distinctRatio = (distinctCount: number, nonNull: number): number =>
  nonNull === 0 ? 0 : (distinctCount / nonNull);

/** True when a column is a single-column declared key or has at least 2 non-null values with all distinct. */
export const isColumnUnique = (keyLength: number, isKey: boolean, nonNull: number, distinctCount: number): boolean =>
  ((keyLength === 1) && isKey) || ((nonNull >= 2) && (distinctCount === nonNull));

/** Whether a value is an integer in `0..16` (the small dense domain heuristic for FK inference). */
export const isSmallDenseValue = (value: unknown): boolean =>
  (typeof (value) === "number" && Number.isFinite(value)) && Number.isInteger(value) && (value >= 0) && (value <= 16);

/** Whether a candidate self-referential FK edge should be skipped (same column, or non-self-ref column name). */
export const shouldSkipSelfRef = (sourceRelation: string, sourceColumn: string, targetRelation: string, targetColumn: string, selfRefHint: boolean): boolean =>
  (targetRelation === sourceRelation) && ((targetColumn === sourceColumn) || !(selfRefHint));

/** Fraction of distinct source values found in the target column, or `0` when either side is empty. */
export const containmentRatio = (matched: number, sourceCount: number, targetCount: number): number =>
  (sourceCount === 0) || (targetCount === 0) ? 0 : (matched / sourceCount);

/** Foreign-key inference confidence clamped to `[0, 1]`, with a 0.9 factor when the column does not name the target relation. */
export const fkConfidence = (containment: number, namedTarget: boolean): number =>
  Math.min(1, (containment * (namedTarget ? 1 : 0.9)));

/** Computes ontology search relevance score from exact/token hits across name, synonyms, columns, description, and certified status. */
export const scoreRelationParts = (exactName: boolean, nameHits: number, exactSynonym: boolean, synHits: number, colHits: number, descHits: number, certified: boolean): number => {
  const base = (exactName ? 12 : (nameHits * 5)) + (exactSynonym ? 10 : (synHits * 5)) + (colHits * 3) + (descHits * 2);
  if ((base > 0) && certified) {
    return base + 2;
  }
  return base;
};

/** Fraction of domain concepts covered by the ontology, or `1` when no concepts were requested. */
export const answerabilityCoverage = (coveredCount: number, totalCount: number): number =>
  totalCount === 0 ? 1 : (coveredCount / totalCount);

const FLIP_FILTER_OP_TABLE: Readonly<Record<string, "=" | "<" | "<=" | ">" | ">=">> = {
  "<": ">",
  "<=": ">=",
  ">": "<",
  ">=": "<=",
};

/** Reverses a comparison operator when swapping its left and right operands. */
export const flipFilterOp = (op: "=" | "<" | "<=" | ">" | ">="): "=" | "<" | "<=" | ">" | ">=" =>
  FLIP_FILTER_OP_TABLE[op] ?? "=";
