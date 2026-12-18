/**
 * Shared types, constants, and path/chunking utilities for watermark-gated
 * durable reactive projections in `@lionlang/server`.
 */

import type { DatalogEngine, RuntimeVal, Val } from "@lionlang/core";
import type { DistributedStore, ObjectStore } from "@lionlang/store/browser";
import type {
  ProjectionBackfillStatus,
  ProjectionDeliveryReason,
  ProjectionStatus,
} from "./projections-kernel.ts";

export interface ProjectionDatom {
  readonly added: boolean;
  readonly relation: string;
  readonly tuple: readonly Val[];
  readonly tx: number;
}

export interface ProjectionSelector {
  /** Column index holding the entity ID in relation tuples (default 0). */
  readonly entityColumn?: number;
  /** Entity kind(s) matched via `typeRelation` or `typeField`. */
  readonly entityKind?: string | readonly string[];
  /** Fact/field-based filter (matches relation names or EAV field positions). */
  readonly fields?: readonly string[];
  /** Relation-name filter (Lion native n-ary relations). */
  readonly relations?: readonly string[];
  /** Field URI used for EAV/SEAV type facts (default `"schema:entity:type"`). */
  readonly typeField?: string;
  /** Relation name storing `[entity, kind]` pairs (default `"entity_type"`). */
  readonly typeRelation?: string;
  /** Optional Lion Datalog `["query", ...]` expression binding `?e` / `?E` or the first variable. */
  readonly where?: unknown;
  /** Optional explicit relation names referenced by `where` (auto-inferred when omitted). */
  readonly whereRelations?: readonly string[];
}

export interface ProjectionDelivery {
  /** Idempotency key for unordered at-least-once sink delivery. */
  readonly deliveryId: string;
  readonly entities: readonly string[];
  readonly generation: number;
  readonly graph: string;
  readonly projection: string;
  readonly reason: ProjectionDeliveryReason;
  readonly watermark: number;
}

export interface ProjectionBatchConfig {
  readonly maxEntities?: number;
}

export interface ProjectionRetryConfig {
  readonly deadLetter?: boolean;
  readonly initialBackoffMs?: number;
  readonly maxAttempts?: number;
  readonly maxBackoffMs?: number;
  readonly maxDeadLetters?: number;
  readonly maxPendingBatches?: number;
}

export interface ProjectionConfig {
  readonly autoStart?: boolean;
  readonly batch?: ProjectionBatchConfig;
  readonly graph?: string;
  readonly name: string;
  readonly retry?: ProjectionRetryConfig;
  readonly select?: ProjectionSelector;
  readonly sink: ProjectionSinkConfig;
  readonly watermarkMode?: ProjectionWatermarkMode;
}

export interface ProjectionWalCursor {
  readonly lastChunkKey: string;
  readonly lastSeq: number;
}

export interface ProjectionPendingBatch {
  readonly attempts: number;
  readonly createdAtMs: number;
  readonly deliveryId: string;
  readonly entities: readonly string[];
  readonly generation: number;
  readonly lastError?: string;
  readonly nextAttemptAtMs: number;
  readonly reason: ProjectionDeliveryReason;
  readonly watermark: number;
}

export interface ProjectionDeadLetter {
  readonly attempts: number;
  readonly createdAtMs: number;
  readonly deliveryId: string;
  readonly entities: readonly string[];
  readonly failedAtMs: number;
  readonly generation: number;
  readonly lastError: string;
  readonly reason: ProjectionDeliveryReason;
  readonly watermark: number;
}

export interface ProjectionBackfillState {
  readonly cursor: string | null;
  readonly finishedAtMs: number | null;
  readonly processed: number;
  readonly startedAtMs: number | null;
  readonly status: ProjectionBackfillStatus;
  readonly watermark: number;
}

export interface ProjectionStats {
  readonly deliveredBatches: number;
  readonly deliveredEntities: number;
  readonly failedDeliveries: number;
  readonly lastDeliveryAtMs: number | null;
  readonly lastError: string | null;
}

