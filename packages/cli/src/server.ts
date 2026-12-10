/**
 * Embeddable HTTP + SSE + Streamable MCP server for Lion (`lion serve`). Zero external HTTP framework dependencies (pure `node:http`, works in both Bun and Node). Supports durable object-store journals, SWMR read replicas, CALM monotonicity analysis & peer-to-peer monotonic delta sync, compaction & GC, zero-copy prefix cloning, and Merkle root inspection. Maps Lion's sandbox errors directly to semantic HTTP codes: - `ConflictError` -> 409 Conflict - `PermissionError` -> 403 Forbidden - `ResourceLimitError` -> 429 Too Many Requests - other evaluation errors -> 400 Bad Request
 */

import { randomUUID, timingSafeEqual } from "node:crypto";
import http from "node:http";
import { watch } from "@lionlang/core/evaluation/evaluate";
import { decodeWire, stringifyWire } from "@lionlang/core/evaluation/wire";
import type { MonotonicDelta } from "@lionlang/core/logic/calm";
import type { ReadConsistency } from "@lionlang/core/logic/journal";
import {
  DEFAULT_GC_GRACE_MS,
  DEFAULT_GC_ORPHAN_GRACE_MS,
  type GcOptions,
  MemoryObjectStore,
  type ObjectStore,
} from "@lionlang/core/logic/object-store";
import type { ProllyNode, ProllyRoot } from "@lionlang/core/logic/prolly";
import type {
  AppendEntriesRequest,
  InstallSnapshotRequest,
  VoteRequest,
} from "@lionlang/core/logic/quorum";
import { Effect, Exit } from "effect";
import {
  ApiError,
  type ApiKeyRegistry,
  type ApiKeyScope,
  classifyLoopbackHttpAdmission,
  DEFAULT_MAX_BODY_BYTES,
  type ErrorCode,
  FairSemaphore,
  type FairSemaphoreOptions,
  isAllowedCorsOrigin,
  isCrossSiteFetchMetadata,
  isExactLoopbackHostHeader,
  isLoopbackHost,
  isSameLoopbackOrigin,
  LOOPBACK_HTTP_HEADERS_TIMEOUT_MS,
  LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS,
  LOOPBACK_HTTP_MAX_CONNECTIONS,
  LOOPBACK_HTTP_REQUEST_TIMEOUT_MS,
  listenHttpServer,
  mapTagToErrorCode,
  readBody,
  readOptionalJson,
  toErrorBody,
} from "./admission.ts";
import {
  extractErrorInfo,
  handleMcpRequest,
  type JsonRpcRequest,
  type LionMcpOptions,
  LionRuntimeSession,
} from "./mcp.ts";
import {
  createProjectionManager,
  type ProjectionManager,
} from "./projections.ts";
import {
  createSessionProjectionSource,
  dispatchProjectionHttpRequest,
} from "./projections-http.ts";
import type { ProjectionConfig } from "./projections-selectors.ts";
import { TenantHost } from "./tenants.ts";
import { buildRexCallbackCommit } from "./ui-commands.ts";

interface RequestContext {
  readonly maxBodyBytes: number;
  readonly requestId: string;
}

export interface LionServerOptions extends LionMcpOptions {
  /** Per-tenant fair concurrency & queue admission control options. */
  readonly admission?: FairSemaphore | FairSemaphoreOptions;
  /** Explicitly opt in to running without authentication on a non-loopback host (default false: fail-closed). */
  readonly allowInsecureNoAuth?: boolean;
  /** Optional scoped, tenant-bound SHA-256 API key registry. */
  readonly apiKeys?: ApiKeyRegistry;
  /** Compact tenant journals before hibernating when `multiTenant: true` (default true). */
  readonly compactOnHibernate?: boolean;
  /** Optional exact allowed browser CORS origins (never "*"). Omit to disallow cross-origin browser requests. */
  readonly corsOrigins?: readonly string[];
  readonly host?: string;
  /** Idle timeout in ms before background hibernation when `multiTenant: true` (default 60_000). */
  readonly idleTimeoutMs?: number;
  /** Maximum active tenants in memory when `multiTenant: true` (default 128). */
  readonly maxActiveTenants?: number;
  /** Maximum HTTP request body size in bytes before returning 413 (default 64 MiB). */
  readonly maxBodyBytes?: number;
  /** Enable multi-tenant actor routing under `/v1/tenants/:id/...`. */
  readonly multiTenant?: boolean;
  /** Shared `ObjectStore` backing multi-tenant actors (defaults to `MemoryObjectStore`). */
  readonly objectStore?: ObjectStore;
  /** Anti-entropy gossip interval in ms when `peers` is non-empty (default 5000). */
  readonly peerSyncMs?: number;
  /** Peer Lion server URLs to periodically anti-entropy sync via Prolly Merkle diff. */
  readonly peers?: readonly string[];
  readonly port?: number;
  /** Optional pre-configured durable `ProjectionManager` instance. */
  readonly projectionManager?: ProjectionManager;
  /** Optional dedicated `ObjectStore` for durable projection state and materialized entity exports. */
  readonly projectionObjectStore?: ObjectStore;
  /** Opt-in watermark-gated durable reactive projections exposed under `/v1/projections` and `/v1/projections/:name/dead-letters`. */
  readonly projections?: readonly ProjectionConfig[];
  /** Optional background tick interval in ms for durable projections (opt-in; omit or <= 0 to tick manually). */
  readonly projectionTickMs?: number;
  /** Optional background WAL sync interval in ms when `replica: true`. */
  readonly replicaSyncMs?: number;
  /** Optional pre-configured `TenantHost` instance. */
  readonly tenantHost?: TenantHost;
}

