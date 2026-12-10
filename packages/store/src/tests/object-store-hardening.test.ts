import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { sliceByteRange } from "@lionlang/core/logic/object-store";
import { Arbitrary, Effect, Schema } from "effect";
import { FsObjectStore, SqliteObjectStore } from "../storage.ts";

const byteInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 255, minimum: 0 }))
);

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

describe("ObjectStore byte-range hardening", () => {
  it.effect.prop(
    "FsObjectStore.getRange and SqlObjectStore.getRange agree byte-for-byte with sliceByteRange across arbitrary ranges",
    {
      bytes: Arbitrary.array(byteInt, { maxLength: 300, minLength: 0 }),
      endOffset: intBetween(0, 340),
      start: intBetween(-50, 320),
      useEnd: Arbitrary.schema(Schema.Boolean),
    },
    ({ bytes, endOffset, start, useEnd }) =>
      Effect.promise(async () => {
        const dir = await mkdtemp(join(tmpdir(), "lion-fs-range-"));
        const sqlStore = await Effect.runPromise(
          SqliteObjectStore.open(":memory:")
        );
        try {
          const data = new Uint8Array(bytes);
          const fsStore = new FsObjectStore(dir);
          await Effect.runPromise(fsStore.put("blocks/item.bin", data));
          await Effect.runPromise(sqlStore.put("blocks/item.bin", data));

          const end =
            start < 0 || !useEnd ? undefined : Math.max(start, endOffset);
          const expected = await Effect.runPromise(
            sliceByteRange(data, start, end)
          );

          expect(
            await Effect.runPromise(
              fsStore.getRange("blocks/item.bin", start, end)
            )
          ).toEqual(expected);
          expect(
            await Effect.runPromise(
              sqlStore.getRange("blocks/item.bin", start, end)
            )
          ).toEqual(expected);
          expect(
            await Effect.runPromise(
              fsStore.getRange("blocks/missing.bin", start, end)
            )
          ).toBeUndefined();
          expect(
            await Effect.runPromise(
              sqlStore.getRange("blocks/missing.bin", start, end)
            )
          ).toBeUndefined();
        } finally {
          sqlStore.close();
          await rm(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 20 } }
  );
});
