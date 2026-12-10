// Generated from specs/ui/oracle-physics-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified 2D browser-physics geometry predicates (axis-aligned overlap, viewport overflow, container overflow, touch-target violation) for @lionlang/ui/oracle.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] boxesOverlap is symmetric (proved: true, proof/valid?: true)
 * - [prove] adjacent non-intersecting boxes never overlap (proved: true, proof/valid?: true)
 * - [prove] box contained inside [0, viewportWidth] never overflows with non-negative tolerance (proved: true, proof/valid?: true)
 * - [prove] disabled or hidden elements are never flagged as undersized interactive targets (proved: true, proof/valid?: true)
 * - [prove] positive-area identical boxes overlap, past-edge boxes overflow viewport/container, and small visible interactive targets are flagged (proved: true, proof/valid?: true)
 */

/** Returns true iff two axis-aligned rectangles strictly overlap with positive area (touching edges do not overlap). */
export const boxesOverlap = (ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): boolean =>
  (aw > 0) && (ah > 0) && (bw > 0) && (bh > 0) && (ax < (bx + bw)) && (bx < (ax + aw)) && (ay < (by + bh)) && (by < (ay + ah));

/** Returns true iff a visible box extends past [0, viewportWidth] beyond tolerancePx. */
export const boxOverflowsViewportX = (x: number, width: number, viewportWidth: number, tolerancePx: number): boolean =>
  (x < (0 - tolerancePx)) || ((x + width) > (viewportWidth + tolerancePx));

/** Returns true iff horizontal scrollWidth exceeds clientWidth by more than tolerancePx. */
export const elementOverflowsContainerX = (scrollWidth: number, clientWidth: number, tolerancePx: number): boolean =>
  (clientWidth > 0) && (scrollWidth > (clientWidth + tolerancePx));

/** Returns true iff a visible enabled interactive element is smaller than minTarget in width or height. */
export const isUndersizedInteractive = (visible: boolean, interactive: boolean, disabled: boolean, width: number, height: number, minTarget: number): boolean =>
  visible && interactive && !(disabled) && ((width < minTarget) || (height < minTarget));
