/**
 * Concrete I/O `ObjectStore` adapters for `@lionlang/cli`:
 * - `FsObjectStore`: local filesystem with atomic temp+rename writes and
 *   POSIX create-exclusive (`wx` / `O_CREAT | O_EXCL`) `putIfNotExists` CAS.
 * - `S3ObjectStore`: zero-dependency S3 / Cloudflare R2 / MinIO / Tigris / GCS
 *   HTTP adapter using Web Crypto AWS SigV4 and `If-None-Match: *` CAS.
 * - `openStoreFromSpec`: parses `file://`, local paths, or `s3://bucket/prefix`
 *   into an `ObjectStoreJournalStore` (writer or read-only replica).
 */
import { createHash, randomUUID } from "node:crypto";
import {
  stat as fsStat,
  mkdir,
  readdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { ConflictError, LogicError } from "@lionlang/core/errors/evaluation";
import {
  type ObjectStore,
  ObjectStoreJournalStore,
  openObjectStoreJournal,
} from "@lionlang/core/logic/object-store";
import { Effect } from "effect";

const LEADING_SLASHES = /^\/+/;
const TRAILING_SLASHES = /\/+$/;
const XML_KEY_TAG = /<Key>([^<]+)<\/Key>/g;
const XML_TRUNCATED_TAG = /<IsTruncated>true<\/IsTruncated>/i;
const XML_NEXT_TOKEN_TAG =
  /<NextContinuationToken>([^<]+)<\/NextContinuationToken>/;

const normalizeObjectKey = (key: string): string => {
  const cleaned = key.replace(LEADING_SLASHES, "");
  const parts = cleaned.split("/");
  if (parts.some((p) => p === "..")) {
    throw new Error(
      `Invalid object key "${key}": path traversal is forbidden.`
    );
  }
  return cleaned;
};

const errorCode = (error: unknown): string | undefined =>
  typeof error === "object" && error !== null && "code" in error
    ? String((error as { readonly code?: unknown }).code)
    : undefined;

const toLogicError = (context: string, error: unknown): LogicError =>
  new LogicError({
    message: `${context}: ${error instanceof Error ? error.message : String(error)}`,
  });

const walkFiles = async (
  dir: string,
  root: string,
  out: string[]
): Promise<void> => {
  let entries: readonly import("node:fs").Dirent[];
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (errorCode(error) === "ENOENT") {
      return;
    }
    throw error;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      await walkFiles(full, root, out);
    } else if (entry.isFile() && !entry.name.endsWith(".tmp")) {
      const rel = relative(root, full).split(sep).join("/");
      out.push(rel);
    }
  }
};

/**
 * Local filesystem `ObjectStore` using atomic `wx` (`O_CREAT | O_EXCL`)
 * creation for `putIfNotExists` CAS and temp-file rename for `put`.
 */
export class FsObjectStore implements ObjectStore {
  readonly rootDir: string;

  constructor(rootDir: string) {
    this.rootDir = resolve(rootDir);
  }

  private resolvePath(key: string): string {
    const normalized = normalizeObjectKey(key);
    const full = resolve(this.rootDir, normalized);
    if (full !== this.rootDir && !full.startsWith(`${this.rootDir}${sep}`)) {
      throw new Error(`Object key "${key}" escapes root directory.`);
    }
    return full;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`FsObjectStore.get("${path}")`, error),
      try: async () => {
        try {
          const buf = await readFile(this.resolvePath(path));
          return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        } catch (error) {
          if (errorCode(error) === "ENOENT") {
            return undefined;
          }
          throw error;
        }
      },
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`FsObjectStore.put("${path}")`, error),
      try: async () => {
        const target = this.resolvePath(path);
        const parent = dirname(target);
        await mkdir(parent, { recursive: true });
        const tmp = `${target}.${randomUUID()}.tmp`;
        await writeFile(tmp, data);
        await rename(tmp, target);
      },
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    return Effect.tryPromise({
      catch: (error) => {
        if (errorCode(error) === "EEXIST") {
          return new ConflictError({
            actual: 1,
            expected: 0,
            message: `Object "${path}" already exists (CAS failed).`,
          });
        }
        return toLogicError(`FsObjectStore.putIfNotExists("${path}")`, error);
      },
      try: async () => {
        const target = this.resolvePath(path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, data, { flag: "wx" });
      },
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`FsObjectStore.list("${prefix}")`, error),
      try: async () => {
        const normalized = normalizeObjectKey(prefix);
        const results: string[] = [];
        await walkFiles(this.rootDir, this.rootDir, results);
        return results.filter((key) => key.startsWith(normalized)).sort();
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`FsObjectStore.delete("${path}")`, error),
      try: async () => {
        try {
          await unlink(this.resolvePath(path));
        } catch (error) {
          if (errorCode(error) !== "ENOENT") {
            throw error;
          }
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
      catch: (error) => toLogicError(`FsObjectStore.stat("${path}")`, error),
      try: async () => {
        try {
          const info = await fsStat(this.resolvePath(path));
          return {
            modifiedAtMs: info.mtimeMs,
            size: info.size,
          };
        } catch (error) {
          if (errorCode(error) === "ENOENT") {
            return undefined;
          }
          throw error;
        }
      },
    });
  }
}

