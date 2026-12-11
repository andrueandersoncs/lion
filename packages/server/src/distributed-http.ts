/**
 * HTTP `/v1/dis/*` Distributed Index Space route dispatcher, durable GC root endpoints, and commit-broadcast event log for `@lionlang/server`.
 */

import {
  type DatabasePermissions,
  decodeWire,
  type ExecutionLimits,
  run,
} from "@lionlang/core/evaluation";
import {
  type CommitRecord,
  copyOf,
  type DistributedStore,
  DurableGcRoots,
  gcDistributedStore,
  type LogicDatabase,
  MemoryObjectStore,
  openDistributedStore,
  type ProllyNode,
  type SyncCommitEvent,
  validateDisCommitOptions,
  walkCommitReachable,
} from "@lionlang/core/logic";
import { safeStdlib } from "@lionlang/core/modules";
import { Cause, Effect, Exit } from "effect";
import { ApiError, type ErrorCode, mapTagToErrorCode } from "./http-utils.ts";

export interface DisHttpDispatchResult {
  readonly body: unknown;
  readonly errorCode?: ErrorCode;
  readonly status: number;
}

export interface DisHttpHost {
  readonly commitProgram?: (
    program: unknown,
    meta?: Readonly<Record<string, unknown>>
  ) => Effect.Effect<unknown, unknown>;
  readonly environment?: Record<string, unknown>;
  readonly getDb: () => LogicDatabase;
  readonly limits?: ExecutionLimits;
  readonly permissions?: DatabasePermissions;
  readonly readOnly?: boolean;
}

export interface DisBroadcastRecord extends SyncCommitEvent {
  readonly seq: number;
  readonly timestampMs: number;
}

/** Stateful DIS runtime context attached to a Lion HTTP server. */
export class DisHttpContext {
  readonly store: DistributedStore;

  readonly gcRoots: DurableGcRoots;

  private readonly events: DisBroadcastRecord[] = [];

  private _epoch = 1;

  private seq = 0;

  private writeChain: Promise<unknown> = Promise.resolve();

  constructor(store?: DistributedStore) {
    this.store = store ?? openDistributedStore(new MemoryObjectStore());
    this.gcRoots = new DurableGcRoots(this.store);
  }

  get epoch(): number {
    return this._epoch;
  }

  /** Advances the server broadcast epoch (e.g. after writer restart or failover) to fence stale epochs. */
  advanceEpoch(): number {
    this._epoch += 1;
    return this._epoch;
  }

  /** Serializes mutating DIS requests so concurrent writers cannot interleave `session.database` mutations. */
  enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeChain.then(task, task);
    this.writeChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  recordCommitEvent(
    branch: string,
    commitId: string,
    requestId?: string
  ): DisBroadcastRecord {
    this.seq += 1;
    const rec: DisBroadcastRecord = {
      branch,
      commitId,
      epoch: this._epoch,
      ...(requestId === undefined ? {} : { requestId }),
      seq: this.seq,
      timestampMs: Date.now(),
    };
    this.events.push(rec);
    if (this.events.length > 2048) {
      this.events.shift();
    }
    return rec;
  }

  eventsSince(afterSeq: number): readonly DisBroadcastRecord[] {
    return this.events.filter((e) => e.seq > afterSeq);
  }
}

const isHostReadOnly = (host: DisHttpHost): boolean =>
  host.readOnly === true || host.permissions?.readOnly === true;

const forbiddenWriteResult = (action: string): DisHttpDispatchResult => ({
  body: {
    message: `DIS write "${action}" is not allowed on a read-only or replica Lion server.`,
  },
  errorCode: "forbidden",
  status: 403,
});

