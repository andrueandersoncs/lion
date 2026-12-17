/**
 * Self-contained Node HTTP, SSE, loopback-admission, bearer auth, bounded body
 * reading, and machine-readable error utilities for `@lionlang/server`.
 */

import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { ConflictError, StoreError } from "@lionlang/store/browser";
import { parseExactJson } from "./wire.ts";

export type LoopbackAdmissionVerdict =
  | "admit"
  | "reject_host_421"
  | "reject_cross_site_403"
  | "reject_origin_403"
  | "reject_auth_401";

export const LOOPBACK_HTTP_HEADERS_TIMEOUT_MS = 5000;
export const LOOPBACK_HTTP_REQUEST_TIMEOUT_MS = 10_000;
export const LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS = 5000;
export const LOOPBACK_HTTP_MAX_CONNECTIONS = 64;
export const LOOPBACK_HTTP_MAX_BODY_BYTES = 262_144;

export const DEFAULT_MAX_BODY_BYTES = 64 * 1024 * 1024;
export const DEFAULT_RETRY_AFTER_MS = 1000;

export interface ErrorCodeSpec {
  readonly code: string;
  readonly retryable: boolean;
  readonly status: number;
}

export const ERROR_CODES = {
  bad_request: { code: "bad_request", retryable: false, status: 400 },
  conflict: { code: "conflict", retryable: true, status: 409 },
  forbidden: { code: "forbidden", retryable: false, status: 403 },
  internal_error: { code: "internal_error", retryable: false, status: 500 },
  misdirected_request: {
    code: "misdirected_request",
    retryable: false,
    status: 421,
  },
  not_found: { code: "not_found", retryable: false, status: 404 },
  overloaded: { code: "overloaded", retryable: true, status: 429 },
  payload_too_large: {
    code: "payload_too_large",
    retryable: false,
    status: 413,
  },
  rate_limited: { code: "rate_limited", retryable: true, status: 429 },
  service_unavailable: {
    code: "service_unavailable",
    retryable: true,
    status: 503,
  },
  unauthorized: { code: "unauthorized", retryable: false, status: 401 },
  unknown_outcome: { code: "unknown_outcome", retryable: false, status: 504 },
} as const satisfies Record<string, ErrorCodeSpec>;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ErrorResponseBody {
  readonly code: ErrorCode;
  readonly details: Readonly<Record<string, unknown>>;
  readonly error: string;
  readonly request_id: string;
  readonly retry_after_ms?: number;
  readonly retryable: boolean;
  readonly tag: string;
}

const DEFAULT_TAG_FOR_CODE_TABLE: Readonly<Record<string, string>> = {
  conflict: "ConflictError",
  forbidden: "PermissionError",
  internal_error: "InternalError",
  misdirected_request: "MisdirectedRequestError",
  not_found: "NotFoundError",
  overloaded: "ResourceLimitError",
  payload_too_large: "PayloadTooLargeError",
  rate_limited: "ResourceLimitError",
  service_unavailable: "ServiceUnavailableError",
  unauthorized: "UnauthorizedError",
  unknown_outcome: "UnknownOutcomeError",
};

const MAP_TAG_TO_ERROR_CODE_TABLE: Readonly<Record<string, ErrorCode>> = {
  ConflictError: "conflict",
  MisdirectedRequestError: "misdirected_request",
  NotFoundError: "not_found",
  OverloadedError: "overloaded",
  PayloadTooLargeError: "payload_too_large",
  PermissionError: "forbidden",
  ResourceLimitError: "rate_limited",
  ServiceUnavailableError: "service_unavailable",
  UnauthorizedError: "unauthorized",
  UnknownOutcomeError: "unknown_outcome",
};

const errorStatusForCode = (code: ErrorCode): number =>
  ERROR_CODES[code].status;

const effectiveRetryable = (
  outcomeUnknown: boolean,
  hasOverride: boolean,
  overrideRetryable: boolean,
  code: ErrorCode
): boolean => {
  if (outcomeUnknown) {
    return false;
  }
  if (hasOverride) {
    return overrideRetryable;
  }
  return ERROR_CODES[code].retryable;
};

/** Maps a canonical API error code to its default Lion error tag. */
export const defaultTagForCode = (code: ErrorCode): string =>
  DEFAULT_TAG_FOR_CODE_TABLE[code] ?? "BadRequestError";