export interface S3ObjectStoreOptions {
  readonly accessKeyId?: string;
  readonly bucket: string;
  /** Custom S3-compatible endpoint (e.g., R2, MinIO, Tigris, local mock). */
  readonly endpoint?: string;
  /** Optional fetch implementation for testing or custom runtimes. */
  readonly fetchFn?: typeof fetch;
  /** Use path-style URLs (`endpoint/bucket/key`). Defaults to true when custom endpoint is set. */
  readonly forcePathStyle?: boolean;
  readonly region?: string;
  readonly secretAccessKey?: string;
  readonly sessionToken?: string;
}

const utf8 = new TextEncoder();

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const sha256HexBytes = async (data: Uint8Array): Promise<string> => {
  const buf = data.buffer.slice(
    data.byteOffset,
    data.byteOffset + data.byteLength
  ) as ArrayBuffer;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", buf);
  return toHex(new Uint8Array(digest));
};

const hmacSha256 = async (
  key: Uint8Array,
  message: string
): Promise<Uint8Array> => {
  const keyBuf = key.buffer.slice(
    key.byteOffset,
    key.byteOffset + key.byteLength
  ) as ArrayBuffer;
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
    utf8.encode(message)
  );
  return new Uint8Array(sig);
};

const encodeUriSegment = (segment: string): string =>
  encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );

const encodeUriPath = (path: string): string =>
  path.split("/").map(encodeUriSegment).join("/");

const formatAmzDate = (
  now: Date
): { readonly amzDate: string; readonly dateStamp: string } => {
  const iso = now.toISOString().replaceAll("-", "").replaceAll(":", "");
  const amzDate = `${iso.slice(0, 15)}Z`;
  return { amzDate, dateStamp: amzDate.slice(0, 8) };
};

const decodeXmlEntities = (text: string): string =>
  text
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'");

const compareQueryPair = (
  [a1, b1]: readonly [string, string],
  [a2, b2]: readonly [string, string]
): number => {
  if (a1 !== a2) {
    return a1 < a2 ? -1 : 1;
  }
  if (b1 < b2) {
    return -1;
  }
  return b1 > b2 ? 1 : 0;
};

const parseListBucketXml = (
  xml: string
): {
  readonly keys: readonly string[];
  readonly nextToken: string | undefined;
} => {
  const keys: string[] = [];
  for (const match of xml.matchAll(XML_KEY_TAG)) {
    const rawKey = match[1];
    if (rawKey !== undefined) {
      keys.push(decodeXmlEntities(rawKey));
    }
  }
  if (!XML_TRUNCATED_TAG.test(xml)) {
    return { keys, nextToken: undefined };
  }
  const nextMatch = XML_NEXT_TOKEN_TAG.exec(xml);
  const nextToken =
    nextMatch?.[1] === undefined ? undefined : decodeXmlEntities(nextMatch[1]);
  return { keys, nextToken };
};