export interface RunningLionServer {
  readonly close: () => Promise<void>;
  readonly port: number;
  readonly projections?: ProjectionManager;
  readonly semaphore: FairSemaphore;
  readonly session: LionRuntimeSession;
  readonly tenantHost?: TenantHost;
  readonly url: string;
}

const DIGITS_ONLY_RE = /^\d+$/;

const TENANT_ROUTE_PREFIX = "/v1/tenants/";

const THREAD_ROUTE_PREFIX = "/v1/threads/";

const COMMIT_RECEIPT_PREFIX = "/v1/commits/";

const SECURITY_HEADERS = {
  "cache-control": "no-store",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
} as const;

const TENANT_OR_THREAD_PREFIXES = [TENANT_ROUTE_PREFIX, THREAD_ROUTE_PREFIX];

const headerString = (
  req: http.IncomingMessage,
  name: string
): string | undefined => {
  const raw = req.headers[name.toLowerCase()];
  if (typeof raw === "string" && raw.trim() !== "") {
    return raw.trim();
  }
  return undefined;
};

const sendJson = (
  res: http.ServerResponse,
  status: number,
  body: unknown,
  requestId: string,
  extraHeaders?: Readonly<Record<string, string>>
): void => {
  const payload = stringifyWire(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...(extraHeaders ?? {}),
    "content-type": "application/json; charset=utf-8",
    "x-request-id": requestId,
  });
  res.end(payload);
};

const sendError = (
  res: http.ServerResponse,
  requestId: string,
  options: {
    readonly code: ErrorCode;
    readonly details?: Readonly<Record<string, unknown>>;
    readonly message: string;
    readonly retryAfterMs?: number;
    readonly retryable?: boolean;
    readonly tag?: string;
  }
): void => {
  const __d0 = toErrorBody({ ...options, requestId });
  const body = __d0.body;
  const retryAfterSeconds = __d0.retryAfterSeconds;
  const status = __d0.status;
  sendJson(
    res,
    status,
    body,
    requestId,
    retryAfterSeconds === undefined
      ? undefined
      : { "retry-after": String(retryAfterSeconds) }
  );
};

const handleEffect = async <A>(
  res: http.ServerResponse,
  ctx: RequestContext,
  effect: Effect.Effect<A, unknown>,
  successStatus = 200
): Promise<void> => {
  const exit = await Effect.runPromiseExit(effect);
  if (Exit.isSuccess(exit)) {
    sendJson(res, successStatus, exit.value, ctx.requestId);
    return;
  }
  const __d1 = extractErrorInfo(exit.cause);
  const message = __d1.message;
  const tag = __d1.tag;
  return sendError(res, ctx.requestId, {
    code: mapTagToErrorCode(tag),
    message,
    tag,
  });
};

const handleWatchRoute = async (
  session: LionRuntimeSession,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<void> => {
  const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
    readonly branch?: string;
    readonly query: unknown;
  };
  const target = session.resolveReadable(body.branch);
  if (target === undefined) {
    sendError(res, ctx.requestId, {
      code: "not_found",
      message: `Unknown branch "${body.branch}".`,
      tag: "NotFoundError",
    });
    return;
  }
  const decodedQuery = await Effect.runPromise(decodeWire(body.query));
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "cache-control": "no-cache",
    connection: "keep-alive",
    "content-type": "text/event-stream; charset=utf-8",
    "x-request-id": ctx.requestId,
  });
  const lastId = headerString(req, "last-event-id")?.trim();
  const lastRev =
    lastId && DIGITS_ONLY_RE.test(lastId) ? Number(lastId) : undefined;
  const sendEvent = (event: string, data: unknown, rev?: number) => {
    return res.write(
      `${rev === undefined ? "" : `id: ${rev}\n`}event: ${event}\ndata: ${stringifyWire(data)}\n\n`
    );
  };
  const exit = await Effect.runPromiseExit(
    watch(decodedQuery, session.environment, target.database, (w) => {
      return sendEvent(
        "delta",
        {
          added: w.added,
          answers: w.answers,
          removed: w.removed,
          revision: target.revision,
        },
        target.revision
      );
    })
  );
  if (Exit.isFailure(exit)) {
    const __d2 = extractErrorInfo(exit.cause);
    const message = __d2.message;
    const tag = __d2.tag;
    sendEvent("error", { error: message, tag });
    res.end();
    return;
  }
  const __d3 = exit.value;
  const answers = __d3.answers;
  const stop = __d3.stop;
  const resumeFields =
    lastRev === undefined
      ? {}
      : {
          missedRevisions: Math.max(0, target.revision - lastRev),
          resumedFromRevision: lastRev,
        };
  sendEvent(
    "initial",
    { answers, ...resumeFields, revision: target.revision },
    target.revision
  );
  req.on("close", () => {
    return stop();
  });
  return;
};

const parseBoolParam = (raw: string | null): boolean | undefined => {
  if (raw === "true") {
    return true;
  }
  if (raw === "false") {
    return false;
  }
  return undefined;
};

