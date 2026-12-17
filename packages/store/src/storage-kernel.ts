/**
 * Verified pure byte-range clamping helpers for Lion storage adapters.
 *
 * Guarantees:
 * - `clampByteRangeStart(size, start)` always stays within `[0, size]` for every non-negative `size`.
 * - `clampByteRangeEnd(size, lo, hasEnd, end)` always stays within `[lo, size]` whenever `0 <= lo <= size`.
 */

/** Clamps an integer byte-range start offset (supporting negative suffix offsets) into `[0, size]`. */
export const clampByteRangeStart = (size: number, start: number): number => {
  if (start < 0) {
    if (size + start < 0) {
      return 0;
    }
    return size + start;
  }
  if (start > size) {
    return size;
  }
  return start;
};

/** Clamps an optional integer byte-range end offset into `[lo, size]`. */
export const clampByteRangeEnd = (
  size: number,
  lo: number,
  hasEnd: boolean,
  end: number
): number => {
  if (!hasEnd) {
    return size;
  }
  if (end < lo) {
    return lo;
  }
  if (end > size) {
    return size;
  }
  return end;
};