const signSigV4Headers = async (params: {
  readonly accessKeyId: string;
  readonly body: Uint8Array;
  readonly extraHeaders?: Readonly<Record<string, string>>;
  readonly method: string;
  readonly region: string;
  readonly secretAccessKey: string;
  readonly sessionToken?: string;
  readonly url: URL;
}): Promise<Record<string, string>> => {
  const { amzDate, dateStamp } = formatAmzDate(new Date());
  const payloadHash = await sha256HexBytes(params.body);

  const headers: Record<string, string> = {
    host: params.url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...(params.sessionToken === undefined
      ? {}
      : { "x-amz-security-token": params.sessionToken }),
  };
  if (params.extraHeaders !== undefined) {
    for (const [k, v] of Object.entries(params.extraHeaders)) {
      headers[k.toLowerCase()] = v;
    }
  }

  const sortedNames = Object.keys(headers).sort();
  const canonicalHeaders = sortedNames
    .map((k) => `${k}:${(headers[k] ?? "").trim()}\n`)
    .join("");
  const signedHeaders = sortedNames.join(";");

  const queryPairs = [...params.url.searchParams.entries()]
    .map(([k, v]) => [encodeUriSegment(k), encodeUriSegment(v)] as const)
    .sort(compareQueryPair);
  const canonicalQuery = queryPairs.map(([k, v]) => `${k}=${v}`).join("&");
  const canonicalRequest = [
    params.method,
    params.url.pathname,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const scope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    await sha256HexBytes(utf8.encode(canonicalRequest)),
  ].join("\n");

  const kDate = await hmacSha256(
    utf8.encode(`AWS4${params.secretAccessKey}`),
    dateStamp
  );
  const kRegion = await hmacSha256(kDate, params.region);
  const kService = await hmacSha256(kRegion, "s3");
  const kSigning = await hmacSha256(kService, "aws4_request");
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  headers.authorization = `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return headers;
};

/**
 * Zero-dependency S3 / R2 / MinIO / Tigris / GCS `ObjectStore` using Web Crypto
 * AWS SigV4 signing and `If-None-Match: *` conditional PUTs for atomic CAS.
 */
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
    this.bucket = options.bucket;
    this.region = options.region ?? process.env.AWS_REGION ?? "us-east-1";
    this.endpoint = (
      options.endpoint ??
      process.env.AWS_ENDPOINT_URL_S3 ??
      process.env.S3_ENDPOINT ??
      `https://s3.${this.region}.amazonaws.com`
    ).replace(TRAILING_SLASHES, "");
    this.forcePathStyle =
      options.forcePathStyle ?? options.endpoint !== undefined;
    this.accessKeyId = options.accessKeyId ?? process.env.AWS_ACCESS_KEY_ID;
    this.secretAccessKey =
      options.secretAccessKey ?? process.env.AWS_SECRET_ACCESS_KEY;
    this.sessionToken = options.sessionToken ?? process.env.AWS_SESSION_TOKEN;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
  }

  private buildUrl(key?: string, query?: Record<string, string>): URL {
    const cleanKey = key === undefined ? "" : normalizeObjectKey(key);
    let base: string;
    if (this.forcePathStyle) {
      base =
        cleanKey === ""
          ? `${this.endpoint}/${encodeUriSegment(this.bucket)}`
          : `${this.endpoint}/${encodeUriSegment(this.bucket)}/${encodeUriPath(cleanKey)}`;
    } else {
      const parsed = new URL(this.endpoint);
      parsed.hostname = `${this.bucket}.${parsed.hostname}`;
      base =
        cleanKey === ""
          ? parsed.toString().replace(TRAILING_SLASHES, "")
          : `${parsed.toString().replace(TRAILING_SLASHES, "")}/${encodeUriPath(cleanKey)}`;
    }
    const url = new URL(base);
    if (query !== undefined) {
      for (const [k, v] of Object.entries(query)) {
        url.searchParams.set(k, v);
      }
    }
    return url;
  }

  private async request(
    method: string,
    url: URL,
    body: Uint8Array = new Uint8Array(),
    extraHeaders?: Readonly<Record<string, string>>
  ): Promise<Response> {
    let headers: Record<string, string> = { ...(extraHeaders ?? {}) };
    if (this.accessKeyId !== undefined && this.secretAccessKey !== undefined) {
      headers = await signSigV4Headers({
        accessKeyId: this.accessKeyId,
        body,
        ...(extraHeaders === undefined ? {} : { extraHeaders }),
        method,
        region: this.region,
        secretAccessKey: this.secretAccessKey,
        ...(this.sessionToken === undefined
          ? {}
          : { sessionToken: this.sessionToken }),
        url,
      });
    }
    const init: RequestInit = { headers, method };
    if (method === "PUT" || method === "POST") {
      init.body = body.buffer.slice(
        body.byteOffset,
        body.byteOffset + body.byteLength
      ) as ArrayBuffer;
    }
    return this.fetchFn(url.toString(), init);
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`S3ObjectStore.get("${path}")`, error),
      try: async () => {
        const res = await this.request("GET", this.buildUrl(path));
        if (res.status === 404) {
          return undefined;
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
        return new Uint8Array(await res.arrayBuffer());
      },
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`S3ObjectStore.put("${path}")`, error),
      try: async () => {
        const res = await this.request("PUT", this.buildUrl(path), data);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
      },
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const res = yield* Effect.tryPromise({
        catch: (error) =>
          toLogicError(`S3ObjectStore.putIfNotExists("${path}")`, error),
        try: () =>
          self.request("PUT", self.buildUrl(path), data, {
            "If-None-Match": "*",
          }),
      });
      if (res.status === 412 || res.status === 409) {
        return yield* Effect.fail(
          new ConflictError({
            actual: 1,
            expected: 0,
            message: `Object "${path}" already exists (CAS failed).`,
          })
        );
      }
      if (!res.ok) {
        return yield* Effect.fail(
          new LogicError({
            message: `S3ObjectStore.putIfNotExists("${path}"): HTTP ${res.status} ${res.statusText}`,
          })
        );
      }
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`S3ObjectStore.list("${prefix}")`, error),
      try: async () => {
        const normalized = normalizeObjectKey(prefix);
        const keys: string[] = [];
        let token: string | undefined;
        for (;;) {
          const query: Record<string, string> = {
            "list-type": "2",
            prefix: normalized,
            ...(token === undefined ? {} : { "continuation-token": token }),
          };
          const res = await this.request(
            "GET",
            this.buildUrl(undefined, query)
          );
          if (!res.ok) {
            throw new Error(`HTTP ${res.status} ${res.statusText}`);
          }
          const page = parseListBucketXml(await res.text());
          keys.push(...page.keys);
          if (page.nextToken === undefined) {
            break;
          }
          token = page.nextToken;
        }
        return keys.sort();
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`S3ObjectStore.delete("${path}")`, error),
      try: async () => {
        const res = await this.request("DELETE", this.buildUrl(path));
        if (!res.ok && res.status !== 404) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`);
        }
      },
    });
  }
}

/** Minimal SQL driver contract compatible with `bun:sqlite`, `node:sqlite`, D1, and DO SQLite. */
export interface SqlStorageDriver {
  readonly execute: (
    sql: string,
    params?: readonly unknown[]
  ) => { readonly changes: number } | Promise<{ readonly changes: number }>;
  readonly query: <Row extends Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[]
  ) => readonly Row[] | Promise<readonly Row[]>;
}

/**
 * `ObjectStore` backed by any SQLite-compatible `SqlStorageDriver`, using a
 * single `PRIMARY KEY` table (`lion_objects`) and `INSERT OR IGNORE` for
 * ACID-enforced `putIfNotExists` CAS.
 */
export class SqlObjectStore implements ObjectStore {
  private readonly driver: SqlStorageDriver;
  private readonly tableName: string;
  private initialized = false;
  private readonly modifiedAt = new Map<string, number>();

  constructor(driver: SqlStorageDriver, tableName = "lion_objects") {
    this.driver = driver;
    this.tableName = tableName;
  }

  private async ensureTable(): Promise<void> {
    if (this.initialized) {
      return;
    }
    await this.driver.execute(
      `CREATE TABLE IF NOT EXISTS ${this.tableName} (path TEXT PRIMARY KEY, data BLOB NOT NULL)`
    );
    this.initialized = true;
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`SqlObjectStore.get("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        const rows = await this.driver.query<{ readonly data: Uint8Array }>(
          `SELECT data FROM ${this.tableName} WHERE path = ?`,
          [path]
        );
        const data = rows[0]?.data;
        return data === undefined ? undefined : new Uint8Array(data);
      },
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`SqlObjectStore.put("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        await this.driver.execute(
          `INSERT OR REPLACE INTO ${this.tableName} (path, data) VALUES (?, ?)`,
          [path, new Uint8Array(data)]
        );
        this.modifiedAt.set(path, Date.now());
      },
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    const self = this;
    return Effect.gen(function* () {
      const result = yield* Effect.tryPromise({
        catch: (error) =>
          toLogicError(`SqlObjectStore.putIfNotExists("${path}")`, error),
        try: async () => {
          await self.ensureTable();
          return self.driver.execute(
            `INSERT OR IGNORE INTO ${self.tableName} (path, data) VALUES (?, ?)`,
            [path, new Uint8Array(data)]
          );
        },
      });
      if (result.changes === 0) {
        return yield* Effect.fail(
          new ConflictError({
            actual: 1,
            expected: 0,
            message: `Object "${path}" already exists (CAS failed).`,
          })
        );
      }
      self.modifiedAt.set(path, Date.now());
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`SqlObjectStore.list("${prefix}")`, error),
      try: async () => {
        await this.ensureTable();
        const rows =
          prefix === ""
            ? await this.driver.query<{ readonly path: string }>(
                `SELECT path FROM ${this.tableName} ORDER BY path`
              )
            : await this.driver.query<{ readonly path: string }>(
                `SELECT path FROM ${this.tableName} WHERE substr(path, 1, ?) = ? ORDER BY path`,
                [prefix.length, prefix]
              );
        return rows.map((row) => row.path);
      },
    });
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    return Effect.tryPromise({
      catch: (error) => toLogicError(`SqlObjectStore.delete("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        await this.driver.execute(
          `DELETE FROM ${this.tableName} WHERE path = ?`,
          [path]
        );
        this.modifiedAt.delete(path);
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
      catch: (error) => toLogicError(`SqlObjectStore.stat("${path}")`, error),
      try: async () => {
        await this.ensureTable();
        const rows = await this.driver.query<{ readonly sizeBytes: number }>(
          `SELECT length(data) AS sizeBytes FROM ${this.tableName} WHERE path = ?`,
          [path]
        );
        const row = rows[0];
        if (row === undefined) {
          return undefined;
        }
        return {
          modifiedAtMs: this.modifiedAt.get(path) ?? Date.now(),
          size: Number(row.sizeBytes ?? 0),
        };
      },
    });
  }
}

