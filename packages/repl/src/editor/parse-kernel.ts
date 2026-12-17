/**
 * Pure JSON pointer node-ID formatting, diagnostic range bounds, and search-match tier ranking for @lionlang/repl.
 */

/** Maps a semantic node pointer to its canonical editor node ID ('$' for root empty pointer, otherwise the pointer). */
export const formatNodeIdFromPointer = (pointer: string): string =>
  pointer === "" ? "$" : pointer;

/** Computes non-empty diagnostic highlight end offset from start offset and parser error length (always >= offset + 1). */
export const diagnosticRangeEnd = (offset: number, length: number): number =>
  offset + (length > 1 ? length : 1);

/** Ranks a search match by match specificity (3 = exact label, 2 = label prefix, 1 = substring, 0 = none). */
export const searchMatchScore = (exactLabel: boolean, prefixLabel: boolean, includesText: boolean): number => {
  if (exactLabel) {
    return 3;
  }
  if (prefixLabel) {
    return 2;
  }
  if (includesText) {
    return 1;
  }
  return 0;
};
