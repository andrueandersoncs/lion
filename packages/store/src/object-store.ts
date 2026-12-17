/**
 * Core byte-level `ObjectStore` contract, typed storage errors (`StoreError`,
 * `ConflictError`), verified byte-range slicing (`sliceByteRange`), CAS probe,
 * and in-memory reference adapter (`MemoryObjectStore`).
 */

import { clampByteRangeEnd, clampByteRangeStart } from "./storage-kernel.ts";

export type StoreErrorCode =
  | "CONFLICT"
  | "CORRUPT_DATA"
  | "INVALID_KEY"
  | "INVALID_RANGE"
  | "INVALID_SPEC"
  | "IO_ERROR"
  | "NOT_FOUND"
  | "UNSUPPORTED";

/** Typed error for all byte-level and distributed Lion storage failures. */
export class StoreError extends Error {
  readonly code: StoreErrorCode;

  override readonly cause?: unknown;

  constructor(
    message: string,
    code: StoreErrorCode = "IO_ERROR",
    options?: { readonly cause?: unknown }
  ) {
    super(message);
    this.name = "StoreError";
    this.code = code;
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

/** Optimistic concurrency / conditional-create (`putIfAbsent`) conflict error. */
export class ConflictError extends StoreError {
  readonly actual?: number | string;

  readonly expected?: number | string;

  constructor(
    message: string,
    details?: {
      readonly actual?: number | string;
      readonly cause?: unknown;
      readonly expected?: number | string;
    }
  ) {
    super(message, "CONFLICT", details);
    this.name = "ConflictError";
    if (details?.expected !== undefined) {
      this.expected = details.expected;
    }
    if (details?.actual !== undefined) {
      this.actual = details.actual;
    }
  }
}

export interface ObjectStat {
  readonly modifiedAtMs: number;
  readonly size: number;
}

export interface ObjectStorePutResult {
  readonly etag?: string;
  readonly size: number;
}

export interface ObjectStoreOpOptions {
  readonly signal?: AbortSignal;
}

/** Pure Promise-based byte-level object storage interface with conditional-create CAS. */
export interface ObjectStore {
  delete(path: string, opts?: ObjectStoreOpOptions): Promise<void>;
  get(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined>;
  getRange?(
    path: string,
    start: number,
    end?: number,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined>;
  list(prefix: string, opts?: ObjectStoreOpOptions): Promise<readonly string[]>;
  put(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult>;
  putIfAbsent(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult>;
  stat(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStat | undefined>;
}

const LEADING_SLASHES = /^\/+/;

/** Strips leading slashes from an object key and rejects path-traversal segments (`..`). */
export const normalizeObjectKey = (key: string): string => {
  const cleaned = key.replace(LEADING_SLASHES, "");
  for (const part of cleaned.split("/")) {
    if (part === "..") {
      throw new StoreError(
        `Invalid object key "${key}": path traversal is forbidden.`,
        "INVALID_KEY"
      );
    }
  }
  return cleaned;
};

/** Wraps an unknown error into a contextual `StoreError` without double-wrapping existing `StoreError`s. */
export const toStoreError = (
  context: string,
  error: unknown,
  code: StoreErrorCode = "IO_ERROR"
): StoreError => {
  if (error instanceof StoreError) {
    return error;
  }
  const detail = error instanceof Error ? error.message : String(error);
  return new StoreError(`${context}: ${detail}`, code, { cause: error });
};

/** Validates and resolves `[start, end)` byte offsets (supporting negative suffix starts) against `size`. */
export const resolveByteRange = (
  size: number,
  start: number,
  end?: number
): { readonly hi: number; readonly lo: number } => {
  if (!Number.isFinite(start)) {
    throw new StoreError(
      `Invalid byte-range start: ${String(start)}`,
      "INVALID_RANGE"
    );
  }
  if (end !== undefined && !Number.isFinite(end)) {
    throw new StoreError(
      `Invalid byte-range end: ${String(end)}`,
      "INVALID_RANGE"
    );
  }
  if (start < 0 && end !== undefined) {
    throw new StoreError(
      "Negative suffix byte-range start cannot specify an end offset.",
      "INVALID_RANGE"
    );
  }
  if (end !== undefined && end < 0) {
    throw new StoreError(
      `Byte-range end must be non-negative, got ${end}.`,
      "INVALID_RANGE"
    );
  }
  if (end !== undefined && Math.floor(end) < Math.floor(start)) {
    throw new StoreError(
      `Byte-range end (${end}) must be >= start (${start}).`,
      "INVALID_RANGE"
    );
  }
  const safeSize = Math.max(0, Math.floor(size));
  const lo =
    start < 0 && Math.trunc(start) === 0
      ? safeSize
      : clampByteRangeStart(
          safeSize,
          start < 0 ? Math.trunc(start) : Math.floor(start)
        );
  const hi = clampByteRangeEnd(
    safeSize,
    lo,
    end !== undefined,
    end === undefined ? safeSize : Math.floor(end)
  );
  return { hi, lo };
};

/** Slices `data` using verified `[start, end)` byte-range clamping (supporting negative suffix offsets). */
export const sliceByteRange = (
  data: Uint8Array,
  start: number,
  end?: number
): Uint8Array => {
  const { lo, hi } = resolveByteRange(data.byteLength, start, end);
  if (hi <= lo) {
    return new Uint8Array(0);
  }
  return data.slice(lo, hi);
};

interface MemoryEntry {
  readonly data: Uint8Array;
  readonly modifiedAtMs: number;
}

const syncPromise = <T>(fn: () => T): Promise<T> => {
  try {
    return Promise.resolve(fn());
  } catch (error) {
    return Promise.reject(error);
  }
};

/** In-memory reference `ObjectStore` with defensive byte copies, atomic `putIfAbsent`, and range reads. */
export class MemoryObjectStore implements ObjectStore {
  private readonly entries = new Map<string, MemoryEntry>();

  private readonly nowFn: () => number;

  constructor(options?: { readonly now?: () => number }) {
    this.nowFn = options?.now ?? (() => Date.now());
  }

  get size(): number {
    return this.entries.size;
  }

  get(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    return syncPromise(() => {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      const entry = this.entries.get(key);
      return entry === undefined ? undefined : new Uint8Array(entry.data);
    });
  }

  getRange(
    path: string,
    start: number,
    end?: number,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    return syncPromise(() => {
      opts?.signal?.throwIfAborted();
      resolveByteRange(0, start, end);
      const key = normalizeObjectKey(path);
      const entry = this.entries.get(key);
      return entry === undefined
        ? undefined
        : sliceByteRange(entry.data, start, end);
    });
  }

  put(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    return syncPromise(() => {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      const copy = new Uint8Array(data);
      this.entries.set(key, { data: copy, modifiedAtMs: this.nowFn() });
      return { size: copy.byteLength };
    });
  }

  putIfAbsent(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    return syncPromise(() => {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      if (this.entries.has(key)) {
        throw new ConflictError(
          `Object "${path}" already exists (CAS failed).`,
          { actual: 1, expected: 0 }
        );
      }
      const copy = new Uint8Array(data);
      this.entries.set(key, { data: copy, modifiedAtMs: this.nowFn() });
      return { size: copy.byteLength };
    });
  }

  delete(path: string, opts?: ObjectStoreOpOptions): Promise<void> {
    return syncPromise(() => {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      this.entries.delete(key);
    });
  }

  list(
    prefix: string,
    opts?: ObjectStoreOpOptions
  ): Promise<readonly string[]> {
    return syncPromise(() => {
      opts?.signal?.throwIfAborted();
      const normalized = normalizeObjectKey(prefix);
      const out: string[] = [];
      for (const key of this.entries.keys()) {
        if (key.startsWith(normalized)) {
          out.push(key);
        }
      }
      return out.sort();
    });
  }

  stat(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStat | undefined> {
    return syncPromise(() => {
      opts?.signal?.throwIfAborted();
      const key = normalizeObjectKey(path);
      const entry = this.entries.get(key);
      return entry === undefined
        ? undefined
        : { modifiedAtMs: entry.modifiedAtMs, size: entry.data.byteLength };
    });
  }
}

/**
 * Verifies whether `store` actually enforces conditional `putIfAbsent` writes
 * (rejecting duplicate keys with `ConflictError`) and cleans up its probe key.
 */
export const probeObjectStoreConditionalWrites = async (
  store: ObjectStore,
  prefix = ""
): Promise<{ readonly supported: boolean }> => {
  const cleanPrefix = prefix === "" ? "" : normalizeObjectKey(prefix);
  const sep = cleanPrefix === "" || cleanPrefix.endsWith("/") ? "" : "/";
  const id =
    typeof globalThis.crypto?.randomUUID === "function"
      ? globalThis.crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const probeKey = `${cleanPrefix}${sep}.lion-cas-probe-${id}`;
  const probePayload = new Uint8Array([0x6c, 0x69, 0x6f, 0x6e]);
  let created = false;
  try {
    await store.putIfAbsent(probeKey, probePayload);
    created = true;
    try {
      await store.putIfAbsent(probeKey, probePayload);
      return { supported: false };
    } catch (error) {
      if (error instanceof ConflictError) {
        return { supported: true };
      }
      if (error instanceof StoreError && error.code === "CONFLICT") {
        return { supported: true };
      }
      throw error;
    }
  } finally {
    if (created) {
      await store.delete(probeKey);
    }
  }
};
