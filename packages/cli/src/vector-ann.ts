/**
 * Object-store-native SPANN/IVF+RaBitQ ANN vector cluster directory with two-level paged slab directory, <= 4-wave byte-range cold search, persistent BM25 lexical segments, opt-in hybrid RRF fusion, and strict db/filter + excise() tombstone enforcement for @lionlang/cli (strictly outside @lionlang/core).
 */

import { LogicError } from "@lionlang/core/errors/evaluation";
import type { LogicDatabase } from "@lionlang/core/logic/database";
import { sha256Hex } from "@lionlang/core/logic/envelope";
import {
  type ObjectStore,
  readObjectRange,
} from "@lionlang/core/logic/object-store";
import {
  DEFAULT_RRF_K,
  fuseRrfLists,
  type SearchHit,
} from "@lionlang/core/logic/search-index";
import { Effect } from "effect";
import {
  type AnnClusterDescriptor,
  type AnnDistanceMetric,
  type AnnPagedDirectoryRef,
  type AnnSuperCell,
  buildBm25Segment,
  buildBuiltClusters,
  buildPagedSlabDirectory,
  bytesToHex,
  collectDatabaseLiveIds,
  decodeJsonObject,
  distanceToScore,
  encodeJsonBytes,
  exactDistance,
  hexToBytes,
  nextPowerOfTwo,
  type PersistedBm25Segment,
  packClusterSlab,
  prepareVector,
  rabitqEstimateDistance,
  rabitqRotate,
  readFloat32SliceVector,
  scoreBm25Segments,
  sqL2Distance,
  type VectorRecordInput,
  vectorNorm,
} from "./vector-ann-codec.ts";
import {
  annRerankBudget,
  clampAnnNprobe,
  clampAnnTopK,
  rabitqCandidateSurvivesPruning,
  shouldUsePagedDirectory,
  waveBudgetWithinLimit,
} from "./vector-ann-kernel.ts";

export {
  type AnnClusterDescriptor,
  type AnnDistanceMetric,
  type AnnPagedDirectoryRef,
  type AnnSuperCell,
  buildBm25Segment,
  buildPagedSlabDirectory,
  clusterVectorsKMeans,
  collectDatabaseLiveIds,
  distanceToScore,
  exactDistance,
  nextPowerOfTwo,
  type PersistedBm25Segment,
  packClusterSlab,
  prepareVector,
  type RabitqEncodedVector,
  type RabitqEstimate,
  rabitqEncodeResidual,
  rabitqEstimateDistance,
  rabitqRotate,
  scoreBm25Segments,
  type VectorRecordInput,
  vectorDot,
  vectorNorm,
} from "./vector-ann-codec.ts";

export interface AnnSegmentManifest {
  readonly bm25Segments: readonly string[];
  readonly clusterDirectory: readonly AnnClusterDescriptor[];
  readonly dim: number;
  readonly metadataPath?: string;
  readonly metric: AnnDistanceMetric;
  readonly paddedDim: number;
  readonly pagedDirectory?: AnnPagedDirectoryRef;
  readonly revision: number;
  readonly rotationSeed: number;
  readonly tombstones: readonly string[];
  readonly version: 1;
}

export interface AnnQueryStats {
  readonly bytesRead: number;
  readonly candidatesReranked: number;
  readonly candidatesScanned: number;
  readonly clustersProbed: number;
  readonly pagesRead: number;
  readonly rangeReads: number;
  readonly tombstonesFiltered: number;
  readonly usedPagedDirectory: boolean;
  readonly waves: number;
  readonly withinWaveBudget: boolean;
}

export interface AnnSearchHit {
  readonly distance: number;
  readonly id: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly score: number;
}

export interface AnnSearchResult {
  readonly hits: readonly AnnSearchHit[];
  readonly stats: AnnQueryStats;
}

export interface AnnVectorSearchOptions {
  readonly cellProbes?: number;
  readonly database?: LogicDatabase;
  readonly excisedIds?: ReadonlySet<string> | readonly string[];
  readonly filter?: (
    id: string,
    metadata?: Readonly<Record<string, unknown>>
  ) => boolean;
  readonly idColumn?: string;
  readonly limit?: number;
  readonly nprobe?: number;
  readonly relationName?: string;
  readonly rerankFactor?: number;
}

