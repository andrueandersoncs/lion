/**
 * Property-based tests for @lionlang/cli object-store-native SPANN/IVF+RaBitQ
 * ANN vector cluster directory, two-level paged slab directory, <= 4-wave cold
 * byte-range search, persistent BM25 hybrid RRF fusion, db/filter, and excise()
 * tombstone enforcement.
 */
import { describe, expect, it } from "@effect/vitest";
import { run } from "@lionlang/core/evaluation/evaluate";
import { exciseDatabase, LogicDatabase } from "@lionlang/core/logic/database";
import {
  MemoryObjectStore,
  type ObjectStore,
} from "@lionlang/core/logic/object-store";
import { stdlib } from "@lionlang/core/modules";
import { Arbitrary, Effect, Schema } from "effect";
import {
  createObjectStoreVectorIndex,
  nextPowerOfTwo,
  rabitqEncodeResidual,
  rabitqEstimateDistance,
  rabitqRotate,
  type VectorRecordInput,
  vectorDot,
  vectorNorm,
} from "../vector-ann.ts";
import {
  annRerankBudget,
  clampAnnNprobe,
  clampAnnTopK,
  pagedSlabPageCount,
  rabitqCandidateSurvivesPruning,
  shouldUsePagedDirectory,
  waveBudgetWithinLimit,
} from "../vector-ann-kernel.ts";

const int = (minimum: number, maximum: number) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** Wraps an ObjectStore to verify zero full-slab GETs and measure byte-range reads. */
const wrapInstrumentedStore = (inner: MemoryObjectStore) => {
  const fullGets: string[] = [];
  const rangeGets: {
    readonly end?: number;
    readonly path: string;
    readonly start: number;
  }[] = [];
  const store: ObjectStore = {
    delete: (path) => inner.delete(path),
    get: (path) => {
      fullGets.push(path);
      return inner.get(path);
    },
    getRange: (path, start, end) => {
      rangeGets.push(
        end === undefined ? { path, start } : { end, path, start }
      );
      return inner.getRange(path, start, end);
    },
    list: (prefix) => inner.list(prefix),
    put: (path, data) => inner.put(path, data),
    putIfNotExists: (path, data) => inner.putIfNotExists(path, data),
  };
  return { fullGets, rangeGets, store };
};

/** Generates a deterministic well-separated synthetic embedding around a cluster basis. */
const clusterVector = (
  dim: number,
  clusterIdx: number,
  jitterSeed: number
): readonly number[] => {
  const out: number[] = [];
  for (let d = 0; d < dim; d += 1) {
    const primary = d === clusterIdx % dim ? 4.0 : 0.0;
    const secondary = d === (clusterIdx * 3 + 1) % dim ? 1.5 : 0.0;
    const noise =
      (((jitterSeed * 31 + d * 17 + clusterIdx * 13) % 19) - 9) * 0.015;
    out.push(primary + secondary + noise);
  }
  return out;
};

