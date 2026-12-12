// Generated from specs/query-options-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified option-count, assertion-mode, and relation-key validation kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] isNonNegativeInt agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] validateKeyColumns agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] useTopKSelection agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] isNonNegativeInt accepts all integers n >= 0 and rejects all integers n < 0 (proved: true, proof/valid?: true)
 * - [prove] isValidAssert accepts null, some, none and rejects other values (proved: true, proof/valid?: true)
 * - [prove] validateKeyColumns rejects empty, unknown, and duplicate keys and accepts valid unique subsets (proved: true, proof/valid?: true)
 * - [prove] useTopKSelection holds only when 0 < end < total (proved: true, proof/valid?: true)
 */

export interface KeyValidationResult {
  readonly column?: string;
  readonly kind: "empty" | "ok" | "repeated" | "unknown";
}

/** Whether a value is a whole number of at least 0. */
export const isNonNegativeInt = (value: unknown): value is number =>
  (typeof (value) === "number" && Number.isFinite(value)) && Number.isInteger(value) && ((value as unknown as number) >= 0);

/** Whether a form `assert` option is absent, `"some"`, or `"none"`. */
export const isValidAssert = (value: unknown): boolean =>
  (value === undefined) || (value === "some") || (value === "none");

/** Tail-recursively finds the first repeated name in `names`. */
const repeatedInLoop = (names: readonly string[], __init_idx: number): string | undefined => {
  let idx = __init_idx;
  while (true) {
    if (idx >= (names).length) {
      return undefined;
    }
    const name = (names).at(idx) ?? "";
    if (((names as unknown as readonly unknown[])).indexOf(name) !== idx) {
      return ((name) as unknown as string | undefined);
    }
    idx += 1;
  }
};

/** The first name a list repeats, or undefined if all names are distinct. */
export const repeatedIn = (names: readonly string[]): string | undefined =>
  repeatedInLoop(names, 0);

/** Validates that a relation key is non-empty, references declared columns, and repeats none. */
export const validateKeyColumns = (columns: readonly string[], key: readonly string[]): KeyValidationResult => {
  if ((key).length === 0) {
    return (({ "kind": "empty" }) as unknown as KeyValidationResult);
  }
  const unknownCol = (key).find(((col: unknown) => !(((columns as unknown as readonly unknown[])).includes(col)))) ?? undefined;
  if (unknownCol !== undefined) {
    return (({ "column": unknownCol, "kind": "unknown" }) as unknown as KeyValidationResult);
  }
  const dup = repeatedIn(key);
  if (dup !== undefined) {
    return (({ "column": dup, "kind": "repeated" }) as unknown as KeyValidationResult);
  }
  return (({ "kind": "ok" }) as unknown as KeyValidationResult);
};

/** Whether bounded top-K max-heap selection beats full sort for selecting `end` rows out of `total`. */
export const useTopKSelection = (total: number, end: number): boolean =>
  (end > 0) && (((end * 2) as unknown as number) < total);