const handleOntologyGetRoute = async (
  session: LionRuntimeSession,
  url: URL,
  branch: string | undefined,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  switch (url.pathname) {
    case "/v1/ontology/fks": {
      const includeInferred = parseBoolParam(
        url.searchParams.get("includeInferred")
      );
      await handleEffect(
        res,
        ctx,
        session.discoverForeignKeys({
          ...(branch === undefined ? {} : { branch }),
          ...(includeInferred === undefined ? {} : { includeInferred }),
        })
      );
      return true;
    }
    case "/v1/ontology/join-path": {
      const from = url.searchParams.get("from") ?? "";
      const to = url.searchParams.get("to") ?? "";
      await handleEffect(res, ctx, session.findJoinPath(from, to, branch));
      return true;
    }
    case "/v1/ontology/ossie": {
      const modelName = url.searchParams.get("modelName") ?? undefined;
      const includeInferredFks = parseBoolParam(
        url.searchParams.get("includeInferred")
      );
      await handleEffect(
        res,
        ctx,
        session.exportOssie({
          ...(branch === undefined ? {} : { branch }),
          ...(includeInferredFks === undefined ? {} : { includeInferredFks }),
          ...(modelName === undefined ? {} : { modelName }),
        })
      );
      return true;
    }
    default:
      return false;
  }
};

const handleCommitReceiptRoute = async (
  session: LionRuntimeSession,
  pathname: string,
  branch: string | undefined,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  if (!pathname.startsWith(COMMIT_RECEIPT_PREFIX)) {
    return false;
  }
  const key = decodeURIComponent(pathname.slice(COMMIT_RECEIPT_PREFIX.length));
  const exit = await Effect.runPromiseExit(
    session.getCommitReceipt(key, branch)
  );
  if (Exit.isFailure(exit)) {
    const __d4 = extractErrorInfo(exit.cause);
    const message = __d4.message;
    const tag = __d4.tag;
    sendError(res, ctx.requestId, {
      code: mapTagToErrorCode(tag),
      message,
      tag,
    });
    return true;
  }
  if (exit.value === undefined) {
    sendError(res, ctx.requestId, {
      code: "not_found",
      details: { found: false, idempotencyKey: key },
      message: `No commit receipt found for idempotency key "${key}".`,
      tag: "NotFoundError",
    });
    return true;
  }
  sendJson(res, 200, exit.value, ctx.requestId);
  return true;
};

const handleGetRoute = async (
  session: LionRuntimeSession,
  url: URL,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  const branch = url.searchParams.get("branch") ?? undefined;
  if (url.pathname.startsWith("/v1/ontology/")) {
    return handleOntologyGetRoute(session, url, branch, res, ctx);
  }
  switch (url.pathname) {
    case "/health":
      sendJson(
        res,
        200,
        { mode: session.mode, ok: true, revision: session.revision },
        ctx.requestId
      );
      return true;
    case "/v1/inspect":
      await handleEffect(res, ctx, session.inspect(branch));
      return true;
    case "/v1/schema": {
      const rawMode = url.searchParams.get("mode");
      const mode =
        rawMode === "full" || rawMode === "query" || rawMode === "mutation"
          ? rawMode
          : undefined;
      const strictCalls = parseBoolParam(url.searchParams.get("strict"));
      await handleEffect(
        res,
        ctx,
        session.programSchema({
          ...(branch === undefined ? {} : { branch }),
          ...(mode === undefined ? {} : { mode }),
          ...(strictCalls === undefined ? {} : { strictCalls }),
        })
      );
      return true;
    }
    case "/v1/calm":
      await handleEffect(res, ctx, session.calm(branch));
      return true;
    case "/v1/merkle":
      await handleEffect(res, ctx, session.merkle(branch));
      return true;
    case "/v1/quorum/status":
      await handleEffect(res, ctx, session.quorumStatus());
      return true;
    case "/v1/delta": {
      const relParam = url.searchParams.get("relations");
      const relations =
        relParam === null || relParam.trim() === ""
          ? undefined
          : relParam
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean);
      await handleEffect(res, ctx, session.extractDelta(relations, branch));
      return true;
    }
    default:
      return handleCommitReceiptRoute(session, url.pathname, branch, res, ctx);
  }
};

const handleQuorumPostRoute = async (
  session: LionRuntimeSession,
  pathname: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  switch (pathname) {
    case "/v1/quorum/elect":
      await handleEffect(res, ctx, session.quorumElect());
      return true;
    case "/v1/quorum/replicate":
      await handleEffect(res, ctx, session.quorumReplicate());
      return true;
    case "/v1/quorum/vote": {
      const body = JSON.parse(
        await readBody(req, ctx.maxBodyBytes)
      ) as VoteRequest;
      await handleEffect(res, ctx, session.quorumHandleVote(body));
      return true;
    }
    case "/v1/quorum/append": {
      const body = JSON.parse(
        await readBody(req, ctx.maxBodyBytes)
      ) as AppendEntriesRequest;
      await handleEffect(res, ctx, session.quorumHandleAppend(body));
      return true;
    }
    case "/v1/quorum/snapshot": {
      const body = JSON.parse(
        await readBody(req, ctx.maxBodyBytes)
      ) as InstallSnapshotRequest;
      await handleEffect(res, ctx, session.quorumHandleSnapshot(body));
      return true;
    }
    case "/v1/quorum/compact": {
      const body = await readOptionalJson(req, ctx.maxBodyBytes);
      const upToIndex =
        typeof body.upToIndex === "number" ? body.upToIndex : undefined;
      await handleEffect(res, ctx, session.quorumCompact(upToIndex));
      return true;
    }
    default:
      return false;
  }
};

