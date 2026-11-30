// Generated from specs/prolly-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified content-defined Prolly-tree chunk-bound clamping, boundary decision, and key-comparison kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampChunkBounds always enforces target >= 2 and 1 <= minChunk < target for all integers (proved: true, proof/valid?: true)
 * - [prove] shouldSplitChunk never splits below minChunk and always splits at or above 4 * target for all integers (proved: true, proof/valid?: true)
 * - [prove] compareKeys is reflexive and antisymmetric on string keys (proved: true, proof/valid?: true)
 */

export interface ChunkBounds {
  readonly minChunk: number;
  readonly target: number;
}

export const DEFAULT_TARGET_CHUNK: number = 32;

export const DEFAULT_MIN_CHUNK: number = 4;

export const MAX_CHUNK_MULTIPLIER: number = 4;

export const HASH_MOD: number = 2_147_483_647;

export const HASH_BASE: number = 48_271;

/** Clamps optional chunk-sizing parameters so `target >= 2` and `1 <= minChunk < target`. */
export const clampChunkBounds = (
  rawTarget: number,
  rawMin: number
): ChunkBounds => {
  const target = Math.max(2, rawTarget);
  const minChunk = Math.max(1, Math.min(target - 1, rawMin));
  return { minChunk, target };
};

/** History-independent chunk-boundary decision from chunk length, bounds, and key hash. */
export const shouldSplitChunk = (
  chunkLen: number,
  minChunk: number,
  target: number,
  keyHash: number
): boolean => {
  if (chunkLen < minChunk) {
    return false;
  }
  if (chunkLen >= target * MAX_CHUNK_MULTIPLIER) {
    return true;
  }
  return keyHash < Math.floor(HASH_MOD / target);
};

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
