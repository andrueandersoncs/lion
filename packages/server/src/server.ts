/**
 * Embeddable HTTP + SSE + Streamable MCP + DIS + Projections server for Lion
 * (`@lionlang/server`). Pure `node:http` with zero external HTTP framework
 * dependencies, backed by `@lionlang/core` and `@lionlang/store`.
 */

import { randomUUID } from "node:crypto";
import http from "node:http";
import {
  type DistributedStore,
  MemoryObjectStore,
  type ObjectStore,
  openDistributedStore,
} from "@lionlang/store/browser";
import {
  DisHttpContext,
  tryHandleDisServerRequest,
} from "./distributed-http.ts";
import {
  applyLoopbackHttpTimeouts,
  classifyLoopbackHttpAdmission,
  DEFAULT_MAX_BODY_BYTES,
  isAllowedCorsOrigin,
  isCrossSiteFetchMetadata,
  isExactLoopbackHostHeader,
  isLoopbackHost,
  isSameLoopbackOrigin,
  listenHttpServer,
  readOptionalJson,
  timingSafeTokenEqual,
} from "./http-utils.ts";
import {
  createProjectionManager,
  type ProjectionManager,
} from "./projections.ts";
import {
  createSessionProjectionSource,
  tryHandleProjectionHttpRoute,
} from "./projections-http.ts";
import type { ProjectionConfig } from "./projections-selectors.ts";
import {
  handleGetRoute,
  handlePostRoute,
  headerString,
  type RequestContext,
  SECURITY_HEADERS,
  sendCaughtError,
  sendError,
  sendJson,
} from "./server-routes.ts";
import { type LionMcpOptions, LionRuntimeSession } from "./session.ts";

export interface LionServerOptions extends LionMcpOptions {
  /** Explicitly opt in to running without authentication on a non-loopback host (default false: fail-closed). */
  readonly allowInsecureNoAuth?: boolean;
  /** Optional exact allowed browser CORS origins (never "*"). Omit to disallow cross-origin browser requests. */
  readonly corsOrigins?: readonly string[];
  readonly host?: string;
  /** Maximum HTTP request body size in bytes before returning 413 (default 64 MiB). */
  readonly maxBodyBytes?: number;
  /** Anti-entropy gossip interval in ms when `peers` is non-empty (default 5000). */
  readonly peerSyncMs?: number;
  /** Peer Lion server URLs to periodically anti-entropy sync via `/v1/delta`. */
  readonly peers?: readonly string[];
  readonly port?: number;
  /** Optional pre-configured durable `ProjectionManager` instance. */
  readonly projectionManager?: ProjectionManager;
  /** Optional dedicated `ObjectStore` for durable projection state and materialized entity exports. */
  readonly projectionObjectStore?: ObjectStore;
  /** Opt-in watermark-gated durable reactive projections exposed under `/v1/projections`. */
  readonly projections?: readonly ProjectionConfig[];
  /** Optional background tick interval in ms for durable projections. */
  readonly projectionTickMs?: number;
  /** Optional background sync interval in ms when `replica: true`. */
  readonly replicaSyncMs?: number;
}

export interface RunningLionServer {
  readonly close: () => Promise<void>;
  readonly dis: DistributedStore;
  readonly disContext: DisHttpContext;
  readonly port: number;
  readonly projections?: ProjectionManager;
  readonly session: LionRuntimeSession;
  readonly url: string;
}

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
    run()
      .catch(() => undefined)
      .finally(() => {
        busy = false;
      });
  }, intervalMs);
  timer.unref();
  return timer;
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
  pathname: string,
  options: LionServerOptions
):
  | { readonly ok: true }
  | {
      readonly code: "unauthorized";
      readonly message: string;
      readonly ok: false;
    } => {
  if (pathname === "/health" || options.authToken === undefined) {
    return { ok: true };
  }
  const token = extractBearerToken(req);
  if (token !== undefined && timingSafeTokenEqual(options.authToken, token)) {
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
  projections: ProjectionManager | undefined
): ReturnType<typeof setInterval>[] => {
  const timers: ReturnType<typeof setInterval>[] = [];
  if (
    options.replica &&
    options.replicaSyncMs !== undefined &&
    options.replicaSyncMs > 0
  ) {
    timers.push(
      startPeriodicTask(options.replicaSyncMs, () => session.syncReplica())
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
          await session.syncFromPeer(peerUrl).catch(() => undefined);
        }
      })
    );
  }
  return timers;
};

