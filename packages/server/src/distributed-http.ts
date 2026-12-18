/**
 * HTTP `/v1/dis/*` Distributed Index Space route dispatcher, durable GC root
 * endpoints, O(delta) commit/snapshot walk, and commit-broadcast event log
 * backed directly by `@lionlang/store`'s `DistributedStore` & `GcRootsStore`.
 */

import type http from "node:http";
import {
  createKernel,
  DatalogEngine,
  HOST_INTERFACE,
  KernelState,
  runEval,
  saveDatabase,
} from "@lionlang/core";
import type { CommitRecord } from "@lionlang/store/browser";
import {
  assertDisRefScope,
  createSessionDisHost,
  type DisHttpContext,
  type DisHttpHost,
  tryHandleDisEventsSseStream,
} from "./distributed-context.ts";
import { type ErrorCode, mapErrorToApiError } from "./http-utils.ts";
import {
  assertWithinFactBudget,
  createSessionFuel,
  DEFAULT_FUEL_BUDGET,
  durationExceededError,
  mapFactBudgetError,
  outcomeToApiError,
  resolveScopedMetadata,
} from "./session-helpers.ts";
import { liftWireExpr } from "./wire.ts";

export type {
  DisBroadcastRecord,
  DisCommitEvent,
  DisHttpHost,
} from "./distributed-context.ts";
export {
  createSessionDisHost,
  DisHttpContext,
  tryHandleDisEventsSseStream,
} from "./distributed-context.ts";

export interface DisWalkBundle {
  readonly branch: string;
  readonly commits: readonly CommitRecord[];
  readonly epoch: number;
  readonly headCommitId: string | null;
  readonly snapshots: Readonly<Record<string, string>>;
}

export interface DisHttpDispatchResult {
  readonly body: unknown;
  readonly errorCode?: ErrorCode;
  readonly status: number;
}

const utf8Dec = new TextDecoder("utf-8", { fatal: true });

const forbiddenWriteResult = (action: string): DisHttpDispatchResult => ({
  body: {
    message: `DIS write "${action}" is not allowed on a read-only or replica Lion server.`,
  },
  errorCode: "forbidden",
  status: 403,
});

const asString = (v: unknown): string | undefined =>
  typeof v === "string" && v.length > 0 ? v : undefined;

const asStringArray = (v: unknown): readonly string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

const handleDisGcAction = async (
  ctx: DisHttpContext,
  host: DisHttpHost,
  body: Record<string, unknown>
): Promise<DisHttpDispatchResult> => {
  const action = asString(body.action);
  if (action === "list") {
    return { body: { roots: await ctx.gcRoots.list() }, status: 200 };
  }
  if (host.readOnly === true) {
    return forbiddenWriteResult(`gc-roots/${String(action ?? "")}`);
  }
  if (action === "pin") {
    const name = asString(body.name) ?? asString(body.id);
    if (name === undefined) {
      return {
        body: { message: "Missing GC root pin `name`." },
        errorCode: "bad_request",
        status: 400,
      };
    }
    const targetRef = asString(body.commitId) ?? asString(body.ref) ?? "main";
    const resolved = await ctx.store.resolveRef(targetRef);
    if (resolved === undefined) {
      return {
        body: { message: `Unknown ref "${targetRef}".` },
        errorCode: "not_found",
        status: 404,
      };
    }
    const reason = asString(body.reason);
    const root = await ctx.gcRoots.pin(
      name,
      resolved,
      reason === undefined ? undefined : { reason }
    );
    return { body: { root }, status: 200 };
  }
  if (action === "unpin" || action === "release") {
    const name = asString(body.name) ?? asString(body.id);
    if (name === undefined) {
      return {
        body: { message: "Missing GC root pin `name`." },
        errorCode: "bad_request",
        status: 400,
      };
    }
    await ctx.gcRoots.unpin(name);
    return { body: { unpinned: name }, status: 200 };
  }
  if (action === "gc") {
    const dryRun = body.dryRun === true;
    const maxHistoryDepth =
      typeof body.maxHistoryDepth === "number"
        ? body.maxHistoryDepth
        : undefined;
    const pinnedRoots = Array.isArray(body.pinnedRoots)
      ? asStringArray(body.pinnedRoots)
      : undefined;
    const report = await ctx.store.gc({
      dryRun,
      ...(maxHistoryDepth === undefined ? {} : { maxHistoryDepth }),
      ...(pinnedRoots === undefined ? {} : { pinnedRoots }),
    });
    return { body: { report }, status: 200 };
  }
  return {
    body: { message: `Unknown GC action "${String(action)}".` },
    errorCode: "bad_request",
    status: 400,
  };
};

