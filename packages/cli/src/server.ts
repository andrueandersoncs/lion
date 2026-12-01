/**
 * Embeddable HTTP + SSE + Streamable MCP server for Lion (`lion serve`).
 *
 * Zero external HTTP framework dependencies (pure `node:http`, works in both
 * Bun and Node). Supports durable object-store journals, SWMR read replicas,
 * CALM monotonicity analysis & peer-to-peer monotonic delta sync, compaction
 * & GC, zero-copy prefix cloning, and Merkle root inspection.
 *
 * Maps Lion's sandbox errors directly to semantic HTTP codes:
 * - `ConflictError` -> 409 Conflict
 * - `PermissionError` -> 403 Forbidden
 * - `ResourceLimitError` -> 429 Too Many Requests
 * - other evaluation errors -> 400 Bad Request
 */
import { timingSafeEqual } from "node:crypto";
import http from "node:http";
import { watch } from "@lionlang/core/evaluation/evaluate";
import { decodeWire, stringifyWire } from "@lionlang/core/evaluation/wire";
import type { MonotonicDelta } from "@lionlang/core/logic/calm";
import {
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
  extractErrorInfo,
  handleMcpRequest,
  type JsonRpcRequest,
  type LionMcpOptions,
  LionRuntimeSession,
} from "./mcp.ts";
import { TenantHost } from "./tenants.ts";

const TENANT_ROUTE_PREFIX = "/v1/tenants/";
const THREAD_ROUTE_PREFIX = "/v1/threads/";
const COMMIT_RECEIPT_PREFIX = "/v1/commits/";

const CORS_HEADERS = {
  "access-control-allow-headers":
    "authorization, content-type, idempotency-key",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-origin": "*",
} as const;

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

export interface LionServerOptions extends LionMcpOptions {
  /** Compact tenant journals before hibernating when `multiTenant: true` (default true). */
  readonly compactOnHibernate?: boolean;
  readonly host?: string;
  /** Idle timeout in ms before background hibernation when `multiTenant: true` (default 60_000). */
  readonly idleTimeoutMs?: number;
  /** Maximum active tenants in memory when `multiTenant: true` (default 128). */
  readonly maxActiveTenants?: number;
  /** Enable multi-tenant actor routing under `/v1/tenants/:id/...`. */
  readonly multiTenant?: boolean;
  /** Shared `ObjectStore` backing multi-tenant actors (defaults to `MemoryObjectStore`). */
  readonly objectStore?: ObjectStore;
  /** Anti-entropy gossip interval in ms when `peers` is non-empty (default 5000). */
  readonly peerSyncMs?: number;
  /** Peer Lion server URLs to periodically anti-entropy sync via Prolly Merkle diff. */
  readonly peers?: readonly string[];
  readonly port?: number;
  /** Optional background WAL sync interval in ms when `replica: true`. */
  readonly replicaSyncMs?: number;
  /** Optional pre-configured `TenantHost` instance. */
  readonly tenantHost?: TenantHost;
}

export interface RunningLionServer {
  readonly close: () => Promise<void>;
  readonly port: number;
  readonly session: LionRuntimeSession;
  readonly tenantHost?: TenantHost;
  readonly url: string;
}

const statusForErrorTag = (tag: string): number => {
  switch (tag) {
    case "ConflictError":
      return 409;
    case "PermissionError":
      return 403;
    case "ResourceLimitError":
      return 429;
    default:
      return 400;
  }
};

