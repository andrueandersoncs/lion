// Generated from specs/cli/vector-ann-codec.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Pure RaBitQ FWHT rotation, 1-bit binary quantization, IVF/SPANN k-means clustering, contiguous .bfv slab serialization, two-level paged slab directory, persistent BM25 segment scoring, and live LogicDatabase excise() exclusion helpers for @lionlang/cli.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import type { LogicDatabase } from "@lionlang/core/logic/database";
import { DEFAULT_BM25_B, DEFAULT_BM25_K1, type SearchHit, tokenizeText } from "@lionlang/core/logic/search-index";
import { pagedSlabPageCount } from "./vector-ann-kernel.ts";

export interface VectorRecordInput {
  readonly id: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly text?: string;
  readonly vector: readonly number[];
}

export interface RabitqEncodedVector {
  readonly code: Uint8Array;
  readonly correction: number;
  readonly resNorm: number;
}

export interface RabitqEstimate {
  readonly estDistSq: number;
  readonly lowerBoundSq: number;
}

export interface AnnClusterDescriptor {
  readonly centerCodeHex: string;
  readonly centerCorrection: number;
  readonly centerNorm: number;
  readonly centroid: readonly number[];
  readonly clusterId: number;
  readonly codesEnd: number;
  readonly codesStart: number;
  readonly docCount: number;
  readonly docIds: readonly string[];
  readonly segmentRev: number;
  readonly slabPath: string;
  readonly vectorsEnd: number;
  readonly vectorsStart: number;
}

export interface AnnSuperCell {
  readonly cellId: number;
  readonly centroid: readonly number[];
  readonly clusterCount: number;
  readonly pageEnd: number;
  readonly pageIndex: number;
  readonly pageStart: number;
}

export interface AnnPagedDirectoryRef {
  readonly cells: readonly AnnSuperCell[];
  readonly clusterCount: number;
  readonly pageCount: number;
  readonly pageSize: number;
  readonly pagesPath: string;
}

export interface PersistedBm25Segment {
  readonly docCount: number;
  readonly docLengths: Readonly<Record<string, number>>;
  readonly postings: Readonly<Record<string, readonly (readonly [string, number])[]>>;
  readonly segmentRev: number;
  readonly totalLength: number;
}

export interface BuiltClusterInput {
  readonly centroid: readonly number[];
  readonly clusterId: number;
  readonly docIds: readonly string[];
  readonly rawVectors: readonly (readonly number[])[];
  readonly rotatedVectors: readonly (readonly number[])[];
}

export type AnnDistanceMetric = "cosine" | "dot" | "l2";

const UTF8_ENCODER: TextEncoder = new TextEncoder();

const UTF8_DECODER: TextDecoder = new TextDecoder();

/** Returns the smallest power of two >= max(2, n) for Fast Walsh-Hadamard orthogonal rotation. */
export const nextPowerOfTwo = (n: number): number => {
  let p = 2;
  while (p < n) {
    p *= 2;
  }
  return p;
};

/** Deterministic +-1 sign from (seed, index) via 32-bit xorshift mix. */
const rademacherSign = (seed: number, index: number): number => {
  let h = (seed ^ ((index + 1) * 2_654_435_761)) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h, 2_246_822_519) >>> 0;
  h = (h ^ (h >>> 13)) >>> 0;
  return (h & 1) === 0 ? 1 : -1;
};

/** Computes exact Euclidean L2 norm of a vector. */
export const vectorNorm = (vec: readonly number[]): number => {
  let acc = 0;
  for (let i = 0; i < vec.length; i += 1) {
    {
      const v = vec[i] ?? 0;
      acc += (v * v);
    }
  }
  return Math.sqrt(acc);
};

/** Computes inner product of two equal-dimension vectors. */
export const vectorDot = (a: readonly number[], b: readonly number[]): number => {
  const len = Math.min(a.length, b.length);
  let acc = 0;
  for (let i = 0; i < len; i += 1) {
    acc += ((a[i] ?? 0) * (b[i] ?? 0));
  }
  return acc;
};

