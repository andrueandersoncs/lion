/**
 * Browser-native W3C IndexedDB `ObjectStore` adapter enabling local-first
 * offline persistence in any browser with zero Node/Bun runtime dependencies.
 */

import {
  ConflictError,
  normalizeObjectKey,
  type ObjectStat,
  type ObjectStore,
  type ObjectStoreOpOptions,
  type ObjectStorePutResult,
  resolveByteRange,
  sliceByteRange,
  toStoreError,
} from "./object-store.ts";
import { nextLexPrefixBound } from "./storage-helpers.ts";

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

/** Browser IndexedDB `ObjectStore` supporting byte-range reads, atomic `putIfAbsent` CAS, and prefix-bounded `list`. */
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

  async get(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    try {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      const db = await this.openDb();
      const tx = db.transaction(this.storeName, "readonly");
      const rec = (await awaitIdbRequest(
        tx.objectStore(this.storeName).get(key)
      )) as StoredIdbEntry | undefined;
      return rec === undefined ? undefined : new Uint8Array(rec.data);
    } catch (error) {
      throw toStoreError(`IndexedDBObjectStore.get("${path}")`, error);
    }
  }

  async getRange(
    path: string,
    start: number,
    end?: number,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    try {
      opts?.signal?.throwIfAborted();
      resolveByteRange(0, start, end);
      const data = await this.get(path, opts);
      if (data === undefined) {
        return undefined;
      }
      return sliceByteRange(data, start, end);
    } catch (error) {
      throw toStoreError(`IndexedDBObjectStore.getRange("${path}")`, error);
    }
  }

  async put(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    try {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      const db = await this.openDb();
      const tx = db.transaction(this.storeName, "readwrite");
      const done = awaitIdbTransaction(tx);
      const copy = new Uint8Array(data);
      const entry: StoredIdbEntry = {
        data: copy,
        modifiedAtMs: Date.now(),
        size: copy.byteLength,
      };
      tx.objectStore(this.storeName).put(entry, key);
      await done;
      return { size: copy.byteLength };
    } catch (error) {
      throw toStoreError(`IndexedDBObjectStore.put("${path}")`, error);
    }
  }

  async putIfAbsent(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    try {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      const db = await this.openDb();
      const tx = db.transaction(this.storeName, "readwrite");
      const store = tx.objectStore(this.storeName);
      const copy = new Uint8Array(data);
      const entry: StoredIdbEntry = {
        data: copy,
        modifiedAtMs: Date.now(),
        size: copy.byteLength,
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
            // Transaction may already be aborting.
          }
        };
        tx.oncomplete = () =>
          reqErr === undefined ? resolve() : reject(reqErr);
        tx.onerror = () =>
          reject(reqErr ?? tx.error ?? new Error("IndexedDB add failed"));
        tx.onabort = () =>
          reject(reqErr ?? tx.error ?? new Error("IndexedDB add aborted"));
      });
      return { size: copy.byteLength };
    } catch (error) {
      if (isConstraintError(error)) {
        throw new ConflictError(`IndexedDB object "${path}" already exists.`, {
          actual: 1,
          expected: 0,
        });
      }
      throw toStoreError(`IndexedDBObjectStore.putIfAbsent("${path}")`, error);
    }
  }

  async list(
    prefix: string,
    opts?: ObjectStoreOpOptions
  ): Promise<readonly string[]> {
    try {
      opts?.signal?.throwIfAborted();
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
    } catch (error) {
      throw toStoreError(`IndexedDBObjectStore.list("${prefix}")`, error);
    }
  }

  async delete(path: string, opts?: ObjectStoreOpOptions): Promise<void> {
    try {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      const db = await this.openDb();
      const tx = db.transaction(this.storeName, "readwrite");
      const done = awaitIdbTransaction(tx);
      tx.objectStore(this.storeName).delete(key);
      await done;
    } catch (error) {
      throw toStoreError(`IndexedDBObjectStore.delete("${path}")`, error);
    }
  }

  async stat(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStat | undefined> {
    try {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      const db = await this.openDb();
      const tx = db.transaction(this.storeName, "readonly");
      const rec = (await awaitIdbRequest(
        tx.objectStore(this.storeName).get(key)
      )) as StoredIdbEntry | undefined;
      return rec === undefined
        ? undefined
        : { modifiedAtMs: rec.modifiedAtMs, size: rec.size };
    } catch (error) {
      throw toStoreError(`IndexedDBObjectStore.stat("${path}")`, error);
    }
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
