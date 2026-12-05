/**
 * Fair admission control, scoped tenant-bound API keys, and machine-readable
 * HTTP error contract for `@lionlang/cli` (`lion serve`).
 *
 * Design invariants:
 * - Every error response carries `{ error, code, retryable, request_id, details, tag }`
 *   plus `retry_after_ms` and `Retry-After` iff `retryable === true`.
 * - Ambiguous outcomes (`details.outcome === "unknown"`) ALWAYS force
 *   `retryable: false` so clients never blindly retry a commit whose outcome
 *   is unknown.
 * - `FairSemaphore` uses deficit-round-robin scheduling and sheds from the
 *   longest per-tenant queue on overload so a bursting tenant drops its own
 *   excess waiters instead of starving quiet tenants.
 * - `ApiKeyRegistry` hashes secrets with SHA-256, separates `read`/`write`/`admin`
 *   scopes, supports tenant allow-lists, expiry, overlap rotation, and enforces
 *   non-escalating delegation when creating child keys.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type http from "node:http";
import {
  LOOPBACK_HTTP_HEADERS_TIMEOUT_MS as REX_LOOPBACK_HTTP_HEADERS_TIMEOUT_MS,
  LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS as REX_LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS,
  LOOPBACK_HTTP_MAX_BODY_BYTES as REX_LOOPBACK_HTTP_MAX_BODY_BYTES,
  LOOPBACK_HTTP_MAX_CONNECTIONS as REX_LOOPBACK_HTTP_MAX_CONNECTIONS,
  LOOPBACK_HTTP_REQUEST_TIMEOUT_MS as REX_LOOPBACK_HTTP_REQUEST_TIMEOUT_MS,
  classifyLoopbackHttpAdmission as rexClassifyLoopbackHttpAdmission,
  isAllowedCorsOrigin as rexIsAllowedCorsOrigin,
  isCrossSiteFetchMetadata as rexIsCrossSiteFetchMetadata,
  isExactLoopbackHostHeader as rexIsExactLoopbackHostHeader,
  isSameLoopbackOrigin as rexIsSameLoopbackOrigin,
  loopbackAdmissionStatusCode as rexLoopbackAdmissionStatusCode,
  parseCookieValue as rexParseCookieValue,
} from "@lionlang/rex";
import {
  defaultTagForCode as defaultTagForCodeKernel,
  effectiveRetryable,
  isLoopbackHostNormalized,
  mapTagToErrorCode as mapTagToErrorCodeKernel,
} from "./admission-kernel.ts";

export const LOOPBACK_HTTP_HEADERS_TIMEOUT_MS =
  REX_LOOPBACK_HTTP_HEADERS_TIMEOUT_MS;
export const LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS =
  REX_LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS;
export const LOOPBACK_HTTP_MAX_BODY_BYTES = REX_LOOPBACK_HTTP_MAX_BODY_BYTES;
export const LOOPBACK_HTTP_MAX_CONNECTIONS = REX_LOOPBACK_HTTP_MAX_CONNECTIONS;
export const LOOPBACK_HTTP_REQUEST_TIMEOUT_MS =
  REX_LOOPBACK_HTTP_REQUEST_TIMEOUT_MS;
export const classifyLoopbackHttpAdmission = rexClassifyLoopbackHttpAdmission;
export const isAllowedCorsOrigin = rexIsAllowedCorsOrigin;
export const isCrossSiteFetchMetadata = rexIsCrossSiteFetchMetadata;
export const isExactLoopbackHostHeader = rexIsExactLoopbackHostHeader;
export const isSameLoopbackOrigin = rexIsSameLoopbackOrigin;
export const loopbackAdmissionStatusCode = rexLoopbackAdmissionStatusCode;
export const parseCookieValue = rexParseCookieValue;

export const DEFAULT_MAX_BODY_BYTES = 64 * 1024 * 1024;
export const DEFAULT_MAX_CONCURRENT_REQUESTS = 16;
export const DEFAULT_MAX_QUEUE_DEPTH = 64;
export const DEFAULT_MAX_TENANT_QUEUE_DEPTH = 16;
export const DEFAULT_QUEUE_TIMEOUT_MS = 10_000;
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
    const spec = ERROR_CODES[options.code];
    this.code = options.code;
    this.status = spec.status;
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

export const defaultTagForCode = (code: ErrorCode): string =>
  defaultTagForCodeKernel(code);

export const mapTagToErrorCode = (tag: string): ErrorCode =>
  mapTagToErrorCodeKernel(tag) as ErrorCode;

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
  const spec = ERROR_CODES[options.code];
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
    status: spec.status,
  };
};

export const isLoopbackHost = (host: string): boolean =>
  isLoopbackHostNormalized(host.trim().toLowerCase());

export interface FairSemaphoreOptions {
  readonly maxConcurrent?: number;
  readonly maxQueueDepth?: number;
  readonly maxTenantQueueDepth?: number;
  readonly queueTimeoutMs?: number;
  readonly retryAfterMs?: number;
}

interface Waiter {
  readonly reject: (error: ApiError) => void;
  readonly resolve: (release: () => void) => void;
  readonly tenantId: string;
  readonly timer: ReturnType<typeof setTimeout> | undefined;
}

/**
 * Per-tenant fair concurrency limiter using deficit-round-robin scheduling and
 * longest-queue tail shedding under overload.
 */