/** Fits vector to dim and unit-normalizes when metric is cosine. */
export const prepareVector = (vec: readonly number[], dim: number, metric: AnnDistanceMetric): readonly number[] => {
  const out = [] as number[];
  for (let i = 0; i < dim; i += 1) {
    out.push((vec[i] ?? 0));
  }
  if (metric !== "cosine") {
    return out;
  }
  const norm = vectorNorm(out);
  if (norm <= 1e-12) {
    return out;
  }
  for (let i = 0; i < dim; i += 1) {
    out[i] = (out[i] ?? 0) / norm;
  }
  return out;
};

/** Computes exact distance (lower is closer) for cosine, l2, or dot metrics. */
export const exactDistance = (a: readonly number[], b: readonly number[], metric: AnnDistanceMetric): number => {
  if (metric === "cosine") {
    return Math.max(0, (1 - vectorDot(a, b)));
  }
  if (metric === "dot") {
    return -(vectorDot(a, b));
  }
  let sumSq = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    {
      const d = (a[i] ?? 0) - (b[i] ?? 0);
      sumSq += (d * d);
    }
  }
  return Math.sqrt(sumSq);
};

/** Converts distance to higher-is-better similarity score. */
export const distanceToScore = (distance: number, metric: AnnDistanceMetric): number => {
  if (metric === "cosine") {
    return 1 - distance;
  }
  if (metric === "dot") {
    return -(distance);
  }
  return 1 / (1 + distance);
};

/** Deterministic O(P log P) randomized orthogonal rotation (1/sqrt(P) * H * D) using Fast Walsh-Hadamard Transform and seeded Rademacher signs; preserves L2 norms and inner products exactly. */
export const rabitqRotate = (vec: readonly number[], paddedDim: number, seed: number): readonly number[] => {
  const buf = new Float64Array(paddedDim);
  for (let i = 0; i < paddedDim; i += 1) {
    buf[i] = (vec[i] ?? 0) * rademacherSign(seed, i);
  }
  let step = 1;
  while (step < paddedDim) {
    {
      const jump = step * 2;
      let base = 0;
      while (base < paddedDim) {
        {
          for (let k = 0; k < step; k += 1) {
            {
              const ia = base + k;
              const ib = ia + step;
              const u = buf[ia] ?? 0;
              const v = buf[ib] ?? 0;
              buf[ia] = u + v;
              buf[ib] = u - v;
            }
          }
          base += jump;
        }
      }
      step = jump;
    }
  }
  const scale = 1 / Math.sqrt(paddedDim);
  const out = [] as number[];
  for (let i = 0; i < paddedDim; i += 1) {
    out.push(((buf[i] ?? 0) * scale));
  }
  return out;
};

/** Encodes a rotated residual vector (rotatedVec - rotatedCenter) into a packed 1-bit RaBitQ binary code plus residual norm and exact cosine correction factor. */
export const rabitqEncodeResidual = (rotatedVec: readonly number[], rotatedCenter: readonly number[]): RabitqEncodedVector => {
  const p = rotatedVec.length;
  const byteLen = Math.ceil((p / 8));
  const code = new Uint8Array(byteLen);
  let sumSq = 0;
  let sumAbs = 0;
  for (let i = 0; i < p; i += 1) {
    {
      const r = (rotatedVec[i] ?? 0) - (rotatedCenter[i] ?? 0);
      sumSq += (r * r);
      sumAbs += Math.abs(r);
      if (r >= 0) {
        const byteIdx = i >> 3;
        const bitMask = 1 << (i & 7);
        code[byteIdx] = (code[byteIdx] ?? 0) | bitMask;
      }
    }
  }
  const resNorm = Math.sqrt(sumSq);
  const correction = resNorm <= 1e-12 ? 1 : (sumAbs / (resNorm * Math.sqrt(p)));
  return { code, correction, resNorm };
};

