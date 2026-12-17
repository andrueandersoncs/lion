import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { encodeWire, vStr } from "@lionlang/core";
import { Arbitrary, Effect, Schema } from "effect";
import { openDistributedStore } from "../distributed-store.ts";
import { HttpObjectStore } from "../http-object-store.ts";
import { ConflictError, sliceByteRange } from "../object-store.ts";
import { FsObjectStore, SqliteObjectStore } from "../storage.ts";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ maximum, minimum })));

const keyTokenArb = Arbitrary.schema(
  Schema.Literals(["alpha", "beta", "gamma", "delta", "omega"])
);

interface MockHttpBucket {
  readonly baseUrl: string;
  close(): Promise<void>;
}

const startMockHttpBucket = async (): Promise<MockHttpBucket> => {
  const objects = new Map<string, Uint8Array>();
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const method = req.method ?? "GET";
    if (method === "GET" && url.searchParams.has("list-prefix")) {
      const prefix = url.searchParams.get("list-prefix") ?? "";
      const keys = [...objects.keys()]
        .filter((k) => k.startsWith(prefix))
        .sort();
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ keys }));
      return;
    }
    const key = url.pathname
      .replace(/^\/+/, "")
      .split("/")
      .map(decodeURIComponent)
      .join("/");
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
        const spec = range.slice("bytes=".length);
        let slice: Uint8Array;
        if (spec.startsWith("-")) {
          const suffix = Number.parseInt(spec.slice(1), 10);
          slice = data.slice(Math.max(0, data.byteLength - suffix));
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
        if (req.headers["if-none-match"] === "*" && objects.has(key)) {
          res.writeHead(412);
          res.end("Precondition Failed");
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
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
};

describe("Prefix-scoped FsObjectStore/SqlObjectStore listing and HttpObjectStore DIS parity", () => {
  it.effect.prop(
    "FsObjectStore and SqliteObjectStore prefix-scoped list() return identical sorted slices across arbitrary prefixes",
    {
      names: Arbitrary.array(keyTokenArb, { maxLength: 8, minLength: 2 }),
      ns: keyTokenArb,
    },
    ({ names, ns }) =>
      Effect.promise(async () => {
        const dir = await mkdtemp(join(tmpdir(), "lion-list-prefix-"));
        const sqlStore = await SqliteObjectStore.open(":memory:");
        try {
          const fsStore = new FsObjectStore(dir);
          const allKeys = new Set<string>();
          for (const [i, tok] of names.entries()) {
            const k1 = `dis/blocks/${tok}/item-${i}.json`;
            const k2 = `dis/commits/${tok}-${i}.json`;
            const k3 = `other/${tok}.bin`;
            for (const k of [k1, k2, k3]) {
              allKeys.add(k);
              const bytes = new TextEncoder().encode(k);
              await fsStore.put(k, bytes);
              await sqlStore.put(k, bytes);
            }
          }
          const prefixes = [
            "",
            "dis/",
            "dis/blocks/",
            `dis/blocks/${ns}/`,
            "dis/commits/",
            "missing/prefix/",
          ];
          for (const prefix of prefixes) {
            const expected = [...allKeys]
              .filter((k) => k.startsWith(prefix))
              .sort();
            const fsListed = await fsStore.list(prefix);
            const sqlListed = await sqlStore.list(prefix);
            expect(fsListed).toEqual(expected);
            expect(sqlListed).toEqual(expected);
          }
          await sqlStore.put("🎉/a.json", new TextEncoder().encode("1"));
          await sqlStore.put("\uD7FF/b.json", new TextEncoder().encode("2"));
          expect(await sqlStore.list("🎉/")).toEqual(["🎉/a.json"]);
          expect(await sqlStore.list("\uD7FF/")).toEqual(["\uD7FF/b.json"]);
        } finally {
          sqlStore.close();
          await rm(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "HttpObjectStore supports byte-range reads, CAS putIfAbsent, stat, list, delete, and end-to-end DistributedStore",
    {
      payload: Arbitrary.array(intBetween(0, 255), {
        maxLength: 120,
        minLength: 10,
      }),
      rangeLen: intBetween(1, 30),
      rangeStart: intBetween(0, 40),
      val: intBetween(1, 500),
    },
    ({ payload, rangeLen, rangeStart, val }) =>
      Effect.promise(async () => {
        const bucket = await startMockHttpBucket();
        try {
          const httpStore = new HttpObjectStore({ baseUrl: bucket.baseUrl });
          const bytes = new Uint8Array(payload);

          // putIfAbsent CAS: first succeeds, duplicate fails with ConflictError.
          await httpStore.putIfAbsent("cas/obj.bin", bytes);
          await expect(
            httpStore.putIfAbsent("cas/obj.bin", bytes)
          ).rejects.toThrow(ConflictError);

          // get + getRange match sliceByteRange byte-for-byte (including empty start===end range).
          expect(await httpStore.get("cas/obj.bin")).toEqual(bytes);
          const start = rangeStart % bytes.byteLength;
          const end = Math.min(bytes.byteLength, start + rangeLen);
          const expectedSlice = sliceByteRange(bytes, start, end);
          expect(await httpStore.getRange("cas/obj.bin", start, end)).toEqual(
            expectedSlice
          );
          expect(await httpStore.getRange("cas/obj.bin", start, start)).toEqual(
            new Uint8Array(0)
          );
          expect(
            await httpStore.getRange("cas/obj.bin", bytes.byteLength + 5)
          ).toEqual(new Uint8Array(0));
          expect(await httpStore.getRange("cas/obj.bin", -0.5)).toEqual(
            new Uint8Array(0)
          );

          // stat + list + delete.
          const st = await httpStore.stat("cas/obj.bin");
          expect(st?.size).toBe(bytes.byteLength);
          expect(await httpStore.list("cas/")).toEqual(["cas/obj.bin"]);
          await httpStore.delete("cas/obj.bin");
          expect(await httpStore.get("cas/obj.bin")).toBeUndefined();

          // Full DistributedStore commits + snapshot query directly over HttpObjectStore!
          const dis = openDistributedStore(httpStore);
          await dis.commit("main", [
            "begin",
            ["rel", "sensor", ["quote", ["str", "int"]]],
            ["fact", "sensor", ["quote", "s1"], val],
          ]);
          const snap = await dis.loadSnapshot("main");
          const rows = snap.query({
            args: [
              { name: "?id", tag: "var" },
              { name: "?r", tag: "var" },
            ],
            rel: "sensor",
          });
          expect(
            rows.map((r) => ({
              id: encodeWire(r.get("?id") ?? vStr("")),
              r: encodeWire(r.get("?r") ?? vStr("")),
            }))
          ).toEqual([{ id: "s1", r: val }]);
        } finally {
          await bucket.close();
        }
      }),
    { arbitrary: { runs: 10 } }
  );
});