const dispatchAuthenticatedRequest = async (params: {
  readonly ctx: RequestContext;
  readonly disCtx: DisHttpContext;
  readonly method: string;
  readonly projections: ProjectionManager | undefined;
  readonly req: http.IncomingMessage;
  readonly res: http.ServerResponse;
  readonly session: LionRuntimeSession;
  readonly url: URL;
}): Promise<void> => {
  const { ctx, disCtx, method, projections, req, res, session, url } = params;
  if (
    await tryHandleDisServerRequest({
      baseHeaders: { ...SECURITY_HEADERS, "x-request-id": ctx.requestId },
      ctx: disCtx,
      method,
      onError: (code, message) =>
        sendError(res, ctx.requestId, { code, message }),
      onJson: (status, body) => sendJson(res, status, body, ctx.requestId),
      readBodyJson: () => readOptionalJson(req, ctx.maxBodyBytes),
      req,
      res,
      session,
      url,
    })
  ) {
    return;
  }
  if (
    await tryHandleProjectionHttpRoute(
      projections,
      method,
      url.pathname,
      () => readOptionalJson(req, ctx.maxBodyBytes),
      (code, message) => sendError(res, ctx.requestId, { code, message }),
      (status, body) => sendJson(res, status, body, ctx.requestId)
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
  sendError(res, ctx.requestId, {
    code: "not_found",
    message: `Route not found: ${method} ${url.pathname}`,
  });
};

const buildProjectionManager = (
  options: LionServerOptions,
  session: LionRuntimeSession
): Promise<ProjectionManager | undefined> =>
  options.projectionManager === undefined
    ? options.projections?.length
      ? createProjectionManager({
          ...(options.projectionObjectStore === undefined
            ? {}
            : { objectStore: options.projectionObjectStore }),
          projections: options.projections,
          source: createSessionProjectionSource(session),
        })
      : Promise.resolve(undefined)
    : Promise.resolve(options.projectionManager);

/** Starts an embeddable HTTP + SSE + Streamable MCP + DIS + Projections Lion server. */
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
    options.allowInsecureNoAuth !== true
  ) {
    throw new Error(
      `Refusing to bind unauthenticated Lion server to non-loopback host "${host}". Configure authToken or set allowInsecureNoAuth: true.`
    );
  }
  const distributedStore =
    options.distributedStore ??
    openDistributedStore(options.objectStore ?? new MemoryObjectStore(), {
      ...(options.prefix === undefined ? {} : { prefix: options.prefix }),
    });
  const disCtx = new DisHttpContext(distributedStore);
  const session = await LionRuntimeSession.create({
    ...options,
    distributedStore,
  });
  const projections = await buildProjectionManager(options, session);
  const timers = setupBackgroundTimers(options, session, projections);
  let boundPort: number = port;

  const server = http.createServer(async (req, res) => {
    const requestId = headerString(req, "x-request-id") ?? randomUUID();
    const ctx: RequestContext = { maxBodyBytes, requestId };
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
          "authorization, content-type, idempotency-key, last-event-id, x-request-id"
        );
        res.setHeader(
          "access-control-allow-methods",
          "GET, POST, DELETE, OPTIONS"
        );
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
      const auth = authorizeRequest(req, url.pathname, options);
      if (!auth.ok) {
        sendError(res, requestId, { code: auth.code, message: auth.message });
        return;
      }
      await dispatchAuthenticatedRequest({
        ctx,
        disCtx,
        method,
        projections,
        req,
        res,
        session,
        url,
      });
    } catch (error) {
      sendCaughtError(res, requestId, error);
    }
  });

  applyLoopbackHttpTimeouts(server);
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
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
    dis: disCtx.store,
    disContext: disCtx,
    port: actualPort,
    ...(projections === undefined ? {} : { projections }),
    session,
    url: `http://${host}:${actualPort}`,
  };
};
