/**
 * Browser-safe storage exports for `@lionlang/store`: zero `node:*` or `bun:*` imports.
 * Exports `IndexedDBObjectStore`, `S3ObjectStore`, `signAwsV4Request`,
 * `HttpObjectStore`, `MemoryObjectStore`, `DistributedStore`, and core byte-range / error primitives.
 */

export {
  type BranchRef,
  type CommitAuditIssue,
  type CommitAuditReport,
  type CommitDiff,
  type CommitOptions,
  type CommitRecord,
  type DiffFact,
  DistributedStore,
  type DistributedStoreOptions,
  type GcOptions,
  type GcResult,
  type GcRootPin,
  GcRootsStore,
  type MergeConflict,
  type MergeOptions,
  type MergeResult,
  openDistributedStore,
} from "./distributed-store.ts";
export {
  HttpObjectStore,
  type HttpObjectStoreOptions,
} from "./http-object-store.ts";
export {
  type IdbCursorLike,
  type IdbDatabaseLike,
  type IdbFactoryLike,
  type IdbKeyRangeFactory,
  type IdbObjectStoreLike,
  type IdbOpenRequestLike,
  type IdbRequestLike,
  type IdbTransactionLike,
  IndexedDBObjectStore,
  type IndexedDBObjectStoreOptions,
} from "./indexeddb-object-store.ts";
export {
  ConflictError,
  MemoryObjectStore,
  normalizeObjectKey,
  type ObjectStat,
  type ObjectStore,
  type ObjectStoreOpOptions,
  type ObjectStorePutResult,
  probeObjectStoreConditionalWrites,
  resolveByteRange,
  StoreError,
  type StoreErrorCode,
  sliceByteRange,
  toStoreError,
} from "./object-store.ts";
export {
  type AwsV4SignInput,
  S3ObjectStore,
  type S3ObjectStoreOptions,
  signAwsV4Request,
} from "./s3-object-store.ts";
export { clampByteRangeEnd, clampByteRangeStart } from "./storage-kernel.ts";
