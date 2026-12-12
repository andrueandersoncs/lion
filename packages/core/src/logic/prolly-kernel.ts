// Generated from specs/prolly-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified content-defined Prolly-tree chunk-bound clamping, boundary decision, and key-comparison kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampChunkBounds agrees with its boundary and decision cases (proved: true, proof/valid?: true)
 * - [prove] clampChunkBounds always enforces target >= 2 and 1 <= minChunk < target for all integers (proved: true, proof/valid?: true)
 * - [prove] shouldSplitChunk never splits below minChunk and always splits at or above 4 * target for all integers (proved: true, proof/valid?: true)
 * - [prove] compareKeys is reflexive and antisymmetric on string keys (proved: true, proof/valid?: true)
 * - [prove] clampWarmBudget stays in [0, cacheMaxBlocks], caps at 80% for cache >= 5, and honors smaller budgets (proved: true, proof/valid?: true)
 * - [prove] shouldWarmDepth excludes leaves in interior mode, includes leaves iff includeLeaves is true, respects maxLevels, and stays within [0, treeHeight) (proved: true, proof/valid?: true)
 * - [prove] isChildFullyInRange exhaustively satisfies all 16 boolean combinations of active lower and upper bounds (proved: true, proof/valid?: true)
 */

export interface ChunkBounds {
  readonly minChunk: number;
  readonly target: number;
}

export const DEFAULT_TARGET_CHUNK: number = 32;

export const DEFAULT_MIN_CHUNK: number = 4;

const MAX_CHUNK_MULTIPLIER: number = 4;

export const HASH_MOD: number = 2_147_483_647;

export const HASH_BASE: number = 48_271;

/** Clamps optional chunk-sizing parameters so `target >= 2` and `1 <= minChunk < target`. */
export const clampChunkBounds = (rawTarget: number, rawMin: number): ChunkBounds => {
  const target = Math.max(2, rawTarget);
  const minChunk = Math.max(1, Math.min((target - 1), rawMin));
  return { minChunk, target };
};

/** History-independent chunk-boundary decision from chunk length, bounds, and key hash. */
export const shouldSplitChunk = (chunkLen: number, minChunk: number, target: number, keyHash: number): boolean =>
  !(chunkLen < minChunk) && ((chunkLen >= (target * MAX_CHUNK_MULTIPLIER)) || (keyHash < Math.floor((HASH_MOD / target))));

/** Lexicographic total order (-1, 0, +1) on Prolly tree string keys. */
export const compareKeys = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
};

/** Clamps a Prolly BFS warming block budget to `[0, max(1, floor(cacheMaxBlocks * 4 / 5))]` when `cacheMaxBlocks > 0` (preventing warming from thrashing >80% of the block cache). */
export const clampWarmBudget = (rawBudget: number, cacheMaxBlocks: number): number =>
  (rawBudget <= 0) || (cacheMaxBlocks <= 0) ? 0 : Math.min(rawBudget, Math.max(1, Math.floor(((cacheMaxBlocks * 4) / 5))));

/** Whether Prolly BFS warming should fetch blocks at `levelFromRoot` (`0` = root, `treeHeight - 1` = leaves) given `includeLeaves` and `maxLevels`. */
export const shouldWarmDepth = (levelFromRoot: number, treeHeight: number, includeLeaves: boolean, maxLevels: number): boolean =>
  (levelFromRoot >= 0) && (levelFromRoot < treeHeight) && (levelFromRoot < maxLevels) && (includeLeaves || (levelFromRoot < (treeHeight - 1)));

/** Whether a Prolly internal child subtree is completely enclosed by a range query so `countProllyRange` can add `child.count` in O(1) without reading the block. */
export const isChildFullyInRange = (hasLower: boolean, childMinGeLower: boolean, hasUpper: boolean, childMaxLtUpper: boolean): boolean =>
  (!(hasLower) || childMinGeLower) && (!(hasUpper) || childMaxLtUpper);