export class FairSemaphore {
  readonly maxConcurrent: number;
  readonly maxQueueDepth: number;
  readonly maxTenantQueueDepth: number;
  readonly queueTimeoutMs: number;
  readonly retryAfterMs: number;

  private active = 0;
  private queuedTotal = 0;
  private shedTotal = 0;
  private readonly queues = new Map<string, Waiter[]>();
  private readonly tenantOrder: string[] = [];
  private cursor = 0;

  constructor(options: FairSemaphoreOptions = {}) {
    this.maxConcurrent = Math.max(
      1,
      Math.floor(options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT_REQUESTS)
    );
    this.maxQueueDepth = Math.max(
      0,
      Math.floor(options.maxQueueDepth ?? DEFAULT_MAX_QUEUE_DEPTH)
    );
    this.maxTenantQueueDepth = Math.max(
      0,
      Math.floor(options.maxTenantQueueDepth ?? DEFAULT_MAX_TENANT_QUEUE_DEPTH)
    );
    this.queueTimeoutMs = Math.max(
      1,
      Math.floor(options.queueTimeoutMs ?? DEFAULT_QUEUE_TIMEOUT_MS)
    );
    this.retryAfterMs = Math.max(
      1,
      Math.floor(options.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS)
    );
  }

  stats(): {
    readonly active: number;
    readonly queued: number;
    readonly shed: number;
    readonly tenants: number;
  } {
    return {
      active: this.active,
      queued: this.queuedTotal,
      shed: this.shedTotal,
      tenants: this.queues.size,
    };
  }

