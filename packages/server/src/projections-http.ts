/**
 * HTTP `/v1/projections` route dispatcher and `LionRuntimeSession` source
 * adapter for watermark-gated durable projections in `@lionlang/server`.
 */

import type { DatalogEngine, RuntimeVal } from "@lionlang/core";
import type { DistributedStore } from "@lionlang/store/browser";
import type { ProjectionManager } from "./projections.ts";
import type { ProjectionSource } from "./projections-selectors.ts";

export interface ProjectionHttpDispatchResult {
  readonly body: unknown;
  readonly errorCode?: "bad_request" | "not_found";
  readonly status: number;
}

const extractDeliveryIds = (
  body: Record<string, unknown>
): readonly string[] | undefined =>
  Array.isArray(body.deliveryIds)
    ? body.deliveryIds.filter((v): v is string => typeof v === "string")
    : undefined;

const dispatchNamedProjectionAction = async (
  manager: ProjectionManager,
  method: string,
  name: string,
  action: string,
  pathname: string,
  readBodyJson: () => Promise<Record<string, unknown>>
): Promise<ProjectionHttpDispatchResult> => {
  if (method === "GET") {
    if (action === "") {
      return { body: await manager.getProjectionStatus(name), status: 200 };
    }
    if (action === "/dead-letters") {
      return {
        body: { deadLetters: manager.listDeadLetters(name), name },
        status: 200,
      };
    }
  }
  if (method === "POST") {
    switch (action) {
      case "/start":
        return { body: await manager.start(name), status: 200 };
      case "/stop":
        return { body: await manager.stop(name), status: 200 };
      case "/backfill":
        return { body: await manager.backfill(name), status: 200 };
      case "/tick":
        return { body: (await manager.tick(name))[0] ?? { name }, status: 200 };
      case "/replay": {
        const body = await readBodyJson();
        if (body.mode === "from-start") {
          return { body: await manager.replayFromStart(name), status: 200 };
        }
        return {
          body: await manager.replayDeadLetters(name, extractDeliveryIds(body)),
          status: 200,
        };
      }
      case "/dead-letters/discard": {
        const body = await readBodyJson();
        return {
          body: await manager.discardDeadLetters(
            name,
            extractDeliveryIds(body)
          ),
          status: 200,
        };
      }
      default:
        break;
    }
  }
  return {
    body: { message: `Unknown projection action: ${method} ${pathname}` },
    errorCode: "not_found",
    status: 404,
  };
};

export const dispatchProjectionHttpRequest = async (
  manager: ProjectionManager | undefined,
  method: string,
  pathname: string,
  readBodyJson: () => Promise<Record<string, unknown>>
): Promise<ProjectionHttpDispatchResult | undefined> => {
  if (
    pathname !== "/v1/projections" &&
    !pathname.startsWith("/v1/projections/")
  ) {
    return undefined;
  }
  if (manager === undefined) {
    return {
      body: {
        message: "No durable projections configured on this Lion server.",
      },
      errorCode: "not_found",
      status: 404,
    };
  }
  if (method === "GET" && pathname === "/v1/projections") {
    return {
      body: { projections: await manager.listProjections() },
      status: 200,
    };
  }
  if (method === "POST" && pathname === "/v1/projections/tick") {
    return { body: { results: await manager.tick() }, status: 200 };
  }
  const rest = pathname.slice("/v1/projections/".length);
  const slash = rest.indexOf("/");
  const name = decodeURIComponent(slash >= 0 ? rest.slice(0, slash) : rest);
  const action = slash >= 0 ? rest.slice(slash) : "";
  if (!manager.hasProjection(name)) {
    return {
      body: { message: `Unknown projection "${name}".` },
      errorCode: "not_found",
      status: 404,
    };
  }
  return dispatchNamedProjectionAction(
    manager,
    method,
    name,
    action,
    pathname,
    readBodyJson
  );
};

export const createSessionProjectionSource = (session: {
  readonly bindings?: Readonly<Record<string, RuntimeVal>> | undefined;
  readonly database: DatalogEngine;
  readonly distributedStore: DistributedStore;
  readonly readCheckpoint?: (
    branchName?: string
  ) => Promise<{ readonly revision: number } | undefined>;
  readonly revision: number;
  readonly scopeDomain?: string | undefined;
}): ProjectionSource => ({
  ...(session.bindings === undefined ? {} : { bindings: session.bindings }),
  branch: "main",
  ...(session.readCheckpoint === undefined
    ? {}
    : {
        checkpointWatermark: async () =>
          (await session.readCheckpoint?.("main"))?.revision ?? 0,
      }),
  get database() {
    return session.database;
  },
  distributedStore: session.distributedStore,
  get revision() {
    return session.revision;
  },
  ...(session.scopeDomain === undefined
    ? {}
    : { scopeDomain: session.scopeDomain }),
});

export const tryHandleProjectionHttpRoute = async (
  projections: ProjectionManager | undefined,
  method: string,
  pathname: string,
  readBodyJson: () => Promise<Record<string, unknown>>,
  onError: (code: "bad_request" | "not_found", message: string) => void,
  onJson: (status: number, body: unknown) => void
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
    readBodyJson
  );
  if (dispatched === undefined) {
    return false;
  }
  if (dispatched.errorCode !== undefined) {
    const errBody = dispatched.body as { readonly message?: string };
    onError(
      dispatched.errorCode,
      errBody.message ??
        "Projection route failed for /v1/projections (dead-letters/control)."
    );
    return true;
  }
  onJson(dispatched.status, dispatched.body);
  return true;
};
