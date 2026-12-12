// Generated from specs/ui/graph-layout-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for zero-movement Before/After graph diff scrubbing, external-node bundling threshold, nested group header clearance, bounding-box disjointness, viewport containment, and SVG strokeDashoffset edge draw-in.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] boxInsideViewport agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] boxesDisjoint agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] diffEdgeStrokeDashoffset agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] diffChangeRank agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampDiffProgress always returns a value inside [0, 1] (proved: true, proof/valid?: true)
 * - [prove] shouldBundleExternalCount is true whenever threshold >= 2 and count >= threshold (proved: true, proof/valid?: true)
 * - [prove] shouldBundleExternalCount is false whenever count < threshold (proved: true, proof/valid?: true)
 * - [prove] diffNodeOpacity matches Before/After endpoints for add, del, and same (proved: true, proof/valid?: true)
 * - [prove] diffNodeOpacity for unchanged ('same') nodes is strictly 1 across all progress values (proved: true, proof/valid?: true)
 * - [prove] diffEdgeStrokeDashoffset is zero at After (progress = 1) and for unchanged edges (proved: true, proof/valid?: true)
 * - [prove] computeNestedGroupHeaderPad guarantees every parent header band strictly clears its child group top edge for arbitrary nesting depth (proved: true, proof/valid?: true)
 * - [prove] boxesDisjoint is symmetric for all bounding boxes (proved: true, proof/valid?: true)
 * - [prove] boxesDisjoint is guaranteed whenever box A lies strictly above box B (proved: true, proof/valid?: true)
 * - [prove] boxInsideViewport rejects any box extending past negative or viewport edges (proved: true, proof/valid?: true)
 */

export const EXTERNAL_BUNDLE_THRESHOLD: number = 3;

export const GROUP_HEADER_HEIGHT: number = 24;

/** Clamps diff scrubber progress into the inclusive unit interval [0, 1]. */
export const clampDiffProgress = (progress: number): number => {
  if (progress < 0) {
    return 0;
  }
  if (progress > 1) {
    return 1;
  }
  return progress;
};

/** Returns true iff count of identically connected external leaf nodes meets a valid bundling threshold (>= 2). */
export const shouldBundleExternalCount = (count: number, threshold: number): boolean =>
  (threshold >= 2) && (count >= threshold);

/** Computes deterministic node opacity at scrubber progress t in [0, 1] without moving layout positions. */
export const diffNodeOpacity = (ch: string, progress: number): number => {
  const t = clampDiffProgress(progress);
  if (ch === "add") {
    return t;
  }
  if (ch === "del") {
    return 1 - t;
  }
  return 1;
};

/** Computes SVG strokeDashoffset for smooth draw-in of added edges during Before->After scrubbing. */
export const diffEdgeStrokeDashoffset = (ch: string, pathLength: number, progress: number): number => {
  const t = clampDiffProgress(progress);
  if ((ch === "add") && (pathLength > 0)) {
    return pathLength * (1 - t);
  }
  return 0;
};

const DIFF_CHANGE_RANK_TABLE: Readonly<Record<string, number>> = {
  "add": 2,
  "del": 3,
  "mod": 1,
  "same": 0,
};

/** Returns deterministic ordering rank for diff status words. */
export const diffChangeRank = (ch: string): number =>
  DIFF_CHANGE_RANK_TABLE[ch] ?? 4;

/** Computes top header padding for a group at nesting depth within a subtree of maxSubtreeDepth so parent headers strictly clear every child group box. */
export const computeNestedGroupHeaderPad = (depth: number, maxSubtreeDepth: number): number =>
  maxSubtreeDepth > depth ? ((GROUP_HEADER_HEIGHT + 4) + ((maxSubtreeDepth - depth) * 28)) : (GROUP_HEADER_HEIGHT + 4);

/** Returns true iff two axis-aligned boxes (ax,ay,aw,ah) and (bx,by,bw,bh) do not strictly overlap. */
export const boxesDisjoint = (ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number): boolean =>
  ((ax + aw) <= bx) || ((bx + bw) <= ax) || ((ay + ah) <= by) || ((by + bh) <= ay);

/** Returns true iff box (x, y, w, h) lies completely inside viewport [0, vw] x [0, vh]. */
export const boxInsideViewport = (x: number, y: number, w: number, h: number, vw: number, vh: number): boolean =>
  (x >= 0) && (y >= 0) && ((x + w) <= vw) && ((y + h) <= vh);
