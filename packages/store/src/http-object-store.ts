/**
 * Fetch-based HTTP / S3-compatible `ObjectStore` adapter supporting direct DIS block reads, byte-range `Range:` reads, `If-None-Match: *` CAS `putIfNotExists`, and `HEAD` `stat`.
 */

import { ConflictError, type LogicError } from "@lionlang/core/errors";
import { type ObjectStore, sliceByteRange } from "@lionlang/core/logic";
import { Effect } from "effect";
import { normalizeObjectKey, toLogicError } from "./storage-helpers.ts";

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

/** HTTP / S3-compatible `ObjectStore` for direct Distributed Index Space reads and CAS writes. */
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

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`HttpObjectStore.get("${path}")`, error),
      try: async () => {
        const res = await this.fetchImpl(this.objectUrl(path), {
          headers: this.headers,
          method: "GET",
        });
        if (res.status === 404) {
          return undefined;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} reading ${path}`);
        }
        return new Uint8Array(await res.arrayBuffer());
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
      if (
        (end !== undefined && Math.floor(start) === Math.floor(end)) ||
        (start < 0 && end === undefined && Math.trunc(start) === 0)
      ) {
        const meta = yield* this.stat(path);
        return meta === undefined ? undefined : new Uint8Array(0);
      }
      const rangeHeader =
        start < 0 && end === undefined
          ? `bytes=${Math.trunc(start)}`
          : end === undefined
            ? `bytes=${Math.floor(start)}-`
            : `bytes=${Math.floor(start)}-${Math.floor(end) - 1}`;
      return yield* Effect.tryPromise({
        catch: (error: unknown) =>
          toLogicError(`HttpObjectStore.getRange("${path}")`, error),
        try: async () => {
          const res = await this.fetchImpl(this.objectUrl(path), {
            headers: { ...this.headers, Range: rangeHeader },
            method: "GET",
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
          return Effect.runSync(sliceByteRange(bytes, start, end));
        },
      });
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`HttpObjectStore.put("${path}")`, error),
      try: async () => {
        const res = await this.fetchImpl(this.objectUrl(path), {
          body: new Uint8Array(data),
          headers: {
            "content-type": "application/octet-stream",
            ...this.headers,
          },
          method: "PUT",
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} putting ${path}`);
        }
      },
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) => {
        if (error instanceof ConflictError) {
          return error;
        }
        return toLogicError(`HttpObjectStore.putIfNotExists("${path}")`, error);
      },
      try: async () => {
        const res = await this.fetchImpl(this.objectUrl(path), {
          body: new Uint8Array(data),
          headers: {
            "content-type": "application/octet-stream",
            "if-none-match": "*",
            ...this.headers,
          },
          method: "PUT",
        });
        if (res.status === 409 || res.status === 412) {
          throw new ConflictError({
            actual: 1,
            expected: 0,
            message: `Object "${path}" already exists (HTTP ${res.status} CAS failed).`,
          });
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} CAS-putting ${path}`);
        }
      },
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`HttpObjectStore.list("${prefix}")`, error),
      try: async () => {
        const normalized = normalizeObjectKey(prefix);
        const res = await this.fetchImpl(this.listUrlFn(normalized), {
          headers: this.headers,
          method: "GET",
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
          : ((json as { readonly keys?: readonly string[] } | null)?.keys ??
            []);
        return keys.filter((k) => k.startsWith(normalized)).sort();
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`HttpObjectStore.delete("${path}")`, error),
      try: async () => {
        const res = await this.fetchImpl(this.objectUrl(path), {
          headers: this.headers,
          method: "DELETE",
        });
        if (res.status !== 404 && !res.ok) {
          throw new Error(`HTTP ${res.status} deleting ${path}`);
        }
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
        toLogicError(`HttpObjectStore.stat("${path}")`, error),
      try: async () => {
        const res = await this.fetchImpl(this.objectUrl(path), {
          headers: this.headers,
          method: "HEAD",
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
        const modifiedAtMs =
          lmHeader === null ? Date.now() : Date.parse(lmHeader) || Date.now();
        return { modifiedAtMs, size };
      },
    });
  }
}