/** Estimates squared L2 distance and conservative lower bound from a rotated query residual and a packed 1-bit RaBitQ code. */
export const rabitqEstimateDistance = (qResidual: readonly number[], qNorm: number, codeBytes: Uint8Array, codeOffset: number, paddedDim: number, resNorm: number, correction: number): RabitqEstimate => {
  let signedSum = 0;
  for (let i = 0; i < paddedDim; i += 1) {
    {
      const byteVal = codeBytes[(codeOffset + (i >> 3))] ?? 0;
      const isPos = (byteVal & (1 << (i & 7))) !== 0;
      const qv = qResidual[i] ?? 0;
      signedSum = isPos ? (signedSum + qv) : (signedSum - qv);
    }
  }
  const dotQBar = signedSum / Math.sqrt(paddedDim);
  const estDot = correction > 1e-9 ? ((resNorm / correction) * dotQBar) : 0;
  const rawDistSq = ((qNorm * qNorm) + (resNorm * resNorm)) - (2 * estDot);
  const estDistSq = Math.max(0, rawDistSq);
  const orth = Math.sqrt(Math.max(0, (1 - (correction * correction))));
  const denom = correction * Math.sqrt(Math.max(1, (paddedDim - 1)));
  const errRadius = denom > 1e-9 ? (((qNorm * resNorm) * orth) / denom) : (qNorm * resNorm);
  const lowerBoundSq = Math.max(0, (estDistSq - (2 * errRadius)));
  return { estDistSq, lowerBoundSq };
};

/** Encodes Uint8Array to lowercase hex string. */
export const bytesToHex = (bytes: Uint8Array): string => {
  const parts = [] as string[];
  for (let i = 0; i < bytes.length; i += 1) {
    parts.push((((bytes[i] ?? 0)).toString(16)).padStart(2, "0"));
  }
  return parts.join("");
};

/** Decodes lowercase hex string into Uint8Array. */
export const hexToBytes = (hex: string): Uint8Array => {
  const len = Math.floor((hex.length / 2));
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = Number.parseInt(hex.slice((i * 2), ((i * 2) + 2)), 16);
  }
  return out;
};

/** Computes squared Euclidean distance between two vectors. */
export const sqL2Distance = (a: readonly number[], b: readonly number[]): number => {
  let acc = 0;
  for (let i = 0; i < a.length; i += 1) {
    {
      const d = (a[i] ?? 0) - (b[i] ?? 0);
      acc += (d * d);
    }
  }
  return acc;
};

/** Deterministic farthest-first k-means++ centroid seeding. */
const initKMeansCentroids = (vectors: readonly (readonly number[])[], k: number, seed: number): number[][] => {
  const n = vectors.length;
  const firstIdx = Math.abs(seed) % n;
  const centroids = [[...((vectors[firstIdx] ?? []))]] as number[][];
  while (centroids.length < k) {
    {
      let bestIdx = 0;
      let bestDist = -1;
      for (let i = 0; i < n; i += 1) {
        {
          const v = vectors[i] ?? [];
          let minD = Number.POSITIVE_INFINITY;
          for (const c of centroids) {
            {
              const d = sqL2Distance(v, c);
              if (d < minD) {
                minD = d;
              }
            }
          }
          if (minD > bestDist) {
            bestDist = minD;
            bestIdx = i;
          }
        }
      }
      centroids.push([...((vectors[bestIdx] ?? []))]);
    }
  }
  return centroids;
};

/** Assigns each vector to its nearest centroid index. */
const assignNearestCentroids = (vectors: readonly (readonly number[])[], centroids: readonly (readonly number[])[]): number[] => {
  const assignments = [] as number[];
  for (let i = 0; i < vectors.length; i += 1) {
    {
      const v = vectors[i] ?? [];
      let bestC = 0;
      let bestD = Number.POSITIVE_INFINITY;
      for (let c = 0; c < centroids.length; c += 1) {
        {
          const d = sqL2Distance(v, (centroids[c] ?? []));
          if (d < bestD) {
            bestD = d;
            bestC = c;
          }
        }
      }
      assignments.push(bestC);
    }
  }
  return assignments;
};

