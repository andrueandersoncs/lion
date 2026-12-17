import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import {
  MemoryObjectStore,
  StoreError,
  sliceByteRange,
} from "../object-store.ts";
import { FsObjectStore, SqliteObjectStore } from "../storage.ts";

const byteInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 255, minimum: 0 }))
);

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("ObjectStore byte-range hardening", () => {
  it.effect.prop(
    "FsObjectStore, SqliteObjectStore, and MemoryObjectStore getRange agree byte-for-byte with sliceByteRange across arbitrary ranges",
    {
      bytes: Arbitrary.array(byteInt, { maxLength: 300, minLength: 0 }),
      endOffset: intBetween(0, 340),
      start: intBetween(-50, 320),
      useEnd: Arbitrary.schema(Schema.Boolean),
    },
    ({ bytes, endOffset, start, useEnd }) =>
      Effect.promise(async () => {
        const dir = await mkdtemp(join(tmpdir(), "lion-fs-range-"));
        const sqlStore = await SqliteObjectStore.open(":memory:");
        try {
          const data = new Uint8Array(bytes);
          const fsStore = new FsObjectStore(dir);
          const memStore = new MemoryObjectStore();
          await fsStore.put("blocks/item.bin", data);
          await sqlStore.put("blocks/item.bin", data);
          await memStore.put("blocks/item.bin", data);

          const end =
            start < 0 || !useEnd ? undefined : Math.max(start, endOffset);
          const expected = sliceByteRange(data, start, end);

          expect(await fsStore.getRange("blocks/item.bin", start, end)).toEqual(
            expected
          );
          expect(
            await sqlStore.getRange("blocks/item.bin", start, end)
          ).toEqual(expected);
          expect(
            await memStore.getRange("blocks/item.bin", start, end)
          ).toEqual(expected);
          expect(
            await fsStore.getRange("blocks/missing.bin", start, end)
          ).toBeUndefined();
          expect(
            await sqlStore.getRange("blocks/missing.bin", start, end)
          ).toBeUndefined();
          expect(
            await memStore.getRange("blocks/missing.bin", start, end)
          ).toBeUndefined();

          // Invalid ranges always reject before reading.
          await expect(
            fsStore.getRange("blocks/item.bin", -5, 10)
          ).rejects.toThrow(StoreError);
          await expect(
            sqlStore.getRange("blocks/item.bin", 10, 5)
          ).rejects.toThrow(StoreError);
          await expect(
            memStore.getRange("blocks/item.bin", Number.NaN)
          ).rejects.toThrow(StoreError);
        } finally {
          sqlStore.close();
          await rm(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );
});