const handleDisGet = async (
  ctx: DisHttpContext,
  url: URL
): Promise<DisHttpDispatchResult | undefined> => {
  const { pathname } = url;
  if (pathname === "/v1/dis/branches") {
    return { body: { branches: await ctx.store.listBranches() }, status: 200 };
  }
  if (pathname.startsWith("/v1/dis/commits/")) {
    const cid = decodeURIComponent(pathname.slice("/v1/dis/commits/".length));
    const commit = await ctx.store.getCommit(cid);
    if (commit === undefined) {
      return {
        body: { message: `Unknown commit "${cid}".` },
        errorCode: "not_found",
        status: 404,
      };
    }
    return { body: { commit }, status: 200 };
  }
  if (pathname === "/v1/dis/log") {
    const ref = url.searchParams.get("ref") ?? "main";
    const limitRaw = url.searchParams.get("limit");
    const limit =
      limitRaw === null
        ? undefined
        : Math.max(1, Number.parseInt(limitRaw, 10));
    const commits = await ctx.store.log(
      ref,
      limit !== undefined && Number.isFinite(limit) ? { limit } : undefined
    );
    return { body: { commits }, status: 200 };
  }
  if (pathname === "/v1/dis/snapshot") {
    const ref = url.searchParams.get("ref") ?? "main";
    const commitId = await ctx.store.resolveRef(ref);
    if (commitId === undefined) {
      return {
        body: { message: `Unknown ref "${ref}".` },
        errorCode: "not_found",
        status: 404,
      };
    }
    const db = await ctx.store.loadSnapshot(commitId);
    const commit = await ctx.store.getCommit(commitId);
    return {
      body: {
        commitId,
        merkleRoot: commit?.merkleRoot,
        program: saveDatabase(db),
      },
      status: 200,
    };
  }
  if (pathname === "/v1/dis/diff") {
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    if (from === null || to === null) {
      return {
        body: { message: "Query parameters `from` and `to` are required." },
        errorCode: "bad_request",
        status: 400,
      };
    }
    const diff = await ctx.store.diff(from, to);
    return { body: { diff }, status: 200 };
  }
  if (pathname === "/v1/dis/audit") {
    const ref = url.searchParams.get("ref") ?? "main";
    const deep = url.searchParams.get("deep") === "true";
    const report = await ctx.store.audit(ref, { deep });
    return { body: { report }, status: 200 };
  }
  if (pathname === "/v1/dis/events") {
    const since = Number(url.searchParams.get("since") ?? "0") || 0;
    return {
      body: { epoch: ctx.epoch, events: ctx.eventsSince(since) },
      status: 200,
    };
  }
  return undefined;
};