/** Recomputes mean centroids for non-empty clusters. */
const recomputeCentroids = (vectors: readonly (readonly number[])[], assignments: readonly number[], prevCentroids: readonly (readonly number[])[], dim: number): number[][] => {
  const k = prevCentroids.length;
  const sums = [] as number[][];
  const counts = [] as number[];
  for (let c = 0; c < k; c += 1) {
    {
      sums.push((new Array(dim)).fill(0));
      counts.push(0);
    }
  }
  for (let i = 0; i < vectors.length; i += 1) {
    {
      const c = assignments[i] ?? 0;
      const vec = vectors[i] ?? [];
      const acc = sums[c] ?? [];
      counts[c] = (counts[c] ?? 0) + 1;
      for (let j = 0; j < dim; j += 1) {
        acc[j] = (acc[j] ?? 0) + (vec[j] ?? 0);
      }
    }
  }
  const next = [] as number[][];
  for (let c = 0; c < k; c += 1) {
    {
      const cnt = counts[c] ?? 0;
      if (cnt === 0) {
        next.push([...((prevCentroids[c] ?? []))]);
      } else {
        const acc = sums[c] ?? [];
        const mean = [] as number[];
        for (let j = 0; j < dim; j += 1) {
          mean.push(((acc[j] ?? 0) / cnt));
        }
        next.push(mean);
      }
    }
  }
  return next;
};

/** Partitions rotated vectors into spatial IVF/SPANN leaf clusters using deterministic farthest-first seeding and 6 Lloyd iterations. */
export const clusterVectorsKMeans = (rotatedVectors: readonly (readonly number[])[], targetClusters: number, seed: number): { readonly assignments: readonly number[]; readonly centroids: readonly (readonly number[])[] } => {
  const n = rotatedVectors.length;
  if (n === 0) {
    return { "assignments": [], "centroids": [] };
  }
  const k = Math.max(1, Math.min(targetClusters, n));
  const dim = ((rotatedVectors[0] ?? [])).length;
  let centroids = initKMeansCentroids(rotatedVectors, k, seed);
  let assignments = assignNearestCentroids(rotatedVectors, centroids);
  for (let iter = 0; iter < 6; iter += 1) {
    {
      centroids = recomputeCentroids(rotatedVectors, assignments, centroids, dim);
      assignments = assignNearestCentroids(rotatedVectors, centroids);
    }
  }
  return { assignments, centroids };
};

/** Packs IVF/SPANN clusters into a single contiguous binary .bfv slab with exact per-cluster RaBitQ code byte ranges and full Float32 vector byte ranges. */
export const packClusterSlab = (clusters: readonly BuiltClusterInput[], slabPath: string, dim: number, paddedDim: number, segmentRev: number): { readonly bytes: Uint8Array; readonly descriptors: readonly AnnClusterDescriptor[] } => {
  const codeByteLen = Math.ceil((paddedDim / 8));
  const codeStride = 8 + codeByteLen;
  const vecStride = dim * 4;
  let totalBytes = 0;
  for (const cl of clusters) {
    totalBytes += (cl.docIds.length * (codeStride + vecStride));
  }
  const slabBytes = new Uint8Array(totalBytes);
  const view = new DataView(slabBytes.buffer, slabBytes.byteOffset, slabBytes.byteLength);
  const zeroOrigin = (new Array(paddedDim)).fill(0);
  const descriptors = [] as AnnClusterDescriptor[];
  let cursor = 0;
  for (const cl of clusters) {
    {
      const docCount = cl.docIds.length;
      const codesStart = cursor;
      for (let j = 0; j < docCount; j += 1) {
        {
          const enc = rabitqEncodeResidual((cl.rotatedVectors[j] ?? []), cl.centroid);
          view.setFloat32(cursor, enc.resNorm, true);
          view.setFloat32((cursor + 4), enc.correction, true);
          slabBytes.set(enc.code, (cursor + 8));
          cursor += codeStride;
        }
      }
      const codesEnd = cursor;
      const vectorsStart = cursor;
      for (let j = 0; j < docCount; j += 1) {
        {
          const rawVec = cl.rawVectors[j] ?? [];
          for (let d = 0; d < dim; d += 1) {
            {
              view.setFloat32(cursor, (rawVec[d] ?? 0), true);
              cursor += 4;
            }
          }
        }
      }
      const vectorsEnd = cursor;
      const centerEnc = rabitqEncodeResidual(cl.centroid, zeroOrigin);
      descriptors.push({ "centerCodeHex": bytesToHex(centerEnc.code), "centerCorrection": centerEnc.correction, "centerNorm": centerEnc.resNorm, "centroid": cl.centroid, "clusterId": cl.clusterId, codesEnd, codesStart, docCount, "docIds": cl.docIds, segmentRev, slabPath, vectorsEnd, vectorsStart });
    }
  }
  return { "bytes": slabBytes, descriptors };
};