/** Maps a Lion runtime error tag to its canonical API error code. */
export const mapTagToErrorCode = (tag: string): ErrorCode =>
  MAP_TAG_TO_ERROR_CODE_TABLE[tag] ?? "bad_request";

/** Structured HTTP error carrying machine-readable code, status, and retryability. */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly details: Readonly<Record<string, unknown>>;
  readonly retryAfterMs: number | undefined;
  readonly retryable: boolean;
  readonly status: number;
  readonly tag: string;

  constructor(options: {
    readonly code: ErrorCode;
    readonly details?: Readonly<Record<string, unknown>>;
    readonly message: string;
    readonly retryAfterMs?: number;
    readonly retryable?: boolean;
    readonly tag?: string;
  }) {
    super(options.message);
    this.name = "ApiError";
    this.code = options.code;
    this.status = errorStatusForCode(options.code);
    this.details = options.details ?? {};
    const outcomeUnknown = this.details.outcome === "unknown";
    this.retryable = effectiveRetryable(
      outcomeUnknown,
      options.retryable !== undefined,
      options.retryable ?? false,
      options.code
    );
    this.retryAfterMs = this.retryable
      ? (options.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS)
      : undefined;
    this.tag = options.tag ?? defaultTagForCode(options.code);
  }
}

/** Converts any thrown runtime or storage error into a canonical `ApiError`. */
export const mapErrorToApiError = (error: unknown): ApiError => {
  if (error instanceof ApiError) {
    return error;
  }
  if (error instanceof ConflictError) {
    return new ApiError({
      code: "conflict",
      details: {
        ...(error.expected === undefined ? {} : { expected: error.expected }),
        ...(error.actual === undefined ? {} : { actual: error.actual }),
      },
      message: error.message,
      tag: "ConflictError",
    });
  }
  if (error instanceof StoreError) {
    const code: ErrorCode =
      error.code === "CONFLICT"
        ? "conflict"
        : error.code === "NOT_FOUND"
          ? "not_found"
          : error.code === "IO_ERROR"
            ? "internal_error"
            : "bad_request";
    return new ApiError({
      code,
      details: { storeCode: error.code },
      message: error.message,
      tag: code === "conflict" ? "ConflictError" : "StoreError",
    });
  }
  if (error instanceof Error) {
    const tag = (error as { readonly _tag?: string })._tag ?? error.name;
    return new ApiError({
      code: mapTagToErrorCode(tag),
      message: error.message,
      tag,
    });
  }
  return new ApiError({
    code: "bad_request",
    message: String(error),
    tag: "BadRequestError",
  });
};

/** Formats an HTTP error response body and optional Retry-After header seconds. */
export const toErrorBody = (options: {
  readonly code: ErrorCode;
  readonly details?: Readonly<Record<string, unknown>>;
  readonly message: string;
  readonly requestId: string;
  readonly retryAfterMs?: number;
  readonly retryable?: boolean;
  readonly tag?: string;
}): {
  readonly body: ErrorResponseBody;
  readonly retryAfterSeconds: number | undefined;
  readonly status: number;
} => {
  const details = options.details ?? {};
  const outcomeUnknown = details.outcome === "unknown";
  const retryable = effectiveRetryable(
    outcomeUnknown,
    options.retryable !== undefined,
    options.retryable ?? false,
    options.code
  );
  const retryAfterMs = retryable
    ? Math.max(1, Math.floor(options.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS))
    : undefined;
  const body: ErrorResponseBody = {
    code: options.code,
    details,
    error: options.message,
    request_id: options.requestId,
    ...(retryAfterMs === undefined ? {} : { retry_after_ms: retryAfterMs }),
    retryable,
    tag: options.tag ?? defaultTagForCode(options.code),
  };
  return {
    body,
    retryAfterSeconds:
      retryAfterMs === undefined ? undefined : Math.ceil(retryAfterMs / 1000),
    status: errorStatusForCode(options.code),
  };
};

/** Returns true iff host refers to a local loopback interface (127.0.0.1, localhost, ::1, or [::1]). */
export const isLoopbackHost = (host: string): boolean => {
  const norm = host.trim().toLowerCase();
  return (
    norm === "127.0.0.1" ||
    norm === "localhost" ||
    norm === "::1" ||
    norm === "[::1]"
  );
};