  private createRelease(): () => void {
    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      this.active -= 1;
      this.dispatchNext();
    };
  }

  private removeTenantIfEmpty(tenantId: string): void {
    const q = this.queues.get(tenantId);
    if (q !== undefined && q.length === 0) {
      this.queues.delete(tenantId);
      const idx = this.tenantOrder.indexOf(tenantId);
      if (idx >= 0) {
        this.tenantOrder.splice(idx, 1);
        if (this.tenantOrder.length === 0) {
          this.cursor = 0;
        } else if (idx < this.cursor) {
          this.cursor -= 1;
        } else if (this.cursor >= this.tenantOrder.length) {
          this.cursor = 0;
        }
      }
    }
  }

  private dispatchNext(): void {
    while (this.active < this.maxConcurrent && this.tenantOrder.length > 0) {
      const tenantId = this.tenantOrder[this.cursor % this.tenantOrder.length];
      if (tenantId === undefined) {
        break;
      }
      const q = this.queues.get(tenantId);
      if (q === undefined || q.length === 0) {
        this.removeTenantIfEmpty(tenantId);
        continue;
      }
      const next = q.shift();
      if (next === undefined) {
        this.removeTenantIfEmpty(tenantId);
        continue;
      }
      this.queuedTotal -= 1;
      if (next.timer !== undefined) {
        clearTimeout(next.timer);
      }
      if (q.length === 0) {
        this.removeTenantIfEmpty(tenantId);
      } else {
        this.cursor = (this.cursor + 1) % this.tenantOrder.length;
      }
      this.active += 1;
      next.resolve(this.createRelease());
    }
  }

  private shedLongestQueue(incomingTenantId: string): boolean {
    let victimTenant: string | undefined;
    let maxLen = 0;
    for (const [tenantId, q] of this.queues) {
      if (q.length > maxLen) {
        maxLen = q.length;
        victimTenant = tenantId;
      }
    }
    if (victimTenant === undefined || victimTenant === incomingTenantId) {
      return false;
    }
    const q = this.queues.get(victimTenant);
    const dropped = q?.pop();
    if (dropped === undefined) {
      return false;
    }
    this.queuedTotal -= 1;
    this.shedTotal += 1;
    if (dropped.timer !== undefined) {
      clearTimeout(dropped.timer);
    }
    this.removeTenantIfEmpty(victimTenant);
    dropped.reject(
      new ApiError({
        code: "overloaded",
        details: { reason: "longest_queue_shed", tenant: victimTenant },
        message: "Server overloaded; request shed from deepest tenant queue.",
        retryAfterMs: this.retryAfterMs,
        retryable: true,
      })
    );
    return true;
  }

  acquire(tenantId = "default"): Promise<() => void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve(this.createRelease());
    }
    const existing = this.queues.get(tenantId);
    const tenantLen = existing?.length ?? 0;
    if (
      this.maxQueueDepth === 0 ||
      this.maxTenantQueueDepth === 0 ||
      tenantLen >= this.maxTenantQueueDepth
    ) {
      this.shedTotal += 1;
      return Promise.reject(
        new ApiError({
          code: "overloaded",
          details: {
            maxTenantQueueDepth: this.maxTenantQueueDepth,
            tenant: tenantId,
          },
          message: `Tenant "${tenantId}" queue is full (${tenantLen}/${this.maxTenantQueueDepth}).`,
          retryAfterMs: this.retryAfterMs,
          retryable: true,
        })
      );
    }
    if (
      this.queuedTotal >= this.maxQueueDepth &&
      !this.shedLongestQueue(tenantId)
    ) {
      this.shedTotal += 1;
      return Promise.reject(
        new ApiError({
          code: "overloaded",
          details: { maxQueueDepth: this.maxQueueDepth, tenant: tenantId },
          message: `Server admission queue is full (${this.queuedTotal}/${this.maxQueueDepth}).`,
          retryAfterMs: this.retryAfterMs,
          retryable: true,
        })
      );
    }
    return new Promise<() => void>((resolve, reject) => {
      let q = this.queues.get(tenantId);
      if (q === undefined) {
        q = [];
        this.queues.set(tenantId, q);
        this.tenantOrder.push(tenantId);
      }
      const waiter: Waiter = {
        reject,
        resolve,
        tenantId,
        timer: setTimeout(() => {
          const list = this.queues.get(tenantId);
          if (list === undefined) {
            return;
          }
          const idx = list.indexOf(waiter);
          if (idx >= 0) {
            list.splice(idx, 1);
            this.queuedTotal -= 1;
            this.shedTotal += 1;
            this.removeTenantIfEmpty(tenantId);
            reject(
              new ApiError({
                code: "overloaded",
                details: {
                  queueTimeoutMs: this.queueTimeoutMs,
                  reason: "queue_timeout",
                  tenant: tenantId,
                },
                message: `Request timed out waiting in admission queue after ${this.queueTimeoutMs}ms.`,
                retryAfterMs: this.retryAfterMs,
                retryable: true,
              })
            );
          }
        }, this.queueTimeoutMs),
      };
      waiter.timer?.unref();
      q.push(waiter);
      this.queuedTotal += 1;
    });
  }
}

export type ApiKeyScope = "read" | "write" | "admin";

export interface ApiKeyRecord {
  readonly createdAtMs: number;
  readonly expiresAtMs?: number;
  readonly hashHex: string;
  readonly id: string;
  readonly label?: string;
  readonly revoked: boolean;
  readonly scopes: readonly ApiKeyScope[];
  readonly tenants?: readonly string[];
}

