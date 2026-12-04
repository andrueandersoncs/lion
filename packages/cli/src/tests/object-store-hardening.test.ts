/**
 * Property-based tests for Wave 1 object-store hardening:
 * - Pure range/cache helpers (`formatHttpRangeHeader`, `alignedRangeBlocks`, `diskRangeBlockKey`, `mergeWarmSetEntries`)
 * - `S3ObjectStore.getRange`, `S3ObjectStore.stat` (`HEAD`), and `S3ObjectStore.probeConditionalWrites`
 * - `openStoreFromSpec("s3://...")` startup `If-None-Match: *` probe (fail-closed, explicit fallback, replica skip)
 * - `FsObjectStore.getRange` and `SqlObjectStore.getRange` byte-range equivalence
 * - `DiskCachedObjectStore` single-flight miss coalescing & aligned range-block caching
 */
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import {
  MemoryObjectStore,
  type ObjectStore,
  sliceByteRange,
} from "@lionlang/core/logic/object-store";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import {
  alignedRangeBlocks,
  diskRangeBlockKey,
  formatHttpRangeHeader,
  mergeWarmSetEntries,
  S3ObjectStore,
} from "../s3-object-store.ts";
import {
  DiskCachedObjectStore,
  FsObjectStore,
  openStoreFromSpec,
  SqliteObjectStore,
} from "../storage.ts";

const byteInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ maximum: 255, minimum: 0 }))
);

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

interface ConfigurableMockS3Options {
  readonly ignoreIfNoneMatch?: boolean;
  readonly ignoreRangeHeader?: boolean;
}

interface ConfigurableMockS3 {
  readonly close: () => Promise<void>;
  readonly counts: {
    deletes: number;
    gets: number;
    heads: number;
    puts: number;
    rangeGets: number;
  };
  readonly endpoint: string;
  readonly keysIn: (bucket: string) => readonly string[];
}

const LEADING_SLASHES = /^\/+/;
const RANGE_BYTES_RE = /^bytes=(-?\d+)?-(\d+)?$/;

const xmlEscape = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const startConfigurableMockS3 = async (
  opts: ConfigurableMockS3Options = {}
): Promise<ConfigurableMockS3> => {
  const buckets = new Map<
    string,
    Map<string, { readonly bytes: Uint8Array; readonly modifiedAtMs: number }>
  >();
  const counts = {
    deletes: 0,
    gets: 0,
    heads: 0,
    puts: 0,
    rangeGets: 0,
  };

  const getBucket = (name: string) => {
    let bucket = buckets.get(name);
    if (bucket === undefined) {
      bucket = new Map();
      buckets.set(name, bucket);
    }
    return bucket;
  };

  const readBytes = (req: http.IncomingMessage): Promise<Uint8Array> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
      req.on("error", reject);
    });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const parts = url.pathname.replace(LEADING_SLASHES, "").split("/");
    const bucketName = decodeURIComponent(parts[0] ?? "");
    const key = parts
      .slice(1)
      .map((s) => decodeURIComponent(s))
      .join("/");
    const bucket = getBucket(bucketName);

    if (req.method === "HEAD") {
      counts.heads += 1;
      const entry = bucket.get(key);
      if (entry === undefined) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, {
        "content-length": String(entry.bytes.byteLength),
        "last-modified": new Date(entry.modifiedAtMs).toUTCString(),
      });
      res.end();
      return;
    }

    if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const keys = [...bucket.keys()]
        .filter((k) => k.startsWith(prefix))
        .sort();
      const contents = keys
        .map((k) => `<Contents><Key>${xmlEscape(k)}</Key></Contents>`)
        .join("");
      res.writeHead(200, { "content-type": "application/xml" });
      res.end(
        `<ListBucketResult><IsTruncated>false</IsTruncated>${contents}</ListBucketResult>`
      );
      return;
    }

    if (req.method === "GET") {
      const entry = bucket.get(key);
      if (entry === undefined) {
        res.writeHead(404);
        res.end();
        return;
      }
      const rangeHeader = req.headers.range;
      if (typeof rangeHeader === "string" && !opts.ignoreRangeHeader) {
        counts.rangeGets += 1;
        const m = RANGE_BYTES_RE.exec(rangeHeader);
        if (m !== null) {
          const total = entry.bytes.byteLength;
          const first = m[1];
          const second = m[2];
          let lo = 0;
          let hi = total - 1;
          if (first?.startsWith("-")) {
            const suffix = Number.parseInt(first.slice(1), 10);
            if (suffix <= 0 || total === 0) {
              res.writeHead(416);
              res.end();
              return;
            }
            lo = Math.max(0, total - suffix);
            hi = total - 1;
          } else if (first === undefined && second !== undefined) {
            const suffix = Number.parseInt(second, 10);
            if (suffix <= 0 || total === 0) {
              res.writeHead(416);
              res.end();
              return;
            }
            lo = Math.max(0, total - suffix);
            hi = total - 1;
          } else {
            lo = Number.parseInt(first ?? "0", 10);
            hi =
              second === undefined
                ? total - 1
                : Math.min(total - 1, Number.parseInt(second, 10));
            if (lo >= total || hi < lo) {
              res.writeHead(416);
              res.end();
              return;
            }
          }
          const slice = entry.bytes.subarray(lo, hi + 1);
          res.writeHead(206, {
            "content-length": String(slice.byteLength),
            "content-range": `bytes ${lo}-${hi}/${total}`,
          });
          res.end(Buffer.from(slice));
          return;
        }
      }
      counts.gets += 1;
      res.writeHead(200, {
        "content-length": String(entry.bytes.byteLength),
      });
      res.end(Buffer.from(entry.bytes));
      return;
    }

    if (req.method === "PUT") {
      counts.puts += 1;
      const body = await readBytes(req);
      if (
        !opts.ignoreIfNoneMatch &&
        req.headers["if-none-match"] === "*" &&
        bucket.has(key)
      ) {
        res.writeHead(412);
        res.end();
        return;
      }
      bucket.set(key, { bytes: body, modifiedAtMs: Date.now() });
      res.writeHead(200);
      res.end();
      return;
    }

    if (req.method === "DELETE") {
      counts.deletes += 1;
      bucket.delete(key);
      res.writeHead(204);
      res.end();
      return;
    }

    res.writeHead(405);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr !== null ? addr.port : 0;
  return {
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((e) => (e ? reject(e) : resolve()))
      ),
    counts,
    endpoint: `http://127.0.0.1:${port}`,
    keysIn: (bucket) => [...(buckets.get(bucket)?.keys() ?? [])],
  };
};

