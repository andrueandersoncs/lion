import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "@effect/vitest";
import { encodeWire, vStr } from "@lionlang/core";
import { Arbitrary, Effect, Schema } from "effect";
import { openDistributedStore } from "../distributed-store.ts";
import {
  type IdbCursorLike,
  type IdbDatabaseLike,
  type IdbFactoryLike,
  type IdbKeyRangeFactory,
  type IdbOpenRequestLike,
  type IdbRequestLike,
  type IdbTransactionLike,
  IndexedDBObjectStore,
} from "../indexeddb-object-store.ts";
import { ConflictError, StoreError, sliceByteRange } from "../object-store.ts";
import { S3ObjectStore, signAwsV4Request } from "../s3-object-store.ts";
import { openStoreFromSpec } from "../storage.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

interface MockRange {
  readonly lower: string;
  readonly upper?: string;
  readonly upperOpen?: boolean;
}

const createInMemoryIdb = (): {
  readonly factory: IdbFactoryLike;
  readonly keyRange: IdbKeyRangeFactory;
} => {
  const stores = new Map<string, Map<string, unknown>>();
  const keyRange: IdbKeyRangeFactory = {
    bound: (lower, upper, _lowerOpen, upperOpen) =>
      ({
        lower: String(lower),
        upper: String(upper),
        upperOpen: upperOpen ?? false,
      }) satisfies MockRange,
    lowerBound: (lower) => ({ lower: String(lower) }) satisfies MockRange,
  };
  const makeReq = <T>(
    runFn: () => T
  ): IdbRequestLike<T> & { readonly _finish: () => void } => {
    const req: {
      error?: unknown;
      onerror: ((ev: unknown) => void) | null;
      onsuccess: ((ev: unknown) => void) | null;
      result: T;
      _finish: () => void;
    } = {
      _finish: () => {
        try {
          req.result = runFn();
          req.onsuccess?.({});
        } catch (err) {
          req.error = err;
          req.onerror?.({});
        }
      },
      onerror: null,
      onsuccess: null,
      result: undefined as T,
    };
    return req;
  };
  const factory: IdbFactoryLike = {
    open: (_name, _version) => {
      const db: IdbDatabaseLike = {
        close: () => undefined,
        createObjectStore: (storeName) => {
          if (!stores.has(storeName)) {
            stores.set(storeName, new Map());
          }
          return db.transaction(storeName, "readwrite").objectStore(storeName);
        },
        objectStoreNames: { contains: (s) => stores.has(s) },
        transaction: (storeNames) => {
          const name = Array.isArray(storeNames)
            ? (storeNames[0] as string)
            : (storeNames as string);
          const map = stores.get(name) ?? new Map<string, unknown>();
          stores.set(name, map);
          let aborted = false;
          let active = true;
          const assertActive = () => {
            if (!active || aborted) {
              const e = new Error("TransactionInactiveError");
              e.name = "TransactionInactiveError";
              throw e;
            }
          };
          const pending: (() => void)[] = [];
          const tx: IdbTransactionLike = {
            abort: () => {
              aborted = true;
              active = false;
              queueMicrotask(() => tx.onabort?.({}));
            },
            objectStore: () => ({
              add: (value, key) => {
                assertActive();
                const r = makeReq(() => {
                  const k = String(key);
                  if (k.includes("__quota_fail__")) {
                    const e = new Error("QuotaExceededError");
                    e.name = "QuotaExceededError";
                    throw e;
                  }
                  if (map.has(k)) {
                    const e = new Error("ConstraintError");
                    e.name = "ConstraintError";
                    throw e;
                  }
                  map.set(k, value);
                  return k;
                });
                pending.push(r._finish);
                return r;
              },
              delete: (key) => {
                assertActive();
                const r = makeReq(() => {
                  map.delete(key);
                  return undefined;
                });
                pending.push(r._finish);
                return r;
              },
              get: (key) => {
                assertActive();
                const r = makeReq(() => map.get(key));
                pending.push(r._finish);
                return r;
              },
              openCursor: (rawRange) => {
                assertActive();
                const range = rawRange as MockRange | undefined;
                const keys = [...map.keys()]
                  .filter((k) => {
                    if (range === undefined) {
                      return true;
                    }
                    if (k < range.lower) {
                      return false;
                    }
                    if (range.upper !== undefined) {
                      return range.upperOpen
                        ? k < range.upper
                        : k <= range.upper;
                    }
                    return true;
                  })
                  .sort();
                let idx = 0;
                const req: {
                  onerror: ((ev: unknown) => void) | null;
                  onsuccess: ((ev: unknown) => void) | null;
                  result: IdbCursorLike | null;
                } = { onerror: null, onsuccess: null, result: null };
                const step = () => {
                  if (idx >= keys.length) {
                    req.result = null;
                    req.onsuccess?.({});
                    return;
                  }
                  const curKey = keys[idx] as string;
                  idx += 1;
                  req.result = {
                    continue: () => queueMicrotask(step),
                    key: curKey,
                  };
                  req.onsuccess?.({});
                };
                queueMicrotask(step);
                return req;
              },
              put: (value, key) => {
                assertActive();
                const r = makeReq(() => {
                  map.set(String(key), value);
                  return key;
                });
                pending.push(r._finish);
                return r;
              },
            }),
            onabort: null,
            oncomplete: null,
            onerror: null,
          };
          queueMicrotask(() => {
            while (pending.length > 0 && !aborted) {
              const fn = pending.shift();
              active = true;
              fn?.();
              active = false;
            }
            active = false;
            if (!aborted) {
              tx.oncomplete?.({});
            }
          });
          return tx;
        },
      };
      const openReq: IdbOpenRequestLike = {
        onerror: null,
        onsuccess: null,
        onupgradeneeded: null,
        result: db,
      };
      queueMicrotask(() => {
        openReq.onupgradeneeded?.({});
        openReq.onsuccess?.({});
      });
      return openReq;
    },
  };
  return { factory, keyRange };
};

