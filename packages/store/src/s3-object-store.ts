/**
 * Zero-dependency AWS S3 / Cloudflare R2 / MinIO `ObjectStore` adapter using WebCrypto AWS Signature Version 4 (`AWS4-HMAC-SHA256`), conditional `If-None-Match: *` CAS writes, HTTP byte-range reads, and paginated ListObjectsV2 XML listing.
 */

import { ConflictError, type LogicError } from "@lionlang/core/errors";
import { type ObjectStore, sliceByteRange } from "@lionlang/core/logic";
import { Effect } from "effect";
import { normalizeObjectKey, toLogicError } from "./storage-helpers.ts";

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

export interface AwsV4SignInput {
  readonly accessKeyId: string;
  readonly body?: Uint8Array;
  readonly headers?: Readonly<Record<string, string>>;
  readonly method: string;
  readonly now?: Date;
  readonly region: string;
  readonly secretAccessKey: string;
  readonly service?: string;
  readonly sessionToken?: string;
  readonly url: string;
}

const utf8 = new TextEncoder();

const toHex = (bytes: ArrayBuffer | Uint8Array): string => {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let out = "";
  for (const b of arr) {
    out += b.toString(16).padStart(2, "0");
  }
  return out;
};

const sha256Hex = async (data: Uint8Array): Promise<string> => {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return toHex(await globalThis.crypto.subtle.digest("SHA-256", copy));
};

const hmacSha256 = async (
  key: Uint8Array,
  msg: string
): Promise<Uint8Array> => {
  const keyBuf = new Uint8Array(key.byteLength);
  keyBuf.set(key);
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    keyBuf,
    { hash: "SHA-256", name: "HMAC" },
    false,
    ["sign"]
  );
  const sig = await globalThis.crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    utf8.encode(msg)
  );
  return new Uint8Array(sig);
};

const encodeRfc3986 = (str: string): string =>
  encodeURIComponent(str).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );

const formatAmzTimestamps = (
  date: Date
): { readonly amzDate: string; readonly dateStamp: string } => {
  const iso = date
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
};

const safeDecodeSegment = (seg: string): string => {
  try {
    return decodeURIComponent(seg);
  } catch {
    return seg;
  }
};

const canonicalPathOf = (url: URL): string => {
  if (url.pathname === "" || url.pathname === "/") {
    return "/";
  }
  return url.pathname
    .split("/")
    .map((seg) => encodeRfc3986(safeDecodeSegment(seg)))
    .join("/");
};

const codePointCompare = (a: string, b: string): number => {
  if (a < b) {
    return -1;
  }
  return a > b ? 1 : 0;
};

const canonicalQueryOf = (url: URL): string => {
  const pairs: [string, string][] = [];
  for (const [k, v] of url.searchParams.entries()) {
    pairs.push([encodeRfc3986(k), encodeRfc3986(v)]);
  }
  pairs.sort((a, b) =>
    a[0] === b[0] ? codePointCompare(a[1], b[1]) : codePointCompare(a[0], b[0])
  );
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
};

