/**
 * Concrete I/O `ObjectStore` adapters for `@lionlang/cli`:
 * - `FsObjectStore`: local filesystem with atomic temp+rename writes and
 *   POSIX create-exclusive (`wx` / `O_CREAT | O_EXCL`) `putIfNotExists` CAS.
 * - `S3ObjectStore`: zero-dependency S3 / Cloudflare R2 / MinIO / Tigris / GCS
 *   HTTP adapter using Web Crypto AWS SigV4 and `If-None-Match: *` CAS.
 * - `openStoreFromSpec`: parses `file://`, local paths, or `s3://bucket/prefix`
 *   into an `ObjectStoreJournalStore` (writer or read-only replica).
 */
import { randomUUID } from "node:crypto";
import {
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
  options: { readonly s3?: Partial<S3ObjectStoreOptions> } = {}
): Effect.Effect<OpenedObjectStore, LogicError> =>
  Effect.gen(function* () {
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
        objectStore: sqlite,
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
        objectStore: new S3ObjectStore({ ...options.s3, bucket }),
        prefix,
      };
    }
    const dir = spec.startsWith("file://") ? fileURLToPath(spec) : spec;
    return {
      objectStore: new FsObjectStore(dir),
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