const escapeXml = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const startMockS3Server = async (
  bucketName: string,
  pageSize = 2,
  enforceCas = true
) => {
  const objects = new Map<string, Uint8Array>();
  let authHeaderCount = 0;
  const server = createServer((req, res) => {
    const auth = req.headers.authorization;
    if (
      typeof auth !== "string" ||
      !auth.startsWith("AWS4-HMAC-SHA256 Credential=")
    ) {
      res.writeHead(403);
      res.end("Missing SigV4 Authorization");
      return;
    }
    authHeaderCount += 1;
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";
    const prefixPath = `/${bucketName}/`;
    if (method === "GET" && url.searchParams.get("list-type") === "2") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const token = Number(url.searchParams.get("continuation-token") ?? "0");
      const all = [...objects.keys()]
        .filter((k) => k.startsWith(prefix))
        .sort();
      const slice = all.slice(token, token + pageSize);
      const next =
        token + pageSize < all.length ? String(token + pageSize) : "";
      const xml = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        "<ListBucketResult>",
        `<IsTruncated>${next === "" ? "false" : "true"}</IsTruncated>`,
        next === ""
          ? ""
          : `<NextContinuationToken>${next}</NextContinuationToken>`,
        ...slice.map((k) => `<Contents><Key>${escapeXml(k)}</Key></Contents>`),
        "</ListBucketResult>",
      ].join("");
      res.writeHead(200, { "content-type": "application/xml" });
      res.end(xml);
      return;
    }
    const rawKey = url.pathname.startsWith(prefixPath)
      ? url.pathname.slice(prefixPath.length)
      : url.pathname.replace(/^\/+/, "");
    const key = rawKey.split("/").map(decodeURIComponent).join("/");
    if (method === "HEAD") {
      const data = objects.get(key);
      if (data === undefined) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { "content-length": String(data.byteLength) });
      res.end();
      return;
    }
    if (method === "GET") {
      const data = objects.get(key);
      if (data === undefined) {
        res.writeHead(404);
        res.end();
        return;
      }
      const range = req.headers.range;
      if (typeof range === "string" && range.startsWith("bytes=")) {
        const spec = range.slice(6);
        let slice: Uint8Array;
        if (spec.startsWith("-")) {
          const n = Number.parseInt(spec.slice(1), 10);
          slice = data.slice(Math.max(0, data.byteLength - n));
        } else {
          const [sStr, eStr] = spec.split("-");
          const s = Number.parseInt(sStr ?? "0", 10);
          if (s >= data.byteLength) {
            res.writeHead(416);
            res.end();
            return;
          }
          const e =
            eStr && eStr.length > 0
              ? Math.min(data.byteLength, Number.parseInt(eStr, 10) + 1)
              : data.byteLength;
          slice = data.slice(s, e);
        }
        res.writeHead(206, { "content-length": String(slice.byteLength) });
        res.end(Buffer.from(slice));
        return;
      }
      res.writeHead(200, { "content-length": String(data.byteLength) });
      res.end(Buffer.from(data));
      return;
    }
    if (method === "PUT") {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        if (
          enforceCas &&
          req.headers["if-none-match"] === "*" &&
          objects.has(key)
        ) {
          res.writeHead(412);
          res.end();
          return;
        }
        objects.set(key, new Uint8Array(Buffer.concat(chunks)));
        res.writeHead(200);
        res.end();
      });
      return;
    }
    if (method === "DELETE") {
      objects.delete(key);
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(405);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as AddressInfo;
  return {
    authCount: () => authHeaderCount,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
    endpoint: `http://127.0.0.1:${addr.port}`,
    keys: () => [...objects.keys()],
  };
};