interface RawSqliteStatement {
  readonly all: (...params: unknown[]) => unknown[];
  readonly run: (...params: unknown[]) => {
    readonly changes?: number | bigint;
  };
}

interface RawSqliteDb {
  readonly close: () => void;
  readonly exec: (sql: string) => void;
  readonly prepare: (sql: string) => RawSqliteStatement;
}

const openNativeSqlite = async (dbPath: string): Promise<RawSqliteDb> => {
  if (dbPath !== ":memory:") {
    await mkdir(dirname(resolve(dbPath)), { recursive: true });
  }
  const isBun =
    typeof (globalThis as { readonly Bun?: unknown }).Bun !== "undefined";
  if (isBun) {
    const modName = "bun:sqlite";
    const mod = (await import(modName)) as {
      readonly Database: new (path: string) => RawSqliteDb;
    };
    const db = new mod.Database(dbPath);
    if (dbPath !== ":memory:") {
      db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
    }
    return db;
  }
  const modName = "node:sqlite";
  const mod = (await import(modName)) as {
    readonly DatabaseSync: new (path: string) => RawSqliteDb;
  };
  const db = new mod.DatabaseSync(dbPath);
  if (dbPath !== ":memory:") {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;");
  }
  return db;
};

/**
 * Zero-dependency SQLite-backed `ObjectStore` using `bun:sqlite` under Bun or
 * built-in `node:sqlite` under Node 22+, with WAL mode and ACID primary-key CAS.
 */
