// Generated from specs/cli/s3-object-store.lion.json by `bun run extract`. Do not edit by hand.
/**
 * Zero-dependency S3 / R2 / MinIO / Tigris / GCS ObjectStore adapter using Web Crypto AWS SigV4 signing, XML ListObjectsV2 parsing, object key normalization, and cache key/tenant helpers extracted from packages/cli/src/storage.ts.
 *
 * Formally verified in Lion (`proof/valid?` = true):
 */

import { ConflictError, LogicError } from "@lionlang/core/errors/evaluation";
import type { ObjectStore } from "@lionlang/core/logic/object-store";
import { Effect } from "effect";

export interface S3ObjectStoreOptions {
  readonly accessKeyId?: string;
  readonly bucket: string;
  readonly endpoint?: string;
  readonly fetchFn?: typeof fetch;
  readonly forcePathStyle?: boolean;
  readonly region?: string;
  readonly secretAccessKey?: string;
  readonly sessionToken?: string;
}

interface SigV4Params {
  readonly accessKeyId: string;
  readonly body: Uint8Array;
  readonly extraHeaders?: Readonly<Record<string, string>> | undefined;
  readonly method: string;
  readonly region: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string | undefined;
  readonly url: URL;
}

const LEADING_SLASHES: RegExp = /^\/+/;

const TRAILING_SLASHES: RegExp = /\/+$/;

const XML_KEY_TAG: RegExp = /<Key>([^<]+)<\/Key>/g;

const XML_TRUNCATED_TAG: RegExp = /<IsTruncated>true<\/IsTruncated>/i;

const XML_NEXT_TOKEN_TAG: RegExp = /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/;

const URI_EXTRA_ENCODE_RE: RegExp = /[!'()*]/g;

const utf8: TextEncoder = new TextEncoder();

/** Strips leading slashes from an object key and rejects path-traversal segments (..). */
export const normalizeObjectKey = (key: string): string => {
  const cleaned = key.replace(LEADING_SLASHES, "");
  const parts = cleaned.split("/");
  for (const p of parts) {
    if (p === "..") {
      throw new Error(`Invalid object key "${key}": path traversal is forbidden.`);
    }
  }
  return cleaned;
};

/** Extracts an error object's string `code` property if present. */
export const errorCode = (error: unknown): string | undefined => {
  if (((typeof error) === "object") && (error !== null) && Object.hasOwn(error, "code")) {
    return String(((error as { readonly code?: unknown })).code);
  }
  return undefined;
};

/** Wraps an unknown I/O or HTTP error into a contextual LogicError. */
export const toLogicError = (context: string, error: unknown): LogicError => {
  const detail = error instanceof Error ? error.message : String(error);
  return new LogicError({ "message": `${context}: ${detail}` });
};

/** Default disk-cache admission predicate: caches immutable blocks/wal/checkpoints/spine, skips mutable manifests and commit markers. */
export const defaultShouldCacheKey = (key: string): boolean => {
  const clean = normalizeObjectKey(key);
  if (clean.endsWith("manifest.json") || clean.endsWith("/_COMMIT")) {
    return false;
  }
  return clean.includes("blocks/") || clean.includes("wal/") || clean.includes("checkpoints/") || clean.includes("spine/");
};

/** Extracts the tenant id from a `tenants/<id>/...` object key, defaulting to "default". */
export const defaultTenantFromKey = (key: string): string => {
  const clean = normalizeObjectKey(key);
  if (clean.startsWith("tenants/")) {
    {
      const rest = clean.slice(8);
      const slash = rest.indexOf("/");
      if (slash > 0) {
        return rest.slice(0, slash);
      }
    }
  }
  return "default";
};

const toHex = (bytes: Uint8Array): string => {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    {
      const b = bytes[i] ?? 0;
      out = `${out}${(b.toString(16)).padStart(2, "0")}`;
    }
  }
  return out;
};

const sha256HexBytes = async (data: Uint8Array): Promise<string> => {
  const buf = data.buffer.slice(data.byteOffset, (data.byteOffset + data.byteLength)) as ArrayBuffer;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
  return toHex(new Uint8Array(digest));
};

const hmacSha256 = async (key: Uint8Array, message: string): Promise<Uint8Array> => {
  const keyBuf = key.buffer.slice(key.byteOffset, (key.byteOffset + key.byteLength)) as ArrayBuffer;
  const cryptoKey = await globalThis.crypto.subtle.importKey("raw", keyBuf, { "hash": "SHA-256", "name": "HMAC" }, false, ["sign"]);
  const sig = await globalThis.crypto.subtle.sign("HMAC", cryptoKey, utf8.encode(message));
  return new Uint8Array(sig);
};

const encodeUriSegment = (segment: string): string => {
  return (encodeURIComponent(segment)).replace(URI_EXTRA_ENCODE_RE, ((ch: string) => `${"%"}${((ch.charCodeAt(0)).toString(16)).toUpperCase()}`));
};

const encodeUriPath = (path: string): string => {
  const encoded = [] as string[];
  for (const seg of path.split("/")) {
    encoded.push(encodeUriSegment(seg));
  }
  return encoded.join("/");
};