const stageDisCommitDb = async (
  ctx: DisHttpContext,
  host: DisHttpHost,
  branch: string,
  program: unknown
): Promise<DatalogEngine> => {
  await assertDisRefScope(ctx, host.scopeDomain, branch);
  const headRef = await ctx.store.getBranchHead(branch);
  let staged: DatalogEngine;
  if (headRef !== undefined && headRef.headCommitId !== null) {
    staged = await ctx.store.loadSnapshot(headRef.headCommitId);
  } else if (branch === "main") {
    staged = host.getDb("main").clone();
  } else {
    staged = new DatalogEngine();
  }
  if (program === undefined) {
    assertWithinFactBudget(staged, host.maxFacts);
    return staged;
  }
  staged.maxBaseFacts = host.maxFacts;
  const seed = createKernel(
    host.bindings === undefined ? undefined : { bindings: host.bindings }
  );
  const bounded = createSessionFuel(
    host.fuelBudget ?? DEFAULT_FUEL_BUDGET,
    host.maxDurationMs
  );
  const state = new KernelState({
    caps: host.writeCaps ?? HOST_INTERFACE,
    db: staged,
    fuel: bounded.fuel,
  });
  const outcome = runEval(liftWireExpr(program), seed.env, state);
  if (outcome.tag !== "ok") {
    if (outcome.tag === "outOfFuel" && bounded.didExceedDuration()) {
      throw durationExceededError(host.maxDurationMs);
    }
    throw outcomeToApiError(outcome);
  }
  assertWithinFactBudget(staged, host.maxFacts);
  return staged;
};

const handleDisCommitPost = (
  ctx: DisHttpContext,
  host: DisHttpHost,
  body: Record<string, unknown>
): Promise<DisHttpDispatchResult> =>
  ctx.enqueueWrite(async () => {
    if (host.readOnly === true) {
      return forbiddenWriteResult("commit");
    }
    const branch = asString(body.branch) ?? "main";
    const requestId = asString(body.requestId);
    const idempotencyKey = asString(body.idempotencyKey);
    const message = asString(body.message);
    const expectedParent =
      body.expectedParent === null
        ? null
        : typeof body.expectedParent === "string"
          ? body.expectedParent
          : undefined;
    const rawMetadata =
      typeof body.metadata === "object" && body.metadata !== null
        ? (body.metadata as Readonly<Record<string, unknown>>)
        : typeof body.meta === "object" && body.meta !== null
          ? (body.meta as Readonly<Record<string, unknown>>)
          : undefined;
    const metadata = resolveScopedMetadata(host.scopeDomain, rawMetadata);
    const stagedDb = await stageDisCommitDb(ctx, host, branch, body.program);
    const commit = await ctx.store.commit(branch, stagedDb, {
      ...(expectedParent === undefined ? {} : { expectedParent }),
      ...(idempotencyKey === undefined ? {} : { idempotencyKey }),
      ...(message === undefined ? {} : { message }),
      ...(metadata === undefined ? {} : { metadata }),
    });
    const headRef = await ctx.store.getBranchHead(branch);
    if (branch === "main") {
      host.applyCommittedBranchState?.(
        branch,
        stagedDb,
        commit.commitId,
        headRef?.epoch ?? 1
      );
    }
    const event = ctx.recordCommitEvent(branch, commit.commitId, requestId);
    return { body: { commit, event }, status: 200 };
  });

const buildWalkBundle = async (
  ctx: DisHttpContext,
  targetRef: string,
  haveCommits: ReadonlySet<string>,
  haveSnapshots: ReadonlySet<string>
): Promise<DisWalkBundle> => {
  const branchRef = await ctx.store.getBranchHead(targetRef);
  const headCommitId =
    branchRef === undefined
      ? ((await ctx.store.resolveRef(targetRef)) ?? null)
      : branchRef.headCommitId;
  const epoch = branchRef?.epoch ?? 0;
  if (headCommitId === null) {
    return {
      branch: targetRef,
      commits: [],
      epoch,
      headCommitId: null,
      snapshots: {},
    };
  }
  const allCommits = await ctx.store.log(headCommitId);
  const commits = allCommits.filter((c) => !haveCommits.has(c.commitId));
  const snapshots: Record<string, string> = {};
  for (const c of allCommits) {
    if (haveSnapshots.has(c.snapshotHash) || c.snapshotHash in snapshots) {
      continue;
    }
    if (haveCommits.has(c.commitId) && c.commitId !== headCommitId) {
      continue;
    }
    const raw = await ctx.store.objectStore.get(
      `${ctx.store.prefix}snapshots/${c.snapshotHash}.json`
    );
    if (raw !== undefined) {
      snapshots[c.snapshotHash] = utf8Dec.decode(raw);
    }
  }
  return { branch: targetRef, commits, epoch, headCommitId, snapshots };
};