export class SqliteObjectStore extends SqlObjectStore {
  private readonly rawDb: RawSqliteDb;

  private constructor(rawDb: RawSqliteDb, driver: SqlStorageDriver) {
    super(driver);
    this.rawDb = rawDb;
  }

  static open(dbPath: string): Effect.Effect<SqliteObjectStore, LogicError> {
    return Effect.tryPromise({
      catch: (error) =>
        toLogicError(`SqliteObjectStore.open("${dbPath}")`, error),
      try: async () => {
        const rawDb = await openNativeSqlite(dbPath);
        const driver: SqlStorageDriver = {
          execute: (sql, params = []) => {
            const stmt = rawDb.prepare(sql);
            const info = stmt.run(...params);
            return { changes: Number(info?.changes ?? 0) };
          },
          query: <Row extends Record<string, unknown>>(
            sql: string,
            params: readonly unknown[] = []
          ) => {
            const stmt = rawDb.prepare(sql);
            return stmt.all(...params) as readonly Row[];
          },
        };
        return new SqliteObjectStore(rawDb, driver);
      },
    });
  }

  close(): void {
    this.rawDb.close();
  }
}

export interface DiskCachedObjectStoreOptions {
  /** Backing authoritative `ObjectStore`. */
  readonly backing: ObjectStore;
  /** Local cache directory (non-authoritative; safe to wipe at any time). */
  readonly cacheDir: string;
  /** Maximum cached bytes on local disk (default 256 MiB). */
  readonly maxBytes?: number;
  /** Predicate deciding whether an object key is immutable/safe to cache locally. */
  readonly shouldCache?: (key: string) => boolean;
  /** Optional tenant classifier for per-tenant fair weighted eviction. */
  readonly tenantFromKey?: (key: string) => string;
  /** Relative eviction share weights per tenant (default 1.0). */
  readonly tenantWeights?: Readonly<Record<string, number>>;
  /** Exponential decay factor applied when persisting `_warmset.json` (default 0.5). */
  readonly warmSetDecay?: number;
}

interface DiskCacheEntry {
  readonly filePath: string;
  hits: number;
  readonly key: string;
  readonly sizeBytes: number;
  readonly tenant: string;
  visited: boolean;
}

interface WarmSetRecord {
  readonly entries: readonly { readonly key: string; readonly score: number }[];
  readonly savedAtMs: number;
}

const DEFAULT_DISK_CACHE_MAX_BYTES = 256 * 1024 * 1024;
const WARM_SET_FILE = "_warmset.json";

const defaultShouldCacheKey = (key: string): boolean => {
  const clean = normalizeObjectKey(key);
  if (clean.endsWith("manifest.json") || clean.endsWith("/_COMMIT")) {
    return false;
  }
  return (
    clean.includes("blocks/") ||
    clean.includes("wal/") ||
    clean.includes("checkpoints/") ||
    clean.includes("spine/")
  );
};

const defaultTenantFromKey = (key: string): string => {
  const clean = normalizeObjectKey(key);
  if (clean.startsWith("tenants/")) {
    const rest = clean.slice("tenants/".length);
    const slash = rest.indexOf("/");
    return slash > 0 ? rest.slice(0, slash) : "default";
  }
  return "default";
};

/**
 * Non-authoritative local disk read-through cache in front of any `ObjectStore`.
 *
 * Features SIEVE scan-resistant eviction, active-read `pin`/`unpin`, per-tenant
 * weighted fair eviction, atomic temp+rename writes, and decayed `_warmset.json`
 * persistence with budgeted restart `prewarm()`.
 */
export class DiskCachedObjectStore implements ObjectStore {
  readonly backing: ObjectStore;
  readonly cacheDir: string;
  readonly maxBytes: number;
  private readonly shouldCache: (key: string) => boolean;
  private readonly tenantFromKey: (key: string) => string;
  private readonly tenantWeights: Readonly<Record<string, number>>;
  private readonly warmSetDecay: number;

  private readonly entries = new Map<string, DiskCacheEntry>();
  private readonly order: string[] = [];
  private readonly pins = new Map<string, number>();
  private readonly tenantBytes = new Map<string, number>();
  private hand = 0;
  private bytesUsed = 0;
  private _hits = 0;
  private _misses = 0;
  private _evictions = 0;

  constructor(options: DiskCachedObjectStoreOptions) {
    this.backing = options.backing;
    this.cacheDir = resolve(options.cacheDir);
    this.maxBytes = Math.max(
      1024,
      Math.floor(options.maxBytes ?? DEFAULT_DISK_CACHE_MAX_BYTES)
    );
    this.shouldCache = options.shouldCache ?? defaultShouldCacheKey;
    this.tenantFromKey = options.tenantFromKey ?? defaultTenantFromKey;
    this.tenantWeights = options.tenantWeights ?? {};
    this.warmSetDecay = options.warmSetDecay ?? 0.5;
  }

