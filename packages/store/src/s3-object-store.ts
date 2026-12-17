/**
 * Zero-dependency AWS S3 / Cloudflare R2 / MinIO `ObjectStore` adapter using
 * WebCrypto AWS Signature Version 4 (`AWS4-HMAC-SHA256`), conditional
 * `If-None-Match: *` CAS writes (`putIfAbsent`), HTTP byte-range reads, and
 * strict paginated ListObjectsV2 XML listing.
 */

import {
  encodeRfc3986,
  parseListObjectsV2Xml,
  signAwsV4Request,
} from "./aws-sigv4.ts";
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

export { type AwsV4SignInput, signAwsV4Request } from "./aws-sigv4.ts";

export interface S3ObjectStoreOptions {
  readonly accessKeyId: string;
  readonly bucket: string;
  /** Optional custom endpoint (e.g. Cloudflare R2 `https://<acct>.r2.cloudflarestorage.com` or MinIO). */
  readonly endpoint?: string;
  readonly fetch?: typeof globalThis.fetch;
  /** Use path-style URLs (`endpoint/bucket/key`). Defaults to `true` when `endpoint` is provided, else `false`. */
  readonly forcePathStyle?: boolean;
  /** Injectable clock for deterministic SigV4 signing tests. */
  readonly now?: () => Date;
  /** Optional bucket key prefix applied to all operations. */
  readonly prefix?: string;
  /** AWS region (e.g. `"us-east-1"`, or `"auto"` for Cloudflare R2). */
  readonly region: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
}

/** AWS S3 / Cloudflare R2 / MinIO `ObjectStore` implementation backed by pure WebCrypto SigV4 signing. */
export class S3ObjectStore implements ObjectStore {
  private readonly accessKeyId: string;

  private readonly bucket: string;

  private readonly endpoint: string;

  private readonly fetchImpl: typeof globalThis.fetch;

  private readonly forcePathStyle: boolean;

  private readonly nowFn: () => Date;

  private readonly prefix: string;

  private readonly region: string;

  private readonly secretAccessKey: string;

  private readonly sessionToken: string | undefined;

  constructor(options: S3ObjectStoreOptions) {
    this.accessKeyId = options.accessKeyId;
    this.bucket = options.bucket;
    this.region = options.region;
    this.secretAccessKey = options.secretAccessKey;
    this.sessionToken = options.sessionToken;
    const customFetch = options.fetch;
    this.fetchImpl = (
      customFetch === undefined || customFetch === globalThis.fetch
        ? (...args: Parameters<typeof globalThis.fetch>) =>
            globalThis.fetch(...args)
        : (...args: Parameters<typeof globalThis.fetch>) => customFetch(...args)
    ) as typeof globalThis.fetch;
    this.nowFn = options.now ?? (() => new Date());
    this.forcePathStyle =
      options.forcePathStyle ?? options.endpoint !== undefined;
    const rawEndpoint =
      options.endpoint ?? `https://s3.${options.region}.amazonaws.com`;
    this.endpoint = rawEndpoint.replace(/\/+$/, "");
    const cleanPrefix =
      options.prefix === undefined || options.prefix === ""
        ? ""
        : normalizeObjectKey(options.prefix);
    this.prefix =
      cleanPrefix === "" || cleanPrefix.endsWith("/")
        ? cleanPrefix
        : `${cleanPrefix}/`;
  }

  private fullKey(path: string): string {
    return `${this.prefix}${normalizeObjectKey(path)}`;
  }

  private bucketBaseUrl(): string {
    if (this.forcePathStyle) {
      return `${this.endpoint}/${encodeRfc3986(this.bucket)}`;
    }
    const parsed = new URL(this.endpoint);
    const basePath = parsed.pathname.replace(/\/+$/, "");
    return `${parsed.protocol}//${this.bucket}.${parsed.host}${basePath}`;
  }

  private objectUrl(path: string): string {
    const encoded = this.fullKey(path).split("/").map(encodeRfc3986).join("/");
    return `${this.bucketBaseUrl()}/${encoded}`;
  }

