/**
 * HTTP GET/POST/SSE route handlers for `@lionlang/server` (`startLionServer`).
 */

import type http from "node:http";
import type { ProgramSchemaMode } from "@lionlang/core";
import {
  type ErrorCode,
  mapErrorToApiError,
  parseBody,
  readBody,
  readOptionalJson,
  toErrorBody,
} from "./http-utils.ts";
import type {
  JsonRpcRequest,
  LionRuntimeSession,
  MonotonicDeltaPayload,
  SessionBranchArgs,
} from "./session.ts";
import { handleMcpRequest } from "./session-mcp.ts";
import { stringifyWirePayload } from "./wire.ts";

export interface RequestContext {
  readonly maxBodyBytes: number;
  readonly requestId: string;
}

export const SECURITY_HEADERS = {
  "cache-control": "no-store",
  "cross-origin-resource-policy": "same-origin",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
} as const;

const DIGITS_ONLY_RE = /^\d+$/;
const COMMIT_RECEIPT_PREFIX = "/v1/commits/";

export const headerString = (
  req: http.IncomingMessage,
  name: string
): string | undefined => {
  const raw = req.headers[name.toLowerCase()];
  if (typeof raw === "string" && raw.trim() !== "") {
    return raw.trim();
  }
  return undefined;
};

export const sendJson = (
  res: http.ServerResponse,
  status: number,
  body: unknown,
  requestId: string,
  extraHeaders?: Readonly<Record<string, string>>
): void => {
  const payload = stringifyWirePayload(body);
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...(extraHeaders ?? {}),
    "content-type": "application/json; charset=utf-8",
    "x-request-id": requestId,
  });
  res.end(payload);
};

export const sendError = (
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
  const { body, retryAfterSeconds, status } = toErrorBody({
    ...options,
    requestId,
  });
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

export const sendCaughtError = (
  res: http.ServerResponse,
  requestId: string,
  error: unknown
): void => {
  const apiErr = mapErrorToApiError(error);
  sendError(res, requestId, {
    code: apiErr.code,
    details: apiErr.details,
    message: apiErr.message,
    ...(apiErr.retryAfterMs === undefined
      ? {}
      : { retryAfterMs: apiErr.retryAfterMs }),
    retryable: apiErr.retryable,
    tag: apiErr.tag,
  });
};

const handleWatchRoute = async (
  session: LionRuntimeSession,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<void> => {
  const body = parseBody(await readBody(req, ctx.maxBodyBytes)) as {
    readonly branch?: string;
    readonly query: unknown;
  };
  let sub: ReturnType<LionRuntimeSession["watch"]>;
  try {
    sub = session.watch(
      body.query,
      (delta) => {
        if (!(res.writableEnded || res.destroyed)) {
          res.write(
            `id: ${delta.revision}\nevent: delta\ndata: ${stringifyWirePayload(delta)}\n\n`
          );
        }
      },
      body.branch
    );
  } catch (error) {
    sendCaughtError(res, ctx.requestId, error);
    return;
  }
  req.socket?.setTimeout(0);
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    "cache-control": "no-cache",
    connection: "keep-alive",
    "content-type": "text/event-stream; charset=utf-8",
    "x-request-id": ctx.requestId,
  });
  const lastId = headerString(req, "last-event-id")?.trim();
  const lastRev =
    lastId !== undefined && DIGITS_ONLY_RE.test(lastId)
      ? Number(lastId)
      : undefined;
  const resumeFields =
    lastRev === undefined
      ? {}
      : {
          missedRevisions: Math.max(0, sub.revision - lastRev),
          resumedFromRevision: lastRev,
        };
  res.write(
    `id: ${sub.revision}\nevent: initial\ndata: ${stringifyWirePayload({
      answers: sub.answers,
      ...resumeFields,
      revision: sub.revision,
    })}\n\n`
  );
  req.on("close", () => sub.stop());
  res.on("close", () => sub.stop());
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
  const receipt = await session.getCommitReceipt(key, branch);
  if (receipt === undefined) {
    sendError(res, ctx.requestId, {
      code: "not_found",
      details: { found: false, idempotencyKey: key },
      message: `No commit receipt found for idempotency key "${key}".`,
      tag: "NotFoundError",
    });
    return true;
  }
  sendJson(res, 200, receipt, ctx.requestId);
  return true;
};