/** Builds a two-level Blowfish Iteration-17 paged slab directory partitioning leaf clusters spatially into fixed-size pages stored contiguously for byte-range Wave-2 reads. */
export const buildPagedSlabDirectory = (descriptors: readonly AnnClusterDescriptor[], pagesPath: string, pageSize: number, seed: number): { readonly pagesBytes: Uint8Array; readonly ref: AnnPagedDirectoryRef } => {
  const clusterCount = descriptors.length;
  const pageCount = pagedSlabPageCount(clusterCount, pageSize);
  const centerVecs = descriptors.map(((d: AnnClusterDescriptor) => d.centroid));
  const grouped = clusterVectorsKMeans(centerVecs, pageCount, seed);
  const ordered = [] as AnnClusterDescriptor[];
  for (let cell = 0; cell < grouped.centroids.length; cell += 1) {
    for (let i = 0; i < clusterCount; i += 1) {
      if (grouped.assignments[i] === cell) {
        ordered.push((descriptors[i] as AnnClusterDescriptor));
      }
    }
  }
  const pageBlobs = [] as Uint8Array[];
  const cells = [] as AnnSuperCell[];
  let offset = 0;
  let pageIdx = 0;
  let pos = 0;
  while (pos < ordered.length) {
    {
      const slice = ordered.slice(pos, (pos + pageSize));
      const dim = (((slice[0] as AnnClusterDescriptor)).centroid).length;
      const mean = (new Array(dim)).fill(0);
      for (const d of slice) {
        for (let j = 0; j < dim; j += 1) {
          mean[j] = (mean[j] ?? 0) + (d.centroid[j] ?? 0);
        }
      }
      for (let j = 0; j < dim; j += 1) {
        mean[j] = (mean[j] ?? 0) / slice.length;
      }
      const encoded = UTF8_ENCODER.encode(JSON.stringify(slice));
      const pageStart = offset;
      const pageEnd = offset + encoded.byteLength;
      pageBlobs.push(encoded);
      cells.push({ "cellId": pageIdx, "centroid": mean, "clusterCount": slice.length, pageEnd, "pageIndex": pageIdx, pageStart });
      offset = pageEnd;
      pageIdx += 1;
      pos += pageSize;
    }
  }
  const pagesBytes = new Uint8Array(offset);
  let writeAt = 0;
  for (const blob of pageBlobs) {
    {
      pagesBytes.set(blob, writeAt);
      writeAt += blob.byteLength;
    }
  }
  return { pagesBytes, "ref": { cells, clusterCount, "pageCount": cells.length, pageSize, pagesPath } };
};

/** Builds a persistent object-store BM25 lexical segment from indexed records avoiding per-query SearchIndex reconstruction. */
export const buildBm25Segment = (records: readonly VectorRecordInput[], segmentRev: number): PersistedBm25Segment => {
  const docLengths = {  } as Record<string, number>;
  const postingMaps = new Map<string, Map<string, number>>();
  let docCount = 0;
  let totalLength = 0;
  for (const rec of records) {
    if ((rec.text !== undefined) && (rec.text !== "")) {
      const tokens = tokenizeText((rec.text as string));
      docCount += 1;
      totalLength += tokens.length;
      docLengths[rec.id] = tokens.length;
      for (const tok of tokens) {
        {
          let bucket = postingMaps.get(tok);
          if (bucket === undefined) {
            bucket = new Map<string, number>();
            postingMaps.set(tok, bucket);
          }
          bucket.set(rec.id, ((bucket.get(rec.id) ?? 0) + 1));
        }
      }
    }
  }
  const postings = {  } as Record<string, (readonly [string, number])[]>;
  for (const [term, bucket] of postingMaps.entries()) {
    postings[term] = [...(bucket.entries())];
  }
  return { docCount, docLengths, postings, segmentRev, totalLength };
};