export interface HybridSearchOptions {
  readonly bm25Weight?: number;
  readonly cellProbes?: number;
  readonly database?: LogicDatabase;
  readonly excisedIds?: ReadonlySet<string> | readonly string[];
  readonly extraLists?: readonly (readonly {
    readonly id: unknown;
    readonly row?: Readonly<Record<string, unknown>>;
  }[])[];
  readonly filter?: (
    id: string,
    metadata?: Readonly<Record<string, unknown>>
  ) => boolean;
  readonly idColumn?: string;
  readonly limit?: number;
  readonly nprobe?: number;
  readonly relationName?: string;
  readonly rerankFactor?: number;
  readonly rrfK?: number;
  readonly vectorWeight?: number;
}

export interface HybridSearchResult {
  readonly bm25Hits: readonly SearchHit[];
  readonly hits: readonly SearchHit[];
  readonly stats: AnnQueryStats;
  readonly vectorHits: readonly AnnSearchHit[];
}

export interface AnnUpsertResult {
  readonly clusterCount: number;
  readonly docsIndexed: number;
  readonly paged: boolean;
  readonly revision: number;
  readonly slabPath: string;
}

export interface AnnReclusterResult {
  readonly clusterCount: number;
  readonly liveDocs: number;
  readonly paged: boolean;
  readonly purgedTombstones: number;
  readonly revision: number;
  readonly slabPath: string;
}

export interface ObjectStoreVectorIndexOptions {
  readonly dim: number;
  readonly metric?: AnnDistanceMetric;
  readonly pagedMinEntries?: number;
  readonly pageSize?: number;
  readonly prefix?: string;
  readonly rotationSeed?: number;
  readonly store: ObjectStore;
  readonly targetClusterSize?: number;
}

export interface ObjectStoreVectorIndex {
  readonly hybridSearch: (
    queryVector: readonly number[],
    queryText: string,
    options?: HybridSearchOptions
  ) => Effect.Effect<HybridSearchResult, LogicError>;
  readonly loadManifest: () => Effect.Effect<
    AnnSegmentManifest | undefined,
    LogicError
  >;
  readonly recluster: () => Effect.Effect<AnnReclusterResult, LogicError>;
  readonly tombstone: (
    ids: readonly string[]
  ) => Effect.Effect<AnnSegmentManifest | undefined, LogicError>;
  readonly upsert: (
    records: readonly VectorRecordInput[]
  ) => Effect.Effect<AnnUpsertResult, LogicError>;
  readonly vectorSearch: (
    queryVector: readonly number[],
    options?: AnnVectorSearchOptions
  ) => Effect.Effect<AnnSearchResult, LogicError>;
}

interface RabitqCandidate {
  readonly cluster: AnnClusterDescriptor;
  readonly docId: string;
  readonly estDistSq: number;
  readonly localIndex: number;
  readonly lowerBoundSq: number;
  readonly segmentRev: number;
}

export const DEFAULT_ANN_PREFIX: string = "ann";

export const DEFAULT_ANN_SEED: number = 1_369_960_461;

export const DEFAULT_ANN_MAX_WAVES: number = 4;

export const DEFAULT_ANN_RERANK_FACTOR: number = 32;

export const DEFAULT_ANN_TARGET_CLUSTER_SIZE: number = 32;

export const DEFAULT_ANN_PAGED_MIN_ENTRIES: number = 16;

export const DEFAULT_ANN_PAGE_SIZE: number = 8;

/** Ranks leaf clusters against rotated query using RaBitQ center codes and returns top nprobe clusters. */
const rankClusterDescriptors = (
  clusters: readonly AnnClusterDescriptor[],
  qRot: readonly number[],
  qNorm: number,
  paddedDim: number,
  nprobe: number
): readonly AnnClusterDescriptor[] => {
  const scored = [] as {
    readonly cluster: AnnClusterDescriptor;
    readonly distSq: number;
  }[];
  for (const cl of clusters) {
    const centerBytes = hexToBytes(cl.centerCodeHex);
    const est = rabitqEstimateDistance(
      qRot,
      qNorm,
      centerBytes,
      0,
      paddedDim,
      cl.centerNorm,
      cl.centerCorrection
    );
    scored.push({ cluster: cl, distSq: est.estDistSq });
  }
  scored.sort(
    (
      a: { readonly cluster: AnnClusterDescriptor; readonly distSq: number },
      b: { readonly cluster: AnnClusterDescriptor; readonly distSq: number }
    ) =>
      a.distSq === b.distSq
        ? a.cluster.clusterId - b.cluster.clusterId
        : a.distSq - b.distSq
  );
  const k = clampAnnNprobe(nprobe, scored.length);
  return scored
    .slice(0, k)
    .map(
      (s: {
        readonly cluster: AnnClusterDescriptor;
        readonly distSq: number;
      }) => s.cluster
    );
};

