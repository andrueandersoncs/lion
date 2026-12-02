// Generated from specs/edit-distance-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified bounded Levenshtein edit distance, length-pruning cutoff, and deterministic nearest-name selection kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] exceedsEditLimit is symmetric and false for equal lengths, and bareSuggestionMaxEdits is bounded in [1, 2] and monotone (proved: true, proof/valid?: true)
 * - [prove] editCellCost obeys match <= mismatch <= match + 1 and is bounded above by all three transition costs for all integers (proved: true, proof/valid?: true)
 * - [prove] editDistance satisfies identity, symmetry, pruning cutoff, and nearestNameInSorted deterministic selection (proved: true, proof/valid?: true)
 * - [prove] nearestCrossModuleName matches normalized cross-module suffixes and rejects unrelated names (proved: true, proof/valid?: true)
 */

/** Maximum edit distance allowed for bare call-head spelling suggestions (`2` for names of length >= 5, `1` otherwise). */
export const bareSuggestionMaxEdits = (nameLength: number): number =>
  nameLength >= 5 ? 2 : 1;

/** True when the string-length difference alone guarantees edit distance strictly exceeds `limit`. */
export const exceedsEditLimit = (lenA: number, lenB: number, limit: number): boolean =>
  Math.abs((lenA - lenB)) > limit;

/** Single Wagner-Fischer dynamic-programming transition cost from diagonal, upper, and left neighbors. */
export const editCellCost = (diag: number, up: number, left: number, sameChar: boolean): number =>
  Math.min((diag + (sameChar ? 0 : 1)), (up + 1), (left + 1));

/** Builds the initial Wagner-Fischer row `[0, 1, ..., len]`. */
const initDistanceRow = (len: number, __init_idx: number, __init_acc: readonly number[]): readonly number[] => {
  let idx = __init_idx;
  let acc = __init_acc;
  while (true) {
    if (idx > len) {
      return acc;
    }
    [idx, acc] = [idx + 1, [...(acc), idx]];
  }
};

/** Computes one row of the Wagner-Fischer table for character `aChar` against `b`. */
const editRowStep = (aChar: string, b: string, bLen: number, prevRow: readonly number[], __init_j: number, __init_leftCost: number, __init_acc: readonly number[]): readonly number[] => {
  let j = __init_j;
  let leftCost = __init_leftCost;
  let acc = __init_acc;
  while (true) {
    if (j > bLen) {
      return acc;
    }
    const bChar = (b).slice((j - 1), j);
    const cost = editCellCost(((prevRow).at((j - 1)) ?? 0), ((prevRow).at(j) ?? 0), leftCost, (aChar === bChar));
    [j, leftCost, acc] = [j + 1, cost, [...(acc), cost]];
  }
};

/** Iterates rows `1..aLen` of the Wagner-Fischer DP table. */
const editDistanceLoop = (a: string, aLen: number, b: string, bLen: number, __init_prevRow: readonly number[], __init_i: number, limit: number): number => {
  let prevRow = __init_prevRow;
  let i = __init_i;
  while (true) {
    if (i > aLen) {
      return (prevRow).at(bLen) ?? (limit + 1);
    }
    const aChar = (a).slice((i - 1), i);
    const nextRow = editRowStep(aChar, b, bLen, prevRow, 1, i, [i]);
    [prevRow, i] = [nextRow, i + 1];
  }
};

/** Levenshtein edit distance between `a` and `b`, returning `limit + 1` early when `|len(a) - len(b)| > limit`. */
export const editDistance = (a: string, b: string, limit: number): number => {
  const aLen = (a).length;
  const bLen = (b).length;
  if (exceedsEditLimit(aLen, bLen, limit)) {
    return limit + 1;
  }
  return editDistanceLoop(a, aLen, b, bLen, initDistanceRow(bLen, 0, []), 1, limit);
};

/** Tail-recursively finds the earliest closest candidate within `fewest - 1` edits. */
const nearestNameLoop = (name: string, candidates: readonly string[], __init_idx: number, maxEdits: number, __init_best: string | null, __init_fewest: number): string | null => {
  let idx = __init_idx;
  let best = __init_best;
  let fewest = __init_fewest;
  while (true) {
    if (idx >= (candidates).length) {
      return best;
    }
    const cand = (candidates).at(idx) ?? "";
    const edits = editDistance(name, cand, maxEdits);
    if (edits < fewest) {
      [idx, best, fewest] = [idx + 1, cand, edits];
      continue;
    }
    idx += 1;
  }
};

/** Selects the closest name in a pre-sorted candidate list within `maxEdits`, or null if none is close. */
export const nearestNameInSorted = (name: string, sortedCandidates: readonly string[], maxEdits: number): string | null =>
  nearestNameLoop(name, sortedCandidates, 0, maxEdits, null, (maxEdits + 1));

/** Normalizes a symbol suffix by lowercasing and stripping hyphens, underscores, and question marks. */
const normalizeSymbolPart = (s: string): string =>
  ((((s).toLowerCase()).replaceAll("-", "")).replaceAll("_", "")).replaceAll("?", "");

/** Returns the part of a namespaced symbol after the first `/`, or `""` if there is no slash. */
const symbolSuffix = (name: string): string => {
  const slash = (name).indexOf("/");
  if (slash < 0) {
    return "";
  }
  return (name).slice((slash + 1), (name).length);
};

/** Tail-recursive scan finding the first sorted candidate whose normalized suffix exactly matches `target`. */
const nearestCrossModuleLoop = (target: string, candidates: readonly string[], __init_idx: number): string | null => {
  let idx = __init_idx;
  while (true) {
    if (idx >= (candidates).length) {
      return null;
    }
    const cand = (candidates).at(idx) ?? "";
    const candNorm = normalizeSymbolPart(symbolSuffix(cand));
    if (candNorm === target) {
      return cand;
    }
    idx += 1;
  }
};

/** Finds the first sorted namespaced candidate in another module whose normalized suffix (length >= 3) exactly matches `name`'s suffix, returning `null` otherwise. */
export const nearestCrossModuleName = (name: string, candidates: readonly string[]): string | null => {
  const norm = normalizeSymbolPart(symbolSuffix(name));
  if ((norm).length < 3) {
    return null;
  }
  return nearestCrossModuleLoop(norm, candidates, 0);
};