  private diskPathForKey(key: string): string {
    const digest = createHash("sha256").update(key, "utf8").digest("hex");
    return join(this.cacheDir, "objects", digest.slice(0, 2), `${digest}.bin`);
  }

  stats(): {
    readonly bytesUsed: number;
    readonly entries: number;
    readonly evictions: number;
    readonly hits: number;
    readonly misses: number;
  } {
    return {
      bytesUsed: this.bytesUsed,
      entries: this.entries.size,
      evictions: this._evictions,
      hits: this._hits,
      misses: this._misses,
    };
  }

  pin(key: string): void {
    this.pins.set(key, (this.pins.get(key) ?? 0) + 1);
  }

  unpin(key: string): void {
    const next = (this.pins.get(key) ?? 0) - 1;
    if (next <= 0) {
      this.pins.delete(key);
    } else {
      this.pins.set(key, next);
    }
  }

  private isPinned(key: string): boolean {
    return (this.pins.get(key) ?? 0) > 0;
  }

  private removeEntry(key: string): DiskCacheEntry | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) {
      return undefined;
    }
    this.entries.delete(key);
    const idx = this.order.indexOf(key);
    if (idx >= 0) {
      this.order.splice(idx, 1);
      if (this.order.length === 0) {
        this.hand = 0;
      } else if (idx < this.hand) {
        this.hand -= 1;
      } else if (this.hand >= this.order.length) {
        this.hand = 0;
      }
    }
    this.bytesUsed = Math.max(0, this.bytesUsed - entry.sizeBytes);
    const prevTenantBytes = this.tenantBytes.get(entry.tenant) ?? 0;
    const nextTenantBytes = Math.max(0, prevTenantBytes - entry.sizeBytes);
    if (nextTenantBytes === 0) {
      this.tenantBytes.delete(entry.tenant);
    } else {
      this.tenantBytes.set(entry.tenant, nextTenantBytes);
    }
    return entry;
  }

  private pickOverQuotaTenant(): string | undefined {
    let bestTenant: string | undefined;
    let bestRatio = 0;
    for (const [tenant, used] of this.tenantBytes) {
      const weight = Math.max(0.01, this.tenantWeights[tenant] ?? 1);
      const ratio = used / weight;
      if (ratio > bestRatio) {
        bestRatio = ratio;
        bestTenant = tenant;
      }
    }
    return this.tenantBytes.size > 1 ? bestTenant : undefined;
  }

  private async evictInPass(
    preferTenant: string | undefined
  ): Promise<boolean> {
    const maxSteps = this.order.length * 2 + 1;
    for (let step = 0; step < maxSteps && this.order.length > 0; step++) {
      const idx = this.hand % this.order.length;
      const key = this.order[idx];
      if (key === undefined) {
        break;
      }
      const entry = this.entries.get(key);
      this.hand = (idx + 1) % this.order.length;
      if (
        entry === undefined ||
        this.isPinned(key) ||
        (preferTenant !== undefined && entry.tenant !== preferTenant)
      ) {
        continue;
      }
      if (entry.visited) {
        entry.visited = false;
        continue;
      }
      const removed = this.removeEntry(key);
      if (removed !== undefined) {
        this._evictions += 1;
        try {
          await unlink(removed.filePath);
        } catch {
          // Ignore ENOENT on non-authoritative cache file
        }
        return true;
      }
    }
    return false;
  }

  private async evictOne(): Promise<boolean> {
    if (this.order.length === 0) {
      return false;
    }
    const preferTenant = this.pickOverQuotaTenant();
    if (preferTenant !== undefined && (await this.evictInPass(preferTenant))) {
      return true;
    }
    return this.evictInPass(undefined);
  }

  private async writeCacheFile(key: string, data: Uint8Array): Promise<void> {
    if (data.byteLength > this.maxBytes) {
      return;
    }
    const existing = this.entries.get(key);
    if (existing !== undefined) {
      this.removeEntry(key);
    }
    while (this.bytesUsed + data.byteLength > this.maxBytes) {
      const evicted = await this.evictOne();
      if (!evicted) {
        return;
      }
    }
    const filePath = this.diskPathForKey(key);
    await mkdir(dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${randomUUID()}.tmp`;
    await writeFile(tmp, data);
    await rename(tmp, filePath);
    const tenant = this.tenantFromKey(key);
    this.entries.set(key, {
      filePath,
      hits: 1,
      key,
      sizeBytes: data.byteLength,
      tenant,
      visited: false,
    });
    this.order.push(key);
    this.bytesUsed += data.byteLength;
    this.tenantBytes.set(
      tenant,
      (this.tenantBytes.get(tenant) ?? 0) + data.byteLength
    );
  }

  get(path: string): Effect.Effect<Uint8Array | undefined, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      if (!self.shouldCache(path)) {
        return yield* self.backing.get(path);
      }
      self.pin(path);
      try {
        const entry = self.entries.get(path);
        if (entry !== undefined) {
          const cached = yield* Effect.tryPromise({
            catch: (error) =>
              toLogicError(`DiskCachedObjectStore.read("${path}")`, error),
            try: async () => {
              try {
                const buf = await readFile(entry.filePath);
                return new Uint8Array(
                  buf.buffer,
                  buf.byteOffset,
                  buf.byteLength
                );
              } catch (error) {
                if (errorCode(error) === "ENOENT") {
                  return undefined;
                }
                throw error;
              }
            },
          });
          if (cached !== undefined) {
            entry.visited = true;
            entry.hits += 1;
            self._hits += 1;
            return cached;
          }
          self.removeEntry(path);
        }
        self._misses += 1;
        const fresh = yield* self.backing.get(path);
        if (fresh !== undefined) {
          yield* Effect.tryPromise({
            catch: (error) =>
              toLogicError(`DiskCachedObjectStore.write("${path}")`, error),
            try: () => self.writeCacheFile(path, fresh),
          });
        }
        return fresh;
      } finally {
        self.unpin(path);
      }
    });
  }

  put(path: string, data: Uint8Array): Effect.Effect<void, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.backing.put(path, data);
      if (self.shouldCache(path)) {
        yield* Effect.tryPromise({
          catch: (error) =>
            toLogicError(`DiskCachedObjectStore.putCache("${path}")`, error),
          try: () => self.writeCacheFile(path, data),
        });
      }
    });
  }

  putIfNotExists(
    path: string,
    data: Uint8Array
  ): Effect.Effect<void, ConflictError | LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.backing.putIfNotExists(path, data);
      if (self.shouldCache(path)) {
        yield* Effect.tryPromise({
          catch: (error) =>
            toLogicError(
              `DiskCachedObjectStore.putIfNotExistsCache("${path}")`,
              error
            ),
          try: () => self.writeCacheFile(path, data),
        });
      }
    });
  }

  list(prefix: string): Effect.Effect<readonly string[], LogicError> {
    return this.backing.list(prefix);
  }

  delete(path: string): Effect.Effect<void, LogicError> {
    const self = this;
    return Effect.gen(function* () {
      yield* self.backing.delete(path);
      const removed = self.removeEntry(path);
      if (removed !== undefined) {
        yield* Effect.tryPromise({
          catch: (error) =>
            toLogicError(`DiskCachedObjectStore.deleteCache("${path}")`, error),
          try: async () => {
            try {
              await unlink(removed.filePath);
            } catch (error) {
              if (errorCode(error) !== "ENOENT") {
                throw error;
              }
            }
          },
        });
      }
    });
  }

  stat(
    path: string
  ): Effect.Effect<
    { readonly modifiedAtMs: number; readonly size: number } | undefined,
    LogicError
  > {
    return this.backing.stat === undefined
      ? Effect.succeed(undefined)
      : this.backing.stat(path);
  }

  /** Persists decayed hit scores into `_warmset.json` for fast restart prewarming. */
  saveWarmSet(maxEntries = 1024): Effect.Effect<number, LogicError> {
    return Effect.tryPromise({
      catch: (error) =>
        toLogicError("DiskCachedObjectStore.saveWarmSet()", error),
      try: async () => {
        await mkdir(this.cacheDir, { recursive: true });
        const warmPath = join(this.cacheDir, WARM_SET_FILE);
        const merged = new Map<string, number>();
        try {
          const prevRaw = await readFile(warmPath, "utf8");
          const prev = JSON.parse(prevRaw) as WarmSetRecord;
          for (const item of prev.entries ?? []) {
            const decayed = item.score * this.warmSetDecay;
            if (decayed >= 0.1) {
              merged.set(item.key, decayed);
            }
          }
        } catch {
          // No prior warm set
        }
        for (const entry of this.entries.values()) {
          merged.set(entry.key, (merged.get(entry.key) ?? 0) + entry.hits);
        }
        const entries = [...merged.entries()]
          .map(([key, score]) => ({ key, score: Number(score.toFixed(4)) }))
          .sort((a, b) => b.score - a.score)
          .slice(0, maxEntries);
        const payload: WarmSetRecord = {
          entries,
          savedAtMs: Date.now(),
        };
        const tmp = `${warmPath}.${randomUUID()}.tmp`;
        await writeFile(tmp, JSON.stringify(payload), "utf8");
        await rename(tmp, warmPath);
        return entries.length;
      },
    });
  }

  /** Pre-populates local disk cache from `_warmset.json` within `budgetBytes`. */
  prewarm(
    budgetBytes = Math.floor(this.maxBytes * 0.5)
  ): Effect.Effect<
    { readonly bytesLoaded: number; readonly keysLoaded: number },
    LogicError
  > {
    const self = this;
    return Effect.gen(function* () {
      const warmPath = join(self.cacheDir, WARM_SET_FILE);
      const raw = yield* Effect.tryPromise({
        catch: (error) =>
          toLogicError("DiskCachedObjectStore.prewarm(read)", error),
        try: async () => {
          try {
            return await readFile(warmPath, "utf8");
          } catch (error) {
            if (errorCode(error) === "ENOENT") {
              return undefined;
            }
            throw error;
          }
        },
      });
      if (raw === undefined) {
        return { bytesLoaded: 0, keysLoaded: 0 };
      }
      const parsed = JSON.parse(raw) as WarmSetRecord;
      let bytesLoaded = 0;
      let keysLoaded = 0;
      for (const item of parsed.entries ?? []) {
        if (bytesLoaded >= budgetBytes) {
          break;
        }
        if (!self.shouldCache(item.key)) {
          continue;
        }
        const data = yield* self.backing.get(item.key);
        if (data === undefined) {
          continue;
        }
        if (bytesLoaded + data.byteLength > budgetBytes) {
          continue;
        }
        yield* Effect.tryPromise({
          catch: (error) =>
            toLogicError(`DiskCachedObjectStore.prewarm("${item.key}")`, error),
          try: () => self.writeCacheFile(item.key, data),
        });
        bytesLoaded += data.byteLength;
        keysLoaded += 1;
      }
      return { bytesLoaded, keysLoaded };
    });
  }
}

export interface OpenedObjectStore {
  readonly close?: () => void;
  readonly objectStore: ObjectStore;
  readonly prefix: string;
}

/**
 * Parses a `--store` specification into a concrete `ObjectStore` + prefix:
 * - `sqlite:///path/to/store.db` or `sqlite://:memory:` -> `SqliteObjectStore`
 * - `s3://bucket/optional/prefix` -> `S3ObjectStore`
 * - `file:///path/to/dir` or local path -> `FsObjectStore`
 */
export const openObjectStoreFromSpec = (
  spec: string,
  options: {
    readonly cacheDir?: string;
    readonly cacheMaxBytes?: number;
    readonly s3?: Partial<S3ObjectStoreOptions>;
  } = {}
): Effect.Effect<OpenedObjectStore, LogicError> =>
  Effect.gen(function* () {
    const wrapCache = (store: ObjectStore): ObjectStore =>
      options.cacheDir === undefined
        ? store
        : new DiskCachedObjectStore({
            backing: store,
            cacheDir: options.cacheDir,
            ...(options.cacheMaxBytes === undefined
              ? {}
              : { maxBytes: options.cacheMaxBytes }),
          });
    if (spec.startsWith("sqlite://")) {
      const dbPath = spec.slice("sqlite://".length);
      if (dbPath === "") {
        return yield* Effect.fail(
          new LogicError({
            message: `Invalid SQLite store URL "${spec}": expected sqlite://<path> or sqlite://:memory:.`,
          })
        );
      }
      const sqlite = yield* SqliteObjectStore.open(dbPath);
      return {
        close: () => sqlite.close(),
        objectStore: wrapCache(sqlite),
        prefix: "",
      };
    }
    if (spec.startsWith("s3://")) {
      const rest = spec.slice("s3://".length);
      const slash = rest.indexOf("/");
      const bucket = slash < 0 ? rest : rest.slice(0, slash);
      const prefix = slash < 0 ? "" : rest.slice(slash + 1);
      if (bucket === "") {
        return yield* Effect.fail(
          new LogicError({
            message: `Invalid S3 store URL "${spec}": expected s3://<bucket>[/<prefix>].`,
          })
        );
      }
      return {
        objectStore: wrapCache(new S3ObjectStore({ ...options.s3, bucket })),
        prefix,
      };
    }
    const dir = spec.startsWith("file://") ? fileURLToPath(spec) : spec;
    return {
      objectStore: wrapCache(new FsObjectStore(dir)),
      prefix: "",
    };
  });

export interface OpenedStore extends OpenedObjectStore {
  readonly journalStore: ObjectStoreJournalStore;
}

/**
 * Parses a `--store` specification into a concrete `ObjectStoreJournalStore`:
 * - `sqlite:///path/to/store.db` or `sqlite://:memory:` -> `SqliteObjectStore`
 * - `s3://bucket/optional/prefix` -> `S3ObjectStore`
 * - `file:///path/to/dir` or local path -> `FsObjectStore`
 *
 * When `replica` is false (default), claims writer ownership by CAS-bumping
 * `writerEpoch`; when `replica` is true, opens read-only without fencing.
 */
export const openStoreFromSpec = (
  spec: string,
  options: {
    readonly cacheDir?: string;
    readonly cacheMaxBytes?: number;
    readonly replica?: boolean;
    readonly s3?: Partial<S3ObjectStoreOptions>;
  } = {}
): Effect.Effect<OpenedStore, LogicError> =>
  Effect.gen(function* () {
    const opened = yield* openObjectStoreFromSpec(spec, options);
    const journalStore = options.replica
      ? new ObjectStoreJournalStore(opened.objectStore, opened.prefix)
      : yield* openObjectStoreJournal(opened.objectStore, opened.prefix);
    return { ...opened, journalStore };
  });
