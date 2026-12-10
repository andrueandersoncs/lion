import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Schema } from "effect";
import { FsObjectStore as DirectFsObjectStore } from "../fs-object-store.ts";
import { SqlObjectStore as DirectSqlObjectStore } from "../sql-object-store.ts";
import { FsObjectStore, SqlObjectStore } from "../storage.ts";
import { clampByteRangeEnd, clampByteRangeStart } from "../storage-kernel.ts";

const intArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -500, maximum: 4096 }))
);
const sizeArb = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 4096 }))
);
const boolArb = Arbitrary.schema(Schema.Boolean);

describe("cli storage-kernel and storage adapters", () => {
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
      expect(FsObjectStore).toBe(DirectFsObjectStore);
      expect(SqlObjectStore).toBe(DirectSqlObjectStore);
    },
    { arbitrary: { runs: 100 } }
  );
});