describe("@lionlang/cli object-store SPANN/IVF+RaBitQ ANN & hybrid BM25 RRF", () => {
  it.prop(
    "vector-ann-kernel enforces nprobe/topK clamping, rerank budget, paged directory coverage, <= 4 wave limit, and zero-false-pruning RaBitQ bounds",
    {
      cap: int(0, 200),
      clusters: int(-5, 100),
      lb: int(0, 5000),
      minEntries: int(-2, 40),
      nprobe: int(-5, 120),
      pageSize: int(-2, 32),
      req: int(-5, 300),
      topK: int(-5, 100),
      ub: int(0, 5000),
      waves: int(-2, 10),
    },
    ({
      cap,
      clusters,
      lb,
      minEntries,
      nprobe,
      pageSize,
      req,
      topK,
      ub,
      waves,
    }) => {
      const p = clampAnnNprobe(nprobe, clusters);
      if (clusters <= 0) {
        expect(p).toBe(0);
      } else {
        expect(p).toBeGreaterThanOrEqual(1);
        expect(p).toBeLessThanOrEqual(clusters);
      }

      const k = clampAnnTopK(topK, cap);
      if (cap <= 0) {
        expect(k).toBe(0);
      } else {
        expect(k).toBeGreaterThanOrEqual(1);
        expect(k).toBeLessThanOrEqual(cap);
      }

      const budget = annRerankBudget(topK, req, cap);
      expect(budget).toBeGreaterThanOrEqual(0);
      expect(budget).toBeLessThanOrEqual(cap);
      if (topK >= 0 && topK <= cap) {
        expect(budget).toBeGreaterThanOrEqual(topK);
        expect(annRerankBudget(topK, 0, cap)).toBe(topK);
      }

      const pages = pagedSlabPageCount(clusters, pageSize);
      const effPage = pageSize <= 1 ? 1 : pageSize;
      if (clusters <= 0) {
        expect(pages).toBe(0);
      } else {
        expect(pages * effPage).toBeGreaterThanOrEqual(clusters);
        expect((pages - 1) * effPage).toBeLessThan(clusters);
      }

      const paged = shouldUsePagedDirectory(clusters, minEntries);
      expect(paged).toBe(
        clusters >= 1 && minEntries >= 1 && clusters >= minEntries
      );
      if (minEntries >= 1) {
        expect(shouldUsePagedDirectory(minEntries, minEntries)).toBe(true);
        expect(shouldUsePagedDirectory(minEntries - 1, minEntries)).toBe(false);
      }

      expect(waveBudgetWithinLimit(waves, 4)).toBe(waves >= 0 && waves <= 4);
      expect(waveBudgetWithinLimit(4, 4)).toBe(true);
      expect(waveBudgetWithinLimit(5, 4)).toBe(false);
      expect(waveBudgetWithinLimit(-1, 4)).toBe(false);

      expect(rabitqCandidateSurvivesPruning(lb, ub)).toBe(lb <= ub);
      expect(rabitqCandidateSurvivesPruning(ub, ub)).toBe(true);
      expect(rabitqCandidateSurvivesPruning(ub + 1, ub)).toBe(false);
    },
    { arbitrary: { runs: 50 } }
  );

  it.prop(
    "FWHT rabitqRotate preserves L2 norms and inner products exactly and RaBitQ 1-bit codes yield bounded estimates",
    {
      a0: int(-20, 20),
      a1: int(-20, 20),
      a2: int(-20, 20),
      a3: int(-20, 20),
      b0: int(-20, 20),
      b1: int(-20, 20),
      b2: int(-20, 20),
      b3: int(-20, 20),
      dim: int(4, 16),
      seed: int(1, 100_000),
    },
    ({ a0, a1, a2, a3, b0, b1, b2, b3, dim, seed }) => {
      const baseA = [a0, a1, a2, a3];
      const baseB = [b0, b1, b2, b3];
      const vecA = Array.from(
        { length: dim },
        (_, i) => (baseA[i % 4] ?? 0) * 0.25 + (i % 3) * 0.1
      );
      const vecB = Array.from(
        { length: dim },
        (_, i) => (baseB[i % 4] ?? 0) * 0.25 - (i % 2) * 0.1
      );
      const padded = nextPowerOfTwo(dim);
      const rotA = rabitqRotate(vecA, padded, seed);
      const rotB = rabitqRotate(vecB, padded, seed);

      expect(rotA.length).toBe(padded);
      expect(Math.abs(vectorNorm(rotA) - vectorNorm(vecA))).toBeLessThan(1e-9);
      expect(
        Math.abs(vectorDot(rotA, rotB) - vectorDot(vecA, vecB))
      ).toBeLessThan(1e-9);

      const zero = new Array<number>(padded).fill(0);
      const enc = rabitqEncodeResidual(rotA, zero);
      expect(enc.code.byteLength).toBe(Math.ceil(padded / 8));
      expect(enc.correction).toBeGreaterThanOrEqual(
        1 / Math.sqrt(padded) - 1e-9
      );
      expect(enc.correction).toBeLessThanOrEqual(1 + 1e-9);

      const est = rabitqEstimateDistance(
        rotB,
        vectorNorm(rotB),
        enc.code,
        0,
        padded,
        enc.resNorm,
        enc.correction
      );
      expect(est.lowerBoundSq).toBeLessThanOrEqual(est.estDistSq + 1e-9);
      expect(est.lowerBoundSq).toBeGreaterThanOrEqual(0);
    },
    { arbitrary: { runs: 40 } }
  );

  it.effect.prop(
    "paged slab directory executes cold ObjectStore ANN search in <= 4 waves via byte-range reads with zero full-slab GETs and exact nearest-neighbor recall",
    {
      dim: int(8, 12),
      seed: int(1, 50_000),
      targetCluster: int(0, 5),
    },
    ({ dim, seed, targetCluster }) =>
      Effect.gen(function* () {
        const inner = new MemoryObjectStore();
        const { fullGets, rangeGets, store } = wrapInstrumentedStore(inner);
        const index = createObjectStoreVectorIndex({
          dim,
          metric: "cosine",
          pageSize: 2,
          pagedMinEntries: 4,
          prefix: `ann-paged-${seed}`,
          rotationSeed: seed,
          store,
          targetClusterSize: 3,
        });

        const records: VectorRecordInput[] = [];
        for (let c = 0; c < 6; c += 1) {
          for (let j = 0; j < 3; j += 1) {
            records.push({
              id: `doc-c${c}-j${j}`,
              metadata: { cluster: c, tenant: c % 2 === 0 ? "alpha" : "beta" },
              vector: clusterVector(dim, c, seed + j),
            });
          }
        }
        const upserted = yield* index.upsert(records);
        expect(upserted.paged).toBe(true);
        expect(upserted.clusterCount).toBeGreaterThanOrEqual(4);

        fullGets.length = 0;
        rangeGets.length = 0;

        const targetId = `doc-c${targetCluster}-j1`;
        const queryVec = clusterVector(dim, targetCluster, seed + 1);
        const res = yield* index.vectorSearch(queryVec, {
          cellProbes: 2,
          limit: 3,
          nprobe: 4,
        });

        expect(res.stats.usedPagedDirectory).toBe(true);
        expect(res.stats.waves).toBeLessThanOrEqual(4);
        expect(res.stats.withinWaveBudget).toBe(true);
        expect(res.stats.pagesRead).toBeGreaterThanOrEqual(1);
        expect(res.stats.pagesRead).toBeLessThanOrEqual(2);
        expect(res.stats.rangeReads).toBeGreaterThanOrEqual(3);
        expect(rangeGets.length).toBe(res.stats.rangeReads);

        // Zero full-object GETs on .bfv slabs or paged directory .bin blobs!
        const fullSlabReads = fullGets.filter(
          (p) => p.endsWith(".bfv") || p.endsWith(".bin")
        );
        expect(fullSlabReads).toEqual([]);

        expect(res.hits.length).toBeGreaterThanOrEqual(1);
        expect(res.hits[0]?.id).toBe(targetId);
        expect(res.hits[0]?.distance ?? 1).toBeLessThan(1e-5);
      }),
    { arbitrary: { runs: 12 } }
  );

  it.effect.prop(
    "hybridSearch fuses persistent BM25 segments + ANN via opt-in RRF while strictly enforcing db/filter, live LogicDatabase excise(), tombstones, and recluster compaction",
    {
      seed: int(1, 50_000),
      targetIdx: int(0, 3),
    },
    ({ seed, targetIdx }) =>
      Effect.gen(function* () {
        const inner = new MemoryObjectStore();
        const index = createObjectStoreVectorIndex({
          dim: 8,
          metric: "cosine",
          pagedMinEntries: 100,
          prefix: `ann-hybrid-${seed}`,
          rotationSeed: seed,
          store: inner,
          targetClusterSize: 3,
        });

        const db = new LogicDatabase();
        yield* run(
          [
            "begin",
            ["relation", "doc", ["id", "tenant"], { key: ["id"] }],
            [
              "fact",
              ["doc", "doc-0", "alpha"],
              ["doc", "doc-1", "alpha"],
              ["doc", "doc-2", "alpha"],
              ["doc", "doc-3", "alpha"],
              ["doc", "doc-secret", "beta"],
              ["doc", "doc-tomb", "alpha"],
            ],
          ] as never,
          stdlib as never,
          { database: db }
        );

        const records: VectorRecordInput[] = [
          {
            id: "doc-0",
            metadata: { tenant: "alpha" },
            text: "quarterly renewal pricing governance contract",
            vector: clusterVector(8, 0, seed),
          },
          {
            id: "doc-1",
            metadata: { tenant: "alpha" },
            text: "enterprise billing telemetry invoice schedule",
            vector: clusterVector(8, 1, seed),
          },
          {
            id: "doc-2",
            metadata: { tenant: "alpha" },
            text: "security compliance audit attestation evidence",
            vector: clusterVector(8, 2, seed),
          },
          {
            id: "doc-3",
            metadata: { tenant: "alpha" },
            text: "deployment failover replication checkpoint wal",
            vector: clusterVector(8, 3, seed),
          },
          {
            id: "doc-secret",
            metadata: { tenant: "beta" },
            text: "quarterly renewal pricing governance contract secret beta",
            vector: clusterVector(8, targetIdx, seed),
          },
          {
            id: "doc-tomb",
            metadata: { tenant: "alpha" },
            text: "quarterly renewal pricing governance contract tombstoned",
            vector: clusterVector(8, targetIdx, seed),
          },
        ];

        yield* index.upsert(records);

        // Tombstone doc-tomb in the object store manifest.
        yield* index.tombstone(["doc-tomb"]);

        // Excise doc-target from LogicDatabase (simulating GDPR / legal excision).
        const excisedId = `doc-${targetIdx}`;
        const exc = yield* exciseDatabase(
          db,
          (d) => d.relation === "doc" && d.tuple[0] === excisedId,
          "gdpr-erasure"
        );
        expect(exc.excisedCount).toBeGreaterThanOrEqual(1);

        const hybrid = yield* index.hybridSearch(
          clusterVector(8, targetIdx, seed),
          "quarterly renewal pricing governance contract",
          {
            database: db,
            filter: (_id, meta) => meta?.tenant === "alpha",
            limit: 6,
            nprobe: 6,
            relationName: "doc",
          }
        );

        // Neither tombstoned, excised, nor beta-tenant docs may EVER surface!
        const allIds = new Set<string>([
          ...hybrid.hits.map((h) => String(h.id)),
          ...hybrid.vectorHits.map((h) => h.id),
          ...hybrid.bm25Hits.map((h) => String(h.id)),
        ]);
        expect(allIds.has("doc-tomb")).toBe(false);
        expect(allIds.has("doc-secret")).toBe(false);
        expect(allIds.has(excisedId)).toBe(false);
        expect(hybrid.hits.length).toBeGreaterThanOrEqual(1);
        expect(hybrid.stats.withinWaveBudget).toBe(true);

        // Recluster permanently purges tombstoned vectors while preserving live docs.
        const compacted = yield* index.recluster();
        expect(compacted.purgedTombstones).toBe(1);
        expect(compacted.liveDocs).toBe(5);
        const afterManifest = yield* index.loadManifest();
        expect(afterManifest?.tombstones).toEqual([]);
      }),
    { arbitrary: { runs: 10 } }
  );
});
