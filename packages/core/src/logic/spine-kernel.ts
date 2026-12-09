// Generated from specs/spine-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Verified DBSP Z-set spine weight algebra, LSM flush/compaction threshold bounds, columnar block codec gating/delta math, and semi-join pushdown probe budget kernel.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] Z-set weight cancellation, retraction non-positivity, and live-weight non-negativity hold for all integers w, d (proved: true, proof/valid?: true)
 * - [prove] LSM configuration clamps enforce lower bounds (1, 2, 1) and are idempotent for all integers m, c, b (proved: true, proof/valid?: true)
 * - [prove] Pushdown probe budget preserves single-candidate bounds and flush/compaction triggers are monotone (proved: true, proof/valid?: true)
 * - [prove] zoneMayOverlap and zoneContainsPoint never produce false negatives for any shared integer witness (proved: true, proof/valid?: true)
 * - [prove] Columnar block threshold clamp, row-count monotonicity, and strict non-expansion hold for all integers (proved: true, proof/valid?: true)
 * - [prove] Columnar delta encode/decode forms an exact bijection and RLE/dict predicates reject all-unique columns (proved: true, proof/valid?: true)
 * - [prove] Header-only tagsOf pigeonhole classification has zero false positives and zero false negatives across deduplicated Z-set layers (proved: true, proof/valid?: true)
 * - [prove] UTF-16 0xFFFF-safe hiBound decision preserves upper-bound soundness and strict monotonicity across all ordered pairs (Wave-4 Bug #21 fix) (proved: true, proof/valid?: true)
 */

export type TagStatus = "active" | "inactive" | "open";

/** Version tag for legacy row-JSON Prolly blocks (v1). */
export const LEGACY_BLOCK_VERSION = 1;

/** Version tag for column-transposed dictionary/RLE/delta + deflate-raw Prolly blocks (v2). */
export const COLUMNAR_BLOCK_VERSION = 2;

/** Default minimum leaf entry count before v2 columnar block encoding activates. */
export const DEFAULT_COLUMNAR_ROW_THRESHOLD = 64;

/** Maximum UTF-16 code unit (U+FFFF = 65535) used for monotonic truncated upper string bounds. */
export const UTF16_MAX_CHAR = 65_535;

/** Default prefix length in UTF-16 code units for truncated run string bounds. */
export const DEFAULT_STRING_BOUND_CHARS = 32;

/** Clamps the LSM memtable flush limit to at least 1 entry. */
export const clampMemtableLimit = (limit: number): number =>
  Math.max(1, limit);

/** Clamps the LSM tiered compaction run-count threshold to at least 2 runs. */
export const clampCompactionThreshold = (threshold: number): number =>
  Math.max(2, threshold);

/** Clamps the LRU block cache capacity to at least 1 block. */
export const clampMaxCachedBlocks = (blocks: number): number =>
  Math.max(1, blocks);

/** Accumulates a signed Z-set weight delta onto a tuple's current weight. */
export const zsetWeightStep = (current: number, delta: number): number =>
  current + delta;

/** Converts a retraction weight into a non-positive Z-set delta (`-|weight|`). */
export const retractWeightDelta = (weight: number): number =>
  0 - Math.abs(weight);

/** Floors a summed Z-set weight at 0 so tombstoned tuples report 0 live multiplicity. */
export const clampLiveWeight = (total: number): number =>
  Math.max(0, total);

/** True when the resident memtable size has reached or exceeded the flush limit. */
export const shouldFlushMemtable = (memtableSize: number, limit: number): boolean =>
  memtableSize >= limit;

/** True when the SST run count has reached or exceeded the compaction threshold. */
export const shouldCompactRuns = (runCount: number, threshold: number): boolean =>
  runCount >= threshold;

/** True when expanding `currentProbes` by `candidates` stays within `maxProbes`. */
export const probeBudgetFits = (currentProbes: number, candidates: number, maxProbes: number): boolean =>
  (currentProbes * candidates) <= maxProbes;

/** True when a run's numeric min/max zone `[zoneMin, zoneMax]` can overlap query interval `[queryMin, queryMax]`. */
export const zoneMayOverlap = (zoneMin: number, zoneMax: number, queryMin: number, queryMax: number): boolean =>
  (zoneMin <= queryMax) && (queryMin <= zoneMax);

/** True when a numeric point `value` lies within a run's `[zoneMin, zoneMax]` zone map. */
export const zoneContainsPoint = (zoneMin: number, zoneMax: number, value: number): boolean =>
  zoneMayOverlap(zoneMin, zoneMax, value, value);

/** Clamps the minimum row count required for v2 columnar block encoding to at least 1. */
export const clampColumnarRowThreshold = (minRows: number): number =>
  Math.max(1, minRows);

/** True when a leaf block has at least `clampColumnarRowThreshold(minRows)` entries to justify v2 columnar encoding. */
export const shouldUseColumnarBlock = (rowCount: number, minRows: number): boolean =>
  rowCount >= clampColumnarRowThreshold(minRows);

/** True strictly when encoded v2 block bytes are smaller than raw v1 JSON bytes, guaranteeing non-expansion on high-entropy blocks. */
export const shouldAcceptCompressedBytes = (compressedBytes: number, rawBytes: number): boolean =>
  compressedBytes < rawBytes;

/** Encodes an integer column element as its exact difference from the preceding value. */
export const deltaStepEncode = (prev: number, curr: number): number =>
  curr - prev;

/** Reconstructs an integer column element from the preceding value and its stored delta. */
export const deltaStepDecode = (prev: number, delta: number): number =>
  prev + delta;

/** True when run-length encoding reduces cardinality by at least 2x (`0 < runCount && runCount * 2 <= rowCount`). */
export const isRleWorthwhile = (runCount: number, rowCount: number): boolean =>
  (runCount > 0) && ((runCount * 2) <= rowCount);

/** True when dictionary encoding reduces cardinality by at least 2x (`0 < distinctCount && distinctCount * 2 <= rowCount`). */
export const isDictWorthwhile = (distinctCount: number, rowCount: number): boolean =>
  (distinctCount > 0) && ((distinctCount * 2) <= rowCount);

/** Clamps the UTF-16 string bound truncation prefix length to at least 1 code unit. */
export const clampStringBoundChars = (maxChars: number): number =>
  Math.max(1, maxChars);

/** True when `hiBound` must retain the full string (`strLen <= maxChars || charAtN === 0xFFFF`) to preserve UTF-16 monotonicity (Wave-4 Bug #21 fix). */
export const shouldKeepFullHiBound = (strLen: number, maxChars: number, charAtN: number): boolean =>
  (strLen <= maxChars) || (charAtN === UTF16_MAX_CHAR);

/** Pigeonhole soundness predicate: true when a deduplicated layer's asserted count strictly exceeds all other layers' combined retractions (`asserted > 0 && asserted > otherRetracted`). */
export const isDominantTagLayer = (asserted: number, otherRetracted: number): boolean =>
  (asserted > 0) && (asserted > otherRetracted);

/** Classifies a column value tag from header-only layer summaries as `active`, `open`, or `inactive`. */
export const classifyTagStatus = (hasDominant: boolean, hasAnyAsserted: boolean): TagStatus => {
  if (hasDominant) {
    return "active";
  }
  if (hasAnyAsserted) {
    return "open";
  }
  return "inactive";
};