describe("S3ObjectStore (SigV4 S3/R2), IndexedDBObjectStore, and DistributedStore parity", () => {
  it.effect.prop(
    "signAwsV4Request matches AWS S3 SigV4 Example 1, code-point query sorting (?Z=1&a=1), and sessionToken signing",
    { tokenSuffix: intBetween(1, 999) },
    ({ tokenSuffix }) =>
      Effect.promise(async () => {
        const signed = await signAwsV4Request({
          accessKeyId: "AKIAIOSFODNN7EXAMPLE",
          headers: { range: "bytes=0-9" },
          method: "GET",
          now: new Date("2013-05-24T00:00:00Z"),
          region: "us-east-1",
          secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
          url: "https://examplebucket.s3.amazonaws.com/test.txt",
        });
        expect(signed["x-amz-date"]).toBe("20130524T000000Z");
        expect(signed["x-amz-content-sha256"]).toBe(
          "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        expect(signed.authorization).toBe(
          "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
        );
        const mixedQuery = await signAwsV4Request({
          accessKeyId: "AKIAIOSFODNN7EXAMPLE",
          method: "GET",
          now: new Date("2013-05-24T00:00:00Z"),
          region: "us-east-1",
          secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
          url: "https://examplebucket.s3.amazonaws.com/?a=1&Z=1",
        });
        expect(mixedQuery.authorization).toContain(
          "Signature=c8b0d7189384f175f7328e6fa56a9b36dcebccba188906eb5bbdb5fda1ea10e9"
        );
        const withToken = await signAwsV4Request({
          accessKeyId: "AKIAIOSFODNN7EXAMPLE",
          method: "GET",
          now: new Date("2013-05-24T00:00:00Z"),
          region: "us-east-1",
          secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
          sessionToken: `tok-${tokenSuffix}`,
          url: "https://examplebucket.s3.amazonaws.com/test.txt",
        });
        expect(withToken["x-amz-security-token"]).toBe(`tok-${tokenSuffix}`);
        expect(withToken.authorization).toContain("x-amz-security-token");
      }),
    { arbitrary: { runs: 4 } }
  );

  it.effect.prop(
    "S3ObjectStore + IndexedDBObjectStore support CAS, byte-range, paginated list, and end-to-end DistributedStore",
    {
      payload: Arbitrary.array(intBetween(0, 255), {
        maxLength: 80,
        minLength: 10,
      }),
      rangeStart: intBetween(0, 30),
      val: intBetween(1, 500),
    },
    ({ payload, rangeStart, val }) =>
      Effect.promise(async () => {
        const s3Mock = await startMockS3Server("lion-dis-bucket", 2);
        const { factory, keyRange } = createInMemoryIdb();
        const idbStore = new IndexedDBObjectStore({
          dbName: "lion-test-idb",
          indexedDB: factory,
          keyRange,
        });
        try {
          const s3Store = new S3ObjectStore({
            accessKeyId: "test-key",
            bucket: "lion-dis-bucket",
            endpoint: s3Mock.endpoint,
            prefix: "tenant-a/",
            region: "auto",
            secretAccessKey: "test-secret",
          });
          const bytes = new Uint8Array(payload);

          for (const store of [s3Store, idbStore]) {
            await store.putIfAbsent("cas/a&b.bin", bytes);
            await expect(
              store.putIfAbsent("cas/a&b.bin", bytes)
            ).rejects.toThrow(ConflictError);
            expect(await store.get("cas/a&b.bin")).toEqual(bytes);
            const s = rangeStart % bytes.byteLength;
            const e = Math.min(bytes.byteLength, s + 8);
            const expected = sliceByteRange(bytes, s, e);
            expect(await store.getRange("cas/a&b.bin", s, e)).toEqual(expected);
            expect(await store.getRange("cas/a&b.bin", s, s)).toEqual(
              new Uint8Array(0)
            );
            expect(await store.getRange("cas/a&b.bin", -0.5)).toEqual(
              new Uint8Array(0)
            );
            await store.put("cas/k1.bin", bytes);
            await store.put("cas/k2.bin", bytes);
            await store.put("other/x.bin", bytes);
            expect(await store.list("cas/")).toEqual([
              "cas/a&b.bin",
              "cas/k1.bin",
              "cas/k2.bin",
            ]);
            expect((await store.stat("cas/a&b.bin"))?.size).toBe(
              bytes.byteLength
            );
            await store.delete("cas/a&b.bin");
            expect(await store.get("cas/a&b.bin")).toBeUndefined();
          }

          // Non-ConstraintError (e.g., QuotaExceededError) in IndexedDB putIfAbsent must reject with StoreError, never silently resolve.
          await expect(
            idbStore.putIfAbsent("__quota_fail__", bytes)
          ).rejects.toThrow(/QuotaExceededError/);

          // End-to-end DistributedStore on S3 + local-first mirror into IndexedDBObjectStore!
          const s3Dis = openDistributedStore(s3Store);
          const idbDis = openDistributedStore(idbStore);
          const program = [
            "begin",
            ["rel", "item", ["quote", ["str", "int"]]],
            ["fact", "item", ["quote", "sku1"], val],
            ["fact", "item", ["quote", "sku2"], val + 1],
          ];
          const s3Commit = await s3Dis.commit("main", program);
          const idbCommit = await idbDis.commit("main", program, {
            timestampMs: s3Commit.timestampMs,
          });
          expect(idbCommit.commitId).toBe(s3Commit.commitId);
          expect(idbCommit.merkleRoot).toBe(s3Commit.merkleRoot);

          const snap = await idbDis.loadSnapshot("main");
          const rows = snap.query({
            args: [
              { tag: "val", value: vStr("sku1") },
              { name: "?q", tag: "var" },
            ],
            rel: "item",
          });
          expect(rows.map((r) => encodeWire(r.get("?q") ?? vStr("")))).toEqual([
            val,
          ]);
          expect((await s3Dis.audit("main", { deep: true })).ok).toBe(true);
          expect(s3Mock.authCount()).toBeGreaterThan(5);
        } finally {
          await idbStore.close();
          await s3Mock.close();
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});

it.effect.prop(
  "routes s3 specs to the scoped bucket, probes before claiming writers and refuses ignored conditions",
  { tenant: intBetween(1, 500) },
  ({ tenant }) =>
    Effect.promise(async () => {
      for (const supported of [false, true]) {
        const server = await startMockS3Server("lion-dis-bucket", 2, supported);
        const s3 = {
          accessKeyId: "test",
          endpoint: server.endpoint,
          region: "auto",
          secretAccessKey: "sample-secret",
        };
        const uri = `s3://lion-dis-bucket/tenant-${tenant}/data`;
        try {
          const reader = await openStoreFromSpec(uri, { replica: true, s3 });
          expect(reader.objectStore).toBeInstanceOf(S3ObjectStore);
          expect(server.authCount()).toBe(0);

          if (!supported) {
            await expect(openStoreFromSpec(uri, { s3 })).rejects.toThrow(
              StoreError
            );
            expect(server.authCount()).toBeGreaterThanOrEqual(3);
            expect(server.keys()).toEqual([]);
            continue;
          }

          const writer = await openStoreFromSpec(uri, { s3 });
          expect(server.authCount()).toBeGreaterThanOrEqual(3);
          const commit = await writer.distributed.commit("main", [
            "begin",
            ["rel", "tenant_info", ["quote", ["int"]]],
            ["fact", "tenant_info", tenant],
          ]);
          expect(
            server.keys().every((k) => k.startsWith(`tenant-${tenant}/data/`))
          ).toBe(true);
          const readDb = await reader.distributed.loadSnapshot(commit.commitId);
          expect(
            readDb.query({
              args: [{ name: "?t", tag: "var" }],
              rel: "tenant_info",
            })
          ).toHaveLength(1);
        } finally {
          await server.close();
        }
      }
    }),
  { arbitrary: { runs: 5 } }
);