const handleOntologyPostRoute = async (
  session: LionRuntimeSession,
  pathname: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  switch (pathname) {
    case "/v1/ontology/search": {
      const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly limit?: number;
        readonly query: string;
        readonly seenRelations?: readonly string[];
      };
      await handleEffect(
        res,
        ctx,
        session.searchOntology(body.query ?? "", {
          ...(body.branch === undefined ? {} : { branch: body.branch }),
          ...(body.limit === undefined ? {} : { limit: body.limit }),
          ...(body.seenRelations === undefined
            ? {}
            : { seenRelations: body.seenRelations }),
        })
      );
      return true;
    }
    case "/v1/ontology/answerable": {
      const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly concepts?: readonly string[];
        readonly question?: string;
      };
      const input = Array.isArray(body.concepts)
        ? body.concepts
        : (body.question ?? "");
      await handleEffect(res, ctx, session.checkAnswerable(input, body.branch));
      return true;
    }
    case "/v1/ontology/ossie/import": {
      const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly "mapping.yaml"?: string;
        readonly mappingYaml?: string;
        readonly "ontology.yaml"?: string;
        readonly ontologyYaml?: string;
        readonly "semantic_model.yaml"?: string;
        readonly semanticModelYaml?: string;
      };
      await handleEffect(res, ctx, session.importOssie(body, body.branch));
      return true;
    }
    default:
      return false;
  }
};

const handleEvalPostRoute = async (
  session: LionRuntimeSession,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
    readonly allowFallback?: boolean;
    readonly branch?: string;
    readonly consistency?: ReadConsistency;
    readonly maxStalenessMs?: number;
    readonly minRevision?: number;
    readonly program: unknown;
  };
  await handleEffect(
    res,
    ctx,
    session.evalReadOnly(body.program, body.branch, {
      ...(body.allowFallback === undefined
        ? {}
        : { allowFallback: body.allowFallback }),
      ...(body.consistency === undefined
        ? {}
        : { consistency: body.consistency }),
      ...(body.maxStalenessMs === undefined
        ? {}
        : { maxStalenessMs: body.maxStalenessMs }),
      ...(body.minRevision === undefined
        ? {}
        : { minRevision: body.minRevision }),
    })
  );
  return true;
};

const handleCompactPostRoute = async (
  session: LionRuntimeSession,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  const body = await readOptionalJson(req, ctx.maxBodyBytes);
  const gcArg: boolean | GcOptions =
    body.gc === true
      ? {
          ...(typeof body.dryRun === "boolean" ? { dryRun: body.dryRun } : {}),
          graceMs:
            typeof body.graceMs === "number"
              ? body.graceMs
              : DEFAULT_GC_GRACE_MS,
          orphanGraceMs:
            typeof body.orphanGraceMs === "number"
              ? body.orphanGraceMs
              : DEFAULT_GC_ORPHAN_GRACE_MS,
        }
      : false;
  await handleEffect(res, ctx, session.compact(gcArg));
  return true;
};

const handleCommitPostRoute = async (
  session: LionRuntimeSession,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
    readonly branch?: string;
    readonly expectedRevision?: number;
    readonly idempotencyKey?: string;
    readonly meta?: Readonly<Record<string, unknown>>;
    readonly program: unknown;
  };
  const idempotencyKey =
    body.idempotencyKey ?? headerString(req, "idempotency-key");
  await handleEffect(
    res,
    ctx,
    session.commit(body.program, {
      ...(body.branch === undefined ? {} : { branch: body.branch }),
      ...(body.expectedRevision === undefined
        ? {}
        : { expectedRevision: body.expectedRevision }),
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(body.meta === undefined ? {} : { meta: body.meta }),
    })
  );
  return true;
};

