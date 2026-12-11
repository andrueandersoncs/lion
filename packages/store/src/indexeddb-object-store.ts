/**
 * Browser-native W3C IndexedDB `ObjectStore` adapter enabling local-first offline `TieredBlockStore(L1 memory -> L2 IndexedDB -> L3 S3/HTTP)` Distributed Index Space replicas in any browser.
 */

import { ConflictError, type LogicError } from "@lionlang/core/errors";
import { type ObjectStore, sliceByteRange } from "@lionlang/core/logic";
import { Effect } from "effect";
import {
  nextLexPrefixBound,
  normalizeObjectKey,
  toLogicError,
} from "./storage-helpers.ts";

export interface IdbRequestLike<T = unknown> {
  readonly error?: unknown;
  onerror: ((ev: unknown) => void) | null;
  onsuccess: ((ev: unknown) => void) | null;
  readonly result: T;
}

export interface IdbOpenRequestLike extends IdbRequestLike<IdbDatabaseLike> {
  onblocked?: ((ev: unknown) => void) | null;
  onupgradeneeded: ((ev: unknown) => void) | null;
}

export interface IdbCursorLike {
  continue(): void;
  readonly key: unknown;
}

export interface IdbObjectStoreLike {
  add(value: unknown, key?: string): IdbRequestLike<unknown>;
  delete(key: string): IdbRequestLike<unknown>;
  get(key: string): IdbRequestLike<unknown>;
  openCursor(range?: unknown): IdbRequestLike<IdbCursorLike | null>;
  put(value: unknown, key?: string): IdbRequestLike<unknown>;
}

export interface IdbTransactionLike {
  abort(): void;
  readonly error?: unknown;
  objectStore(name: string): IdbObjectStoreLike;
  onabort: ((ev: unknown) => void) | null;
  oncomplete: ((ev: unknown) => void) | null;
  onerror: ((ev: unknown) => void) | null;
}

export interface IdbDatabaseLike {
  close(): void;
  createObjectStore(name: string): IdbObjectStoreLike;
  readonly objectStoreNames: { contains(name: string): boolean };
  transaction(
    storeNames: string | readonly string[],
    mode?: "readonly" | "readwrite"
  ): IdbTransactionLike;
}

export interface IdbFactoryLike {
  open(name: string, version?: number): IdbOpenRequestLike;
}

export interface IdbKeyRangeFactory {
  bound(
    lower: unknown,
    upper: unknown,
    lowerOpen?: boolean,
    upperOpen?: boolean
  ): unknown;
  lowerBound(lower: unknown, open?: boolean): unknown;
}

export interface IndexedDBObjectStoreOptions {
  readonly dbName?: string;
  /** Optional W3C `IDBFactory` override (defaults to `globalThis.indexedDB`). */
  readonly indexedDB?: IdbFactoryLike;
  /** Optional W3C `IDBKeyRange` override (defaults to `globalThis.IDBKeyRange`). */
  readonly keyRange?: IdbKeyRangeFactory;
  readonly storeName?: string;
}

interface StoredIdbEntry {
  readonly data: Uint8Array;
  readonly modifiedAtMs: number;
  readonly size: number;
}

const awaitIdbRequest = <T>(req: IdbRequestLike<T>): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("IndexedDB request failed"));
  });

const awaitIdbTransaction = (tx: IdbTransactionLike): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () =>
      reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () =>
      reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });

const isConstraintError = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  (error as { readonly name?: unknown }).name === "ConstraintError";

/** Browser IndexedDB `ObjectStore` supporting byte-range reads, atomic `putIfNotExists` CAS, and prefix-bounded `list`. */
export class IndexedDBObjectStore implements ObjectStore {
  private readonly dbName: string;

  private readonly factory: IdbFactoryLike | undefined;

  private readonly keyRange: IdbKeyRangeFactory | undefined;

  private readonly storeName: string;

  private dbPromise: Promise<IdbDatabaseLike> | undefined;

  constructor(options: IndexedDBObjectStoreOptions = {}) {
    this.dbName = options.dbName ?? "lion-object-store";
    this.storeName = options.storeName ?? "objects";
    const g = globalThis as {
      readonly IDBKeyRange?: IdbKeyRangeFactory;
      readonly indexedDB?: IdbFactoryLike;
    };
    this.factory = options.indexedDB ?? g.indexedDB;
    this.keyRange = options.keyRange ?? g.IDBKeyRange;
  }

