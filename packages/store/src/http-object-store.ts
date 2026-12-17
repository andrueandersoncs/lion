/**
 * Fetch-based HTTP / S3-compatible `ObjectStore` adapter supporting byte-range
 * `Range:` reads, `If-None-Match: *` CAS `putIfAbsent`, prefix `list`, and
 * `HEAD` `stat`.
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

export interface HttpObjectStoreOptions {
  /** Base URL for object paths (e.g. `https://bucket.example.com/lion`). */
  readonly baseUrl: string;
  /** Optional custom fetch implementation (defaults to `globalThis.fetch`). */
  readonly fetch?: typeof globalThis.fetch;
  /** Optional headers (e.g. `Authorization: Bearer ...`) sent on every request. */
  readonly headers?: Readonly<Record<string, string>>;
  /** Optional custom list URL resolver (defaults to `${baseUrl}?list-prefix=${encodeURIComponent(prefix)}`). */
  readonly listUrl?: (prefix: string) => string;
}

/** HTTP / S3-compatible `ObjectStore` for direct reads, byte-range slicing, and CAS writes. */
export class HttpObjectStore implements ObjectStore {
  private readonly baseUrl: string;

  private readonly fetchImpl: typeof globalThis.fetch;

  private readonly headers: Readonly<Record<string, string>>;

  private readonly listUrlFn: (prefix: string) => string;

  constructor(options: HttpObjectStoreOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    const customFetch = options.fetch;
    this.fetchImpl = (
      customFetch === undefined || customFetch === globalThis.fetch
        ? (...args: Parameters<typeof globalThis.fetch>) =>
            globalThis.fetch(...args)
        : (...args: Parameters<typeof globalThis.fetch>) => customFetch(...args)
    ) as typeof globalThis.fetch;
    this.headers = options.headers ?? {};
    this.listUrlFn =
      options.listUrl ??
      ((prefix: string) =>
        `${this.baseUrl}?list-prefix=${encodeURIComponent(prefix)}`);
  }

  private objectUrl(path: string): string {
    const key = normalizeObjectKey(path);
    return `${this.baseUrl}/${key.split("/").map(encodeURIComponent).join("/")}`;
  }

  async get(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    try {
      const res = await this.fetchImpl(this.objectUrl(path), {
        headers: this.headers,
        method: "GET",
        ...(opts?.signal === undefined ? {} : { signal: opts.signal }),
      });
      if (res.status === 404) {
        return undefined;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} reading ${path}`);
      }
      return new Uint8Array(await res.arrayBuffer());
    } catch (error) {
      throw toStoreError(`HttpObjectStore.get("${path}")`, error);
    }
  }

  async getRange(
    path: string,
    start: number,
    end?: number,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    try {
      resolveByteRange(0, start, end);
      if (
        (end !== undefined && Math.floor(start) === Math.floor(end)) ||
        (start < 0 && end === undefined && Math.trunc(start) === 0)
      ) {
        const meta = await this.stat(path, opts);
        return meta === undefined ? undefined : new Uint8Array(0);
      }
      const rangeHeader =
        start < 0 && end === undefined
          ? `bytes=${Math.trunc(start)}`
          : end === undefined
            ? `bytes=${Math.floor(start)}-`
            : `bytes=${Math.floor(start)}-${Math.floor(end) - 1}`;
      const res = await this.fetchImpl(this.objectUrl(path), {
        headers: { ...this.headers, Range: rangeHeader },
        method: "GET",
        ...(opts?.signal === undefined ? {} : { signal: opts.signal }),
      });
      if (res.status === 404) {
        return undefined;
      }
      if (res.status === 416) {
        return new Uint8Array(0);
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} range-reading ${path}`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (res.status === 206) {
        return bytes;
      }
      return sliceByteRange(bytes, start, end);
    } catch (error) {
      throw toStoreError(`HttpObjectStore.getRange("${path}")`, error);
    }
  }

  async put(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    try {
      const res = await this.fetchImpl(this.objectUrl(path), {
        body: new Uint8Array(data),
        headers: {
          "content-type": "application/octet-stream",
          ...this.headers,
        },
        method: "PUT",
        ...(opts?.signal === undefined ? {} : { signal: opts.signal }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} putting ${path}`);
      }
      const etag = res.headers.get("etag");
      return etag === null
        ? { size: data.byteLength }
        : { etag, size: data.byteLength };
    } catch (error) {
      throw toStoreError(`HttpObjectStore.put("${path}")`, error);
    }
  }

  async putIfAbsent(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    try {
      const res = await this.fetchImpl(this.objectUrl(path), {
        body: new Uint8Array(data),
        headers: {
          "content-type": "application/octet-stream",
          "if-none-match": "*",
          ...this.headers,
        },
        method: "PUT",
        ...(opts?.signal === undefined ? {} : { signal: opts.signal }),
      });
      if (res.status === 409 || res.status === 412) {
        throw new ConflictError(
          `Object "${path}" already exists (HTTP ${res.status} CAS failed).`,
          { actual: 1, expected: 0 }
        );
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} CAS-putting ${path}`);
      }
      const etag = res.headers.get("etag");
      return etag === null
        ? { size: data.byteLength }
        : { etag, size: data.byteLength };
    } catch (error) {
      throw toStoreError(`HttpObjectStore.putIfAbsent("${path}")`, error);
    }
  }

  async list(
    prefix: string,
    opts?: ObjectStoreOpOptions
  ): Promise<readonly string[]> {
    try {
      const normalized = normalizeObjectKey(prefix);
      const res = await this.fetchImpl(this.listUrlFn(normalized), {
        headers: this.headers,
        method: "GET",
        ...(opts?.signal === undefined ? {} : { signal: opts.signal }),
      });
      if (res.status === 404) {
        return [];
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} listing ${prefix}`);
      }
      const json: unknown = await res.json();
      const keys: readonly string[] = Array.isArray(json)
        ? (json as readonly string[])
        : ((json as { readonly keys?: readonly string[] } | null)?.keys ?? []);
      return keys.filter((k) => k.startsWith(normalized)).sort();
    } catch (error) {
      throw toStoreError(`HttpObjectStore.list("${prefix}")`, error);
    }
  }

  async delete(path: string, opts?: ObjectStoreOpOptions): Promise<void> {
    try {
      const res = await this.fetchImpl(this.objectUrl(path), {
        headers: this.headers,
        method: "DELETE",
        ...(opts?.signal === undefined ? {} : { signal: opts.signal }),
      });
      if (res.status !== 404 && !res.ok) {
        throw new Error(`HTTP ${res.status} deleting ${path}`);
      }
    } catch (error) {
      throw toStoreError(`HttpObjectStore.delete("${path}")`, error);
    }
  }

  async stat(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStat | undefined> {
    try {
      const res = await this.fetchImpl(this.objectUrl(path), {
        headers: this.headers,
        method: "HEAD",
        ...(opts?.signal === undefined ? {} : { signal: opts.signal }),
      });
      if (res.status === 404) {
        return undefined;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} stat ${path}`);
      }
      const lenHeader = res.headers.get("content-length");
      const lmHeader = res.headers.get("last-modified");
      const size = lenHeader === null ? 0 : Number(lenHeader);
      const parsedLm = lmHeader === null ? Number.NaN : Date.parse(lmHeader);
      return {
        modifiedAtMs: Number.isNaN(parsedLm) ? Date.now() : parsedLm,
        size,
      };
    } catch (error) {
      throw toStoreError(`HttpObjectStore.stat("${path}")`, error);
    }
  }
}
