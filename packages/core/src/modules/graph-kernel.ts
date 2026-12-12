// Generated from specs/graph-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified binary-heap indexing, cyclic SCC characterization, deterministic route comparison, and PageRank base-mass conservation kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] prefersRoute agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] roundMicro agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] Binary heap parent/child bijection and strict sift-up descent hold for all non-negative integers i and at >= 1 (proved: true, proof/valid?: true)
 * - [prove] isCyclicScc characterizes cyclic SCCs exactly and prefersRoute is irreflexive and strictly asymmetric (proved: true, proof/valid?: true)
 * - [prove] PageRank base mass is non-negative and conserves total teleport + dangling mass (1 - d + d * m) for damping = 0.85 (proved: true, proof/valid?: true)
 */

/** Parent index of node `at >= 1` in a 0-indexed binary heap. */
export const heapParent = (at: number): number =>
  Math.floor(((at - 1) / 2));

/** Left child index of node `at` in a 0-indexed binary heap. */
export const heapLeft = (at: number): number =>
  (at * 2) + 1;

/** Right child index of node `at` in a 0-indexed binary heap. */
export const heapRight = (at: number): number =>
  (at * 2) + 2;

/** True when a strongly connected component contains a directed cycle (size > 1, or size === 1 with a self-loop). */
export const isCyclicScc = (memberCount: number, hasSelfLoop: boolean): boolean =>
  (memberCount > 1) || ((memberCount === 1) && hasSelfLoop);

/** Deterministic tie-breaking comparator for shortest-path routes: lower cost wins, ties go to smaller path. */
export const prefersRoute = (costOrder: number, tieOrder: number): boolean =>
  (costOrder < 0) || ((costOrder === 0) && (tieOrder < 0));

/** Uniform per-node PageRank teleport plus dangling-node mass `(1 - damping + damping * dangling) / count`. */
export const pageRankBaseMass = (damping: number, dangling: number, count: number): number =>
  ((1 - damping) + (damping * dangling)) / count;

/** Rounds a number to 6 decimal places (`Math.round(value * 1_000_000) / 1_000_000`). */
export const roundMicro = (value: number): number =>
  Math.round((value * 1_000_000)) / 1_000_000;