const handlePostRoute = async (
  session: LionRuntimeSession,
  pathname: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  if (pathname.startsWith("/v1/quorum/")) {
    return handleQuorumPostRoute(session, pathname, req, res, ctx);
  }
  if (pathname.startsWith("/v1/ontology/")) {
    return handleOntologyPostRoute(session, pathname, req, res, ctx);
  }
  switch (pathname) {
    case "/v1/check": {
      const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
        readonly applyFixes?: boolean;
        readonly program: unknown;
      };
      await handleEffect(
        res,
        ctx,
        session.check(body.program, body.applyFixes === true)
      );
      return true;
    }
    case "/v1/eval":
      return handleEvalPostRoute(session, req, res, ctx);
    case "/v1/commit":
      return handleCommitPostRoute(session, req, res, ctx);
    case "/v1/preview-acts": {
      const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly program: unknown;
        readonly wantRelation?: string;
      };
      await handleEffect(
        res,
        ctx,
        session.previewActs(body.program, {
          ...(body.branch === undefined ? {} : { branch: body.branch }),
          ...(body.wantRelation === undefined
            ? {}
            : { wantRelation: body.wantRelation }),
        })
      );
      return true;
    }
    case "/v1/branches": {
      const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
        readonly action: "fork" | "list" | "merge" | "delete";
        readonly name?: string;
        readonly requireBaseRevision?: boolean;
      };
      await handleEffect(res, ctx, session.manageBranch(body));
      return true;
    }
    case "/v1/delta": {
      const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly delta: MonotonicDelta;
      };
      await handleEffect(res, ctx, session.mergeDelta(body.delta, body.branch));
      return true;
    }
    case "/v1/sync":
      await handleEffect(res, ctx, session.syncReplica());
      return true;
    case "/v1/prolly/blocks": {
      const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly hashes: readonly string[];
      };
      await handleEffect(
        res,
        ctx,
        session.getProllyBlocks(body.hashes ?? [], body.branch)
      );
      return true;
    }
    case "/v1/prolly/diff": {
      const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly peerBranch?: string;
        readonly peerUrl?: string;
        readonly targetBranch?: string;
      };
      await handleEffect(res, ctx, session.diffProlly(body));
      return true;
    }
    case "/v1/sync/prolly": {
      const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
        readonly blocks?: Readonly<Record<string, ProllyNode>>;
        readonly branch?: string;
        readonly peerUrl?: string;
        readonly remoteRoot?: ProllyRoot;
      };
      await handleEffect(res, ctx, session.syncProllyFromPeer(body));
      return true;
    }
    case "/v1/compact":
      return handleCompactPostRoute(session, req, res, ctx);
    case "/v1/clone":
      await handleEffect(
        res,
        ctx,
        session.cloneStore(
          (
            JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
              readonly prefix: string;
            }
          ).prefix
        )
      );
      return true;
    case "/v1/watch":
      await handleWatchRoute(session, req, res, ctx);
      return true;
    case "/rex/callback":
      await handleEffect(
        res,
        ctx,
        session.commit(
          buildRexCallbackCommit(
            ctx.requestId,
            await readOptionalJson(req, ctx.maxBodyBytes)
          )
        )
      );
      return true;
    case "/v1/mcp": {
      const rpc = JSON.parse(
        await readBody(req, ctx.maxBodyBytes)
      ) as JsonRpcRequest;
      const response = await Effect.runPromise(handleMcpRequest(session, rpc));
      if (response === undefined) {
        res.writeHead(204, {
          ...SECURITY_HEADERS,
          "x-request-id": ctx.requestId,
        });
        res.end();
      } else {
        sendJson(res, 200, response, ctx.requestId);
      }
      return true;
    }
    default:
      return false;
  }
};