/** Returns true iff the HTTP Host header matches exact loopback host and port, blocking DNS rebinding. */
export const isExactLoopbackHostHeader = (
  hostHeader: string,
  port: number
): boolean => {
  const norm = hostHeader.trim().toLowerCase();
  const pStr = String(port);
  return (
    norm === `127.0.0.1:${pStr}` ||
    norm === `localhost:${pStr}` ||
    norm === `[::1]:${pStr}` ||
    (port === 80 &&
      (norm === "127.0.0.1" || norm === "localhost" || norm === "[::1]"))
  );
};

/** Returns true iff an HTTP Origin header matches exact same-port loopback origin. */
export const isSameLoopbackOrigin = (
  originHeader: string,
  port: number
): boolean => {
  const norm = originHeader.trim().toLowerCase();
  const pStr = String(port);
  return (
    norm === `http://127.0.0.1:${pStr}` ||
    norm === `http://localhost:${pStr}` ||
    norm === `http://[::1]:${pStr}` ||
    (port === 80 &&
      (norm === "http://127.0.0.1" ||
        norm === "http://localhost" ||
        norm === "http://[::1]"))
  );
};

/** Returns true iff an Origin header matches an explicit non-wildcard entry in allowedOrigins. */
export const isAllowedCorsOrigin = (
  originHeader: string,
  allowedOrigins: readonly string[]
): boolean => {
  const norm = originHeader.trim().toLowerCase();
  if (norm.length === 0 || norm === "*") {
    return false;
  }
  return allowedOrigins.some((cand) => {
    const cNorm = cand.trim().toLowerCase();
    return cNorm !== "*" && cNorm === norm;
  });
};

/** Returns true iff a W3C Sec-Fetch-Site header indicates a cross-site browser request. */
export const isCrossSiteFetchMetadata = (secFetchSite: string): boolean =>
  secFetchSite.trim().toLowerCase() === "cross-site";

/** Evaluates the 4-predicate loopback HTTP admission policy. */
export const classifyLoopbackHttpAdmission = (
  hostOk: boolean,
  crossSite: boolean,
  hasOrigin: boolean,
  originSame: boolean,
  originAllowedCors: boolean,
  requireAuth: boolean,
  tokenOk: boolean
): LoopbackAdmissionVerdict => {
  if (!hostOk) {
    return "reject_host_421";
  }
  if (crossSite && !originAllowedCors) {
    return "reject_cross_site_403";
  }
  if (hasOrigin && !originSame && !originAllowedCors) {
    return "reject_origin_403";
  }
  if (requireAuth && !tokenOk) {
    return "reject_auth_401";
  }
  return "admit";
};

/** Maps a LoopbackAdmissionVerdict to its HTTP status code. */
export const loopbackAdmissionStatusCode = (
  verdict: LoopbackAdmissionVerdict
): number => {
  if (verdict === "reject_host_421") {
    return 421;
  }
  if (verdict === "reject_cross_site_403" || verdict === "reject_origin_403") {
    return 403;
  }
  if (verdict === "reject_auth_401") {
    return 401;
  }
  return 200;
};

/** Extracts an exact named cookie value from an HTTP Cookie header. */
export const parseCookieValue = (
  cookieHeader: string,
  cookieName: string
): string => {
  const prefix = `${cookieName.trim()}=`;
  const match = cookieHeader
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return match === undefined ? "" : match.slice(prefix.length);
};

/** Starts listening on a Node HTTP server at (port, host). */
export const listenHttpServer = (
  server: Server,
  port: number,
  host: string
): Promise<void> =>
  new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    return server.listen(port, host, () => resolve());
  });

/** Applies standard bounded timeouts and connection limits to a local Node HTTP server. */
export const applyLoopbackHttpTimeouts = (server: Server): void => {
  server.headersTimeout = LOOPBACK_HTTP_HEADERS_TIMEOUT_MS;
  server.requestTimeout = LOOPBACK_HTTP_REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS;
  server.maxConnections = LOOPBACK_HTTP_MAX_CONNECTIONS;
};

/** Compares two UTF-8 bearer/operator tokens in constant time. */
export const timingSafeTokenEqual = (
  expected: string,
  actual: string
): boolean => {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.byteLength === b.byteLength && timingSafeEqual(a, b);
};