/** Collects live document IDs from a LogicDatabase relation so retracted and excise()'d records are excluded immediately on read. */
export const collectDatabaseLiveIds = (database: LogicDatabase, relationName: string, idColumn: string | undefined): ReadonlySet<string> => {
  const live = new Set<string>();
  const info = database.relations.get(relationName);
  if (info === undefined) {
    return live;
  }
  const colIdx = idColumn !== undefined ? info.columns.indexOf(idColumn) : (info.key?.[0] ?? 0);
  if (colIdx < 0) {
    return live;
  }
  const rows = database.facts.get(relationName);
  if (rows === undefined) {
    return live;
  }
  for (const tuple of rows.values()) {
    {
      const v = tuple[colIdx];
      if (v !== undefined) {
        live.add(String(v));
      }
    }
  }
  return live;
};

/** Checks persisted tombstones, caller excisedIds, live LogicDatabase membership, and optional db/filter predicate. */
export const isDocExcluded = (id: string, tombstones: ReadonlySet<string>, liveDbIds: ReadonlySet<string> | undefined, metadata: Readonly<Record<string, unknown>> | undefined, filter: ((id: string, metadata?: Readonly<Record<string, unknown>>) => boolean) | undefined): boolean => {
  if (tombstones.has(id)) {
    return true;
  }
  if ((liveDbIds !== undefined) && !(liveDbIds.has(id))) {
    return true;
  }
  if ((filter !== undefined) && !(filter(id, metadata))) {
    return true;
  }
  return false;
};

/** Evaluates global-IDF BM25 search across persisted object-store BM25 segments honoring tombstones, live LogicDatabase excisions, and filters. */
export const scoreBm25Segments = (segments: readonly PersistedBm25Segment[], queryText: string, limit: number, tombstones: ReadonlySet<string>, liveDbIds: ReadonlySet<string> | undefined, metadataMap: Readonly<Record<string, Readonly<Record<string, unknown>>>>, filter: ((id: string, metadata?: Readonly<Record<string, unknown>>) => boolean) | undefined): readonly SearchHit[] => {
  const terms = [...(new Set<string>(tokenizeText(queryText)))];
  if ((terms.length === 0) || (segments.length === 0)) {
    return [];
  }
  const latestRevByDoc = new Map<string, number>();
  const latestLenByDoc = new Map<string, number>();
  for (const seg of segments) {
    for (const [docId, docLen] of Object.entries(seg.docLengths)) {
      if (seg.segmentRev >= (latestRevByDoc.get(docId) ?? -1)) {
        latestRevByDoc.set(docId, seg.segmentRev);
        latestLenByDoc.set(docId, docLen);
      }
    }
  }
  let nDocs = 0;
  let totalLen = 0;
  for (const [docId, docLen] of latestLenByDoc.entries()) {
    if (!(isDocExcluded(docId, tombstones, liveDbIds, metadataMap[docId], filter))) {
      nDocs += 1;
      totalLen += docLen;
    }
  }
  if (nDocs === 0) {
    return [];
  }
  const avgdl = totalLen / nDocs;
  const scores = new Map<string, number>();
  const matched = new Map<string, Set<string>>();
  for (const term of terms) {
    {
      const tfByDoc = new Map<string, number>();
      for (const seg of segments) {
        {
          const list = seg.postings[term];
          if (list !== undefined) {
            for (const [docId, tf] of list) {
              if ((latestRevByDoc.get(docId) === seg.segmentRev) && !(isDocExcluded(docId, tombstones, liveDbIds, metadataMap[docId], filter))) {
                tfByDoc.set(docId, tf);
              }
            }
          }
        }
      }
      const df = tfByDoc.size;
      if (df > 0) {
        const idf = Math.log((1 + (((nDocs - df) + 0.5) / (df + 0.5))));
        for (const [docId, tf] of tfByDoc.entries()) {
          {
            const dl = latestLenByDoc.get(docId) ?? 1;
            const normLen = avgdl > 0 ? (dl / avgdl) : 1;
            const denom = tf + (DEFAULT_BM25_K1 * ((1 - DEFAULT_BM25_B) + (DEFAULT_BM25_B * normLen)));
            const s = denom > 0 ? (idf * ((tf * (DEFAULT_BM25_K1 + 1)) / denom)) : 0;
            scores.set(docId, ((scores.get(docId) ?? 0) + s));
            let mset = matched.get(docId);
            if (mset === undefined) {
              mset = new Set<string>();
              matched.set(docId, mset);
            }
            mset.add(term);
          }
        }
      }
    }
  }
  const hits = [] as SearchHit[];
  for (const [docId, rawScore] of scores.entries()) {
    {
      const mset = matched.get(docId);
      hits.push({ "id": docId, "matchedTerms": (mset === undefined ? [] : ([...(mset)]).sort()), "row": (metadataMap[docId] ?? {  }), "score": (Math.round((rawScore * 1_000_000)) / 1_000_000) });
    }
  }
  hits.sort(((a: SearchHit, b: SearchHit) => b.score !== a.score ? (b.score - a.score) : (String(a.id)).localeCompare(String(b.id))));
  return hits.slice(0, limit);
};