export interface CreateApiKeyOptions {
  readonly expiresAtMs?: number;
  readonly id?: string;
  readonly label?: string;
  readonly nowMs?: number;
  /** Optional parent key record enforcing non-escalating delegation. */
  readonly parent?: ApiKeyRecord;
  readonly scopes: readonly ApiKeyScope[];
  /** Optional explicit secret (for deterministic provisioning/tests). */
  readonly secret?: string;
  /** Restrict key to specific tenant IDs; omit for all tenants. */
  readonly tenants?: readonly string[];
}

export type AuthCheckResult =
  | { readonly ok: true; readonly record: ApiKeyRecord }
  | {
      readonly code: "unauthorized" | "forbidden";
      readonly ok: false;
      readonly reason: string;
    };

const hashApiKey = (secret: string): string =>
  createHash("sha256").update(secret, "utf8").digest("hex");

const constantTimeHexEqual = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
};

const validateDelegation = (
  parent: ApiKeyRecord,
  options: CreateApiKeyOptions
): void => {
  const parentScopes = new Set(parent.scopes);
  for (const scope of options.scopes) {
    if (!parentScopes.has(scope)) {
      throw new ApiError({
        code: "forbidden",
        details: { scope },
        message: `Cannot delegate scope "${scope}" not held by parent key "${parent.id}".`,
      });
    }
  }
  if (parent.tenants !== undefined) {
    if (options.tenants === undefined) {
      throw new ApiError({
        code: "forbidden",
        message: `Tenant-scoped parent key "${parent.id}" cannot delegate wildcard tenant access.`,
      });
    }
    const allowed = new Set(parent.tenants);
    for (const tenant of options.tenants) {
      if (!allowed.has(tenant)) {
        throw new ApiError({
          code: "forbidden",
          details: { tenant },
          message: `Cannot delegate tenant "${tenant}" outside parent key "${parent.id}" scope.`,
        });
      }
    }
  }
  if (
    parent.expiresAtMs !== undefined &&
    (options.expiresAtMs === undefined ||
      options.expiresAtMs > parent.expiresAtMs)
  ) {
    throw new ApiError({
      code: "forbidden",
      message: `Delegated key cannot outlive parent key "${parent.id}".`,
    });
  }
};

/**
 * SHA-256-hashed, scoped, tenant-bound API key registry supporting expiration,
 * overlap rotation, revocation, and non-escalating delegation.
 */
export class ApiKeyRegistry {
  private readonly byId = new Map<string, ApiKeyRecord>();
  private nextSeq = 1;

  create(options: CreateApiKeyOptions): {
    readonly id: string;
    readonly record: ApiKeyRecord;
    readonly secret: string;
  } {
    if (options.parent !== undefined) {
      validateDelegation(options.parent, options);
    }
    const id = options.id ?? `key_${this.nextSeq++}`;
    const secret = options.secret ?? `lion_${randomBytes(24).toString("hex")}`;
    const uniqueScopes = [...new Set(options.scopes)];
    const record: ApiKeyRecord = {
      createdAtMs: options.nowMs ?? Date.now(),
      ...(options.expiresAtMs === undefined
        ? {}
        : { expiresAtMs: options.expiresAtMs }),
      hashHex: hashApiKey(secret),
      id,
      ...(options.label === undefined ? {} : { label: options.label }),
      revoked: false,
      scopes: uniqueScopes,
      ...(options.tenants === undefined
        ? {}
        : { tenants: [...new Set(options.tenants)] }),
    };
    this.byId.set(id, record);
    return { id, record, secret };
  }

