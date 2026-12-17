/**
 * Durable byte-level `ObjectStore` adapters (`MemoryObjectStore`, `FsObjectStore`,
 * `SqlObjectStore`, `SqliteObjectStore`, `HttpObjectStore`, `IndexedDBObjectStore`,
 * `S3ObjectStore`) and unified content-addressed `DistributedStore` for Lion databases.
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
export { FsObjectStore } from "./fs-object-store.ts";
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
export {
  SqlObjectStore,
  type SqlStorageDriver,
} from "./sql-object-store.ts";
export {
  type OpenedObjectStore,
  type OpenedStore,
  type OpenObjectStoreOptions,
  type OpenStoreOptions,
  openObjectStoreFromSpec,
  openStoreFromSpec,
  type RawSqliteDb,
  type RawSqliteStatement,
  SqliteObjectStore,
} from "./storage.ts";
export { errorCode, nextLexPrefixBound } from "./storage-helpers.ts";
export { clampByteRangeEnd, clampByteRangeStart } from "./storage-kernel.ts";