/** Scans fetched Wave-3 RaBitQ 1-bit code slices, deduplicating by latest segmentRev and pruning via error-bounded RaBitQ lower bounds. */
const scanProbedClusterCodes = (
  probed: readonly {
    readonly bytes: Uint8Array;
    readonly cluster: AnnClusterDescriptor;
  }[],
  qRot: readonly number[],
  paddedDim: number,
  tombstones: ReadonlySet<string>,
  liveDbIds: ReadonlySet<string> | undefined,
  topK: number,
  rerankFactor: number
): {
  readonly candidates: readonly RabitqCandidate[];
  readonly scanned: number;
  readonly tombstonesFiltered: number;
} => {
  const codeByteLen = Math.ceil(paddedDim / 8);
  const codeStride = 8 + codeByteLen;
  const byDoc = new Map<string, RabitqCandidate>();
  let scanned = 0;
  let tombstonesFiltered = 0;
  for (const entry of probed) {
    const cl = entry.cluster;
    const buf = entry.bytes;
    const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const qRes = [] as number[];
    for (let d = 0; d < paddedDim; d += 1) {
      qRes.push((qRot[d] ?? 0) - (cl.centroid[d] ?? 0));
    }
    const qResNorm = vectorNorm(qRes);
    for (let j = 0; j < cl.docCount; j += 1) {
      scanned += 1;
      const docId = cl.docIds[j] ?? "";
      if (
        tombstones.has(docId) ||
        (liveDbIds !== undefined && !liveDbIds.has(docId))
      ) {
        tombstonesFiltered += 1;
        continue;
      }
      const off = j * codeStride;
      const resNorm = view.getFloat32(off, true);
      const corr = view.getFloat32(off + 4, true);
      const est = rabitqEstimateDistance(
        qRes,
        qResNorm,
        buf,
        off + 8,
        paddedDim,
        resNorm,
        corr
      );
      const cand = {
        cluster: cl,
        docId,
        estDistSq: est.estDistSq,
        localIndex: j,
        lowerBoundSq: est.lowerBoundSq,
        segmentRev: cl.segmentRev,
      };
      const prev = byDoc.get(docId);
      if (prev === undefined || cl.segmentRev > prev.segmentRev) {
        byDoc.set(docId, cand);
      }
    }
  }
  const all = [...byDoc.values()];
  all.sort((a: RabitqCandidate, b: RabitqCandidate) =>
    a.estDistSq === b.estDistSq
      ? a.docId.localeCompare(b.docId)
      : a.estDistSq - b.estDistSq
  );
  const budget = annRerankBudget(
    topK,
    topK * Math.max(1, rerankFactor),
    all.length
  );
  if (budget === 0) {
    return { candidates: [], scanned, tombstonesFiltered };
  }
  const kthIdx = Math.min(budget - 1, all.length - 1);
  const kthUpperMilli = Math.ceil(
    (all[kthIdx] as RabitqCandidate).estDistSq * 1000
  );
  const kept = [] as RabitqCandidate[];
  for (const c of all) {
    if (
      kept.length < budget &&
      rabitqCandidateSurvivesPruning(
        Math.floor(c.lowerBoundSq * 1000),
        kthUpperMilli
      )
    ) {
      kept.push(c);
    }
  }
  return { candidates: kept, scanned, tombstonesFiltered };
};

/** Publishes an immutable versioned manifest via putIfNotExists CAS plus latest pointer. */
const publishManifest = (
  store: ObjectStore,
  prefix: string,
  manifest: AnnSegmentManifest
): Effect.Effect<void, LogicError> =>
  Effect.gen(function* () {
    const bytes = encodeJsonBytes(manifest);
    const revPath = `${prefix}/manifests/m-${manifest.revision}.json`;
    const latestPath = `${prefix}/manifest.json`;
    yield* store.putIfNotExists(revPath, bytes).pipe(
      Effect.catch((err) =>
        Effect.fail(
          new LogicError({
            message: `ANN manifest CAS conflict at ${revPath}: ${String(err)}`,
          })
        )
      )
    );
    return yield* store.put(latestPath, bytes);
  });

/** Loads all cluster descriptors from either inline manifest directory or all pages of a paged slab directory. */
const loadAllDescriptors = (
  store: ObjectStore,
  manifest: AnnSegmentManifest
): Effect.Effect<readonly AnnClusterDescriptor[], LogicError> =>
  Effect.gen(function* () {
    const paged = manifest.pagedDirectory;
    if (paged === undefined) {
      return manifest.clusterDirectory;
    }
    const out = [] as AnnClusterDescriptor[];
    for (const cell of paged.cells) {
      const pageBytes = yield* readObjectRange(
        store,
        paged.pagesPath,
        cell.pageStart,
        cell.pageEnd
      );
      if (pageBytes !== undefined) {
        const descs = decodeJsonObject(
          pageBytes
        ) as readonly AnnClusterDescriptor[];
        for (const d of descs) {
          out.push(d);
        }
      }
    }
    return out;
  });