const runDisEffect = async <A>(eff: Effect.Effect<A, unknown>): Promise<A> => {
  const exit = await Effect.runPromiseExit(eff);
  if (Exit.isSuccess(exit)) {
    return exit.value;
  }
  const err = Cause.squash(exit.cause);
  if (err instanceof ApiError) {
    throw err;
  }
  const tag =
    err instanceof Error
      ? ((err as { readonly _tag?: string })._tag ?? err.name)
      : "Error";
  const message = err instanceof Error ? err.message : String(err);
  throw new ApiError({
    code: mapTagToErrorCode(tag),
    message,
    tag,
  });
};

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
    return {
      body: { roots: await runDisEffect(ctx.gcRoots.list()) },
      status: 200,
    };
  }
  if (isHostReadOnly(host)) {
    return forbiddenWriteResult(`gc-roots/${String(action ?? "")}`);
  }
  if (action === "pin" || action === "checkpoint" || action === "ref") {
    const target = asString(body.ref) ?? "main";
    const ttlMs = typeof body.ttlMs === "number" ? body.ttlMs : undefined;
    const holder = asString(body.holder);
    const id = asString(body.id);
    const opts = {
      ...(holder === undefined ? {} : { holder }),
      ...(id === undefined ? {} : { id }),
      ...(ttlMs === undefined ? {} : { ttlMs }),
    };
    const rec = await runDisEffect(
      action === "pin"
        ? ctx.gcRoots.pin(target, opts)
        : action === "checkpoint"
          ? ctx.gcRoots.checkpoint(target, opts)
          : ctx.gcRoots.ref(target, opts)
    );
    return { body: { root: rec }, status: 200 };
  }
  if (action === "renew") {
    const id = asString(body.id);
    if (id === undefined) {
      return {
        body: { message: "Missing GC root id." },
        errorCode: "bad_request",
        status: 400,
      };
    }
    const ttlMs = typeof body.ttlMs === "number" ? body.ttlMs : undefined;
    const rec = await runDisEffect(
      ctx.gcRoots.renew(id, ttlMs === undefined ? {} : { ttlMs })
    );
    return { body: { root: rec }, status: 200 };
  }
  if (action === "release") {
    const id = asString(body.id);
    if (id === undefined) {
      return {
        body: { message: "Missing GC root id." },
        errorCode: "bad_request",
        status: 400,
      };
    }
    await runDisEffect(ctx.gcRoots.release(id));
    return { body: { released: id }, status: 200 };
  }
  if (action === "gc") {
    const dryRun = body.dryRun === true;
    const report = await runDisEffect(
      gcDistributedStore(ctx.store, { dryRun })
    );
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
    const branches = await runDisEffect(ctx.store.listBranches());
    return { body: { branches }, status: 200 };
  }
  if (pathname.startsWith("/v1/dis/commits/")) {
    const cid = decodeURIComponent(pathname.slice("/v1/dis/commits/".length));
    const commit: CommitRecord = await runDisEffect(ctx.store.getCommit(cid));
    return { body: { commit }, status: 200 };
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
    const diff = await runDisEffect(ctx.store.diffCommits(from, to));
    return { body: { diff }, status: 200 };
  }
  if (pathname === "/v1/dis/audit") {
    const ref = url.searchParams.get("ref") ?? "main";
    const deep = url.searchParams.get("deep") === "true";
    const report = await runDisEffect(
      ctx.store.verifyCommitChain(ref, { deep })
    );
    return { body: { report }, status: 200 };
  }
  if (pathname === "/v1/dis/events") {
    const since = Number(url.searchParams.get("since") ?? "0") || 0;
    return { body: { events: ctx.eventsSince(since) }, status: 200 };
  }
  return undefined;
};

const parseDisCommitInput = (body: Record<string, unknown>) => {
  const branch = asString(body.branch) ?? "main";
  const requestId = asString(body.requestId);
  const meta =
    typeof body.meta === "object" && body.meta !== null
      ? (body.meta as Readonly<Record<string, unknown>>)
      : undefined;
  const validFrom =
    typeof body.validFrom === "number" ? body.validFrom : undefined;
  const validTo = typeof body.validTo === "number" ? body.validTo : undefined;
  const commitOpts = {
    branch,
    ...(meta === undefined ? {} : { meta }),
    ...(validFrom === undefined ? {} : { validFrom }),
    ...(validTo === undefined ? {} : { validTo }),
  };
  return { branch, commitOpts, meta, requestId, validFrom, validTo };
};