const formatAmzDate = (now: Date): { readonly amzDate: string; readonly dateStamp: string } => {
  const iso = ((now.toISOString()).replaceAll("-", "")).replaceAll(":", "");
  const amzDate = `${iso.slice(0, 15)}${"Z"}`;
  return { amzDate, "dateStamp": amzDate.slice(0, 8) };
};

const decodeXmlEntities = (text: string): string => {
  return ((((text.replaceAll("&amp;", "&")).replaceAll("&lt;", "<")).replaceAll("&gt;", ">")).replaceAll("&quot;", "\"")).replaceAll("&apos;", "'");
};

const compareQueryPair = (a: readonly [string, string], b: readonly [string, string]): number => {
  const a1 = a[0];
  const b1 = a[1];
  const a2 = b[0];
  const b2 = b[1];
  if (a1 !== a2) {
    return a1 < a2 ? -1 : 1;
  }
  if (b1 < b2) {
    return -1;
  }
  if (b1 > b2) {
    return 1;
  }
  return 0;
};

/** Parses S3 ListObjectsV2 XML keys and optional NextContinuationToken. */
export const parseListBucketXml = (xml: string): { readonly keys: readonly string[]; readonly nextToken: string | undefined } => {
  const keys = [] as string[];
  for (const match of xml.matchAll(XML_KEY_TAG)) {
    {
      const rawKey = match[1];
      if (rawKey !== undefined) {
        keys.push(decodeXmlEntities(rawKey));
      }
    }
  }
  if (!(XML_TRUNCATED_TAG.test(xml))) {
    return { keys, "nextToken": undefined };
  }
  const nextMatch = XML_NEXT_TOKEN_TAG.exec(xml);
  const nextToken = (nextMatch === null) || (nextMatch[1] === undefined) ? undefined : decodeXmlEntities((nextMatch[1] as string));
  return { keys, nextToken };
};