/** Computes AWS Signature Version 4 (`AWS4-HMAC-SHA256`) headers for an S3/R2 HTTP request using pure WebCrypto. */
export const signAwsV4Request = async (
  input: AwsV4SignInput
): Promise<Record<string, string>> => {
  const parsed = new URL(input.url);
  const service = input.service ?? "s3";
  const { amzDate, dateStamp } = formatAmzTimestamps(input.now ?? new Date());
  const payloadHash = await sha256Hex(input.body ?? new Uint8Array(0));
  const rawHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.headers ?? {})) {
    rawHeaders[k.toLowerCase()] = v.trim().replace(/\s+/g, " ");
  }
  rawHeaders.host = parsed.host;
  rawHeaders["x-amz-content-sha256"] = payloadHash;
  rawHeaders["x-amz-date"] = amzDate;
  if (input.sessionToken !== undefined) {
    rawHeaders["x-amz-security-token"] = input.sessionToken;
  }
  const sortedNames = Object.keys(rawHeaders).sort();
  const canonicalHeaders = sortedNames
    .map((k) => `${k}:${rawHeaders[k]}\n`)
    .join("");
  const signedHeaders = sortedNames.join(";");
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalPathOf(parsed),
    canonicalQueryOf(parsed),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${input.region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    await sha256Hex(utf8.encode(canonicalRequest)),
  ].join("\n");
  const kDate = await hmacSha256(
    utf8.encode(`AWS4${input.secretAccessKey}`),
    dateStamp
  );
  const kRegion = await hmacSha256(kDate, input.region);
  const kService = await hmacSha256(kRegion, service);
  const kSigning = await hmacSha256(kService, "aws4_request");
  const signature = toHex(await hmacSha256(kSigning, stringToSign));
  return {
    ...rawHeaders,
    authorization: `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
};

const decodeXmlEntities = (s: string): string =>
  s
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16))
    )
    .replace(/&#([0-9]+);/g, (_m, dec: string) =>
      String.fromCodePoint(Number.parseInt(dec, 10))
    )
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

const parseListObjectsV2Xml = (
  xml: string
): { readonly keys: readonly string[]; readonly nextToken?: string } => {
  // Match the ListObjectsV2 response shape before accepting a terminal page.
  const root =
    /^\s*(?:<\?xml[^?]*\?>\s*)?<ListBucketResult(?:\s+[^<>]*)?>([\s\S]*)<\/ListBucketResult>\s*$/.exec(
      xml
    )?.[1];
  if (root === undefined) {
    throw new Error("Incomplete S3 ListObjectsV2 page");
  }
  const fields = (tag: string) => {
    const open = root.match(new RegExp(`<${tag}(?=[\\s/>])`, "g")) ?? [];
    const close = root.match(new RegExp(`</${tag}>`, "g")) ?? [];
    const matches = [
      ...root.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, "g")),
    ];
    if (open.length !== matches.length || close.length !== matches.length) {
      throw new Error(`Malformed listing field ${tag}`);
    }
    return matches.map((m) => decodeXmlEntities(m[1] ?? ""));
  };
  const keys = fields("Key");
  const entries = [...root.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)];
  const states = fields("IsTruncated");
  const counts = fields("KeyCount");
  const tokens = fields("NextContinuationToken");
  const state = states[0]?.trim();
  if (
    entries.length !== keys.length ||
    entries.some((e) => e[1]?.match(/<Key>/g)?.length !== 1) ||
    (root.match(/<Contents\b/g)?.length ?? 0) !== keys.length ||
    (root.match(/<\/Contents>/g)?.length ?? 0) !== keys.length ||
    counts.length > 1 ||
    (counts.length === 1 && counts[0]?.trim() !== String(keys.length)) ||
    states.length !== 1 ||
    (state !== "true" && state !== "false") ||
    tokens.length !== (state === "true" ? 1 : 0)
  ) {
    throw new Error("Inconsistent S3 ListObjectsV2 inventory");
  }
  if (state === "false") {
    return { keys };
  }
  const nextToken = tokens[0];
  if (!nextToken?.trim()) {
    throw new Error("Truncated S3 listing lacks a continuation token");
  }
  return { keys, nextToken };
};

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
    body?: Uint8Array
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
    });
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`S3ObjectStore.get("${path}")`, error),
      try: async () => {
        const res = await this.signedFetch("GET", this.objectUrl(path));
        if (res.status === 404) {
          return undefined;
        }
        if (!res.ok) {
          throw new Error(`S3 HTTP ${res.status} reading ${path}`);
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
          toLogicError(`S3ObjectStore.getRange("${path}")`, error),
        try: async () => {
          const res = await this.signedFetch("GET", this.objectUrl(path), {
            range: rangeHeader,
          });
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
          return res.status === 206
            ? bytes
            : Effect.runSync(sliceByteRange(bytes, start, end));
        },
      });
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`S3ObjectStore.put("${path}")`, error),
      try: async () => {
        const res = await this.signedFetch(
          "PUT",
          this.objectUrl(path),
          { "content-type": "application/octet-stream" },
          data
        );
        if (!res.ok) {
          throw new Error(`S3 HTTP ${res.status} putting ${path}`);
        }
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
          : toLogicError(`S3ObjectStore.putIfNotExists("${path}")`, error),
      try: async () => {
        const res = await this.signedFetch(
          "PUT",
          this.objectUrl(path),
          {
            "content-type": "application/octet-stream",
            "if-none-match": "*",
          },
          data
        );
        if (res.status === 409 || res.status === 412) {
          throw new ConflictError({
            actual: 1,
            expected: 0,
            message: `S3 object "${path}" already exists (HTTP ${res.status} CAS failed).`,
          });
        }
        if (!res.ok) {
          throw new Error(`S3 HTTP ${res.status} CAS-putting ${path}`);
        }
      },
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`S3ObjectStore.list("${prefix}")`, error),
      try: async () => {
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
          const res = await this.signedFetch("GET", url);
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
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error: unknown) =>
        toLogicError(`S3ObjectStore.delete("${path}")`, error),
      try: async () => {
        const res = await this.signedFetch("DELETE", this.objectUrl(path));
        if (res.status !== 404 && !res.ok) {
          throw new Error(`S3 HTTP ${res.status} deleting ${path}`);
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
        toLogicError(`S3ObjectStore.stat("${path}")`, error),
      try: async () => {
        const res = await this.signedFetch("HEAD", this.objectUrl(path));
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
      },
    });
  }
}