const handleAllocateThreadRoute = async (
  tenantHost: TenantHost,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<void> => {
  const body = JSON.parse(await readBody(req, ctx.maxBodyBytes)) as {
    readonly actor?: string;
    readonly forkState?: boolean;
    readonly instance?: string;
    readonly name?: string;
    readonly parentThreadId?: string;
  };
  if (typeof body.parentThreadId === "string") {
    const thread = await tenantHost.allocateChildThread({
      ...(body.forkState === undefined ? {} : { forkState: body.forkState }),
      ...(body.name === undefined ? {} : { name: body.name }),
      parentThreadId: body.parentThreadId,
    });
    sendJson(res, 201, thread, ctx.requestId);
    return;
  }
  if (typeof body.instance !== "string" || body.instance === "") {
    sendError(res, ctx.requestId, {
      code: "bad_request",
      message: "Allocating a root thread requires a non-empty `instance`.",
      tag: "BadRequestError",
    });
    return;
  }
  const thread = await tenantHost.allocateRootThread({
    ...(body.actor === undefined ? {} : { actor: body.actor }),
    instance: body.instance,
    ...(body.name === undefined ? {} : { name: body.name }),
  });
  return sendJson(res, 201, thread, ctx.requestId);
};

const handleThreadActionRoute = async (
  tenantHost: TenantHost,
  method: string,
  threadId: string,
  subPath: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  if (method === "GET" && subPath === "/lineage") {
    sendJson(
      res,
      200,
      await tenantHost.getThreadLineage(threadId),
      ctx.requestId
    );
    return true;
  }
  if (method !== "POST" || subPath !== "/merge") {
    return false;
  }
  const body = await readOptionalJson(req, ctx.maxBodyBytes);
  const idempotencyKey =
    typeof body.idempotencyKey === "string"
      ? body.idempotencyKey
      : headerString(req, "idempotency-key");
  const requireBaseRevision =
    typeof body.requireBaseRevision === "boolean"
      ? body.requireBaseRevision
      : undefined;
  sendJson(
    res,
    200,
    await tenantHost.mergeChildThread(threadId, {
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(requireBaseRevision === undefined ? {} : { requireBaseRevision }),
    }),
    ctx.requestId
  );
  return true;
};

const handleThreadRoute = async (
  tenantHost: TenantHost,
  method: string,
  url: URL,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  if (method === "GET" && url.pathname === "/v1/threads") {
    const actor = url.searchParams.get("actor") ?? undefined;
    const instance = url.searchParams.get("instance") ?? undefined;
    const threads = await tenantHost.listThreads({
      ...(actor === undefined ? {} : { actor }),
      ...(instance === undefined ? {} : { instance }),
    });
    sendJson(res, 200, { threads }, ctx.requestId);
    return true;
  }
  if (method === "POST" && url.pathname === "/v1/threads") {
    await handleAllocateThreadRoute(tenantHost, req, res, ctx);
    return true;
  }
  if (!url.pathname.startsWith(THREAD_ROUTE_PREFIX)) {
    return false;
  }
  const rest = url.pathname.slice(THREAD_ROUTE_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) {
    return false;
  }
  return handleThreadActionRoute(
    tenantHost,
    method,
    decodeURIComponent(rest.slice(0, slash)),
    rest.slice(slash),
    req,
    res,
    ctx
  );
};

const handleTenantRoute = async (
  tenantHost: TenantHost,
  method: string,
  url: URL,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  if (await handleThreadRoute(tenantHost, method, url, req, res, ctx)) {
    return true;
  }
  if (method === "GET" && url.pathname === "/v1/tenants") {
    sendJson(res, 200, await tenantHost.listTenants(), ctx.requestId);
    return true;
  }
  if (!url.pathname.startsWith(TENANT_ROUTE_PREFIX)) {
    return false;
  }
  const rest = url.pathname.slice(TENANT_ROUTE_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) {
    sendError(res, ctx.requestId, {
      code: "bad_request",
      message: "Expected /v1/tenants/<tenantId>/<route>.",
      tag: "BadRequestError",
    });
    return true;
  }
  const tenantId = decodeURIComponent(rest.slice(0, slash));
  const subPath = rest.slice(slash);
  if (method === "POST" && subPath === "/hibernate") {
    sendJson(res, 200, await tenantHost.hibernate(tenantId), ctx.requestId);
    return true;
  }
  return await tenantHost.withTenant(tenantId, async (tenantSession) => {
    const subUrl = new URL(`${subPath}${url.search}`, url.origin);
    if (method === "GET") {
      return await handleGetRoute(tenantSession, subUrl, res, ctx);
    }
    if (method === "POST") {
      return await handlePostRoute(
        tenantSession,
        subUrl.pathname,
        req,
        res,
        ctx
      );
    }
    return false;
  });
};

const buildTenantHost = (
  options: LionServerOptions
): TenantHost | undefined => {
  if (options.tenantHost !== undefined) {
    return options.tenantHost;
  }
  if (!options.multiTenant) {
    return undefined;
  }
  return new TenantHost({
    ...(options.compactOnHibernate === undefined
      ? {}
      : { compactOnHibernate: options.compactOnHibernate }),
    ...(options.environment === undefined
      ? {}
      : { environment: options.environment }),
    ...(options.idleTimeoutMs === undefined
      ? {}
      : { idleTimeoutMs: options.idleTimeoutMs }),
    ...(options.limits === undefined ? {} : { limits: options.limits }),
    ...(options.maxActiveTenants === undefined
      ? {}
      : { maxActiveTenants: options.maxActiveTenants }),
    objectStore:
      options.objectStore ??
      options.objectStoreJournal?.objectStore ??
      new MemoryObjectStore(),
    ...(options.permissions === undefined
      ? {}
      : { permissions: options.permissions }),
  });
};

const startPeriodicTask = (
  intervalMs: number,
  run: () => Promise<unknown>
): ReturnType<typeof setInterval> => {
  let busy = false;
  const timer = setInterval(() => {
    if (busy) {
      return;
    }
    busy = true;
    return run().finally(() => {
      busy = false;
    });
  }, intervalMs);
  timer.unref();
  return timer;
};

const extractTenantFromPath = (pathname: string): string | undefined => {
  const prefix = TENANT_OR_THREAD_PREFIXES.find((p) => pathname.startsWith(p));
  if (prefix === undefined) {
    return undefined;
  }
  const rest = pathname.slice(prefix.length);
  const slash = rest.indexOf("/");
  return slash > 0 ? decodeURIComponent(rest.slice(0, slash)) : undefined;
};

const stripTenantPrefix = (pathname: string): string => {
  if (!pathname.startsWith(TENANT_ROUTE_PREFIX)) {
    return pathname;
  }
  const rest = pathname.slice(TENANT_ROUTE_PREFIX.length);
  const slash = rest.indexOf("/");
  return slash > 0 ? rest.slice(slash) : pathname;
};

const requiredScopeForRequest = (
  method: string,
  pathname: string
): ApiKeyScope => {
  const sub = stripTenantPrefix(pathname);
  if (
    sub === "/v1/compact" ||
    sub === "/v1/clone" ||
    sub === "/hibernate" ||
    sub.startsWith("/v1/quorum/")
  ) {
    return "admin";
  }
  if (
    method === "GET" ||
    sub === "/v1/eval" ||
    sub === "/v1/check" ||
    sub === "/v1/watch" ||
    sub === "/v1/preview-acts" ||
    sub === "/v1/prolly/blocks" ||
    sub === "/v1/prolly/diff" ||
    sub === "/v1/ontology/search" ||
    sub === "/v1/ontology/answerable"
  ) {
    return "read";
  }
  return "write";
};

const extractBearerToken = (req: http.IncomingMessage): string | undefined => {
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) {
    return undefined;
  }
  return header.slice("Bearer ".length);
};