const handleDisPost = async (
  ctx: DisHttpContext,
  host: DisHttpHost,
  pathname: string,
  readBodyJson: () => Promise<Record<string, unknown>>
): Promise<DisHttpDispatchResult | undefined> => {
  if (pathname === "/v1/dis/commit") {
    return handleDisCommitPost(ctx, host, await readBodyJson());
  }
  if (pathname === "/v1/dis/branches") {
    const body = await readBodyJson();
    return ctx.enqueueWrite(async () => {
      if (host.readOnly === true) {
        return forbiddenWriteResult("branches");
      }
      const branch = asString(body.branch);
      if (branch === undefined) {
        return {
          body: { message: "Missing `branch` name." },
          errorCode: "bad_request",
          status: 400,
        };
      }
      const from = asString(body.from);
      if (from !== undefined) {
        await assertDisRefScope(ctx, host.scopeDomain, from);
      }
      const ref = await ctx.store.createBranch(branch, from);
      return { body: { branch: ref, head: ref.headCommitId }, status: 200 };
    });
  }
  if (pathname === "/v1/dis/merge") {
    const body = await readBodyJson();
    return ctx.enqueueWrite(async () => {
      if (host.readOnly === true) {
        return forbiddenWriteResult("merge");
      }
      const target = asString(body.target) ?? "main";
      const source = asString(body.source);
      if (source === undefined) {
        return {
          body: { message: "Missing `source` branch name." },
          errorCode: "bad_request",
          status: 400,
        };
      }
      const strategy =
        body.conflictStrategy === "ours" ||
        body.conflictStrategy === "theirs" ||
        body.conflictStrategy === "fail"
          ? body.conflictStrategy
          : undefined;
      const message = asString(body.message);
      await assertDisRefScope(ctx, host.scopeDomain, target);
      await assertDisRefScope(ctx, host.scopeDomain, source);
      const mergeMetadata = resolveScopedMetadata(host.scopeDomain, undefined);
      let result: Awaited<ReturnType<DisHttpContext["store"]["merge"]>>;
      try {
        result = await ctx.store.merge(target, source, {
          ...(strategy === undefined ? {} : { conflictStrategy: strategy }),
          ...(host.maxFacts === undefined ? {} : { maxFacts: host.maxFacts }),
          ...(message === undefined ? {} : { message }),
          ...(mergeMetadata === undefined ? {} : { metadata: mergeMetadata }),
          ...(body.noFastForward === true ? { noFastForward: true } : {}),
        });
      } catch (err) {
        throw mapFactBudgetError(err, host.maxFacts);
      }
      if (result.status === "conflict") {
        return {
          body: {
            conflicts: result.conflicts,
            message: `Merge conflict merging "${source}" into "${target}".`,
            result,
          },
          errorCode: "conflict",
          status: 409,
        };
      }
      if (target === "main" && result.commit !== undefined) {
        const db = await ctx.store.loadSnapshot(result.commit.commitId);
        const headRef = await ctx.store.getBranchHead(target);
        host.applyCommittedBranchState?.(
          target,
          db,
          result.commit.commitId,
          headRef?.epoch ?? 1
        );
        ctx.recordCommitEvent(target, result.commit.commitId);
      }
      return { body: { result }, status: 200 };
    });
  }
  if (pathname === "/v1/dis/walk") {
    const body = await readBodyJson();
    const targetRef = asString(body.targetRef) ?? "main";
    const haveCommits = new Set(asStringArray(body.haveCommits));
    const haveSnapshots = new Set(asStringArray(body.haveSnapshots));
    const bundle = await buildWalkBundle(
      ctx,
      targetRef,
      haveCommits,
      haveSnapshots
    );
    return { body: { bundle }, status: 200 };
  }
  if (pathname === "/v1/dis/gc-roots") {
    const body = await readBodyJson();
    return asString(body.action) === "list"
      ? handleDisGcAction(ctx, host, body)
      : ctx.enqueueWrite(() => handleDisGcAction(ctx, host, body));
  }
  return undefined;
};

