// Generated from specs/ui/circuit-layout-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified pure geometry, chamfered polygon, cubic wire, repetition bracket, and axis-lock matching kernel for Neural Circuit Diagrams in @lionlang/ui (re-exporting shared viewport primitives from viewport-kernel).
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] axisMatchesLock is false for empty lock and true for matching non-empty axis (proved: true, proof/valid?: true)
 * - [prove] chamferCutSize is always non-negative and never exceeds desired for non-negative desired (proved: true, proof/valid?: true)
 * - [prove] portBandLow and portBandHigh stay ordered inside [y, y + h] for all non-negative heights and arbitrary padding (proved: true, proof/valid?: true)
 * - [prove] portYPosition stays inside [y, y + h] for single-port, endpoints, and interior slots across all non-negative heights and arbitrary padding (proved: true, proof/valid?: true)
 */

import { boxContainsBox, clampNumber, computeFitScale } from "./viewport-kernel.ts";

export { boxContainsBox, clampNumber, computeFitScale } from "./viewport-kernel.ts";

/** Returns true iff lockedAxis is non-empty and matches wireAxis exactly. */
export const axisMatchesLock = (wireAxis: string, lockedAxis: string): boolean =>
  (lockedAxis !== "") && (wireAxis === lockedAxis);

/** Computes a safe chamfer cut size bounded to at most one-third of the box's smaller dimension. */
export const chamferCutSize = (w: number, h: number, desired: number): number => {
  const small = w < h ? w : h;
  const limit = small / 3;
  if (limit <= 0) {
    return 0;
  }
  return clampNumber(desired, 0, limit);
};

/** Computes the clamped lower port-band boundary y + clamp(pad, 0, max(0, h) / 2). */
export const portBandLow = (y: number, h: number, pad: number): number => {
  const safeH = h < 0 ? 0 : h;
  const effectivePad = clampNumber(pad, 0, (safeH / 2));
  return y + effectivePad;
};

/** Computes the clamped upper port-band boundary (y + max(0, h)) - clamp(pad, 0, max(0, h) / 2). */
export const portBandHigh = (y: number, h: number, pad: number): number => {
  const safeH = h < 0 ? 0 : h;
  const effectivePad = clampNumber(pad, 0, (safeH / 2));
  return (y + safeH) - effectivePad;
};

/** Distributes port index (0-based) evenly across total ports inside [y, y + h] with vertical padding, clamping padding and interior interpolation to prevent IEEE-754 overshoot. */
export const portYPosition = (y: number, h: number, index: number, total: number, pad: number): number => {
  const safeH = h < 0 ? 0 : h;
  const low = portBandLow(y, safeH, pad);
  const high = portBandHigh(y, safeH, pad);
  if (total <= 1) {
    return y + (safeH / 2);
  }
  if (index <= 0) {
    return low;
  }
  if (index >= (total - 1)) {
    return high;
  }
  return clampNumber((low + ((index * (high - low)) / (total - 1))), low, high);
};

/** Computes horizontal cubic Bezier handle offset for a wire spanning dx = x2 - x1. */
export const cubicWireControlOffset = (dx: number, minHandle: number, maxHandle: number): number => {
  const absDx = dx < 0 ? (0 - dx) : dx;
  return clampNumber((absDx * 0.45), minHandle, maxHandle);
};