describe("Wave 1 object-store hardening (S3 CAS probe, getRange, single-flight disk cache)", () => {
  it.prop(
    "alignedRangeBlocks partitions every [start, end) range into aligned non-overlapping chunks covering the exact byte interval",
    {
      blockBytes: Arbitrary.schema(Schema.Literals([16, 32, 64, 128])),
      len: intBetween(0, 500),
      start: intBetween(0, 500),
    },
    ({ blockBytes, len, start }) => {
      const end = start + len;
      const blocks = alignedRangeBlocks(start, end, blockBytes);
      if (len === 0) {
        expect(blocks).toEqual([]);
        return;
      }
      let prevEnd = -1;
      for (const blk of blocks) {
        expect(blk.blockStart % blockBytes).toBe(0);
        expect(blk.blockEnd - blk.blockStart).toBe(blockBytes);
        expect(blk.blockIndex).toBe(Math.floor(blk.blockStart / blockBytes));
        expect(blk.blockStart).toBeGreaterThanOrEqual(prevEnd);
        prevEnd = blk.blockEnd;
        const cacheKey = diskRangeBlockKey(
          "blocks/a.json",
          blockBytes,
          blk.blockIndex
        );
        expect(cacheKey).toBe(
          `blocks/a.json@@range:${blockBytes}:${blk.blockIndex}`
        );
      }
      expect(blocks[0]?.blockStart).toBeLessThanOrEqual(start);
      expect(blocks.at(-1)?.blockEnd).toBeGreaterThanOrEqual(end);
      expect(formatHttpRangeHeader(start, end)).toBe(
        `bytes=${start}-${end - 1}`
      );
      expect(formatHttpRangeHeader(-16)).toBe("bytes=-16");
      const merged = mergeWarmSetEntries(
        [{ key: "a", score: 2 }],
        [
          { hits: 3, key: "a" },
          { hits: 1, key: "b" },
        ],
        0.5,
        10
      );
      expect(merged[0]?.key).toBe("a");
      expect(merged[0]?.score).toBeCloseTo(4, 5);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "S3ObjectStore.getRange (206 + 200 fallback), HEAD stat, and probeConditionalWrites match sliceByteRange and enforce CAS",
    {
      bytes: Arbitrary.array(byteInt, { maxLength: 200, minLength: 0 }),
      endOffset: intBetween(0, 240),
      ignoreRangeHeader: Arbitrary.schema(Schema.Boolean),
      start: intBetween(-40, 220),
      useEnd: Arbitrary.schema(Schema.Boolean),
    },
    ({ bytes, endOffset, ignoreRangeHeader, start, useEnd }) =>
      Effect.promise(async () => {
        const mock = await startConfigurableMockS3({ ignoreRangeHeader });
        try {
          const s3 = new S3ObjectStore({
            accessKeyId: "AKIAIOSFODNN7EXAMPLE",
            bucket: "range-bucket",
            endpoint: mock.endpoint,
            forcePathStyle: true,
            region: "us-east-1",
            secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
          });
          const data = new Uint8Array(bytes);
          await Effect.runPromise(s3.put("blocks/obj.bin", data));

          // HEAD stat matches exact byte length and returns undefined on 404.
          const st = await Effect.runPromise(s3.stat("blocks/obj.bin"));
          expect(st?.size).toBe(data.byteLength);
          expect(Number.isFinite(st?.modifiedAtMs)).toBe(true);
          expect(
            await Effect.runPromise(s3.stat("blocks/missing.bin"))
          ).toBeUndefined();

          // Compute valid range parameters for the property run.
          const end =
            start < 0 || !useEnd ? undefined : Math.max(start, endOffset);
          const expected = await Effect.runPromise(
            sliceByteRange(data, start, end)
          );
          const actual = await Effect.runPromise(
            s3.getRange("blocks/obj.bin", start, end)
          );
          expect(actual).toEqual(expected);

          // Missing object returns undefined.
          expect(
            await Effect.runPromise(
              s3.getRange("blocks/missing.bin", start, end)
            )
          ).toBeUndefined();

          // Conditional-write probe confirms support and deletes its probe object.
          const probe = await Effect.runPromise(
            s3.probeConditionalWrites("probe-prefix")
          );
          expect(probe.supported).toBe(true);
          expect(probe.mode).toBe("multi_writer");
          expect(mock.keysIn("range-bucket")).toEqual(["blocks/obj.bin"]);
        } finally {
          await mock.close();
        }
      }),
    { arbitrary: { runs: 16 } }
  );

  it.effect.prop(
    "openStoreFromSpec fails closed when S3 ignores If-None-Match: *, allows explicit single-writer fallback, and skips probe for replicas",
    {
      tenantId: intBetween(1, 500),
    },
    ({ tenantId }) =>
      Effect.promise(async () => {
        const goodMock = await startConfigurableMockS3({
          ignoreIfNoneMatch: false,
        });
        const badMock = await startConfigurableMockS3({
          ignoreIfNoneMatch: true,
        });
        try {
          const baseS3 = {
            accessKeyId: "AKIAIOSFODNN7EXAMPLE",
            forcePathStyle: true,
            region: "us-east-1",
            secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
          };
          const spec = `s3://cas-bucket/tenant-${tenantId}`;

          // 1. Conforming S3 passes startup CAS probe in multi_writer mode and leaves zero probe keys.
          const okOpened = await Effect.runPromise(
            openStoreFromSpec(spec, {
              s3: { ...baseS3, endpoint: goodMock.endpoint },
            })
          );
          expect(okOpened.casMode).toBe("multi_writer");
          expect(
            goodMock
              .keysIn("cas-bucket")
              .filter((k) => k.includes("_lion_cas_probe"))
          ).toEqual([]);

          // 2. Non-conforming S3 fails closed on writable open.
          const failClosed = await Effect.runPromiseExit(
            openStoreFromSpec(spec, {
              s3: { ...baseS3, endpoint: badMock.endpoint },
            })
          );
          expect(Exit.isFailure(failClosed)).toBe(true);
          if (Exit.isFailure(failClosed)) {
            expect(String(failClosed.cause)).toContain("If-None-Match: *");
          }

          // 3. Explicit allowSingleWriterFallback opens in single_writer mode.
          const fallbackOpened = await Effect.runPromise(
            openStoreFromSpec(spec, {
              allowSingleWriterFallback: true,
              s3: { ...baseS3, endpoint: badMock.endpoint },
            })
          );
          expect(fallbackOpened.casMode).toBe("single_writer");

          // 4. Read-only replica skips the startup CAS probe completely (0 PUT/DELETE calls!).
          const putsBefore = badMock.counts.puts;
          const deletesBefore = badMock.counts.deletes;
          const replicaOpened = await Effect.runPromise(
            openStoreFromSpec(spec, {
              replica: true,
              s3: { ...baseS3, endpoint: badMock.endpoint },
            })
          );
          expect(replicaOpened.casMode).toBeUndefined();
          expect(badMock.counts.puts).toBe(putsBefore);
          expect(badMock.counts.deletes).toBe(deletesBefore);

          // 5. Explicit skipCasProbe skips the probe on writable open too.
          const skippedOpened = await Effect.runPromise(
            openStoreFromSpec(spec, {
              s3: { ...baseS3, endpoint: badMock.endpoint },
              skipCasProbe: true,
            })
          );
          expect(skippedOpened.casMode).toBeUndefined();
        } finally {
          await goodMock.close();
          await badMock.close();
        }
      }),
    { arbitrary: { runs: 6 } }
  );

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

  it.effect.prop(
    "DiskCachedObjectStore coalesces N concurrent cold gets into 1 backing call and caches aligned getRange blocks under concurrency",
    {
      bytes: Arbitrary.array(byteInt, { maxLength: 320, minLength: 96 }),
      concurrency: intBetween(2, 10),
      rangeBlockBytes: Arbitrary.schema(Schema.Literals([64, 128, 256])),
      sliceLen: intBetween(1, 160),
      sliceStart: intBetween(0, 150),
    },
    ({ bytes, concurrency, rangeBlockBytes, sliceLen, sliceStart }) =>
      Effect.promise(async () => {
        const dir = await mkdtemp(join(tmpdir(), "lion-sf-cache-"));
        try {
          const data = new Uint8Array(bytes);
          const manifest = new TextEncoder().encode('{"manifestId":1}');
          const inner = new MemoryObjectStore();
          await Effect.runPromise(inner.put("db/blocks/chunk.bin", data));
          await Effect.runPromise(inner.put("db/blocks/chunk-range.bin", data));
          await Effect.runPromise(inner.put("db/manifest.json", manifest));

          let getCalls = 0;
          let rangeCalls = 0;
          const delayedBacking: ObjectStore = {
            delete: (p) => inner.delete(p),
            get: (p) =>
              Effect.gen(function* () {
                getCalls += 1;
                yield* Effect.promise(
                  () => new Promise<void>((r) => setTimeout(r, 5))
                );
                return yield* inner.get(p);
              }),
            getRange: (p, s, e) =>
              Effect.gen(function* () {
                rangeCalls += 1;
                yield* Effect.promise(
                  () => new Promise<void>((r) => setTimeout(r, 5))
                );
                return yield* inner.getRange(p, s, e);
              }),
            list: (p) => inner.list(p),
            put: (p, d) => inner.put(p, d),
            putIfNotExists: (p, d) => inner.putIfNotExists(p, d),
            stat: (p) => inner.stat(p),
          };

          const cache = new DiskCachedObjectStore({
            backing: delayedBacking,
            cacheDir: dir,
            maxBytes: 1024 * 1024,
            rangeBlockBytes,
          });

          // 1. N concurrent cold get() calls coalesce to 1 backing fetch with unaliased copies.
          const concurrentGets = await Effect.runPromise(
            Effect.all(
              Array.from({ length: concurrency }, () =>
                cache.get("db/blocks/chunk.bin")
              ),
              { concurrency: "unbounded" }
            )
          );
          expect(getCalls).toBe(1);
          expect(cache.stats().coalesced).toBe(concurrency - 1);
          for (const res of concurrentGets) {
            expect(res).toEqual(data);
          }
          // Mutating one caller's copy does not corrupt another caller or cached disk bytes.
          if (concurrentGets[0] !== undefined && concurrentGets[0].length > 0) {
            concurrentGets[0][0] = ((concurrentGets[0][0] ?? 0) + 1) % 256;
            expect(
              await Effect.runPromise(cache.get("db/blocks/chunk.bin"))
            ).toEqual(data);
          }

          // 2. Range read on an ALREADY full-cached object serves locally with 0 backing range calls.
          const start = Math.min(sliceStart, data.byteLength - 1);
          const end = Math.min(start + sliceLen, data.byteLength);
          const expectedBlocks = alignedRangeBlocks(
            start,
            end,
            rangeBlockBytes
          ).length;
          const expectedSlice = await Effect.runPromise(
            sliceByteRange(data, start, end)
          );
          expect(
            await Effect.runPromise(
              cache.getRange("db/blocks/chunk.bin", start, end)
            )
          ).toEqual(expectedSlice);
          expect(rangeCalls).toBe(0);

          // 3. N concurrent cold getRange() calls coalesce per aligned range block and hit disk cache on repeat.
          const concurrentRanges = await Effect.runPromise(
            Effect.all(
              Array.from({ length: concurrency }, () =>
                cache.getRange("db/blocks/chunk-range.bin", start, end)
              ),
              { concurrency: "unbounded" }
            )
          );
          expect(rangeCalls).toBe(expectedBlocks);
          for (const slice of concurrentRanges) {
            expect(slice).toEqual(expectedSlice);
          }

          // Repeat read of the same range serves entirely from disk cache (0 new backing calls).
          const repeatSlice = await Effect.runPromise(
            cache.getRange("db/blocks/chunk-range.bin", start, end)
          );
          expect(repeatSlice).toEqual(expectedSlice);
          expect(rangeCalls).toBe(expectedBlocks);

          // Mutable manifest.json bypasses disk cache on getRange.
          const manifestSlice = await Effect.runPromise(
            cache.getRange("db/manifest.json", 0, 5)
          );
          expect(manifestSlice).toEqual(manifest.slice(0, 5));
          expect(rangeCalls).toBe(expectedBlocks + 1);
        } finally {
          await rm(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});