/** Signs an S3 HTTP request using AWS Signature Version 4 (Web Crypto HMAC-SHA256). */
export const signSigV4Headers = async (params: SigV4Params): Promise<Record<string, string>> => {
  const dates = formatAmzDate(new Date());
  const amzDate = dates.amzDate;
  const dateStamp = dates.dateStamp;
  const payloadHash = await sha256HexBytes(params.body);
  const headers = { "host": params.url.host, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate } as Record<string, string>;
  if (params.sessionToken !== undefined) {
    (headers)["x-amz-security-token"] = params.sessionToken;
  }
  const extraHeaders = params.extraHeaders;
  if (extraHeaders !== undefined) {
    for (const pair of Object.entries(extraHeaders)) {
      (headers)[pair[0].toLowerCase()] = pair[1];
    }
  }
  const sortedNames = (Object.keys(headers)).sort();
  let canonicalHeaders = "";
  for (const k of sortedNames) {
    canonicalHeaders = `${canonicalHeaders}${k}${":"}${((headers[k] ?? "")).trim()}${"\n"}`;
  }
  const signedHeaders = sortedNames.join(";");
  const queryPairs = [] as (readonly [string, string])[];
  for (const pair of params.url.searchParams.entries()) {
    queryPairs.push([encodeUriSegment(pair[0]), encodeUriSegment(pair[1])]);
  }
  queryPairs.sort(compareQueryPair);
  const queryParts = [] as string[];
  for (const pair of queryPairs) {
    queryParts.push(`${pair[0]}${"="}${pair[1]}`);
  }
  const canonicalQuery = queryParts.join("&");
  const canonicalRequest = ([params.method, params.url.pathname, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash]).join("\n");
  const scope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const reqHash = await sha256HexBytes(utf8.encode(canonicalRequest));
  const stringToSign = (["AWS4-HMAC-SHA256", amzDate, scope, reqHash]).join("\n");
  const kDate = await hmacSha256(utf8.encode(`${"AWS4"}${params.secretAccessKey}`), dateStamp);
  const kRegion = await hmacSha256(kDate, params.region);
  const kService = await hmacSha256(kRegion, "s3");
  const kSigning = await hmacSha256(kService, "aws4_request");
  const signature = toHex((await hmacSha256(kSigning, stringToSign)));
  headers.authorization = `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return headers;
};

/** Zero-dependency S3 / R2 / MinIO / Tigris / GCS ObjectStore using Web Crypto AWS SigV4 signing and If-None-Match: * conditional PUTs for atomic CAS. */
export class S3ObjectStore implements ObjectStore {
  private readonly accessKeyId: string | undefined;

  readonly bucket: string;

  private readonly endpoint: string;

  private readonly fetchFn: typeof fetch;

  private readonly forcePathStyle: boolean;

  readonly region: string;

  private readonly secretAccessKey: string | undefined;

  private readonly sessionToken: string | undefined;

  constructor(options: S3ObjectStoreOptions) {
    const env = process.env;
    this.bucket = options.bucket;
    const reg = (options.region ?? env.AWS_REGION) ?? "us-east-1";
    this.region = reg;
    const rawEndpoint = ((options.endpoint ?? env.AWS_ENDPOINT_URL_S3) ?? env.S3_ENDPOINT) ?? `https://s3.${reg}.amazonaws.com`;
    this.endpoint = rawEndpoint.replace(TRAILING_SLASHES, "");
    this.forcePathStyle = options.forcePathStyle ?? (options.endpoint !== undefined);
    this.accessKeyId = options.accessKeyId ?? env.AWS_ACCESS_KEY_ID;
    this.secretAccessKey = options.secretAccessKey ?? env.AWS_SECRET_ACCESS_KEY;
    this.sessionToken = options.sessionToken ?? env.AWS_SESSION_TOKEN;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  private buildUrl(key?: string, query?: Record<string, string>): URL {
    const cleanKey = key === undefined ? "" : normalizeObjectKey(key);
    let base = "";
    if (this.forcePathStyle) {
      base = cleanKey === "" ? `${this.endpoint}/${encodeUriSegment(this.bucket)}` : `${this.endpoint}/${encodeUriSegment(this.bucket)}/${encodeUriPath(cleanKey)}`;
    } else {
      {
        const parsed = new URL(this.endpoint);
        parsed.hostname = `${this.bucket}.${parsed.hostname}`;
        const originBase = (parsed.toString()).replace(TRAILING_SLASHES, "");
        base = cleanKey === "" ? originBase : `${originBase}/${encodeUriPath(cleanKey)}`;
      }
    }
    const url = new URL(base);
    if (query !== undefined) {
      for (const pair of Object.entries(query)) {
        url.searchParams.set(pair[0], pair[1]);
      }
    }
    return url;
  }

  private async request(method: string, url: URL, body?: Uint8Array, extraHeaders?: Readonly<Record<string, string>>): Promise<Response> {
    const payload = body ?? new Uint8Array();
    let headers = {  } as Record<string, string>;
    if (extraHeaders !== undefined) {
      for (const pair of Object.entries(extraHeaders)) {
        (headers)[pair[0]] = pair[1];
      }
    }
    if ((this.accessKeyId !== undefined) && (this.secretAccessKey !== undefined)) {
      headers = await signSigV4Headers({ "accessKeyId": this.accessKeyId, "body": payload, extraHeaders, method, "region": this.region, "secretAccessKey": this.secretAccessKey, "sessionToken": this.sessionToken, url });
    }
    const init = { headers, method } as RequestInit;
    if ((method === "PUT") || (method === "POST")) {
      init.body = payload.buffer.slice(payload.byteOffset, (payload.byteOffset + payload.byteLength)) as ArrayBuffer;
    }
    return this.fetchFn(url.toString(), init);
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`S3ObjectStore.get("${path}")`, error)), "try": (async () => {
  const res = await this.request("GET", this.buildUrl(path));
  if (res.status === 404) {
    return undefined;
  }
  if (!(res.ok)) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
  return new Uint8Array((await res.arrayBuffer()));
}) });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`S3ObjectStore.put("${path}")`, error)), "try": (async () => {
  const res = await this.request("PUT", this.buildUrl(path), data);
  if (!(res.ok)) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
}) });
  }

  putIfNotExists(path: string, data: Uint8Array): Effect.Effect<void, ConflictError | LogicError> {
    return Effect.flatMap(Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`S3ObjectStore.putIfNotExists("${path}")`, error)), "try": (() => this.request("PUT", this.buildUrl(path), data, { "If-None-Match": "*" })) }), ((res: Response) => {
  if ((res.status === 412) || (res.status === 409)) {
    return Effect.fail(new ConflictError({ "actual": 1, "expected": 0, "message": `Object "${path}" already exists (CAS failed).` })) as Effect.Effect<void, ConflictError | LogicError>;
  }
  if (!(res.ok)) {
    return Effect.fail(new LogicError({ "message": `S3ObjectStore.putIfNotExists("${path}"): HTTP ${res.status} ${res.statusText}` })) as Effect.Effect<void, ConflictError | LogicError>;
  }
  return Effect.void;
}));
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`S3ObjectStore.list("${prefix}")`, error)), "try": (async () => {
  const normalized = normalizeObjectKey(prefix);
  const keys = [] as string[];
  let token = undefined as string | undefined;
  while (true) {
    {
      const query = { "list-type": "2", "prefix": normalized } as Record<string, string>;
      if (token !== undefined) {
        (query)["continuation-token"] = token;
      }
      const res = await this.request("GET", this.buildUrl(undefined, query));
      if (!(res.ok)) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      const page = parseListBucketXml((await res.text()));
      keys.push(...(page.keys));
      if (page.nextToken === undefined) {
        break;
      }
      token = page.nextToken;
    }
  }
  keys.sort();
  return keys;
}) });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({ "catch": ((error: unknown) => toLogicError(`S3ObjectStore.delete("${path}")`, error)), "try": (async () => {
  const res = await this.request("DELETE", this.buildUrl(path));
  if (!(res.ok) && (res.status !== 404)) {
    throw new Error(`HTTP ${res.status} ${res.statusText}`);
  }
}) });
  }
}