export interface ProjectionDurableState {
  readonly backfill: ProjectionBackfillState;
  readonly cursorWatermark: number;
  readonly deadLetters: readonly ProjectionDeadLetter[];
  readonly generation: number;
  readonly graph: string;
  readonly name: string;
  readonly pendingBatches: readonly ProjectionPendingBatch[];
  readonly stats: ProjectionStats;
  readonly status: ProjectionStatus;
  readonly walCursor: ProjectionWalCursor;
}

export interface MaterializedEntityFact {
  readonly relation: string;
  readonly tuple: readonly unknown[];
}

export interface MaterializedEntityDocument {
  readonly facts: readonly MaterializedEntityFact[];
  readonly graph: string;
  readonly id: string;
  readonly tombstone: boolean;
  readonly updatedAt: number;
  readonly watermark: number;
}

export interface ProjectionStatusSnapshot {
  readonly backfill: ProjectionBackfillState;
  readonly cursorWatermark: number;
  readonly deadLetterCount: number;
  readonly generation: number;
  readonly graph: string;
  readonly lag: number;
  readonly name: string;
  readonly pendingCount: number;
  readonly publishedWatermark: number;
  readonly sinkKind: ProjectionSinkConfig["kind"];
  readonly stats: ProjectionStats;
  readonly status: ProjectionStatus;
  readonly walCursor: ProjectionWalCursor;
  readonly watermarkMode: ProjectionWatermarkMode;
}

export interface ProjectionTickResult {
  readonly backfillEnqueued: number;
  readonly deliveredBatches: number;
  readonly failedBatches: number;
  readonly lag: number;
  readonly name: string;
  readonly scannedEntries: number;
  readonly status: ProjectionStatus;
  readonly watermark: number;
}

export interface ProjectionSource {
  readonly bindings?: Readonly<Record<string, RuntimeVal>>;
  readonly branch?: string;
  readonly checkpointWatermark?: () => Promise<number> | number;
  readonly database: DatalogEngine;
  readonly distributedStore: DistributedStore;
  readonly revision: number;
  readonly scopeDomain?: string;
}

export interface ProjectionManagerOptions {
  readonly now?: () => number;
  readonly objectStore?: ObjectStore;
  readonly projections?: readonly ProjectionConfig[];
  readonly source: ProjectionSource;
  readonly statePrefix?: string;
}

export type ProjectionWatermarkMode = "manifest" | "checkpoint";

export type ProjectionSinkHandler = (
  batch: ProjectionDelivery
) => Promise<void> | void;

export type ProjectionSinkConfig =
  | { readonly handler: ProjectionSinkHandler; readonly kind: "callback" }
  | {
      readonly fetchFn?: typeof fetch;
      readonly headers?: Readonly<Record<string, string>>;
      readonly kind: "webhook";
      readonly url: string;
    }
  | {
      readonly entityColumn?: number;
      readonly graph?: string;
      readonly kind: "object-store";
      readonly objectStore?: ObjectStore;
      readonly prefix?: string;
    };

export const DEFAULT_TYPE_RELATION = "entity_type";
export const DEFAULT_TYPE_FIELD = "schema:entity:type";
export const DEFAULT_ENTITY_PREFIX = "entities/";
export const DEFAULT_STATE_PREFIX = "projections/";

export const normalizeProjectionPrefix = (prefix: string): string =>
  prefix === "" || prefix.endsWith("/") ? prefix : `${prefix}/`;

export const parseSeqFromWalPath = (path: string): number => {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const dot = file.indexOf(".");
  const parsed = Number.parseInt(dot >= 0 ? file.slice(0, dot) : file, 10);
  return Number.isFinite(parsed) ? parsed : 0;
};

export const safeSegment = (value: string): string =>
  value === "." || value === ".."
    ? encodeURIComponent(`_${value}`)
    : encodeURIComponent(value);

export const materializedEntityPath = (
  prefix: string,
  graph: string,
  entityId: string
): string =>
  `${normalizeProjectionPrefix(prefix)}${safeSegment(graph)}/${safeSegment(entityId)}.json`;

export const chunkEntities = (
  entities: readonly string[],
  maxEntities: number
): readonly (readonly string[])[] => {
  const chunks: (readonly string[])[] = [];
  for (let i = 0; i < entities.length; i += maxEntities) {
    chunks.push(entities.slice(i, i + maxEntities));
  }
  return chunks;
};