/** Reads a UTF-8 HTTP request body up to maxBytes, rejecting on overflow. */
export const readBodyBounded = (
  req: IncomingMessage,
  maxBytes: number = LOOPBACK_HTTP_MAX_BODY_BYTES,
  makeExceededError?: (receivedBytes: number, limitBytes: number) => Error
): Promise<string> =>
  new Promise<string>((resolve, reject) => {
    const buildErr = (received: number) =>
      makeExceededError === undefined
        ? new Error(
            `Request body (${received} bytes) exceeded ${maxBytes} byte ceiling`
          )
        : makeExceededError(received, maxBytes);
    const clHeader = req.headers["content-length"];
    if (typeof clHeader === "string") {
      const declared = Number(clHeader);
      if (Number.isFinite(declared) && (declared < 0 || declared > maxBytes)) {
        req.resume();
        reject(buildErr(declared));
        return;
      }
    }
    const chunks = [] as Buffer[];
    let total = 0;
    let settled = false;
    req.on("data", (chunk: Buffer | string) => {
      if (settled) {
        return;
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > maxBytes) {
        settled = true;
        req.resume();
        reject(buildErr(total));
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks).toString("utf8"));
      }
    });
    req.on("error", (err: Error) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });

/** Reads an HTTP request body while enforcing a byte-length ceiling via ApiError. */
export const readBody = (
  req: IncomingMessage,
  maxBodyBytes: number
): Promise<string> =>
  readBodyBounded(
    req,
    maxBodyBytes,
    (receivedBytes, limit) =>
      new ApiError({
        code: "payload_too_large",
        details: { maxBodyBytes: limit, receivedBytes },
        message: `Request body (${receivedBytes} bytes) exceeds maxBodyBytes (${limit}).`,
      })
  );

/** Parses a JSON request body while preserving exact big-integer tokens as `{ $rat }`. */
export const parseBody = (raw: string): unknown => {
  try {
    return parseExactJson(raw);
  } catch (error) {
    throw new ApiError({
      code: "bad_request",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};

/** Reads an optional JSON object body under `maxBodyBytes`, returning `{}` for empty payloads. */
export const readOptionalJson = async (
  req: IncomingMessage,
  maxBodyBytes: number
): Promise<Record<string, unknown>> => {
  const raw = (await readBody(req, maxBodyBytes)).trim();
  if (raw === "") {
    return {};
  }
  const parsed = parseBody(raw);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new ApiError({
      code: "bad_request",
      message: "Expected JSON object request body.",
    });
  }
  return parsed as Record<string, unknown>;
};

export interface SseHub<TMeta = undefined> {
  readonly add: (res: ServerResponse, meta: TMeta) => void;
  readonly broadcast: (
    event: string,
    data: unknown,
    options?: {
      readonly filter?: (meta: TMeta) => boolean;
      readonly id?: number | string;
      readonly serialize?: (value: unknown) => string;
    }
  ) => number;
  readonly closeAll: () => void;
  readonly entries: () => IterableIterator<[ServerResponse, TMeta]>;
  readonly remove: (res: ServerResponse) => boolean;
  readonly size: () => number;
}

/** Creates a lightweight Server-Sent Events broadcast hub. */
export const createSseHub = <TMeta = undefined>(): SseHub<TMeta> => {
  const clients = new Map<ServerResponse, TMeta>();
  return {
    add: (res: ServerResponse, meta: TMeta) => {
      clients.set(res, meta);
      res.on("close", () => clients.delete(res));
    },
    broadcast: (
      event: string,
      data: unknown,
      options?: {
        readonly filter?: (meta: TMeta) => boolean;
        readonly id?: number | string;
        readonly serialize?: (value: unknown) => string;
      }
    ) => {
      const payload =
        options?.serialize === undefined
          ? JSON.stringify(data)
          : options.serialize(data);
      const idPrefix = options?.id === undefined ? "" : `id: ${options.id}\n`;
      const frame = `${idPrefix}event: ${event}\ndata: ${payload}\n\n`;
      let sent = 0;
      for (const [res, meta] of clients.entries()) {
        if (res.writableEnded || res.destroyed) {
          clients.delete(res);
          continue;
        }
        if (options?.filter !== undefined && !options.filter(meta)) {
          continue;
        }
        try {
          res.write(frame);
          sent += 1;
        } catch {
          clients.delete(res);
        }
      }
      return sent;
    },
    closeAll: () => {
      for (const res of clients.keys()) {
        try {
          res.end();
        } catch {
          undefined;
        }
      }
      clients.clear();
    },
    entries: () => clients.entries(),
    remove: (res: ServerResponse) => clients.delete(res),
    size: () => clients.size,
  };
};