  private openDb(): Promise<IdbDatabaseLike> {
    if (this.dbPromise !== undefined) {
      return this.dbPromise;
    }
    const factory = this.factory;
    if (factory === undefined) {
      return Promise.reject(
        new Error(
          "IndexedDB is unavailable in this environment (pass options.indexedDB)."
        )
      );
    }
    this.dbPromise = new Promise<IdbDatabaseLike>((resolve, reject) => {
      const req = factory.open(this.dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(this.storeName)) {
          db.createObjectStore(this.storeName);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        this.dbPromise = undefined;
        reject(
          req.error ?? new Error(`Failed to open IndexedDB "${this.dbName}"`)
        );
      };
      req.onblocked = () => {
        this.dbPromise = undefined;
        reject(new Error(`Opening IndexedDB "${this.dbName}" was blocked`));
      };
    });
    return this.dbPromise;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`IndexedDBObjectStore.get("${path}")`, error),
      try: async () => {
        const key = normalizeObjectKey(path);
        const db = await this.openDb();
        const tx = db.transaction(this.storeName, "readonly");
        const rec = (await awaitIdbRequest(
          tx.objectStore(this.storeName).get(key)
        )) as StoredIdbEntry | undefined;
        return rec === undefined ? undefined : new Uint8Array(rec.data);
      },
    });
  }

  getRange(
    path: string,
    start: number,
    end?: number
  ): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.gen({ self: this }, function* () {
      yield* sliceByteRange(new Uint8Array(0), start, end);
      const data = yield* this.get(path);
      if (data === undefined) {
        return undefined;
      }
      return yield* sliceByteRange(data, start, end);
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`IndexedDBObjectStore.put("${path}")`, error),
      try: async () => {
        const key = normalizeObjectKey(path);
        const db = await this.openDb();
        const tx = db.transaction(this.storeName, "readwrite");
        const done = awaitIdbTransaction(tx);
        const entry: StoredIdbEntry = {
          data: new Uint8Array(data),
          modifiedAtMs: Date.now(),
          size: data.byteLength,
        };
        tx.objectStore(this.storeName).put(entry, key);
        await done;
      },
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        error instanceof ConflictError
          ? error
          : isConstraintError(error)
            ? new ConflictError({
                actual: 1,
                expected: 0,
                message: `IndexedDB object "${path}" already exists.`,
              })
            : toLogicError(
                `IndexedDBObjectStore.putIfNotExists("${path}")`,
                error
              ),
      try: async () => {
        const key = normalizeObjectKey(path);
        const db = await this.openDb();
        const tx = db.transaction(this.storeName, "readwrite");
        const store = tx.objectStore(this.storeName);
        const entry: StoredIdbEntry = {
          data: new Uint8Array(data),
          modifiedAtMs: Date.now(),
          size: data.byteLength,
        };
        await new Promise<void>((resolve, reject) => {
          let reqErr: unknown;
          const addReq = store.add(entry, key);
          addReq.onerror = (ev) => {
            reqErr = addReq.error ?? new Error("IndexedDB add failed");
            if (
              typeof ev === "object" &&
              ev !== null &&
              "preventDefault" in ev &&
              typeof (ev as { preventDefault?: unknown }).preventDefault ===
                "function"
            ) {
              (ev as { preventDefault: () => void }).preventDefault();
            }
            try {
              tx.abort();
            } catch {
              undefined;
            }
          };
          tx.oncomplete = () =>
            reqErr === undefined ? resolve() : reject(reqErr);
          tx.onerror = () =>
            reject(reqErr ?? tx.error ?? new Error("IndexedDB add failed"));
          tx.onabort = () =>
            reject(reqErr ?? tx.error ?? new Error("IndexedDB add aborted"));
        });
      },
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`IndexedDBObjectStore.list("${prefix}")`, error),
      try: async () => {
        const normalized = normalizeObjectKey(prefix);
        const db = await this.openDb();
        const tx = db.transaction(this.storeName, "readonly");
        const store = tx.objectStore(this.storeName);
        let range: unknown;
        if (normalized !== "" && this.keyRange !== undefined) {
          const upper = nextLexPrefixBound(normalized);
          range =
            upper === undefined
              ? this.keyRange.lowerBound(normalized, false)
              : this.keyRange.bound(normalized, upper, false, true);
        }
        const keys: string[] = [];
        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const finish = (err?: unknown) => {
            if (settled) {
              return;
            }
            settled = true;
            if (err === undefined) {
              resolve();
            } else {
              reject(err);
            }
          };
          const req = store.openCursor(range);
          req.onsuccess = () => {
            const cursor = req.result;
            if (cursor === null) {
              finish();
              return;
            }
            const k = String(cursor.key);
            if (k.startsWith(normalized)) {
              keys.push(k);
            }
            cursor.continue();
          };
          req.onerror = () =>
            finish(req.error ?? new Error("IndexedDB cursor failed"));
          tx.onerror = () =>
            finish(tx.error ?? new Error("IndexedDB list failed"));
          tx.onabort = () =>
            finish(tx.error ?? new Error("IndexedDB list aborted"));
        });
        return keys.sort();
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`IndexedDBObjectStore.delete("${path}")`, error),
      try: async () => {
        const key = normalizeObjectKey(path);
        const db = await this.openDb();
        const tx = db.transaction(this.storeName, "readwrite");
        const done = awaitIdbTransaction(tx);
        tx.objectStore(this.storeName).delete(key);
        await done;
      },
    });
  }

  stat(
    path: string
  ): Effect.Effect<
    { readonly modifiedAtMs: number; readonly size: number } | undefined,
    LogicError
  > {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`IndexedDBObjectStore.stat("${path}")`, error),
      try: async () => {
        const key = normalizeObjectKey(path);
        const db = await this.openDb();
        const tx = db.transaction(this.storeName, "readonly");
        const rec = (await awaitIdbRequest(
          tx.objectStore(this.storeName).get(key)
        )) as StoredIdbEntry | undefined;
        return rec === undefined
          ? undefined
          : { modifiedAtMs: rec.modifiedAtMs, size: rec.size };
      },
    });
  }

  /** Closes the open IndexedDB handle cleanly. */
  async close(): Promise<void> {
    if (this.dbPromise !== undefined) {
      const db = await this.dbPromise;
      db.close();
      this.dbPromise = undefined;
    }
  }
}