  private async signedFetch(
    method: string,
    url: string,
    headers?: Readonly<Record<string, string>>,
    body?: Uint8Array,
    signal?: AbortSignal
  ): Promise<Response> {
    const signedHeaders = await signAwsV4Request({
      accessKeyId: this.accessKeyId,
      ...(body === undefined ? {} : { body }),
      ...(headers === undefined ? {} : { headers }),
      method,
      now: this.nowFn(),
      region: this.region,
      secretAccessKey: this.secretAccessKey,
      ...(this.sessionToken === undefined
        ? {}
        : { sessionToken: this.sessionToken }),
      url,
    });
    const fetchHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(signedHeaders)) {
      if (k !== "host") {
        fetchHeaders[k] = v;
      }
    }
    return this.fetchImpl(url, {
      ...(body === undefined ? {} : { body: new Uint8Array(body) }),
      headers: fetchHeaders,
      method,
      ...(signal === undefined ? {} : { signal }),
    });
  }

  async get(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<Uint8Array | undefined> {
    try {
      const res = await this.signedFetch(
        "GET",
        this.objectUrl(path),
        undefined,
        undefined,
        opts?.signal
      );
      if (res.status === 404) {
        return undefined;
      }
      if (!res.ok) {
        throw new Error(`S3 HTTP ${res.status} reading ${path}`);
      }
      return new Uint8Array(await res.arrayBuffer());
    } catch (error) {
      throw toStoreError(`S3ObjectStore.get("${path}")`, error);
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
      const res = await this.signedFetch(
        "GET",
        this.objectUrl(path),
        { range: rangeHeader },
        undefined,
        opts?.signal
      );
      if (res.status === 404) {
        return undefined;
      }
      if (res.status === 416) {
        return new Uint8Array(0);
      }
      if (!res.ok) {
        throw new Error(`S3 HTTP ${res.status} range-reading ${path}`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      return res.status === 206 ? bytes : sliceByteRange(bytes, start, end);
    } catch (error) {
      throw toStoreError(`S3ObjectStore.getRange("${path}")`, error);
    }
  }

  async put(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    try {
      const res = await this.signedFetch(
        "PUT",
        this.objectUrl(path),
        { "content-type": "application/octet-stream" },
        data,
        opts?.signal
      );
      if (!res.ok) {
        throw new Error(`S3 HTTP ${res.status} putting ${path}`);
      }
      const etag = res.headers.get("etag");
      return etag === null
        ? { size: data.byteLength }
        : { etag, size: data.byteLength };
    } catch (error) {
      throw toStoreError(`S3ObjectStore.put("${path}")`, error);
    }
  }

  async putIfAbsent(
    path: string,
    data: Uint8Array,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStorePutResult> {
    try {
      const res = await this.signedFetch(
        "PUT",
        this.objectUrl(path),
        {
          "content-type": "application/octet-stream",
          "if-none-match": "*",
        },
        data,
        opts?.signal
      );
      if (res.status === 409 || res.status === 412) {
        throw new ConflictError(
          `S3 object "${path}" already exists (HTTP ${res.status} CAS failed).`,
          { actual: 1, expected: 0 }
        );
      }
      if (!res.ok) {
        throw new Error(`S3 HTTP ${res.status} CAS-putting ${path}`);
      }
      const etag = res.headers.get("etag");
      return etag === null
        ? { size: data.byteLength }
        : { etag, size: data.byteLength };
    } catch (error) {
      throw toStoreError(`S3ObjectStore.putIfAbsent("${path}")`, error);
    }
  }

  async list(
    prefix: string,
    opts?: ObjectStoreOpOptions
  ): Promise<readonly string[]> {
    try {
      const fullPrefix = this.fullKey(prefix);
      const collected: string[] = [];
      let token: string | undefined;
      const seenTokens = new Set<string>();
      while (true) {
        const params = new URLSearchParams({
          "list-type": "2",
          prefix: fullPrefix,
        });
        if (token !== undefined) {
          params.set("continuation-token", token);
        }
        const url = `${this.bucketBaseUrl()}/?${params.toString()}`;
        const res = await this.signedFetch(
          "GET",
          url,
          undefined,
          undefined,
          opts?.signal
        );
        if (!res.ok) {
          throw new Error(`S3 HTTP ${res.status} listing ${prefix}`);
        }
        const page = parseListObjectsV2Xml(
          new TextDecoder("utf-8", { fatal: true }).decode(
            await res.arrayBuffer()
          )
        );
        for (const key of page.keys) {
          if (!key.startsWith(fullPrefix)) {
            throw new Error("S3 returned an unexpected key");
          }
          collected.push(key.slice(this.prefix.length));
        }
        if (page.nextToken === undefined) {
          break;
        }
        if (seenTokens.has(page.nextToken)) {
          throw new Error(
            `S3 ListObjectsV2 repeated continuation token "${page.nextToken}"`
          );
        }
        seenTokens.add(page.nextToken);
        token = page.nextToken;
      }
      return collected.sort();
    } catch (error) {
      throw toStoreError(`S3ObjectStore.list("${prefix}")`, error);
    }
  }

  async delete(path: string, opts?: ObjectStoreOpOptions): Promise<void> {
    try {
      const res = await this.signedFetch(
        "DELETE",
        this.objectUrl(path),
        undefined,
        undefined,
        opts?.signal
      );
      if (res.status !== 404 && !res.ok) {
        throw new Error(`S3 HTTP ${res.status} deleting ${path}`);
      }
    } catch (error) {
      throw toStoreError(`S3ObjectStore.delete("${path}")`, error);
    }
  }

  async stat(
    path: string,
    opts?: ObjectStoreOpOptions
  ): Promise<ObjectStat | undefined> {
    try {
      const res = await this.signedFetch(
        "HEAD",
        this.objectUrl(path),
        undefined,
        undefined,
        opts?.signal
      );
      if (res.status === 404) {
        return undefined;
      }
      if (!res.ok) {
        throw new Error(`S3 HTTP ${res.status} stat ${path}`);
      }
      const lenHeader = res.headers.get("content-length");
      const lmHeader = res.headers.get("last-modified");
      const parsedLm = lmHeader === null ? Number.NaN : Date.parse(lmHeader);
      return {
        modifiedAtMs: Number.isNaN(parsedLm) ? Date.now() : parsedLm,
        size: lenHeader === null ? 0 : Number(lenHeader),
      };
    } catch (error) {
      throw toStoreError(`S3ObjectStore.stat("${path}")`, error);
    }
  }
}