/** Decodes UTF-8 JSON bytes into a typed value. */
export const decodeJsonObject = (bytes: Uint8Array): unknown => {
  return JSON.parse(UTF8_DECODER.decode(bytes));
};

/** Encodes a JSON value to UTF-8 Uint8Array. */
export const encodeJsonBytes = (val: unknown): Uint8Array => {
  return UTF8_ENCODER.encode(JSON.stringify(val));
};

/** Groups records into spatial clusters with prepared and rotated vectors. */
export const buildBuiltClusters = (records: readonly VectorRecordInput[], dim: number, paddedDim: number, metric: AnnDistanceMetric, rotationSeed: number, targetClusterSize: number, idOffset: number): readonly BuiltClusterInput[] => {
  const rawVecs = [] as (readonly number[])[];
  const rotVecs = [] as (readonly number[])[];
  for (const rec of records) {
    {
      const prep = prepareVector(rec.vector, dim, metric);
      rawVecs.push(prep);
      rotVecs.push(rabitqRotate(prep, paddedDim, rotationSeed));
    }
  }
  const desiredClusters = Math.max(1, Math.ceil((records.length / Math.max(1, targetClusterSize))));
  const km = clusterVectorsKMeans(rotVecs, desiredClusters, rotationSeed);
  const out = [] as BuiltClusterInput[];
  for (let c = 0; c < km.centroids.length; c += 1) {
    {
      const docIds = [] as string[];
      const cRaw = [] as (readonly number[])[];
      const cRot = [] as (readonly number[])[];
      for (let i = 0; i < records.length; i += 1) {
        if (km.assignments[i] === c) {
          docIds.push(((records[i] as VectorRecordInput)).id);
          cRaw.push((rawVecs[i] as readonly number[]));
          cRot.push((rotVecs[i] as readonly number[]));
        }
      }
      if (docIds.length > 0) {
        out.push({ "centroid": (km.centroids[c] as readonly number[]), "clusterId": (idOffset + out.length), docIds, "rawVectors": cRaw, "rotatedVectors": cRot });
      }
    }
  }
  return out;
};

/** Extracts a single dim-length Float32 vector at localIndex from a fetched Wave-4 slab slice. */
export const readFloat32SliceVector = (bytes: Uint8Array, localIndex: number, dim: number): readonly number[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const base = (localIndex * dim) * 4;
  const vec = [] as number[];
  for (let d = 0; d < dim; d += 1) {
    vec.push(view.getFloat32((base + (d * 4)), true));
  }
  return vec;
};
