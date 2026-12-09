import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { DiskCachedObjectStore as DirectDiskCachedObjectStore } from "../disk-cached-object-store.ts";
import { FsObjectStore as DirectFsObjectStore } from "../fs-object-store.ts";
import { S3ObjectStore as DirectS3ObjectStore } from "../s3-object-store.ts";
import { SqlObjectStore as DirectSqlObjectStore } from "../sql-object-store.ts";
import {
  DiskCachedObjectStore,
  FsObjectStore,
  S3ObjectStore,
  SqlObjectStore,
} from "../storage.ts";
import {
  canCacheObjectBytes,
  canPrewarmEntry,
  clampBlockSliceEnd,
  clampBlockSliceStart,
  clampByteRangeEnd,
  clampByteRangeStart,
  clampRangeBlockBytes,
  clampStorageDiskCacheMaxBytes,
  isS3CasProbeAccepted,
  MIN_DISK_CACHE_MAX_BYTES,
  MIN_RANGE_BLOCK_BYTES,
  needsCacheEviction,
  shouldProbeS3Cas,
} from "../storage-kernel.ts";

const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -500, maximum: 4096 }))
);
const sizeArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4096 }))
);
const boolArb = Arbitrary.schema(Schema.Boolean);

describe("cli storage-kernel and decomposed storage adapters", () => {
  it.prop(
    "clampByteRangeStart and clampByteRangeEnd always keep byte slices inside [0, size]",
    {
      end: intArb,
      hasEnd: boolArb,
      size: sizeArb,
      start: intArb,
    },
    ({ end, hasEnd, size, start }) => {
      const lo = clampByteRangeStart(size, start);
      expect(lo).toBeGreaterThanOrEqual(0);
      expect(lo).toBeLessThanOrEqual(size);

      const hi = clampByteRangeEnd(size, lo, hasEnd, end);
      expect(hi).toBeGreaterThanOrEqual(lo);
      expect(hi).toBeLessThanOrEqual(size);
      if (!hasEnd) {
        expect(hi).toBe(size);
      }
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "disk-cache capacity, eviction, prewarm budget, and block-slice bounds stay sound",
    {
      blockLen: sizeArb,
      blockStart: sizeArb,
      budgetBytes: intArb,
      bytesLoaded: intArb,
      bytesUsed: sizeArb,
      dataLen: intArb,
      hi: intArb,
      lo: intArb,
      maxBytes: intArb,
      rangeBlockBytes: intArb,
    },
    ({
      blockLen,
      blockStart,
      budgetBytes,
      bytesLoaded,
      bytesUsed,
      dataLen,
      hi,
      lo,
      maxBytes,
      rangeBlockBytes,
    }) => {
      const clampedMax = clampStorageDiskCacheMaxBytes(maxBytes);
      expect(clampedMax).toBeGreaterThanOrEqual(MIN_DISK_CACHE_MAX_BYTES);
      expect(clampStorageDiskCacheMaxBytes(clampedMax)).toBe(clampedMax);

      const clampedBlock = clampRangeBlockBytes(rangeBlockBytes);
      expect(clampedBlock).toBeGreaterThanOrEqual(MIN_RANGE_BLOCK_BYTES);
      expect(clampRangeBlockBytes(clampedBlock)).toBe(clampedBlock);

      expect(canCacheObjectBytes(dataLen, clampedMax)).toBe(
        dataLen >= 0 && dataLen <= clampedMax
      );
      expect(needsCacheEviction(bytesUsed, dataLen, clampedMax)).toBe(
        bytesUsed + dataLen > clampedMax
      );

      const allowPrewarm = canPrewarmEntry(bytesLoaded, dataLen, budgetBytes);
      expect(allowPrewarm).toBe(
        bytesLoaded >= 0 && dataLen >= 0 && bytesLoaded + dataLen <= budgetBytes
      );

      expect(clampBlockSliceStart(lo, blockStart)).toBeGreaterThanOrEqual(0);
      expect(clampBlockSliceEnd(blockLen, hi, blockStart)).toBeLessThanOrEqual(
        blockLen
      );
    },
    { arbitrary: { runs: 100 } }
  );

  it.prop(
    "S3 CAS probe gating fails closed and storage.ts re-exports match decomposed compiled modules",
    {
      allowFallback: boolArb,
      isReplica: boolArb,
      isS3: boolArb,
      probeSupported: boolArb,
      skipCasProbe: boolArb,
    },
    ({ allowFallback, isReplica, isS3, probeSupported, skipCasProbe }) => {
      expect(shouldProbeS3Cas(isS3, isReplica, skipCasProbe)).toBe(
        isS3 && !isReplica && !skipCasProbe
      );
      expect(isS3CasProbeAccepted(probeSupported, allowFallback)).toBe(
        probeSupported || allowFallback
      );
      if (!(probeSupported || allowFallback)) {
        expect(isS3CasProbeAccepted(false, false)).toBe(false);
      }

      expect(FsObjectStore).toBe(DirectFsObjectStore);
      expect(DiskCachedObjectStore).toBe(DirectDiskCachedObjectStore);
      expect(S3ObjectStore).toBe(DirectS3ObjectStore);
      expect(SqlObjectStore).toBe(DirectSqlObjectStore);
    },
    { arbitrary: { runs: 40 } }
  );
});