export const sendHttpDispatchResult = (
  dispatched: DisHttpDispatchResult,
  fallbackMsg: string,
  onError: (code: ErrorCode, message: string) => void,
  onJson: (status: number, body: unknown) => void
): void => {
  if (dispatched.errorCode !== undefined) {
    const errBody = dispatched.body as { readonly message?: string };
    onError(dispatched.errorCode, errBody.message ?? fallbackMsg);
    return;
  }
  onJson(dispatched.status, dispatched.body);
};

export const tryHandleDisHttpRoute = async (
  ctx: DisHttpContext,
  host: DisHttpHost,
  method: string,
  url: URL,
  readBodyJson: () => Promise<Record<string, unknown>>,
  onError: (code: ErrorCode, message: string) => void,
  onJson: (status: number, body: unknown) => void
): Promise<boolean> => {
  const dispatched = await dispatchDisHttpRequest(
    ctx,
    host,
    method,
    url,
    readBodyJson
  );
  if (dispatched === undefined) {
    return false;
  }
  sendHttpDispatchResult(dispatched, "DIS route failed.", onError, onJson);
  return true;
};

/** Handles both SSE push (`/v1/dis/events/stream`) and REST `/v1/dis/*` routes for a `LionRuntimeSession`. */
export const tryHandleDisServerRequest = async (params: {
  readonly baseHeaders: Readonly<Record<string, string>>;
  readonly ctx: DisHttpContext;
  readonly method: string;
  readonly onError: (code: ErrorCode, message: string) => void;
  readonly onJson: (status: number, body: unknown) => void;
  readonly readBodyJson: () => Promise<Record<string, unknown>>;
  readonly req: http.IncomingMessage;
  readonly res: http.ServerResponse;
  readonly session: Parameters<typeof createSessionDisHost>[0];
  readonly url: URL;
}): Promise<boolean> => {
  if (
    tryHandleDisEventsSseStream(
      params.ctx,
      params.method,
      params.url,
      params.req,
      params.res,
      params.baseHeaders
    )
  ) {
    return true;
  }
  return await tryHandleDisHttpRoute(
    params.ctx,
    createSessionDisHost(params.session),
    params.method,
    params.url,
    params.readBodyJson,
    params.onError,
    params.onJson
  );
};

/** Dispatches `/v1/dis/*` HTTP requests against `ctx` and the server's active `DisHttpHost`. */
export const dispatchDisHttpRequest = async (
  ctx: DisHttpContext,
  host: DisHttpHost,
  method: string,
  url: URL,
  readBodyJson: () => Promise<Record<string, unknown>>
): Promise<DisHttpDispatchResult | undefined> => {
  if (!url.pathname.startsWith("/v1/dis/")) {
    return undefined;
  }
  try {
    if (method === "GET") {
      return await handleDisGet(ctx, url);
    }
    if (method === "POST") {
      return await handleDisPost(ctx, host, url.pathname, readBodyJson);
    }
    if (method === "DELETE" && url.pathname.startsWith("/v1/dis/branches/")) {
      return await ctx.enqueueWrite(async () => {
        if (host.readOnly === true) {
          return forbiddenWriteResult("delete-branch");
        }
        const branch = decodeURIComponent(
          url.pathname.slice("/v1/dis/branches/".length)
        );
        await ctx.store.deleteBranch(branch);
        return { body: { deleted: branch }, status: 200 };
      });
    }
    return undefined;
  } catch (error) {
    const apiErr = mapErrorToApiError(error);
    return {
      body: { message: apiErr.message },
      errorCode: apiErr.code,
      status: apiErr.status,
    };
  }
};