const stageDisCommitDb = async (
  ctx: DisHttpContext,
  host: DisHttpHost,
  branch: string,
  program: unknown,
  effectiveMeta: Readonly<Record<string, unknown>> | undefined
): Promise<LogicDatabase> => {
  const env = host.environment ?? safeStdlib;
  const branchExists =
    branch !== "main" &&
    (await runDisEffect(ctx.store.branchHead(branch))) !== undefined;
  const staged = branchExists
    ? await runDisEffect(ctx.store.branchAsDb(branch, env))
    : copyOf(host.getDb(), [], "clone");
  if (program === undefined) {
    return staged;
  }
  const decoded = await runDisEffect(decodeWire(program));
  staged.pendingTxMeta = effectiveMeta;
  await runDisEffect(
    run(decoded, env, {
      database: staged,
      ...(host.limits === undefined ? {} : { limits: host.limits }),
      ...(host.permissions === undefined
        ? {}
        : { permissions: host.permissions }),
    })
  );
  staged.pendingTxMeta = undefined;
  return staged;
};

const handleDisCommitPost = (
  ctx: DisHttpContext,
  host: DisHttpHost,
  body: Record<string, unknown>
): Promise<DisHttpDispatchResult> =>
  ctx.enqueueWrite(async () => {
    if (isHostReadOnly(host)) {
      return forbiddenWriteResult("commit");
    }
    const { branch, commitOpts, meta, requestId, validFrom, validTo } =
      parseDisCommitInput(body);
    await runDisEffect(validateDisCommitOptions(branch, commitOpts));
    const txMeta: Record<string, unknown> = { ...(meta ?? {}) };
    if (validFrom !== undefined) {
      txMeta.validFrom = validFrom;
    }
    if (validTo !== undefined) {
      txMeta.validTo = validTo;
    }
    const effectiveMeta = Object.keys(txMeta).length > 0 ? txMeta : undefined;
    const commitDb = await stageDisCommitDb(
      ctx,
      host,
      branch,
      body.program,
      effectiveMeta
    );
    const commit = await runDisEffect(ctx.store.commit(commitDb, commitOpts));
    if (
      branch === "main" &&
      body.program !== undefined &&
      host.commitProgram !== undefined
    ) {
      await runDisEffect(host.commitProgram(body.program, effectiveMeta));
    }
    const event = ctx.recordCommitEvent(branch, commit.commitId, requestId);
    return { body: { commit, event }, status: 200 };
  });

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
      if (isHostReadOnly(host)) {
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
      if (body.force === true) {
        const commitId = asString(body.commitId);
        if (commitId === undefined) {
          return {
            body: { message: "Missing `commitId` for force branch." },
            errorCode: "bad_request",
            status: 400,
          };
        }
        const head = await runDisEffect(
          ctx.store.forceBranch(branch, commitId)
        );
        return { body: { head }, status: 200 };
      }
      const from = asString(body.from) ?? "main";
      const head = await runDisEffect(ctx.store.branch(from, branch));
      return { body: { head }, status: 200 };
    });
  }
  if (pathname === "/v1/dis/blocks") {
    const body = await readBodyJson();
    const hashes = asStringArray(body.hashes);
    const blocks: Record<string, ProllyNode> = {};
    for (const h of hashes) {
      const node = await runDisEffect(ctx.store.blockStore.get(h));
      if (node !== undefined) {
        blocks[h] = node;
      }
    }
    return { body: { blocks }, status: 200 };
  }
  if (pathname === "/v1/dis/walk") {
    const body = await readBodyJson();
    const targetRef = asString(body.targetRef) ?? "main";
    const haveBlocks = new Set(asStringArray(body.haveBlocks));
    const haveCommits = new Set(asStringArray(body.haveCommits));
    const bundle = await runDisEffect(
      walkCommitReachable(ctx.store, targetRef, { haveBlocks, haveCommits })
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
        if (isHostReadOnly(host)) {
          return forbiddenWriteResult("delete-branch");
        }
        const branch = decodeURIComponent(
          url.pathname.slice("/v1/dis/branches/".length)
        );
        await runDisEffect(ctx.store.deleteBranch(branch));
        return { body: { deleted: branch }, status: 200 };
      });
    }
    return undefined;
  } catch (error) {
    if (error instanceof ApiError) {
      return {
        body: { message: error.message },
        errorCode: error.code,
        status: error.status,
      };
    }
    return {
      body: { message: error instanceof Error ? error.message : String(error) },
      errorCode: "bad_request",
      status: 400,
    };
  }
};
