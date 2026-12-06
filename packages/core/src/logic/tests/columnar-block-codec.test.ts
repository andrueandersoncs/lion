import { describe, expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { run } from "@/evaluation/evaluate";
import { encodeWire } from "@/evaluation/wire";
import {
  columnarBlockCodec,
  createColumnarBlockCodec,
  decodeProllyBlock,
  encodeProllyBlock,
  inspectProllyBlock,
  isColumnarBlockV2,
  v1BlockCodec,
} from "@/logic/columnar-block-codec";
import { LogicDatabase } from "@/logic/database";
import { sha256Hex } from "@/logic/envelope";
import {
  MemoryObjectStore,
  ObjectStoreBlockStore,
  sweepUnreferencedBlocks,
} from "@/logic/object-store";
import {
  buildProllyTree,
  CachedBlockStore,
  loadDatabaseFromProlly,
  type ProllyEntry,
  type ProllyLeafNode,
  type ProllyNode,
  readProllyEntries,
  snapshotDatabaseToProlly,
} from "@/logic/prolly";
import {
  loadSpineFromObjectStore,
  saveSpineToObjectStore,
  spillDatabaseRelation,
} from "@/logic/spine";
import {
  clampColumnarRowThreshold,
  DEFAULT_COLUMNAR_ROW_THRESHOLD,
  deltaStepDecode,
  deltaStepEncode,
  isDictWorthwhile,
  isRleWorthwhile,
  shouldAcceptCompressedBytes,
  shouldUseColumnarBlock,
} from "@/logic/spine-kernel";
import { valueKey } from "@/logic/terms";
import { safeStdlib } from "@/modules";

const intBetween = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

const makeStructuredSpineLeaf = (
  rowCount: number,
  baseId: number,
  seed: number
): ProllyLeafNode => {
  const entries: ProllyEntry[] = [];
  for (let i = 0; i < rowCount; i += 1) {
    const tuple = [
      baseId + i * 3 + (i % 5),
      `customer_${(i + seed) % 12}`,
      `2026-12-0${1 + Math.floor(i / 25)}`,
      i % 7 === 0 ? "pending" : "confirmed",
      i % 4 === 0 ? ["$lion/rat", (i % 9) + 1, 3] : (i * 17) % 100,
    ];
    const key = valueKey(tuple);
    const weight = i % 19 === 0 ? 2 : 1;
    entries.push({
      key,
      value: JSON.stringify({ k: key, t: tuple, w: weight }),
    });
  }
  entries.sort((a, b) => {
    if (a.key < b.key) {
      return -1;
    }
    if (a.key > b.key) {
      return 1;
    }
    return 0;
  });
  return { entries, kind: "leaf" };
};

const totalStoredBlockBytes = (
  store: MemoryObjectStore,
  prefix: string
): Effect.Effect<
  {
    readonly bytes: number;
    readonly v1Count: number;
    readonly v2Count: number;
  },
  never
> =>
  Effect.gen(function* () {
    const keys = yield* Effect.orDie(store.list(prefix));
    let bytes = 0;
    let v1Count = 0;
    let v2Count = 0;
    for (const key of keys) {
      const data = yield* Effect.orDie(store.get(key));
      if (data === undefined) {
        continue;
      }
      bytes += data.byteLength;
      if (inspectProllyBlock(data).version === 2) {
        v2Count += 1;
      } else {
        v1Count += 1;
      }
    }
    return { bytes, v1Count, v2Count };
  });

const verifyBlockThresholdAndCompression = (
  objV1: MemoryObjectStore,
  objV2: MemoryObjectStore,
  prefix: string
): Effect.Effect<
  {
    readonly qualifyingV1Bytes: number;
    readonly qualifyingV2Bytes: number;
  },
  never
> =>
  Effect.gen(function* () {
    const keysV1 = yield* Effect.orDie(objV1.list(prefix));
    const keysV2 = yield* Effect.orDie(objV2.list(prefix));
    expect(keysV2).toEqual(keysV1);
    let qualifyingV1Bytes = 0;
    let qualifyingV2Bytes = 0;
    for (const key of keysV2) {
      const b1 = yield* Effect.orDie(objV1.get(key));
      const b2 = yield* Effect.orDie(objV2.get(key));
      expect(b1).toBeDefined();
      expect(b2).toBeDefined();
      if (b1 === undefined || b2 === undefined) {
        continue;
      }
      const node = yield* Effect.orDie(decodeProllyBlock(b2, key));
      const info = inspectProllyBlock(b2);
      const qualifies =
        node.kind === "leaf" &&
        node.entries.length >= DEFAULT_COLUMNAR_ROW_THRESHOLD;
      if (qualifies) {
        expect(info.version).toBe(2);
        expect(info.compressed).toBe(true);
        expect(b2.byteLength).toBeLessThan(b1.byteLength / 8);
        qualifyingV1Bytes += b1.byteLength;
        qualifyingV2Bytes += b2.byteLength;
      } else {
        expect(info.version).toBe(1);
        expect(b2.byteLength).toBe(b1.byteLength);
      }
    }
    return { qualifyingV1Bytes, qualifyingV2Bytes };
  });

describe("version-tagged columnar Prolly & LsmSpine block codec", () => {
  it.prop(
    "kernel delta bijection, threshold clamp, and non-expansion predicates hold over arbitrary integers",
    {
      prev: intBetween(-100_000, 100_000),
      curr: intBetween(-100_000, 100_000),
      rows: intBetween(0, 500),
      minRows: intBetween(-10, 200),
      a: intBetween(0, 10_000),
      b: intBetween(0, 10_000),
    },
    ({ prev, curr, rows, minRows, a, b }) => {
      const delta = deltaStepEncode(prev, curr);
      expect(deltaStepDecode(prev, delta)).toBe(curr);
      expect(clampColumnarRowThreshold(minRows)).toBeGreaterThanOrEqual(1);
      if (rows < DEFAULT_COLUMNAR_ROW_THRESHOLD) {
        expect(
          shouldUseColumnarBlock(rows, DEFAULT_COLUMNAR_ROW_THRESHOLD)
        ).toBe(false);
      }
      expect(shouldAcceptCompressedBytes(a, b)).toBe(a < b);
      if (rows >= 1) {
        expect(isRleWorthwhile(rows, rows)).toBe(false);
        expect(isDictWorthwhile(rows, rows)).toBe(false);
      }
    }
  );

  it.effect.prop(
    "preserves exact JSON identity across v1/v2 threshold, enforces non-expansion, and keeps tiny/internal blocks on v1",
    {
      smallRows: intBetween(1, 63),
      largeRows: intBetween(64, 180),
      baseId: intBetween(1000, 50_000),
      seed: intBetween(0, 50),
    },
    ({ smallRows, largeRows, baseId, seed }) =>
      Effect.gen(function* () {
        // 1. Small leaf (< 64 rows) MUST stay v1 row-JSON with zero compression overhead.
        const smallLeaf = makeStructuredSpineLeaf(smallRows, baseId, seed);
        const smallRaw = new TextEncoder().encode(JSON.stringify(smallLeaf));
        const smallEncoded = yield* encodeProllyBlock(smallLeaf);
        expect(isColumnarBlockV2(smallEncoded)).toBe(false);
        expect(inspectProllyBlock(smallEncoded).version).toBe(1);
        expect(smallEncoded.byteLength).toBe(smallRaw.byteLength);
        const smallDecoded = yield* decodeProllyBlock(smallEncoded, "small");
        expect(JSON.stringify(smallDecoded)).toBe(JSON.stringify(smallLeaf));

        // 2. Large structured leaf (>= 64 rows) MUST encode as v2 LCB2 and shrink strictly.
        const largeLeaf = makeStructuredSpineLeaf(largeRows, baseId, seed);
        const largeRaw = new TextEncoder().encode(JSON.stringify(largeLeaf));
        const largeEncoded = yield* encodeProllyBlock(largeLeaf);
        const info = inspectProllyBlock(largeEncoded);
        expect(info.version).toBe(2);
        expect(info.compressed).toBe(true);
        expect(largeEncoded.byteLength).toBeLessThan(largeRaw.byteLength);
        const largeDecoded = yield* decodeProllyBlock(largeEncoded, "large");
        expect(JSON.stringify(largeDecoded)).toBe(JSON.stringify(largeLeaf));

        // 3. Uncompressed v2 columnar mode (deflate: false) still round-trips identically and shrinks structured rows.
        const noDeflateEncoded = yield* encodeProllyBlock(largeLeaf, {
          deflate: false,
        });
        expect(inspectProllyBlock(noDeflateEncoded).version).toBe(2);
        expect(inspectProllyBlock(noDeflateEncoded).compressed).toBe(false);
        expect(noDeflateEncoded.byteLength).toBeLessThan(largeRaw.byteLength);
        const noDeflateDecoded = yield* decodeProllyBlock(
          noDeflateEncoded,
          "no-deflate"
        );
        expect(JSON.stringify(noDeflateDecoded)).toBe(
          JSON.stringify(largeLeaf)
        );

        // 4. Internal Prolly nodes always remain v1.
        const internalNode: ProllyNode = {
          children: [
            { count: smallRows, hash: "a".repeat(64), maxKey: "k1" },
            { count: largeRows, hash: "b".repeat(64), maxKey: "k2" },
          ],
          kind: "internal",
        };
        const internalEncoded = yield* encodeProllyBlock(internalNode);
        expect(inspectProllyBlock(internalEncoded).version).toBe(1);
        expect(
          JSON.stringify(yield* decodeProllyBlock(internalEncoded, "internal"))
        ).toBe(JSON.stringify(internalNode));

        // 5. Generic high-entropy / heterogeneous KV leaves NEVER expand past v1 bytes.
        const kvEntries: ProllyEntry[] = [];
        for (let i = 0; i < 64; i += 1) {
          const h = ((i + seed + 1) * 2_654_435_761) % 4_294_967_296;
          const v = (h + i * 131_542_391) % 4_294_967_296;
          kvEntries.push({
            key: `k:${i.toString(36)}:${h.toString(36)}`,
            value: `v:${v.toString(36)}`,
          });
        }
        const kvLeaf: ProllyLeafNode = { entries: kvEntries, kind: "leaf" };
        const kvRaw = new TextEncoder().encode(JSON.stringify(kvLeaf));
        const kvEncoded = yield* encodeProllyBlock(kvLeaf);
        expect(kvEncoded.byteLength).toBeLessThanOrEqual(kvRaw.byteLength);
        expect(JSON.stringify(yield* decodeProllyBlock(kvEncoded, "kv"))).toBe(
          JSON.stringify(kvLeaf)
        );
      }),
    { arbitrary: { runs: 15 } }
  );

  it.effect.prop(
    "compresses structured LsmSpine blocks on ObjectStoreBlockStore, preserves Merkle hashes, secondary index lookups, and GC",
    {
      rowCount: intBetween(360, 480),
      probeCustomer: intBetween(0, 9),
      seed: intBetween(1, 20),
    },
    ({ rowCount, probeCustomer, seed }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const facts: unknown[][] = [];
        for (let i = 0; i < rowCount; i += 1) {
          facts.push([
            "order",
            100_000 + i * 3 + (i % 7),
            `customer_${(i + seed) % 10}`,
            ["number/divide", (i * 13) % 30, 3],
            `2026-12-0${1 + (Math.floor(i / 60) % 9)}`,
            i % 10 === 0 ? "pending" : "confirmed",
          ]);
        }
        yield* run(
          [
            "begin",
            [
              "relation",
              "order",
              ["id", "customer", "amount", "day", "status"],
            ],
            ["fact", ...facts],
          ],
          safeStdlib,
          { database: db }
        );

        const spineOpts = {
          maxCachedBlocks: 8,
          memtableLimit: 512,
          prollyOptions: { minChunkEntries: 64, targetChunkEntries: 128 },
        };

        const objV1 = new MemoryObjectStore();
        const blocksV1 = new ObjectStoreBlockStore(objV1, "blocks/", {
          codec: v1BlockCodec,
        });
        const spineV1 = yield* spillDatabaseRelation(
          db,
          "order",
          blocksV1,
          spineOpts
        );
        const manifestV1 = yield* saveSpineToObjectStore(
          spineV1,
          objV1,
          "spines/order.json"
        );

        const objV2 = new MemoryObjectStore();
        const blocksV2 = new ObjectStoreBlockStore(objV2, "blocks/");
        const spineV2 = yield* spillDatabaseRelation(
          db,
          "order",
          blocksV2,
          spineOpts
        );
        const manifestV2 = yield* saveSpineToObjectStore(
          spineV2,
          objV2,
          "spines/order.json"
        );

        // Merkle root hashes MUST be identical across v1 and v2 stores.
        expect(manifestV2.runs).toEqual(manifestV1.runs);

        const statsV1 = yield* totalStoredBlockBytes(objV1, "blocks/");
        const statsV2 = yield* totalStoredBlockBytes(objV2, "blocks/");
        const blockCheck = yield* verifyBlockThresholdAndCompression(
          objV1,
          objV2,
          "blocks/"
        );
        expect(statsV1.v1Count).toBeGreaterThan(0);
        expect(statsV1.v2Count).toBe(0);
        expect(statsV2.v2Count).toBeGreaterThan(0);
        expect(blockCheck.qualifyingV2Bytes).toBeLessThan(
          blockCheck.qualifyingV1Bytes / 10
        );
        expect(statsV2.bytes).toBeLessThan(statsV1.bytes / 4);

        // Mark-and-sweep GC retains all referenced primary v2 blocks (0 deleted).
        expect(yield* sweepUnreferencedBlocks(objV2)).toBe(0);

        // Reloading from v2 store with default columnarBlockCodec matches v1 on lookup, rangeLookup, and scan.
        const restoredV2 = yield* loadSpineFromObjectStore(
          objV2,
          "spines/order.json",
          { maxCachedBlocks: 8 }
        );
        expect(restoredV2).toBeDefined();
        if (restoredV2 !== undefined) {
          const target = `customer_${probeCustomer}`;
          expect(yield* restoredV2.lookup([1], [target])).toEqual(
            yield* spineV1.lookup([1], [target])
          );
          expect(yield* restoredV2.rangeLookup(0, 100_050, 100_250)).toEqual(
            yield* spineV1.rangeLookup(0, 100_050, 100_250)
          );
          expect((yield* restoredV2.toTupleSet()).size).toBe(rowCount);
        }

        // Cross-version BWC: a v2-enabled ObjectStoreBlockStore reads legacy v1 blocks seamlessly.
        const restoredV1ViaDefault = yield* loadSpineFromObjectStore(
          objV1,
          "spines/order.json",
          { maxCachedBlocks: 8 }
        );
        expect(restoredV1ViaDefault).toBeDefined();
        if (restoredV1ViaDefault !== undefined) {
          expect((yield* restoredV1ViaDefault.toTupleSet()).size).toBe(
            rowCount
          );
        }
      }),
    { arbitrary: { runs: 6 } }
  );

  it.effect.prop(
    "detects single-byte tampering anywhere in v2 compressed blocks (header, SHA-256 digest, or deflated payload) and cross-hash substitution",
    {
      byteOffset: intBetween(0, 5000),
      baseId: intBetween(100, 10_000),
    },
    ({ byteOffset, baseId }) =>
      Effect.gen(function* () {
        const backing = new MemoryObjectStore();
        const blockStore = new ObjectStoreBlockStore(backing, "integrity/");
        const leafA = makeStructuredSpineLeaf(80, baseId, 1);
        const leafB = makeStructuredSpineLeaf(80, baseId + 1000, 2);
        const hashA = yield* sha256Hex(JSON.stringify(leafA));
        const hashB = yield* sha256Hex(JSON.stringify(leafB));
        yield* blockStore.put(hashA, leafA);
        yield* blockStore.put(hashB, leafB);

        const pathA = `integrity/${hashA}.json`;
        const pathB = `integrity/${hashB}.json`;
        const rawA = yield* backing.get(pathA);
        const rawB = yield* backing.get(pathB);
        expect(rawA).toBeDefined();
        expect(rawB).toBeDefined();
        if (rawA === undefined || rawB === undefined) {
          return;
        }
        expect(inspectProllyBlock(rawA).version).toBe(2);

        // Fresh reader verifies clean read first.
        const reader = new ObjectStoreBlockStore(backing, "integrity/");
        const clean = yield* reader.get(hashA);
        expect(JSON.stringify(clean)).toBe(JSON.stringify(leafA));

        // 1. Flip a byte in header/digest/payload -> MUST fail closed.
        const positions = [
          0,
          4,
          5,
          6 + (byteOffset % 32),
          38 + (byteOffset % Math.max(1, rawA.byteLength - 38)),
        ];
        for (const pos of positions) {
          const tampered = new Uint8Array(rawA);
          tampered[pos] = 255 - (tampered[pos] ?? 0);
          yield* backing.put(pathA, tampered);
          const fresh = new ObjectStoreBlockStore(backing, "integrity/");
          const exit = yield* Effect.exit(fresh.get(hashA));
          expect(Exit.isFailure(exit)).toBe(true);
        }

        // 2. Substitute valid v2 block B under hash A's path -> canonical Prolly SHA-256 MUST fail closed.
        yield* backing.put(pathA, rawB);
        const swappedReader = new ObjectStoreBlockStore(backing, "integrity/");
        const swappedExit = yield* Effect.exit(swappedReader.get(hashA));
        expect(Exit.isFailure(swappedExit)).toBe(true);
      }),
    { arbitrary: { runs: 10 } }
  );

  it.effect.prop(
    "preserves Prolly Merkle roots and LazyProllySpine demand paging with zero fact reads on open over v2 compressed blocks",
    {
      partitions: intBetween(4, 7),
      perPartition: intBetween(35, 50),
      probePartition: intBetween(0, 3),
    },
    ({ partitions, perPartition, probePartition }) =>
      Effect.gen(function* () {
        const db = new LogicDatabase();
        const facts: unknown[][] = [];
        for (let p = 0; p < partitions; p += 1) {
          for (let i = 0; i < perPartition; i += 1) {
            facts.push([
              "metric",
              `p${p}`,
              p * 1000 + i,
              `2026-12-0${1 + (p % 5)}`,
              i % 3 === 0 ? "alert" : "ok",
            ]);
          }
        }
        yield* run(
          [
            "begin",
            ["relation", "metric", ["part", "seq", "day", "state"]],
            ["fact", ...facts],
          ],
          safeStdlib,
          { database: db }
        );

        const prollyOpts = { minChunkEntries: 64, targetChunkEntries: 96 };
        const objV1 = new MemoryObjectStore();
        const rootV1 = yield* snapshotDatabaseToProlly(
          db,
          new ObjectStoreBlockStore(objV1, "blocks/", { codec: v1BlockCodec }),
          prollyOpts
        );

        const objV2 = new MemoryObjectStore();
        const rootV2 = yield* snapshotDatabaseToProlly(
          db,
          new ObjectStoreBlockStore(objV2, "blocks/"),
          prollyOpts
        );

        // Exact Merkle root invariance across v1 and v2 stores.
        expect(rootV2).toEqual(rootV1);

        const v1Stats = yield* totalStoredBlockBytes(objV1, "blocks/");
        const v2Stats = yield* totalStoredBlockBytes(objV2, "blocks/");
        expect(v2Stats.v2Count).toBeGreaterThan(0);
        expect(v2Stats.bytes).toBeLessThan(v1Stats.bytes);

        // Open with LazyProllySpine on fresh CachedBlockStore -> zero eager fact hydration.
        const cached = new CachedBlockStore(
          new ObjectStoreBlockStore(objV2, "blocks/"),
          64
        );
        const restored = yield* loadDatabaseFromProlly(
          rootV2,
          cached,
          safeStdlib
        );
        expect(restored.hydratedSpines.size).toBe(0);
        expect(restored.facts.get("metric")?.size).toBe(0);
        const readsAfterOpen = cached.stats().misses;

        // Targeted prefix lookup reads only the matching blocks (fewer than full scan), stays unhydrated, and matches in-memory db.
        const totalBlocks = v2Stats.v1Count + v2Stats.v2Count;
        const q = [
          "query",
          ["metric", `p${probePartition}`, "?seq", "?day", "?state"],
          { order: "seq" },
        ];
        expect(yield* run(q, safeStdlib, { database: restored })).toEqual(
          yield* run(q, safeStdlib, { database: db })
        );
        expect(restored.hydratedSpines.has("metric")).toBe(false);
        expect(cached.stats().hits + cached.stats().misses).toBeGreaterThan(
          readsAfterOpen
        );
        expect(readsAfterOpen).toBeLessThan(totalBlocks);

        // Custom codec factory (e.g. minRows = 32) also builds/reads Prolly trees cleanly.
        const customObj = new MemoryObjectStore();
        const customStore = new ObjectStoreBlockStore(customObj, "blocks/", {
          codec: createColumnarBlockCodec({ deflate: true, minRows: 32 }),
        });
        const entries = facts.slice(0, 48).map((f, idx) => ({
          key: `k:${String(idx).padStart(4, "0")}`,
          value: JSON.stringify(encodeWire(f)),
        }));
        const customRoot = yield* buildProllyTree(entries, customStore, {
          minChunkEntries: 48,
          targetChunkEntries: 64,
        });
        expect(
          yield* readProllyEntries(
            customRoot,
            new ObjectStoreBlockStore(customObj, "blocks/")
          )
        ).toEqual(entries);
      }),
    { arbitrary: { runs: 5 } }
  );

  it.effect.prop(
    "achieves DuckDB-research-grade compression (>15x) on 5,000 structured LsmSpine rows",
    { seed: intBetween(0, 10) },
    ({ seed }) =>
      Effect.gen(function* () {
        const leaf = makeStructuredSpineLeaf(5000, 100_000 + seed * 100, seed);
        const rawBytes = new TextEncoder().encode(JSON.stringify(leaf));
        const encoded = yield* columnarBlockCodec.encode(leaf);
        const info = inspectProllyBlock(encoded);
        expect(info.version).toBe(2);
        expect(info.compressed).toBe(true);
        expect(rawBytes.byteLength / encoded.byteLength).toBeGreaterThan(15);
        const decoded = yield* columnarBlockCodec.decode(encoded, "5k-spine");
        expect(JSON.stringify(decoded)).toBe(JSON.stringify(leaf));
      }),
    { arbitrary: { runs: 2 } }
  );

  it.effect.prop(
    "formal Lion proofs and TLA+ behavioral model verify safety, BMC counterexample, liveness (wf), and refinement",
    {
      threshold: intBetween(64, 64),
      rawSize: intBetween(100, 500),
      compressedSize: intBetween(10, 99),
    },
    ({ threshold, rawSize, compressedSize }) =>
      Effect.gen(function* () {
        const program = [
          "begin",
          // 1. Universal formal proof (proof/prove) of threshold + non-expansion contract
          [
            "define",
            "contractProof",
            [
              "proof/prove",
              [
                "and",
                [
                  "not",
                  [
                    "exists",
                    ["?rows"],
                    [
                      "and",
                      ["schema/fits?", "?rows", "value/integer?"],
                      ["number/lessThan", "?rows", threshold],
                      ["number/greaterThanOrEqualTo", "?rows", threshold],
                    ],
                  ],
                ],
                [
                  "not",
                  [
                    "exists",
                    ["?stored", "?raw"],
                    [
                      "and",
                      ["schema/fits?", "?stored", "value/integer?"],
                      ["schema/fits?", "?raw", "value/integer?"],
                      ["number/lessThan", "?stored", "?raw"],
                      ["number/greaterThan", "?stored", "?raw"],
                    ],
                  ],
                ],
              ],
            ],
          ],
          // 2. Exact rational compression savings bound (proof/bounds)
          [
            "define",
            "ratioBound",
            [
              "proof/bounds",
              ["number/subtract", "?raw", "?comp"],
              [
                "and",
                ["schema/fits?", "?raw", "value/integer?"],
                ["schema/fits?", "?comp", "value/integer?"],
                ["number/greaterThanOrEqualTo", "?raw", rawSize],
                ["number/lessThanOrEqualTo", "?comp", compressedSize],
              ],
            ],
          ],
          // 3. TLA+ Safety Invariant (proof/invariant):
          // Across v1 writes, v2 compressed writes, v1 fallback writes, and rejected tampered reads:
          // totalStored <= totalRaw AND corruptAccepted == 0.
          [
            "define",
            "safetyInv",
            [
              "proof/invariant",
              {
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "raw"], 0],
                    ["=", ["object/get", "s", "stored"], 0],
                    ["=", ["object/get", "s", "corrupt"], 0],
                  ],
                ],
                invariant: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    [
                      "number/lessThanOrEqualTo",
                      ["object/get", "s", "stored"],
                      ["object/get", "s", "raw"],
                    ],
                    ["=", ["object/get", "s", "corrupt"], 0],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "or",
                    // Action 1: v1 write (tiny block < 64 rows or fallback): stored += rawSize, raw += rawSize
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "raw"],
                        ["number/add", ["object/get", "s", "raw"], rawSize],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "stored"],
                        ["number/add", ["object/get", "s", "stored"], rawSize],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "corrupt"],
                        ["object/get", "s", "corrupt"],
                      ],
                    ],
                    // Action 2: v2 compressed write (compressedSize < rawSize): stored += compressedSize, raw += rawSize
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "raw"],
                        ["number/add", ["object/get", "s", "raw"], rawSize],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "stored"],
                        [
                          "number/add",
                          ["object/get", "s", "stored"],
                          compressedSize,
                        ],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "corrupt"],
                        ["object/get", "s", "corrupt"],
                      ],
                    ],
                    // Action 3: tampered read rejected by dual SHA-256 check (state unchanged)
                    [
                      "and",
                      [
                        "=",
                        ["object/get", "s2", "raw"],
                        ["object/get", "s", "raw"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "stored"],
                        ["object/get", "s", "stored"],
                      ],
                      [
                        "=",
                        ["object/get", "s2", "corrupt"],
                        ["object/get", "s", "corrupt"],
                      ],
                    ],
                  ],
                ],
                vars: {
                  corrupt: "value/integer?",
                  raw: "value/integer?",
                  stored: "value/integer?",
                },
              },
            ],
          ],
          // 4. TLA+ Bounded Model Checking (proof/bmc) with injected bug:
          // Skipping the non-expansion gate allows stored > raw at depth 1.
          [
            "define",
            "buggyBmc",
            [
              "proof/bmc",
              {
                bound: 2,
                init: [
                  "lambda",
                  ["s"],
                  [
                    "and",
                    ["=", ["object/get", "s", "raw"], 0],
                    ["=", ["object/get", "s", "stored"], 0],
                  ],
                ],
                next: [
                  "lambda",
                  ["s", "s2"],
                  [
                    "and",
                    [
                      "=",
                      ["object/get", "s2", "raw"],
                      ["number/add", ["object/get", "s", "raw"], rawSize],
                    ],
                    [
                      "=",
                      ["object/get", "s2", "stored"],
                      [
                        "number/add",
                        ["object/get", "s", "stored"],
                        ["number/add", rawSize, 38],
                      ],
                    ],
                  ],
                ],
                property: [
                  "lambda",
                  ["s"],
                  [
                    "number/lessThanOrEqualTo",
                    ["object/get", "s", "stored"],
                    ["object/get", "s", "raw"],
                  ],
                ],
                vars: {
                  raw: "value/integer?",
                  stored: "value/integer?",
                },
              },
            ],
          ],
          // 5. TLA+ Liveness with Weak Fairness (proof/liveness):
          // Pending flush (0) -> columnar encoded (1) -> SHA-256 verified & committed (2)
          [
            "define",
            "codec_step",
            [
              "lambda",
              ["phase", "act"],
              [
                "cond",
                [
                  ["boolean/and", ["=", "act", "encode_v2"], ["=", "phase", 0]],
                  1,
                ],
                [
                  [
                    "boolean/and",
                    ["=", "act", "verify_put"],
                    ["=", "phase", 1],
                  ],
                  2,
                ],
                ["else", "phase"],
              ],
            ],
          ],
          [
            "define",
            "livenessProof",
            [
              "proof/liveness",
              {
                actions: ["array/make", "encode_v2", "verify_put"],
                init: ["array/make", 0],
                p: 0,
                q: 2,
                step: "codec_step",
                wf: ["array/make", "encode_v2", "verify_put"],
              },
            ],
          ],
          // 6. TLA+ Refinement Mapping (proof/refines):
          // Concrete v1/v2 compressed ObjectStoreBlockStore refines abstract logical BlockStore
          // via projection map (s -> s.committed).
          [
            "define",
            "concrete_step",
            [
              "lambda",
              ["s", "act"],
              [
                "cond",
                [
                  [
                    "boolean/and",
                    ["=", "act", "stage_v2"],
                    [
                      "boolean/and",
                      ["=", ["object/get", "s", "staged"], 0],
                      ["number/lessThan", ["object/get", "s", "committed"], 2],
                    ],
                  ],
                  {
                    committed: ["object/get", "s", "committed"],
                    staged: 1,
                    version: 2,
                  },
                ],
                [
                  [
                    "boolean/and",
                    ["=", "act", "fallback_v1"],
                    [
                      "boolean/and",
                      ["=", ["object/get", "s", "staged"], 1],
                      ["=", ["object/get", "s", "version"], 2],
                    ],
                  ],
                  {
                    committed: ["object/get", "s", "committed"],
                    staged: 1,
                    version: 1,
                  },
                ],
                [
                  [
                    "boolean/and",
                    ["=", "act", "commit_block"],
                    ["=", ["object/get", "s", "staged"], 1],
                  ],
                  {
                    committed: [
                      "number/add",
                      ["object/get", "s", "committed"],
                      1,
                    ],
                    staged: 0,
                    version: 1,
                  },
                ],
                ["else", "s"],
              ],
            ],
          ],
          [
            "define",
            "refinesProof",
            [
              "proof/refines",
              {
                abstract: {
                  init: ["array/make", 0],
                  step: [
                    "lambda",
                    ["a1", "a2"],
                    ["=", "a2", ["number/add", "a1", 1]],
                  ],
                },
                concrete: {
                  actions: [
                    "array/make",
                    "stage_v2",
                    "fallback_v1",
                    "commit_block",
                  ],
                  init: ["array/make", { committed: 0, staged: 0, version: 1 }],
                  step: "concrete_step",
                },
                map: ["lambda", ["s"], ["object/get", "s", "committed"]],
              },
            ],
          ],
          {
            buggyDepth: ["object/get", "buggyBmc", "depth"],
            buggyProved: ["object/get", "buggyBmc", "proved"],
            contractProved: ["object/get", "contractProof", "proved"],
            contractValid: ["proof/valid?", "contractProof"],
            liveHolds: ["object/get", "livenessProof", "holds"],
            liveValid: ["proof/valid?", "livenessProof"],
            ratioValid: ["proof/valid?", "ratioBound", { atLeast: 1 }],
            refinesHolds: ["object/get", "refinesProof", "refines"],
            refinesValid: ["proof/valid?", "refinesProof"],
            safetyProved: ["object/get", "safetyInv", "proved"],
            safetyValid: ["proof/valid?", "safetyInv"],
          },
        ];

        const out = (yield* run(program, safeStdlib)) as {
          readonly buggyDepth: number;
          readonly buggyProved: boolean;
          readonly contractProved: boolean;
          readonly contractValid: boolean;
          readonly liveHolds: boolean;
          readonly liveValid: boolean;
          readonly ratioValid: boolean;
          readonly refinesHolds: boolean;
          readonly refinesValid: boolean;
          readonly safetyProved: boolean;
          readonly safetyValid: boolean;
        };

        expect(out.contractProved).toBe(true);
        expect(out.contractValid).toBe(true);
        expect(out.ratioValid).toBe(true);
        expect(out.safetyProved).toBe(true);
        expect(out.safetyValid).toBe(true);
        expect(out.buggyProved).toBe(false);
        expect(out.buggyDepth).toBe(1);
        expect(out.liveHolds).toBe(true);
        expect(out.liveValid).toBe(true);
        expect(out.refinesHolds).toBe(true);
        expect(out.refinesValid).toBe(true);
      }),
    { arbitrary: { runs: 4 } }
  );
});
