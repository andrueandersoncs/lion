// Generated from specs/cli/storage-kernel.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Formally verified pure byte-range clamping, disk-cache budget/eviction/prewarm gating, aligned block slice bounds, and fail-closed S3 CAS probe kernel for @lionlang/cli storage adapters.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 * - [prove] clampByteRangeStart always stays within [0, size] for every non-negative size (proved: true, proof/valid?: true)
 * - [prove] clampByteRangeEnd always stays within [lo, size] whenever 0 <= lo <= size (proved: true, proof/valid?: true)
 * - [prove] clampStorageDiskCacheMaxBytes is always at least 1024 and idempotent (proved: true, proof/valid?: true)
 * - [prove] clampRangeBlockBytes is always at least 64 and idempotent (proved: true, proof/valid?: true)
 * - [prove] canPrewarmEntry never allows bytesLoaded + dataLen to exceed budgetBytes (proved: true, proof/valid?: true)
 * - [prove] clampBlockSliceStart is non-negative and clampBlockSliceEnd never exceeds blockLen (proved: true, proof/valid?: true)
 * - [prove] shouldProbeS3Cas never probes replicas, non-S3 stores, or skipped probes (proved: true, proof/valid?: true)
 * - [prove] isS3CasProbeAccepted fails closed when probeSupported and allowSingleWriterFallback are both false (proved: true, proof/valid?: true)
 */

export const MIN_DISK_CACHE_MAX_BYTES: number = 1024;

export const MIN_RANGE_BLOCK_BYTES: number = 64;

/** Clamps an integer byte-range start offset (supporting negative suffix offsets) into [0, size]. */
export const clampByteRangeStart = (size: number, start: number): number => {
  if (start < 0) {
    if ((size + start) < 0) {
      return 0;
    }
    return size + start;
  }
  if (start > size) {
    return size;
  }
  return start;
};

/** Clamps an optional integer byte-range end offset into [lo, size]. */
export const clampByteRangeEnd = (size: number, lo: number, hasEnd: boolean, end: number): number => {
  if (!(hasEnd)) {
    return size;
  }
  if (end < lo) {
    return lo;
  }
  if (end > size) {
    return size;
  }
  return end;
};

/** Clamps local disk cache capacity to at least MIN_DISK_CACHE_MAX_BYTES (1024 bytes). */
export const clampStorageDiskCacheMaxBytes = (maxBytes: number): number =>
  maxBytes < MIN_DISK_CACHE_MAX_BYTES ? MIN_DISK_CACHE_MAX_BYTES : maxBytes;

/** Clamps aligned range block size to at least MIN_RANGE_BLOCK_BYTES (64 bytes). */
export const clampRangeBlockBytes = (blockBytes: number): number =>
  blockBytes < MIN_RANGE_BLOCK_BYTES ? MIN_RANGE_BLOCK_BYTES : blockBytes;

/** Returns true iff an object of size dataLen fits inside the disk cache capacity maxBytes. */
export const canCacheObjectBytes = (dataLen: number, maxBytes: number): boolean =>
  (dataLen >= 0) && (dataLen <= maxBytes);

/** Returns true iff admitting dataLen bytes would exceed maxBytes given current bytesUsed. */
export const needsCacheEviction = (bytesUsed: number, dataLen: number, maxBytes: number): boolean =>
  (bytesUsed + dataLen) > maxBytes;

/** Returns true iff prewarming an entry of size dataLen stays within budgetBytes. */
export const canPrewarmEntry = (bytesLoaded: number, dataLen: number, budgetBytes: number): boolean =>
  (bytesLoaded >= 0) && (dataLen >= 0) && ((bytesLoaded + dataLen) <= budgetBytes);

/** Computes the non-negative local start offset inside a cached aligned range block. */
export const clampBlockSliceStart = (lo: number, blockStart: number): number =>
  (lo - blockStart) < 0 ? 0 : (lo - blockStart);

/** Computes the local end offset inside a cached aligned range block bounded by blockLen. */
export const clampBlockSliceEnd = (blockLen: number, hi: number, blockStart: number): number =>
  (hi - blockStart) > blockLen ? blockLen : (hi - blockStart);

/** Returns true iff openStoreFromSpec must probe S3 If-None-Match: * conditional writes. */
export const shouldProbeS3Cas = (isS3: boolean, isReplica: boolean, skipCasProbe: boolean): boolean =>
  isS3 && !(isReplica) && !(skipCasProbe);

/** Fail-closed S3 conditional-write gate: accepts iff conditional writes are supported or single-writer fallback is explicitly enabled. */
export const isS3CasProbeAccepted = (probeSupported: boolean, allowSingleWriterFallback: boolean): boolean =>
  probeSupported || allowSingleWriterFallback;