export const handleGetRoute = async (
  session: LionRuntimeSession,
  url: URL,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  const branch = url.searchParams.get("branch") ?? undefined;
  switch (url.pathname) {
    case "/health":
      sendJson(
        res,
        200,
        { mode: session.mode, ok: true, revision: session.revision },
        ctx.requestId
      );
      return true;
    case "/v1/inspect": {
      const relation = url.searchParams.get("relation") ?? undefined;
      const includeDis = url.searchParams.get("dis") === "true";
      sendJson(
        res,
        200,
        await session.inspect(branch, relation, includeDis),
        ctx.requestId
      );
      return true;
    }
    case "/v1/schema": {
      const rawMode = url.searchParams.get("mode");
      const mode: ProgramSchemaMode | undefined =
        rawMode === "full" || rawMode === "query" || rawMode === "mutation"
          ? rawMode
          : undefined;
      sendJson(
        res,
        200,
        session.programSchema(mode === undefined ? {} : { mode }),
        ctx.requestId
      );
      return true;
    }
    case "/v1/calm":
      sendJson(res, 200, session.calm(branch), ctx.requestId);
      return true;
    case "/v1/merkle":
      sendJson(res, 200, session.merkle(branch), ctx.requestId);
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
      sendJson(
        res,
        200,
        session.extractDelta(relations, branch),
        ctx.requestId
      );
      return true;
    }
    case "/v1/diff": {
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      if (from === null || to === null) {
        sendError(res, ctx.requestId, {
          code: "bad_request",
          message: "Query parameters `from` and `to` are required.",
        });
        return true;
      }
      sendJson(res, 200, await session.diff(from, to), ctx.requestId);
      return true;
    }
    case "/v1/audit": {
      const ref = url.searchParams.get("ref") ?? branch ?? "main";
      const deep = url.searchParams.get("deep") === "true";
      sendJson(res, 200, await session.audit(ref, deep), ctx.requestId);
      return true;
    }
    default:
      return handleCommitReceiptRoute(session, url.pathname, branch, res, ctx);
  }
};

export const handlePostRoute = async (
  session: LionRuntimeSession,
  pathname: string,
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RequestContext
): Promise<boolean> => {
  switch (pathname) {
    case "/v1/check": {
      const body = parseBody(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly program: unknown;
      };
      sendJson(
        res,
        200,
        session.check(body.program, body.branch),
        ctx.requestId
      );
      return true;
    }
    case "/v1/eval": {
      const body = parseBody(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly incomplete?: boolean;
        readonly program: unknown;
      };
      sendJson(
        res,
        200,
        session.evalReadOnly(body.program, body.branch, {
          ...(body.incomplete === true ? { incomplete: true } : {}),
        }),
        ctx.requestId
      );
      return true;
    }
    case "/v1/commit": {
      const body = parseBody(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly expectedParent?: string | null;
        readonly expectedRevision?: number;
        readonly idempotencyKey?: string;
        readonly message?: string;
        readonly meta?: Readonly<Record<string, unknown>>;
        readonly program: unknown;
      };
      const idempotencyKey =
        body.idempotencyKey ?? headerString(req, "idempotency-key");
      const result = await session.commit(body.program, {
        ...(body.branch === undefined ? {} : { branch: body.branch }),
        ...(body.expectedParent === undefined
          ? {}
          : { expectedParent: body.expectedParent }),
        ...(body.expectedRevision === undefined
          ? {}
          : { expectedRevision: body.expectedRevision }),
        ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
        ...(body.message === undefined ? {} : { message: body.message }),
        ...(body.meta === undefined ? {} : { meta: body.meta }),
      });
      sendJson(res, 200, result, ctx.requestId);
      return true;
    }
    case "/v1/branches": {
      const body = parseBody(
        await readBody(req, ctx.maxBodyBytes)
      ) as SessionBranchArgs;
      sendJson(res, 200, await session.manageBranch(body), ctx.requestId);
      return true;
    }
    case "/v1/delta": {
      const body = parseBody(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly delta: MonotonicDeltaPayload;
      };
      sendJson(
        res,
        200,
        await session.mergeDelta(body.delta, body.branch),
        ctx.requestId
      );
      return true;
    }
    case "/v1/sync":
      sendJson(res, 200, await session.syncReplica(), ctx.requestId);
      return true;
    case "/v1/sync/peer": {
      const body = parseBody(await readBody(req, ctx.maxBodyBytes)) as {
        readonly branch?: string;
        readonly peerUrl: string;
      };
      sendJson(
        res,
        200,
        await session.syncFromPeer(body.peerUrl, body.branch),
        ctx.requestId
      );
      return true;
    }
    case "/v1/gc": {
      const body = await readOptionalJson(req, ctx.maxBodyBytes);
      const dryRun = body.dryRun === true;
      const maxHistoryDepth =
        typeof body.maxHistoryDepth === "number"
          ? body.maxHistoryDepth
          : undefined;
      const pinnedRoots = Array.isArray(body.pinnedRoots)
        ? body.pinnedRoots.filter((x): x is string => typeof x === "string")
        : undefined;
      sendJson(
        res,
        200,
        await session.gc({
          dryRun,
          ...(maxHistoryDepth === undefined ? {} : { maxHistoryDepth }),
          ...(pinnedRoots === undefined ? {} : { pinnedRoots }),
        }),
        ctx.requestId
      );
      return true;
    }
    case "/v1/checkpoint": {
      const body = await readOptionalJson(req, ctx.maxBodyBytes);
      const branch =
        typeof body.branch === "string" && body.branch !== ""
          ? body.branch
          : "main";
      sendJson(
        res,
        200,
        await session.publishCheckpoint(branch),
        ctx.requestId
      );
      return true;
    }
    case "/v1/watch":
      await handleWatchRoute(session, req, res, ctx);
      return true;
    case "/v1/mcp": {
      const rpc = parseBody(
        await readBody(req, ctx.maxBodyBytes)
      ) as JsonRpcRequest;
      const response = await handleMcpRequest(session, rpc);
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