const authorizeRequest = (
  req: http.IncomingMessage,
  method: string,
  pathname: string,
  options: LionServerOptions
):
  | { readonly ok: true }
  | {
      readonly code: "unauthorized" | "forbidden";
      readonly message: string;
      readonly ok: false;
    } => {
  if (pathname === "/health") {
    return { ok: true };
  }
  const token = extractBearerToken(req);
  if (options.apiKeys !== undefined) {
    const tenantId = extractTenantFromPath(pathname);
    const scope = requiredScopeForRequest(method, pathname);
    const checked = options.apiKeys.authenticate(token, scope, tenantId);
    if (!checked.ok) {
      return { code: checked.code, message: checked.reason, ok: false };
    }
    if (
      tenantId === undefined &&
      checked.record.tenants !== undefined &&
      (pathname === "/v1/threads" || pathname === "/v1/tenants")
    ) {
      return {
        code: "forbidden",
        message: `Tenant-restricted API key "${checked.record.id}" cannot access cluster route "${pathname}".`,
        ok: false,
      };
    }
    return { ok: true };
  }
  if (options.authToken === undefined) {
    return { ok: true };
  }
  if (token === undefined) {
    return {
      code: "unauthorized",
      message: "Missing or invalid bearer token.",
      ok: false,
    };
  }
  const provided = Buffer.from(token, "utf8");
  const expected = Buffer.from(options.authToken, "utf8");
  if (
    provided.length === expected.length &&
    timingSafeEqual(provided, expected)
  ) {
    return { ok: true };
  }
  return {
    code: "unauthorized",
    message: "Missing or invalid bearer token.",
    ok: false,
  };
};

const setupBackgroundTimers = (
  options: LionServerOptions,
  session: LionRuntimeSession,
  tenantHost: TenantHost | undefined,
  projections: ProjectionManager | undefined
): ReturnType<typeof setInterval>[] => {
  const timers: ReturnType<typeof setInterval>[] = [] as ReturnType<
    typeof setInterval
  >[];
  if (
    options.replica &&
    options.replicaSyncMs !== undefined &&
    options.replicaSyncMs > 0
  ) {
    timers.push(
      startPeriodicTask(options.replicaSyncMs, () =>
        Effect.runPromise(session.syncReplica())
      )
    );
  }
  if (tenantHost !== undefined && tenantHost.idleTimeoutMs > 0) {
    const checkInterval = Math.min(
      30_000,
      Math.max(100, Math.floor(tenantHost.idleTimeoutMs / 2))
    );
    timers.push(
      startPeriodicTask(checkInterval, () => tenantHost.hibernateIdle())
    );
  }
  if (
    projections !== undefined &&
    options.projectionTickMs !== undefined &&
    options.projectionTickMs > 0
  ) {
    timers.push(
      startPeriodicTask(options.projectionTickMs, () => projections.tick())
    );
  }
  const peers = options.peers ?? [];
  const peerSyncMs = options.peerSyncMs ?? 5000;
  if (!options.replica && peers.length > 0 && peerSyncMs > 0) {
    timers.push(
      startPeriodicTask(peerSyncMs, async () => {
        for (const peerUrl of peers) {
          await Effect.runPromiseExit(session.syncProllyFromPeer({ peerUrl }));
        }
      })
    );
  }
  return timers;
};

const dispatchAuthenticatedRequest = async (params: {
  readonly ctx: RequestContext;
  readonly method: string;
  readonly projections: ProjectionManager | undefined;
  readonly req: http.IncomingMessage;
  readonly res: http.ServerResponse;
  readonly session: LionRuntimeSession;
  readonly tenantHost: TenantHost | undefined;
  readonly url: URL;
}): Promise<void> => {
  const __d5 = params;
  const ctx = __d5.ctx;
  const method = __d5.method;
  const projections = __d5.projections;
  const req = __d5.req;
  const res = __d5.res;
  const session = __d5.session;
  const tenantHost = __d5.tenantHost;
  const url = __d5.url;
  if (
    tenantHost !== undefined &&
    (await handleTenantRoute(tenantHost, method, url, req, res, ctx))
  ) {
    return;
  }
  if (
    await handleProjectionRoute(
      projections,
      method,
      url.pathname,
      req,
      res,
      ctx
    )
  ) {
    return;
  }
  if (method === "GET" && (await handleGetRoute(session, url, res, ctx))) {
    return;
  }
  if (
    method === "POST" &&
    (await handlePostRoute(session, url.pathname, req, res, ctx))
  ) {
    return;
  }
  return sendError(res, ctx.requestId, {
    code: "not_found",
    message: `Route not found: ${method} ${url.pathname}`,
  });
};

const sendCaughtError = (
  res: http.ServerResponse,
  requestId: string,
  error: unknown
): void => {
  if (error instanceof ApiError) {
    sendError(res, requestId, {
      code: error.code,
      details: error.details,
      message: error.message,
      ...(error.retryAfterMs === undefined
        ? {}
        : { retryAfterMs: error.retryAfterMs }),
      retryable: error.retryable,
      tag: error.tag,
    });
    return;
  }
  sendError(res, requestId, {
    code: "bad_request",
    message: error instanceof Error ? error.message : String(error),
    tag: "BadRequestError",
  });
};

