// Generated from specs/ui/circuit-layout-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure geometry, zoom clamping, chamfered polygon, cubic wire, repetition bracket, and axis-lock matching kernel for Neural Circuit Diagrams in @lionlang/ui.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampNumber always stays within [minVal, maxVal] whenever minVal <= maxVal (proved: true, proof/valid?: true)
 * - [prove] axisMatchesLock is false for empty lock and true for matching non-empty axis (proved: true, proof/valid?: true)
 * - [prove] boxContainsBox is reflexive for all non-negative dimensions (proved: true, proof/valid?: true)
 * - [prove] chamferCutSize is always non-negative and never exceeds desired for non-negative desired (proved: true, proof/valid?: true)
 */

/** Clamps value into the inclusive interval [minVal, maxVal]. */
export const clampNumber = (value: number, minVal: number, maxVal: number): number => {
  if (value < minVal) {
    return minVal;
  }
  if (value > maxVal) {
    return maxVal;
  }
  return value;
};

/** Computes a clamped zoom scale fitting content (contentW x contentH) inside viewport (viewW x viewH) with padding. */
export const computeFitScale = (contentW: number, contentH: number, viewW: number, viewH: number, minScale: number, maxScale: number): number => {
  if ((contentW <= 0) || (contentH <= 0) || (viewW <= 0) || (viewH <= 0)) {
    return minScale;
  }
  const sx = viewW / contentW;
  const sy = viewH / contentH;
  const raw = sx < sy ? sx : sy;
  return clampNumber(raw, minScale, maxScale);
};

/** Returns true iff lockedAxis is non-empty and matches wireAxis exactly. */
export const axisMatchesLock = (wireAxis: string, lockedAxis: string): boolean =>
  (lockedAxis !== "") && (wireAxis === lockedAxis);

/** Returns true iff outer box (ox, oy, ow, oh) fully encloses inner box (ix, iy, iw, ih). */
export const boxContainsBox = (ox: number, oy: number, ow: number, oh: number, ix: number, iy: number, iw: number, ih: number): boolean =>
  (ox <= ix) && (oy <= iy) && ((ix + iw) <= (ox + ow)) && ((iy + ih) <= (oy + oh));

/** Returns true iff two axis-aligned boxes strictly overlap in both X and Y. */
export const boxesOverlap = (ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): boolean =>
  (ax < (bx + bw)) && (bx < (ax + aw)) && (ay < (by + bh)) && (by < (ay + ah));

/** Computes a safe chamfer cut size bounded to at most one-third of the box's smaller dimension. */
export const chamferCutSize = (w: number, h: number, desired: number): number => {
  const small = w < h ? w : h;
  const limit = small / 3;
  if (limit <= 0) {
    return 0;
  }
  return clampNumber(desired, 0, limit);
};

/** Distributes port index (0-based) evenly across total ports inside [y, y + h] with vertical padding. */
export const portYPosition = (y: number, h: number, index: number, total: number, pad: number): number => {
  if (total <= 1) {
    return y + (h / 2);
  }
  const usable = h - (2 * pad);
  const span = usable < 0 ? 0 : usable;
  const step = span / (total - 1);
  return (y + pad) + (index * step);
};

/** Computes horizontal cubic Bezier handle offset for a wire spanning dx = x2 - x1. */
export const cubicWireControlOffset = (dx: number, minHandle: number, maxHandle: number): number => {
  const absDx = dx < 0 ? (0 - dx) : dx;
  return clampNumber((absDx * 0.45), minHandle, maxHandle);
};
