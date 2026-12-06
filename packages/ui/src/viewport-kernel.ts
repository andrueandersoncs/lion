// Generated from specs/ui/viewport-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Single-source formally verified pure 2D pan/zoom camera, coordinate transform, fit-to-bounds, and bounding-box geometry kernel shared by @lionlang/ui, @lionlang/rex, and @lionlang/repl.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampNumber always stays within [minVal, maxVal] whenever minVal <= maxVal (proved: true, proof/valid?: true)
 * - [prove] clampZoom always stays within [minZoom, maxZoom] whenever minZoom <= maxZoom (proved: true, proof/valid?: true)
 * - [prove] screenToWorldCoord is the exact inverse of worldToScreenCoord at positive scale (proved: true, proof/valid?: true)
 * - [prove] zoomPanAroundAnchor preserves pan when zoom is unchanged (proved: true, proof/valid?: true)
 * - [prove] rectsIntersect and boxContainsBox are reflexive for all non-negative boxes (proved: true, proof/valid?: true)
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

/** Clamps a viewport zoom scale into [minZoom, maxZoom]. */
export const clampZoom = (zoom: number, minZoom: number, maxZoom: number): number =>
  clampNumber(zoom, minZoom, maxZoom);

/** Computes a clamped zoom scale fitting content (contentW x contentH) inside viewport (viewW x viewH). */
export const computeFitScale = (contentW: number, contentH: number, viewW: number, viewH: number, minScale: number, maxScale: number): number => {
  if ((contentW <= 0) || (contentH <= 0) || (viewW <= 0) || (viewH <= 0)) {
    return minScale;
  }
  const sx = viewW / contentW;
  const sy = viewH / contentH;
  const raw = sx < sy ? sx : sy;
  return clampNumber(raw, minScale, maxScale);
};

/** Maps a 1D world coordinate to screen space given pan offset and zoom scale. */
export const worldToScreenCoord = (world: number, pan: number, zoom: number): number =>
  (world * zoom) + pan;

/** Maps a 1D screen coordinate back to world space given pan offset and positive zoom scale. */
export const screenToWorldCoord = (screen: number, pan: number, zoom: number): number =>
  zoom <= 0 ? (screen - pan) : ((screen - pan) / zoom);

/** Computes the new pan offset after changing zoom from currentZoom to nextZoom so that screen coordinate anchor maps to the exact same world point. */
export const zoomPanAroundAnchor = (pan: number, currentZoom: number, nextZoom: number, anchor: number): number =>
  currentZoom <= 0 ? pan : (anchor - ((anchor - pan) * (nextZoom / currentZoom)));

/** Computes the pan offset that centers content of size contentSize at scale zoom inside viewSize. */
export const computeCenteredPan = (contentSize: number, viewSize: number, zoom: number): number =>
  (viewSize - (contentSize * zoom)) / 2;

/** Exact axis-aligned bounding-box intersection check for canvas marquee selection and visibility culling. */
export const rectsIntersect = (ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): boolean =>
  (ax <= (bx + bw)) && ((ax + aw) >= bx) && (ay <= (by + bh)) && ((ay + ah) >= by);

/** Returns true iff outer box (ox, oy, ow, oh) fully encloses inner box (ix, iy, iw, ih). */
export const boxContainsBox = (ox: number, oy: number, ow: number, oh: number, ix: number, iy: number, iw: number, ih: number): boolean =>
  (ox <= ix) && (oy <= iy) && ((ix + iw) <= (ox + ow)) && ((iy + ih) <= (oy + oh));