  rotate(
    id: string,
    options: { readonly nowMs?: number; readonly overlapMs?: number } = {}
  ): {
    readonly id: string;
    readonly previousExpiresAtMs: number;
    readonly record: ApiKeyRecord;
    readonly secret: string;
  } {
    const existing = this.byId.get(id);
    if (existing === undefined) {
      throw new ApiError({
        code: "not_found",
        message: `Unknown API key "${id}".`,
      });
    }
    const nowMs = options.nowMs ?? Date.now();
    const overlapMs = Math.max(0, options.overlapMs ?? 300_000);
    const previousExpiresAtMs =
      existing.expiresAtMs === undefined
        ? nowMs + overlapMs
        : Math.min(existing.expiresAtMs, nowMs + overlapMs);
    this.byId.set(id, { ...existing, expiresAtMs: previousExpiresAtMs });
    const created = this.create({
      ...(existing.expiresAtMs === undefined
        ? {}
        : { expiresAtMs: existing.expiresAtMs }),
      ...(existing.label === undefined ? {} : { label: existing.label }),
      nowMs,
      scopes: existing.scopes,
      ...(existing.tenants === undefined ? {} : { tenants: existing.tenants }),
    });
    return { ...created, previousExpiresAtMs };
  }

  revoke(id: string): boolean {
    const existing = this.byId.get(id);
    if (existing === undefined) {
      return false;
    }
    this.byId.set(id, { ...existing, revoked: true });
    return true;
  }

  list(): readonly ApiKeyRecord[] {
    return [...this.byId.values()];
  }

  authenticate(
    secret: string | undefined,
    requiredScope: ApiKeyScope,
    tenantId?: string,
    nowMs = Date.now()
  ): AuthCheckResult {
    if (secret === undefined || secret === "") {
      return {
        code: "unauthorized",
        ok: false,
        reason: "Missing bearer token.",
      };
    }
    const digest = hashApiKey(secret);
    let matched: ApiKeyRecord | undefined;
    for (const record of this.byId.values()) {
      if (constantTimeHexEqual(record.hashHex, digest)) {
        matched = record;
        break;
      }
    }
    if (matched === undefined || matched.revoked) {
      return {
        code: "unauthorized",
        ok: false,
        reason: "Invalid or revoked API key.",
      };
    }
    if (matched.expiresAtMs !== undefined && nowMs >= matched.expiresAtMs) {
      return {
        code: "unauthorized",
        ok: false,
        reason: `API key "${matched.id}" has expired.`,
      };
    }
    if (!matched.scopes.includes(requiredScope)) {
      return {
        code: "forbidden",
        ok: false,
        reason: `API key "${matched.id}" lacks required "${requiredScope}" scope.`,
      };
    }
    if (
      tenantId !== undefined &&
      matched.tenants !== undefined &&
      !matched.tenants.includes(tenantId)
    ) {
      return {
        code: "forbidden",
        ok: false,
        reason: `API key "${matched.id}" is not authorized for tenant "${tenantId}".`,
      };
    }
    return { ok: true, record: matched };
  }
}

/** Reads an HTTP request body while enforcing a strict byte-length admission ceiling. */
export const readBody = (
  req: http.IncomingMessage,
  maxBodyBytes: number
): Promise<string> =>
  new Promise((resolve, reject) => {
    const contentLengthHeader = req.headers["content-length"];
    if (typeof contentLengthHeader === "string") {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBodyBytes) {
        req.resume();
        reject(
          new ApiError({
            code: "payload_too_large",
            details: { contentLength: declared, maxBodyBytes },
            message: `Request body (${declared} bytes) exceeds maxBodyBytes (${maxBodyBytes}).`,
          })
        );
        return;
      }
    }
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let rejected = false;
    req.on("data", (chunk: Buffer) => {
      if (rejected) {
        return;
      }
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBodyBytes) {
        rejected = true;
        req.resume();
        reject(
          new ApiError({
            code: "payload_too_large",
            details: { maxBodyBytes, receivedBytes: totalBytes },
            message: `Request body exceeds maxBodyBytes (${maxBodyBytes}).`,
          })
        );
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!rejected) {
        resolve(Buffer.concat(chunks).toString("utf8"));
      }
    });
    req.on("error", (err) => {
      if (!rejected) {
        reject(err);
      }
    });
  });

/** Reads an optional JSON object body under `maxBodyBytes`, returning `{}` for empty payloads. */
export const readOptionalJson = async (
  req: http.IncomingMessage,
  maxBodyBytes: number
): Promise<Record<string, unknown>> => {
  const raw = (await readBody(req, maxBodyBytes)).trim();
  return raw === "" ? {} : (JSON.parse(raw) as Record<string, unknown>);
};
