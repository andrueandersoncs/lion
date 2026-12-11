/**
 * Browser-safe ObjectStore adapters for `@lionlang/store`: zero `node:*` or `bun:*` imports.
 * Exports `IndexedDBObjectStore` (W3C IndexedDB / browser local-first storage) and `S3ObjectStore` (WebCrypto AWS SigV4 S3/R2).
 */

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
  type AwsV4SignInput,
  S3ObjectStore,
  type S3ObjectStoreOptions,
  signAwsV4Request,
} from "./s3-object-store.ts";