const readBody = (req: http.IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

const readOptionalJson = async (
  req: http.IncomingMessage
): Promise<Record<string, unknown>> => {
  const raw = (await readBody(req)).trim();
  return raw === "" ? {} : (JSON.parse(raw) as Record<string, unknown>);
};

const sendJson = (
  res: http.ServerResponse,
  status: number,
  body: unknown
): void => {
  const payload = stringifyWire(body);
  res.writeHead(status, {
    ...CORS_HEADERS,
    "content-type": "application/json; charset=utf-8",
  });
  res.end(payload);
};

const handleEffect = async <A>(
  res: http.ServerResponse,
  effect: Effect.Effect<A, unknown>,
  successStatus = 200
): Promise<void> => {
  const exit = await Effect.runPromiseExit(effect);
  if (Exit.isSuccess(exit)) {
    sendJson(res, successStatus, exit.value);
    return;
  }
  const { message, tag } = extractErrorInfo(exit.cause);
  sendJson(res, statusForErrorTag(tag), { error: message, tag });
};

const handleWatchRoute = async (
  session: LionRuntimeSession,
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> => {
  const body = JSON.parse(await readBody(req)) as {
    readonly branch?: string;
    readonly query: unknown;
  };
  const target = session.resolveReadable(body.branch);
  if (target === undefined) {
    sendJson(res, 404, {
      error: `Unknown branch "${body.branch}".`,
      tag: "NotFoundError",
    });
    return;
  }
  const decodedQuery = await Effect.runPromise(decodeWire(body.query));
  res.writeHead(200, {
    ...CORS_HEADERS,
    "cache-control": "no-cache",
    connection: "keep-alive",
    "content-type": "text/event-stream; charset=utf-8",
  });
  const sendEvent = (event: string, data: unknown) => {
    res.write(`event: ${event}\ndata: ${stringifyWire(data)}\n\n`);
  };
  const exit = await Effect.runPromiseExit(
    watch(decodedQuery, session.environment, target.database, (watched) => {
      sendEvent("delta", {
        added: watched.added,
        answers: watched.answers,
        removed: watched.removed,
        revision:
          session.mode === "writer" ? target.revision + 1 : target.revision,
      });
    })
  );
  if (Exit.isFailure(exit)) {
    const { message, tag } = extractErrorInfo(exit.cause);
    sendEvent("error", { error: message, tag });
    res.end();
    return;
  }
  const { answers, stop } = exit.value;
  sendEvent("initial", { answers, revision: target.revision });
  req.on("close", () => {
    stop();
  });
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
  res: http.ServerResponse
): Promise<boolean> => {
  switch (url.pathname) {
    case "/v1/ontology/fks": {
      const includeInferred = parseBoolParam(
        url.searchParams.get("includeInferred")
      );
      await handleEffect(
        res,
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
      await handleEffect(res, session.findJoinPath(from, to, branch));
      return true;
    }
    case "/v1/ontology/ossie": {
      const modelName = url.searchParams.get("modelName") ?? undefined;
      const includeInferredFks = parseBoolParam(
        url.searchParams.get("includeInferred")
      );
      await handleEffect(
        res,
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
  res: http.ServerResponse
): Promise<boolean> => {
  if (!pathname.startsWith(COMMIT_RECEIPT_PREFIX)) {
    return false;
  }
  const key = decodeURIComponent(pathname.slice(COMMIT_RECEIPT_PREFIX.length));
  const exit = await Effect.runPromiseExit(
    session.getCommitReceipt(key, branch)
  );
  if (Exit.isFailure(exit)) {
    const { message, tag } = extractErrorInfo(exit.cause);
    sendJson(res, statusForErrorTag(tag), { error: message, tag });
    return true;
  }
  if (exit.value === undefined) {
    sendJson(res, 404, {
      error: `No commit receipt found for idempotency key "${key}".`,
      found: false,
      tag: "NotFoundError",
    });
    return true;
  }
  sendJson(res, 200, exit.value);
  return true;
};

const handleGetRoute = async (
  session: LionRuntimeSession,
  url: URL,
  res: http.ServerResponse
): Promise<boolean> => {
  const branch = url.searchParams.get("branch") ?? undefined;
  if (url.pathname.startsWith("/v1/ontology/")) {
    return handleOntologyGetRoute(session, url, branch, res);
  }
  switch (url.pathname) {
    case "/health":
      sendJson(res, 200, {
        mode: session.mode,
        ok: true,
        revision: session.revision,
      });
      return true;
    case "/v1/inspect":
      await handleEffect(res, session.inspect(branch));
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
        session.programSchema({
          ...(branch === undefined ? {} : { branch }),
          ...(mode === undefined ? {} : { mode }),
          ...(strictCalls === undefined ? {} : { strictCalls }),
        })
      );
      return true;
    }
    case "/v1/calm":
      await handleEffect(res, session.calm(branch));
      return true;
    case "/v1/merkle":
      await handleEffect(res, session.merkle(branch));
      return true;
    case "/v1/quorum/status":
      await handleEffect(res, session.quorumStatus());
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
      await handleEffect(res, session.extractDelta(relations, branch));
      return true;
    }
    default:
      return handleCommitReceiptRoute(session, url.pathname, branch, res);
  }
};

const handleQuorumPostRoute = async (
  session: LionRuntimeSession,
  pathname: string,
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<boolean> => {
  switch (pathname) {
    case "/v1/quorum/elect":
      await handleEffect(res, session.quorumElect());
      return true;
    case "/v1/quorum/replicate":
      await handleEffect(res, session.quorumReplicate());
      return true;
    case "/v1/quorum/vote": {
      const body = JSON.parse(await readBody(req)) as VoteRequest;
      await handleEffect(res, session.quorumHandleVote(body));
      return true;
    }
    case "/v1/quorum/append": {
      const body = JSON.parse(await readBody(req)) as AppendEntriesRequest;
      await handleEffect(res, session.quorumHandleAppend(body));
      return true;
    }
    case "/v1/quorum/snapshot": {
      const body = JSON.parse(await readBody(req)) as InstallSnapshotRequest;
      await handleEffect(res, session.quorumHandleSnapshot(body));
      return true;
    }
    case "/v1/quorum/compact": {
      const body = await readOptionalJson(req);
      const upToIndex =
        typeof body.upToIndex === "number" ? body.upToIndex : undefined;
      await handleEffect(res, session.quorumCompact(upToIndex));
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
  res: http.ServerResponse
): Promise<boolean> => {
  switch (pathname) {
    case "/v1/ontology/search": {
      const body = JSON.parse(await readBody(req)) as {
        readonly branch?: string;
        readonly limit?: number;
        readonly query: string;
        readonly seenRelations?: readonly string[];
      };
      await handleEffect(
        res,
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
      const body = JSON.parse(await readBody(req)) as {
        readonly branch?: string;
        readonly concepts?: readonly string[];
        readonly question?: string;
      };
      const input = Array.isArray(body.concepts)
        ? body.concepts
        : (body.question ?? "");
      await handleEffect(res, session.checkAnswerable(input, body.branch));
      return true;
    }
    case "/v1/ontology/ossie/import": {
      const body = JSON.parse(await readBody(req)) as {
        readonly branch?: string;
        readonly "mapping.yaml"?: string;
        readonly mappingYaml?: string;
        readonly "ontology.yaml"?: string;
        readonly ontologyYaml?: string;
        readonly "semantic_model.yaml"?: string;
        readonly semanticModelYaml?: string;
      };
      await handleEffect(res, session.importOssie(body, body.branch));
      return true;
    }
    default:
      return false;
  }
};

const handlePostRoute = async (
  session: LionRuntimeSession,
  pathname: string,
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<boolean> => {
  if (pathname.startsWith("/v1/quorum/")) {
    return handleQuorumPostRoute(session, pathname, req, res);
  }
  if (pathname.startsWith("/v1/ontology/")) {
    return handleOntologyPostRoute(session, pathname, req, res);
  }
  switch (pathname) {
    case "/v1/check": {
      const body = JSON.parse(await readBody(req)) as {
        readonly applyFixes?: boolean;
        readonly program: unknown;
      };
      await handleEffect(
        res,
        session.check(body.program, body.applyFixes === true)
      );
      return true;
    }
    case "/v1/eval": {
      const body = JSON.parse(await readBody(req)) as {
        readonly branch?: string;
        readonly program: unknown;
      };
      await handleEffect(res, session.evalReadOnly(body.program, body.branch));
      return true;
    }
    case "/v1/commit": {
      const body = JSON.parse(await readBody(req)) as {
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
    }
    case "/v1/preview-acts": {
      const body = JSON.parse(await readBody(req)) as {
        readonly branch?: string;
        readonly program: unknown;
        readonly wantRelation?: string;
      };
      await handleEffect(
        res,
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
      const body = JSON.parse(await readBody(req)) as {
        readonly action: "fork" | "list" | "merge" | "delete";
        readonly name?: string;
        readonly requireBaseRevision?: boolean;
      };
      await handleEffect(res, session.manageBranch(body));
      return true;
    }
    case "/v1/delta": {
      const body = JSON.parse(await readBody(req)) as {
        readonly branch?: string;
        readonly delta: MonotonicDelta;
      };
      await handleEffect(res, session.mergeDelta(body.delta, body.branch));
      return true;
    }
    case "/v1/sync":
      await handleEffect(res, session.syncReplica());
      return true;
    case "/v1/prolly/blocks": {
      const body = JSON.parse(await readBody(req)) as {
        readonly branch?: string;
        readonly hashes: readonly string[];
      };
      await handleEffect(
        res,
        session.getProllyBlocks(body.hashes ?? [], body.branch)
      );
      return true;
    }
    case "/v1/prolly/diff": {
      const body = JSON.parse(await readBody(req)) as {
        readonly branch?: string;
        readonly peerBranch?: string;
        readonly peerUrl?: string;
        readonly targetBranch?: string;
      };
      await handleEffect(res, session.diffProlly(body));
      return true;
    }
    case "/v1/sync/prolly": {
      const body = JSON.parse(await readBody(req)) as {
        readonly blocks?: Readonly<Record<string, ProllyNode>>;
        readonly branch?: string;
        readonly peerUrl?: string;
        readonly remoteRoot?: ProllyRoot;
      };
      await handleEffect(res, session.syncProllyFromPeer(body));
      return true;
    }
    case "/v1/compact": {
      const body = await readOptionalJson(req);
      await handleEffect(res, session.compact(body.gc === true));
      return true;
    }
    case "/v1/clone": {
      const body = JSON.parse(await readBody(req)) as {
        readonly prefix: string;
      };
      await handleEffect(res, session.cloneStore(body.prefix));
      return true;
    }
    case "/v1/watch":
      await handleWatchRoute(session, req, res);
      return true;
    case "/v1/mcp": {
      const rpc = JSON.parse(await readBody(req)) as JsonRpcRequest;
      const response = await Effect.runPromise(handleMcpRequest(session, rpc));
      if (response === undefined) {
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return true;
      }
      res.writeHead(200, {
        ...CORS_HEADERS,
        "content-type": "application/json; charset=utf-8",
      });
      res.end(JSON.stringify(response));
      return true;
    }
    default:
      return false;
  }
};

const handleAllocateThreadRoute = async (
  tenantHost: TenantHost,
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<void> => {
  const body = JSON.parse(await readBody(req)) as {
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
    sendJson(res, 201, thread);
    return;
  }
  if (typeof body.instance !== "string" || body.instance === "") {
    sendJson(res, 400, {
      error: "Allocating a root thread requires a non-empty `instance`.",
      tag: "BadRequestError",
    });
    return;
  }
  const thread = await tenantHost.allocateRootThread({
    ...(body.actor === undefined ? {} : { actor: body.actor }),
    instance: body.instance,
    ...(body.name === undefined ? {} : { name: body.name }),
  });
  sendJson(res, 201, thread);
};

const handleThreadActionRoute = async (
  tenantHost: TenantHost,
  method: string,
  threadId: string,
  subPath: string,
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<boolean> => {
  if (method === "GET" && subPath === "/lineage") {
    sendJson(res, 200, await tenantHost.getThreadLineage(threadId));
    return true;
  }
  if (method !== "POST" || subPath !== "/merge") {
    return false;
  }
  const body = await readOptionalJson(req);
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
    })
  );
  return true;
};

const handleThreadRoute = async (
  tenantHost: TenantHost,
  method: string,
  url: URL,
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<boolean> => {
  if (method === "GET" && url.pathname === "/v1/threads") {
    const actor = url.searchParams.get("actor") ?? undefined;
    const instance = url.searchParams.get("instance") ?? undefined;
    const threads = await tenantHost.listThreads({
      ...(actor === undefined ? {} : { actor }),
      ...(instance === undefined ? {} : { instance }),
    });
    sendJson(res, 200, { threads });
    return true;
  }
  if (method === "POST" && url.pathname === "/v1/threads") {
    await handleAllocateThreadRoute(tenantHost, req, res);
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
    res
  );
};

const handleTenantRoute = async (
  tenantHost: TenantHost,
  method: string,
  url: URL,
  req: http.IncomingMessage,
  res: http.ServerResponse
): Promise<boolean> => {
  if (await handleThreadRoute(tenantHost, method, url, req, res)) {
    return true;
  }
  if (method === "GET" && url.pathname === "/v1/tenants") {
    sendJson(res, 200, await tenantHost.listTenants());
    return true;
  }
  if (!url.pathname.startsWith(TENANT_ROUTE_PREFIX)) {
    return false;
  }
  const rest = url.pathname.slice(TENANT_ROUTE_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) {
    sendJson(res, 400, {
      error: "Expected /v1/tenants/<tenantId>/<route>.",
      tag: "BadRequestError",
    });
    return true;
  }
  const tenantId = decodeURIComponent(rest.slice(0, slash));
  const subPath = rest.slice(slash);
  if (method === "POST" && subPath === "/hibernate") {
    sendJson(res, 200, await tenantHost.hibernate(tenantId));
    return true;
  }
  const tenantSession = await tenantHost.getOrWake(tenantId);
  const subUrl = new URL(`${subPath}${url.search}`, url.origin);
  if (method === "GET" && (await handleGetRoute(tenantSession, subUrl, res))) {
    return true;
  }
  if (
    method === "POST" &&
    (await handlePostRoute(tenantSession, subUrl.pathname, req, res))
  ) {
    return true;
  }
  return false;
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
    run().finally(() => {
      busy = false;
    });
  }, intervalMs);
  timer.unref();
  return timer;
};

const isAuthorizedRequest = (
  req: http.IncomingMessage,
  pathname: string,
  expectedToken: string | undefined
): boolean => {
  if (expectedToken === undefined || pathname === "/health") {
    return true;
  }
  const header = req.headers.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) {
    return false;
  }
  const provided = Buffer.from(header.slice("Bearer ".length), "utf8");
  const expected = Buffer.from(expectedToken, "utf8");
  return (
    provided.length === expected.length && timingSafeEqual(provided, expected)
  );
};

const setupBackgroundTimers = (
  options: LionServerOptions,
  session: LionRuntimeSession,
  tenantHost: TenantHost | undefined
): ReturnType<typeof setInterval>[] => {
  const timers: ReturnType<typeof setInterval>[] = [];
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

/** Starts a stateful Lion HTTP + SSE + Streamable MCP server. */
export const startLionServer = async (
  options: LionServerOptions = {}
): Promise<RunningLionServer> => {
  const host = options.host ?? "127.0.0.1";
  const port = options.port ?? 4100;
  const session = await Effect.runPromise(LionRuntimeSession.create(options));
  const tenantHost = buildTenantHost(options);
  const timers = setupBackgroundTimers(options, session, tenantHost);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", `http://${host}`);
      const method = req.method ?? "GET";
      if (method === "OPTIONS") {
        res.writeHead(204, CORS_HEADERS);
        res.end();
        return;
      }
      if (!isAuthorizedRequest(req, url.pathname, options.authToken)) {
        sendJson(res, 401, {
          error: "Missing or invalid bearer token.",
          tag: "UnauthorizedError",
        });
        return;
      }
      if (
        tenantHost !== undefined &&
        (await handleTenantRoute(tenantHost, method, url, req, res))
      ) {
        return;
      }
      if (method === "GET" && (await handleGetRoute(session, url, res))) {
        return;
      }
      if (
        method === "POST" &&
        (await handlePostRoute(session, url.pathname, req, res))
      ) {
        return;
      }
      sendJson(res, 404, {
        error: `Route not found: ${method} ${url.pathname}`,
      });
    } catch (error) {
      sendJson(res, 400, {
        error: error instanceof Error ? error.message : String(error),
        tag: "BadRequestError",
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => resolve());
  });

  const addr = server.address();
  const actualPort =
    typeof addr === "object" && addr !== null ? addr.port : port;
  return {
    close: async () => {
      for (const timer of timers) {
        clearInterval(timer);
      }
      if (tenantHost !== undefined) {
        await tenantHost.close();
      }
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      });
    },
    port: actualPort,
    session,
    ...(tenantHost === undefined ? {} : { tenantHost }),
    url: `http://${host}:${actualPort}`,
  };
};
