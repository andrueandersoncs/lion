// Generated from specs/ui/graph-layout-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure kernel for zero-movement Before/After graph diff scrubbing, external-node bundling threshold, and SVG strokeDashoffset edge draw-in.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampDiffProgress always returns a value inside [0, 1] (proved: true, proof/valid?: true)
 * - [prove] shouldBundleExternalCount is true whenever threshold >= 2 and count >= threshold (proved: true, proof/valid?: true)
 * - [prove] shouldBundleExternalCount is false whenever count < threshold (proved: true, proof/valid?: true)
 * - [prove] diffNodeOpacity matches Before/After endpoints for add, del, and same (proved: true, proof/valid?: true)
 * - [prove] diffNodeOpacity for unchanged ('same') nodes is strictly 1 across all progress values (proved: true, proof/valid?: true)
 * - [prove] diffEdgeStrokeDashoffset is zero at After (progress = 1) and for unchanged edges (proved: true, proof/valid?: true)
 */

export const EXTERNAL_BUNDLE_THRESHOLD: number = 3;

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
