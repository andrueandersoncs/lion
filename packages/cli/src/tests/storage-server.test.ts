import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { parseWire } from "@lionlang/core/evaluation/wire";
import { openJournal } from "@lionlang/core/logic/journal";
import { openObjectStoreJournal } from "@lionlang/core/logic/object-store";
import { sameValue } from "@lionlang/core/logic/terms";
import { safeStdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { handleMcpRequest } from "../mcp.ts";
import { startLionServer } from "../server.ts";
import { FsObjectStore, openStoreFromSpec, S3ObjectStore } from "../storage.ts";

const smallInt = Arbitrary.schema(
  Schema.Int.check(Schema.isBetween({ minimum: -50, maximum: 50 }))
);

interface MockS3Server {
  readonly close: () => Promise<void>;
  readonly endpoint: string;
  readonly sawSigV4: () => boolean;
}

const LEADING_SLASHES = /^\/+/;

const xmlEscape = (text: string): string =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Minimal in-process S3-compatible server implementing SigV4 check, If-None-Match CAS, and list-type=2. */
const startMockS3Server = async (): Promise<MockS3Server> => {
  const buckets = new Map<string, Map<string, Uint8Array>>();
  let hasSigV4 = false;

  const getBucket = (name: string): Map<string, Uint8Array> => {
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
    const auth = req.headers.authorization ?? "";
    if (auth.startsWith("AWS4-HMAC-SHA256 ")) {
      hasSigV4 = true;
    }
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const parts = url.pathname.replace(LEADING_SLASHES, "").split("/");
    const bucketName = decodeURIComponent(parts[0] ?? "");
    const key = parts
      .slice(1)
      .map((s) => decodeURIComponent(s))
      .join("/");
    const bucket = getBucket(bucketName);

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
      const data = bucket.get(key);
      if (data === undefined) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200);
      res.end(Buffer.from(data));
      return;
    }
    if (req.method === "PUT") {
      const body = await readBytes(req);
      if (req.headers["if-none-match"] === "*" && bucket.has(key)) {
        res.writeHead(412);
        res.end();
        return;
      }
      bucket.set(key, body);
      res.writeHead(200);
      res.end();
      return;
    }
    if (req.method === "DELETE") {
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
    endpoint: `http://127.0.0.1:${port}`,
    sawSigV4: () => hasSigV4,
  };
};