export const startLionServer = async (
  options: LionServerOptions = {}
): Promise<RunningLionServer> => {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4100;
  const maxBodyBytes = Math.max(
    1,
    Math.floor(options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES)
  );
  if (
    !isLoopbackHost(host) &&
    options.authToken === undefined &&
    options.apiKeys === undefined &&
    options.allowInsecureNoAuth !== true
  ) {
    throw new Error(
      `Refusing to bind unauthenticated Lion server to non-loopback host "${host}". Configure authToken or apiKeys, or set allowInsecureNoAuth: true.`
    );
  }
  const semaphore =
    options.admission instanceof FairSemaphore
      ? options.admission
      : new FairSemaphore(options.admission);
  const session = await Effect.runPromise(LionRuntimeSession.create(options));
  const tenantHost = buildTenantHost(options);
  const projections = await buildProjectionManager(options, session);
  const timers = setupBackgroundTimers(
    options,
    session,
    tenantHost,
    projections
  );
  let boundPort: number = port;
  const server = http.createServer(async (req, res) => {
    const requestId = headerString(req, "x-request-id") ?? randomUUID();
    const ctx: RequestContext = { maxBodyBytes, requestId };
    let releasePermit: (() => void) | undefined;
    try {
      const originHeader = headerString(req, "origin");
      const hostHeader = headerString(req, "host") ?? "";
      const fetchSiteHeader = headerString(req, "sec-fetch-site") ?? "";
      const corsAllowed =
        originHeader !== undefined &&
        isAllowedCorsOrigin(originHeader, options.corsOrigins ?? []);
      if (isLoopbackHost(host)) {
        const verdict = classifyLoopbackHttpAdmission(
          isExactLoopbackHostHeader(hostHeader, boundPort),
          isCrossSiteFetchMetadata(fetchSiteHeader),
          originHeader !== undefined,
          originHeader !== undefined &&
            isSameLoopbackOrigin(originHeader, boundPort),
          corsAllowed,
          false,
          true
        );
        if (verdict === "reject_host_421") {
          sendError(res, requestId, {
            code: "misdirected_request",
            message: "Rejected untrusted Host header on loopback Lion server.",
          });
          return;
        }
        if (
          verdict === "reject_cross_site_403" ||
          verdict === "reject_origin_403"
        ) {
          sendError(res, requestId, {
            code: "forbidden",
            message:
              "Rejected cross-site or cross-origin browser request on loopback Lion server.",
          });
          return;
        }
      }
      if (corsAllowed && originHeader !== undefined) {
        res.setHeader("access-control-allow-origin", originHeader);
        res.setHeader(
          "access-control-allow-headers",
          "authorization, content-type, idempotency-key, x-request-id"
        );
        res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
        res.setHeader(
          "access-control-expose-headers",
          "retry-after, x-request-id"
        );
        res.setHeader("vary", "Origin");
      }
      const url = new URL(req.url ?? "/", `http://${host}`);
      const method = req.method ?? "GET";
      if (method === "OPTIONS") {
        res.writeHead(204, { ...SECURITY_HEADERS, "x-request-id": requestId });
        res.end();
        return;
      }
      const auth = authorizeRequest(req, method, url.pathname, options);
      if (!auth.ok) {
        sendError(res, requestId, { code: auth.code, message: auth.message });
        return;
      }
      if (url.pathname !== "/health") {
        const tenantKey = extractTenantFromPath(url.pathname) ?? "default";
        releasePermit = await semaphore.acquire(tenantKey);
      }
      await dispatchAuthenticatedRequest({
        ctx,
        method,
        projections,
        req,
        res,
        session,
        tenantHost,
        url,
      });
    } catch (error) {
      sendCaughtError(res, requestId, error);
    } finally {
      releasePermit?.();
    }
  });
  server.headersTimeout = LOOPBACK_HTTP_HEADERS_TIMEOUT_MS;
  server.requestTimeout = LOOPBACK_HTTP_REQUEST_TIMEOUT_MS;
  server.keepAliveTimeout = LOOPBACK_HTTP_KEEPALIVE_TIMEOUT_MS;
  server.maxConnections = LOOPBACK_HTTP_MAX_CONNECTIONS;
  await listenHttpServer(server, port, host);
  const addr = server.address();
  const actualPort =
    typeof addr === "object" && addr !== null ? addr.port : port;
  boundPort = actualPort;
  return {
    close: async () => {
      for (const timer of timers) {
        clearInterval(timer);
      }
      if (tenantHost !== undefined) {
        await tenantHost.close();
      }
      server.closeAllConnections();
      return await new Promise<void>((resolve, reject) => {
        return server.close((err) => (err ? reject(err) : resolve()));
      });
    },
    port: actualPort,
    ...(projections === undefined ? {} : { projections }),
    semaphore,
    session,
    ...(tenantHost === undefined ? {} : { tenantHost }),
    url: `http://${host}:${actualPort}`,
  };
};

const buildProjectionManager = async (
  options: LionServerOptions,
  session: LionRuntimeSession
): Promise<ProjectionManager | undefined> => {
  if (options.projectionManager !== undefined) {
    return options.projectionManager;
  }
  if (options.projections === undefined || options.projections.length === 0) {
    return undefined;
  }
  const backingStore = options.projectionObjectStore ?? options.objectStore;
  return await createProjectionManager({
    ...(backingStore === undefined ? {} : { objectStore: backingStore }),
    projections: options.projections,
    source: createSessionProjectionSource(session),
  });
};

const handleProjectionRoute = async (
  projections: ProjectionManager | undefined,
  method: string,
  pathname: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  if (
    pathname !== "/v1/projections" &&
    !pathname.startsWith("/v1/projections/")
  ) {
    return false;
  }
  const dispatched = await dispatchProjectionHttpRequest(
    projections,
    method,
    pathname,
    () => readOptionalJson(req, ctx.maxBodyBytes)
  );
  if (dispatched === undefined) {
    return false;
  }
  if (dispatched.errorCode !== undefined) {
    const errBody = dispatched.body as { readonly message?: string };
    sendError(res, ctx.requestId, {
      code: dispatched.errorCode,
      message:
        errBody.message ??
        "Projection route failed for /v1/projections (dead-letters/control).",
    });
    return true;
  }
  sendJson(res, dispatched.status, dispatched.body, ctx.requestId);
  return true;
};