/** Creates an opt-in outer-package object-store SPANN/IVF+RaBitQ ANN vector and persistent BM25 hybrid RRF index honoring db/filter and excise() tombstones strictly outside @lionlang/core. */
export const createObjectStoreVectorIndex = (
  options: ObjectStoreVectorIndexOptions
): ObjectStoreVectorIndex => {
  const store = options.store;
  const prefix = options.prefix ?? DEFAULT_ANN_PREFIX;
  const dim = options.dim;
  const paddedDim = nextPowerOfTwo(dim);
  const metric = options.metric ?? ("cosine" as AnnDistanceMetric);
  const rotationSeed = options.rotationSeed ?? DEFAULT_ANN_SEED;
  const targetClusterSize =
    options.targetClusterSize ?? DEFAULT_ANN_TARGET_CLUSTER_SIZE;
  const pagedMinEntries =
    options.pagedMinEntries ?? DEFAULT_ANN_PAGED_MIN_ENTRIES;
  const pageSize = options.pageSize ?? DEFAULT_ANN_PAGE_SIZE;
  const manifestPath = `${prefix}/manifest.json`;
  const loadManifest = (): Effect.Effect<
    AnnSegmentManifest | undefined,
    LogicError
  > =>
    Effect.gen(function* () {
      const raw = yield* store.get(manifestPath);
      if (raw === undefined) {
        return undefined;
      }
      return decodeJsonObject(raw) as AnnSegmentManifest;
    });
  const loadMetadataMap = (
    metaPath: string | undefined
  ): Effect.Effect<
    Record<string, Readonly<Record<string, unknown>>>,
    LogicError
  > =>
    Effect.gen(function* () {
      if (metaPath === undefined) {
        return {} as Record<string, Readonly<Record<string, unknown>>>;
      }
      const raw = yield* store.get(metaPath);
      if (raw === undefined) {
        return {} as Record<string, Readonly<Record<string, unknown>>>;
      }
      return decodeJsonObject(raw) as Record<
        string,
        Readonly<Record<string, unknown>>
      >;
    });
  const writeDirectoryManifest = (
    revision: number,
    allDescriptors: readonly AnnClusterDescriptor[],
    bm25Segments: readonly string[],
    tombstones: readonly string[],
    metadataPath: string | undefined
  ): Effect.Effect<
    { readonly manifest: AnnSegmentManifest; readonly paged: boolean },
    LogicError
  > =>
    Effect.gen(function* () {
      const usePaged = shouldUsePagedDirectory(
        allDescriptors.length,
        pagedMinEntries
      );
      let pagedRef = undefined as AnnPagedDirectoryRef | undefined;
      let inlineDirectory = allDescriptors;
      if (usePaged) {
        const pagesPath = `${prefix}/dirs/pages-${revision}.bin`;
        const built = buildPagedSlabDirectory(
          allDescriptors,
          pagesPath,
          pageSize,
          rotationSeed
        );
        yield* store.put(pagesPath, built.pagesBytes);
        pagedRef = built.ref;
        inlineDirectory = [];
      }
      const nextManifest = {
        bm25Segments,
        clusterDirectory: inlineDirectory,
        dim,
        metric,
        paddedDim,
        revision,
        rotationSeed,
        tombstones,
        version: 1,
        ...(metadataPath === undefined ? {} : { metadataPath }),
        ...(pagedRef === undefined ? {} : { pagedDirectory: pagedRef }),
      } as AnnSegmentManifest;
      yield* publishManifest(store, prefix, nextManifest);
      return { manifest: nextManifest, paged: usePaged };
    });
  const upsert = (
    records: readonly VectorRecordInput[]
  ): Effect.Effect<AnnUpsertResult, LogicError> =>
    Effect.gen(function* () {
      const prev = yield* loadManifest();
      const nextRev = (prev?.revision ?? 0) + 1;
      const prevDescriptors =
        prev === undefined ? [] : yield* loadAllDescriptors(store, prev);
      const builtClusters = buildBuiltClusters(
        records,
        dim,
        paddedDim,
        metric,
        rotationSeed,
        targetClusterSize,
        prevDescriptors.length
      );
      const tempSlab = packClusterSlab(
        builtClusters,
        "",
        dim,
        paddedDim,
        nextRev
      );
      const slabHash = (yield* sha256Hex(bytesToHex(tempSlab.bytes))).slice(
        0,
        16
      );
      const slabPath = `${prefix}/slabs/slab-${nextRev}-${slabHash}.bfv`;
      const packed = packClusterSlab(
        builtClusters,
        slabPath,
        dim,
        paddedDim,
        nextRev
      );
      yield* store.put(slabPath, packed.bytes);
      const bm25Seg = buildBm25Segment(records, nextRev);
      const bm25Segments = [...(prev?.bm25Segments ?? [])];
      if (bm25Seg.docCount > 0) {
        const bm25Path = `${prefix}/bm25/seg-${nextRev}.json`;
        yield* store.put(bm25Path, encodeJsonBytes(bm25Seg));
        bm25Segments.push(bm25Path);
      }
      const metaMap = yield* loadMetadataMap(prev?.metadataPath);
      let hasMeta = prev?.metadataPath !== undefined;
      for (const rec of records) {
        if (rec.metadata !== undefined) {
          metaMap[rec.id] = rec.metadata as Readonly<Record<string, unknown>>;
          hasMeta = true;
        }
      }
      let metaPath = prev?.metadataPath;
      if (hasMeta) {
        metaPath = `${prefix}/meta/meta-${nextRev}.json`;
        yield* store.put(metaPath, encodeJsonBytes(metaMap));
      }
      const upsertedIds = new Set<string>(
        records.map((r: VectorRecordInput) => r.id)
      );
      const nextTombstones = (prev?.tombstones ?? []).filter(
        (t: string) => !upsertedIds.has(t)
      );
      const allDescriptors = [...prevDescriptors, ...packed.descriptors];
      const written = yield* writeDirectoryManifest(
        nextRev,
        allDescriptors,
        bm25Segments,
        nextTombstones,
        metaPath
      );
      return {
        clusterCount: allDescriptors.length,
        docsIndexed: records.length,
        paged: written.paged,
        revision: nextRev,
        slabPath,
      };
    });
  const tombstone = (
    ids: readonly string[]
  ): Effect.Effect<AnnSegmentManifest | undefined, LogicError> =>
    Effect.gen(function* () {
      const prev = yield* loadManifest();
      if (prev === undefined) {
        return undefined;
      }
      const merged = new Set<string>(prev.tombstones);
      for (const id of ids) {
        merged.add(id);
      }
      const nextRev = prev.revision + 1;
      const nextManifest = {
        ...prev,
        revision: nextRev,
        tombstones: [...merged].sort(),
      } as AnnSegmentManifest;
      yield* publishManifest(store, prefix, nextManifest);
      return nextManifest;
    });
  const recluster = (): Effect.Effect<AnnReclusterResult, LogicError> =>
    Effect.gen(function* () {
      const prev = yield* loadManifest();
      if (prev === undefined) {
        return {
          clusterCount: 0,
          liveDocs: 0,
          paged: false,
          purgedTombstones: 0,
          revision: 0,
          slabPath: "",
        };
      }
      const tombSet = new Set<string>(prev.tombstones);
      const allDescriptors = yield* loadAllDescriptors(store, prev);
      const liveByDoc = new Map<
        string,
        { readonly rev: number; readonly vector: readonly number[] }
      >();
      for (const cl of allDescriptors) {
        const vecBytes = yield* readObjectRange(
          store,
          cl.slabPath,
          cl.vectorsStart,
          cl.vectorsEnd
        );
        if (vecBytes !== undefined) {
          for (let j = 0; j < cl.docCount; j += 1) {
            const docId = cl.docIds[j] ?? "";
            if (!tombSet.has(docId)) {
              const prior = liveByDoc.get(docId);
              if (prior === undefined || cl.segmentRev > prior.rev) {
                liveByDoc.set(docId, {
                  rev: cl.segmentRev,
                  vector: readFloat32SliceVector(vecBytes, j, dim),
                });
              }
            }
          }
        }
      }
      const metaMap = yield* loadMetadataMap(prev.metadataPath);
      const liveRecords = [] as VectorRecordInput[];
      const prunedMeta = {} as Record<
        string,
        Readonly<Record<string, unknown>>
      >;
      let hasMeta = false;
      for (const [docId, entry] of liveByDoc.entries()) {
        const meta = metaMap[docId];
        if (meta !== undefined) {
          prunedMeta[docId] = meta;
          hasMeta = true;
        }
        liveRecords.push(
          meta === undefined
            ? { id: docId, vector: entry.vector }
            : { id: docId, metadata: meta, vector: entry.vector }
        );
      }
      const nextRev = prev.revision + 1;
      let metaPath = undefined as string | undefined;
      if (hasMeta) {
        metaPath = `${prefix}/meta/meta-${nextRev}.json`;
        yield* store.put(metaPath, encodeJsonBytes(prunedMeta));
      }
      if (liveRecords.length === 0) {
        yield* writeDirectoryManifest(
          nextRev,
          [],
          prev.bm25Segments,
          [],
          metaPath
        );
        return {
          clusterCount: 0,
          liveDocs: 0,
          paged: false,
          purgedTombstones: tombSet.size,
          revision: nextRev,
          slabPath: "",
        };
      }
      const builtClusters = buildBuiltClusters(
        liveRecords,
        dim,
        paddedDim,
        metric,
        rotationSeed,
        targetClusterSize,
        0
      );
      const tempSlab = packClusterSlab(
        builtClusters,
        "",
        dim,
        paddedDim,
        nextRev
      );
      const slabHash = (yield* sha256Hex(bytesToHex(tempSlab.bytes))).slice(
        0,
        16
      );
      const slabPath = `${prefix}/slabs/recluster-${nextRev}-${slabHash}.bfv`;
      const packed = packClusterSlab(
        builtClusters,
        slabPath,
        dim,
        paddedDim,
        nextRev
      );
      yield* store.put(slabPath, packed.bytes);
      const written = yield* writeDirectoryManifest(
        nextRev,
        packed.descriptors,
        prev.bm25Segments,
        [],
        metaPath
      );
      return {
        clusterCount: packed.descriptors.length,
        liveDocs: liveRecords.length,
        paged: written.paged,
        revision: nextRev,
        purgedTombstones: tombSet.size,
        slabPath,
      };
    });
  const vectorSearch = (
    queryVector: readonly number[],
    searchOpts: AnnVectorSearchOptions = {}
  ): Effect.Effect<AnnSearchResult, LogicError> =>
    Effect.gen(function* () {
      let waves = 0;
      let pagesRead = 0;
      let rangeReads = 0;
      let bytesRead = 0;
      const rawManifest = yield* store.get(manifestPath);
      waves += 1;
      if (rawManifest === undefined) {
        return {
          hits: [],
          stats: {
            bytesRead: 0,
            candidatesReranked: 0,
            candidatesScanned: 0,
            clustersProbed: 0,
            pagesRead: 0,
            rangeReads: 0,
            tombstonesFiltered: 0,
            usedPagedDirectory: false,
            waves,
            withinWaveBudget: waveBudgetWithinLimit(
              waves,
              DEFAULT_ANN_MAX_WAVES
            ),
          },
        };
      }
      bytesRead += rawManifest.byteLength;
      const manifest = decodeJsonObject(rawManifest) as AnnSegmentManifest;
      const qPrep = prepareVector(queryVector, manifest.dim, manifest.metric);
      const qRot = rabitqRotate(
        qPrep,
        manifest.paddedDim,
        manifest.rotationSeed
      );
      const qNorm = vectorNorm(qRot);
      const tombSet = new Set<string>(manifest.tombstones);
      if (searchOpts.excisedIds !== undefined) {
        for (const exId of searchOpts.excisedIds) {
          tombSet.add(exId);
        }
      }
      const liveDbIds =
        searchOpts.database !== undefined &&
        searchOpts.relationName !== undefined
          ? collectDatabaseLiveIds(
              searchOpts.database as LogicDatabase,
              searchOpts.relationName as string,
              searchOpts.idColumn
            )
          : undefined;
      let candidateDescriptors = manifest.clusterDirectory;
      const paged = manifest.pagedDirectory;
      const usedPaged = paged !== undefined;
      if (paged !== undefined) {
        const scoredCells = paged.cells.map((cell: AnnSuperCell) => ({
          cell,
          distSq: sqL2Distance(qRot, cell.centroid),
        }));
        scoredCells.sort(
          (
            a: { readonly cell: AnnSuperCell; readonly distSq: number },
            b: { readonly cell: AnnSuperCell; readonly distSq: number }
          ) => a.distSq - b.distSq
        );
        const cellCount = clampAnnNprobe(
          searchOpts.cellProbes ?? 2,
          scoredCells.length
        );
        const pickedCells = scoredCells.slice(0, cellCount);
        const pageEffs = pickedCells.map(
          (entry: { readonly cell: AnnSuperCell; readonly distSq: number }) =>
            readObjectRange(
              store,
              paged.pagesPath,
              entry.cell.pageStart,
              entry.cell.pageEnd
            )
        );
        const pageResults = yield* Effect.all(pageEffs, {
          concurrency: "unbounded",
        });
        waves += 1;
        const loaded = [] as AnnClusterDescriptor[];
        for (const pb of pageResults) {
          if (pb !== undefined) {
            pagesRead += 1;
            rangeReads += 1;
            bytesRead += pb.byteLength;
            for (const desc of decodeJsonObject(
              pb
            ) as readonly AnnClusterDescriptor[]) {
              loaded.push(desc);
            }
          }
        }
        candidateDescriptors = loaded;
      }
      if (candidateDescriptors.length === 0) {
        return {
          hits: [],
          stats: {
            bytesRead,
            candidatesReranked: 0,
            candidatesScanned: 0,
            clustersProbed: 0,
            pagesRead,
            rangeReads,
            tombstonesFiltered: 0,
            usedPagedDirectory: usedPaged,
            waves,
            withinWaveBudget: waveBudgetWithinLimit(
              waves,
              DEFAULT_ANN_MAX_WAVES
            ),
          },
        };
      }
      const probedClusters = rankClusterDescriptors(
        candidateDescriptors,
        qRot,
        qNorm,
        manifest.paddedDim,
        searchOpts.nprobe ?? 4
      );
      const codeEffs = probedClusters.map((cl: AnnClusterDescriptor) =>
        readObjectRange(store, cl.slabPath, cl.codesStart, cl.codesEnd)
      );
      const codeResults = yield* Effect.all(codeEffs, {
        concurrency: "unbounded",
      });
      waves += 1;
      const probedEntries = [] as {
        readonly bytes: Uint8Array;
        readonly cluster: AnnClusterDescriptor;
      }[];
      for (let i = 0; i < probedClusters.length; i += 1) {
        const cb = codeResults[i];
        if (cb !== undefined) {
          rangeReads += 1;
          bytesRead += cb.byteLength;
          probedEntries.push({
            bytes: cb,
            cluster: probedClusters[i] as AnnClusterDescriptor,
          });
        }
      }
      const topK = clampAnnTopK(searchOpts.limit ?? 10, 1000);
      const scanned = scanProbedClusterCodes(
        probedEntries,
        qRot,
        manifest.paddedDim,
        tombSet,
        liveDbIds,
        topK,
        searchOpts.rerankFactor ?? DEFAULT_ANN_RERANK_FACTOR
      );
      if (scanned.candidates.length === 0) {
        return {
          hits: [],
          stats: {
            bytesRead,
            candidatesReranked: 0,
            candidatesScanned: scanned.scanned,
            clustersProbed: probedClusters.length,
            pagesRead,
            rangeReads,
            tombstonesFiltered: scanned.tombstonesFiltered,
            usedPagedDirectory: usedPaged,
            waves,
            withinWaveBudget: waveBudgetWithinLimit(
              waves,
              DEFAULT_ANN_MAX_WAVES
            ),
          },
        };
      }
      const neededClusters = new Map<string, AnnClusterDescriptor>();
      for (const cand of scanned.candidates) {
        const key = `${cand.cluster.slabPath}:${cand.cluster.vectorsStart}:${cand.cluster.vectorsEnd}`;
        neededClusters.set(key, cand.cluster);
      }
      const clusterKeys = [...neededClusters.keys()];
      const vecEffs = clusterKeys.map((k: string) => {
        const cl = neededClusters.get(k) as AnnClusterDescriptor;
        return readObjectRange(
          store,
          cl.slabPath,
          cl.vectorsStart,
          cl.vectorsEnd
        );
      });
      const metaPath = manifest.metadataPath;
      const metaEff =
        metaPath === undefined
          ? Effect.succeed(undefined)
          : store.get(metaPath);
      const wave4Tuple = yield* Effect.all(
        [Effect.all(vecEffs, { concurrency: "unbounded" }), metaEff],
        { concurrency: "unbounded" }
      );
      waves += 1;
      const vecSlices = wave4Tuple[0] as readonly (Uint8Array | undefined)[];
      const metaRaw = wave4Tuple[1] as Uint8Array | undefined;
      let metaMap = {} as Record<string, Readonly<Record<string, unknown>>>;
      if (metaRaw !== undefined) {
        bytesRead += metaRaw.byteLength;
        metaMap = decodeJsonObject(metaRaw) as Record<
          string,
          Readonly<Record<string, unknown>>
        >;
      }
      const vecBytesByKey = new Map<string, Uint8Array>();
      for (let i = 0; i < clusterKeys.length; i += 1) {
        const vb = vecSlices[i];
        if (vb !== undefined) {
          rangeReads += 1;
          bytesRead += vb.byteLength;
          vecBytesByKey.set(clusterKeys[i] as string, vb);
        }
      }
      const reranked = [] as AnnSearchHit[];
      let extraFiltered = 0;
      for (const cand of scanned.candidates) {
        const meta = metaMap[cand.docId];
        if (
          searchOpts.filter !== undefined &&
          !(
            searchOpts.filter as (
              id: string,
              metadata?: Readonly<Record<string, unknown>>
            ) => boolean
          ).call(undefined, cand.docId, meta)
        ) {
          extraFiltered += 1;
          continue;
        }
        const key = `${cand.cluster.slabPath}:${cand.cluster.vectorsStart}:${cand.cluster.vectorsEnd}`;
        const vb = vecBytesByKey.get(key);
        if (vb === undefined) {
          continue;
        }
        const fullVec = readFloat32SliceVector(
          vb,
          cand.localIndex,
          manifest.dim
        );
        const dist = exactDistance(qPrep, fullVec, manifest.metric);
        const score = distanceToScore(dist, manifest.metric);
        reranked.push(
          meta === undefined
            ? { distance: dist, id: cand.docId, score }
            : { distance: dist, id: cand.docId, metadata: meta, score }
        );
      }
      reranked.sort((a: AnnSearchHit, b: AnnSearchHit) =>
        a.distance === b.distance
          ? a.id.localeCompare(b.id)
          : a.distance - b.distance
      );
      return {
        hits: reranked.slice(0, topK),
        stats: {
          bytesRead,
          candidatesReranked: reranked.length,
          candidatesScanned: scanned.scanned,
          clustersProbed: probedClusters.length,
          pagesRead,
          rangeReads,
          tombstonesFiltered: scanned.tombstonesFiltered + extraFiltered,
          usedPagedDirectory: usedPaged,
          waves,
          withinWaveBudget: waveBudgetWithinLimit(waves, DEFAULT_ANN_MAX_WAVES),
        },
      };
    });
  const hybridSearch = (
    queryVector: readonly number[],
    queryText: string,
    hybridOpts: HybridSearchOptions = {}
  ): Effect.Effect<HybridSearchResult, LogicError> =>
    Effect.gen(function* () {
      const vecRes = yield* vectorSearch(queryVector, hybridOpts);
      const manifest = yield* loadManifest();
      const topK = clampAnnTopK(hybridOpts.limit ?? 10, 1000);
      let bm25Hits = [] as readonly SearchHit[];
      if (
        manifest !== undefined &&
        manifest.bm25Segments.length > 0 &&
        queryText.trim() !== ""
      ) {
        const segEffs = manifest.bm25Segments.map((p: string) => store.get(p));
        const segBytes = yield* Effect.all(segEffs, {
          concurrency: "unbounded",
        });
        const segs = [] as PersistedBm25Segment[];
        for (const sb of segBytes) {
          if (sb !== undefined) {
            segs.push(decodeJsonObject(sb) as PersistedBm25Segment);
          }
        }
        const tombSet = new Set<string>(manifest.tombstones);
        if (hybridOpts.excisedIds !== undefined) {
          for (const exId of hybridOpts.excisedIds) {
            tombSet.add(exId);
          }
        }
        const liveDbIds =
          hybridOpts.database !== undefined &&
          hybridOpts.relationName !== undefined
            ? collectDatabaseLiveIds(
                hybridOpts.database as LogicDatabase,
                hybridOpts.relationName as string,
                hybridOpts.idColumn
              )
            : undefined;
        const metaMap = yield* loadMetadataMap(manifest.metadataPath);
        bm25Hits = scoreBm25Segments(
          segs,
          queryText,
          topK * 4,
          tombSet,
          liveDbIds,
          metaMap,
          hybridOpts.filter
        );
      }
      const vecList = vecRes.hits.map((h: AnnSearchHit) => ({
        id: h.id,
        row: h.metadata ?? {},
      }));
      const lists = [vecList, bm25Hits, ...(hybridOpts.extraLists ?? [])];
      const weights = [
        hybridOpts.vectorWeight ?? 1,
        hybridOpts.bm25Weight ?? 1,
      ];
      const fused = fuseRrfLists(lists, {
        k: hybridOpts.rrfK ?? DEFAULT_RRF_K,
        limit: topK,
        weights,
      });
      return {
        bm25Hits,
        hits: fused,
        stats: vecRes.stats,
        vectorHits: vecRes.hits,
      };
    });
  return {
    hybridSearch,
    loadManifest,
    recluster,
    tombstone,
    upsert,
    vectorSearch,
  };
};