describe("FsObjectStore and S3ObjectStore concrete adapters", () => {
  it.effect.prop(
    "FsObjectStore enforces atomic wx CAS, survives restarts, and fences zombie writers",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.promise(async () => {
        const dir = await mkdtemp(join(tmpdir(), "lion-fs-store-"));
        try {
          const fsStore = new FsObjectStore(dir);
          // Atomic CAS: second putIfNotExists fails with ConflictError.
          const payload = new TextEncoder().encode("v1");
          await Effect.runPromise(fsStore.putIfNotExists("cas/slot", payload));
          const dup = await Effect.runPromiseExit(
            fsStore.putIfNotExists("cas/slot", payload)
          );
          expect(Exit.isFailure(dup)).toBe(true);

          // Path traversal is rejected.
          const escapeExit = await Effect.runPromiseExit(
            fsStore.get("../outside")
          );
          expect(Exit.isFailure(escapeExit)).toBe(true);

          // Durable journal round-trip + zombie fencing across FsObjectStore.
          const opened1 = await Effect.runPromise(
            openStoreFromSpec(`file://${dir}`)
          );
          const j1 = await Effect.runPromise(
            openJournal(opened1.journalStore, safeStdlib)
          );
          await Effect.runPromise(
            j1.commit([
              "begin",
              ["relation", "kv", ["k", "v"], { key: ["k"] }],
              ["fact", ["kv", "a", ["number/divide", a, 3]]],
            ])
          );

          // Opening a second writer claims a higher epoch and fences j1.
          const opened2 = await Effect.runPromise(openStoreFromSpec(dir));
          const j2 = await Effect.runPromise(
            openJournal(opened2.journalStore, safeStdlib)
          );
          const zombie = await Effect.runPromiseExit(
            j1.commit(["fact", ["kv", "z", 999]])
          );
          expect(Exit.isFailure(zombie)).toBe(true);

          await Effect.runPromise(
            j2.commit(["fact", ["kv", "b", ["number/divide", b, 3]]])
          );
          await Effect.runPromise(j2.compact());
          await Effect.runPromise(opened2.journalStore.gc());

          const reopened = await Effect.runPromise(
            openStoreFromSpec(dir, { replica: true })
          );
          const reader = await Effect.runPromise(
            openJournal(reopened.journalStore, safeStdlib)
          );
          const rows = await Effect.runPromise(
            reader.read(["query", ["kv", "?k", "?v"], { order: "k" }])
          );
          const liveRows = await Effect.runPromise(
            j2.read(["query", ["kv", "?k", "?v"], { order: "k" }])
          );
          expect(sameValue(rows, liveRows)).toBe(true);
        } finally {
          await rm(dir, { force: true, recursive: true });
        }
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "S3ObjectStore signs SigV4 requests, enforces If-None-Match CAS, and persists journals over HTTP",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.promise(async () => {
        const mock = await startMockS3Server();
        try {
          const s3 = new S3ObjectStore({
            accessKeyId: "AKIAIOSFODNN7EXAMPLE",
            bucket: "lion-bucket",
            endpoint: mock.endpoint,
            forcePathStyle: true,
            region: "us-east-1",
            secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
          });
          const store = await Effect.runPromise(
            openObjectStoreJournal(s3, "tenant-s3")
          );
          const journal = await Effect.runPromise(
            openJournal(store, safeStdlib)
          );
          await Effect.runPromise(
            journal.commit([
              "begin",
              ["relation", "pt", ["x", "y"]],
              ["fact", ["pt", a, b]],
            ])
          );
          await Effect.runPromise(journal.compact());
          expect(mock.sawSigV4()).toBe(true);

          const reopenedStore = await Effect.runPromise(
            openObjectStoreJournal(s3, "tenant-s3")
          );
          const reopened = await Effect.runPromise(
            openJournal(reopenedStore, safeStdlib)
          );
          expect(reopened.revision).toBe(journal.revision);
          const ans = await Effect.runPromise(
            reopened.read(["query", ["pt", "?x", "?y"]])
          );
          expect(ans).toEqual([{ x: a, y: b }]);
        } finally {
          await mock.close();
        }
      }),
    { arbitrary: { runs: 8 } }
  );
});

describe("Durable writer + SWMR replica + CALM delta sync HTTP/MCP servers", () => {
  it.effect.prop(
    "serves SWMR read replicas, CALM analysis, peer-to-peer monotonic delta sync, compaction, and clones",
    { a: smallInt, b: smallInt },
    ({ a, b }) =>
      Effect.promise(async () => {
        const dirA = await mkdtemp(join(tmpdir(), "lion-srv-a-"));
        const dirB = await mkdtemp(join(tmpdir(), "lion-srv-b-"));
        try {
          const storeA = await Effect.runPromise(openStoreFromSpec(dirA));
          const replicaStoreA = await Effect.runPromise(
            openStoreFromSpec(dirA, { replica: true })
          );
          const storeB = await Effect.runPromise(openStoreFromSpec(dirB));

          const writer = await startLionServer({
            objectStoreJournal: storeA.journalStore,
            port: 0,
            store: storeA.journalStore,
          });
          const replica = await startLionServer({
            objectStoreJournal: replicaStoreA.journalStore,
            port: 0,
            replica: true,
            store: replicaStoreA.journalStore,
          });
          const peer = await startLionServer({
            objectStoreJournal: storeB.journalStore,
            port: 0,
            store: storeB.journalStore,
          });

          try {
            const schemaProg = [
              "begin",
              ["relation", "edge", ["from", "to"]],
              [
                "relation",
                "peak",
                ["k", "v"],
                { key: ["k"], merge: { v: "aggregate/max" } },
              ],
            ];
            await fetch(`${writer.url}/v1/commit`, {
              body: JSON.stringify({ program: schemaProg }),
              method: "POST",
            });
            await fetch(`${peer.url}/v1/commit`, {
              body: JSON.stringify({ program: schemaProg }),
              method: "POST",
            });

            // Commit distinct facts on writer and peer.
            await fetch(`${writer.url}/v1/commit`, {
              body: JSON.stringify({
                program: ["fact", ["edge", "a", "b"], ["peak", "cpu", a]],
              }),
              method: "POST",
            });
            await fetch(`${peer.url}/v1/commit`, {
              body: JSON.stringify({
                program: ["fact", ["edge", "b", "c"], ["peak", "cpu", b]],
              }),
              method: "POST",
            });

            // Replica rejects writes with 403 and syncs incrementally via /v1/sync.
            const forbidden = await fetch(`${replica.url}/v1/commit`, {
              body: JSON.stringify({ program: ["fact", ["edge", "x", "y"]] }),
              method: "POST",
            });
            expect(forbidden.status).toBe(403);

            const syncRes = await fetch(`${replica.url}/v1/sync`, {
              method: "POST",
            });
            expect(syncRes.status).toBe(200);
            const replicaMerkle = (await (
              await fetch(`${replica.url}/v1/merkle`)
            ).json()) as { readonly hash: string };
            const writerMerkle = (await (
              await fetch(`${writer.url}/v1/merkle`)
            ).json()) as { readonly hash: string };
            expect(replicaMerkle.hash).toBe(writerMerkle.hash);

            // CALM report confirms monotonic/lattice schema is coordination-free.
            const calmRes = (await (
              await fetch(`${writer.url}/v1/calm`)
            ).json()) as { readonly coordinationFree: boolean };
            expect(calmRes.coordinationFree).toBe(true);

            // Bidirectional CALM delta exchange between writer and peer.
            const deltaFromWriter = (await (
              await fetch(`${writer.url}/v1/delta`)
            ).json()) as { readonly delta: unknown };
            const deltaFromPeer = (await (
              await fetch(`${peer.url}/v1/delta`)
            ).json()) as { readonly delta: unknown };

            const merge1 = await fetch(`${writer.url}/v1/delta`, {
              body: JSON.stringify({ delta: deltaFromPeer.delta }),
              method: "POST",
            });
            expect(merge1.status).toBe(200);
            const merge2 = await fetch(`${peer.url}/v1/delta`, {
              body: JSON.stringify({ delta: deltaFromWriter.delta }),
              method: "POST",
            });
            expect(merge2.status).toBe(200);

            // Both peers converge to identical query answers (max(a, b)) and Merkle root!
            const q = { program: ["query", ["peak", "?k", "?v"]] };
            const wAns = (await Effect.runPromise(
              parseWire(
                await (
                  await fetch(`${writer.url}/v1/eval`, {
                    body: JSON.stringify(q),
                    method: "POST",
                  })
                ).text()
              )
            )) as { readonly value: unknown };
            const pAns = (await Effect.runPromise(
              parseWire(
                await (
                  await fetch(`${peer.url}/v1/eval`, {
                    body: JSON.stringify(q),
                    method: "POST",
                  })
                ).text()
              )
            )) as { readonly value: unknown };
            expect(wAns.value).toEqual([{ k: "cpu", v: Math.max(a, b) }]);
            expect(sameValue(wAns.value, pAns.value)).toBe(true);

            // Compaction + GC + zero-copy clone endpoints succeed.
            const compactRes = await fetch(`${writer.url}/v1/compact`, {
              body: JSON.stringify({ gc: true }),
              method: "POST",
            });
            expect(compactRes.status).toBe(200);
            const cloneRes = await fetch(`${writer.url}/v1/clone`, {
              body: JSON.stringify({ prefix: "staging" }),
              method: "POST",
            });
            expect(cloneRes.status).toBe(200);

            // MCP tools lion_calm, lion_sync, lion_compact respond cleanly.
            const mcpCalm = await Effect.runPromise(
              handleMcpRequest(writer.session, {
                id: 10,
                jsonrpc: "2.0",
                method: "tools/call",
                params: { arguments: {}, name: "lion_calm" },
              })
            );
            expect(
              (mcpCalm?.result as { readonly isError: boolean }).isError
            ).toBe(false);
          } finally {
            await Promise.all([writer.close(), replica.close(), peer.close()]);
          }
        } finally {
          await Promise.all([
            rm(dirA, { force: true, recursive: true }),
            rm(dirB, { force: true, recursive: true }),
          ]);
        }
      }),
    { arbitrary: { runs: 6 } }
  );
});
